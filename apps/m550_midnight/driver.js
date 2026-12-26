'use strict';

// A motion sample is not a start event. Only the transition to READY can arm
// automatic cinema. A late start in READY may attach live dials directly in P.
const makePanel = require('./panel');
const createGear = require('./gear');
const makeTelemetry = require('./telemetry');
const conditionOf = require('./kit/car').conditionOf;
const STATE = 'de.bmw.infrastructure.VehicleCondition';
const BOX = 'de.bmw.infrastructure.VehicleInformation';
const SPEED = 'de.bmw.infotainment.vehicle.Vehicle2';
const PROGRAM = 'de.bmw.infotainment.misc.MDrive';
const MAX_AGE = 500;
module.exports = function create(ctx, options) {
    const opts = options || {};
    const now = opts.now || (() => process.uptime()*1000);
    const get = key => ctx.settings.get(key);
    const enabled = () => get('mapConfirmed23')===true;
    const gear = createGear();
    const sub = Object.create(null);
    const alive = k => !!sub[k] && sub[k].available===true && !sub[k].error;
    const linked = () => alive(STATE) && alive(BOX) && alive(SPEED);
    const warn = e => ctx.log.warn('Midnight ' + (e && e.message || e));
    let detail=false, detailTimer=null, previewOK=false;
    let closed=false, stopped=false, session=null, timer=null, tel=null;
    let power=null, armed=false, spent=false, neverReady=true, wasLinked=false;
    let stamp=-Infinity, raw=null, seq=0, nextPoll=0, lastPoll=0;
    let reporter=null, message=enabled()?'Enabled - waiting for READY':'Off - preview in P';
    const status = s => {
        message=s;
        if (reporter) { try { reporter(s); } catch (_) {} }
    };
    function fresh(t) {
        return raw!==null && t>=stamp && t-stamp<MAX_AGE;
    }
    function park(t) {
        return power===10 && linked() && fresh(t) && raw===0 && gear.read(t).park;
    }
    function clearSpeed() { stamp=-Infinity; raw=null; ++seq; nextPoll=0; }
    function finish(s) {
        const old=session;
        session=null;
        if (timer) clearInterval(timer);
        timer=null;
        ++seq;
        if (old && old.panel) old.panel.close();
        if (old && !old.live && !old.side) previewOK=s==='Preview complete';
        if (s) status(s);
    }
    function fail(e) { warn(e); finish('Stopped - display unavailable'); }
    function speed(v, measured) {
        const x=v && typeof v==='object' ? v.speedVehicleCentreOfGravity : null;
        ++seq;
        if (!Number.isInteger(x) || x<0 || x>330*64) {
            raw=null; stamp=-Infinity;
            if (session) finish('Stopped - invalid speed');
            return;
        }
        raw=x; stamp=measured;
    }
    // Getters are a fallback at standstill. An older response cannot replace a notification.
    function poll(t) {
        const s=sub[SPEED];
        if (!alive(SPEED) || t<nextPoll || (t-stamp<105 && fresh(t)) || !s.proxy || !s.proxy.getValue) return;
        nextPoll=t+135;
        const token=++lastPoll, gen=seq;
        try {
            s.proxy.getValue('statusCarSpeed2',220).then(function(v) {
                if (closed || (!session && !detail) || seq!==gen || lastPoll!==token || !alive(SPEED) || now()-t>210) return;
                speed(v,t);
                check();
            }).catch(()=>{});
        } catch (_) {}
    }
    function mode(t) {
        if (closed || !session || power!==10 || !linked() || !fresh(t)) return 'off';
        const g=gear.read(t);
        if (!g.stage || g.stage==='R' || (g.park && raw!==0)) return 'yield';
        if (g.park && raw===0) return 'park';
        return g.stage==='D' || g.stage==='N' ? 'live' : 'off';
    }
    function check() {
        const a=session;
        if (!a) return;
        const t=now();
        if (power!==10) return finish('Waiting for READY');
        if (wasLinked && !linked()) {
            gear.clear(); clearSpeed();
            return finish('Stopped - vehicle signal lost');
        }
        if (!a.panel) {
            const g=gear.read(t);
            if (raw!==0 && fresh(t) || (g.stage && !g.park)) {
                a.intro=false;
                return finish('Requires P at start');
            }
            if (!park(t)) a.stable=null;
            return;
        }
        const m=mode(t);
        if (m==='off') return finish('Stopped - stale or missing signal');
        if (!a.live && m!=='park') return finish('Preview ended');
        if (gear.read(t).stage==='R') return finish('Reverse - stopped');
        // During P -> D the two event groups may arrive on separate ticks.
        // Withdraw the intro on the first loss of Park, without waiting for the second event.
        if (m!=='park') {
            a.intro=false;
            a.panel.interrupt(m==='yield');
        }
        if (m==='yield') {
            if (a.hold===null) a.hold=t;
            else if (t-a.hold>600) return finish('Stopped - check gear signal');
        } else a.hold=null;
    }
    function sample() {
        const t=now(), g=gear.read(t);
        if (!g.label || !fresh(t)) throw Error('Unavailable speed or gear');
        const d=tel.read();
        d.speed=raw/64;
        d.gearLabel=g.label;
        d.program=g.program;
        return d;
    }
    function tick() {
        const a=session;
        if (closed || !a) return;
        try {
            if (linked()) wasLinked=true;
            if (!alive(PROGRAM) && sub[PROGRAM]) gear.program(null,now());
            check();
            if (session!==a) return;
            const t=now();
            poll(t);
            if (a.panel) {
                tel.poll();
                a.panel.tick();
                return;
            }
            if (t>=a.until) return finish('No READY, P or fresh speed');
            const p=park(t);
            if (!p) { if (a.startedParked) finish('Requires P at start'); return; }
            if (p && a.stable===null) { a.stable=t; a.startedParked=true; }
            if (p && t-a.stable<350) return;
            ensureTelemetry();
            if (!detail) tel.reset();
            status(a.side?'Checking panel':'Checking map slot');
            const createPanel=a.side?require('./sides'):(opts.panel||makePanel);
            a.panel=createPanel({
                mode:()=>session===a?mode(now()):'off',
                now:now, live:a.live, intro:a.intro && p,
                data:sample, get:get, status:status, warn:warn,
                presented:()=>{
                    if (a.save && session===a && previewOK && park(now())) {
                        ctx.settings.set('mapConfirmed23',true);
                        a.save=false;
                        stopped=false;
                    }
                },
                end:s=>{ if (session===a) finish(s); }
            });
            a.panel.open();
        } catch(e) { fail(e); }
    }
    function start(live, intro, side) {
        if (side && (live || intro)) return;
        if (closed || session) return;
        if (power!==10) return status('Needs READY and P');
        const t=now(), g=gear.read(t);
        if ((g.stage && !g.park) || (fresh(t) && raw!==0)) return status('Needs confirmed P');
        wasLinked=linked();
        nextPoll=0;
        session={panel:null,side:!!side,live:live,intro:intro,until:t+7500,stable:null,hold:null,startedParked:false};
        status('Checking P and speed');
        if (!opts.manualClock) timer=setInterval(tick,25);
        tick();
    }
    function powerEvent(v) {
        const n=conditionOf(v && v.statusConditionVehicle), old=power;
        power=n;
        if (n!==10) {
            previewOK=false;
            if (session) finish('Waiting for READY');
            if (n===12 || n===undefined || old===10) { gear.clear();clearSpeed(); }
            if (n===1 || n===2 || n===3 || n===5) {
                armed=true;spent=false;stopped=false;
            } else if (n===7 || n===8) {
                if (!spent) armed=true;
            } else armed=false;
            if (n===12) { stopped=false;spent=false; }
            return;
        }
        if (old===10) return;
        const auto=armed && !spent, late=neverReady;
        neverReady=false;spent=true;armed=false;
        if (!stopped && enabled() && (auto || late)) start(true,auto);
    }
    function watch(iface,map) {
        const wrapped={};
        Object.keys(map).forEach(k=>{
            wrapped[k]=v=>{
                if (closed) return;
                try { map[k](v); check(); } catch(e) { fail(e); }
            };
        });
        try {
            Promise.resolve(ctx.signals.watch(iface,'1',wrapped,ctx.log)).then(s=>{
                sub[iface]=s;
                if (!closed && (!s || s.error) && iface!==PROGRAM) finish('Missing vehicle interface');
            }).catch(e=>{if (iface!==PROGRAM) fail(e);});
        } catch(e) { if (iface!==PROGRAM) fail(e); }
    }
    watch(BOX,{statusGearboxDrive:v=>gear.box(v,now()),DataPowerTrain2:v=>gear.powertrain(v,now())});
    watch(SPEED,{statusCarSpeed2:v=>speed(v,now())});
    watch(STATE,{VehicleCondition:powerEvent});
    watch(PROGRAM,{dataDisplayGearbox:v=>gear.program(v,now())});
    ctx.settings.onChange(function (key) {
        if (closed || key!=='look') return;
        status(session && !park(now())?'Colour saved for next start':'Colour saved');
    });
    function ensureTelemetry() {
        if (!tel) tel=makeTelemetry(ctx,now,()=>detail||!!(session && session.panel));
    }
    function setDetail(on) {
        if (detail===on || closed) return;
        detail=on;
        if (detailTimer) clearInterval(detailTimer);
        detailTimer=null;
        if (!detail) return;
        if (session && !session.live) finish('Preview ended');
        ensureTelemetry();
        if (!session) tel.reset();
        function refresh() {
            if (!detail || closed || (session && session.panel)) return;
            try { poll(now()); tel.poll(); } catch (e) { warn(e); clearSpeed(); }
        }
        refresh();
        if (!opts.manualClock) detailTimer=setInterval(refresh,100);
    }
    function readDetail() {
        if (closed || !detail || !tel || power!==10 || !linked() || !fresh(now())) return null;
        const g=gear.read(now());
        if (!g.label || g.stage==='R' || (g.park && raw!==0)) return null;
        return sample();
    }
    function shutdown() {
        if (closed) return;
        setDetail(false);closed=true;reporter=null;gear.clear();clearSpeed();finish();
    }
    if (ctx.app && ctx.app.on) ctx.app.on('shutdown',shutdown);
    return {
        setDetail:setDetail, readDetail:readDetail,
        leavePreview() { if (session && !session.live) finish('Preview ended'); },
        observe(fn) { reporter=fn;status(message); },
        sides() {
            if (session && session.live) return status('Disable live mode to preview');
            if (!session) { previewOK=false; start(false,false,true); }
        },
        preview() {
            if (session && session.live) return status('Disable live mode to preview');
            if (!session) { previewOK=false; start(false,true); }
        },
        enable() {
            if (closed || (session && session.live)) return;
            if (power!==10 || !gear.read(now()).park) return status('Enable only in READY and P');
            if (fresh(now()) && raw!==0) return status('Enable only at rest');
            if (session || !previewOK) return status('Finish preview in P first');
            if (!park(now())) return status('Needs confirmed P');
            start(true,false);
            if (session) session.save=true;
        },
        stop() {
            stopped=true;previewOK=false;
            finish('Disabled - original display');
            ctx.settings.set('mapConfirmed23',false);
        },
        tick:tick, shutdown:shutdown
    };
};
