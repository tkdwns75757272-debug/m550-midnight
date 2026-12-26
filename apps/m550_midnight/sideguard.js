'use strict';

// Listen only. No map, HUD, guide, host or cut-out requests. The physical
// slot table and events are complementary: a lock need not name a warning.
// IDs: cluster-render src/slots.cpp is_guidance, cluster-render.conf
// guide_slots / hud_yield_slots, and test/slots_test.cpp hud_auto.
const notice = /locked|warning|door[ _-]?open|pop[ _-]?up|check[ _-]?control|seat[ _-]?belt|guidance|assisted[ _-]?driving|alert/i;
const interrupts = new Set([0x103,0x105,0x111,0x321,0x322,0x371,0x372]);
const watched = new Set([0x100,0x101,0x103,0x104,0x105,0x111,0x201,0x202,
    0x321,0x322,0x323,0x371,0x372,0x373]);
const messages = new Set([
    0x01000200,0x01000201,0x01000210,0x01000211,  // HUD route information
    0x01000300,0x01000301,0x01000310,0x01000311,0x01000312,0x01000313,0x01000314,
    0x01000360,0x01000251,0x01000351,0x01000600 // assistance, lists and pop-ups
]);
function makeMonitor() {
    const knownSlots = new Set(), knownTargets = new Set();
    function unsafeTarget(name, state, holder) {
        if (name === 'guide' || name === 'guide_auto')
            return state !== 'idle' && state !== 'unavailable';
        if (name !== 'map' && name !== 'hud') return false;
        if (state === 'unavailable') return name === 'map' || knownTargets.has(name);
        if (name === 'map' && (state === 'shown' || holder === 'foreign')) return true;
        if (!/^(idle|acquiring|shown|lingering|waiting|parked|loading|loaded)$/.test(state)) return true;
        knownTargets.add(name);
        return false;
    }
    function hazard(rows) {
        const current = new Set();
        let full = false;
        for (const raw of rows) {
            const line = raw.trim();
            if (/^upload: cap /.test(line)) full = true;
            if (/^target /.test(line)) {
                if (notice.test(line)) return true;
                const t = /^target (map|hud|guide|guide_auto): /.exec(line);
                if (!t) continue;
                full = true;
                const fields = / [0-9]+x[0-9]+: ([a-z]+)\b(?: \(([a-z]+)\))?/.exec(line);
                if (!fields || unsafeTarget(t[1], fields[1], fields[2])) return true;
                continue;
            }
            if (!/^slot 0x/i.test(line)) continue;
            const header = /^slot (0x[0-9a-f]+) status ([012]): (.+)$/.exec(line);
            if (!header) return true;
            const id = Number(header[1]), state = Number(header[2]);
            if (id === 0x203) continue; // checked more strictly by checkStatus
            if (watched.has(id)) {
                full = true;
                if (current.has(id)) return true;
                current.add(id);
                // Different cars initially leave one guide and one HUD bank
                // disabled. A *transition* to disabled is a possible lock.
                if (!state && (id === 0x100 || knownSlots.has(id))) return true;
                if (state) knownSlots.add(id);
                if (state === 2 && interrupts.has(id)) return true;
            }
            let ordinaryMap = false;
            for (const entry of header[3].split(', ')) {
                const row = /^(0x[0-9a-f]+) class [0-9]+ map ([0-3])$/.exec(entry);
                if (!row) return true;
                const content = Number(row[1]), mapping = Number(row[2]);
                if (mapping === 0) continue;
                // Plain BMW background map is permitted, never displaced.
                // The same scene number elsewhere is not that exception.
                if (id === 0x100 && content === 0x01000300 && mapping <= 2 &&
                    state === 2 && !ordinaryMap) {
                    ordinaryMap = true;
                    continue;
                }
                if (id === 0x100 || interrupts.has(id) || messages.has(content)) return true;
            }
            if (id === 0x100 && state === 2 && !ordinaryMap) return true;
        }
        // Panel-only reports give no other slot evidence. Once a full table
        // has reported a live slot, its disappearance from one is unsafe.
        if (full) for (const id of knownSlots) if (!current.has(id)) return true;
        return false;
    }
    return {hazard:hazard, unsafeTarget:unsafeTarget};
}

// Read-only checks, using cluster-render server.cpp::format_status and
// slots.cpp::rows_text. Idle alone is not enough: the physical panel slot
// may be occupied by the stock HMI even when no renderer client wants it.
function checkStatus(text, active, monitor) {
    const unknown = 'Panel status unavailable';
    if (typeof text !== 'string' || !text || text.length > 262144) return unknown;
    let target = false, slot = false;
    const layers = new Set();
    const rows = text.split(/\r?\n/);
    if (monitor.hazard(rows)) return 'Cluster warning or lock';
    for (let i = 0; i < rows.length; ++i) {
        const line = rows[i].trim();
        if (/^target\s+panel\b/i.test(line)) {
            if (target) return unknown;
            // Reject shared HUD scene 0x1000400 and all unrecognised profiles.
            if (active) {
                if (!/^target panel: slot 0x203 scene 0x0?10004f8 1920x720: shown \(us\)(?:; (?:rendered(?:: renderer [^;]+ subscribed for [0-9]+ s)?|renderer subscription not observable|renderer not subscribed for [0-9]+ ms))?$/.test(line))
                    return 'Panel ownership changed';
            } else if (!/^target panel: slot 0x203 scene 0x0?10004f8 1920x720: idle(?:; scene published)?$/.test(line))
                    return 'Panel not idle or unsupported';
            target = true;
        } else if (/^slot\s+0x0*203\b/i.test(line)) {
            if (slot) return unknown;
            // Available (1) with nothing mapped before the request. Then in
            // use (2) by our expected scene alone, without any parked rows.
            const match = /^slot 0x203 status ([12]): (.+)$/.exec(line);
            if (!match || match[1] !== (active ? '2' : '1'))
                return 'Panel in use or locked';
            let own = 0;
            const entries = match[2].split(', ');
            for (let j = 0; j < entries.length; ++j) {
                if (/^0x[0-9a-f]+ class [0-9]+ map 0$/.test(entries[j])) continue;
                if (!active || !/^0x0?10004f8 class 0 map [12]$/.test(entries[j]))
                    return 'Panel in use or locked';
                ++own;
            }
            if (active && own !== 1) return 'Panel ownership changed';
            slot = true;
        } else if (/\bhosts panel\b/i.test(line) ||
                   (/\bhosts\b/i.test(line) && /\bon panel\b/i.test(line))) {
            return 'Another app uses panel';
        } else if (/^(layer|scene|canvas|asset)\s/.test(line) && /\bon panel\b/.test(line)) {
            if (!active) return 'Another app uses panel';
            if (/^asset [0-9]+ [^:]+ of m550_midnight on panel:/.test(line)) continue;
            const layer = /^layer ([0-9]+) effect of m550_midnight on panel, (?:ambient|content) z -?[0-9]+(?:, guide_hold 0)?: shown$/.exec(line);
            if (!layer || layers.has(layer[1])) return 'Unexpected panel layer';
            layers.add(layer[1]);
        }
    }
    return target && slot && (!active || layers.size === 2) ? '' : unknown;
}

// Caller supplies connection and expiry timers, enforces P and fresh zero
// speed, and owns both layer refs. Never activate either on preflight alone.
module.exports = function preflight(cr, onFree, abort) {
    const monitor = makeMonitor();
    let closed = false, started = false, acquiring = false, shown = false;
    let pending = null;
    function cleanup() {
        if (closed) return;
        closed = true;
        pending = null;
        cr.removeListener('status', status);
        cr.removeListener('target', target);
        cr.removeListener('host', host);
    }
    function stop(message) {
        if (closed) return;
        cleanup();
        abort(message);
    }
    function status(text) {
        if (closed || (started && !pending)) return;
        const issue = checkStatus(text, started, monitor);
        if (issue) return stop(issue);
        const callback = started ? pending : onFree;
        pending = null;
        started = true;
        cr.removeListener('status', status);
        callback();
    }
    // The renderer can fall back to the HUD scene during acquisition. The
    // caller keeps u_show at 0 until BOTH side refs and the target report
    // shown, and calls this once more to verify ownership before revealing.
    cleanup.verify = function verify(onVerified) {
        if (closed) return;
        if (!started || !shown || pending || typeof onVerified !== 'function')
            return stop('Panel not ready');
        pending = onVerified;
        cr.on('status', status);
        try { cr.status(); } catch (_) { stop('Panel status unavailable'); }
    };
    function host(name, ev) {
        // Reject relocation in either direction, even if currently hidden.
        if ((name === 'panel' && (!ev || ev.into !== '')) || (ev && ev.into === 'panel'))
            stop('Panel hosted by another app');
    }
    function target(name, state, holder, reason, guideOff, disabled) {
        if (closed) return;
        if (guideOff || disabled || notice.test(reason || '') || monitor.unsafeTarget(name, state, holder))
            return stop('Cluster warning or lock');
        if (name !== 'panel') return;
        if (reason) return stop('Panel unavailable');
        if (!acquiring && !shown && state === 'idle' && holder === 'none') return;
        if (started && !shown && state === 'acquiring' && holder === 'none') {
            acquiring = true;
            return;
        }
        if (started && state === 'shown' && holder === 'us') {
            shown = true;
            return;
        }
        stop('Panel busy or released');
    }
    const panels = String(cr.targets || '').split(',').filter(s => /^panel:/.test(s));
    if (cr.backend !== 'id7' || panels.length !== 1 || panels[0] !== 'panel:1920x720' ||
        typeof cr.status !== 'function') {
        stop('Requires ID7 panel 1920x720');
        return cleanup;
    }
    // Record the target grant before the caller can request verification.
    cr.prependListener('target', target);
    cr.on('host', host);
    cr.on('status', status);
    try { cr.status(); } catch (_) { stop('Panel status unavailable'); }
    return cleanup;
};
