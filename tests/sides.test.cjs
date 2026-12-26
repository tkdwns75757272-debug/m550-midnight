'use strict';
// Offline checks of actual atlas pixels, dynamic sweeps, and incremental packets.
// Independent expected panel-space bounds; no device connection or vehicle data.
const assert=require('assert').strict;
const faces=require('../apps/m550_midnight/faces');
const geometry=require('../apps/m550_midnight/geometry');
const patch=require('../apps/m550_midnight/display').patch;
const width=960,height=720,n=width*height*4;
const protectedRegions=[
    [0,175,115,266],[0,266,103,316],[0,316,101,375],[0,375,94,438],
    [1815,155,1920,297],[1821,297,1920,317],[1834,475,1920,655],
    [680,597,1222,720],[1234,587,1265,631],[745,0,1176,120],
    [310,651,707,720],[1360,650,1446,720]
];
// Measured trim pixels, including the two anti-aliased ends. Keep every
// adjacent lamp pixel transparent. Coordinates are independent of allowed().
const trimPixels=new Set();
function trimRow(y,x,end){
    for(;x<=end;x++)trimPixels.add(y*width+x);
}
trimRow(315,103,103);
for(let y=324;y<=371;y++){
    const left=y<=328||y>=369?100:y<=332||y>=364?99:y<=340||y>=359?98:97;
    trimRow(y,left,100);
}
assert.equal(trimPixels.size,138);
for(let y=433;y<=437;y++)trimRow(y,507-y,y===434||y===435?76:75);
assert.equal(trimPixels.size,160);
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
{
    const draw=faces.create();
    const dest=[Buffer.alloc(n),Buffer.alloc(n)];
    const masks=protectedRegions.slice();
    const empty=draw({},'auto');
    for(let j=0;j<2;j++){
        const box=geometry.boxes[j];
        assert.deepEqual([box.x,box.y,box.w,box.h],[j?960:0,0,960,720]);
        assert.equal(empty[j].length,n);
        const alpha=(x,y)=>empty[j][4*((y-box.y)*width+x-box.x)+3];
        for(const [l,t,r,b] of masks){
            for(let y=t;y<Math.min(b,box.y+height);y++)
                for(let x=Math.max(l,box.x);x<Math.min(r,box.x+width);x++){
                    const trim=j===0 && trimPixels.has(y*width+x);
                    assert.equal(alpha(x,y),trim?255:0);
                }
        }
        if(!j)for(const k of trimPixels)assert.equal(empty[0][k*4+3],255,'Expected opaque trim');
        if(!j)for(let y=568;y<=677;y++)for(let x=476;x<=586;x++){
            if((x-531)*(x-531)+(y-623)*(y-623)<53*53)assert.equal(alpha(x,y),0);
        }
        for(const [x,y] of (j?[[1588,677],[1312,677],[1450,641],[1747,601],[987,405],[1291,91],[1441,110],[1574,136],[1694,225],[1744,342],[1704,450],[1635,555]]:
            [[237,683],[72,538],[116,560],[350,643],[852,415],[709,87],[535,100],[382,135],[263,226],[175,342],[201,456],[262,560],[369,601]])){
            assert.equal(alpha(x,y),255);
        }
    }
    let before=[null,null];
    for(let i=0;i<=90;i++){
        const f=.5-.5*Math.cos(2*Math.PI*i/90);
        const d={speed:330*f,rpm:7000*f,oil:103,coolant:86,mode:'sportplus',range:364,
            pressure:[2.2,2.3,2.4,2.5],rubber:[0,15,34,56],ambient:-11.5,boost:f*2.31,peak:2.34,fuel:41};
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
    // All four pressures and four temperatures can change independently.
    const data={speed:0,mode:'comfort',rpm:760,pressure:[2.1,2.3,2.4,2.6],rubber:[4,9,17,26]};
    const ref=draw(data,'auto');
    for(const key of ['pressure','rubber'])for(let i=0;i<4;i++){
        const changed=Object.assign({},data);changed[key]=data[key].slice();
        changed[key][i]=null;
        const pair=draw(changed,'auto');
        assert(pair[1-i%2].equals(ref[1-i%2]));
        const j=i%2, baseline=ref[j], frame=pair[j];
        let count=0;
        for(let k=0;k<n;k+=4){
            if(baseline.readUInt32LE(k)===frame.readUInt32LE(k))continue;
            const x=(k/4)%width+j*width,y=Math.floor(k/(4*width));
            assert(Math.abs(x-(j?1738:182))<65);
            assert(Math.abs(y-((i>=2?491:143)+(key==='pressure'?35:70)))<22);
            count++;
        }
        assert(count>80);
    }
    const invalid=draw({speed:-2,rpm:NaN,oil:999,coolant:300},'auto');
    invalid.forEach((frame,j)=>assert(frame.equals(empty[j])));
}
console.log('PASS: four-wheel readings, protected pixels, 160 opaque trim pixels, factory scale centres, reversible sweeps and packet reconstruction.');
