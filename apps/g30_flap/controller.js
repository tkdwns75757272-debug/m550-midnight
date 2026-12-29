'use strict';
// One serial queue for discovery, the two-bank request and any hand-back.
// A queued OEM immediately invalidates earlier adjustment requests.
const {DiagLink} = require('./diaglink');
const {matches, banks} = require('./adapters');
const {Pair} = require('./real_adapters');

const {Handback} = require('./handback');

const MODES = ['OEM','OPEN','CLOSED'];

class Controller {
    constructor(ctx, options) {
        this.ctx = ctx;
        this.enabled = options && options.enabled || (() => true);
        this.retryWindow = options && options.retryWindow || (() => null);
        this.monitor = options && options.monitor || (() => false);
        this.now = options && options.now || (() => process.uptime() * 1000);
        this.network = null;
        this.usedRecovery = false;
        this.link = new DiagLink(ctx.signals, ctx.log);
        this.pair = new Pair();
        this.handback = new Handback(ctx.settings, this.pair);
        this.ident = null;
        this.generation = 0;
        this.pending = 0;
        this.returning = false;
        this.queue = Promise.resolve();
        this.state = this._blank();
        this.link.onAvailable(() => {
            // Only an idle, acknowledged automatic pair can survive a lost
            // link as a recovery candidate. In-flight work stays uncertain.
            const prior = this.ident;
            const resume = !this.link.available && !this.network && !this.pending &&
                this.state.requested === 'OPEN' && this.state.accepted === true &&
                this.state.banks.every(b => b.accepted === true && !b.conflict) &&
                this.pair.held.every(Boolean) && !this.handback.record && !this.pair.releasePending &&
                prior && this.monitor(true);
            // Every reconnect needs new evidence, even if the same objects
            // are reused. No old positive reply is allowed across that gap.
            this.generation++;
            this.pair.invalidate();
            if (resume) this._watch(prior, this.pair.held.slice());
            if (this.pair.releasePending && !this.handback.record) this.handback.lock();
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
                if (this.pair.releasePending && !this.handback.record) this.handback.lock();
                this.returning = false;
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
                    await this.link.identifyDme(() => this.armedSetting, !this.pair.releasePending) : null;
                if (this.armedSetting) this.ident = next;
                if (!this.armedSetting || !this._canReturn()) this.pair.invalidate();
            }
            this.state = this._blank();
        });
    }

    // This invitation exists only in this ignition and never upgrades an
    // existing manual lock. Persist uncertainty, never permission to resume.
    _watch(ident, paths) {
        if (this.usedRecovery || this.network || this.handback.ticket ||
            !this.armedSetting || this.ctx.settings.get('driveLink') !== 'on') return;
        if (paths && (paths.length !== 2 || !paths.every((p,i) =>
            (p === 'el' || p === 'ger') && ident.units[i][p]))) return;
        if (this.pair.releasePending && !this.handback.lock(ident.sgbdIndex, paths)) return;
        this.usedRecovery = true;
        this.network = {index:ident.sgbdIndex, paths, units:ident.units, since:this.now()};
    }

    get canRecheck() { return !!this.network || (!!this.handback.ticket && this.pair.releasePending); }
    cancelRecheck() {
        this.network = null;
        if (this.handback.ticket) this.handback.lock();
    }

    // A read may be repeated when one unit isn't ready. The paired OEM write
    // can be attempted only once, after durably converting the ticket to a lock.
    recheck(eligible) {
        const network = this.network;
        const ticket = network || this.handback.ticket;
        const same = () => (network ? this.network : this.handback.ticket) === ticket;
        const epoch = this.link.epoch, generation = this.generation;
        const allowed = () => this.armedSetting && this.link.available &&
            this.link.epoch === epoch && this.generation === generation && eligible();
        return this._serial(async () => {
            if (!ticket || !this.canRecheck || !same() || !allowed()) return;
            const current = () => allowed() && same();
            const next = await this.link.identifyDme(current, true);
            if (!current()) return;
            this.ident = next;
            this.state = this._blank();
            if (!matches(next,this.link)) return;
            if (next.sgbdIndex !== ticket.index ||
                (network && !network.units.every((u,i) => u.el === next.units[i].el && u.ger === next.units[i].ger)) ||
                (ticket.paths && !ticket.paths.every((path,i) => next.units[i][path]))) {
                this.cancelRecheck();
                return;
            }
            this.network = null;
            // When no request left the transport and nothing was held,
            // there is no OEM request to make or acknowledgement to invent.
            if (network && !ticket.paths) {
                if (!this.pair.releasePending && !this.pair.held.some(Boolean) &&
                    !this.handback.record && allowed()) this.state.noOverride = true;
                return;
            }
            this.pair.releasePending = true;
            this.state.releasePending = true;
            if (!this.handback.lock(ticket.index, ticket.paths) || !allowed()) return;
            // Request hand-back on both original paths, including the bank
            // which may already have replied before shutdown. Never adjust here.
            this.pair.held = ticket.paths.slice();
            const result = this.state = this._blank();
            result.restartReturn = !network;
            result.networkReturn = !!network;
            this.returning = true;
            const ok = await this.pair.run(this.link, next, 'OEM', result.banks, allowed);
            const currentLink = matches(next,this.link);
            const accepted = ok && result.banks.every(b => b.accepted === true && b.released === true);
            const problem = !currentLink ? 'link' : !accepted ? 'release' :
                !allowed() ? 'conditions' : !this.handback.clear() ? 'storage' : null;
            if (problem) {
                this.pair.releasePending = true;
                // Keep per-bank evidence only for the current connection.
                this.state = currentLink ? result : this._blank();
                this.state.releasePending = true;
                this.state.error = problem;
                this.state.accepted = false;
                if (!network && problem === 'release' && allowed() && this.monitor(false) &&
                    result.banks.some(b => b.returnNotTaken) &&
                    result.banks.every(b => b.released === true || b.returnNotTaken))
                    this._watch(next, ticket.paths.slice());
                return;
            }
            result.releasePending = false;
            result.accepted = true;
            result.error = null;
        });
    }

    setMode(mode, stillAllowed, shutdown) {
        if (mode === 'OEM') {
            this.generation++;
            this.cancelRecheck();
        }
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
            const ending = typeof shutdown === 'function' && oem && ready && allowed() &&
                this.pair.held.every(Boolean) && this.ctx.settings.get('driveLink') !== 'off';
            const paths = ending ? this.pair.held.slice() : null;
            if (ending) this.handback.lock();
            this.returning = oem;
            // Persist the manual lock before waiting on uncertain returns. A restart during a
            // delayed rollback must not look like a clean start. The separate
            // one-shot ignition recovery in recheck() never gets this option.
            const window = this.retryWindow();
            const automatic = mode === 'OPEN' && window !== null && !this.handback.record &&
                this.ctx.settings.get('driveLink') === 'on' && !this.usedRecovery;
            const watchable = () => automatic && window === this.retryWindow() &&
                serial === this.generation && this.armedSetting && matches(ident,this.link) &&
                this.monitor(false) && result.banks.some(b => b.driveNotTaken) &&
                result.banks.every(b => !b.conflict && (!b.driveIssue || b.driveNotTaken)) &&
                result.banks.every(b => b.released === true || b.returnNotTaken);
            let locked = false;
            const canRetry = () => {
                // For a clear automatic transport interruption, poll with
                // reads first instead of sending timed OEM retries.
                if (watchable()) return false;
                if (ending || window === null || window !== this.retryWindow() ||
                    serial !== this.generation || !this.armedSetting || this.ident !== ident ||
                    !this._canReturn()) return false;
                if (!locked) {
                    if (!this.handback.record && !this.handback.lock()) return false;
                    locked = true;
                    this.returning = result.retryingReturn = true;
                }
                return true;
            };
            let ok = await this.pair.run(this.link, ident, mode, result.banks, allowed, canRetry);
            result.retryingReturn = false;
            // No frame accepted on either bank, no existing override. One
            // delayed admission attempt for the saved automatic choice only.
            // Do not reuse an outstanding listener, a stale scan or a changed
            // parked window. A hold or partial pair never uses this branch.
            const parkedStart = () => mode === 'OPEN' && window !== null &&
                this.retryWindow() === window && this.ctx.settings.get('driveLink') === 'on' &&
                this.ident === ident && !this.handback.record && !this.pair.releasePending && allowed();
            const cleanStart = () => parkedStart() && !this.pair.held.some(Boolean);
            let idleCheck = false;
            if (!ok && result.banks[0].neverStarted && cleanStart()) {
                result.waitingStart = true;
                await new Promise(resolve => setTimeout(resolve, 1000));
                const next = cleanStart() ? await this.link.identifyDme(cleanStart, true) : null;
                result.waitingStart = false;
                idleCheck = cleanStart() && !matches(next, this.link);
                if (cleanStart() && matches(next, this.link) && next.sgbdIndex === ident.sgbdIndex &&
                    next.units.every((u,i) => u.el === ident.units[i].el && u.ger === ident.units[i].ger)) {
                    result.banks = banks(next);
                    ok = await this.pair.run(this.link, next, mode, result.banks, parkedStart, canRetry);
                    idleCheck = result.banks[0].neverStarted === true;
                    result.retryingReturn = false;
                }
            }
            // At a verified ignition-off only, a deferred OEM request needs
            // the same parked, paired verification as a lost shutdown reply.
            // Never turn a refusal, mismatched echo or arbitrary BUSY into a ticket.
            if (ending && !ok && this.pair.releasePending && allowed() && shutdown() &&
                result.banks.every(b => b.released === true || b.noReply === true || b.returnNotTaken === true) &&
                result.banks.some(b => b.noReply || b.returnNotTaken))
                this.handback.remember(ident.sgbdIndex, paths);
            if (!matches(ident, this.link)) {
                this.pair.invalidate();
                this.state = this._blank();
                this.state.requested = mode;
                this.state.accepted = false;
                this.state.error = this.pair.releasePending ? 'release' : 'link';
                // A disconnect during the admission delay invalidates the
                // scan, not the fact that no request ever left the service.
                this.state.cleanBusy = mode === 'OPEN' && result.banks[0].neverStarted === true &&
                    !this.pair.releasePending && !this.handback.record && !this.pair.held.some(Boolean);
                return;
            }
            const returned = oem ? ok : locked && !this.pair.releasePending &&
                this.pair.held.every(p => !p) && result.banks.every(b => !b.rollback || b.released === true);
            const saveFailed = returned && !this.handback.clear();
            if (saveFailed) ok = false;
            result.releasePending = this.pair.releasePending;
            result.accepted = ok === true && result.banks.every(b => b.accepted === true);
            result.error = result.accepted ? null : saveFailed ? 'storage' : result.releasePending ? 'release' :
                result.banks.some(b => b.conflict) ? 'conflict' : 'rejected';
            // Only a fresh ignition can clear this transient stop. It must
            // already be certain no previous adjustment is outstanding.
            result.cleanBusy = mode === 'OPEN' && result.error === 'rejected' &&
                !this.handback.record && !this.pair.held.some(Boolean) &&
                result.banks.some(b => b.driveNotTaken) && (result.banks[0].neverStarted === true ||
                    result.banks.every(b => b.rollback && b.released === true));
            if (!ok && !saveFailed && !locked && !this.usedRecovery) {
                if (watchable()) this._watch(ident, result.banks.map(b => b.returnPath));
                else if (idleCheck && automatic && cleanStart() && this.monitor(false))
                    this._watch(ident, null);
            }
        });
    }
}

module.exports = {Controller, MODES, REFRESH_KEYS:['arm','demo']};
