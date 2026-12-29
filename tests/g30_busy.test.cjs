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
    const cfg={arm:'on',driveLink:'on',demo:'off',hold:'fast',...config.saved};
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
                if(d[0]===241){
                    scans++;
                    if(config.onRead && await config.onRead(scans))return busy;
                    return echo([15,26,config.changed && scans>1?32:16]);
                }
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
async function ignition() {
    const off={switchingOff:true,rpm:0,ready:false,park:false};
    const on={switchingOff:false,rpm:970,ready:true,park:true};
    const change=async(b,time,fields)=>{Object.assign(b.live,fields);await b.check(time);};
    {
        const b=await bench();
        await b.check(0);
        for(let i=1;i<=10;i++){
            await change(b,i*12000,off);
            assert.deepEqual(b.actions.slice(-2),oem);
            await change(b,i*12000+1000,on);
            assert.deepEqual(b.actions.slice(-2),open);
            assert.equal(b.actions.length,2+i*4);
            assert.equal(b.cfg.driveLink,'on');
            assert(b.session.view().holding);
        }
        await b.session.stop();
    }
    for(const opt of ['transient','busy','changed','moved','eco','disarm','disconnect','stop','cancel','rpm']) {
        const b=await bench({changed:opt==='changed'});
        b.reply((op,n)=>op==='adjust1' && (n===1||opt==='busy') ? busy : null);
        const start=b.check(0);
        await settle();
        assert.deepEqual(b.actions,['adjust1']);
        assert(b.lines().some(s=>s.includes('첫 열림 대기')));
        let pending;
        if(opt==='moved'){b.live.park=false;pending=b.check(100);b.live.park=true;}
        if(opt==='eco'){b.live.drive=7;pending=b.check(200);}
        if(opt==='disarm')b.cfg.arm='off';
        if(opt==='disconnect'){b.available(false);b.available(true);}
        if(opt==='stop')pending=b.session.stop();
        if(opt==='cancel')pending=b.session.press('OEM');
        if(opt==='rpm'){b.live.rpm=null;pending=b.check(300);}
        await advance(1000);
        await Promise.all([start,pending]);
        const expected=opt==='transient'?open:opt==='busy'?['adjust1']:opt==='cancel'?oem:[];
        assert.deepEqual(b.actions,['adjust1'].concat(expected),opt);
        assert(!b.session.view().releasePending && !b.cfg.g30Handback,opt);
        if(opt==='busy'){
            assert(b.session.view().waitingNetwork);
            await b.check(999);
            assert.deepEqual(b.actions,['adjust1','adjust1']);
            await b.check(1000);
            await b.check(25000);
            assert.deepEqual(b.actions,['adjust1','adjust1','adjust1']);
            b.reply(()=>null);
            await change(b,26000,off);
            await change(b,27000,on);
            assert.deepEqual(b.actions,['adjust1','adjust1','adjust1'].concat(open));
        }
        await b.session.stop();
    }
    for (const event of ['midshift','restart','reconnect']) {
        const b=await bench();
        b.reply((op,n)=>{
            if(n===1)return busy;
            if(event==='midshift' && n===2){b.live.park=false; b.check(990);}
        });
        const first=b.check(0);
        await settle();
        if(event==='restart'){
            Object.assign(b.live,off); b.check(200);
            Object.assign(b.live,on); b.check(500);
        }
        if(event==='reconnect'){b.available(false);b.available(true);}
        await advance(1000);
        await first;
        await settle();
        if(event==='midshift'){
            assert.deepEqual(b.actions,['adjust1','adjust1','return1']);
            assert(!b.session.view().holding);
        }else{
            assert.deepEqual(b.actions,['adjust1']);
            if(event==='reconnect')await change(b,2000,off);
            await change(b,3000,on);
            assert.deepEqual(b.actions,['adjust1'].concat(open),event);
            assert(b.session.view().holding);
        }
        await b.session.stop();
    }
    for (const phase of ['start','hold','refusal','generic','exception']) {
        const b=await bench();
        if(phase==='hold')await b.check(0);
        b.reply(op=>{
            if(op!=='adjust2')return null;
            if(phase==='exception')throw Error('APP_REQUEST_TEMPORARILY_NOT_ACCEPTED');
            return phase==='refusal'?'negative':phase==='generic'?'BUSY':busy;
        });
        await b.check(phase==='hold'?5000:0);
        const requests=b.actions.slice();
        assert(!b.session.view().releasePending);
        b.reply(()=>null);
        await change(b,6000,{rpm:0});
        await change(b,7000,on);
        await b.check(14000);
        assert.deepEqual(b.actions,requests,'no restart on RPM alone');
        await change(b,15000,off);
        await change(b,16000,on);
        assert.equal(b.scans(),2);
        if(phase==='start'||phase==='hold'){
            assert.deepEqual(b.actions,requests.concat(open),phase);
            assert(b.session.view().holding);
        }else{
            assert.deepEqual(b.actions,requests,phase);
            await b.session.press('DRIVE'); // verified hand-back, no prior OEM tap required
            assert.deepEqual(b.actions,requests.concat(open));
        }
        await b.session.stop();
    }
    for(const reboot of [true,false]){
        let b=await bench();
        await b.check(0);
        b.reply(op=>op==='return2'?busy:null);
        await change(b,1000,off);
        assert.deepEqual(b.actions,open.concat(oem));
        assert.match(b.cfg.g30Handback,/^stop:/);
        if(reboot){
            await b.session.stop();
            b=await bench({saved:b.cfg});
        }
        b.reply(()=>null);
        const previous=b.actions.slice();
        await change(b,3000,{...on,park:false});
        await change(b,3100,{park:true,drive:7});
        assert.deepEqual(b.actions,previous);
        await change(b,3200,{drive:4});
        assert.deepEqual(b.actions,previous.concat(oem,open));
        assert(b.session.view().holding);
        assert.equal(b.cfg.g30Handback,'');
        await b.session.stop();
    }
    console.log('PASS: 10 ignition cycles, no-menu startup, transient refusal, true OFF, stored recovery, guards');
}
async function connectivity(){
    const first=open.concat(oem);
    // A pending scan must not overlap a later timer tick. Time is measured
    // from completion of that scan, not from its start.
    {
        let finish;
        const b=await bench({onRead:n=>n===2 ? new Promise(r=>{finish=r;}) : false});
        b.reply(fault);
        await b.check(0);
        b.reply(()=>null);
        const pending=b.check(1000);
        await settle();
        for(let ms=1100;ms<=5000;ms+=100)await b.check(ms);
        assert.equal(b.scans(),2);
        assert.deepEqual(b.actions,first);
        finish(true);
        await pending;
        await b.check(5999);
        assert.equal(b.scans(),2);
        await b.check(6000);
        assert.deepEqual(b.actions,first.concat(oem,open));
        await b.session.stop();
    }
    {
        // Drop between two *accepted* hold cycles. No stale success and no
        // sending on an unavailable link. Both units must verify anew.
        const b=await bench();
        await b.check(0);
        b.available(false);
        assert(b.session.view().waitingNetwork);
        assert(!b.session.view().holding);
        await b.check(10000);
        assert.deepEqual(b.actions,open);
        assert.equal(b.scans(),1);
        b.available(true);
        await b.check(10100);
        assert.deepEqual(b.actions,open.concat(oem,open));
        assert(b.session.view().holding);
        for(let j=0;j<5;j++){
            b.available(false);b.available(true);
            await settle();
            await b.check(12100+j*2000);
        }
        assert.deepEqual(b.actions,open.concat(oem,open));
        assert(b.session.view().releasePending && !b.session.view().waitingNetwork);
        await b.session.stop();
    }
    for (const manual of [true,false]){
        const b=await bench();
        if(manual)await b.session.press('OPEN');
        else await b.check(0);
        if(!manual)Object.assign(b.live,{park:false,moving:true});
        await b.check(1100);
        b.available(false); b.available(true);
        await settle();
        await b.check(8000);
        assert.deepEqual(b.actions,open);
        assert(b.session.view().releasePending && !b.session.view().holding);
        await b.session.stop();
    }
    for(const cause of ['shift','manual','panic','stop','rpm','eco','stale','disarm','change','restart']){
        const b=await bench({changed:cause==='change'});
        b.reply(fault);
        await b.check(0);
        assert(b.session.view().waitingNetwork,cause);
        b.reply(()=>null);
        if(cause==='shift')b.live.park=false;
        if(cause==='manual')await b.session.press('OEM');
        if(cause==='panic')await b.session.setPanic(true);
        if(cause==='stop'||cause==='restart')await b.session.stop();
        if(cause==='rpm')b.live.rpm=0;
        if(cause==='eco')b.live.drive=7;
        if(cause==='stale')b.live.freshForReturn=false;
        if(cause==='disarm')b.cfg.arm='off';
        await b.check(200);
        Object.assign(b.live,{rpm:950,park:true,freshForReturn:true,drive:4});
        await b.check(1000);
        await b.check(15000);
        assert.deepEqual(b.actions,cause==='manual'?first.concat(oem):first,cause);
        if(cause==='manual')assert.equal(b.cfg.driveLink,'off');
        if(cause==='restart'){
            const next=await bench({saved:b.cfg});
            await next.check(1000);
            assert(!next.session.view().waitingNetwork);
            assert(next.session.view().releasePending);
            assert.deepEqual(next.actions,[]);
            await next.session.stop();
        }
        await b.session.stop();
    }
    for(const failure of ['busy','negative','malformed','timeout','stale','interrupt','again']){
        const b=await bench();
        b.reply(fault);
        await b.check(0);
        b.reply(op=>{
            if(failure==='again')return op==='adjust2'?busy:null;
            if(op!=='return2')return;
            if(failure==='stale'){b.live.park=false;b.check(1100);return;}
            if(failure==='interrupt'){b.available(false);return;}
            return failure==='busy'?busy:failure==='timeout'?'NO_ERROR':failure;
        });
        const work=b.check(1000);
        if(failure==='timeout')await advance(3000,2);
        await work;
        await settle();
        b.live.park=true;
        if(failure==='interrupt')b.available(true);
        await settle();
        for(let ms=2000;ms<45000;ms+=1000)await b.check(ms);
        assert.deepEqual(b.actions,failure==='again'?first.concat(oem,open,oem):first.concat(oem),failure);
        assert(!b.session.view().holding && !b.session.view().waitingNetwork,failure);
        if(failure!=='again')assert(b.session.view().releasePending,failure);
        await b.session.stop();
    }
    {
        // Eligibility must still be checked between the two new OPENs.
        const b=await bench();
        b.reply(fault);
        await b.check(0);
        b.reply(op=>{if(op==='adjust1'){b.live.park=false;b.check(1010);}});
        await b.check(1000);
        assert.deepEqual(b.actions,first.concat(oem,'adjust1','return1'));
        await b.check(12000);
        assert(!b.session.view().holding);
        await b.session.stop();
    }
    console.log('PASS G30 serial 1s probes, idle disconnect, manual locks, identity checks, cancellation and bounded recovery');
}
async function cases() {
    await ignition();
    await connectivity();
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
        let unavailable=true;
        const b=await bench({onRead:n=>n>1 && unavailable});
        if (repeat) await b.check(0);
        b.reply(repeat ? ()=>busy : fault);
        const at=repeat?5000:0;
        await b.check(at);
        const first=(repeat?open.concat('adjust1'):open).concat(oem);
        assert.deepEqual(b.actions,first);
        assert.match(b.cfg.g30Handback,/^manual:0F1A10:el:el$/);
        assert(b.lines().includes('통신 복구 대기'));
        assert(b.lines().some(s=>s.includes('1초 간격으로 통신 확인')));
        assert(!b.lines().some(s=>s.includes('순정 선택') || s.includes('다음 시동 대기')));
        assert(!b.session.view().holding && !b.lines().includes('5초마다 재요청'));
        await b.check(at+999);
        assert.equal(b.scans(),1);
        for(let j=1;j<=20;j++){
            await b.check(at+j*1000);
            assert.equal(b.scans(),j+1);
            await b.check(at+j*1000+999);
            assert.equal(b.scans(),j+1);
        }
        assert.deepEqual(b.actions,first);
        assert.match(b.cfg.g30Handback,/^manual:0F1A10:el:el$/);
        assert.equal(b.cfg.driveLink,'on');
        assert(b.session.view().releasePending);
        assert(!b.session.view().holding);
        unavailable=false;
        b.reply(()=>null);
        await b.check(at+21000);
        assert.deepEqual(b.actions,first.concat(oem,open));
        assert.equal(b.cfg.g30Handback,'');
        assert(b.session.view().holding && !b.session.view().waitingNetwork);
        assert(b.lines().includes('양쪽 요청 수락') && b.lines().includes('5초마다 재요청'));
        await b.check(at+25999);
        assert.deepEqual(b.actions,first.concat(oem,open));
        await b.check(at+26000);
        assert.deepEqual(b.actions,first.concat(oem,open,open));
        await b.session.stop();
    }
    {
        const b=await bench();
        let stale;
        b.reply((op,n,respond)=>{
            if(op==='return1') {stale=respond;return busy;}
            if(op==='adjust2')return 'BUSY'; // generic busy cannot grant automatic recovery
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
        b.reply(op=>op==='adjust2'?'BUSY':fault(op));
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
