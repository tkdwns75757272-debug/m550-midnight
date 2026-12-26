'use strict';
const { AutoFlap } = require('./auto');
const { observe } = require('./vehicle');

// One owner for the whole app lifetime. Opening, closing or repainting a
// screen does not send a request and cannot create a second hold timer.
function createSession(ctx, options) {
    const opt = options || {};
    const now = opt.now || (() => process.uptime() * 1000);
    const get = k => ctx.settings.get(k);
    const set = (k,v) => ctx.settings.set(k,v);
    let stopped = false, panic = false, refreshing = false, refreshAgain = false, nextScan = 0;
    let visible = () => false, paint = () => {}, timer = null, pending = null;
    let demoMode = 'OEM', lastLink = null;
    const permitted = () => !stopped && !panic && get('arm') === 'on' && ['off','auto'].indexOf(get('demo')) >= 0;
    const Controller = opt.Controller || require('./controller').Controller;
    const CancelHold = opt.CancelHold || require('./cancel_hold').CancelHold;
    const c = new Controller(ctx, {enabled:permitted});
    const signals = (opt.observe || observe)(ctx, () => run(auto.tick()), now);
    const live = () => signals.snapshot();
    const enabled = () => permitted() && !refreshing && !!(c.link && c.link.available);
    const auto = new AutoFlap({controller:c, get, set, live, enabled, now, onChange:() => paint()});
    function run(p) {
        return Promise.resolve(p).catch(() => {
            ctx.log.warn('제어 요청 오류 · 반복 중지');
            auto.fault = true;
            paint();
        });
    }
    const hold = new CancelHold(ctx, {
        window:() => !stopped && !panic && get('demo') !== 'on' && visible() === true && live().park === true,
        flapWindow:() => auto.ready && auto.plan().running && !c.state.releasePending,
        quiet:() => refreshing || !!c.state.busy || !!auto.inflight,
        fireFlap:() => run(auto.toggle()),
    });
    function refresh(start) {
        if (stopped) return Promise.resolve();
        if (pending) { refreshAgain = true; return pending; }
        refreshing = true;
        pending = Promise.resolve().then(async () => {
            try {
                do {
                    refreshAgain = false;
                    await auto.release();
                    if (stopped) break;
                    if (start) { start = false; await c.start(); }
                    else await c.refresh();
                    nextScan = now() + 15000;
                } while (refreshAgain && !stopped);
            } finally {
                pending = null;
                refreshing = false;
            }
            if (!stopped) { await auto.tick(); paint(); }
        });
        return run(pending);
    }
    function check() {
        if (stopped) return;
        signals.poll();
        if (permitted() && !refreshing && c.blocked && !c.state.releasePending && !c.state.busy &&
            c.link && c.link.available && live().ready && now() >= nextScan) {
            nextScan = now() + 15000;
            return refresh(false);
        }
        return run(auto.tick());
    }
    function press(action) {
        if (stopped) return Promise.resolve(false);
        if (action === 'OEM' && c.state.releasePending) return run(auto.press('OEM'));
        if (get('demo') === 'on' || get('arm') !== 'on') {
            if (get('demo') === 'on' || (get('demo') === 'auto' && live().rpm === null)) demoMode = action;
            paint();
            return Promise.resolve(false);
        }
        if (action !== 'OEM' && (panic || refreshing)) return Promise.resolve(false);
        return run(auto.press(action)).then(() => paint());
    }
    function view() {
        const d = live();
        const v = Object.assign({}, c.view(), auto.view(), {wheel:hold.view(), armedSetting:get('arm') === 'on'});
        v.lastRequest = c.state.requested;
        v.canManual = auto.plan().enabled;
        v.busy = !!(refreshing || auto.inflight || v.busy);
        v.releasePending = !!c.state.releasePending;
        v.demo = !v.releasePending && !auto.active && !v.busy && !auto.fault &&
            (get('demo') === 'on' || (get('demo') === 'auto' && !v.armedSetting && d.rpm === null));
        v.simulated = v.demo;
        if (v.demo) {
            v.driveName = '컴포트';
            v.note = {text:'데모 화면 · 차량 제어 안 함', warn:false};
            v.selected = demoMode;
            v.requested = demoMode === 'DRIVE' ? 'OPEN' : demoMode;
            v.holding = false;
            v.real = false;
            v.comm = 'NONE';
            v.accepted = null;
            v.banks = [0,1].map(() => ({present:false,accepted:null,commandedPct:null}));
        } else if (panic && !v.releasePending) v.note = {text:'제어 중지',warn:true};
        else if (permitted() && !refreshing && !enabled() && !v.releasePending && !auto.fault)
            v.note = {text:'차량 연결 대기',warn:true};
        return v;
    }
    function stop() {
        if (stopped) return auto.queue || Promise.resolve();
        stopped = true;
        if (timer != null) clearInterval(timer);
        hold.stop();
        signals.stop();
        return run(auto.release());
    }
    function setPanic(on) { panic = !!on; return refresh(false); }
    hold.start();
    ctx.settings.onChange(k => {
        if (stopped) return;
        if (k === 'arm' || k === 'demo') { demoMode = 'OEM'; refresh(false); }
        if (k === 'closeLimit' || k === 'hold') run(auto.tick());
        paint();
    });
    ctx.app.on('shutdown', stop);
    const ready = Promise.all([run(signals.start()), refresh(true).then(() => {
        if (!c.link || stopped) return;
        lastLink = !!c.link.available;
        c.link.onAvailable(on => {
            if (stopped || !!on === lastLink) return;
            lastLink = !!on;
            if (permitted() || auto.active || c.state.releasePending) refresh(false);
        });
    })]);
    if (opt.timer !== false) timer = setInterval(check, 100);
    return {ready, press, view, check, stop, setPanic,
        attach(isVisible, repaint) { visible = isVisible; paint = repaint; },
    };
}
module.exports = { createSession };
