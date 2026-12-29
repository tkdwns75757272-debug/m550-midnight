'use strict';
// Exercise the same kit transport as the built app. No SDK or real vehicle.
// The only endpoint is an in-memory event source. No captured vehicle data.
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

async function simulate(failure) {
    const cfg = {arm:'on',driveLink:'on',hold:'fast',demo:'off'};
    let emit, time=0, interrupted=false, returns=0, opens=0;
    const vehicle = {ready:true,drive:4,rpm:1000,park:true,freshForReturn:true};
    const log = {warn(){},info(){},error(){}};
    const signals = {
        async proxy(){ return {}; },
        async on(_,name,fn){emit=fn;},
        async onAvailable(_,fn){fn(true);},
        async call(_,name,q){
            const bytes=Array.from(q.udsData);
            const response = data=>{
                emit({udsResponse:[0,0,0,0,0,0,q.targetAddress,0,0].concat(data)});
                return 'NO_ERROR';
            };
            const reply=extra=>response([q.serviceID+64].concat(bytes.slice(0,3),extra||[]));
            if(bytes.length===2) {
                if(bytes[0]===241) return reply([15,26,16]);
                return reply([3,232]);
            }
            if(bytes.length>3){opens++;return reply();}
            returns++;
            if(interrupted) {
                if(failure==='call') throw new Error('untrusted detail');
                if(failure==='response') return response([127,q.serviceID]);
                if(failure==='refused') return response([127,q.serviceID,34]);
                if(failure==='busy') return {TasuErrorEnum:'APP_REQUEST_TEMPORARILY_NOT_ACCEPTED'};
                if(failure==='transport') return 'APP_REQUEST_NOT_ACCEPTED';
            }
            return reply();
        }
    };
    const ctx={signals,log,app:{on(){}},settings:{
        get:k=>cfg[k],set(k,v){cfg[k]=v;},onChange(){}
    }};
    class Wheel { start(){} stop(){} view(){return {};} }
    const session=createSession(ctx,{Controller,CancelHold:Wheel,timer:false,now:()=>time,
        observe:()=>({start(){},poll(){},stop(){},snapshot:()=>vehicle})});
    await session.ready;
    assert.equal(opens,2);
    interrupted=true;
    Object.assign(vehicle,{ready:false,switchingOff:true,rpm:0,park:false});
    await session.check();
    assert.equal(returns,2);
    assert.equal(session.view().waitingReturn,failure==='busy');
    Object.assign(vehicle,{ready:true,switchingOff:false,rpm:1100,park:true});
    for(time=100;time<=15000;time+=100)await session.check();
    const v=session.view(), labels=frame(v).lines;
    assert.equal(v.selected,'DRIVE');
    assert.equal(v.releasePending,true);
    assert.equal(v.holding,false);
    // Only undispatched OEM at verified shutdown qualifies. If still busy
    // at the single parked check, both requests stay locked and no OPEN.
    assert.equal(returns,failure==='busy'?4:2);
    assert.equal(v.waitingReturn,false);
    assert.match(cfg.g30Handback,/^manual/);
    assert.equal(opens,2);
    assert.deepEqual(v.banks.map(b=>b.returnIssue),[failure,failure]);
    const label={busy:'진단 통신 사용 중',transport:'통신 요청 거절',call:'통신 호출 오류',
                 response:'응답 형식 오류',refused:'제어기 거부'}[failure];
    assert.equal(labels.filter(t=>t===label).length,2);
    assert(labels.includes('자동 제어 중지'));
    assert(!JSON.stringify(v).includes('untrusted detail'));
    await session.stop();
}
(async()=>{
    for(const f of ['busy','transport','call','response','refused']) await simulate(f);
    console.log('PASS: transport error categories, one verified restart check, no false success');
})().catch(e=>{console.error(e);process.exitCode=1;});
