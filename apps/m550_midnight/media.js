'use strict';
// Both displays read the same welcome master. The compact map slot has
// an opaque 416 x 208 texture, with a 408 x 153 picture at (4,27).
const wide=require('./wide');
const W=408,H=153,stride=wide.w;

// Exact pixel overlap for the two fixed downscales. A destination
// footprint spans at most four source pixels per axis, including edges.
function axis(src,dst,step) {
    const pos=new Int32Array(dst*4),coeff=new Float32Array(dst*4);
    if(src<dst || src>3*dst)throw Error('Invalid preview scale');
    for(let i=0;i<dst;i++){
        const left=i*src,right=left+src;
        const first=Math.floor(left/dst);
        for(let k=0;k<4;k++){
            const p=first+k;
            pos[i*4+k]=Math.min(src-1,p)*step;
            coeff[i*4+k]=Math.max(0,Math.min(right,(p+1)*dst)-Math.max(left,p*dst))/src;
        }
    }
    return {pos:pos,coeff:coeff};
}
function scale(divisor) {
    const rows=wide.h/divisor;
    return {rows:rows,x:axis(stride/divisor,W,1),y:axis(rows,H,W)};
}
const luma=scale(1),chroma=scale(2);
// Reuse only temporary planes. The returned texture is owned by the
// caller and remains valid for the next frame's damage comparison.
let scratch;
function plane(input,base,plan,line,out) {
    const x=plan.x.pos,a=plan.x.coeff,y=plan.y.pos,b=plan.y.coeff;
    let j=0;
    for(let r=0;r<plan.rows;r++){
        const p=base+r*stride;
        for(let k=0;k<x.length;k+=4)line[j++]=
            input[p+x[k]]*a[k]+input[p+x[k+1]]*a[k+1]+
            input[p+x[k+2]]*a[k+2]+input[p+x[k+3]]*a[k+3];
    }
    j=0;
    for(let k=0;k<y.length;k+=4){
        for(let col=0;col<W;col++)out[j++]=
            line[y[k]+col]*b[k]+line[y[k+1]+col]*b[k+1]+
            line[y[k+2]+col]*b[k+2]+line[y[k+3]+col]*b[k+3];
    }
}
function frame(index) {
    const src=wide.frame(index);
    if(!scratch)scratch={line:new Float32Array(W*wide.h),y:new Float32Array(W*H),
        u:new Float32Array(W*H),v:new Float32Array(W*H)};
    const s=scratch;
    plane(src,0,luma,s.line,s.y);
    plane(src,stride*wide.h,chroma,s.line,s.u);
    plane(src,stride*wide.h+stride/2,chroma,s.line,s.v);
    const rgba=new Uint8ClampedArray(416*208*4);
    for(let k=3;k<rgba.length;k+=4)rgba[k]=255;
    let i=0;
    for(let r=0;r<H;r++){
        let j=4*((r+27)*416+4);
        for(let x=0;x<W;x++,i++,j+=4){
            const y=s.y[i],u=s.u[i]-128,v=s.v[i]-128;
            rgba[j]=y+1.5748*v;
            rgba[j+1]=y-0.187324*u-0.468124*v;
            rgba[j+2]=y+1.8556*u;
        }
    }
    return Buffer.from(rgba.buffer);
}
module.exports={frame:frame,frames:wide.frames,fps:wide.fps};
