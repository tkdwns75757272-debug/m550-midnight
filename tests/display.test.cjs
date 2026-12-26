// Offline regression checks. Run on a PC with node tests/display.test.cjs.
'use strict';
const assert=require('assert').strict;
const art=require('../apps/m550_midnight/display');
const media=require('../apps/m550_midnight/media');
const crypto=require('crypto');
const fs=require('fs');
const path=require('path');
const base=path.join(__dirname,'../apps/m550_midnight');
assert(!fs.existsSync(path.join(base,'media.pack')), 'do not ship duplicate movies');
const manifest=require('../apps/m550_midnight/app.json');
assert.equal(manifest.maxDiskUsage,20971520);
const payload=fs.readdirSync(base).reduce((n,f)=>n+fs.statSync(path.join(base,f)).size,0);
assert(payload+5*1024*1024<=manifest.maxDiskUsage,'leave room for runtime and SDK');
const dest=Buffer.alloc(416*208*4);
let prior=null;
const hashes=new Set();
function update(b){
    assert.equal(b.length,dest.length);
    art.patch(prior,b,(rects,bytes)=>{
        if(!rects){assert.equal(bytes.length,dest.length);bytes.copy(dest);return;}
        let i=0;
        assert(rects.length<=16);
        for(const r of rects){
            assert(r.x>=0 && r.y>=0 && r.x+r.w<=416 && r.y+r.h<=208 && r.w>0 && r.h>0);
            for(let y=r.y;y<r.y+r.h;y++){
                bytes.copy(dest,(y*416+r.x)*4,i,i+4*r.w);
                i+=r.w*4;
            }
        }
        assert.equal(i,bytes.length);
    });
    assert(dest.equals(b));
    prior=b;
}
assert.equal(media.frames,106);
for(let i=0;i<media.frames;i++){
    const frame=art.frame(i);
    for(let k=0;k<frame.length;k+=4){
        const x=(k/4)%416,y=Math.floor(k/(416*4));
        assert.equal(frame[k+3],255);
        if(x<4 || x>=412 || y<27 || y>=180)assert(!(frame[k]|frame[k+1]|frame[k+2]));
    }
    update(frame);
    hashes.add(crypto.createHash('sha256').update(frame).digest('hex'));
}
assert.equal(media.fps,24);
assert.throws(()=>art.frame(-1));
assert.throws(()=>art.frame(106));
assert.equal(hashes.size,media.frames);
const paint=art.create();
for(const look of ['auto','comfort','backdrop','night']){
    for(let i=0;i<160;i++){
        const f=.5-.5*Math.cos(2*Math.PI*i/160);
        const d={speed:330*f,rpm:7000*f,gearLabel:'M'+(1+Math.floor(f*7)),oil:Math.round(100*f),mode:'sportplus'};
        update(paint(d,look));
    }
    update(paint({},look));
}
assert.equal(art.create(2)({},'auto').length,832*416*4);
console.log('PASS: compact intro and dial uploads reconstruct each complete frame.');
