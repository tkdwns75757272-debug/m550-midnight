'use strict';
// Both the stationary preview and the desktop simulation render this same buffer.
// All pointer paint modifies RGB only. Alpha is fixed by the calibrated atlas.
const fs=require('fs'),path=require('path'),zlib=require('zlib');
const geom=require('./geometry'),index=require('./side-index');
const W=geom.boxes[0].w,H=geom.boxes[0].h,N=W*H*4;
const clamp=x=>Math.max(0,Math.min(1,x));
const valid=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b;
const white=[247,251,255],blue=[68,219,255],red=[255,79,44],gold=[255,173,67];
function digits(px,base,text,sz,cx,cy,color){
    const glyphs=text.split('').map(c=>index[sz+c]);
    let total=0;
    for(const g of glyphs)total+=g[3];
    let x=Math.round(cx-total/2)-4;
    for(const g of glyphs){
        const w=g[1],h=g[2],top=Math.round(cy-h/2);
        for(let v=0;v<h;v++){
            let o=((top+v)*W+x)*4;
            for(let u=0;u<w;u++,o+=4){
                const alpha=base[g[0]+v*w+u]/255;
                if(!alpha)continue;
                for(let k=0;k<3;k++)px[o+k]+=(color[k]-px[o+k])*alpha;
            }
        }
        x+=g[3];
    }
}
function prepare(j,full){
    const b=geom.boxes[j],g=geom.geometry(j,full);
    const radius=full?166:184;
    const offsets=new Uint32Array(85000),us=new Float32Array(85000);
    const strength=new Float32Array(85000),width=new Float32Array(85000),dist=new Float32Array(85000);
    let size=0;
    for(let y=-224;y<224;y++)for(let x=-224;x<224;x++){
        const r=Math.sqrt((x+.5)*(x+.5)+(y+.5)*(y+.5));
        if(r<radius||r>223)continue;
        let a=(Math.atan2(y+.5,x+.5)-g.start)*(j?-1:1);
        if(a<-.065)a+=Math.PI*2;
        const u=a/Math.abs(g.span);
        if(u<-.016 || u>1.016)continue;
        if(size>=offsets.length)throw Error('Invalid ring');
        const off=((y+g.cy-b.y)*W+(x+g.cx-b.x))*4;
        const slot=Math.round(u*g.steps),t=Math.abs(u-slot/g.steps)*r*Math.abs(g.span);
        const large=slot%g.major===0;
        const tick=r>=(large?(full?168:185):189)&&r<194?clamp((large?2.6:1.6)-t):0;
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
function create(full){
    full=full===true;
    const base=zlib.inflateSync(fs.readFileSync(path.join(__dirname,'side.pack')));
    if(base.length<4*N || base.length>5*N)throw Error('Invalid artwork');
    const faces=geom.boxes.map(function(b,j){
        const g=geom.geometry(j,full),sweep=prepare(j,full);
        const start=N*((full?2:0)+j),face=base.slice(start,start+N);
        const cx=g.cx-b.x,cy=g.cy-b.y;
        for(let y=0;y<H;y++)for(let x=0;x<W;x++){
            if(face[(y*W+x)*4+3]&&!geom.allowed(b.x+x,b.y+y,full))throw Error('Panel guard mismatch');
        }
        let last='',frame=null;
        return function draw(d,look){
            const v=j?(valid(d.rpm,0,9500)?d.rpm:null):(valid(d.speed,0,330)?d.speed:null);
            const temp=j?d.oil:d.coolant;
            const c=look==='night'?gold:look==='backdrop'||(look!=='comfort'&&(d.mode==='sport'||d.mode==='sportplus'))?red:blue;
            const value=valid(temp,-48,206)?String(Math.round(temp)):'-';
            const sig=[v,full?value:'',c[0]].join('/');
            if(last===sig&&frame)return frame;
            frame=Buffer.from(face);
            if(v!==null)sweep(frame,Math.min(1,v/(j?7000:330)),c);
            if(full){
                digits(frame,base,v===null?'-':String(Math.round(v)),j?84:116,cx,cy-11,white);
                digits(frame,base,value,45,cx,cy+123,c);
            }
            last=sig;
            return frame;
        };
    });
    return (d,look)=>faces.map(paint=>paint(d||{},look));
}
module.exports={create:create};
