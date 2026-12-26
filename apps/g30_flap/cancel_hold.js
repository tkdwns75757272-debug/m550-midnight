'use strict';

// Flap shortcut only. ReadOnlyDiag never writes to the BDC. Settings keep the
// original wheel keys for compatibility. No other action is dispatched here.
const BDC = 0x40;
// D081 has no documented Cancel field. Do not infer one from changing bytes.
const DIDS = Object.freeze([0xE4B4]);
const POLL_MS = 250, MAX_GAP_MS = 410, READ_MS = 220;
const HOLD_MS = 3000, HOLDS = ['2', '3', '4'];
const LEARN_MS = 45000, RELEASE_MS = 10000;
const SETTING = 'xdriveWheel', DURATION = 'xdriveWheelHold', KEY = 'xdriveWheelKey';
const didHex = d => d.toString(16).toUpperCase();
const hx = n => ('0' + n.toString(16)).slice(-2).toUpperCase();
const formatSignature = sig => sig.map(p => p[0] + '=' + hx(p[1])).join(',');

// Accept just one digital switch. Do not salvage a partial, truncated or
// composite binding. On E4B4 only STAT_FGR_OFF is Cancel; LIM is a different key.
function parseSignature(s) {
    return s === '5=01' ? [[5, 1]] : null;
}
function parseStored(s) {
    return typeof s === 'string' && s.toUpperCase() === 'E4B4:5=01'
        ? { did:DIDS[0], sig:[[5, 1]] } : null;
}
function bytesValid(b) {
    if (!Array.isArray(b) && !(b instanceof Uint8Array)) return false;
    for (let i = 0; i < b.length; ++i) {
        if (!Number.isInteger(b[i]) || b[i] < 0 || b[i] > 255) return false;
    }
    return true;
}

class CancelHold {
    // window() is a positive check for foreground, stationary and ignition.
    // flapWindow() is the live operating window after explicit enrolment.
    constructor(ctx, opts) {
        this.ctx = ctx;
        this.settings = ctx.settings;
        this.window = opts.window || (() => false);
        this.flapWindow = opts.flapWindow || this.window;
        this.fireFlap = opts.fireFlap;
        this.quiet = opts.quiet || (() => false);
        this.now = opts.now || (() => process.uptime() * 1000);
        this.link = opts.link || null;
        this.setTimer = opts.setTimer || ((fn, ms) => {
            const timer = setInterval(fn, ms);
            if (timer.unref) timer.unref();
            return timer;
        });
        this.started = this.closed = this.polling = this.firing = false;
        this.epoch = 0;
        this.retryAt = 0;
        this.saving = false;
        this._configure(false);
    }

    get mode() {
        const value = this.settings.get(SETTING);
        return value === 'learn' || value === 'flap' ? value : 'off';
    }
    get holdMs() {
        const seconds = String(this.settings.get(DURATION));
        return HOLDS.indexOf(seconds) < 0 ? HOLD_MS : Number(seconds) * 1000;
    }
    get did() { return DIDS[0]; }
    get signature() { return this.binding && this.binding.sig; }

    _reset() {
        this.last = this.downAt = null;
        this.samples = this.upCount = 0;
        this.released = false;
        this.idle = null;
        this.held = false;
    }
    _configure(explicit) {
        ++this.epoch;
        this._reset();
        this.binding = parseStored(this.settings.get(KEY));
        this.deadline = explicit && this.mode === 'learn' ? this.now() + LEARN_MS : null;
        this.supported = null;
        this.misses = 0;
        this.paused = false;
        this.note = '';
        this.learning = false;
    }
    start() {
        if (this.started || this.closed) return;
        // A saved "learn" is an interrupted session, never a new invitation.
        const m = this.settings.get(SETTING);
        if (m === 'learn' || (m && m !== 'off' && m !== 'flap')) this.settings.set(SETTING, 'off');
        this._configure(false);
        this.started = true;
        this.settings.onChange((key, value) => {
            if (this.closed || [SETTING, DURATION, KEY, 'arm', 'demo'].indexOf(key) < 0) return;
            const explicit = key === SETTING && value === 'learn';
            this._configure(explicit);
            if (this.mode === 'learn' && !explicit && !this.saving) this.settings.set(SETTING, 'off');
        });
        this.timer = this.setTimer(() => this.poll().catch(() => this._interrupt()), POLL_MS);
    }
    stop() {
        this.closed = true;
        ++this.epoch;
        if (this.timer != null) clearInterval(this.timer);
        this.timer = null;
        this._reset();
    }
    _interrupt() {
        ++this.epoch;
        this._reset();
    }
    _cancelLearning(note) {
        this.settings.set(SETTING, 'off');
        this.note = note;
    }

    active() {
        if (!this.started || this.closed || this.supported === false || this.mode === 'off') return false;
        if (this.mode === 'learn') {
            if (this.deadline === null || this.now() >= this.deadline) {
                this._cancelLearning('학습 시간 초과 · 설정에서 학습을 다시 선택하세요');
                return false;
            }
            // Give the driver time to return from the settings sheet. Losing
            // foreground or moving after sampling starts cancels learning.
            this.paused = this.window() !== true;
            if (this.paused && this.learning) this._cancelLearning('학습 중지 · 정차 후 다시 선택하세요');
            return !this.paused && this.mode === 'learn';
        }
        this.paused = this.flapWindow() !== true;
        return !!this.binding && !this.paused && typeof this.fireFlap === 'function';
    }

    async _link() {
        if (!this.link) {
            const { ReadOnlyDiag } = require('./kit/readonly-diag');
            this.link = await new ReadOnlyDiag(this.ctx.signals, this.ctx.log, {gapMs:25}).init();
        }
        return this.link;
    }
    async poll() {
        if (this.closed || !this.started) return;
        try {
            if (!this.active() || this.firing || this.polling || this.quiet()) {
                this._interrupt();
                return;
            }
        } catch (_) { this._interrupt(); return; }
        this.polling = true;
        const epoch = this.epoch, did = this.did;
        ++this.misses;
        try {
            const link = await this._link();
            if (epoch !== this.epoch) return;
            if (!link.available || !this.active() || this.quiet()) return this._interrupt();
            const begin = this.now();
            if (link.silent && link.silent(BDC)) {
                if (begin < this.retryAt || !link.wake) return this._interrupt();
                this.retryAt = begin + 10000;
                link.wake(BDC);
            }
            const data = await link.read(BDC, did, READ_MS);
            if (epoch !== this.epoch) return;
            const age = this.now() - begin;
            if (!Number.isFinite(age) || age < 0 || age > READ_MS || !link.available) return this._interrupt();
            this.onReply(data);
        } catch (_) {
            if (epoch === this.epoch) this._interrupt();
        } finally { this.polling = false; }
    }

    onReply(uds) {
        if (!this.active() || this.quiet() || this.firing || !bytesValid(uds)) return this._interrupt();
        const now = this.now();
        if (uds.length === 3 && uds[0] === 0x7F && uds[1] === 0x22 &&
                [0x11, 0x12, 0x31].indexOf(uds[2]) >= 0) {
            this._interrupt();
            this.supported = false;
            this.note = '이 차량의 캔슬 버튼을 확인할 수 없습니다 · 화면 버튼을 사용하세요';
            return;
        }
        if (uds.length !== 21 || uds[0] !== 0x62 || uds[1] !== (this.did >> 8) ||
                uds[2] !== (this.did & 255) || !Number.isFinite(now)) return this._interrupt();
        if (this.last !== null && (now - this.last < 60 || now - this.last > MAX_GAP_MS)) this._interrupt();
        this.last = now;
        this.supported = true;
        this.misses = 0;
        const data = uds.slice(3);
        if (this.mode === 'learn') {
            this.learning = true;
            return this._learn(data, now);
        }
        const value = data[this.signature[0][0]];
        if ((value !== 0 && value !== 1) || data[15] !== 0) return this._interrupt();
        if (value === 0) {
            this.downAt = null;
            this.samples = 0;
            this.released = ++this.upCount >= 2;
            return;
        }
        this.upCount = 0;
        if (!this.released) return; // start-up, interruption or already fired
        if (!this._held(now, this.holdMs)) return;
        this._reset(); // another toggle needs an observed release, even on failure
        this.firing = true;
        const done = () => { this.firing = false; };
        try {
            Promise.resolve(this.fireFlap()).then(done, () => {
                done();
                this.ctx.log.warn('캔슬 버튼 요청 실패');
            });
        } catch (_) { done(); }
    }

    _held(now, duration) {
        if (this.downAt === null) this.downAt = now;
        ++this.samples;
        return now - this.downAt >= duration && this.samples >= Math.ceil(duration / POLL_MS);
    }

    _learn(data, now) {
        // Learn a stable neutral baseline, then a single digital change. Ignore
        // ambiguous chords, LIM, latches, partial releases and late replies.
        if ((data[5] !== 0 && data[5] !== 1) || data[15] !== 0) return this._interrupt();
        if (!this.idle) {
            if (data[5] !== 0) return;
            this.idle = data.slice();
            this.upCount = 1;
            return;
        }
        for (let i = 0; i < data.length; ++i) {
            if (i !== 5 && this.idle[i] !== data[i]) return this._interrupt();
        }
        if (!this.released) {
            if (data[5]) return this._interrupt();
            this.released = ++this.upCount >= 3;
            return;
        }
        if (this.downAt !== null && now - this.downAt >= RELEASE_MS) return this._interrupt();
        if (data[5]) {
            if (this.downAt !== null && this.upCount !== 0) return this._interrupt();
            this.upCount = 0;
            this.held = this._held(now, HOLD_MS);
            return;
        }
        if (this.downAt === null) return;
        if (!this.held) return this._interrupt();
        if (++this.upCount < 2) return;
        const key = didHex(this.did) + ':5=01';
        this.saving = true;
        try {
            this.settings.set(KEY, key);
            this.settings.set(SETTING, this.settings.get(KEY) === key ? 'flap' : 'off');
        } finally { this.saving = false; }
    }

    tick() {}
    view() {
        const time = this.holdMs / 1000;
        let text;
        if (this.mode === 'off') text = this.note || '캔슬 길게 누르기 꺼짐';
        else if (this.supported === false) text = this.note;
        else if (this.misses >= 5 && !this.paused) text = '캔슬 신호 없음 · 화면 버튼을 사용하세요';
        else if (this.mode === 'learn') {
            if (this.paused) text = '정차 후 배기 플랩 화면으로 돌아오세요';
            else if (!this.released) text = '버튼에서 손을 떼고 기다리세요';
            else if (this.held) text = '확인 중 · 캔슬에서 손을 떼세요';
            else text = '캔슬만 3초간 누르고 안내에 따라 놓으세요';
        } else if (!this.binding) text = '설정에서 캔슬 버튼을 먼저 학습하세요';
        else if (this.paused) text = '캔슬 버튼 사용 대기 중';
        else if (this.downAt !== null) text = '캔슬 누르는 중 · ' + Math.min(time, Math.max(0, Math.floor((this.now() - this.downAt) / 1000))) + ' / ' + time + '초';
        else text = '캔슬 ' + time + '초 · 상시 열림 켜기 및 끄기';
        return {mode:this.mode, learned:!!this.binding, text, bdc:null, did:didHex(this.did), raw:null};
    }
}

module.exports = { CancelHold, parseSignature, parseStored, formatSignature, HOLD_MS, HOLDS, POLL_MS, DIDS };
