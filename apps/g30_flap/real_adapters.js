'use strict';
// Retain the existing flap requests only. The two ECUs acknowledge
// commands separately. Neither response establishes physical motion.
const {matches} = require('./adapters');
// duty-cycle set-points (percent) within BMW's allowed bands
const PCT_OPEN = 10;      // Auffahren
const PCT_CLOSE = 90;     // Zufahren
const DID = [0x60, 0xFD];

function tvBytes(pct) {
    const raw = Math.round(pct * 100) & 0xFFFF;   // percent x 100, 2 bytes
    return [(raw >> 8) & 0xFF, raw & 0xFF];
}

function drive(pct) { return { sid: 0x2F, data: [DID[0], DID[1], 0x03].concat(tvBytes(pct)) }; }
function release() { return { sid: 0x2F, data: [DID[0], DID[1], 0x00] }; }

// Existing controlled-flap variant. A bank must independently advertise it.
const GER_DID = [0x61, 0x1E];
function gerDrive(pct) { const raw = Math.round(pct * 81.92) & 0xFFFF; return { sid: 0x2F, data: [GER_DID[0], GER_DID[1], 0x03, raw >> 8, raw & 0xFF] }; }
const GER = { open: gerDrive(100), closed: gerDrive(0), oem: { sid: 0x2F, data: [GER_DID[0], GER_DID[1], 0x00] } };

const requests = {
    el:{OPEN:drive(PCT_OPEN), CLOSED:drive(PCT_CLOSE), OEM:release()},
    ger:{OPEN:GER.open, CLOSED:GER.closed, OEM:GER.oem}
};

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const issue = r => r.noReply ? 'timeout' : r.refused ? 'refused' : r.issue;

// A held path is remembered even after an ambiguous timeout. An explicit
// refusal of a previously unused path is different from a lost response.
class Pair {
    constructor() {
        this.held = [null, null];
        this.releasePending = false;
    }

    invalidate() {
        if (this.held.some(Boolean)) this.releasePending = true;
    }

    async _request(link, ident, i, path, mode) {
        if (!matches(ident, link)) return {ok:false,issue:'link'};
        if (!ident.units[i][path]) return {ok:false,issue:'path'};
        const req = requests[path][mode];
        try {
            const r = await link.sendTo(ident.units[i].addr, req.sid, req.data);
            if (r && r.noReply === true) return {ok:false,noReply:true};
            if (!matches(ident, link)) return {ok:false,issue:'link'};
            if (!r) return {ok:false,issue:'response'};
            // Positive echo includes the existing identifier and control type.
            // The two adjustment directions share that type. No position claim.
            const ok = r.ok === true && r.sid === req.sid + 0x40 && !!r.data &&
                req.data.slice(0,3).every((b,k) => r.data[k] === b);
            return {ok:ok, issue:ok ? null : r.issue || 'response', refused:!r.ok && Number.isInteger(r.nrc) && r.nrc !== 0x78,
                notAccepted:r.ok === false && r.issue === 'busy' && r.notAccepted === true && r.nrc === undefined,
                undispatched:r.ok === false && r.issue === 'busy' && r.undispatched === true && r.nrc === undefined,
                unsupported:r.ok === false && r.nrc === 0x31};
        } catch (_) { return {ok:false,issue:'call'}; }
    }

    async _drive(link, ident, i, mode, allowed, row) {
        const u = ident.units[i];
        const held = this.held[i];
        const path = held || (u.el ? 'el' : 'ger');
        if (!u[path] || !allowed()) {
            row.driveIssue = u[path] ? 'conditions' : 'path';
            return false;
        }
        this.held[i] = path;
        let r = await this._request(link, ident, i, path, mode);
        if (r.undispatched) {
            row.driveNotTaken = true;
            // Only a clean first attempt has no possible live override.
            // Preserve all paths during a hold, after a partial pair, or
            // after any ambiguous reply, including a generic BUSY.
            if (i === 0 && !held && !this.held[1] && !this.releasePending) {
                this.held[i] = null;
                row.neverStarted = true;
            }
        }
        if (!held && r.refused) {
            this.held[i] = null;
            // Alternate only after an explicit unsupported-identifier reply
            // and a successful capability read. Never after a timeout.
            if (r.unsupported && path === 'el' && u.ger && allowed()) {
                this.held[i] = 'ger';
                r = await this._request(link, ident, i, 'ger', mode);
                if (r.refused) this.held[i] = null;
            }
        }
        if (!r.ok) row.driveIssue = issue(r);
        return r.ok;
    }

    async _release(link, ident, rows, rollback, canRetry) {
        const results = [];
        const record = (i, path, r) => {
            results[i] = r;
            const row = rows[i];
            row.released = r.ok;
            row.returnPath = path;
            row.returnNotTaken = r.undispatched === true;
            row.rollback = rollback;
            if (!r.ok) row.returnIssue = issue(r);
            else delete row.returnIssue;
            if (r.noReply) row.noReply = true;
            if (r.refused) row.refused = true;
            if (!rollback) row.accepted = r.ok;
            this.held[i] = r.ok ? null : path;
        };
        for (let i=0; i<2; i++) {
            const held = this.held[i];
            if (rollback && !held) continue;
            const u = ident.units[i];
            let path = held || (u.el ? 'el' : 'ger');
            let r = await this._request(link, ident, i, path, 'OEM');
            if (!held && r.unsupported && path === 'el' && u.ger) {
                path = 'ger';
                r = await this._request(link, ident, i, path, 'OEM');
            }
            record(i, path, r);
        }
        // Both initial hand-backs get a turn before any wait. Retry only OEM,
        // only on the same path that the transport explicitly did not take.
        // Never leave a listener attached across the gap between attempts.
        const pending = () => results.some(r => r.notAccepted) &&
            results.every(r => r.ok || r.notAccepted) && matches(ident, link) && canRetry && canRetry();
        for (const ms of [1000, 2000]) {
            if (!pending()) break;
            await wait(ms);
            for (let i=0; i<2; i++) {
                if (!results[i] || !results[i].notAccepted || !pending()) continue;
                const path = this.held[i];
                if (!path || !ident.units[i][path]) break;
                record(i, path, await this._request(link, ident, i, path, 'OEM'));
            }
        }
        const complete = results.every(r => r.ok);
        this.releasePending = !complete;
        return complete;
    }

    async run(link, ident, mode, rows, allowed, canRetry) {
        if (!matches(ident, link)) return false;
        if (mode === 'OEM') return this._release(link, ident, rows, false, canRetry);
        if (this.releasePending || (mode !== 'OPEN' && mode !== 'CLOSED')) return false;
        for (let i=0; i<2; i++) {
            if (!allowed()) break;
            rows[i].accepted = await this._drive(link, ident, i, mode, allowed, rows[i]);
            if (!rows[i].accepted) break;
        }
        if (!rows.every(b => b.accepted === true) || !allowed()) {
            if (!rows[0].neverStarted) await this._release(link, ident, rows, true, canRetry);
            return false;
        }
        // Use the same read-only field from each supported bank, never
        // the requested value. Missing feedback leaves the value unknown.
        for (let i=0; i<2; i++) {
            if (!allowed()) break;
            if (this.held[i] !== 'el') continue;
            try { rows[i].commandedPct = await link.commandedPct(ident.units[i].addr); }
            catch (_) { rows[i].commandedPct = null; }
        }
        // Explicit feedback for the opposite set-point is contradictory.
        // Unknown feedback stays unknown; no angle is inferred from duty cycle.
        const opposite = mode === 'OPEN' ? PCT_CLOSE : PCT_OPEN;
        for (const row of rows) row.conflict = row.commandedPct === opposite;
        if (rows.some(r => r.conflict) || !allowed()) {
            await this._release(link, ident, rows, true, canRetry);
            return false;
        }
        return true;
    }
}
module.exports = {Pair};
