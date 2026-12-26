'use strict';
const fs=require('fs');
const path=require('path');
const zlib=require('zlib');
const media=require('./media');
const instruments=require('./instruments');
const W=416,H=208,N=W*H*4;
function frame(i) {
    const a=media.blocks['f'+i];
    if (!a || a[2]!==N || a[1]>N+512) throw Error('Invalid intro');
    const def=Buffer.alloc(a[1]);
    const fd=fs.openSync(path.join(__dirname,'media.pack'),'r');
    try {
        let used=0;
        while (used<a[1]) {
            const got=fs.readSync(fd,def,used,a[1]-used,a[0]+used);
            if(!got) throw Error('Incomplete intro');
            used+=got;
        }
    } finally {fs.closeSync(fd);}
    const px=zlib.inflateSync(def);
    if(px.length!==N) throw Error('Bad texture');
    return px;
}
// Compute damage in sixteen independent tiles. Upload changed pixels only,
// including the part of the filled arc the pointer vacated on deceleration.
function patch(before,after,send) {
    if(!after || after.length!==N)throw Error('Invalid frame');
    if(before===after)return;
    if(!before)return send(null,after);
    let count=0;
    const rects=[];
    const a=new Uint32Array(before.buffer,before.byteOffset,N/4);
    const b=new Uint32Array(after.buffer,after.byteOffset,N/4);
    for(let top=0;top<H;top+=52)for(let left=0;left<W;left+=104) {
        let l=left+104,r=-1,t=top+52,bt=-1;
        for(let y=top;y<top+52;y++) {
            let i=y*W+left;
            for(let x=left;x<left+104;x++,i++) {
                if(a[i]===b[i])continue;
                if(x<l)l=x;
                if(x>r)r=x;
                if(y<t)t=y;
                bt=y;
            }
        }
        if(r<0)continue;
        const rec={x:l,y:t,w:r-l+1,h:bt-t+1};
        count+=rec.w*rec.h*4;
        rects.push(rec);
    }
    if(!count)return;
    if(count>N*.84)return send(null,after);
    const buf=Buffer.allocUnsafe(count);
    let offset=0;
    for(const r of rects)for(let y=r.y;y<r.y+r.h;y++){
        const start=(y*W+r.x)*4;
        offset+=after.copy(buf,offset,start,start+4*r.w);
    }
    if(offset!==count)throw Error('Invalid patch');
    send(rects,buf);
}
module.exports={frame:frame,patch:patch,create:instruments.create,fps:media.fps,frames:media.frames,
    length:4400};
