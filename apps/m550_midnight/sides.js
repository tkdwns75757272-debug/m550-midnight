'use strict';
// Two stationary, short-lived side layers. Never grant automatic/live capability
// from a side preview. Only the existing, independent map route can be enabled.
const ClusterRender=require('./cluster_render_client').ClusterRender;
const guard=require('./sideguard');
const geometry=require('./geometry');
const faces=require('./faces');
const patch=require('./display').patch;
const fs=[
    'precision mediump float;',
    'varying vec2 v_uv;',
    'uniform sampler2D u_frame;',
    'uniform float u_live;',
    'uniform float u_show;',
    'void main(){vec4 c=texture2D(u_frame,v_uv);',
    'gl_FragColor=vec4(c.rgb,c.a*u_live*u_show);}'
].join('\n');
module.exports=function create(env){
    const cr=new ClusterRender('m550_midnight');
    const layers=geometry.boxes.map(b=>({box:b,ref:0,asset:0,shown:false,prev:null,anim:0}));
    let done=false,connected=false,granted=false,release=null,verifyAt=null,draw=null;
    let last=env.now(),start=null,beat=-Infinity,sent=-Infinity,verified=-Infinity,blocked=null;
    const deadline=last+9000;
    function close(){
        if(done)return;
        done=true;
        if(release)release();
        for(const l of layers)if(l.ref)try{cr.uniform(l.ref,'u_show',[0]);}catch(_){}
        for(const l of layers){
            if(l.ref)try{cr.drop(l.ref);}catch(_){}
            if(l.asset)try{cr.drop(l.asset);}catch(_){}
            l.prev=null;
        }
        draw=null;
        try{cr.close();}catch(_){}
    }
    function end(reason){
        if(done)return;
        close();
        env.end(reason);
    }
    function safe(fn){
        if(done)return;
        try{fn();}catch(e){env.warn(e);end('Panel unavailable');}
    }
    function parked(){return !env.live && env.mode()==='park';}
    function pulse(t){
        if(done||t-beat<145)return;
        for(const l of layers){
            l.anim=cr.animate(l.ref,{anim:l.anim,property:'uniform',name:'u_live',
                keys:'0:1 1:1 510:1 540:0',loop:false,interp:'linear'});
            if(!l.anim)throw Error('No expiry');
        }
        beat=t;
    }
    function update(){
        if(!parked())return end('Preview ended');
        const frames=draw(env.data(),env.get('look'));
        for(let j=0;j<2&&!done;j++){
            const l=layers[j],b=frames[j];
            patch(l.prev,b,(rs,bytes)=>{
                if(!cr.pixels(l.asset,rs,bytes))throw Error('Panel texture rejected');
            },l.box.w,l.box.h);
            l.prev=b;
        }
        sent=env.now();
    }
    function both(){return granted && layers.every(l=>l.ref && l.shown);}
    function verify(){
        if(done||!release||verifyAt!==null||!both())return;
        verifyAt=env.now();
        release.verify(()=>safe(()=>{
            const now=env.now();
            if(!both()||!parked()||now-verifyAt>=450||now<verifyAt)return end('Panel check failed');
            verified=now;
            verifyAt=null;
            if(start!==null)return;
            if(now>=deadline)return end('Panel timeout');
            if(cr.blocked){verified=-Infinity;return;}
            update();
            const checked=env.now();
            if(done||!parked()||checked<now||checked>=deadline||checked-now>=300)return end('Preview ended');
            if(cr.blocked){verified=-Infinity;return;}
            pulse(checked);
            start=checked;
            for(const l of layers)cr.uniform(l.ref,'u_show',[1]);
            env.status('Side preview');
        }));
    }
    function begin(){
        if(!parked()||env.now()>=deadline)return end('Requires P at start');
        draw=faces.create();
        if(!parked())return end('Preview ended');
        for(const l of layers){
            const b=l.box;
            l.asset=cr.asset({target:'panel',format:'rgba8',w:b.w,h:b.h,sampling:'nearest'});
            if(!l.asset)throw Error('Panel texture unavailable');
            l.ref=cr.effect({target:'panel',klass:'ambient',z:-900,x:b.x,y:b.y,w:b.w,h:b.h,
                exclusive:false,contend:false,guide_hold:0,yield:1,fs:fs});
            if(!l.ref)throw Error('No panel effect');
            cr.bind(l.ref,'u_frame',l.asset);
            cr.uniform(l.ref,'u_live',[0]);
            cr.uniform(l.ref,'u_show',[0]);
        }
        update();
    }
    function tick(){
        const t=env.now();
        if(!parked()||t<last||t-last>470)return end('Preview ended');
        last=t;
        if(start===null && t>=deadline)return end('Panel timeout');
        if(start!==null && t-start>=15000)return end('Side complete');
        if(verifyAt!==null && t-verifyAt>=450)return end('Panel timeout');
        if(cr.blocked){
            if(blocked===null)blocked=t;
            if(t-blocked>(start===null?1200:300))return end('Panel slow');
            return;
        }
        blocked=null;
        if(!both())return;
        if(t-verified>=350)verify();
        if(done || start===null)return;
        if(t-sent>=90)update();
        if(done||!parked())return end('Preview ended');
        const after=env.now();
        if(after<t||after-t>=300||after-start>=15000)return end('Preview ended');
        if(!cr.blocked)pulse(after);
    }
    cr.on('ready',()=>safe(()=>{
        if(connected)return end('Panel reconnected');
        connected=true;
        release=guard(cr,()=>safe(begin),end);
        if(done)release();
    }));
    cr.on('target',(target,state,holder,reason,guideOff,disabled)=>safe(()=>{
        if(target!=='panel')return;
        if(reason||guideOff||disabled)return end('Cluster warning or lock');
        if(state==='shown' && holder==='us'){
            granted=true;
            if(start===null)verify();
        }else if(granted)end('Panel released');
    }));
    cr.on('layer',(id,state,reason)=>safe(()=>{
        const l=layers.find(v=>id && (id===v.ref || id===v.asset));
        if(!l)return;
        if(reason && /locked|warning|door|taken|parked|dropped/i.test(reason))return end('Cluster warning or lock');
        if(state==='shown'){
            if(id===l.ref)l.shown=true;
            if(start===null)verify();
        }else if(start!==null||l.shown||(state!=='waiting'&&state!=='stalled'))end('Panel layer released');
    }));
    for(const ev of ['refused','disconnected','error'])cr.on(ev,()=>end('Panel unavailable'));
    return {open:()=>safe(()=>{if(parked())cr.connect();else end('Preview ended');}),
        tick:()=>safe(tick),close:close,interrupt:()=>end('Preview ended')};
};
