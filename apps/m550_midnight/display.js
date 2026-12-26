'use strict';
const media=require('./media');
const instruments=require('./instruments');
const frame=media.frame;
// Compute damage in sixteen independent tiles. Upload changed pixels only,
// including the part of the filled arc the pointer vacated on deceleration.
function patch(before,after,send,width,height) {
    const W=width||416,H=height||208,N=W*H*4,tw=W/4,th=H/4;
    if(W%4 || H%4 || (before && before.length!==N))throw Error('Invalid grid');
    if(!after || after.length!==N)throw Error('Invalid frame');
    if(before===after)return;
    if(!before)return send(null,after);
    let count=0;
    const rects=[];
    const a=new Uint32Array(before.buffer,before.byteOffset,N/4);
    const b=new Uint32Array(after.buffer,after.byteOffset,N/4);
    for(let top=0;top<H;top+=th)for(let left=0;left<W;left+=tw) {
        let l=left+tw,r=-1,t=top+th,bt=-1;
        for(let y=top;y<top+th;y++) {
            let i=y*W+left;
            for(let x=left;x<left+tw;x++,i++) {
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
