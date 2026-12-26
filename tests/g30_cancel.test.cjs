'use strict';
// Runs exclusively on synthetic BDC samples, a virtual clock and a fake link.
const assert = require('assert').strict;
const {CancelHold, POLL_MS, HOLD_MS, DIDS, parseStored} = require('../apps/g30_flap/cancel_hold');
const KEY = 'xdriveWheelKey', MODE = 'xdriveWheel', TIME = 'xdriveWheelHold';
const valid = { [KEY]:'E4B4:5=01', [MODE]:'flap' };
const sample = (pressed, other) => {
    const data = Array(18).fill(0);
    data[5] = pressed;
    if (other !== undefined) data[other] = 1;
    return [0x62,0xE4,0xB4].concat(data);
};
const up = sample(0), down = sample(1);

function rig(initial) {
    const values = Object.assign({}, initial);
    const watchers = [];
    const settings = {
        get:k=>values[k],
        set(k,v) { values[k] = v; watchers.forEach(fn=>fn(k,v)); },
        onChange(fn) { watchers.push(fn); }
    };
    const r = {values, set:settings.set, now:0, inside:true, stationary:true, running:true,
        quiet:false, reads:[], calls:0, timers:0, wrong:0, answer:()=>up};
    r.link = {
        available:true,
        async read(addr, did, timeout) {
            r.reads.push([addr,did,timeout]);
            return r.answer();
        }
    };
    const w = r.w = new CancelHold({settings, log:{warn(){},info(){},error(){}}}, {
        link:r.link, now:()=>r.now, setTimer:(_,period)=>{ assert.equal(period,POLL_MS); ++r.timers; },
        window:()=>r.inside && r.stationary && r.running, flapWindow:()=>r.running, quiet:()=>r.quiet,
        fire:()=>++r.wrong, armed:()=>true,
        fireFlap:()=>{ ++r.calls; if (r.fire) return r.fire(); }
    });
    r.emit = (d,n=1) => { for (let i = 0; i < n; ++i) { r.now += POLL_MS; w.onReply(d); } };
    r.frame = async d => {
        r.answer = ()=>d;
        r.now += POLL_MS;
        await w.poll();
    };
    r.select = ()=>r.set(MODE,'learn');
    r.prime = ()=>{ r.emit(up,3); r.emit(down,12); };
    w.start();
    w.start();
    assert.equal(r.timers,1);
    return r;
}

async function test() {
    assert.deepEqual(DIDS,[0xE4B4]);
    assert.equal(HOLD_MS,3000);
    for (const fingerprint of [null,'','5=01','D081:5=01','E4B4:15=01','E4B4:5=00','E4B4:5=01,2=01',
        'E4B4:5=01!','E4B4:5=01\n','E4B4:555=01',{}]) {
        assert.equal(parseStored(fingerprint),null);
        const x = rig({[MODE]:'flap',[KEY]:fingerprint});
        await x.frame(up);
        x.emit(up,4); x.emit(down,20);
        assert.equal(x.reads.length,0);
        assert.equal(x.calls,0);
        assert(!x.w.view().learned && x.w.view().text.includes('학습'));
    }
    for (const mode of [undefined,'off','on','learn','other']) {
        const x = rig({[MODE]:mode, [KEY]:valid[KEY]});
        assert.equal(x.w.mode,'off');
        await x.frame(up);
        x.emit(up,4); x.emit(down,23); x.emit(up,3);
        assert.equal(x.reads.length+x.calls+x.wrong,0);
    }
    // Explicit learning in the foreground, confirmed release, then a restart.
    const l = rig();
    l.inside = false; l.select(); await l.frame(up);
    assert.equal(l.reads.length,0);
    l.inside = true;
    for (let i=0;i<3;i++) await l.frame(Buffer.from(up));
    for (let i=0;i<13;i++) await l.frame(Buffer.from(down));
    assert(l.w.view().text.includes('손을 떼'));
    await l.frame(up);
    assert(!l.w.view().learned);
    await l.frame(up);
    assert.deepEqual(l.values,valid);
    assert(l.w.view().learned);
    assert.equal(l.calls+l.wrong,0);
    assert.equal(l.reads.length,18);
    assert(l.reads.every(([address,did,ms])=>address===0x40 && did===0xE4B4 && ms<=POLL_MS));
    l.w.stop();
    const restored = rig(l.values);
    restored.inside = restored.stationary = false;
    restored.prime(); restored.emit(down);
    assert.equal(restored.calls,1);
    assert.equal(restored.wrong,0);

    // Ineligible, unrelated and ambiguous inputs cannot enroll a key.
    for (const bad of [sample(0,15),sample(0,2),sample(1,2),sample(1,15),sample(2),
        up.slice(1),[0x62,0xd0,0x81].concat(Array(14).fill(1)),null]) {
        const x=rig();
        x.select(); x.emit(up,3); x.emit(bad,16); x.emit(up,3);
        assert.equal(x.values[KEY],undefined);
        assert.equal(x.calls+x.wrong,0);
    }
    for (const condition of ['inside','stationary','running']) {
        const x=rig();
        x.select(); x.prime(); x[condition]=false;
        x.emit(down); x[condition]=true; x.emit(up,4);
        assert.equal(x.w.mode,'off');
        assert(!x.w.view().learned);
    }
    {
        const x=rig();
        x.select(); x.emit(up,3); x.emit(down,12); x.emit(up,2);
        assert(!x.w.view().learned,'short hold');
        x.prime(); x.emit(null); x.emit(down,16); x.emit(up,3);
        assert(!x.w.view().learned,'missing frame');
        x.prime(); x.emit(down); x.emit(up); x.emit(down); x.emit(up,3);
        assert(!x.w.view().learned,'inconsistent release');
        x.prime(); x.emit(down,40); x.emit(up,3);
        assert(!x.w.view().learned,'release too late');
        x.now+=46000; x.emit(up);
        assert.equal(x.w.mode,'off');
    }

    for (const sec of ['2','3','4','invalid',undefined]) {
        const x = rig(Object.assign({}, valid, {[TIME]:sec}));
        const ms = ['2','3','4'].includes(sec) ? Number(sec)*1000 : 3000;
        assert.equal(x.w.holdMs,ms);
        x.emit(down,25); // held at startup is not a new press
        x.emit(up,2); x.emit(down,ms/POLL_MS);
        assert.equal(x.calls,0);
        x.emit(down);
        assert.equal(x.calls,1);
        await Promise.resolve();
        x.emit(down,30);
        x.emit(up); x.emit(down,30);
        assert.equal(x.calls,1,'one physical hold or a single release glitch');
        x.emit(up,2); x.emit(down,ms/POLL_MS+1);
        assert.equal(x.calls,2);
        assert.equal(x.wrong,0);
    }

    const interruptions = [
        x=>x.emit(null,15), x=>x.emit(undefined), x=>x.emit(down.slice(0,-1)),
        x=>x.emit(down.concat(0)), x=>x.emit([0x62,0xD0,0x81].concat(down.slice(3))),
        x=>x.emit([0x7f,0x22,0x21]), x=>x.emit(sample(2)), x=>x.emit(sample(1,15)),
        x=>x.emit(sample('1')), x=>x.emit(sample(0.5)), x=>x.emit(sample(256)),
        x=>x.emit(sample(-1)), x=>x.emit(sample(NaN)), x=>x.emit({length:21}),
        x=>{ x.now+=500; }, x=>{ x.now-=700; }, x=>{ x.w.onReply(down); },
        x=>{ x.running=false; x.emit(down); x.running=true; },
        x=>{ x.set(MODE,'off'); x.set(MODE,'flap'); },
        x=>{ x.set(TIME,'2'); }, x=>{ x.set('arm','off'); x.set('arm','on'); },
        x=>{ x.set(KEY,'invalid'); x.set(KEY,valid[KEY]); },
        async x=>{ x.link.available=false; await x.frame(down); x.link.available=true; },
        async x=>{ x.quiet=true; await x.frame(down); x.quiet=false; },
        async x=>{ x.answer=()=>{throw Error('synthetic');}; await x.w.poll(); }
    ];
    for (const interrupt of interruptions) {
        const x=rig(valid);
        x.prime(); await interrupt(x); x.emit(down,25);
        assert.equal(x.calls,0,String(interrupt));
        x.emit(up,3); x.emit(down,16);
        assert.equal(x.calls,1,'fresh hold after '+interrupt);
    }
    // Eligibility or settings can change even inside one awaited read.
    for (const change of [
        x=>{x.now+=221;}, x=>{x.now-=1;}, x=>{x.link.available=false;}, x=>{x.quiet=true;},
        x=>{x.running=false;}, x=>{x.set(MODE,'off'); x.set(MODE,'flap');},
        x=>x.w.stop(), x=>x.w.poll()
    ]) {
        const x=rig(valid);
        x.prime(); x.now+=POLL_MS;
        x.answer=async()=>{await change(x);return down;};
        await x.w.poll();
        assert.equal(x.calls,0,String(change));
        x.w.stop(); x.emit(up,3); x.emit(down,20); await x.frame(down);
        assert.equal(x.calls,0);
        assert.equal(x.reads.length,1);
    }
    const no=rig();
    no.select(); await no.frame([0x7F,0x22,0x31]); await no.frame(up);
    assert.equal(no.reads.length,1);
    assert(no.w.view().text.includes('화면 버튼'));
    assert.equal(no.w.supported,false);
    assert(!no.w.view().learned);
    console.log('PASS Cancel only: explicit learning, release/restart, 2/3/4 s, '+interruptions.length+' interruptions, delayed replies, shutdown and unsupported reports.');
}
test().catch(err=>{console.error(err);process.exitCode=1;});
