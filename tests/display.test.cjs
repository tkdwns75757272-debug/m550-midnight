// Offline regression checks. Run on a PC with node tests/display.test.cjs.
'use strict';
const assert=require('assert').strict;
const art=require('../apps/m550_midnight/display');
const media=require('../apps/m550_midnight/media');
const crypto=require('crypto');
const fs=require('fs');
const path=require('path');
const pack=fs.statSync(path.join(__dirname,'../apps/m550_midnight/media.pack'));
const dest=Buffer.alloc(416*208*4);
let prior=null,offset=0;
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
    const entry=media.blocks['f'+i];
    assert.equal(entry[0],offset);
    offset+=entry[1];
    const frame=art.frame(i);
    update(frame);
    hashes.add(crypto.createHash('sha256').update(frame).digest('hex'));
}
assert.equal(offset,pack.size);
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
