'use strict';
// Both the stationary preview and the desktop simulation render this same buffer.
// All pointer paint modifies RGB only. Alpha is fixed by the calibrated atlas.
const fs=require('fs'),path=require('path'),zlib=require('zlib');
const geom=require('./geometry'),index=require('./side-index');
const SCALE=1;
const W=geom.boxes[0].w*SCALE,H=geom.boxes[0].h*SCALE,N=W*H*4;
const clamp=x=>Math.max(0,Math.min(1,x));
const valid=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b;
const white=[247,251,255],blue=[68,219,255],red=[255,79,44],gold=[255,173,67];
// Draw in global coordinates, clipping to each half at the centre seam.
// Text and sweeps only change RGB; no dynamic field can close an aperture.
function digits(px,base,j,text,sz,cx,cy,color){
    const glyphs=sz===0?[index[text]]:text.split('').map(c=>index[sz+c]);
    let total=0;
    for(const g of glyphs)total+=g[3];
    let x=Math.round(cx*SCALE-total/2)-4*SCALE-j*W;
    if(x>=W||x+total+8*SCALE<0)return;
    for(const g of glyphs){
        const w=g[1],h=g[2],top=Math.round(cy*SCALE-h/2);
        const left=Math.max(0,-x),right=Math.min(w,W-x);
        if(top<0||top+h>H)throw Error('Label exceeds height');
        for(let v=0;v<h;v++){
            let o=((top+v)*W+x+left)*4;
            for(let u=left;u<right;u++,o+=4){
                const alpha=base[g[0]+v*w+u]/255;
                if(!alpha||!px[o+3])continue;
                for(let k=0;k<3;k++)px[o+k]+=(color[k]-px[o+k])*alpha;
            }
        }
        x+=g[3];
    }
}
function prepare(j){
    const b=geom.boxes[j],g=geom.geometry(j);
    const radius=169;
    const offsets=new Uint32Array(85000*SCALE*SCALE),us=new Float32Array(85000*SCALE*SCALE);
    const strength=new Float32Array(85000*SCALE*SCALE),width=new Float32Array(85000*SCALE*SCALE),dist=new Float32Array(85000*SCALE*SCALE);
    let size=0;
    for(let y=-224*SCALE;y<224*SCALE;y++)for(let x=-224*SCALE;x<224*SCALE;x++){
        const r=Math.sqrt((x+.5)*(x+.5)+(y+.5)*(y+.5))/SCALE;
        if(r<radius||r>223)continue;
        let a=(Math.atan2(y+.5,x+.5)-g.start);
        if(a<-.065)a+=Math.PI*2;
        const u=a/Math.abs(g.span);
        if(u<-.016 || u>1.016)continue;
        if(size>=offsets.length)throw Error('Invalid ring');
        const off=((y+(g.cy-b.y)*SCALE)*W+(x+(g.cx-b.x)*SCALE))*4;
        const slot=Math.round(u*g.steps),t=Math.abs(u-slot/g.steps)*r*Math.abs(g.span);
        const large=slot%g.major===0;
        const tick=r>=(large?171:184)&&r<194?clamp((large?2.6:1.6)-t):0;
        const d=Math.abs(r-207);
        const strip=clamp(10.1-d)*(.6+.4*clamp(1-Math.abs(r-212)/9))*(.5+.5*clamp(t-.15));
        offsets[size]=off;us[size]=u;dist[size]=r*Math.abs(g.span);
        strength[size]=Math.max(tick,strip,.21*clamp(1-d/30));
        width[size]=1.1+3.8*(r-radius)/(223-radius);
        size++;
    }
    return function sweep(px,f,c){
        for(let n=0;n<size;n++){
            const u=us[n],d=(f-u)*dist[n];
            if(d< -7 || (u<0&&d>6))continue;
            const glow=clamp(1-Math.abs(d)/84);
            const light=strength[n]*clamp(d+.5)*clamp(u*500+.5)*(.52+.42*u+.4*glow);
            const beam=clamp(width[n]+.6-Math.abs(d));
            const core=clamp(width[n]*.59+.4-Math.abs(d));
            const tint=clamp(Math.max(light,beam)+glow*glow*.09);
            if(!tint)continue;
            const color=j&&u>=6/7?red:c;
            let i=offsets[n];
            if(!px[i+3])continue;
            for(let k=0;k<3;k++,i++){
                const h=px[i]+tint*(color[k]-px[i]);
                px[i]=Math.min(255,h+(255-h)*core+.5);
            }
        }
    };
}
function fixed(v,lo,hi,n,unit){
    return valid(v,lo,hi)?v.toFixed(n)+(unit||''):'-';
}
function create(){
    const base=zlib.inflateSync(fs.readFileSync(path.join(__dirname,'side.pack')));
    if(base.length<2*N || base.length>3*N)throw Error('Invalid artwork');
    const sides=geom.boxes.map(function(b,j){
        const sweep=prepare(j),g=geom.geometry(j);
        const face=base.slice(N*j,N*(j+1));
        for(let y=0;y<H;y++)for(let x=0;x<W;x++){
            if(face[(y*W+x)*4+3]&&!geom.allowed(b.x+Math.floor(x/SCALE),Math.floor(y/SCALE)))throw Error('Panel guard mismatch');
        }
        let last='',frame=null;
        return function paint(d,look){
            const sport=look==='backdrop'||(look!=='comfort'&&(d.mode==='sport'||d.mode==='sportplus'));
            const cold=look==='night'?gold:blue;
            const hot=look==='night'?gold:sport?red:blue;
            const speed=valid(d.speed,0,330)?d.speed:null;
            const rpm=valid(d.rpm,0,9500)?d.rpm:null;
            const value=j?rpm:speed,angle=j?7000:330;
            const mode=['comfort','sport','sportplus','eco'].indexOf(d.mode)>=0?d.mode:'missing';
            const temp=fixed(j?d.oil:d.coolant,-48,206,0,'°C');
            const lower=j?fixed(rpm,0,9500,0):fixed(d.fuel,0,254,0,' L');
            const range=j?fixed(d.ambient,-40,87,.5===Math.abs(d.ambient%1)?1:0,'°C'):fixed(d.range,0,4094,0,' km');
            const bar=fixed(d.boost,0,2.54,2),peak=fixed(d.peak,0,2.54,2);
            const p=d.pressure||[],t=d.rubber||[],rubber=[];
            for(let n=j;n<4;n+=2)rubber.push(fixed(p[n],0,9.9,1),fixed(t[n],-80,250,0,'°C'));
            const key=[cold[0],hot[0],value,speed,mode,temp,lower,range,bar,peak,rubber].join('|');
            if(last===key&&frame)return frame;
            const px=Buffer.from(face);
            function read(s,sz,x,y,color){digits(px,base,j,s,sz,x,y,s==='-'||s==='missing'?[131,151,172]:color||white);}
            if(value!==null)sweep(px,Math.min(1,value/angle),j?hot:cold);
            read(temp,49,g.cx,g.cy-44);
            read(lower,49,g.cx,g.cy+66);
            read(range,32,j?1633:375,609);
            const tx=j?1738:182;
            for(let row=0;row<2;row++){
                const ty=row?491:143;
                read(rubber[row*2],37,tx-14,ty+35);
                read(rubber[row*2+1],28,tx,ty+70,cold);
            }
            read(fixed(speed,0,330,0),161,960,275);
            read(mode,0,960,410,hot);
            read(bar,44,867,469);
            read(peak,35,1121,470,hot);
            const count=bar==='-'?0:Math.round(Math.min(2,d.boost)*18);
            for(let n=0;n<count;n++){
                const color=n>=29?red:cold;
                for(let dy=0;dy<21*SCALE;dy++){
                    const left=Math.round((734+12.45*n+6)*SCALE-dy*6/21)-j*W;
                    for(let x=Math.max(left,0);x<Math.min(left+10*SCALE,W);x++){
                        const offset=((496*SCALE+dy)*W+x)*4;
                        if(!px[offset+3])continue;
                        for(let k=0;k<3;k++)px[offset+k]=color[k]*(.77+.23*n/35);
                    }
                }
            }
            frame=px;last=key;
            return frame;
        };
    });
    return (d,look)=>sides.map(paint=>paint(d||{},look));
}
module.exports={create:create};
