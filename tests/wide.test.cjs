'use strict';
const assert=require('assert').strict;
const crypto=require('crypto');
const wide=require('../apps/m550_midnight/wide');
const {w,h,rows,fps,frames}=wide;
assert.deepEqual([w,h,rows,fps,frames],[896,336,504,24,106]);
assert.strictEqual(rows,h+h/2);
const unique=new Set(),target=Buffer.alloc(w*rows);
function copy(rs,data){
    if(!rs){
        assert.equal(data.length,target.length);
        data.copy(target);
        return;
    }
    assert(rs.length<=16);
    let p=0;
    for(const r of rs){
        assert(r.w>0&&r.h>0&&r.x>=0&&r.y>=0&&r.x+r.w<=w&&r.y+r.h<=rows);
        for(let j=0;j<r.h;j++){
            const offset=(r.y+j)*w+r.x;
            p+=data.copy(target,offset,p,p+r.w);
        }
    }
    assert.equal(p,data.length);
}
const original=crypto.createHash('sha256');
let prev=null;
for(let i=0;i<frames;i++){
    const b=wide.frame(i);
    assert.equal(b.length,w*rows);
    original.update(b);
    unique.add(crypto.createHash('sha256').update(b).digest('hex'));
    wide.changes(prev,b,copy);
    assert(target.equals(b));
    prev=b;
}
assert.equal(unique.size,106);
// Digest of all 106 decoded 2.4.1 master frames in playback order.
assert.equal(original.digest('hex'),'499f36c784244ec53b941c2d80489f5541fe6d2173848c2f1685adc7215c681e');
// A slower link skips source frames. Apply those deltas to the last sent frame.
for(const i of [0,3,9,12,18,37,39,60,75,90,105]){
    const b=wide.frame(i);
    wide.changes(prev,b,copy);
    assert(target.equals(b));
    prev=b;
}
const delta=Buffer.from(prev);
delta[136]=129;
delta[delta.length-1]=130;
wide.changes(prev,delta,copy);
assert(target.equals(delta));
assert.throws(()=>wide.frame(-1));
assert.throws(()=>wide.frame(106));
console.log('PASS: 106 distinct 896 x 336 frames, luma and chroma atlas, incremental and skipped-frame reconstruction.');
