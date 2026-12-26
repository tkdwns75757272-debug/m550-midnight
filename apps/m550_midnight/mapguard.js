'use strict';

// cluster-render: src/server.cpp format_status, src/slots.cpp rows_text.
// An idle renderer can still have BMW navigation in the physical map slot.
// Accept only an explicitly free ID7 slot and no pending users of the map.
function checkStatus(text) {
    const unknown = 'Map status unavailable';
    if (typeof text !== 'string' || !text || text.length > 262144) return unknown;
    let target = false, slot = false;
    const rows = text.split(/\r?\n/);
    for (let i = 0; i < rows.length; ++i) {
        const line = rows[i].trim();
        if (/^target\s+map\b/i.test(line)) {
            if (target) return unknown;
            if (!/^target map: slot 0x100 scene 0x0?10004f0 1088x480: idle(?:; scene published)?$/.test(line))
                return 'Map not idle';
            target = true;
        } else if (/^slot\s+0x0*100\b/i.test(line)) {
            if (slot) return unknown;
            // Status 0 is locked. Status 2 is in use. Even a parked row
            // (map 3) must not be claimed; map 0 is an unmapped entry.
            if (!/^slot 0x100 status 1: 0x[0-9a-f]+ class [0-9]+ map 0(?:, 0x[0-9a-f]+ class [0-9]+ map 0)*$/.test(line))
                return 'Map in use or locked';
            slot = true;
        } else if (/\bhosts map\b/i.test(line) ||
                   (/^(layer|scene|canvas|asset)\s/.test(line) && /\bon map\b/.test(line))) {
            return 'Another app uses map';
        }
    }
    return target && slot ? '' : unknown;
}

// The caller owns the startup timeout, stopping on transport or layer
// failure, and sending the layer with contend=0, guide_hold=0 and yield=1.
// This read-only check does not take a lock or request a display slot.
module.exports = function preflight(cr, onFree, abort) {
    let closed = false, started = false, shown = false;
    function cleanup() {
        if (closed) return;
        closed = true;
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
        if (closed || started) return;
        const issue = checkStatus(text);
        if (issue) return stop(issue);
        started = true;
        cr.removeListener('status', status);
        onFree();
    }
    function host(name, ev) {
        // A hosted map can be relocated and scaled onto the foreground
        // panel. Do not draw into it, even if the host is currently hidden.
        if (name === 'map' && (!ev || ev.into !== '')) stop('Map hosted by another app');
    }
    function target(name, state, holder, reason, guideOff, disabled) {
        if (closed) return;
        if (guideOff || disabled || /(?:locked|warning|door[ _-]?open)/i.test(reason || ''))
            return stop('Cluster warning or lock');
        if (name !== 'map') return;
        if (reason) return stop('Map unavailable');
        if (!shown && state === 'idle' && holder === 'none') return;
        if (started && !shown && state === 'acquiring' && holder === 'none') return;
        if (started && state === 'shown' && holder === 'us') {
            shown = true;
            return;
        }
        stop('Map busy or released');
    }
    const maps = String(cr.targets || '').split(',').filter(s => /^map:/.test(s));
    if (cr.backend !== 'id7' || maps.length !== 1 || maps[0] !== 'map:1088x480' ||
        typeof cr.status !== 'function') {
        stop('Requires ID7 map 1088x480');
        return cleanup;
    }
    cr.on('target', target);
    cr.on('host', host);
    cr.on('status', status);
    try { cr.status(); } catch (_) { stop('Map status unavailable'); }
    return cleanup;
};
