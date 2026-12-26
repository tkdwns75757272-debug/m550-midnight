'use strict';
// ID7 panel. The two halves meet at x=960. Holes are encoded in both the
// artwork and its runtime validator. These bounds are for one G30 layout.
const boxes=[{x:0,y:0,w:960,h:720},{x:960,y:0,w:960,h:720}];
function allowed(x,y){
    if(x<0||x>=1920||y<0||y>=720)return false;
    // Driver camera and the telltales above the gauges.
    if(y<120&&x>=745&&x<1176)return false;
    if(y<174 && (x<121||x>=1794))return false;
    // Keep the outer lamp banks open. Follow the edge of the bank inward
    // below the top pair of lamps. Leave space for the outboard lamps.
    if(y<452 && x<(y<266?116:y<316?104:y<375?101:y<438?94:59))return false;
    if(y>=452 && x<27)return false;
    if(y<320 && x>=(y<270?1798:y<297?1809:1818))return false;
    if(y>=320 && x>=1833)return false;
    // Speed-limit sign, clock, belts and restraint warnings.
    const dx=x-531,dy=y-624;
    if(dx*dx+dy*dy<56*56)return false;
    if(y>=651&&x>=310&&x<707)return false;
    // Check Control banner, including its separate information glyph.
    if(y>=590&&x>=680&&x<(y<638?1290:1237))return false;
    if(y>=581&&y<638&&x>=1225&&x<1273)return false;
    // The car can paint a black rectangle over a theme that covers its gear.
    if(y>=650&&x>=1360&&x<1446)return false;
    return true;
}
function geometry(j){
    return {cx:j?1460:460,cy:323,start:144*Math.PI/180,
        span:252*Math.PI/180,steps:j?35:33,major:j?5:3};
}
module.exports={boxes:boxes,allowed:allowed,geometry:geometry};
