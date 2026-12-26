'use strict';
// Native 896 x 336 welcome master. A full-range BT.709 4:2:0 frame uses
// one r8 atlas. A full-resolution luminance plane keeps the edges sharp.
// U and V share the bottom 168 rows. Each member inflates independently.
const fs=require('fs'),path=require('path'),zlib=require('zlib');
// Luma bytes use a lossless first difference before deflate. Each
// frame is independent, so a skipped frame never needs to be decoded.
const w=896,h=336,rows=504,bytes=w*rows;
const blocks=[
    [0,8521],
    [8521,26461],
    [34982,69119],
    [104101,92439],
    [196540,114661],
    [311201,126604],
    [437805,135132],
    [572937,137364],
    [710301,139648],
    [849949,140039],
    [989988,140043],
    [1130031,140343],
    [1270374,141977],
    [1412351,141603],
    [1553954,139647],
    [1693601,136006],
    [1829607,134547],
    [1964154,132606],
    [2096760,134037],
    [2230797,134870],
    [2365667,137648],
    [2503315,141072],
    [2644387,147561],
    [2791948,150017],
    [2941965,151729],
    [3093694,150675],
    [3244369,149716],
    [3394085,148628],
    [3542713,145521],
    [3688234,144235],
    [3832469,141487],
    [3973956,139679],
    [4113635,139079],
    [4252714,139799],
    [4392513,140300],
    [4532813,142048],
    [4674861,143462],
    [4818323,143904],
    [4962227,144536],
    [5106763,145574],
    [5252337,147374],
    [5399711,148390],
    [5548101,149327],
    [5697428,150039],
    [5847467,150290],
    [5997757,149768],
    [6147525,150277],
    [6297802,150096],
    [6447898,150129],
    [6598027,150219],
    [6748246,150078],
    [6898324,149953],
    [7048277,149554],
    [7197831,149243],
    [7347074,148706],
    [7495780,148266],
    [7644046,148438],
    [7792484,147546],
    [7940030,146996],
    [8087026,145224],
    [8232250,142414],
    [8374664,141744],
    [8516408,141838],
    [8658246,140865],
    [8799111,140093],
    [8939204,138669],
    [9077873,139082],
    [9216955,140032],
    [9356987,140386],
    [9497373,139548],
    [9636921,139664],
    [9776585,139845],
    [9916430,141040],
    [10057470,141862],
    [10199332,140947],
    [10340279,139907],
    [10480186,138793],
    [10618979,138736],
    [10757715,138356],
    [10896071,138811],
    [11034882,139782],
    [11174664,140213],
    [11314877,140578],
    [11455455,140995],
    [11596450,142484],
    [11738934,142006],
    [11880940,143354],
    [12024294,143638],
    [12167932,144603],
    [12312535,144398],
    [12456933,144232],
    [12601165,144677],
    [12745842,145225],
    [12891067,145287],
    [13036354,144941],
    [13181295,144268],
    [13325563,144058],
    [13469621,143269],
    [13612890,143194],
    [13756084,143152],
    [13899236,142593],
    [14041829,142197],
    [14184026,141632],
    [14325658,141723],
    [14467381,141600],
    [14608981,141479]
];
function frame(i){
    const entry=blocks[i];
    if(!entry||entry[1]<=0||entry[1]>bytes+512)throw Error('Invalid welcome index');
    const compressed=Buffer.allocUnsafe(entry[1]);
    const fd=fs.openSync(path.join(__dirname,'wide.pack'),'r');
    try{
        let n=0;
        while(n<entry[1]){
            const m=fs.readSync(fd,compressed,n,entry[1]-n,entry[0]+n);
            if(!m)throw Error('Incomplete welcome');
            n+=m;
        }
    }finally{fs.closeSync(fd);}
    const out=zlib.inflateSync(compressed);
    if(out.length!==bytes)throw Error('Invalid welcome frame');
    for(let k=1;k<w*h;k++)out[k]+=out[k-1];
    return out;
}
function changes(before,after,send){
    // Reuse the four-byte comparison grid. Convert the bounds back to
    // single-channel pixels before sending the packed rows.
    require('./display').patch(before,after,(rs,px)=>{
        if(rs)for(const r of rs){r.x*=4;r.w*=4;}
        send(rs,px);
    },w/4,rows);
}
module.exports={frame:frame,changes:changes,w:w,h:h,rows:rows,frames:blocks.length,fps:24};
