'use strict';
// 'map' is below BMW instruments. This module never acquires 'panel' or 'hud'.
// Keep both the intro and all gauge pixels in the same small map rectangle.
const ClusterRender=require('./cluster_render_client').ClusterRender;
const preflight=require('./mapguard');
const art=require('./display');
const source=[
    'precision mediump float;',
    'varying vec2 v_uv;',
    'uniform sampler2D u_frame;',
    'uniform float u_live;',
    'uniform float u_show;',
    'void main(){vec4 c=texture2D(u_frame,v_uv);',
    'gl_FragColor=vec4(c.rgb,c.a*u_live*u_show);}'
].join('\n');
module.exports=function createMap(env){
    const cr=new ClusterRender('m550_midnight');
    let done=false,connected=false,release=null,ref=0,asset=0,anim=0;
    let granted=false,displayed=false,started=null,intro=env.intro,previewEnd=null;
    let prev=null,last=env.now(),deadline=last+9000,sent=-Infinity,beat=-Infinity;
    let budget=2800,paused=false,blocked=null,lastFrame=-1;
    const draw=art.create();
    function close(){
        if(done)return;
        done=true;
        if(release)release();
        if(ref)try{cr.uniform(ref,'u_show',[0]);}catch(_){}
        if(ref)try{cr.drop(ref);}catch(_){}
        if(asset)try{cr.drop(asset);}catch(_){}
        try{cr.close();}catch(_){}
        prev=null;
    }
    function cancel(reason){
        if(done)return;
        close();
        env.end(reason);
    }
    function safe(fn){
        if(done)return;
        try{fn();}catch(e){env.warn(e);cancel('Display unavailable');}
    }
    function pulse(t){
        if(done||!ref||paused||t-beat<145)return;
        // A stale frame self-extinguishes even when no new data arrives.
        anim=cr.animate(ref,{anim:anim,property:'uniform',name:'u_live',
            keys:'0:1 1:1 510:1 540:0',loop:false,interp:'linear'});
        if(!anim)throw Error('Expiry unavailable');
        beat=t;
    }
    function upload(b){
        if(done)return;
        const m=env.mode();
        if(m!=='park' && (intro || !env.live || m!=='live'))return cancel('Signal changed');
        art.patch(prev,b,(rects,bytes)=>{
            if(!cr.pixels(asset,rects,bytes))throw Error('Upload failed');
        });
        prev=b;sent=env.now();
    }
    function show(){
        if(done || !granted || !displayed || started!==null || !ref)return;
        if(env.mode()!=='park'||env.now()>=deadline)return cancel('Requires P at start');
        started=env.now();
        cr.uniform(ref,'u_show',[1]);
        env.presented();
        env.status(intro?'Midnight welcome':'Twin dials active');
    }
    function begin(){
        if(done || ref || env.mode()!=='park' || env.now()>=deadline)return cancel('Requires P at start');
        asset=cr.asset({target:'map',format:'rgba8',w:416,h:208,sampling:'nearest'});
        if(!asset)throw Error('No map texture');
        ref=cr.effect({target:'map',klass:'ambient',z:-900,x:336,y:120,w:416,h:208,
            exclusive:false,contend:false,guide_hold:0,yield:1,fs:source});
        if(!ref)throw Error('No map effect');
        cr.bind(ref,'u_frame',asset);
        cr.uniform(ref,'u_live',[0]);
        cr.uniform(ref,'u_show',[0]);
        pulse(env.now());
        if(intro){lastFrame=0;upload(art.frame(0));}
        else upload(draw(env.data(),env.get('look')));
    }
    function interrupt(hide){
        if(done)return;
        // Never carry a welcome frame out of P, even for a single shift.
        if(started===null || intro)return cancel('Requires P at start');
        if(hide&&!paused){
            paused=true;
            cr.uniform(ref,'u_show',[0]);
        }
    }
    function update(){
        const t=env.now(),mode=env.mode();
        if(t<last||t-last>470||mode==='off')return cancel('Stopped - timing or signal');
        last=t;
        if(mode!=='park' && (!env.live || intro || started===null))return cancel('Requires P at start');
        if(mode==='yield')return interrupt(true);
        if(started===null && t>=deadline)return cancel('Map timeout');
        if(!ref)return;
        if(cr.blocked){
            if(blocked===null)blocked=t;
            if(t-blocked>300)return cancel('Display link slow');
            return;
        }
        blocked=null;
        if(started===null){pulse(t);return;}
        if(intro && t-started>=art.length){
            intro=false;
            if(!env.live)previewEnd=t+15000;
            env.status(env.live?'Twin dials active':'Preview - 15 s in P');
            prev=null;sent=-Infinity;
        }
        if(previewEnd!==null && t>=previewEnd)return cancel('Preview complete');
        if(intro){
            const idx=Math.min(art.frames-1,Math.floor((t-started)*art.fps/1000));
            const gap=Math.max(0,Math.min(200,1000*145/(.75*budget))-12);
            if(idx>lastFrame && t-sent>=gap){
                upload(art.frame(idx));
                lastFrame=idx;
            }
        }else if(paused || t-sent>=(budget<900?100:budget<1800?75:50)-3){
            upload(draw(env.data(),env.get('look')));
            if(!done && paused){
                paused=false;beat=-Infinity;pulse(t);
                cr.uniform(ref,'u_show',[1]);
            }
        }
        pulse(t);
    }
    cr.on('ready',()=>safe(()=>{
        if(connected)return cancel('Map reconnected');
        connected=true;
        release=preflight(cr,()=>safe(begin),cancel);
        if(done)release();
    }));
    cr.on('layer',(id,state,reason)=>safe(()=>{
        if(!id||(id!==ref && id!==asset))return;
        if(/warning|locked|door[ _-]?open|taken|parked/i.test(reason||''))return cancel('Cluster warning or lock');
        if(state==='shown'){
            if(id===ref){displayed=true;show();}
        }else if(started!==null || (state!=='waiting' && state!=='stalled'))cancel('Map layer released');
    }));
    cr.on('target',(name,state,holder,reason,guideOff,disabled)=>safe(()=>{
        if(name!=='map')return;
        if(guideOff || disabled || reason || holder==='stock'||holder==='foreign')return cancel('Map busy');
        if(state==='shown' && holder==='us' && ref){granted=true;show();}
        else if(granted)cancel('Map released');
    }));
    cr.on('budget',cap=>{if(Number.isFinite(cap)&&cap>0)budget=cap;});
    cr.on('refused',()=>cancel('Renderer refused layer'));
    cr.on('disconnected',()=>cancel('Display disconnected'));
    cr.on('error',()=>cancel('Display unavailable'));
    return {open:()=>safe(()=>cr.connect()),tick:()=>safe(update),close:close,interrupt:interrupt};
};
