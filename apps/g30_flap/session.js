'use strict';
const { AutoFlap } = require('./auto');
const { observe } = require('./vehicle');

// Discovery is read-only. The hold setting in AutoFlap controls writes.
const STARTUP_RETRY_MS = 1000;
const IDLE_RETRY_MS = 15000;

// The kit updates memory even when saving settings fails. Verify only the
// programme fields at startup and after changes, never on the polling timer.
function savedProgramme(settings) {
    if (!settings.file) return null;
    try {
        const fs = require('fs');
        if (!fs.existsSync(settings.file) && settings.get('arm') === 'off' &&
            settings.get('driveLink') === undefined) return null;
        const stored = JSON.parse(fs.readFileSync(settings.file, 'utf8'));
        return ['arm','driveLink','demo'].every(k => stored[k] === settings.get(k)) &&
            (stored.arm !== 'on' || stored._reset_arm === settings.get('_reset_arm'));
    } catch (_) { return false; }
}

// One owner for the whole app lifetime. Opening, closing or repainting a
// screen does not send a request and cannot create a second hold timer.
function createSession(ctx, options) {
    const opt = options || {};
    const now = opt.now || (() => process.uptime() * 1000);
    const get = k => ctx.settings.get(k);
    const set = (k,v) => ctx.settings.set(k,v);
    let stopped = false, panic = false, refreshing = false, refreshAgain = false;
    let lastScan = -Infinity, recheck = false;
    let recovery = null, lastReturn = -Infinity;
    let saved = savedProgramme(ctx.settings);
    let visible = () => false, paint = () => {}, timer = null, pending = null;
    let demoMode = 'OEM', lastLink = null;
    let parkEpoch = 0;
    const permitted = () => !stopped && !panic && get('arm') === 'on' && ['off','auto'].indexOf(get('demo')) >= 0;
    const Controller = opt.Controller || require('./controller').Controller;
    const CancelHold = opt.CancelHold || require('./cancel_hold').CancelHold;
    const c = new Controller(ctx, {enabled:permitted, retryWindow, now, monitor});
    const signals = (opt.observe || observe)(ctx, onSignal, now);
    const live = () => signals.snapshot();
    // A deferred hand-back cannot outlive this uninterrupted parked window.
    // Immediate OEM hand-back remains available outside it as before.
    function retryWindow() {
        const d = live();
        return permitted() && saved !== false && !refreshing && !recheck && !recovery && d.ready === true &&
            !d.switchingOff && d.park === true && !d.moving && d.freshForReturn === true ? parkEpoch : null;
    }
    const enabled = () => permitted() && !refreshing && !recheck && !!(c.link && c.link.available) &&
        (!recovery || (recovery.opening && !recovery.cancelled && live().park === true));
    const auto = new AutoFlap({controller:c, get, set, live, enabled, now, onChange:() => paint()});
    function monitor(idle) {
        return parkedForReturn() && get('driveLink') === 'on' && !refreshing && !auto.forceRelease &&
            !auto.retry && auto.resumeAt === null && !hold.learning &&
            (!idle || (!recovery && auto.active && !auto.fault && !auto.inflight && auto.sent === 'OPEN'));
    }
    // The head unit may outlive the engine. Never carry the old successful
    // discovery into the next ignition cycle or treat signal loss as a start.
    function trackShutdown() {
        if (live().switchingOff) {
            if (c.network) cancelReturn();
            if (!c.state.busy && !auto.inflight) c.usedRecovery = false;
            recheck = true;
            lastScan = lastReturn = -Infinity;
        }
        // The off event can occur while the previous request is settling.
        // Hold the restart until it has finished. RPM dips and lost signals
        // alone never qualify and a fresh paired scan is still required.
        if (recheck && auto.fault && auto.linkOn && permitted() && saved !== false &&
            !auto.inflight && !c.state.busy && auto.cleanBusy && !c.state.releasePending) {
            auto.fault = false;
            auto.cleanBusy = false;
            auto.failedStage = null;
        }
    }
    function onSignal(field) {
        if (stopped) return;
        trackShutdown();
        monitorReturn();
        if (field === 'gear' || field === 'speed') return;
        return run(auto.tick());
    }
    function run(p) {
        return Promise.resolve(p).catch(() => {
            ctx.log.warn('제어 요청 오류 · 반복 중지');
            auto.cleanBusy = false;
            auto.fault = true;
            paint();
        });
    }
    const hold = new CancelHold(ctx, {
        window:() => !stopped && !panic && get('demo') !== 'on' && visible() === true && live().park === true,
        flapWindow:() => !c.network && auto.ready && auto.plan().running && !c.state.releasePending,
        quiet:() => !!c.network || !!recovery || refreshing || !!c.state.busy || !!auto.inflight,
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
                    const wasReady = live().ready === true;
                    if (wasReady && permitted() && c.link && c.link.available) recheck = false;
                    if (start) { start = false; await c.start(); }
                    else await c.refresh();
                    // A failed pre-ignition scan must not delay the first READY
                    // attempt. For slow replies count from completion, never queue.
                    lastScan = wasReady && !recheck ? now() : -Infinity;
                } while (refreshAgain && !stopped);
            } finally {
                pending = null;
                refreshing = false;
            }
            if (!stopped) { await auto.tick(); paint(); }
        });
        return run(pending);
    }
    function parkedForReturn() {
        const d = live(), plan = auto.plan();
        return permitted() && saved !== false && auto.linkOn && d.park === true && !d.moving && !d.switchingOff &&
            d.freshForReturn === true && plan.running && plan.family === 'OPEN';
    }
    function cancelReturn() {
        if (recovery) recovery.cancelled = true;
        if (c.canRecheck) c.cancelRecheck();
    }
    function monitorReturn() {
        if (retryWindow() === null) parkEpoch++;
        if (c.network && !monitor(false)) cancelReturn();
        if (recovery && !parkedForReturn()) recovery.cancelled = true;
        if (c.canRecheck && (!permitted() || !auto.linkOn || live().moving)) cancelReturn();
    }
    async function parkedReturn() {
        const task = recovery = {cancelled:false, opening:false, network:!!c.network};
        const eligible = () => !task.cancelled && parkedForReturn() &&
            (!task.network || (get('driveLink') === 'on' && auto.resumeAt === null));
        auto.fault = true;
        try {
            const result = await c.recheck(eligible);
            lastReturn = now();
            if (!eligible() || !result || result.releasePending || !c.real || c.blocked ||
                result.banks.length !== 2 || c.canRecheck) return;
            const accepted = result.requested === 'OEM' && result.accepted === true &&
                result.banks.every(b => b.accepted === true && b.released === true);
            if (!accepted && !(task.network && result.noOverride === true)) return;
            // Do not use press('OEM'), which deliberately turns off driveLink.
            // Only the ordinary programme may issue OPEN, still guarded in P.
            recheck = false;
            auto.fault = false;
            auto.failedStage = null;
            auto.cleanBusy = false;
            task.opening = true;
            await auto.tick();
            if (task.network && !auto.active && auto.linkOn) auto.fault = true;
        } finally {
            recovery = null;
            paint();
        }
    }
    function check() {
        if (stopped) return;
        signals.poll();
        trackShutdown();
        monitorReturn();
        if (!recovery && c.canRecheck && !pending && !refreshing && !c.state.busy &&
            !auto.active && !auto.inflight && !hold.polling && !hold.learning &&
            c.link.available && parkedForReturn() && now() - lastReturn >= STARTUP_RETRY_MS &&
            (!c.network || now() - c.network.since >= STARTUP_RETRY_MS))
            return run(parkedReturn());
        // An earlier adjustment error may stop writes, never the read-only
        // discovery that the next ignition and manual choices depend on.
        if (permitted() && !pending && !refreshing && !c.network && (recheck || c.blocked) && !c.state.releasePending &&
            !c.state.busy && !auto.active && !auto.inflight &&
            c.link && c.link.available && live().ready === true && !hold.polling && !hold.learning) {
            const plan = auto.plan();
            const startup = auto.linkOn && plan.running && plan.family === 'OPEN';
            const interval = startup ? STARTUP_RETRY_MS : IDLE_RETRY_MS;
            if (now() - lastScan >= interval) return refresh(false);
        }
        return run(auto.tick());
    }
    function press(action) {
        if (stopped) return Promise.resolve(false);
        if (c.state.retryingReturn && action !== 'OEM') return Promise.resolve(false);
        if (action === 'OEM') parkEpoch++;
        if (action === 'OEM') cancelReturn();
        if (action !== 'OEM' && (recovery || c.network || c.state.releasePending)) return Promise.resolve(false);
        if (action === 'OEM' && c.state.releasePending) {
            const readyAtPress = live().ready === true;
            return run(auto.press('OEM')).then(() => {
                // Preserve both positive manual hand-back replies on screen.
                // The controller has checked both paths, and OEM disables DRIVE.
                if (readyAtPress && live().ready === true && c.real && !c.blocked &&
                    c.state.requested === 'OEM' && c.state.accepted === true) recheck = false;
                paint();
            });
        }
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
        v.programmeSaved = saved;
        v.lastRequest = c.state.requested;
        v.canManual = auto.plan().enabled;
        v.releasePending = !!c.state.releasePending;
        v.checkingReturn = (v.releasePending && c.returning === true) || c.state.retryingReturn === true;
        if (v.checkingReturn) v.holding = false;
        v.waitingNetwork = !!c.network;
        v.waitingReturn = !v.checkingReturn && !!c.canRecheck;
        v.busy = !!(recovery || refreshing || auto.inflight || v.busy);
        v.demo = !v.releasePending && !auto.active && !v.busy && !auto.fault &&
            (get('demo') === 'on' || (get('demo') === 'auto' && !v.armedSetting && d.rpm === null));
        v.simulated = v.demo;
        if (v.waitingStart) v.note = {text:'진단 통신 사용 중 · 첫 열림 대기',warn:false};
        else if (v.checkingReturn) v.note = {text:'양쪽 순정 복귀 확인 중',warn:true};
        else if (v.waitingNetwork) {
            v.note = {text:!c.link.available ? '진단 서비스 연결 대기' :
                '1초 간격으로 통신 확인 · P단 정차 유지',warn:true};
        } else if (v.waitingReturn) {
            const plan = auto.plan();
            const text = saved === false ? '설정 저장 미확인' :
                !c.link.available ? '차량 연결 대기' :
                !plan.running ? '시동 및 회전수 신호 대기' :
                !plan.family ? '주행 모드 신호 대기' :
                plan.family === 'OEM' ? '에코 프로 · 자동 열림 중지' :
                !d.park || !d.freshForReturn ? 'P단 정차 신호 대기' : '제어기 두 대 확인 대기';
            v.note = {text:'순정 복귀 미확인 · ' + text,warn:true};
        } else if (v.releasePending) {
            const rows = v.banks || [];
            const reason = v.error === 'storage' ? '설정 저장 미확인' :
                v.error === 'conditions' ? '자동 재개 중지 · 신호 확인' :
                !c.link.available ? '차량 연결 미확인' :
                v.networkReturn ? '통신 복구 후 순정 복귀 실패' :
                v.restartReturn ? '재시동 후 순정 복귀 실패' :
                rows.some(b => b.conflict) ? '명령값 불일치 후 복귀 실패' :
                rows.some(b => b.rollback) ? '제어 중단 후 복귀 실패' :
                rows.some(b => b.released === false) ? '순정 복귀 실패' : '순정 복귀 미확인';
            v.note = {text:reason + ' · 반복 중지 · 연결 확인 후 순정 선택',warn:true};
        }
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
        } else if (v.waitingNetwork) return v;
        else if (panic && !v.releasePending) v.note = {text:'제어 중지',warn:true};
        else if (permitted() && recheck && !v.releasePending && !auto.fault)
            v.note = {text:d.ready ? '제어기 두 대 확인 대기' : '시동 및 회전수 신호 대기',warn:false};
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
    function setPanic(on) { panic = !!on; if (panic) cancelReturn(); return refresh(false); }
    hold.start();
    ctx.settings.onChange(k => {
        if (stopped) return;
        saved = savedProgramme(ctx.settings);
        if (k === 'arm' || k === 'demo' || k === 'driveLink') cancelReturn();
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
            if (!on && (auto.active || c.state.releasePending || c.network)) {
                // Retire the old hold synchronously. Even an immediate
                // reconnect must not turn refresh() into an OEM + OPEN.
                auto.active = false;
                auto.manual = 'OEM';
                auto.sent = null;
                auto.nextAt = Infinity;
                auto.cleanBusy = false;
                if (!auto.retry) auto.forceRelease = false;
                auto.fault = true;
            }
            if (c.network || c.state.releasePending) {
                if (recovery) recovery.cancelled = true;
                paint();
                return;
            }
            if (recovery) cancelReturn();
            if (permitted() || auto.active || c.state.releasePending) refresh(false);
        });
    })]);
    if (opt.timer !== false) timer = setInterval(check, 100);
    return {ready, press, view, check, stop, setPanic,
        attach(isVisible, repaint) { visible = isVisible; paint = repaint; },
    };
}
module.exports = { createSession };
