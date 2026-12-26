'use strict';
// Renderer-independent instrument surface. No vehicle I/O or wall-clock animation.
// The numeric value, pointer, illuminated ticks and filled track use one sample.
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');
const tables=Object.create(null);
function factory(S,idx,pack) {
    const W=416*S, H=208*S, N=W*H*4, length=1.53*Math.PI, start=.735*Math.PI;
    const base = zlib.inflateSync(fs.readFileSync(path.join(__dirname,pack)));
    if (base.length<N || base.length>2*N) throw Error('Bad dial artwork');
    const white=[247,251,255], blue=[67,211,255], copper=[255,173,62], red=[255,78,47], zone=[255,47,37];
    const clamp=x=>x<0?0:x>1?1:x;
    const valid=(v,a,b)=>Number.isFinite(v) && v>=a && v<=b;
    const centres=[108,308];
    const rings=[];
    function prepare() {
        if (rings.length) return;
        for (let j=0;j<2;j++) {
            // Fixed storage for the annulus sector avoids reallocations on the head unit.
            const capacity=16384*S*S;
            const offsets=new Uint32Array(capacity), angles=new Float32Array(capacity);
            const radii=new Float32Array(capacity),lit=new Float32Array(capacity),ticks=new Float32Array(capacity);
            let n=0;
            const divisions=j?35:33;
            for (let y=-96*S;y<96*S;y++) for (let x=-96*S;x<96*S;x++) {
                const xx=(x+.5)/S, yy=(y+.5)/S, r=Math.sqrt(xx*xx+yy*yy);
                if (r<54 || r>95) continue;
                let angle=Math.atan2(yy,xx);
                if (angle<start-.04) angle+=Math.PI*2;
                const u=(angle-start)/length;
                if (u<-.008 || u>1.008) continue;
                const slot=Math.round(u*divisions);
                const major=slot%(j?5:3)===0;
                const t=Math.abs(u-slot/divisions)*length*r;
                if(n>=capacity)throw Error('Scale geometry overflow');
                offsets[n]=((104*S+y)*W+centres[j]*S+x)*4;
                angles[n]=u;radii[n]=r;
                // Bevel, luminous track and reflected glow inside the scale.
                const band=Math.abs(r-85);
                lit[n]=band<5.3? .7+.3*clamp(1-Math.abs(r-87)/4)
                    :band<10? .34*clamp((10-band)/5) : .17*clamp((r-55)/20);
                ticks[n]=r>= (major?64:69)&&r<=76 ? clamp((major?1.55:1.12)-t):0;
                n++;
            }
            rings.push({i:offsets.subarray(0,n),u:angles,r:radii,lit:lit,tick:ticks});
        }
    }
    function sweep(buf,j,f,shade) {
        const ring=rings[j], a=ring.i;
        for (let n=0;n<a.length;n++) {
            const u=ring.u[n],r=ring.r[n],d=(f-u)*length*r;
            if (d < -5 || (u<0 && d>6)) continue;
            const c=j && u>=6/7 ? zone : shade;
            const tail=clamp(1-Math.abs(d)/48);
            const fill=clamp(d+.5)*clamp(u*390+.5);
            const bloom=tail*tail;
            const power=(.46+.45*u+.32*bloom)*fill;
            const light=Math.max(ring.lit[n]*power,ring.tick[n]*fill);
            const width=.8+(r-54)*.052;
            const edge=clamp(1.6-Math.abs(d)/width)*clamp((r-54)*.6);
            const core=clamp(width*.78+.4-Math.abs(d))*clamp((r-54)*.5);
            const gleam=core+.15*bloom*fill*ring.lit[n];
            const tint=Math.max(light,edge);
            if (tint<=0 && gleam<=0) continue;
            let i=a[n];
            for (let k=0;k<3;k++,i++) {
                const v=buf[i]+(c[k]-buf[i])*clamp(tint);
                buf[i]=Math.min(255,v+(255-v)*clamp(gleam)+.5);
            }
        }
    }
    function label(buf,val,sz,x,y,colour,maxWidth) {
        x*=S;y*=S;maxWidth*=S;
        const glyphs=val.split('').map(s=>idx[sz+s]);
        let width=0;
        for (const g of glyphs) width+=g[3];
        const scale=Math.min(1,maxWidth/width);
        let l=x-(width/2+3*S)*scale;
        for (const g of glyphs) {
            const w=g[1],h=g[2],left=Math.round(l),top=Math.round(y-h/2);
            for (let v=0;v<h;v++) {
                let i=((top+v)*W+left)*4;
                for (let u=0;u<w*scale;u++,i+=4) {
                    const a=base[g[0]+v*w+Math.floor(u/scale)];
                    if(!a)continue;
                    for(let k=0;k<3;k++)buf[i+k]=(buf[i+k]*(255-a)+colour[k]*a+127)/255;
                    buf[i+3]=Math.max(buf[i+3],a);
                }
            }
            l+=g[3]*scale;
        }
    }
    function create() {
        prepare();
        let last='',cache=null;
        return function draw(d,look) {
            d=d||{};
            const active=look==='backdrop'||(look!=='night'&&look!=='comfort'&&(d.mode==='sport'||d.mode==='sportplus'));
            const ice=look==='night'?copper:blue, hot=look==='night'?copper:active?red:[111,226,253];
            const speed=valid(d.speed,0,330)?d.speed:null, rpm=valid(d.rpm,0,9500)?d.rpm:null;
            const gear=typeof d.gearLabel==='string' && /^(?:P|N|R|[DSM][1-8]?)$/.test(d.gearLabel)?d.gearLabel:'-';
            const oil=valid(d.oil,-48,206)?Math.round(d.oil)+'°C':'-';
            const sig=[look,active,speed,rpm,gear,oil].join('/');
            if (sig===last && cache) return cache;
            const b=Buffer.from(base.slice(0,N));
            if (speed!==null) sweep(b,0,speed/330,ice);
            if (rpm!==null) sweep(b,1,Math.min(1,rpm/7000),hot);
            label(b,speed===null?'-':String(Math.round(speed)),65,108,3+104,white,107);
            label(b,rpm===null?'-':String(Math.round(rpm)),49,308,3+104,white,103);
            label(b,gear,29,108,165,active?hot:ice,56);
            label(b,oil,22,308,176,hot,69);
            cache=b;last=sig;
            return b;
        };
    }
    return create;
}
module.exports.create=function create(scale){
    const S=scale===2 ? 2 : 1;
    if(!tables[S])tables[S]=S===1?factory(1,require('./dial-index'),'dial.pack')
        :factory(2,require('./dial-index2'),'dial2.pack');
    return tables[S]();
};
