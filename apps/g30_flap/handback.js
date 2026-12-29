'use strict';

// Keep uncertainty across app restarts. The record carries only the supported
// configuration and paths, never a VIN, a measured position or an approval.
const {knownTwin} = require('./diaglink');
const KEY = 'g30Handback';
const LOCK = 'manual';
class Handback {
    constructor(settings, pair) {
        this.settings = settings;
        this.pair = pair;
        this.record = settings.get(KEY);
        this.ticket = null;
        if (this.record === undefined || this.record === '') return;
        pair.releasePending = true;
        const parts = typeof this.record === 'string' ? this.record.split(':') : [];
        if (parts.length !== 4 || !knownTwin(parts[1]) ||
            !parts.slice(2).every(p => p === 'el' || p === 'ger')) return;
        pair.held = parts.slice(2);
        if (parts[0] === 'stop') this.ticket = {index:parts[1], paths:parts.slice(2)};
    }

    write(value) {
        // Settings.set can succeed in memory while the underlying write failed.
        try {
            if (typeof this.settings.set !== 'function') return false;
            this.settings.set(KEY, value);
            if (this.settings.get(KEY) !== value) return false;
            if (this.settings.file) {
                const data = JSON.parse(require('fs').readFileSync(this.settings.file,'utf8'));
                if (data[KEY] !== value) return false;
            }
            this.record = value;
            return true;
        } catch (_) { return false; }
    }
    lock(index, paths) {
        const prior = this.ticket || (knownTwin(index) && Array.isArray(paths) && paths.length === 2 &&
            paths.every(p => p === 'el' || p === 'ger') ? {index,paths} : null);
        this.ticket = null;
        const value = prior ? [LOCK,prior.index].concat(prior.paths).join(':') : LOCK;
        if (this.record === value) return true;
        return this.write(value);
    }
    remember(index, paths) {
        const value = ['stop',index].concat(paths).join(':');
        if (this.write(value)) this.ticket = {index,paths};
        else this.lock();
    }
    clear() {
        this.ticket = null;
        if (!this.record || this.write('')) return true;
        this.pair.releasePending = true;
        return false;
    }
}
module.exports = {Handback};
