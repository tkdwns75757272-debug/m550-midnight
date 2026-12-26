'use strict';
// Offline checks. The menu uses Unicode strings. The cluster draws a fixed
// four-syllable image spanning both halves, independent of HMI font support.
const assert=require('assert').strict;
const fs=require('fs'),path=require('path'),crypto=require('crypto'),zlib=require('zlib');
const app=path.join(__dirname,'../apps/m550_midnight');
const spec=require(app+'/app.json'),ko=require(app+'/korean');
const menu=spec.screens.find(s=>s.name==='MAIN');
function korean(s){
    assert(/[가-힣]/.test(s)&&!/[?\uFFFD]/.test(s),s);
}
korean(menu.title);
assert.equal(spec.signals['de.bmw.infrastructure.VehicleCondition'].vehicleConditionNoCrc,'s');
for(const row of ko.resources){
    assert.strictEqual(spec.strings.ko_KR[row.id],ko(row.key));
    assert.strictEqual(ko.lookup(row.key),row);
    korean(row.value);
}
assert.equal(new Set(ko.resources.map(row=>row.id)).size,ko.resources.length);
menu.items.forEach(a=>korean(a[2]));
const look=spec.settings.find(s=>s.key==='look');
assert.deepEqual(look.options.map(a=>a[0]),['auto','backdrop','comfort','night']);
korean(look.label);
look.options.forEach(a=>korean(a[1]));
Object.values(spec.strings.ko_KR).forEach(korean);
for(const key of ['Signal changed','Stopped - timing or signal','Cluster warning or lock',
    'Panel not ready','No READY, P or fresh speed','Midnight welcome','Integrated active',
    'Colour saved','Reverse - stopped','Unknown renderer notice','constructor']){
    const translated=ko(key);
    korean(translated);
    assert(!/[A-Za-z]{2}/.test(translated));
}
// Reviewed 전손모드 image from 2.4.0. Check both its contents and the
// complete, unclipped projection across the seam at screen column 960.
const [at,w,h]=require(app+'/side-index').sportplus;
const sheet=zlib.inflateSync(fs.readFileSync(path.join(app,'side.pack')));
const mask=sheet.slice(at,at+w*h);
assert.equal(crypto.createHash('sha256').update(mask).digest('hex'),
    'dfdfb93d197eed85334c46668e0e4b68d2e2074550b8bada14e43dbaf4f4683e');
const signals={};
const src=require(app+'/telemetry')({signals:{watch(name,v,handlers){
    Object.assign(signals,handlers);return {available:true};
}}},()=>0,()=>true);
async function verifyMode(){
    await Promise.resolve();
    const draw=require(app+'/faces').create();
    const counts=[0,0,0,0];
    for(const [index,mode] of [2,'SPORT_PLUS','SPORT_EXPERT','SPORT+'].entries()){
        signals.statusFESVehicleDynamicSwitchHMI({actualValueModeDrivingExperience:mode});
        const sample=src.read();
        assert.equal(sample.mode,'sportplus');
        const image=draw(sample,look.options[index][0]);
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){
            if(mask[y*w+x]<200)continue;
            const col=960-w/2+x,side=col<960?0:1;
            const off=4*((410-h/2+y)*960+col-side*960);
            const pix=image[side];
            assert(pix[off+3]===255&&Math.max(pix[off],pix[off+1],pix[off+2])>=180);
            counts[Math.floor(x*4/w)]++;
        }
    }
    assert(counts.every(n=>n>400));
    console.log('PASS Korean menu, colour keys, fallback text and four-syllable SPORT+ rendering in all four colour presets.');
}
verifyMode().catch(e=>{console.error(e);process.exitCode=1;});
