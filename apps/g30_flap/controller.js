'use strict';
// One serial queue for discovery, the two-bank request and any hand-back.
// A queued OEM immediately invalidates earlier adjustment requests.
const {DiagLink} = require('./diaglink');
const {matches, banks} = require('./adapters');
const {Pair} = require('./real_adapters');

const MODES = ['OEM','OPEN','CLOSED'];

class Controller {
    constructor(ctx, options) {
        this.ctx = ctx;
        this.enabled = options && options.enabled || (() => true);
        this.link = new DiagLink(ctx.signals, ctx.log);
        this.pair = new Pair();
        this.ident = null;
        this.generation = 0;
        this.pending = 0;
        this.queue = Promise.resolve();
        this.state = this._blank();
        this.link.onAvailable(() => {
            // Every reconnect needs new evidence, even if the same objects
            // are reused. No old positive reply is allowed across that gap.
            this.generation++;
            this.pair.invalidate();
            this.ident = null;
            this.state = this._blank();
        });
    }

    get armedSetting() {
        try { return this.ctx.settings.get('arm') === 'on' && this.enabled() === true; }
        catch (_) { return false; }
    }
    get real() { return this.armedSetting && matches(this.ident, this.link); }
    get blocked() { return this.armedSetting && (!this.real || this.pair.releasePending); }
    _canReturn() {
        return matches(this.ident, this.link) &&
            this.pair.held.every((path, i) => !path || this.ident.units[i][path]);
    }

    _blank() {
        return {requested:'OEM', accepted:null, confirmed:'UNKNOWN', busy:this.pending > 0,
            error:this.pair.releasePending ? 'release' : this.armedSetting && !this.real ? 'pair' : null,
            comm:this.link.available ? 'OK' : 'NONE', banks:banks(this.ident),
            releasePending:this.pair.releasePending};
    }

    view() {
        return Object.assign({}, this.state, {
            banks:this.state.banks.map(b => Object.assign({}, b)),
            armedSetting:this.armedSetting, simulated:!this.armedSetting, blocked:this.blocked, real:this.real,
            releasePending:this.pair.releasePending
        });
    }

    _serial(fn) {
        this.pending++;
        this.state.busy = true;
        this.queue = this.queue.then(async () => {
            try { await fn(); }
            catch (_) {
                this.pair.invalidate();
                this.state = this._blank();
                this.state.accepted = false;
                this.state.error = this.pair.releasePending ? 'release' : 'link';
            } finally {
                this.pending--;
                this.state.busy = this.pending > 0;
            }
            return this.view();
        });
        return this.queue;
    }

    start() { return this.refresh(); }
    refresh() {
        if (!this.armedSetting) this.generation++;
        return this._serial(async () => {
            if (!this.armedSetting) {
                // No probing in demo or while disabled. Keep the last
                // verified path only for retry of an outstanding hand-back.
                this.pair.invalidate();
                if (!this.pair.releasePending) this.ident = null;
            } else {
                if (!this.link.diag) await this.link.init();
                const next = this.link.available ?
                    await this.link.identifyDme(() => this.armedSetting) : null;
                if (this.armedSetting) this.ident = next;
                if (!this.armedSetting || !this._canReturn()) this.pair.invalidate();
            }
            this.state = this._blank();
        });
    }

    setMode(mode, stillAllowed) {
        if (mode === 'OEM') this.generation++;
        const serial = this.generation;
        const ready = this.real && !this.blocked;
        return this._serial(async () => {
            const oem = mode === 'OEM';
            // After a dropped link the only permitted operation while
            // disabled is an explicit request to return prior control.
            if (oem && this.pair.releasePending && this.link.available && !this._canReturn())
                this.ident = await this.link.identifyDme();
            const ident = this.ident;
            const allowed = () => {
                if (serial !== this.generation || !this.armedSetting || !matches(ident, this.link)) return false;
                try { return !stillAllowed || stillAllowed() === true; }
                catch (_) { return false; }
            };
            const result = this.state = this._blank();
            result.requested = mode;
            if (MODES.indexOf(mode) < 0 || !matches(ident, this.link) ||
                (!oem && (!ready || !allowed() || this.pair.releasePending))) {
                result.accepted = false;
                result.error = result.releasePending ? 'release' : 'blocked';
                return;
            }
            const ok = await this.pair.run(this.link, ident, mode, result.banks, allowed);
            if (!matches(ident, this.link)) {
                this.pair.invalidate();
                this.state = this._blank();
                this.state.requested = mode;
                this.state.accepted = false;
                this.state.error = this.pair.releasePending ? 'release' : 'link';
                return;
            }
            result.releasePending = this.pair.releasePending;
            result.accepted = ok === true && result.banks.every(b => b.accepted === true);
            result.error = result.accepted ? null : result.releasePending ? 'release' :
                result.banks.some(b => b.conflict) ? 'conflict' : 'rejected';
        });
    }
}

module.exports = {Controller, MODES, REFRESH_KEYS:['arm','demo']};
