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

// The session uses the production controller with the in-memory bus above.
// No screen, user action, wall clock or real transport is involved.
async function background(options = {}) {
    const {createSession} = require('../apps/g30_flap/session');
    const {bus} = setup({missing:1});
    const cfg = Object.assign({arm:'on',demo:'auto',driveLink:'on',hold:'fast'},options);
    const live = {ready:false, rpm:0, drive:4};
    let now = 0;
    const ctx = {
        signals:bus, app:{on(){}}, log:{info(){},warn(msg){errors.push(msg);}},
        settings:{get:key=>cfg[key],set(key,v){cfg[key]=v;},onChange(){}}
    };
    class Wheel { start(){} stop(){} view(){return {};} }
    const session = createSession(ctx, {
        Controller, CancelHold:Wheel, timer:false, now:()=>now,
        observe:()=>({start(){},poll(){},stop(){},snapshot:()=>live})
    });
    await session.ready;
    const check = (ms,changes) => {
        now = ms;
        Object.assign(live,changes);
        return session.check();
    };
    return {bus,session,check,cfg,scans:()=>bus.reads.filter(x=>x[1]==='index').length};
}

async function startup() {
    const running = {ready:true,rpm:1100};
    const open = ['0/el/adjust','1/el/adjust'];
    {
        const {bus,session,check,scans} = await background();
        await check(100);
        assert.equal(scans(),1);
        await check(200,running); // immediate check when READY follows a failed boot scan
        assert.equal(scans(),2);
        await check(1199);
        assert.equal(scans(),2);
        await check(1200);
        assert.equal(scans(),3);
        assert.deepEqual(summary(bus),[]); // second bank is still missing
        bus.missing = null;
        await check(2199);
        assert.deepEqual(summary(bus),[]);
        await check(2200);
        assert.deepEqual(summary(bus),open);
        assert.equal(session.view().holding,true);
        for (let t=2300;t<7200;t+=100) await check(t);
        assert.equal(scans(),4);
        assert.deepEqual(summary(bus),open);
        await check(7200);
        assert.deepEqual(summary(bus),open.concat(open));
        await session.stop();
        assert.deepEqual(summary(bus).slice(-2),['0/el/release','1/el/release']);
    }
    {
        const {bus,session,check,scans} = await background();
        let resume,entered;
        const ready = new Promise(r=>{entered=r;});
        const gate = new Promise(r=>{resume=r;});
        const physical = bus.diag.physical.bind(bus.diag);
        let calls = 0;
        bus.diag.physical = async (...args) => {
            if (++calls===1) { entered(); await gate; }
            return physical(...args);
        };
        const pending = check(100,running);
        await ready;
        for (let t=200;t<=3200;t+=100) await check(t);
        assert.equal(calls,1);
        resume();
        await pending;
        assert.equal(scans(),2);
        bus.missing = null;
        await check(4199);
        assert.equal(scans(),2); // retry delay runs from the end of the slow scan
        await check(4200);
        assert.deepEqual(summary(bus),open);
        await session.stop();
    }
    for (const cfg of [{arm:'off'},{demo:'on'},{driveLink:'off'}]) {
        const {bus,session,check,scans} = await background(cfg);
        bus.missing = null;
        await check(100,running);
        await check(15000);
        assert.deepEqual(summary(bus),[]);
        if (cfg.driveLink!=='off') assert.equal(scans(),0);
        await session.stop();
    }
    {
        const {bus,session,check} = await background();
        bus.missing = null;
        await check(100,{ready:true,rpm:400});
        await check(200,{rpm:1100,drive:7});
        await check(300,{rpm:null,drive:4});
        assert.deepEqual(summary(bus),[]);
        await check(400,{rpm:400.25});
        assert.deepEqual(summary(bus),open);
        await session.stop();
    }
    {
        const {bus,session,check,scans} = await background();
        bus.missing = null;
        bus.reply = q=>q.i===1 && q.op==='adjust' ? 'refuse' : '';
        await check(100,running);
        const requests = summary(bus);
        assert(requests.some(x=>x.endsWith('/release')));
        for (let t=1100;t<=20100;t+=1000) await check(t);
        assert.deepEqual(summary(bus),requests);
        assert.equal(scans(),2);
        await session.stop();
    }
    {
        // A second start with no app restart must not reuse the previous pair.
        const {bus,session,check,scans} = await background();
        bus.missing = null;
        await check(100,running);
        await check(200,{ready:false,rpm:0,switchingOff:true});
        const returned = open.concat('0/el/release','1/el/release');
        assert.deepEqual(summary(bus),returned);
        bus.missing = 1;
        await check(300,{...running,switchingOff:false});
        assert.equal(scans(),3);
        assert.deepEqual(summary(bus),returned);
        bus.missing = null;
        await check(1299);
        assert.deepEqual(summary(bus),returned);
        await check(1300);
        assert.deepEqual(summary(bus),returned.concat(open));
        await session.stop();
    }
    {
        // A failed hand-back is distinct from an unrecognised pair.
        const {bus,session,check} = await background();
        bus.missing = null;
        await check(100,running);
        bus.reply = q=>q.i===1 && q.op==='release' ? 'timeout' : '';
        await check(200,{ready:false,rpm:0,switchingOff:true});
        assert(session.view().releasePending);
        bus.reply = null;
        const writes = summary(bus);
        await check(300,{...running,switchingOff:false});
        await check(20300);
        assert.deepEqual(summary(bus),writes);
        assert(session.view().releasePending);
        await session.press('OEM');
        assert.equal(session.view().releasePending,false);
        assert.equal(session.view().selected,'OEM');
        await check(20400);
        assert.equal(session.view().accepted,true);
        assert.equal(session.view().lastRequest,'OEM');
        assert.deepEqual(summary(bus).slice(-2),['0/el/release','1/el/release']);
        await session.press('DRIVE');
        assert.deepEqual(summary(bus).slice(-2),open);
        await session.stop();
    }
    console.log('PASS: no-UI startup, 1s discovery, serial slow responses, paired 5s hold and fault stop.');
}

async function automaticReturn() {
    const open = ['0/el/adjust','1/el/adjust'];
    const oem = ['0/el/release','1/el/release'];
    const parked = {ready:true,rpm:980,drive:4,park:true,switchingOff:false,freshForReturn:true};
    const off = {ready:false,rpm:0,park:false,switchingOff:true};
    async function interrupted(problem='timeout', both=false) {
        const bg = await background();
        const {bus,session,check,cfg} = bg;
        bus.missing = null;
        await check(100,parked);
        assert.deepEqual(summary(bus),open);
        bus.reply = q=>q.op==='release' && (both || q.i===1) ? problem : '';
        await check(200,off);
        assert.deepEqual(summary(bus),open.concat(oem));
        assert(session.view().releasePending);
        assert.equal(cfg.driveLink,'on');
        bus.reply = null;
        return bg;
    }
    // RPM can reach zero before the explicit off event. Only the latter is
    // evidence of shutdown, and only while the same parked return is pending.
    for (const powerOff of [true,false]) {
        const {bus,session,check,cfg} = await background();
        bus.missing = null;
        await check(100,parked);
        let entered,resume;
        const start = new Promise(r=>{entered=r;});
        const gate = new Promise(r=>{resume=r;});
        bus.reply = q=>{if(q.i===1 && q.op==='release'){entered();return gate;}};
        const pending = check(200,{rpm:0});
        await start;
        const later = check(300,powerOff ? off : {rpm:0});
        resume('timeout');
        await Promise.all([pending,later]);
        assert.equal(cfg.g30Handback.startsWith('stop:'),powerOff);
        bus.reply = null;
        await check(400,parked);
        if(powerOff) {
            assert.deepEqual(summary(bus),open.concat(oem,oem,open));
            assert(session.view().holding);
        } else {
            assert.deepEqual(summary(bus),open.concat(oem));
            assert(session.view().releasePending);
        }
        await session.stop();
    }
    for (const both of [false,true]) {
        const {bus,session,check,cfg} = await interrupted('timeout',both);
        assert.match(cfg.g30Handback,/^stop:/);
        await check(300,{...parked,freshForReturn:false});
        await check(400,{...parked,park:false});
        await check(500,{...parked,drive:7});
        await check(600,{...parked,rpm:400});
        assert.deepEqual(summary(bus),open.concat(oem));
        bus.missing = 1;
        const beforeRead = check(700,parked);
        assert.equal(session.view().checkingReturn,false);
        assert.equal(session.view().waitingReturn,true);
        await beforeRead;
        assert.equal(session.view().waitingReturn,true);
        bus.missing = null;
        await check(1699);
        assert.deepEqual(summary(bus),open.concat(oem));
        await check(1700);
        assert.deepEqual(summary(bus),open.concat(oem,oem,open));
        assert.equal(cfg.driveLink,'on');
        assert.equal(cfg.g30Handback,'');
        assert(!session.view().releasePending);
        assert(session.view().holding);
        await check(6699);
        assert.equal(bus.writes.length,8);
        await check(6700);
        assert.equal(bus.writes.length,10);
        await session.stop();
    }
    for (const problem of ['refuse','unsupported','short','wrongEcho','throw']) {
        const {bus,session,check,cfg} = await interrupted(problem);
        assert(!cfg.g30Handback.startsWith('stop:'));
        await check(300,parked);
        await check(32000);
        assert.deepEqual(summary(bus),open.concat(oem));
        assert(session.view().releasePending);
        await session.stop();
    }
    for (const problem of ['refuse','timeout','short','wrongEcho','throw']) {
        const {bus,session,check,cfg} = await interrupted();
        bus.reply = q=>q.i===0 && q.op==='release' ? problem : '';
        await check(300,parked);
        assert.equal(session.view().banks[0].released,false);
        assert(session.view().note.text.includes('재시동 후 순정 복귀 실패'));
        const issue = {refuse:'refused',timeout:'timeout',short:'response',wrongEcho:'response',throw:'call'};
        assert.equal(session.view().banks[0].returnIssue,issue[problem]);
        assert.equal(session.view().banks[1].released,true);
        if (problem==='timeout') assert(session.view().banks[0].noReply);
        if (problem==='refuse') assert(session.view().banks[0].refused);
        const afterFailure = bus.writes.length;
        for(let t=301;t<10301;t+=100)await check(t,parked);
        assert.equal(bus.writes.length,afterFailure);
        bus.reply = null;
        await check(10400,off);
        await check(13400,parked);
        await check(50000);
        assert(session.view().releasePending);
        assert.deepEqual(summary(bus),open.concat(oem,oem));
        assert.match(cfg.g30Handback,/^manual/);
        await session.stop();
        const next = await background(cfg);
        next.bus.missing = null;
        await next.check(1,parked);
        await next.check(10001);
        assert.deepEqual(next.bus.writes,[]);
        assert(next.session.view().releasePending);
        await next.session.press('OEM');
        assert.deepEqual(summary(next.bus),oem);
        assert.equal(next.cfg.driveLink,'off');
        await next.session.stop();
    }
    for (const change of [{driveLink:'off'},{demo:'on'},{arm:'off'},{g30Handback:'broken'}]) {
        const {session,cfg} = await interrupted();
        await session.stop();
        const next = await background({...cfg,...change});
        next.bus.missing = null;
        await next.check(100,parked);
        await next.check(15000);
        assert.deepEqual(next.bus.writes,[]);
        await next.session.stop();
    }
    {
        const {bus,session,check} = await interrupted();
        bus.index = [15,26,32]; // supported, but not the recorded configuration
        await check(300,parked);
        await check(6000);
        assert.deepEqual(summary(bus),open.concat(oem));
        assert(session.view().releasePending);
        await session.stop();
    }
    {
        const {session,cfg} = await interrupted();
        await session.stop();
        const next = await background(cfg);
        next.bus.missing = null;
        await next.check(100,parked);
        assert.deepEqual(summary(next.bus),oem.concat(open));
        assert(next.session.view().holding);
        await next.session.stop();
    }
    {
        const {bus,session,check} = await interrupted();
        await check(300,{...parked,park:false,moving:true});
        await check(1500,{...parked,moving:false});
        assert.deepEqual(summary(bus),open.concat(oem));
        assert(session.view().releasePending);
        await session.stop();
    }
    {
        // A rollback after an adjustment failure is never a shutdown ticket.
        const {bus,session,check,cfg} = await background();
        bus.missing = null;
        bus.reply = q=>q.i===1 ? 'timeout' : '';
        await check(100,parked);
        assert(session.view().releasePending);
        assert.equal(cfg.g30Handback,'manual');
        bus.reply = null;
        const before = summary(bus);
        await check(200,off);
        await check(300,parked);
        assert.deepEqual(summary(bus),before);
        await session.stop();
    }
    for (const event of ['shift','manual','disconnect','eco','panic','stop']) {
        const {bus,session,check} = await interrupted();
        let resume,entered;
        const gate = new Promise(r=>{resume=r;});
        const start = new Promise(r=>{entered=r;});
        bus.reply = q=>{if (q.op==='release' && q.i===1) { entered(); return gate; }};
        const pending = check(300,parked);
        await start;
        assert(session.view().checkingReturn);
        let other;
        if (event==='shift') await check(400,{park:false});
        if (event==='manual') other = session.press('OEM');
        if (event==='disconnect') bus.diag.emit('available',false);
        if (event==='eco') await check(400,{drive:7});
        if (event==='panic') other = session.setPanic(true);
        if (event==='stop') other = session.stop();
        resume();
        await pending;
        await other;
        await check(5600,parked);
        assert.deepEqual(summary(bus).filter(x=>x.endsWith('adjust')),open);
        if (event==='manual') assert.equal(session.view().selected,'OEM');
        await session.stop();
    }
    console.log('PASS: one parked OEM recovery, both acknowledgements, restart lock, manual override and interrupted responses.');
}

async function run() {
    await startup();
    await automaticReturn();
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
        assert.equal(c.view().banks[1].returnIssue,'path');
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
