'use strict';
// Half-open ID7 panel bounds. Two independent textures, no map or HUD output.
// The cut-outs include clearance around the estimated sign and message positions.
// Only the photographed layout has been modelled. This is not a lamp detector.
const boxes=[{x:80,y:0,w:672,h:636},{x:1168,y:0,w:672,h:636}];
function allowed(x,y,full) {
    const left=x<960;
    const u=left?x:1919-x;
    if(u<80 || u>=752 || y<0 || y>=636)return false;
    // Shape the outer boundary around each bank of telltales; never use a
    // single opaque rectangle at the edge of the cluster.
    if(left){
        if(y<455 && x<120)return false;
        if(y>=455 && x<98)return false;
    }else{
        if(y<330 && x>=1794)return false;
        if(y>=330 && x>=1819)return false;
    }
    if(y<145 && u>=745)return false;
    if(!left && x<1176)return false;
    if(u>=704 && y>=145 && left)return false;
    if(left && y>=528 && u>=(y>=567&&y<631?470:451))return false;
    if(!left && y>=528 && u>=552)return false;
    // Keep both stock edge gauges including the bottom temperature legend.
    if(!left && y>=425 && u<Math.min(255,116+Math.max(0,y-473)*.79))return false;
    if(!left && y>=568 && x>=1712)return false;
    if(left && y>=476 && u<Math.min(209,100+(y-476)*.68))return false;
    if(!full){
        if(left && x>=349 && y>=294 && y<=450)return false;
        if(!left && x<1570 && y>=202 && y<=508)return false;
    }
    return true;
}
function geometry(j,full){
    const x=464;
    return {cx:j?1920-x:x,cy:293,start:(j?(full?48:30):(full?132:150))*Math.PI/180,
        span:(j?-1:1)*(full?276:156)*Math.PI/180,steps:j?35:33,major:j?5:3};
}
module.exports={boxes:boxes,allowed:allowed,geometry:geometry};
