'use strict';
// Offline checks of actual atlas pixels, dynamic sweeps, and incremental packets.
// Independent expected panel-space bounds; no device connection or vehicle data.
const assert=require('assert').strict;
const faces=require('../apps/m550_midnight/faces');
const geometry=require('../apps/m550_midnight/geometry');
const patch=require('../apps/m550_midnight/display').patch;
const width=672,height=636,n=width*height*4;
const protectedRegions=[
    [0,175,120,455],[1794,155,1920,330],[1819,330,1920,636],
    [470,528,606,701],[650,565,1250,720],[745,0,1176,145],
    [760,0,1168,720],[0,636,1920,720],[1724,580,1785,612],[105,546,130,585]
];
function reconstruct(before,frame,dest){
    patch(before,frame,(rects,b)=>{
        if(!rects)return b.copy(dest);
        assert(rects.length<=16);
        let i=0;
        for(const r of rects){
            assert(r.x>=0 && r.y>=0 && r.w>0 && r.h>0 && r.x+r.w<=width && r.y+r.h<=height);
            for(let y=r.y;y<r.y+r.h;y++){
                const o=4*(y*width+r.x);
                i+=b.copy(dest,o,i,i+4*r.w);
            }
        }
        assert.equal(i,b.length);
    },width,height);
    assert(dest.equals(frame));
}
for(const full of [true,false]){
    const draw=faces.create(full);
    const dest=[Buffer.alloc(n),Buffer.alloc(n)];
    const masks=protectedRegions.slice();
    if(!full)masks.push([349,294,704,451],[1176,202,1570,509]);
    const empty=draw({},'auto');
    for(let j=0;j<2;j++){
        const box=geometry.boxes[j];
        assert.deepEqual([box.x,box.y,box.w,box.h],[j?1168:80,0,672,636]);
        assert.equal(empty[j].length,n);
        const alpha=(x,y)=>empty[j][4*((y-box.y)*width+x-box.x)+3];
        for(const [l,t,r,b] of masks){
            for(let y=t;y<Math.min(b,box.y+height);y++)
                for(let x=Math.max(l,box.x);x<Math.min(r,box.x+width);x++)assert.equal(alpha(x,y),0);
        }
        for(const [x,y] of (j?[[1291,91],[1441,110],[1574,136],[1694,225],[1744,342],[1704,450],[1635,555]]:
            [[709,87],[535,100],[382,135],[263,226],[175,342],[201,456],[262,560],[369,601]])){
            assert.equal(alpha(x,y),255);
        }
    }
    let before=[null,null];
    for(let i=0;i<=90;i++){
        const f=.5-.5*Math.cos(2*Math.PI*i/90);
        const d={speed:330*f,rpm:7000*f,oil:103,coolant:86,mode:'sportplus'};
        const now=draw(d,['auto','night','comfort','backdrop'][i%4]);
        for(let j=0;j<2;j++){
            const buf=now[j];
            for(let k=3;k<n;k+=4)if(buf[k]!==empty[j][k])assert.fail('Dynamic alpha changed');
            reconstruct(before[j],buf,dest[j]);
            if(i===45){
                let lit=0;
                for(let k=0;k<n;k+=4)if(Math.abs(buf[k]-empty[j][k])>60)lit++;
                assert(lit>5000,'Expected filled arc, not only a pointer');
            }
        }
        before=now;
    }
    const invalid=draw({speed:-2,rpm:NaN,oil:999,coolant:300},'auto');
    invalid.forEach((frame,j)=>assert(frame.equals(empty[j])));
}
console.log('PASS: both templates, protected pixels, factory scale centres, reversible sweeps and packet reconstruction.');
