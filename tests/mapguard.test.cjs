'use strict';
// No device I/O. These are synthetic records from the public status format
// (cluster-render src/{server,slots}.cpp, test/slots_test.cpp:713-734,
// test/service_test.cpp:365-371), not telemetry or a real vehicle capture.
const assert = require('assert');
const EventEmitter = require('events');
const preflight = require('../apps/m550_midnight/mapguard');
const idle = 'target map: slot 0x100 scene 0x10004f0 1088x480: idle';
const slot = 'slot 0x100 status 1: 0x10004f0 class 0 map 0, 0x1000300 class 0 map 0';
const free = ['upload: cap 4000 KB/s', idle, 'target panel: slot 0x203 scene 0x10004f8 1920x720: idle',
    'target hud: slot 0x323 scene 0x1000400 800x480: unavailable',
    slot, 'slot 0x203 status 2: 0x1000401 class 0 map 1',
    'layer 8 image of another_app on hud, content z 15: shown', ''].join('\n');
let cases = 0;
function start(spec) {
    ++cases;
    const cr = new EventEmitter();
    const s = {opened:0, errors:[], requests:0};
    Object.assign(cr, {
        targets:'map:1088x480,panel:1920x720,hud:800x480',
        backend:'id7', status() { ++s.requests; }
    }, spec || {});
    const release = preflight(cr, () => ++s.opened, m => s.errors.push(m));
    s.check = function (opened, errors, live) {
        assert.strictEqual(s.opened, opened);
        assert.strictEqual(s.errors.length, errors, s.errors.join(', '));
        if (errors) assert(/^[\w ]+$/.test(s.errors[0]));
        ['host', 'target', 'status'].forEach(k =>
            assert.strictEqual(cr.listenerCount(k), live && !(opened && k === 'status') ? 1 : 0));
    };
    s.release = release;
    s.event = function () { cr.emit.apply(cr,arguments); };
    return s;
}
function normal(s) {
    s.event('target', 'map', 'idle', 'none', '', false, false);
    s.event('target', 'hud', 'shown', 'us', '', false, false);
    s.event('host', 'map', {into:'', shown:0});
    s.event('status', free);
    s.event('target', 'map', 'acquiring', 'none', '', false, false);
    s.event('target', 'map', 'shown', 'us', '', false, false);
    s.event('target', 'map', 'shown', 'us', '', false, false);
    s.check(1,0,true);
}
for (const status of [
    free, free.replace(idle,idle+'; scene published'), free.replace(/\n/g,'\r\n'),
    idle+'\nslot 0x100 status 1: 0x0 class 0 map 0\n',
    free.replace('scene 0x10004f0','scene 0x010004f0')
]) {
    const s = start();
    assert.strictEqual(s.requests,1);
    s.check(0,0,true);
    s.event('status', status);
    s.event('status', status);
    s.check(1,0,true);
    s.release(); s.release(); s.event('target','map','waiting','foreign','locked');
    s.check(1,0,false);
}
for (const spec of [
    {backend:'id8'}, {backend:undefined}, {targets:'map:1088x480,map:874x749'},
    {targets:'map:1088x480,map:1088x480'}, {targets:'map:874x749'}, {targets:'panel:1920x720'},
    {targets:''}, {targets:undefined}, {status:null}, {status() {throw Error('dummy');}}
]) {
    const s=start(spec);
    s.check(0,1,false); s.event('status',free);s.check(0,1,false);
}
for (const status of [
    null, 0, undefined, [], {}, '', 'not supported on this car', 'x'.repeat(262145), idle, slot,
    free.replace('1088x480','874x749'), free.replace('scene 0x10004f0','scene 0x1000400'),
    free.replace('slot 0x100 ','slot 0x203 '), free.replace('idle','idle; scene kept fetched through the slot\'s lock'),
    free.replace('idle','idle; scene fetched, not mapped (preload)'), free.replace('idle','waiting (stock) slot locked'),
    free.replace('idle','shown (us)'), free.replace('idle','parked (foreign) parked behind foreign'),
    free.replace('idle','acquiring'), free.replace('status 1:', 'status 0:'), free.replace('status 1:', 'status 2:'),
    free.replace(slot,'slot 0x100 status 1:'), free.replace(slot,'slot 0x100 status 1: unknown'),
    free.replace('map 0,','map 1,'),free.replace('map 0,','map 3,'),
    free.replace('0x1000300 class 0 map 0','0x1000300 class 0 map 2'),
    free+idle,free+slot,free+'slot 0x100 status 2: 0x1000300 class 0 map 1',
    free+'other_app hosts map from its layers on panel at 120x90+1+3 from 1088x480+0+0',
    free+'scene 71 of widget on panel: app.bin and 2 resource files, 12 KB; hosts map at 120x90+1+3',
    free+'scene 71 of widget on map: app.bin and 2 resource files',
    free+'layer 12 effect of any_app on map, ambient z 10: waiting',
    free+'canvas 12 128x60 of any_app on map: not made yet',
    free+'asset 12 rgba8 144x72 of any_app on map: written'
]) {
    const s=start();
    s.event('status',status);s.event('status',free);s.check(0,1,false);
}
for (const event of [
    ['host','map',{into:'panel',shown:1}],['host','map',{into:'hud',shown:0}],
    ['host','map',{}],['host','map',null],
    ['target','map','waiting','stock','slot locked'],['target','map','waiting','none',''],
    ['target','map','parked','stock'],['target','map','parked','foreign'],
    ['target','map','shown','none'],['target','map','shown','stock'],['target','map','shown','foreign'],
    ['target','map','shown','us','warning'],['target','map','shown','us','door_open'],
    ['target','map','shown','us','',true,false], ['target','map','shown','us','',false,true],
    ['target','map','loaded','none'],['target','map','unexpected','us'],
    ['target','panel','waiting','none','slot locked'],['target','panel','shown','us','door open'],
    ['target','panel','shown','us','',false,true],['target','hud','waiting','none','warning']
]) {
    for(const after of [false,true]){
        const s=start();
        if(after) normal(s);
        s.event.apply(null,event);s.event('status',free);
        s.check(after?1:0,1,false);
    }
}
for (const state of ['idle','acquiring','lingering','unavailable','loading']){
    const s=start();normal(s);s.event('target','map',state,'none','');s.check(1,1,false);
}
{
    const s=start();
    s.release(); s.event('status',free); s.check(0,0,false);
}
{
    const s=start({status(){this.emit('status',free);}});
    s.check(1,0,true);s.release();s.check(1,0,false);
}
console.log(cases+' synthetic map preflight cases passed.');
