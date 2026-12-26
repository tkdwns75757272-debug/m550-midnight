'use strict';
// G30 Flap: the custom always-open-except-Eco rule against a fake controller. No SDK, no car.
const assert = require('assert');
const path = require('path');
const { AutoFlap, flapFor } = require(path.join(__dirname, '..', 'apps', 'g30_flap', 'auto'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = { info() {}, warn() {}, error() {} };
function auto(set, armed) {
  const sent = [], s = Object.assign({ closeLimit: '4000' }, set || {});
  const ctl = { armedSetting: armed !== false, async setMode(m) { sent.push(m); await sleep(1); return {}; } };
  const eng = { rpm: null, ign: false };
  const a = new AutoFlap({ controller: ctl, get: (k) => s[k], set: (k, v) => { s[k] = v; }, rpm: () => eng.rpm, ignitionOn: () => eng.ign, log: quiet, holdMs: 60 });
  return { a, sent, s, eng };
}
const results = [];
async function t(name, fn) { try { await fn(); results.push('PASS  ' + name); } catch (e) { results.push('FAIL  ' + name + ' :: ' + (e && e.message)); } }
(async () => {
await t('every mode except Eco is OPEN; Eco family is OEM', async () => {
  assert.deepStrictEqual([1,2,3,4,5,6,7,8,9,10,0,61].map(flapFor), ['OPEN','OPEN','OPEN','OPEN','OPEN','OPEN','OEM','OEM','OEM','OPEN',null,null]);
  assert.deepStrictEqual(['SPORT','SPORT_PLUS','COMFORT','COMFORT_PLUS','SPORT_INDIVIDUAL','COMFORT_INDIVIDUAL'].map(flapFor), ['OPEN','OPEN','OPEN','OPEN','OPEN','OPEN']);
  assert.deepStrictEqual(['ECO_PRO','ECO_PRO_PLUS','ECO_PRO_EFFICIENT','ECO_PRO_INDIVIDUAL'].map(flapFor), ['OEM','OEM','OEM','OEM']);
});
await t('the always-open program is on by default; only explicit off disables it', async () => {
  const x = auto({ hold: 'off' }); assert.strictEqual(x.a.linkOn, true);
  await x.a.driveMode(4); assert.deepStrictEqual(x.sent, ['OPEN']);
  const y = auto({ hold: 'off', driveLink: 'off' }); assert.strictEqual(y.a.linkOn, false); await y.a.driveMode(4); assert.deepStrictEqual(y.sent, []);
});
await t('Cancel toggle: ON -> OEM, OFF -> back to mapped OPEN, state persists in driveLink', async () => {
  const x = auto({ hold: 'off', driveLink: 'on' }); await x.a.driveMode(4); x.sent.length = 0;
  await x.a.toggle(); assert.strictEqual(x.s.driveLink, 'off'); assert.strictEqual(x.a.desired, 'OEM'); assert.deepStrictEqual(x.sent, ['OEM']);
  await x.a.toggle(); assert.strictEqual(x.s.driveLink, 'on'); assert.strictEqual(x.a.desired, 'OPEN'); assert.deepStrictEqual(x.sent, ['OEM','OPEN']);
});
await t('Cancel OFF ignores later mode changes; Cancel ON follows again', async () => {
  const x = auto({ hold: 'off', driveLink: 'on' }); await x.a.driveMode(4); await x.a.toggle(); x.sent.length = 0;
  await x.a.driveMode(1); await x.a.driveMode(7); assert.deepStrictEqual(x.sent, []);
  await x.a.toggle(); assert.strictEqual(x.a.desired, 'OEM', 'turning on in Eco is OEM'); assert.deepStrictEqual(x.sent, ['OEM']);
  await x.a.driveMode(4); assert.deepStrictEqual(x.sent, ['OEM','OPEN']);
});
await t('engine start sends the mapped mode immediately instead of waiting for the 5 s hold', async () => {
  const x = auto({ hold: 'fast', driveLink: 'on' });
  x.a.drive = 4; // mode known from the bus before the start (no driveMode() call, so nothing sent yet)
  assert.deepStrictEqual(x.sent, []);
  x.eng.rpm = 900; await x.a.tick(); await sleep(15);
  assert.deepStrictEqual(x.sent, ['OPEN']); assert(x.a.nextAt > Date.now() + 3000, 'a hold is now scheduled');
  x.a._stop();
});
await t('engine start in Eco does not open; switching to Comfort opens', async () => {
  const x = auto({ hold: 'fast', driveLink: 'on' }); x.a.drive = 7; x.eng.rpm = 900; await x.a.tick(); await sleep(15);
  assert.deepStrictEqual(x.sent, ['OEM']); await x.a.driveMode(4); assert.deepStrictEqual(x.sent, ['OEM','OPEN']);
});
await t('OPEN is never closed by high rpm, and drive holds through D/S program changes', async () => {
  const x = auto({ hold: 'off', driveLink: 'on' }); await x.a.driveMode(4); x.sent.length = 0; x.eng.rpm = 7300; await x.a.tick();
  assert(!x.sent.includes('CLOSED') && !x.sent.includes('OEM'), 'no close/OEM at high rpm: ' + x.sent.join(','));
  await x.a.driveMode(1); await x.a.driveMode(4); assert.deepStrictEqual(x.sent, ['OPEN']); // same OPEN is deduped
});
await t('mode transitions use the G30 rule: Comfort -> Sport -> Eco -> Comfort', async () => {
  const x = auto({ hold: 'off', driveLink: 'on' }); await x.a.driveMode(4); await x.a.driveMode(2); await x.a.driveMode(7); await x.a.driveMode(4);
  assert.deepStrictEqual(x.sent, ['OPEN','OEM','OPEN']); // repeated OPEN after Sport is deduped
});
for (const r of results) console.log(r);
const failed = results.filter((r) => r.startsWith('FAIL'));
console.log(failed.length ? 'FAILED ' + failed.length : 'ALL PASS (' + results.length + ')');
process.exit(failed.length ? 1 : 0);   // AutoFlap hold timers would otherwise keep the test process alive
})();