'use strict';
// Offline fixtures only. No vehicle API, renderer, network, or wall clock.
const assert = require('assert').strict;
const cc = require('../apps/m550_midnight/checkcontrol');
const record = state => ({ccmId:40, activeState:state});
const menu = (a,b,c) => ({numberCheckControlMessage1:a,
    numberCheckControlMessage2:b, numberCheckControlMessage3:c});

function parsers() {
    assert.equal(cc.MASTER,'de.bmw.infotainment.checkcontrol.CheckControlMaster');
    assert.equal(cc.KOMBI,'de.bmw.infotainment.KombiIF');
    // The numeric CheckControlMaster enum has zero for active.
    for (const state of [0,'AKTIV','ACTIVE']) {
        assert.equal(cc.classify([record(state)]),'warning');
        assert.equal(cc.classify({basicList:{items:[record(1),record(state)]}}),'warning');
        assert.equal(cc.classify([null,record(state)]),'warning');
    }
    for (const state of [1,'INAKTIV','NICHT_AKTIV','INACTIVE'])
        assert.equal(cc.classify({basicList:[record(state)]}),'clear');
    for (const ccmId of [0,65535]) {
        assert.equal(cc.classify({ccmId,activeState:0}),'warning');
        assert.equal(cc.classify({ccmId,activeState:1}),'clear');
    }
    for (const ccmId of [undefined,null,true,false,'40',{},[],NaN,Infinity,-1,1.5,65536]) {
        for (const activeState of [0,1])
            assert.equal(cc.classify({basicList:[record(1),{ccmId,activeState}]}),'unknown');
    }
    for (const clear of [[],{basicList:[]},{value:{entries:[]}},[record(1),record(1)]])
        assert.equal(cc.classify(clear),'clear');
    const cycle={};
    cycle.value=cycle;
    const oversized=Array.from({length:1026},()=>record(1));
    for (const bad of [null,undefined,'',0,true,{},[{}],{unrelated:[]},{basicList:null},
        {ccmId:40},{activeState:1},{ccmId:null,activeState:1},record(false),record('0'),
        record(2),record('UNKNOWN'),[record(1),null],cycle,oversized])
        assert.equal(cc.classify(bad),'unknown');

    for (const empty of [0,65534])
        assert.equal(cc.menuState(menu(empty,empty,empty)),'clear');
    assert.equal(cc.menuState(menu(0,65534,0)),'clear');
    for (let index=0;index<3;index++) {
        const entries=[0,65534,0];
        for (const active of [1,40,275,65533]) {
            entries[index]=active;
            assert.equal(cc.menuState(menu(...entries)),'warning');
        }
        for (const bad of [65535,65536,-1,1.5,NaN,Infinity,null,undefined,false,'0']) {
            entries[index]=bad;
            assert.equal(cc.menuState(menu(...entries)),'unknown');
        }
        const incomplete=menu(0,0,0);
        delete incomplete['numberCheckControlMessage'+(index+1)];
        assert.equal(cc.menuState(incomplete),'unknown');
    }
    for (const bad of [undefined,null,{},[],1,''])
        assert.equal(cc.menuState(bad),'unknown');
    assert.equal(cc.menuState(menu(65535,0,40)),'warning');
}

// The mock intentionally ignores the requested timeout. This checks that
// the monitor enforces its own deadline even if a proxy resolves late.
function fixture(useMenu) {
    const reads=[], events=[];
    let now=0;
    const sub={available:true,proxy:{getValue(field,timeout) {
        return new Promise((resolve,reject)=>reads.push({field,timeout,resolve,reject}));
    }}};
    let current=sub;
    const monitor=cc.monitor(()=>now,()=>current,()=>events.push(monitor.status(now)),useMenu);
    return {
        monitor,sub,reads,events,
        replace:()=>{current={available:true,proxy:sub.proxy};},
        at:t=>{now=t;},
        poll:t=>{now=t;monitor.poll(t);},
        reply:async (index,t,value)=>{now=t;reads[index].resolve(value);await Promise.resolve();},
        clear:useMenu?menu(0,65534,0):{basicList:[]},
        warning:useMenu?menu(65534,40,0):[record(0)],
        field:useMenu?'statusMenuCCMessage':'basicList'
    };
}

async function interlock(useMenu) {
    // A disconnected, errored or replaced subscription cannot clear a
    // warning via an in-flight getter, even if its reply beats the deadline.
    for (const problem of ['disconnected','errored','replaced']) {
        const f=fixture(useMenu), m=f.monitor;
        m.receive(f.warning);
        f.poll(10);
        if (problem==='disconnected') f.sub.available=false;
        if (problem==='errored') f.sub.error='offline';
        if (problem==='replaced') f.replace();
        await f.reply(0,30,f.clear);
        f.sub.available=true;
        delete f.sub.error;
        assert.deepEqual(f.events,['warning'],problem);
        assert.notEqual(m.status(40),'clear',problem);
        f.poll(460);
        await f.reply(1,480,f.clear);
        assert.equal(m.status(480),'clear');
        assert.deepEqual(f.events,['warning','clear']);
    }
    {
        const f=fixture(useMenu), m=f.monitor;
        assert.equal(m.seen(),false);
        assert.equal(m.status(0),'unknown');
        f.poll(50);f.poll(51);f.poll(499);
        assert.equal(f.reads.length,1);
        assert.equal(f.reads[0].field,f.field);
        assert.equal(f.reads[0].timeout,350);
        // A timed-out getter may never resolve. Poll again at t+450.
        f.poll(500);
        assert.equal(f.reads.length,2);
        await f.reply(1,850,f.clear);
        assert.equal(m.seen(),true);
        assert.deepEqual(f.events,['clear']);
        assert.equal(m.status(499),'unknown');
        assert.equal(m.status(850),'clear');
        await f.reply(0,900,f.warning);
        assert.deepEqual(f.events,['clear']);
        // Age starts at request time, not when the reply arrived.
        assert.equal(m.status(1750),'clear');
        assert.equal(m.status(1751),'unknown');
        assert.equal(m.seen(),true);
    }
    {
        const f=fixture(useMenu), m=f.monitor;
        f.poll(0);
        f.at(10);m.receive(f.warning);
        await f.reply(0,20,f.clear);
        assert.equal(m.status(20),'warning');
        assert.deepEqual(f.events,['warning']);
        f.poll(450);
        f.at(500);m.receive({});
        await f.reply(1,530,f.clear);
        assert.equal(m.status(530),'unknown');
        assert.deepEqual(f.events,['warning','unknown']);
        f.at(550);m.receive(f.clear);
        assert.equal(m.status(550),'clear');
        f.sub.available=false;
        assert.equal(m.status(551),'unknown');
        f.poll(900);
        f.sub.available=true;f.sub.error='unavailable';
        assert.equal(m.status(901),'unknown');
        f.poll(902);
        assert.equal(f.reads.length,2);
    }
    {
        const f=fixture(useMenu), m=f.monitor;
        f.poll(100);
        await f.reply(0,451,f.clear);
        assert.equal(m.seen(),false);
        f.poll(550);
        await f.reply(1,549,f.clear);
        assert.equal(m.seen(),false);
        f.poll(1000);
        m.idle();
        f.poll(1002);
        assert.equal(f.reads.length,4);
        await f.reply(2,1010,f.clear);
        assert.equal(m.status(1010),'unknown');
        await f.reply(3,1020,f.warning);
        assert.equal(m.status(1020),'warning');
        assert.deepEqual(f.events,['warning']);
    }
    {
        const f=fixture(useMenu), m=f.monitor;
        f.poll(0);
        f.reads[0].reject(Error('Simulated timeout'));
        await Promise.resolve();await Promise.resolve();
        f.poll(450); // no reply at all
        f.poll(900);
        assert.equal(f.reads.length,3);
        assert.equal(m.status(900),'unknown');
        await f.reply(2,950,f.clear);
        assert.equal(m.status(950),'clear');
        f.sub.proxy.getValue=()=>{throw Error('Simulated proxy failure');};
        f.poll(1350);
        assert.equal(m.status(2151),'unknown');
        delete f.sub.proxy;
        f.poll(2200);
        assert.deepEqual(f.events,['clear']);
    }
}

async function run() {
    parsers();
    await interlock(false);
    await interlock(true);
    console.log('PASS: Check Control and KombiIF parser states, event ordering, deadlines, loss and expiry.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
