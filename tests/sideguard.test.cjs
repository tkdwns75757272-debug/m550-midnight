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
// Monitoring is per connection and read-only. Ordinary stock map, alternate
// disabled slots and zero mappings do not signal an active route.
const baseMap='slot 0x100 status 2: 0x1000300 class 0 map 1';
const baseHud='slot 0x323 status 2: 0x1000400 class 0 map 1';
const row=(slot, state, content, map)=>'slot 0x'+slot+' status '+state+': 0x'+(content||'0')+' class 0 map '+(map||0);
const add=(st,line)=>st+line+'\n';
const visibleCases=[
    ['103',0],['105',1],['111',1],['321',1],['322',1],['371',0],['372',0],['373',0]
].map(v=>row(v[0],v[1])).join('\n');
function checked(s,reply,allowed) {
    let visible=0;
    s.release.verify(()=>visible++);
    s.event('status',reply);
    assert.strictEqual(visible,allowed?1:0);
    s.check(1,allowed?0:1,allowed);
}
function begin(extra) {
    const s=start();
    s.event('status',extra||free);
    s.event('target','panel','shown','us','');
    s.check(1,0,true);
    return s;
}
for (const text of [
    add(granted,visibleCases), add(granted,visibleCases.replace('0x103 status 0','0x103 status 1').replace('0x105 status 1','0x105 status 0')),
    add(granted,row('103',1,'1000310',0)), add(granted,row('111',1,'1000360',0)),
    granted.replace(baseMap,baseMap+', 0x10004f0 class 0 map 0'),
    granted.replace(baseMap,row('100',2,'01000300',2)),
    granted.replace(baseMap,row('100',1,'1000300',0)),
    granted.replace(baseMap,row('100',1)), add(granted,row('105',0)), add(granted,row('220',0)),
    add(granted,'target guide_auto: slot 0x0 scene 0x10004f1 16x16: idle'),
    granted.replace('1088x480: idle','1088x480: parked (stock) parked behind stock')
]) {
    const s=begin();
    checked(s,text,true);
    checked(s,text,true);
    s.release();s.check(1,0,false);
}
for(const slot of ['103','105','111','321','322','371','372']) {
    for(const flag of [1,2,3]) {
        const occupied=row(slot,2,'abcdef',flag);
        let s=start();
        s.event('status',add(free,occupied)); s.check(0,1,false);
        s=begin(); checked(s,add(granted,occupied),false);
    }
    const s=begin();
    checked(s,add(granted,row(slot,2)),false);
}
for(const content of ['01000200','1000201','1000210','1000211','1000300','1000301','1000310',
    '1000311','1000312','1000313','1000314','1000360','1000251','1000351','1000600']){
    const s=begin();
    checked(s,add(granted,row('202',1,content,0)),true);
    checked(s,add(granted,row('202',2,content,1)),false);
}
for(const bad of [
    row('100',0), row('100',2), row('100',2,'1000300',3), row('100',2,'1000301',1),
    row('100',2,'10004f0',1), row('100',2,'1000300',1)+', 0x1000310 class 0 map 3',
    row('100',2,'1000300',1)+', 0x1000300 class 0 map 1',
    row('100',1,'1000300',1),row('100',3),'slot 0x100 not reported','slot 0x100 status 1: unknown',
    row('100',1)+'\n'+row('100',0)
]){
    const s=start();s.event('status',free.replace(baseMap,bad));s.check(0,1,false);
}
for (const slot of ['101','103','104','105','111','201','202','321','322','371','372','373']) {
    const s=begin(add(free,row(slot,0)));
    checked(s,add(granted,row(slot,1)),true);
    checked(s,add(granted,row(slot,0)),false);
}
for(const bad of [
    granted.replace(baseMap,''),granted.replace(baseHud,''),
    granted.replace(baseMap,row('100',0)),granted.replace(baseHud,row('323',0)),
    granted.replace('1088x480: idle','1088x480: unavailable'),
    granted.replace('1088x480: idle','1088x480: shown (us)'),
    granted.replace('800x480: shown (us); rendered','800x480: unavailable'),
    add(granted,'target guide_auto: slot 0x105 scene 0x10004f1 16x16: shown (us)'),
    add(granted,'target guide: slot 0x103 scene 0x10004f1 16x16: acquiring'),
    add(granted,'target foo: slot 0x101 scene 0x123 100x100: waiting a stock pop-up shows in its place')
]){
    const s=begin();checked(s,granted,true);checked(s,bad,false);
}
for(const event of [
    ['hud','waiting','stock','a stock pop-up shows in its place'],
    ['map','unavailable','none',''],['map','shown','us',''],
    ['hud','unavailable','none',''],['map','parked','foreign',''],
    ['hud','waiting','stock','Check Control'],['map','waiting','stock','seatbelt'],
    ['hud','waiting','stock','guidance'],['map','waiting','stock','Assisted driving'],
    ['guide_auto','shown','us',''],['guide','waiting','stock',''],['hud','unexpected','none','']
]){
    const s=begin();checked(s,granted,true);
    s.event.apply(null,['target'].concat(event));s.check(1,1,false);
}
{
    const s=start();
    s.event('target','hud','unavailable','none','');
    s.event('target','guide_auto','idle','none','');
    s.event('target','map','waiting','stock','parked behind stock');
    s.event('status',free);s.check(1,0,true);
    s.event('target','panel','shown','us','');
    checked(s,granted,true);
    assert.strictEqual(s.requests,2);
    s.release();s.check(1,0,false);
}
console.log(cases+' synthetic stationary panel preflight cases passed.');
