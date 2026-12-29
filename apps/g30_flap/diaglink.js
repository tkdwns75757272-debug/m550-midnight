'use strict';
// Only the original G30 flap capabilities. A readable primary DME by
// itself is never evidence for operating two banks.
const { Diag, hex, replyTo } = require('./kit/diag');
const DME = 0x12;                 // DME engine (BMW diagnostic address)
const DME2 = 0x13;                // a V8's second engine unit (bank 2): its own exhaust flap
// a V8's master index (22 F1 50) -> it has a second unit at 0x13 (kit/twin_dme.js, BMW's SGBD index)
const TWIN = ['0F1A10', '0F1A20', '0F242C', '0F242E', '0F2460', '0F26B8', '0F26BC', '0F2E00'];

// Read-only identity DIDs (UDS 0x22). These only READ; they never change the car.
const DID_SGBD_INDEX = [0xF1, 0x50];   // SGBD index - what BMW tools identify a unit by
const DID_ASW_EL_AGK = [0x62, 0xFD];
const DID_ASG_EL_AGK = [0x64, 0xFD];

const DID_ASW_GER_EL_AGK = [0x63, 0x1E];

function knownTwin(index) {
    return typeof index === 'string' && TWIN.indexOf(index) !== -1;
}

// Keep the actual synchronous *transport verdict* separate from exceptions
// containing similar words, negative ECU replies, and unanswered requests.
const NOT_ACCEPTED = new Error('Temporary diagnostic transport refusal');
const NOT_DISPATCHED = new Error('Transport explicitly did not take this request');
class FlapDiag extends Diag {
    _check(verdict) {
        if (verdict === 'APP_REQUEST_TEMPORARILY_NOT_ACCEPTED') throw NOT_DISPATCHED;
        if (verdict === 'TEMPORARILY_NOT_ACCEPTED' || verdict === 'BUSY') throw NOT_ACCEPTED;
        return super._check(verdict);
    }
}

class DiagLink {
    constructor(signals, log) {
        this.signals = signals;
        this.log = log;
        this.diag = null;
        this.available = false;
        this.epoch = 0;
        this._onAvailable = [];
    }

    onAvailable(fn) { this._onAvailable.push(fn); }

    async init() {
        this.diag = await new FlapDiag(this.signals, this.log).init();
        this.diag.quiet = true;
        this.available = this.diag.available === true;
        this.diag.on('available', on => {
            if (this.available === !!on) return;
            this.available = !!on;
            this.epoch++;
            this._onAvailable.forEach(fn => {
                try { fn(this.available); } catch (_) { this.log.warn('Flap link event error'); }
            });
        });
        return this;
    }

    // The shared transport filters by physical ECU and echo. Check again
    // after the await, including the link generation and the payload shape.
    // No autonomous busy retries of a command after the user has cancelled.
    async _request(addr, sid, data, timeout) {
        if (!this.available || (addr !== DME && addr !== DME2)) return {ok:false,issue:'link'};
        const epoch = this.epoch;
        const matches = replyTo(sid, data);
        try {
            const r = await this.diag.physical(addr, sid, data, timeout, matches,
                {maxRetries:0, hardTimeoutMs:timeout, callTimeoutMs:timeout});
            if (r === null) return {ok:false,noReply:true};
            if (!this.available || this.epoch !== epoch) return {ok:false,issue:'link'};
            if (!r || !r.length || !Array.from(r).every(b => Number.isInteger(b) && b >= 0 && b < 256) ||
                !matches(r)) return {ok:false,issue:'response'};
            if (r[0] === 0x7F)
                return r.length !== 3 ? {ok:false,issue:'response'} :
                    {ok:false, nrc:r[2],issue:r[2] === 0x78 ? 'pending' : 'refused'};
            if (r[0] !== sid + 0x40) return {ok:false,issue:'response'};
            return {ok:true, sid:r[0], data:Array.from(r).slice(1)};
        } catch (err) {
            // Only expose fixed categories. Never show raw transport text or
            // turn exceptions into no-reply tickets for automatic hand-back.
            if (!this.available || this.epoch !== epoch) return {ok:false,issue:'link'};
            if (err === NOT_DISPATCHED) return {ok:false,issue:'busy',notAccepted:true,undispatched:true};
            if (err === NOT_ACCEPTED) return {ok:false,issue:'busy',notAccepted:true};
            const msg = err && typeof err.message === 'string' ? err.message : '';
            const issue = /^transport refused: /i.test(msg) ? 'transport' : 'call';
            return {ok:false,issue};
        }
    }

    async readDid(did, timeoutMs, addr) {
        const r = await this._request(addr || DME, 0x22, did, timeoutMs || 2000);
        if (!r.ok || r.data.length <= did.length) return {ok:false,busy:r.issue === 'busy'};
        return {ok:true, data:r.data.slice(did.length)};
    }

    async identifyDme(allowed, deferBusy) {
        const epoch = this.epoch;
        const current = () => this.available && this.epoch === epoch && (!allowed || allowed());
        const missing = {present:false, twin:false, units:[]};
        if (!current()) return missing;
        const sg = await this.readDid(DID_SGBD_INDEX);
        if (!current() || !sg.ok || sg.data.length !== 3) return missing;
        const index = sg.data.map(b => hex(b)).join('');
        if (!knownTwin(index)) return missing;
        const units = [];
        for (const addr of [DME, DME2]) {
            if (!current()) return missing;
            const asw = await this.readDid(DID_ASW_EL_AGK, 1500, addr);
            if (!current() || (deferBusy && asw.busy)) return missing;
            const el = asw.ok && asw.data.length === 2;
            const asg = el ? null : await this.readDid(DID_ASG_EL_AGK, 1500, addr);
            if (!current() || (deferBusy && asg && asg.busy)) return missing;
            const ger = await this.readDid(DID_ASW_GER_EL_AGK, 1500, addr);
            if (!current() || (deferBusy && ger.busy)) return missing;
            units.push({addr:addr, el:!!(el || (asg && asg.ok)), ger:ger.ok && ger.data.length === 2});
        }
        return {present:units.every(u => u.el || u.ger), twin:true, sgbdIndex:index, units:units, epoch:epoch};
    }

    // Only a reported command percentage, never measured travel. The
    // controlled path has different semantics and gets no inferred value.
    async commandedPct(addr) {
        const r = await this.readDid(DID_ASW_EL_AGK, 1500, addr);
        if (!r.ok || r.data.length !== 2) return null;
        const value = (r.data[0] << 8) | r.data[1];
        return value <= 10000 ? value / 100 : null;
    }

    async sendTo(addr, sid, data) {
        return this._request(addr, sid, data, 3000);
    }
}
module.exports = {DiagLink, DME, DME2, knownTwin};
