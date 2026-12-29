'use strict';

// The only persistent choice is the automatic programme. Manual OPEN and
// CLOSED are intentionally scoped to one uninterrupted engine session.
// On transient signal loss hand back immediately. Only re-opening waits.
const STABLE_MS = 5000;
const NAMES = [null, '스포츠', '스포츠 플러스', '스포츠 인디비주얼', '컴포트', '컴포트 플러스',
    '컴포트 인디비주얼', '에코 프로', '에코 프로 플러스', '에코 프로 인디비주얼', '어댑티브'];
const MODES = {
    SPORT:1, SPORT_STANDARD:1, SPORT_DYNAMIC:1, SPORT_PLUS:2, SPORT_EXPERT:2, SPORT_INDIVIDUAL:3,
    COMFORT:4, COMFORT_STANDARD:4, COMFORT_PLUS:5, COMFORT_INDIVIDUAL:6,
    ECO_PRO:7, ECO_PRO_STANDARD:7, ECO_PRO_EFFICIENT:7, ECO_PRO_PLUS:8, ECO_PRO_INDIVIDUAL:9, ADAPTIVE:10,
};
function modeIndex(raw) {
    if (Number.isInteger(raw)) return raw >= 1 && raw <= 10 ? raw : 0;
    if (typeof raw !== 'string') return 0;
    const key = raw.trim().toUpperCase().replace(/\+$/, '_PLUS').replace(/[ -]+/g, '_');
    if (/^(?:[1-9]|10)$/.test(key)) return Number(key);
    return Object.prototype.hasOwnProperty.call(MODES, key) ? MODES[key] : 0;
}
function flapFor(raw) {
    const i = modeIndex(raw);
    return !i ? null : i >= 7 && i <= 9 ? 'OEM' : 'OPEN';
}
function modeName(raw) { return NAMES[modeIndex(raw)] || '신호 대기'; }

class AutoFlap {
    constructor(o) {
        this.c = o.controller;
        this.get = o.get;
        this.set = o.set;
        this.live = o.live;
        this.enabled = o.enabled;
        this.now = o.now || (() => process.uptime() * 1000);
        this.change = o.onChange || (() => {});
        this.manual = 'OEM';
        this.sent = 'OEM';
        this.nextAt = Infinity;
        this.resumeAt = null;
        this.lastAt = -Infinity;
        this.fault = false;
        this.failedStage = null;
        this.cleanBusy = false;
        this.active = false;
        this.forceRelease = false;
        this.retry = false;
        this.paused = false;
        this.queue = null;
        this.dirty = false;
        this.inflight = null;
    }
    get linkOn() { const v = this.get('driveLink'); return v === 'on' || v === undefined; }
    get holdMs() { const v = this.get('hold'); return v === 'off' ? 0 : v === 'on' ? 15000 : 5000; }
    get limit() {
        const value = this.get('closeLimit');
        if (value === 'off') return Infinity;
        return /^(2500|3000|3500|4000|4500|5000|5500)$/.test(value) ? Number(value) : 4000;
    }
    get ready() { return this.enabled() === true && this.c.real === true && !this.c.blocked; }
    selected() { return this.linkOn ? 'DRIVE' : this.manual; }
    plan() {
        const d = this.live();
        const family = flapFor(d.drive);
        const running = d.ready === true && Number.isFinite(d.rpm) && d.rpm > 400;
        const enabled = this.ready && running && family === 'OPEN';
        const target = !enabled || (this.linkOn && this.resumeAt !== null) ? 'OEM' : this.linkOn ? 'OPEN' :
            this.manual === 'CLOSED' && d.rpm >= this.limit ? 'OEM' : this.manual;
        return { target, enabled, running, family, rpm:d.rpm };
    }
    press(action) {
        if (['OEM', 'CLOSED', 'OPEN', 'DRIVE'].indexOf(action) < 0) return Promise.resolve(false);
        const p = this.plan();
        if (action !== 'OEM' && (!this.enabled() || this.c.state.releasePending)) return Promise.resolve(false);
        if (action !== 'DRIVE' && action !== 'OEM' && !p.enabled) return Promise.resolve(false);
        this.manual = action === 'DRIVE' ? 'OEM' : action;
        this.paused = false;
        this.fault = false;
        this.cleanBusy = false;
        const program = action === 'DRIVE' ? 'on' : 'off';
        // Re-selecting a programme also retries a previously failed save.
        this.set('driveLink', program);
        this.retry = true;
        if (action === 'OEM' && (this.c.real || this.active || this.c.state.releasePending)) this.forceRelease = true;
        return this.tick();
    }
    toggle() { return this.press(this.linkOn ? 'OEM' : 'DRIVE'); }
    // A transition to OEM must survive a quick restart or a pending reply.
    release() {
        this.manual = 'OEM';
        this.paused = false;
        if (this.inflight !== 'OEM' && (this.active || this.inflight)) this.forceRelease = true;
        return this.tick();
    }
    tick() {
        let p = this.plan();
        const before = this.resumeAt;
        if (!this.linkOn || this.live().switchingOff === true) this.resumeAt = null;
        else if ((this.active || this.inflight === 'OPEN' || before !== null) && (!p.running || !p.family)) {
            this.resumeAt = Infinity;
        } else if (before !== null) {
            if (!p.enabled) this.resumeAt = Infinity;
            else if (before === Infinity) this.resumeAt = this.now() + STABLE_MS;
            else if (this.now() >= before) this.resumeAt = null;
        }
        if (before !== this.resumeAt) p = this.plan();
        if (!p.enabled) { this.manual = 'OEM'; this.paused = false; }
        if (p.target === 'OEM' && this.inflight !== 'OEM' && (this.active || this.inflight)) this.forceRelease = true;
        this.dirty = true;
        if (!this.queue) {
            this.queue = Promise.resolve().then(async () => {
                try {
                    while (this.dirty) {
                        this.dirty = false;
                        await this.apply();
                    }
                } finally { this.queue = null; }
            });
        }
        return this.queue;
    }
    async apply() {
        const p = this.plan();
        this.paused = p.enabled && !this.linkOn && this.manual === 'CLOSED' &&
            (p.rpm >= this.limit || (this.paused && p.rpm > this.limit - 500));
        const target = this.paused ? 'OEM' : p.target;
        const release = this.forceRelease || (target === 'OEM' && this.active);
        const retry = this.retry;
        this.forceRelease = this.retry = false;
        if (!release) {
            if (target === 'OEM' || this.fault || this.c.state.releasePending) return;
            this.nextAt = this.holdMs ? this.lastAt + this.holdMs : Infinity;
            if (!retry && this.sent === target && this.now() < this.nextAt) return;
        }
        let action = release ? 'OEM' : target;
        const repeat = this.active && this.sent === action && !retry;
        this.failedStage = null;
        this.cleanBusy = false;
        this.inflight = action;
        const t = this.now();
        let ok = false;
        try {
            const guard = action === 'OEM' ? undefined : () => !this.forceRelease && this.plan().target === action;
            // Only a previously accepted automatic OPEN followed by an actual
            // ignition-off event can qualify for a single parked hand-back.
            const d = this.live();
            // A parked zero-RPM sample may arrive before the shutdown event.
            // It is never proof of ignition off. Require the actual event by
            // the time the hand-back completes, with the programme still on.
            const ending = d.switchingOff === true;
            const parkedZero = d.park === true && d.ready === true && d.rpm === 0 && p.family === 'OPEN';
            const shutdown = release && !retry && this.active && this.sent === 'OPEN' &&
                this.linkOn && !this.fault && (ending || parkedZero) ?
                () => this.linkOn && !this.fault && (ending || this.live().switchingOff === true) : null;
            const s = await this.c.setMode(action, guard, shutdown);
            ok = !!s && s.accepted === true && s.requested === action;
            // During a hold the live inputs may change before the pair
            // completes. Count a fully acknowledged rollback as the requested
            // release only. Preserve the normal signal-stability delay.
            if (!ok && repeat && action === 'OPEN' && this.linkOn && this.forceRelease && !this.retry &&
                s && s.real && !s.releasePending && s.error === 'rejected' && s.banks.length === 2 &&
                s.banks.every(b => b.rollback && b.released === true && !b.driveIssue && !b.conflict)) {
                this.forceRelease = false;
                action = 'OEM';
                ok = true;
            }
            if (!ok && action !== 'OEM' && s) {
                this.failedStage = action === 'CLOSED' ? '닫기' : repeat ? '열림 유지' : '첫 열림';
                this.cleanBusy = s.cleanBusy === true && this.linkOn && !s.releasePending;
                // Signal changes during rollback can queue a duplicate release.
                // Keep an explicit user OEM request, never start a second auto batch.
                if (!this.retry && (this.cleanBusy || s.releasePending || (s.banks || []).some(b => b.rollback || b.neverStarted)))
                    this.forceRelease = false;
            }
        } catch (_) { ok = false; }
        this.inflight = null;
        this.active = ok && action !== 'OEM';
        this.sent = ok ? action : null;
        this.lastAt = t;
        this.nextAt = this.active && this.holdMs ? t + this.holdMs : Infinity;
        if (!ok) this.fault = true; // no blind automatic retry after a partial/unknown result
        // A release that interrupted a pending request may have already
        // rolled it back. Resume the programme only after verified hand-back.
        if (release && ok) this.fault = false;
        if (release && ok && target !== 'OEM') this.dirty = true;
        this.change();
    }
    view() {
        const p = this.plan();
        const holding = this.active && !this.fault && !this.c.state.releasePending && this.holdMs > 0 &&
            !this.paused && p.enabled && p.target === this.sent;
        let text = '', warn = false;
        if (this.c.state.releasePending) { text = '순정 복귀 미확인 · 연결 확인 후 순정을 누르세요'; warn = true; }
        else if (this.c.state.error === 'conflict') { text = '명령값 불일치 · 반복 중지 · 순정 복귀 요청'; warn = true; }
        else if (this.fault) {
            text = this.cleanBusy ? '진단 통신 사용 중 · 다음 시동 대기' : '요청 실패 · 상태 확인 후 다시 선택하세요';
            warn = true;
        }
        else if (!this.enabled()) text = '실제 제어 꺼짐';
        else if (!p.running) text = '시동 및 회전수 신호 대기';
        else if (!p.family) text = '주행 모드 신호 대기 · 제어 중지';
        else if (p.family === 'OEM') text = '에코 프로 · 순정 제어';
        else if (!this.ready) { text = '제어기 두 대 확인 대기'; warn = true; }
        else if (this.resumeAt !== null && this.linkOn) text = '신호 안정 대기 · 5초';
        else if (this.paused) text = '닫기 일시 중지 · 순정 제어';
        else if (holding) text = '양쪽 요청 수락 · ' + this.holdMs / 1000 + '초 간격 재전송';
        else if (p.target === 'OEM') text = '순정 제어';
        else if (this.active) text = '한 번 전송 · 반복 안 함';
        else text = '요청 대기';
        return { requested:this.paused ? 'OEM' : p.target, selected:this.selected(), holdSeconds:this.holdMs / 1000,
            failedStage:this.fault ? this.failedStage : null,
            running:p.running, holding, note:{text, warn}, driveName:modeName(this.live().drive) };
    }
}
module.exports = { AutoFlap, flapFor, modeName };
