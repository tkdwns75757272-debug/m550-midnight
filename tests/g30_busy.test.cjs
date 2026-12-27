'use strict';
// Run the real kit and controller against a private in-memory event source.
// Virtual timers expose the gap between diagnostic attempts. No vehicle SDK.
const assert = require('assert').strict;
const Module = require('module');
const runtime = require.resolve('../kit/runtime/diag');
const resolve = Module._resolveFilename;
let Controller;
try {
    Module._resolveFilename = function(name) {
        return name === './kit/diag' ? runtime : resolve.apply(this,arguments);
    };
    Controller = require('../apps/g30_flap/controller').Controller;
} finally { Module._resolveFilename = resolve; }
const {createSession} = require('../apps/g30_flap/session');
const {frame} = require('./g30_flap_ui.test.cjs');
const busy = {TasuErrorEnum:'APP_REQUEST_TEMPORARILY_NOT_ACCEPTED'};
const settle = () => new Promise(r => setImmediate(r));
const timers = new Map();
const native = {setTimeout,clearTimeout};
async function advance(ms,count=1) {
    await settle();
    assert.deepEqual(Array.from(timers.values()),Array(count).fill(ms));
    const cb=timers.keys().next().value;
    timers.delete(cb);
    cb();
    await settle();
}

async function bench(config={}) {
    let emit, available, time=0, scans=0, handler=()=>{};
    const cfg={arm:'on',driveLink:'on',demo:'off',hold:'fast'};
    const live={ready:true,rpm:0,drive:4,park:true,freshForReturn:true};
    const actions=[];
    const signals={
        async proxy(id){return {id};},
        async on(_,name,fn){if(name==='sendTasuResponse') emit=fn;},
        async onAvailable(p,fn){if(p.id.endsWith('InternalTasu')) available=fn; fn(true);},
        async call(_,name,q){
            const d=Array.from(q.udsData);
            const response = data => {
                emit({udsResponse:[0,0,0,0,0,0,q.targetAddress,0,0].concat(data)});
                return 'NO_ERROR';
            };
            const echo = extra => response([q.serviceID+64].concat(d.slice(0,3),extra||[]));
            if (d.length===2) {
                if(d[0]===241){scans++;return echo([15,26,16]);}
                if(d[0]===99 && q.targetAddress===19 && scans<=config.busyScans) return busy;
                return echo([3,232]);
            }
            const op=(d.length===3?'return':'adjust')+(q.targetAddress-17);
            actions.push(op);
            const result=handler(op,actions.length,()=>echo());
            if(result==='negative')return response([127,q.serviceID,33]);
            if(result==='malformed')return response([127,q.serviceID]);
            return result || echo();
        }
    };
    const log={warn(){},info(){},error(){}};
    const ctx={signals,log,app:{on(){}},settings:{
        get:k=>cfg[k],set(k,v){cfg[k]=v;},onChange(){}
    }};
    class Wheel { start(){} stop(){} view(){return {};} }
    const session=createSession(ctx,{Controller,CancelHold:Wheel,timer:false,now:()=>time,
        observe:()=>({start(){},poll(){},stop(){},snapshot:()=>live})});
    await session.ready;
    live.rpm=950;
    return {cfg,live,actions,session,available,scans:()=>scans,reply(fn){handler=fn;},
        check(ms){time=ms;return session.check();},lines(){return frame(session.view()).lines;}};
}
const open=['adjust1','adjust2'], oem=['return1','return2'];
const fault=(op)=>op==='adjust2'||op.startsWith('return') ? busy : null;
async function cases() {
    {
        const b=await bench({busyScans:1});
        await b.check(999);
        assert.equal(b.scans(),1);
        assert.deepEqual(b.actions,[]);
        await b.check(1000);
        assert.equal(b.scans(),2);
        assert.deepEqual(b.actions,open);
        assert(b.session.view().holding);
        await b.session.stop();
    }
    // Same 0.2.4 warning after a first paired attempt or a later hold.
    for (const repeat of [false,true]) {
        const b=await bench();
        if (repeat) await b.check(0);
        b.reply(repeat ? ()=>busy : fault);
        const work=b.check(repeat?5000:0);
        await settle();
        const first=(repeat?open.concat('adjust1'):open).concat(oem);
        assert.deepEqual(b.actions,first);
        assert.equal(b.cfg.g30Handback,'manual');
        assert(b.lines().includes('순정 복귀 확인 중'));
        assert(!b.session.view().holding && !b.lines().includes('5초마다 재요청'));
        await advance(1000);
        await advance(2000);
        await work;
        await b.check(30000);
        assert.deepEqual(b.actions,first.concat(oem,oem));
        assert.equal(b.cfg.g30Handback,'manual');
        assert.equal(b.cfg.driveLink,'on');
        assert(b.session.view().releasePending);
        assert(!b.session.view().holding);
        const lines=b.lines();
        assert.equal(lines.filter(s=>s==='진단 통신 사용 중').length,2);
        assert(lines.includes('재요청 중지') && lines.includes('자동 제어 중지'));
        assert(lines.some(s=>s.includes(repeat?'열림 유지 중단 · DME 1':'첫 열림 중단 · DME 2') &&
            s.includes('진단 통신 사용 중') && s.endsWith('순정 선택')),lines);
        await b.session.stop();
    }
    {
        const b=await bench();
        let stale;
        b.reply((op,n,respond)=>{
            if(op==='return1') {stale=respond;return busy;}
            if(op==='adjust2')return busy;
        });
        const work=b.check(0);
        await settle();
        stale(); // delayed frame during the gap is not an answer
        await advance(1000);
        assert.deepEqual(b.actions,open.concat(oem,'return1'));
        b.reply(()=>null);
        await advance(2000);
        await work;
        await b.check(20000);
        assert.deepEqual(b.actions,open.concat(oem,'return1','return1'));
        assert.equal(b.cfg.g30Handback,'');
        assert.equal(b.session.view().releasePending,false);
        assert(!b.session.view().holding);
        assert(b.lines().includes('양쪽 순정 요청 수락'));
        assert(!b.lines().includes('양쪽 요청 수락'));
        assert(b.lines().some(s=>s.includes('첫 열림 중단 · DME 2')));
        await b.session.stop();
    }
    for (const eco of [true,false]) {
        const b=await bench();
        await b.check(0);
        b.reply(op=>{
            if(op==='adjust1'){
                if(eco)b.live.drive=7;
                else b.live.rpm=null;
                b.check(5000);
            }
        });
        await b.check(5000);
        assert.deepEqual(b.actions,open.concat('adjust1',oem));
        assert.equal(b.lines().filter(s=>s==='순정 요청 수락').length,2);
        assert(b.lines().includes('양쪽 순정 요청 수락'));
        assert(!b.lines().some(s=>s.includes('제어 오류')));
        b.reply(()=>null);
        b.live.rpm=950;
        await b.check(5100);
        await b.check(10099);
        assert.deepEqual(b.actions,open.concat('adjust1',oem));
        await b.check(10100);
        assert.equal(b.session.view().holding,!eco);
        await b.session.stop();
    }
    for (const cause of ['shift','stop','link','panic','disable','stale','shutdown']) {
        const b=await bench();
        b.reply(fault);
        const work=b.check(0);
        await settle();
        let pending;
        if (cause==='shift') {
            b.live.park=false;
            pending=b.check(200);
            b.live.park=true;
        }
        if (cause==='link') { b.available(false); b.available(true); }
        if (cause==='stop') pending=b.session.stop();
        if (cause==='panic') pending=b.session.setPanic(true);
        if (cause==='disable') b.cfg.arm='off';
        if (cause==='stale') b.live.freshForReturn=false;
        if (cause==='shutdown') {
            Object.assign(b.live,{switchingOff:true,rpm:0,ready:false,park:false});
            pending=b.check(500);
        }
        await advance(1000);
        await Promise.all([work,pending]);
        await b.check(30000);
        assert.deepEqual(b.actions,open.concat(oem),cause);
        assert.equal(b.cfg.g30Handback,'manual',cause);
        assert(b.session.view().releasePending,cause);
        await b.session.stop();
    }
    for(const verdict of ['negative','malformed','APP_REQUEST_NOT_ACCEPTED','NOT_BUSY','exception','noReply']) {
        const b=await bench();
        b.reply(op=>{
            if (op==='adjust2' || op==='return1') return busy;
            if (op==='return2') {
                if (verdict==='exception') throw Error('transport refused: BUSY');
                if (verdict==='noReply') return 'NO_ERROR';
                return verdict;
            }
        });
        const work=b.check(0);
        if (verdict==='noReply') await advance(3000,2); // kit reply + hard deadline
        await work;
        assert.deepEqual(b.actions,open.concat(oem));
        assert(b.session.view().releasePending);
        assert.notEqual(b.session.view().banks[1].returnIssue,'busy');
        assert.equal(timers.size,0);
        await b.session.stop();
    }
    {
        // No replay of a failed adjustment and no backoff when P is unconfirmed.
        const b=await bench();
        b.live.park=false;
        b.reply(fault);
        await b.check(0);
        await b.check(30000);
        assert.deepEqual(b.actions,open.concat(oem));
        assert(b.session.view().releasePending);
        await b.session.stop();
    }
    {
        const b=await bench();
        await b.check(0);
        b.reply((op,n)=>op==='return2' && n===4?busy:null);
        const work=b.session.press('OEM');
        await advance(1000);
        await work;
        assert.equal(b.cfg.driveLink,'off');
        assert.equal(b.cfg.g30Handback,'');
        assert.deepEqual(b.actions,open.concat(oem,'return2'));
        assert(b.lines().includes('양쪽 순정 요청 수락'));
        await b.session.stop();
    }
    assert.equal(timers.size,0);
}
global.setTimeout=(fn,ms)=>{timers.set(fn,ms);return fn;};
global.clearTimeout=fn=>timers.delete(fn);
let ran=false;
process.on('beforeExit',()=>assert(ran,'unfinished busy scenario'));
cases().then(()=>{
    ran=true;
    console.log('PASS G30 busy discovery, both interruption stages, bounded OEM only, isolation and cancellation');
}).catch(e=>{ran=true;console.error(e);process.exitCode=1;}).finally(()=>Object.assign(global,native));
