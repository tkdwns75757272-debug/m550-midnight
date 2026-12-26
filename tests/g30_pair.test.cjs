'use strict';
// Pure in-memory transport. The app's ./kit/diag is normally staged at
// package build time. Use the kit's pure echo matcher and a fake Diag only.
const assert = require('assert').strict;
const Module = require('module');
const EventEmitter = require('events');
const kit = require('../kit/runtime/diag');
const mock = __filename + '.fake-diag';
const resolve = Module._resolveFilename;
let Controller, DME, DME2, matches;
const errors = [];
class FakeDiag extends EventEmitter {
    constructor(bus) {
        super();
        this.bus = bus;
        this.available = true;
        bus.opened++;
        bus.diag = this;
    }
    async init() { return this; }
    async physical(addr, sid, data, timeout, filter, options) {
        const bus=this.bus, i=[DME,DME2].indexOf(addr);
        if (i<0 || !timeout || !options || options.maxRetries!==0) errors.push('unexpected transport');
        const positive=(extra)=>[sid+64].concat(data.slice(0,3),extra || []);
        if (sid===0x22) {
            const key={F150:'index','62FD':'command','64FD':'output','631E':'alternate'}[data.map(n=>kit.hex(n)).join('')];
            if (!key || (key==='index' && i!==0)) errors.push('unexpected read');
            bus.reads.push([i,key]);
            if (key==='index') return positive(bus.index);
            if (bus.missing===i) return null;
            if (key==='alternate') return bus.alt[i] ? positive([0,0]) : null;
            if (bus.noDirect===i) return null;
            if (key==='command') return bus.pct[i] ? positive(bus.pct[i]) : null;
            if (key==='output') return positive([0]);
            return null;
        }
        const path=({ '60FD':'el', '611E':'ger' })[data.slice(0,2).map(n=>kit.hex(n)).join('')];
        const op=data.length===3?'release':'adjust';
        if (sid!==0x2F || !path || !filter(positive())) errors.push('unexpected control');
        const q={i,path,op};
        bus.writes.push(q);
        const response=bus.reply ? await bus.reply(q) : '';
        if (response==='throw') throw Error('fake transport error');
        if (response==='timeout') return null;
        if (response==='refuse') return [0x7F,sid,0x22];
        if (response==='unsupported') return [0x7F,sid,0x31];
        if (response==='wrongService') return [0].concat(data);
        if (response==='short') return positive().slice(0,3);
        if (response==='wrongEcho') {
            const v=positive();
            v[3]^=1;
            if (filter(v)) errors.push('malformed echo accepted by filter');
            // Deliberately bypass the transport filter to test the link.
            return v;
        }
        return positive();
    }
}
require.cache[mock]={id:mock,filename:mock,loaded:true,exports:{Diag:FakeDiag,hex:kit.hex,replyTo:kit.replyTo}};
Module._resolveFilename=function(specifier) {
    if (specifier==='./kit/diag') return mock;
    return resolve.apply(this,arguments);
};
try {
    Controller=require('../apps/g30_flap/controller').Controller;
    ({DME,DME2}=require('../apps/g30_flap/diaglink'));
    matches=require('../apps/g30_flap/adapters').matches;
} finally {
    Module._resolveFilename=resolve;
    delete require.cache[mock];
}

function setup(overrides) {
    const bus=Object.assign({arm:'on',enabled:true,index:[15,26,16],alt:[false,false],
        pct:[[3,232],[3,232]],reads:[],writes:[],opened:0},overrides);
    const ctx={signals:bus, log:{info(){},warn(){},error(){}}, settings:{get:k=>k==='arm'?bus.arm:undefined}};
    const c=new Controller(ctx,{enabled:()=>bus.enabled});
    return {c,bus};
}
const flags=(state,key)=>state.banks.map(bank=>bank[key]);
const summary=bus=>bus.writes.map(q=>[q.i,q.path,q.op].join('/'));

async function run() {
    for (const config of [{arm:'off'},{enabled:false}]) {
        const {c,bus}=setup(config);
        await c.start(); await c.refresh();
        assert.equal(c.armedSetting,false);
        assert.equal((await c.setMode('OPEN')).accepted,false);
        assert.equal(bus.opened,0);
        assert.equal(bus.writes.length,0);
    }
    for (const config of [{index:[0,0,0]},{index:[15,26]},{missing:0},{missing:1}]) {
        const {c,bus}=setup(config);
        assert.equal(c.blocked,true);
        await c.start();
        assert.equal(c.real,false);
        assert.equal(c.blocked,true);
        assert.deepEqual(flags(c.view(),'present'),config.index?[false,false]:[config.missing!==0,config.missing!==1]);
        if (config.index) assert.equal(bus.reads.length,1);
        for (const action of ['OPEN','CLOSED','OEM']) assert.equal((await c.setMode(action)).accepted,false);
        assert.equal(bus.writes.length,0);
    }
    {
        const {c,bus}=setup();
        await c.start();
        assert.equal(c.real,true);
        assert.equal(c.blocked,false);
        assert.equal(bus.writes.length,0);
        assert.equal(matches(Object.assign({},c.ident,{units:[c.ident.units[0],c.ident.units[0]]}),c.link),false);
        for (const action of ['OPEN','CLOSED','OEM']) {
            if (action==='CLOSED') bus.pct=[[35,40],[35,40]];
            const result=await c.setMode(action);
            assert.equal(result.accepted,true);
            assert.equal(result.requested,action);
            assert.equal(result.confirmed,'UNKNOWN');
            assert.deepEqual(flags(result,'accepted'),[true,true]);
            assert.deepEqual(flags(result,'commandedPct'),action==='OEM'?[null,null]:action==='CLOSED'?[90,90]:[10,10]);
            assert.deepEqual(flags(result,'released'),action==='OEM'?[true,true]:[null,null]);
            result.banks[0].present=false;
            assert.equal(c.view().banks[0].present,true);
        }
        assert.deepEqual(summary(bus),['0/el/adjust','1/el/adjust','0/el/adjust','1/el/adjust','0/el/release','1/el/release']);
    }
    for (const act of ['OPEN','CLOSED']) {
        const {c} = setup({pct:[[3,232],[35,40]]});
        await c.start();
        const r = await c.setMode(act);
        assert.equal(r.accepted,false);
        assert.equal(r.error,'conflict');
        assert.equal(r.confirmed,'UNKNOWN');
        assert.deepEqual(flags(r,'conflict'),act==='OPEN'?[false,true]:[true,false]);
        assert.deepEqual(flags(r,'released'),[true,true]);
    }
    for (const problem of ['refuse','timeout','throw','wrongService','wrongEcho','short']) {
        const {c,bus}=setup({alt:[true,true],reply:q=>q.i===1 && q.op==='adjust'?problem:''});
        await c.start();
        const r=await c.setMode('OPEN');
        assert.equal(r.accepted,false,problem);
        assert.equal(r.confirmed,'UNKNOWN');
        assert.deepEqual(flags(r,'accepted'),[true,false]);
        assert.deepEqual(flags(r,'released'),[true,problem==='refuse'?null:true]);
        assert.equal(r.releasePending,false);
        assert.equal(bus.writes.some(q=>q.path==='ger'),false);
    }
    {
        const {c,bus}=setup({reply:q=>q.op==='adjust'?'timeout':''});
        await c.start();
        const r=await c.setMode('CLOSED');
        assert.equal(r.accepted,false);
        assert.deepEqual(flags(r,'accepted'),[false,null]);
        assert.deepEqual(summary(bus),['0/el/adjust','0/el/release']);
    }
    {
        const {c,bus}=setup({alt:[false,true],reply:q=>q.i===1 && q.path==='el'?'unsupported':''});
        await c.start();
        const first=await c.setMode('OPEN');
        assert.equal(first.accepted,true);
        assert.deepEqual(flags(first,'commandedPct'),[10,null]);
        bus.arm='off';
        bus.reply=q=>q.path==='ger'?'timeout':'';
        const failed=await c.setMode('OEM');
        assert.equal(failed.releasePending,true);
        assert.equal(failed.accepted,false);
        assert.deepEqual(flags(failed,'released'),[true,false]);
        const n=bus.reads.length;
        await c.refresh();
        assert.equal(bus.reads.length,n);
        assert.equal(c.view().releasePending,true);
        assert.equal((await c.setMode('CLOSED')).accepted,false);
        bus.reply=null;
        assert.equal((await c.setMode('OEM')).accepted,true);
        assert.equal(c.view().releasePending,false);
        assert.deepEqual(summary(bus),['0/el/adjust','1/el/adjust','1/ger/adjust',
            '0/el/release','1/ger/release','0/el/release','1/ger/release']);
    }
    {
        const {c,bus}=setup({alt:[true,false],noDirect:0});
        await c.start();
        assert.equal((await c.setMode('OPEN')).accepted,true);
        bus.enabled=false;
        assert.equal((await c.setMode('OEM')).accepted,true);
        await c.refresh();
        assert.equal(c.real,false);
        assert.deepEqual(summary(bus),['0/ger/adjust','1/el/adjust','0/ger/release','1/el/release']);
    }
    {
        // Both banks are visible again, but the bank that took the override
        // initially no longer reports the same capability. Do not switch
        // control paths merely because the other one is visible.
        const {c,bus}=setup({alt:[false,true],noDirect:1});
        await c.start();
        assert.equal((await c.setMode('OPEN')).accepted,true);
        bus.alt[1]=false;
        bus.noDirect=null;
        await c.refresh();
        assert.equal(c.view().releasePending,true);
        assert.equal((await c.setMode('OEM')).accepted,false);
        assert.deepEqual(summary(bus),['0/el/adjust','1/ger/adjust','0/el/release']);
        bus.alt[1]=true;
        assert.equal((await c.setMode('OEM')).accepted,true);
        assert.equal(summary(bus).pop(),'1/ger/release');
    }
    {
        const {c,bus}=setup({reply:q=>q.i===1 && q.op==='adjust'?'refuse':q.op==='release'?'throw':''});
        await c.start();
        assert.equal((await c.setMode('OPEN')).releasePending,true);
        assert.equal(c.blocked,true);
        const n=bus.writes.length;
        assert.equal((await c.setMode('OPEN')).accepted,false);
        assert.equal(bus.writes.length,n);
        bus.reply=null;
        assert.equal((await c.setMode('OEM')).accepted,true);
        assert.equal(c.blocked,false);
    }
    {
        const {c,bus}=setup();
        await c.start();
        bus.pct=[null,[255,255]];
        assert.deepEqual(flags(await c.setMode('CLOSED'),'commandedPct'),[null,null]);
        bus.diag.emit('available',false);
        assert.equal(c.view().releasePending,true);
        bus.diag.emit('available',true);
        assert.equal(c.blocked,true);
        assert.equal((await c.setMode('OPEN')).accepted,false);
        await c.refresh();
        assert.equal(c.blocked,true);
        assert.equal((await c.setMode('OEM')).accepted,true);
        assert.equal(c.blocked,false);
    }
    {
        // A newer engine/mode sample made the request unsafe while the
        // first ECU was responding. Do not continue to the other bank.
        const {c,bus}=setup();
        await c.start();
        let live=true;
        bus.reply=q=>{if(q.op==='adjust') live=false;};
        const r=await c.setMode('OPEN',()=>live);
        assert.equal(r.accepted,false);
        assert.deepEqual(flags(r,'accepted'),[true,null]);
        assert.deepEqual(flags(r,'released'),[true,null]);
        assert.deepEqual(summary(bus),['0/el/adjust','0/el/release']);
        assert.equal((await c.setMode('CLOSED',()=>{throw Error('lost sample');})).accepted,false);
        assert.equal(bus.writes.length,2);
        // A changed predicate must never prevent returning control.
        assert.equal((await c.setMode('OEM',()=>false)).accepted,true);
    }
    {
        const {c,bus}=setup();
        await c.start();
        bus.reply=q=>{
            if(q.op==='adjust') {
                bus.diag.emit('available',false);
                bus.diag.emit('available',true);
            }
        };
        assert.equal((await c.setMode('OPEN')).accepted,false);
        assert.deepEqual(summary(bus),['0/el/adjust']);
        assert.equal(c.view().releasePending,true);
        assert.equal(c.real,false);
        bus.arm='off';
        await c.refresh();
        assert.equal((await c.setMode('OEM')).accepted,true);
        assert.equal(c.view().releasePending,false);
        assert.deepEqual(summary(bus),['0/el/adjust','0/el/release','1/el/release']);
    }
    {
        const {c,bus}=setup();
        await c.start();
        let began,finish;
        const entered=new Promise(resolve=>{began=resolve;});
        const delayed=new Promise(resolve=>{finish=resolve;});
        bus.reply=q=>{if(q.op==='adjust') {began();return delayed;}};
        const first=c.setMode('OPEN');
        await entered;
        const stale=c.setMode('CLOSED');
        bus.arm='off';
        const handback=c.setMode('OEM');
        finish();
        assert.equal((await first).accepted,false);
        assert.equal((await stale).accepted,false);
        assert.equal((await handback).accepted,true);
        assert.equal(bus.writes.filter(q=>q.op==='adjust').length,1);
        assert.equal(c.state.busy,false);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS: paired detection, reply checks, commanded-only feedback, rollback, OEM retry, disconnect and disarm.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
