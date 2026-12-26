'use strict'
// Offline, deterministic exercise of the application driver, renderers,
// guards and telemetry. Replace only the transport and signal sources.
const assert = require('node:assert/strict')
const net = require('node:net'), EE = require('node:events')
const stage = '../apps/m550_midnight/'
net.createConnection = net.connect = net.Socket.prototype.connect = () => {
  throw new Error('Network / vehicle transport forbidden in this test')
}
// Resolve just the two imports normally copied beside driver.js at build time.
const Module = require('node:module')
const resolve = Module._resolveFilename
const binding = require('../shared/cluster_render_client')
Module._resolveFilename = function (id, parent) {
  if (id === './kit/car') return require.resolve('../kit/runtime/car')
  if (id === './cluster_render_client') return require.resolve('../shared/cluster_render_client')
  return resolve.apply(this, arguments)
}
const FREE = 'target panel: slot 0x203 scene 0x10004f8 1920x720: idle\n' +
  'slot 0x203 status 1: 0x0 class 0 map 0\n'
const OWN = 'target panel: slot 0x203 scene 0x10004f8 1920x720: shown (us); rendered\n' +
  'slot 0x203 status 2: 0x10004f8 class 0 map 1\n'
const WELCOME='Midnight welcome', ACTIVE='Integrated active'
let state, sessions=0, verified=0, uploads=0

class Renderer extends EE {
  constructor(id) {
    super()
    assert.equal(id,'m550_midnight')
    this.s=state
    this.backend='id7'
    this.targets='map:1088x480,panel:1920x720,hud:800x480'
    this.refs=new Map()
    this.effects=[]
    this.assets=[]
    this.introFrames=0
    this.textures=new Set()
    this.shown=new Set()
    this.uniforms=new Map()
    this.lastPulse=new Map()
    this.idx=this.frames=this.reports=0
    this.s.cr=this
    this.s.clients.push(this)
    sessions++
  }
  // A renderer reply can never be synchronous with a request. Otherwise
  // registration order, half-acquired layers and expiry races go untested.
  later(fn) {
    this.s.queue.push(()=>{ if (!this.closed) fn() })
  }
  connect() { if(this.s.noRenderer)return;this.later(()=>{ this.emit('budget',7000); this.emit('ready') }) }
  status() {
    const installed=this.shown.size===2
    const reply=()=>{
      if (this.closed) return
      this.reports++
      if (installed) verified++
      let status=this.s.idle
      if (installed) {
        status=this.s.active
        for (const id of this.assets) {
          const a=this.refs.get(id)
          if (a) status+='asset '+id+' rgba8 '+a.w+'x'+a.h+' of m550_midnight on panel: ready\n'
        }
        for (const id of this.effects) {
          const r=this.refs.get(id)
          if (r) status+='layer '+id+' effect of m550_midnight on panel, '+r.klass+' z '+r.z+', guide_hold 0: shown\n'
        }
      }
      this.emit('status',status)
    }
    if (installed && this.s.hold) this.s.release=reply
    else if (!this.s.silent) this.later(reply)
  }
  asset(o) {
    const id=++this.idx
    assert(this.assets.length<3)
    assert.deepEqual([o.target,o.format],['panel',o.w===896?'r8':'rgba8'])
    assert((o.w===960 && o.h===720)||(o.w===896 && o.h===504))
    this.assets.push(id)
    this.refs.set(id,o)
    return id
  }
  effect(o) {
    const id=++this.idx
    assert(this.effects.length<2)
    assert.equal(o.target,'panel')
    assert(!o.exclusive && !o.contend && !o.guide_hold && o.yield===1)
    assert.deepEqual([o.x,o.y,o.w,o.h],[this.effects.length*960,0,960,720])
    this.effects.push(id)
    this.refs.set(id,o)
    return id
  }
  bind(ref,name,asset) { assert(this.effects.includes(ref) && this.assets.includes(asset)) }
  uniform(id,key,v) {
    assert(this.refs.has(id))
    if (key==='u_show') {
      if (v[0]===1) {
        assert.equal(this.shown.size,2,'Both effects must be shown before reveal')
        assert(this.reports>=2,'Must verify ownership before reveal')
      }
      this.uniforms.set(id,v[0])
    }
  }
  animate(ref,o) {
    assert(this.refs.has(ref))
    assert.equal(o.name,'u_live')
    assert(!o.loop && o.keys.endsWith('540:0'))
    this.lastPulse.set(ref,this.s.t)
    return ref+100
  }
  pixels(id,rects,b) {
    assert(!this.closed && this.refs.has(id) && this.assets.includes(id))
    const a=this.refs.get(id)
    if (a.w===896) this.introFrames++
    let n=a.w*a.h
    if (rects) {
      assert(this.textures.has(id))
      assert(rects.length>0 && rects.length<=16)
      n=0
      for (const r of rects) {
        assert(r.x>=0 && r.y>=0 && r.w>0 && r.h>0 && r.x+r.w<=a.w && r.y+r.h<=a.h)
        n+=r.w*r.h
      }
    }
    assert.equal(b.length,n*(a.format==='r8'?1:4))
    this.frames++
    uploads++
    const panelIds=this.assets.filter(k=>this.refs.has(k) && this.refs.get(k).w===960)
    this.textures.add(id)
    if(!this.asked && panelIds.length===2 && panelIds.every(k=>this.textures.has(k))) {
      this.asked=true
      this.later(()=>{
        assert.equal(this.effects.length,2)
        const [first,second]=this.effects
        this.emit('target','panel','acquiring','none','')
        this.shown.add(first); this.emit('layer',first,'shown')
        this.emit('target','panel','shown','us','')
        this.s.other=()=>{
          if (this.closed || this.shown.has(second)) return
          this.shown.add(second); this.emit('layer',second,'shown')
        }
        if (!this.s.half) this.s.other()
      })
    }
    return true
  }
  visible() {
    return !this.closed && this.effects.length===2 && this.effects.every(id=>this.uniforms.get(id)===1 &&
      this.s.t-this.lastPulse.get(id)<540)
  }
  drop(id) { assert(this.refs.delete(id)) }
  close() { this.closed=true }
}
binding.ClusterRender=Renderer
const driver=require(stage+'driver')
require(stage+'sides')
Module._resolveFilename=resolve
async function init(opts={}) {
  const s=state={t:0,handlers:{},subs:{},events:[],errors:[],changes:[],queue:[],clients:[],
    settings:{look:'auto',twinV2:true,mapConfirmed21:true,mapConfirmed22:true,mapConfirmed23:false,
      twin24:!!opts.auto},idle:FREE,active:OWN,...opts}
  const ctx={
    settings:{get:k=>s.settings[k],set:(k,v)=>{
      s.changes.push([s.t,k,v])
      if(k==='twin24' && v===true) {
        if (!s.cr || s.cr.shown.size!==2 || s.cr.reports<2) s.errors.push('Early opt-in')
      }
      s.settings[k]=v
    },onChange(){}},
    signals:{watch:(iface,id,map)=>{
      const link={available:true}
      for (const k in map) { s.handlers[k]=map[k];s.subs[k]=link }
      return Promise.resolve(link)
    }},
    log:{warn:m=>s.errors.push(String(m))}
  }
  s.d=driver(ctx,{manualClock:true,now:()=>s.t})
  s.d.observe(msg=>s.events.push([s.t,msg]))
  await Promise.resolve()
  s.box=(gear,n=1)=>s.handlers.statusGearboxDrive({statusActualStageDrive:gear,
    statusActualGearDrive:gear==='R'?'R':gear==='D'?'G'+n:'N_OR_P'})
  s.train=(gear,n=1)=>s.handlers.DataPowerTrain2({statusGearSelectionDrive:gear==='D'?'_'+n:gear})
  s.gear=(g,n=1)=>{s.box(g,n);s.train(g,n)}
  s.speed=v=>s.handlers.statusCarSpeed2({speedVehicleCentreOfGravity:Math.round(v*64)})
  s.power=v=>s.handlers[opts.alternate?'vehicleConditionNoCrc':'VehicleCondition']({statusConditionVehicle:v})
  s.clearWarnings=()=>{
    if (s.subs.basicList && s.subs.basicList.available && !s.noCC)
      s.handlers.basicList([])
    if (s.menu && s.subs.statusMenuCCMessage && s.subs.statusMenuCCMessage.available)
      s.handlers.statusMenuCCMessage({numberCheckControlMessage1:0,numberCheckControlMessage2:0,numberCheckControlMessage3:0})
  }
  s.warn=()=>s.handlers.basicList({list:[{ccmId:42,activeState:'AKTIV'}]})
  s.boot=()=>{s.power(5);s.gear('P');s.speed(0);s.clearWarnings();s.power(8);s.power(10);s.clearWarnings()}
  s.visible=()=>!!(s.cr && s.cr.visible())
  s.count=msg=>s.events.filter(x=>x[1]===msg).length
  s.run=async (ms,kmh=0)=>{
    for (let n=0;n<ms;n+=25) {
      s.t+=25
      if(s.t%400===0) s.clearWarnings()
      if(kmh!==null) s.speed(kmh)
      if (s.handlers.statusEngineSpeed2)
        s.handlers.statusEngineSpeed2({actualValueRPMEngineCrankshaft:(kmh?1650:765)*4})
      s.d.tick()
      const q=s.queue.splice(0)
      for (const cb of q) cb()
      await Promise.resolve()
      assert.deepEqual(s.errors,[])
    }
  }
  s.end=()=>{
    s.d.shutdown()
    for (const cr of s.clients) assert(cr.closed && !cr.refs.size,'Renderer refs leaked')
    assert.deepEqual(s.errors,[])
  }
  if(opts.noPower) return s
  if(opts.late){s.gear('P');s.speed(0);s.clearWarnings();s.power(10)}else s.boot()
  return s
}
async function started() {
  const s=await init()
  await s.run(550)
  assert.equal(s.clients.length,0,'Previous releases do not grant integrated access')
  s.d.enableIntegrated();await s.run(900)
  assert.equal(s.count(WELCOME),1)
  assert.equal(s.cr.effects.length,2)
  assert.equal(s.cr.assets.length,3)
  assert(s.cr.introFrames>0,'Welcome never uploaded')
  assert(s.visible() && s.settings.twin24)
  return s
}
async function moving() {
  const s=await started()
  await s.run(4750)
  assert(s.visible() && s.count(ACTIVE)>=1,'Welcome must finish normally')
  s.gear('D',2);await s.run(350,30)
  assert(s.visible())
  return s
}
async function test() {
  let s=await init({noPower:true})
  s.d.enableIntegrated()
  assert.equal(s.events.at(-1)[1],'No readiness signal')
  s.power(10);s.d.enableIntegrated()
  assert.equal(s.events.at(-1)[1],'No selector signal')
  s.gear('P');s.clearWarnings();s.d.enableIntegrated();await s.run(21000,null)
  assert.equal(s.events.at(-1)[1],'No current speed')
  assert.equal(s.clients.length,0);s.end()
  s=await init({alternate:true})
  s.handlers.VehicleCondition({statusConditionVehicle:15})
  s.d.enableIntegrated();await s.run(1050)
  assert(s.visible() && s.settings.twin24,'Secondary READY, primary never sent a valid sample')
  const n=s.events.length, player=s.cr
  s.d.enableIntegrated()
  assert(s.events.length>n && player===s.cr && s.clients.length===1,'Re-tap reports phase, no second session')
  s.handlers.VehicleCondition({statusConditionVehicle:7})
  assert(!s.visible(),'A conflicting primary power report immediately hides both layers')
  s.end()
  s=await init({auto:true,alternate:true})
  await s.run(1000);assert(s.visible() && s.count(WELCOME)===1)
  s.power(15);assert(!s.visible(),'Loss of the active secondary prevents display');s.end()
  s=await init({noRenderer:true});s.d.enableIntegrated();await s.run(10500)
  assert.equal(s.events.at(-1)[1],'Renderer not responding')
  assert(!s.visible() && !s.settings.twin24);s.end()
  s=await init({late:true,auto:true})
  await s.run(1200)
  assert(s.visible() && s.count(WELCOME)===0 && s.count(ACTIVE)===1)
  s.gear('D',1);await s.run(350,5);assert(s.visible())
  s.end()
  s=await init({half:true,hold:true})
  s.d.enableIntegrated();await s.run(800)
  assert(!s.visible() && !s.settings.twin24,'Layer two missing')
  s.other();await s.run(100)
  assert(!s.visible() && !s.settings.twin24,'Ownership pending')
  s.release();await s.run(125)
  assert(s.visible() && s.settings.twin24,'Commit only on successful reveal')
  s.end()
  for (const flag of [{idle:'busy'},{active:OWN.replace('shown (us)','shown (foreign)')},{silent:true},{half:true},{hold:true}]) {
    s=await init(flag);s.d.enableIntegrated();await s.run(10500)
    assert(s.cr && s.cr.closed && !s.visible() && !s.settings.twin24,'Failed startup persisted')
    s.end()
  }
  s=await init();s.gear('D',2);s.speed(35);s.d.enableIntegrated();await s.run(500,35)
  assert(!s.clients.length && !s.settings.twin24,'Cannot arm in motion');s.end()
  s=await init({noCC:true});s.d.enableIntegrated();await s.run(21000)
  assert.equal(s.events.at(-1)[1],'Check Control unavailable')
  assert(!s.visible() && !s.settings.twin24 && !s.clients.some(c=>c.frames),'Missing Check Control must not arm the display');s.end()
  s=await init({noCC:true});s.warn();s.d.enableIntegrated();await s.run(850)
  assert.equal(s.events.at(-1)[1],'Cluster warning or lock')
  assert(!s.visible() && !s.settings.twin24 && !s.clients.some(c=>c.frames),'Existing active warning must block acquisition');s.end()
  s=await started();s.warn()
  assert(!s.visible() && s.cr.closed,'Check Control must stop the welcome immediately');s.end()
  for (const noCC of [true,false]) {
    s=await init({noCC,menu:true});s.d.enableIntegrated();await s.run(900)
    assert(s.visible(),'KombiIF-only or dual clear reports should allow activation')
    s.handlers.statusMenuCCMessage({numberCheckControlMessage1:0,numberCheckControlMessage2:42,numberCheckControlMessage3:0})
    assert(!s.visible() && s.cr.closed,'KombiIF must interrupt even with a clear master');s.end()
  }
  s=await moving()
  const first=s.cr
  s.d.setDetail(true)
  for (const [program,n] of [['D',3],['S',4],['M',3],['M',2]]) {
    s.box('D',n);await s.run(50,30)
    s.train('D',n);s.handlers.dataDisplayGearbox({displayProgramGearbox:program});await s.run(150,30)
    assert.equal(s.d.readDetail().gearLabel,program+n)
    assert(s.visible() && s.cr===first)
  }
  s.d.setDetail(false)
  const before=s.cr.frames
  for(let j=0;j<80;j++) {
    await s.run(250,j%4===0?0:32)
    assert(s.visible() && s.cr===first,'Long run lost display')
  }
  assert(first.frames>before && first.reports>25,'No live refresh past preview timeout')
  await s.run(500,0);s.gear('P');await s.run(1000)
  assert(s.visible() && s.count(WELCOME)===1 && s.clients.length===1,'No auto replay at zero or P')
  s.power(12);assert(!s.visible() && first.closed && s.settings.twin24)
  s.boot();await s.run(950)
  assert(s.visible() && s.count(WELCOME)===2 && s.clients.length===2,'Next READY starts one welcome')
  await s.run(4450);s.gear('D',1);await s.run(200,14)
  assert(s.visible());s.d.stop()
  assert(s.cr.closed && !s.visible() && !s.settings.twin24,'Stop in D must disable auto')
  s.power(12);s.boot();await s.run(1700)
  assert(!s.visible() && s.clients.length===2,'Stopped must remain stopped')
  s.end()
  s=await started()
  const at=s.t
  s.box('D',1)
  assert(!s.visible() || s.count(ACTIVE)>0,'First non-P signal must hide welcome')
  await s.run(50,0)
  s.train('D',1);await s.run(325,5)
  assert(s.visible() && s.count(ACTIVE)>=1 && s.t-at<4400,'Skip welcome immediately after gear changes')
  await s.run(1000,0);assert.equal(s.count(WELCOME),1);s.end()
  const interruptions={
    'stale speed':async s=>s.run(550,null),
    'warning':async s=>s.cr.emit('target','panel','shown','us','warning'),
    'active Check Control':async s=>s.warn(),
    'unrecognized Check Control':async s=>s.handlers.basicList({list:[{ccmId:13,activeState:'UNKNOWN'}]}),
    'expired Check Control':async s=>{s.noCC=true; await s.run(1375,30)},
    'lost Check Control source':async s=>{s.subs.basicList.available=false;s.d.tick()},
    'door open':async s=>s.cr.emit('layer',s.cr.effects[1],'shown','door open'),
    'reverse':async s=>{s.gear('R');await s.run(100,0)},
    'signal loss':async s=>{s.subs.VehicleCondition.available=false;s.d.tick()},
    'guidance':async s=>{s.active=OWN+'slot 0x103 status 2: 0x1000210 class 0 map 1\n';await s.run(550,22)},
    'disconnect':async s=>s.cr.emit('disconnected')
  }
  for (const [label,interrupt] of Object.entries(interruptions)) {
    s=await moving()
    await interrupt(s)
    assert(s.cr.closed && !s.visible(),label+' must release both layers')
    s.speed(0);s.gear('P');await s.run(1050)
    assert(!s.visible() && s.clients.length===1,label+' reappeared without a fresh READY')
    s.end()
  }
  console.log('PASS integrated opt-in, both grants, invalid startup, 20s drive, D/S/M transitions, no stoplight replay, READY re-arm, Stop in D, instant welcome skip, '+Object.keys(interruptions).length+' interruptions.',{sessions,verified,uploads})
}
test().catch(e=>{ console.error(e,state&&state.events,state&&state.errors);process.exitCode=1 })
