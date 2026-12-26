'use strict';
// Synthetic, offline cluster-render status fixtures. The service prints
// hex ids via %llx. See src/server.cpp format_status, src/slots.cpp
// rows_text, test/service_test.cpp L365-371 and test/slots_test.cpp L4767-68.
const assert = require('assert');
const EventEmitter = require('events');
const preflight = require('../apps/m550_midnight/sideguard');
const idle = 'target panel: slot 0x203 scene 0x10004f8 1920x720: idle';
const slot = 'slot 0x203 status 1: 0x0 class 0 map 0';
const free = ['upload: cap 4000 KB/s', idle, 'target map: slot 0x100 scene 0x10004f0 1088x480: idle',
    'target hud: slot 0x323 scene 0x1000400 800x480: shown (us); rendered',
    slot, 'slot 0x100 status 2: 0x1000300 class 0 map 1',
    'slot 0x323 status 2: 0x1000400 class 0 map 1',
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
    s.event('target', 'panel', 'idle', 'none', '', false, false);
    s.event('target', 'hud', 'shown', 'us', '', false, false);
    s.event('target', 'map', 'parked', 'stock', 'parked behind stock', false, false);
    s.event('host', 'panel', {into:'', shown:0});
    s.event('status', free);
    s.event('target', 'panel', 'acquiring', 'none', '', false, false);
    s.event('target', 'panel', 'shown', 'us', '', false, false);
    s.event('target', 'panel', 'shown', 'us', '', false, false);
    s.check(1,0,true);
}
for (const status of [
    free, free.replace(idle,idle+'; scene published'), free.replace(/\n/g,'\r\n'),
    idle+'\n'+slot+'\n', free.replace(slot,slot+', 0x1000401 class 0 map 0'),
    free.replace('scene 0x10004f8','scene 0x010004f8')
]) {
    const s = start();
    assert.strictEqual(s.requests,1);
    s.check(0,0,true);
    s.event('status', status);
    s.event('status', status);
    s.check(1,0,true);
    s.release(); s.release(); s.event('target','panel','waiting','foreign','locked');
    s.check(1,0,false);
}
for (const spec of [
    {backend:'id8'}, {backend:undefined}, {targets:'panel:1920x720,panel:874x749'},
    {targets:'panel:1920x720,panel:1920x720'}, {targets:'panel:874x749'}, {targets:'map:1088x480'},
    {targets:''}, {targets:undefined}, {status:null}, {status() {throw Error('dummy');}}
]) {
    const s=start(spec);
    s.check(0,1,false); s.event('status',free);s.check(0,1,false);
}
for (const status of [
    null, 0, undefined, [], {}, '', 'not supported on this car', 'x'.repeat(262145), idle, slot,
    free.replace('1920x720','874x749'), free.replace('scene 0x10004f8','scene 0x1000400'),
    free.replace('slot 0x203 ','slot 0x100 '), free.replace('idle','idle; scene kept fetched through the slot\'s lock'),
    free.replace('idle','idle; scene fetched, not mapped (preload)'), free.replace('idle','waiting (stock) slot locked'),
    free.replace('idle','shown (us)'), free.replace('idle','parked (stock) parked behind stock'),
    free.replace('idle','acquiring'), free.replace('status 1:', 'status 0:'), free.replace('status 1:', 'status 2:'),
    free.replace(slot,'slot 0x203 status 1:'), free.replace(slot,'slot 0x203 status 1: unknown'),
    free.replace(slot,slot+', 0x1000401 class 0 map 1'),free.replace(slot,slot+', 0x1000401 class 0 map 3'),
    free.replace('0x0 class 0 map 0','0x10004f8 class 0 map 2'),
    free+idle,free+slot,free+'slot 0x203 status 2: 0x1000401 class 0 map 1',
    free+'other_app hosts panel from its layers on hud at 120x90+1+3 from 1920x720+0+0',
    free+'other_app hosts map from its layers on panel at 120x90+1+3 from 1088x480+0+0',
    free+'scene 71 of widget on hud: app.bin and 2 resource files, 12 KB; hosts panel at 120x90+1+3',
    free+'scene 71 of widget on panel: app.bin and 2 resource files',
    free+'layer 12 effect of any_app on panel, ambient z 10: waiting',
    free+'canvas 12 128x60 of any_app on panel: not made yet',
    free+'asset 12 rgba8 144x72 of any_app on panel: written',
    free+'target map: slot 0x100 scene 0x10004f0 1088x480: waiting slot locked'
]) {
    const s=start();
    s.event('status',status);s.event('status',free);s.check(0,1,false);
}
for (const event of [
    ['host','map',{into:'panel',shown:1}],['host','panel',{into:'hud',shown:0}],
    ['host','panel',{}],['host','panel',null],
    ['target','panel','waiting','stock','slot locked'],['target','panel','waiting','none',''],
    ['target','panel','parked','stock'],['target','panel','parked','foreign'],
    ['target','panel','shown','none'],['target','panel','shown','stock'],['target','panel','shown','foreign'],
    ['target','panel','shown','us','warning'],['target','panel','shown','us','door_open'],
    ['target','panel','shown','us','',true,false], ['target','panel','shown','us','',false,true],
    ['target','panel','loaded','none'],['target','panel','unexpected','us'],
    ['target','map','waiting','none','slot locked'],['target','map','shown','us','door open'],
    ['target','map','shown','us','',false,true],['target','hud','waiting','none','warning']
]) {
    for(const after of [false,true]){
        const s=start();
        if(after) normal(s);
        s.event.apply(null,event);s.event('status',free);
        s.check(after?1:0,1,false);
    }
}
for (const state of ['idle','acquiring','lingering','unavailable','loading']){
    const s=start();normal(s);s.event('target','panel',state,'none','');s.check(1,1,false);
}
{
    const s=start();
    s.release(); s.event('status',free); s.check(0,0,false);
}
{
    const s=start({status(){this.emit('status',free);}});
    s.check(1,0,true);s.release();s.check(1,0,false);
}
{
    const s=start(); s.event('status',free); s.event('target','panel','acquiring','none','');
    s.event('target','panel','idle','none','');s.check(1,1,false);
}
const shown = 'target panel: slot 0x203 scene 0x10004f8 1920x720: shown (us); rendered';
const occupied = 'slot 0x203 status 2: 0x10004f8 class 0 map 1';
const left = 'layer 1 effect of m550_midnight on panel, ambient z -900, guide_hold 0: shown';
const right = 'layer 2 effect of m550_midnight on panel, ambient z -900, guide_hold 0: shown';
const mine = [shown, occupied, left, right, ''].join('\n');
const granted = free.replace(idle,shown).replace(slot,occupied) +
    'asset 2 rgba8 400x400 of m550_midnight on panel: 1 upload\n'+left+'\n'+
    'asset 3 rgba8 400x400 of m550_midnight on panel: 1 upload\n'+right+'\n';
for (const reply of [
    mine,granted,granted.replace('; rendered',''),granted.replace('; rendered','; renderer subscription not observable'),
    granted.replace('; rendered','; renderer not subscribed for 88 ms'),
    granted.replace('; rendered','; rendered: renderer KOMBI subscribed for 5 s'),
    granted.replace(occupied,occupied+', 0x1000401 class 0 map 0'),
    granted.replace(occupied,occupied.replace('map 1','map 2')),
    granted.replace(/, guide_hold 0/g,'')
]) {
    const s=start(); normal(s);
    let visible=0;
    s.release.verify(()=>visible++);
    assert.strictEqual(s.requests,2);
    assert.strictEqual(visible,0);
    s.event('status',reply);s.event('status',reply);
    assert.strictEqual(visible,1);
    s.check(1,0,true);s.release();
}
for (const reply of [
    null,free,granted.replace(shown,idle),granted.replace('scene 0x10004f8','scene 0x1000400'),
    mine.replace('0x10004f8 class','0x1000400 class'),mine.replace('map 1','map 3'),mine.replace('map 1','map 0'),
    mine.replace('status 2:','status 0:'),mine.replace('status 2:','status 1:'),
    mine.replace(occupied,occupied+', 0x10004f8 class 0 map 1'),mine.replace(occupied,occupied+', 0x1000401 class 0 map 3'),
    mine.replace(right,''),mine.replace(left,right),mine.replace('ambient','alert'),
    mine.replace('m550_midnight','other_app'),mine.replace('0: shown','0: waiting'),mine+left,
    mine+'layer 3 effect of m550_midnight on panel, content z 1: shown',
    mine+'asset 4 rgba8 32x32 of another on panel: 1 upload',
    mine+'scene 5 of another on panel: app.bin',mine+'other_app hosts map from its layers on panel at 30x30',
    mine+'slot 0x203 status 1: 0x0 class 0 map 0',mine+'target map: slot 0x100 scene 0x10004f0 1088x480: waiting slot locked'
]) {
    const s=start();normal(s);
    let visible=0;
    s.release.verify(()=>visible++);
    s.event('status',reply);s.event('status',mine);
    assert.strictEqual(visible,0);s.check(1,1,false);
}
{
    const s=start();normal(s);
    let visible=0;s.release.verify(()=>visible++);
    s.event('target','panel','waiting','stock','slot locked');
    s.event('status',mine);assert.strictEqual(visible,0);s.check(1,1,false);
}
{
    const s=start();s.event('status',free);
    s.release.verify(()=>assert.fail('too early'));s.check(1,1,false);
}
{
    const s=start();normal(s);
    s.release.verify(()=>assert.fail('after cleanup'));
    s.release();s.event('status',mine);s.check(1,0,false);
}
{
    const s=start();normal(s);
    s.release.verify(()=>assert.fail('overlap'));
    s.release.verify(()=>assert.fail('overlap'));s.check(1,1,false);
}
{
    ++cases;
    const cr=new EventEmitter();
    let visible=0,release;
    cr.targets='panel:1920x720';
    cr.backend='id7';
    cr.status=function(){};
    cr.on('target',(_name,state)=>{if(state==='shown')release.verify(()=>visible++);});
    release=preflight(cr,()=>{},s=>assert.fail(s));
    cr.emit('status',free);cr.emit('target','panel','shown','us','');
    assert.strictEqual(visible,0);cr.emit('status',mine);assert.strictEqual(visible,1);
    release();
}
console.log(cases+' synthetic stationary panel preflight cases passed.');
