'use strict';
// Pure policy tests. Virtual monotonic time, no diagnostic modules.
const assert = require('assert').strict;
const {AutoFlap, flapFor, modeName} = require('../apps/g30_flap/auto');
const {createSession} = require('../apps/g30_flap/session');
const {observe, FIELDS} = require('../apps/g30_flap/vehicle');
const spec = require('../apps/g30_flap/app.json');
function bench(stored, initial) {
    const cfg = Object.assign({hold:'fast',closeLimit:'4000'},stored);
    const d = Object.assign({ready:true, rpm:900, drive:4, gear:'P'},initial);
    let t = 0;
    const sent = [];
    const c = {real:true, blocked:false, state:{}, ok:true, async setMode(requested, guard) {
        if (guard) assert(guard());
        sent.push(requested);
        return {requested,accepted:this.ok};
    }};
    const a = new AutoFlap({controller:c, get:k => cfg[k], set:(k,v) => {cfg[k]=v;}, live:() => d,
        enabled:() => cfg.arm !== 'off', now:() => t});
    return {a,c,d,cfg,sent, async step(ms, change) { t += ms; Object.assign(d,change); await a.tick(); }};
}
const wait = () => new Promise(resolve => setImmediate(resolve));
async function policy() {
    for (const k of [1,2,3,4,5,6,10,'SPORT_DYNAMIC','SPORT_EXPERT','Sport Individual','SPORT+','COMFORT',
        'COMFORT_STANDARD','COMFORT_PLUS','COMFORT_INDIVIDUAL','ADAPTIVE']) {
        assert.equal(flapFor(k),'OPEN'); assert(/[가-힣]/.test(modeName(k)));
        const b = bench({}, {drive:k, rpm:null});
        for (const rpm of [null,undefined,0,400,NaN,Infinity,'900']) await b.step(1,{rpm});
        assert.deepEqual(b.sent,[]);
        await b.step(1,{rpm:400.25});
        assert.deepEqual(b.sent,['OPEN']);
        await b.step(4999,{gear:'D',rpm:6750});
        assert.deepEqual(b.sent,['OPEN']);
        await b.step(1); await b.step(5000,{gear:'S'}); await b.step(5000,{gear:'M'});
        assert.deepEqual(b.sent,['OPEN','OPEN','OPEN','OPEN']);
        assert(b.a.view().holding);
    }
    for (const drive of [7,8,9,'ECO_PRO_EFFICIENT','Eco Pro+', 'ECO_PRO_INDIVIDUAL']) {
        assert.equal(flapFor(drive),'OEM');
        const b = bench({}, {drive});
        await b.step(1); await b.a.press('OPEN'); await b.a.press('CLOSED');
        assert.deepEqual(b.sent,[]);
        await b.step(1,{drive:1}); await b.step(1,{drive:3}); await b.step(1,{drive});
        await b.step(60000); await b.step(1,{drive:10});
        assert.deepEqual(b.sent,['OPEN','OEM','OPEN']);
    }
    for (const drive of [null,false, true, 1.1,0,11,15,63,'','INVALID_SPORT','__proto__','NOT_COMFORT',{}]) {
        assert.equal(flapFor(drive), null);
        const b = bench(); await b.step(0); await b.step(1,{drive}); await b.step(5000);
        assert.deepEqual(b.sent,['OPEN','OEM']);
    }
    const b = bench({hold:'on'},{ready:false});
    await b.step(1); await b.a.press('OPEN'); assert.deepEqual(b.sent,[]);
    await b.step(1,{ready:true}); await b.step(14999); assert.equal(b.sent.length,1);
    await b.step(1); await b.step(0,{rpm:400}); await b.step(0,{rpm:900});
    assert.deepEqual(b.sent,['OPEN','OPEN','OEM']);
    await b.step(4999);assert.equal(b.sent.length,3);
    await b.step(1);assert.deepEqual(b.sent,['OPEN','OPEN','OEM','OPEN']);
    for (const bad of [{rpm:null},{ready:false},{drive:null}]) {
        const flutter = bench();
        await flutter.step(0);
        for(let i=0;i<6;i++) {
            await flutter.step(1000,bad);
            await flutter.step(100,{ready:true,rpm:910,drive:4});
        }
        assert.deepEqual(flutter.sent,['OPEN','OEM']);
        assert(flutter.a.view().note.text.includes('신호 안정 대기'));
        await flutter.step(4999);assert.equal(flutter.sent.length,2);
        await flutter.step(1);assert.deepEqual(flutter.sent,['OPEN','OEM','OPEN']);
    }
    b.cfg.hold='off'; await b.step(150000); assert.equal(b.sent.length,4); assert(!b.a.view().holding);
    await b.a.toggle(); assert.equal(b.cfg.driveLink,'off'); assert.equal(b.sent[4],'OEM');
    const restarted = bench(b.cfg); await restarted.step(1); assert.deepEqual(restarted.sent,[]);
    await restarted.a.toggle(); assert.equal(restarted.cfg.driveLink,'on');
    const next = bench(restarted.cfg); await next.step(1); assert.deepEqual(next.sent,['OPEN']);
    await next.a.press('CLOSED'); await next.step(1,{rpm:4000}); assert(next.a.view().note.text.includes('일시'));
    await next.step(1,{rpm:3501}); await next.step(1,{rpm:3500}); await next.step(1,{rpm:null});
    await next.step(1,{rpm:900});
    assert.deepEqual(next.sent,['OPEN','CLOSED','OEM','CLOSED','OEM']);
    await next.a.press('OPEN'); await next.step(30000,{rpm:6880,gear:'D'}); assert.equal(next.sent[5],'OPEN');
    await next.a.press('OEM'); await next.step(1,{drive:1}); assert.equal(next.sent.length,7);
    const lost = bench(); lost.c.ok=false; await lost.step(1); await lost.step(1e5);
    assert.equal(lost.sent.length,1); assert(!lost.a.view().holding); assert(lost.a.view().note.warn);
    lost.c.ok=true; await lost.a.press('DRIVE'); assert(lost.a.view().holding);
    lost.cfg.arm='off'; await lost.step(0); assert.equal(lost.sent[2],'OEM');
    const slow = bench();
    let resolve;
    slow.c.setMode = (requested,guard) => {
        slow.sent.push(requested);
        if (requested === 'OEM') return Promise.resolve({requested,accepted:true});
        return new Promise(r => { resolve = () => {assert(!guard()); r({requested,accepted:true});}; });
    };
    const start=slow.a.tick(); await wait();
    slow.d.drive=7; slow.a.tick(); slow.a.tick();
    resolve(); await start;
    assert.deepEqual(slow.sent,['OPEN','OEM']); assert(!slow.a.view().holding);
}
function virtualSignals() {
    const entries = {};
    const signals = {
        async proxy(id) {return (entries[id]={handlers:{}});},
        async on(s,key,fn) {s.handlers[key]=fn;},
        async onAvailable(s,fn) {s.available=fn; fn(true);}
    };
    const emit=(key,value) => {
        const [id,field,attr]=FIELDS[key]; entries[id].handlers[field]({[attr]:value});
    };
    return {signals,emit,proxy:key => entries[FIELDS[key][0]]};
}
async function telemetry() {
    let time=0;
    const bus=virtualSignals();
    const s=observe(bus,()=>{},()=>time);
    await s.start();
    bus.emit('drive',1);bus.emit('gear',1);bus.emit('speed',0);bus.emit('power',7);bus.emit('rpm',1601);
    assert(!s.snapshot().ready);assert.equal(s.snapshot().rpm,400.25);
    bus.emit('power','FAHREN');assert(s.snapshot().park);
    time=1801;bus.emit('speed',0);bus.emit('gear','D');
    assert.strictEqual(s.snapshot().rpm,null); assert(!s.snapshot().park);
    for (const val of ['1200', 65535, -1, 1.2, null, NaN, true]) {
        bus.emit('rpm',val);assert.strictEqual(s.snapshot().rpm,null);
    }
    let finish;
    bus.proxy('rpm').getValue=()=>new Promise(r=>{finish=r;});
    time+=700;s.poll();bus.emit('rpm',0);finish({actualValueRPMEngineCrankshaft:3600});await wait();
    assert.equal(s.snapshot().rpm,0);
    bus.emit('rpm',3600);bus.proxy('rpm').available(false);bus.emit('rpm',4000);bus.proxy('rpm').available(true);
    assert.strictEqual(s.snapshot().rpm,null);
    time+=5000;assert.strictEqual(s.snapshot().drive,null);
    bus.emit('power',12);assert(!s.snapshot().ready);assert(s.snapshot().switchingOff);
    bus.emit('power','WOHNEN');assert(s.snapshot().switchingOff);
    bus.emit('power','FAHREN');assert(!s.snapshot().switchingOff);
    assert(!s.snapshot().freshForReturn);
    bus.emit('speed',0);bus.emit('drive',4);bus.emit('rpm',4000);
    assert(!s.snapshot().freshForReturn);
    bus.emit('gear','P');
    assert(s.snapshot().freshForReturn && s.snapshot().park);
    bus.emit('speed',1);assert(!s.snapshot().park && s.snapshot().moving);
    bus.emit('power',12);bus.emit('power',10);
    assert(!s.snapshot().freshForReturn && !s.snapshot().moving);
    assert.strictEqual(s.snapshot().rpm,null);
    assert.strictEqual(s.snapshot().drive,null);
    assert(!s.snapshot().park);
    bus.proxy('power').available(false);assert(!s.snapshot().switchingOff);s.stop();
}
async function session() {
    const bus=virtualSignals();
    const changes=[], sent=[], shutdown=[];
    const cfg=Object.fromEntries(spec.settings.map(x=>[x.key,x.default]));
    assert.equal(spec.autostart,true);assert.equal(cfg.arm,'off');assert.equal(cfg.xdriveWheel,'off');
    const settings={get:k=>cfg[k],set(k,v){cfg[k]=v;changes.forEach(f=>f(k,v));},onChange(f){changes.push(f);}};
    const ctx={settings,app:{on(k,f){assert.equal(k,'shutdown');shutdown.push(f);}},signals:bus.signals,
        log:{warn(msg){throw Error(msg);}}};
    let t=0, hold, reboot=0;
    class FakeController {
        constructor(ctx,opts) {this.gate=opts.enabled;this.state={};this.link={available:true,onAvailable(){}};}
        async start() {++reboot;await this.refresh();}
        async refresh() {this.real=this.gate();}
        async setMode(requested) {
            if (requested!=='OEM') assert(this.gate());
            sent.push(requested);return {requested,accepted:true};
        }
        view(){return {real:this.real};}
    }
    class FakeHold {
        constructor(ctx,opts){hold=opts;}
        view(){return {};} start(){} stop(){}
    }
    const s=createSession(ctx,{Controller:FakeController,CancelHold:FakeHold,now:()=>t,timer:false});
    await s.ready;assert.equal(reboot,1);assert.equal(shutdown.length,1);
    bus.emit('gear','P'); bus.emit('speed',0);bus.emit('drive',4);bus.emit('power',10);bus.emit('rpm',3200);
    await s.check(); assert(!hold.window());s.attach(()=>true,()=>{});assert(hold.window());
    await s.press('OPEN');assert.deepEqual(sent,[]);
    settings.set('demo','on');settings.set('arm','on');await wait();await s.press('DRIVE');
    assert(s.view().demo); assert.deepEqual(sent,[]);assert(!hold.window());
    settings.set('demo','off');await wait();assert.deepEqual(sent,['OPEN']);
    s.attach(()=>false,()=>{});assert(!hold.window());assert(hold.flapWindow());
    bus.emit('gear','D');bus.emit('speed',5120);bus.emit('rpm',26000);await wait();assert.deepEqual(sent,['OPEN']);
    for(t=1000;t<=5000;t+=1000) {
        bus.emit('drive',1);bus.emit('rpm',26000);await s.check();
    }
    assert.deepEqual(sent,['OPEN','OPEN']);
    settings.set('arm','off');await wait();assert.equal(sent[2],'OEM'); assert(!hold.flapWindow());
    settings.set('arm','on');await wait();assert.equal(sent[3],'OPEN');
    settings.set('demo','on');await wait();assert.equal(sent[4],'OEM');
    await s.check();await wait();assert.equal(sent.length,5);
    settings.set('demo','auto');await wait();assert.equal(sent[5],'OPEN');
    await hold.fireFlap(); assert.equal(sent[6],'OEM');assert.equal(cfg.driveLink,'off');
    await s.press('DRIVE');assert.equal(sent[7],'OPEN');
    await shutdown[0]();assert.equal(sent[8],'OEM');await s.check();assert.equal(sent.length,9);
}
(async()=>{
    await policy();await telemetry();await session();
    console.log('PASS G30 mode policy, RPM transitions, hold, stale/lost fields, startup, disarm, demo, shutdown');
})().catch(e=>{console.error(e);process.exitCode=1;});
