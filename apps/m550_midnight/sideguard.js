'use strict';

// Read-only checks, using cluster-render server.cpp::format_status and
// slots.cpp::rows_text. Idle alone is not enough: the physical panel slot
// may be occupied by the stock HMI even when no renderer client wants it.
function checkStatus(text, active) {
    const unknown = 'Panel status unavailable';
    if (typeof text !== 'string' || !text || text.length > 262144) return unknown;
    let target = false, slot = false;
    const layers = new Set();
    const rows = text.split(/\r?\n/);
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
        } else if (/^target /.test(line) && /locked|warning|door[ _-]?open/i.test(line)) {
            return 'Cluster warning or lock';
        }
    }
    return target && slot && (!active || layers.size === 2) ? '' : unknown;
}

// Caller supplies connection and expiry timers, enforces P and fresh zero
// speed, and owns both layer refs. Never activate either on preflight alone.
module.exports = function preflight(cr, onFree, abort) {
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
        const issue = checkStatus(text, started);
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
        if (guideOff || disabled || /locked|warning|door[ _-]?open/i.test(reason || ''))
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
