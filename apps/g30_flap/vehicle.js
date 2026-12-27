'use strict';

// Passive subscriptions. Never use simulated samples, or a different field's
// last-update time, to grant control. Condition and gear are change events.
const FIELDS = {
    rpm: ['de.bmw.infotainment.vehicle.CDS', 'statusEngineSpeed2', 'actualValueRPMEngineCrankshaft', 500, 1800],
    drive: ['de.bmw.infotainment.drivingexcitement.FES', 'statusFESVehicleDynamicSwitchHMI', 'actualValueModeDrivingExperience', 1800, 5000],
    power: ['de.bmw.infrastructure.VehicleCondition', 'VehicleCondition', 'statusConditionVehicle'],
    gear: ['de.bmw.infrastructure.VehicleInformation', 'statusGearboxDrive', 'statusActualStageDrive'],
    speed: ['de.bmw.infotainment.vehicle.Vehicle2', 'statusCarSpeed2', 'speedVehicleCentreOfGravity', 450, 1300],
};
const validRaw = n => Number.isInteger(n) && n >= 0 && n < 65535;
function observe(ctx, changed, now) {
    const api = ctx.signals;
    const values = {};
    let closed = false, off = false;
    const isOff = power => power === 12 || power === 'FAHRBEREITSCHAFT_BEENDEN' ||
        power === 5 || power === 'WOHNEN';
    const slots = Object.keys(FIELDS).map(k => {
        const fields = FIELDS[k];
        const slot = { k, fields, proxy:null, online:false, seq:0, next:0, stamp:-Infinity };
        values[k] = slot;
        return slot;
    });
    function update(s, event) {
        if (closed || (s.disconnected && !s.online)) return;
        ++s.seq;
        s.value = event && typeof event === 'object' ? event[s.fields[2]] : undefined;
        s.stamp = now();
        if (s.k === 'power') {
            if (isOff(s.value) && !off) {
                // A quick restart cannot reuse samples from the last drive.
                for (const k of ['gear','speed','drive','rpm']) {
                    const prev = values[k];
                    ++prev.seq;
                    prev.fresh = false;
                    prev.value = undefined;
                    prev.stamp = -Infinity;
                    prev.next = 0;
                }
                off = true;
            } else if (s.value === 10 || s.value === 'FAHREN') off = false;
        } else s.fresh = true;
        if (s.online) changed(s.k);
    }
    function poll(s) {
        const t = now();
        const interval = s.fields[3];
        if (closed || !interval || !s.online || !s.proxy || !s.proxy.getValue ||
            t < s.next || t - s.stamp < interval) return;
        s.next = t + interval;
        const seq = ++s.seq;
        const max = Math.min(interval, 800);
        try {
            Promise.resolve(s.proxy.getValue(s.fields[1], max)).then(v => {
                if (!closed && s.online && s.seq === seq && now() >= t && now() - t < max) update(s,v);
            }).catch(() => {});
        } catch (_) { /* expiry below handles missing samples */ }
    }
    function disconnect(s) {
        ++s.seq;
        s.online = false;
        s.disconnected = true;
        s.value = undefined;
        s.stamp = -Infinity;
        s.next = 0;
        if (!closed) changed();
    }
    function shutdown(s) {
        if (s.proxy && s.proxy.shutdown) Promise.resolve().then(() => s.proxy.shutdown()).catch(() => {});
    }
    async function attach(s) {
        try {
            s.proxy = await api.proxy(s.fields[0], '1');
            if (closed) return shutdown(s);
            await api.on(s.proxy, s.fields[1], v => update(s, v), ctx.log);
            // Some providers only populate the second condition event.
            if (!closed && s.k === 'power') {
                try {
                    await api.on(s.proxy, 'vehicleConditionNoCrc', v => {
                        if (v && v.statusConditionVehicle !== undefined) update(s, v);
                    }, ctx.log);
                } catch (_) { /* no secondary event on this provider */ }
            }
            if (closed) return;
            await api.onAvailable(s.proxy, on => {
                if (closed) return;
                if (!on) return disconnect(s);
                s.online = true;
                poll(s);
                changed();
            });
        } catch (_) {
            disconnect(s);
            ctx.log.warn('차량 신호 연결 실패 · ' + s.k);
        }
    }
    function read(k) {
        const s = values[k], age = now() - s.stamp;
        if (closed || !s.online || age < 0 || (s.fields[4] && age >= s.fields[4])) return null;
        return s.value;
    }
    function snapshot() {
        const raw = read('rpm'), gear = read('gear'), power = read('power');
        const ready = power === 10 || power === 'FAHREN';
        const speed = read('speed');
        return {
            rpm:validRaw(raw) ? raw / 4 : null, drive:read('drive'), ready,
            switchingOff:isOff(power),
            freshForReturn:['gear','speed','drive','rpm'].every(k => values[k].fresh === true),
            moving:ready && values.speed.fresh === true && validRaw(speed) && speed > 0,
            park:ready && (gear === 'P' || gear === 1) && speed === 0,
        };
    }
    return {
        start:() => Promise.all(slots.map(attach)), snapshot,
        poll:() => slots.forEach(poll),
        stop() { closed = true; slots.forEach(s => { disconnect(s); shutdown(s); }); },
    };
}
module.exports = { observe, FIELDS };
