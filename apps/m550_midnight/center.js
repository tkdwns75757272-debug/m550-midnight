'use strict';

// The DETAIL state is an ordinary native iDrive graphic. One image, no
// cluster client, no HUD, no controller capture, no independent render loop.
const Canvas = require('./kit/canvas').Canvas;
const instruments = require('./instruments');
const WHITE = '#f1f6ff', SILVER = '#b8c8d9', MUTED = '#8b9caf';
const RULE = '#25313f', BLACK = '#000000';
const W = 1600, H = 520;
const MODES = {comfort:'COMFORT', sport:'SPORT', sportplus:'SPORT+', eco:'ECO'};
const CORNERS = ['FL','FR','RL','RR'];
const finite = Number.isFinite;

function ink(d, look) {
    if (look === 'night') return '#ffb360';
    if (look === 'backdrop' ||
        (look !== 'comfort' && (d.mode === 'sportplus' || d.mode === 'sport'))) return '#ff684c';
    return '#75dcff';
}
function number(v, n, min, max) {
    return finite(v) && v >= min && v <= max ? v.toFixed(n) : '--';
}
function text(c, s, x, y, size, color, font, align, spacing) {
    return c.text(s, x, y, size, color, {
        literal:true, font:font || 'label', align:align || 'left', spacing:spacing || 0
    });
}
function heading(c, x, s, accent) {
    c.convex([[x,58],[x+10,33],[x+17,33],[x+7,58]], accent);
    c.convex([[x+12,58],[x+22,33],[x+26,33],[x+16,58]], '#697887');
    text(c,s,x+39,57,30,WHITE,'bold','left',2);
}
function engine(c, d, accent) {
    heading(c,34,'BOOST',accent);
    const p = number(d.boost,2,0,2.54);
    const width = text(c,p,31,145,96,p === '--' ? MUTED : WHITE,'num');
    text(c,'bar',46+width,145,34,accent);
    // Each illuminated segment is 0.1 bar. The numeral remains unscaled.
    const count = p === '--' ? 0 : Math.min(25,Math.round(d.boost*10));
    for (let i=0;i<25;i++) {
        const x=34+i*12;
        c.convex([[x,185],[x+6,164],[x+14,164],[x+8,185]],i<count?accent:RULE);
    }
    const values = [
        ['Peak',number(d.peak,2,0,2.54),'bar'],
        ['Oil',number(d.oil,0,-48,206),'°C'],
        ['Coolant',number(d.coolant,0,-48,206),'°C']
    ];
    values.forEach((a,i)=>{
        const y=245+i*77;
        if (i) c.fillRect(34,y-53,301,1,RULE);
        text(c,a[0],34,y,34,SILVER);
        text(c,a[1],269,y+1,48,a[1]==='--'?MUTED:WHITE,'num','right');
        text(c,a[2],333,y,30,accent,'label','right');
    });
}
function tyres(c, d, accent) {
    heading(c,1264,'TYRES',accent);
    text(c,'bar',1451,57,30,accent,'label','right');
    text(c,'°C',1564,57,30,accent,'label','right');
    c.fillRect(1264,79,301,2,RULE);
    CORNERS.forEach((key,i)=>{
        const y=146+i*83;
        const p=number(d.pressure && d.pressure[i],1,0,9.9);
        const t=number(d.rubber && d.rubber[i],0,-80,250);
        if (i) c.fillRect(1264,y-54,301,i===2?2:1,i===2?'#415568':RULE);
        text(c,key,1265,y,33,SILVER,'bold','left',1);
        text(c,p,1451,y,55,p==='--'?MUTED:WHITE,'num','right');
        text(c,t,1565,y,46,t==='--'?MUTED:WHITE,'num','right');
    });
}
function lower(c,d,accent) {
    c.fillRect(34,435,1532,2,RULE);
    const mode=Object.prototype.hasOwnProperty.call(MODES,d.mode)?MODES[d.mode]:'--';
    const rows=[
        ['Drive',mode,''], ['Outside',number(d.ambient,0,-40,87),'°C'],
        ['Fuel',number(d.fuel,0,0,254),'L'], ['Range',number(d.range,0,0,4094),'km']
    ];
    rows.forEach((a,i)=>{
        const x=34+i*393;
        if (i) c.fillRect(x-28,456,2,42,RULE);
        text(c,a[0],x,489,32,SILVER);
        const value=a[1]==='--'?MUTED:i?WHITE:accent;
        const right=i===3?1564:x+332;
        if (!i) text(c,a[1],right,490,40,value,'bold','right',1);
        else {
            const w=text(c,a[2],right,489,31,accent,'label','right');
            text(c,a[1],right-w-14,490,50,value,'num','right');
        }
    });
}
function waiting(c) {
    c.clear(BLACK);
    c.fillRect(623,179,354,2,RULE);
    c.fillRect(754,179,92,2,'#75dcff');
    text(c,'M550i  MIDNIGHT',800,249,46,WHITE,'bold','center',3);
    text(c,'Waiting for vehicle data',800,313,36,SILVER,'label','center');
    return c;
}
function dials(c, src) {
    // A separate native 832 x 416 texture, never an enlarged 416 x 208 frame.
    const dst=c.d;
    for (let y=0;y<416;y++) {
        let j=((y+8)*W+384)*4;
        for(let x=0,i=y*832*4;x<832;x++,i+=4,j+=4){
            const a=src[i+3];
            if(!a)continue;
            for(let k=0;k<3;k++)dst[j+k]=(src[i+k]*a+127)/255;
        }
    }
}
function setup(ctx, controller) {
    let active=false, closed=false, draw=null, cv=null;
    const ui=ctx.ui;
    function update() {
        const visible=!closed && ui.isVisible('DETAIL') && ui.hasFocus('DETAIL');
        if (visible===active) return;
        active=visible;
        if (!active) { cv=null; draw=null; }
        controller.setDetail(active);
    }
    ui.onVisible((name)=>{ if (name==='DETAIL') update(); });
    ui.onFocus((name)=>{ if (name==='DETAIL') update(); });
    ui.onClick('CENTER',()=>{ if (!closed) return ui.open('DETAIL'); });
    if (ctx.app && ctx.app.on) ctx.app.on('shutdown',()=>{ closed=true; update(); });
    update();
    ctx.loop('DETAIL',4,function frame() {
        if (!active || closed) return;
        if (!cv) cv=new Canvas(W,H);
        try {
            const d=controller.readDetail();
            if (!d) return ui.image('DETAIL_GFX',waiting(cv));
            const look=ctx.settings.get('look') || 'auto';
            const accent=ink(d,look);
            if (!draw) draw=instruments.create(2);
            const px=draw(d,look);
            if (!px || px.length!==832*416*4) throw Error('Instrument frame unavailable');
            cv.clear(BLACK);
            dials(cv,px);
            engine(cv,d,accent);
            tyres(cv,d,accent);
            lower(cv,d,accent);
        } catch (_) {
            // Don't retain the previous frame if an optional value or a draw fails.
            draw=null;
            waiting(cv);
        }
        return ui.image('DETAIL_GFX',cv);
    });
}
module.exports={setup:setup};
