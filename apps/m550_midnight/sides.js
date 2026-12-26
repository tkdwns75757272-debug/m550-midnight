'use strict';
// A single live session owns two non-exclusive halves. The movie only
// supplies RGB. The calibrated cutouts always come from the dial alpha.
const ClusterRender=require('./cluster_render_client').ClusterRender;
const guard=require('./sideguard');
const geometry=require('./geometry');
const faces=require('./faces');
const art=require('./display');
const patch=art.patch;
const wide=require('./wide');
const fs=[
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'varying vec2 v_uv;',
    'uniform sampler2D u_frame;',
    'uniform sampler2D u_movie;',
    'uniform float u_mix;',
    'uniform float u_half;',
    'uniform float u_live;',
    'uniform float u_show;',
    'void main(){vec4 c=texture2D(u_frame,v_uv);',
    'vec3 rgb=c.rgb;',
    'if(u_mix>0.0){',
    'vec2 p=vec2((v_uv.x+u_half)*960.0,v_uv.y*720.0);',
    'vec2 px=p-vec2(512.0,182.0);',
    'vec3 ink=vec3(0.0);',
    'if(px.x>=0.0&&px.x<896.0&&px.y>=0.0&&px.y<336.0){',
    'vec2 dim=vec2(896.0,504.0);',
    'vec2 uv=clamp(px*0.5,vec2(0.5),vec2(447.5,167.5));',
    'float y=texture2D(u_movie,px/dim).r;',
    'float u=texture2D(u_movie,(uv+vec2(0.0,336.0))/dim).r-128.0/255.0;',
    'float v=texture2D(u_movie,(uv+vec2(448.0,336.0))/dim).r-128.0/255.0;',
    'ink=clamp(vec3(y+1.5748*v,y-0.187324*u-0.468124*v,y+1.8556*u),0.0,1.0);}',
    'rgb=mix(rgb,ink,u_mix);}',
    'gl_FragColor=vec4(rgb,c.a*u_live*u_show);}'
].join('\n');
module.exports=function create(env){
    const cr=new ClusterRender('m550_midnight');
    const layers=geometry.boxes.map(b=>({box:b,ref:0,asset:0,shown:false,prev:null,anim:0}));
    let done=false,connected=false,granted=false,release=null,verifyAt=null,draw=null;
    let last=env.now(),start=null,beat=-Infinity,sent=-Infinity,verified=-Infinity,blocked=null;
    let movie=0,intro=!!env.intro,paused=false,lastFrame=-1,budget=2800,fade=-1;
    let moviePrev=null,nextMovie=-Infinity,refreshed=false;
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
        if(movie)try{cr.drop(movie);}catch(_){}
        draw=moviePrev=null;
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
    function parked(){return env.live && env.mode()==='park';}
    function pair(name,value){for(const l of layers)cr.uniform(l.ref,name,[value]);}
    function blend(value){
        if(value===fade)return;
        pair('u_mix',value);
        fade=value;
    }
    function interrupt(hide){
        if(done)return;
        if(start===null)return end('Requires P at start');
        if(!intro&&!hide)return;
        if(!paused)pair('u_show',0);
        paused=true;
        intro=false;
        moviePrev=null;
        blend(0);
        beat=sent=-Infinity;
    }
    function cinema(ms,t){
        const index=Math.min(wide.frames-1,Math.floor(ms*wide.fps/1000));
        if(index!==lastFrame && (lastFrame<0 || t>=nextMovie)){
            const frame=wide.frame(index);
            // Skip frames under load. Never replay late video on top of a drive.
            wide.changes(moviePrev,frame,(rs,bytes)=>{
                if(!cr.pixels(movie,rs,bytes))throw Error('Welcome texture rejected');
                const cost=1000*bytes.length/(1024*.8*budget);
                nextMovie=Math.max(t-15,nextMovie)+cost;
            });
            lastFrame=index;
            moviePrev=frame;
        }
        blend(Math.max(0,Math.min(1,(art.length-ms)/350)));
    }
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
        const m=env.mode();
        if(m!=='park'&&m!=='live')return end('Panel signal lost');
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
            if(!both()||env.mode()==='off'||(start===null&&!parked())||now-verifyAt>=450||now<verifyAt)return end('Panel check failed');
            verified=now;
            verifyAt=null;
            if(start!==null)return;
            if(now>=deadline)return end('Panel timeout');
            if(cr.blocked){verified=-Infinity;return;}
            if(!intro&&now-sent>=90)update();
            const checked=env.now();
            if(done||!parked()||checked<now||checked>=deadline||checked-now>=300)return end('Panel signal lost');
            if(cr.blocked){verified=-Infinity;return;}
            pulse(checked);
            start=checked;
            pair('u_show',1);
            env.presented();
            env.status(intro?'Midnight welcome':'Integrated active');
        }));
    }
    function begin(){
        if(!parked()||env.now()>=deadline)return end('Requires P at start');
        draw=faces.create();
        if(!parked())return end('Panel signal lost');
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
        if(intro){
            movie=cr.asset({target:'panel',format:'r8',w:wide.w,h:wide.rows,sampling:'bilinear'});
            if(!movie)throw Error('Welcome unavailable');
        }
        for(let j=0;j<layers.length;j++){
            const l=layers[j];
            cr.bind(l.ref,'u_movie',movie||l.asset);
            cr.uniform(l.ref,'u_half',[j]);
        }
        update();
        if(intro)cinema(0,env.now());
        else blend(0);
    }
    function tick(){
        const t=env.now(),mode=env.mode();
        if(mode==='off'||t<last||t-last>470)return end('Panel signal lost');
        last=t;
        if(start===null && (mode!=='park'||t>=deadline))return end(connected?'Panel timeout':'Renderer not responding');
        if(verifyAt!==null && t-verifyAt>=450)return end('Panel timeout');
        if(mode!=='park')interrupt(mode==='yield');
        if(done)return;
        if(cr.blocked){
            if(blocked===null)blocked=t;
            if(t-blocked>(start===null?1200:300))return end('Panel slow');
            return;
        }
        blocked=null;
        if(!both())return;
        if(t-verified>=350)verify();
        if(done||start===null||mode==='yield')return;
        if(!paused)pulse(t);
        const elapsed=t-start;
        // Refresh hidden instruments immediately before the crossfade.
        // Never expose the stock scales between the welcome and the dials.
        if(intro&&!refreshed&&elapsed>=art.length-400){
            update();
            if(done)return;
            refreshed=true;
        }
        if(intro&&elapsed>=art.length){
            intro=false;
            moviePrev=null;
            blend(0);
            env.status('Integrated active');
        }
        if(intro)cinema(elapsed,t);
        if((!intro||refreshed)&&t-sent>=90)update();
        if(done)return;
        const after=env.now(),actual=env.mode();
        if(after<t||after-t>=300||actual==='off')return end('Panel signal lost');
        if(actual==='yield')return interrupt(true);
        if(cr.blocked)return;
        pulse(after);
        if(paused){
            pair('u_show',1);
            paused=false;
            env.status('Integrated active');
        }
    }
    cr.on('budget',cap=>{if(Number.isFinite(cap)&&cap>0)budget=cap;});
    cr.on('ready',()=>safe(()=>{
        if(connected)return end('Panel reconnected');
        connected=true;
        env.status('Checking panel');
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
    cr.on('refused',()=>end('Renderer refused layer'));
    cr.on('disconnected',()=>end('Display disconnected'));
    cr.on('error',()=>end('Panel unavailable'));
    return {open:()=>safe(()=>{if(parked())cr.connect();else end('Panel signal lost');}),
        tick:()=>safe(tick),close:close,interrupt:hide=>safe(()=>interrupt(hide))};
};
