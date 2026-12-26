'use strict';
// Passive Check Control interlock. No diagnostic session, fault clearing or writes.
// The master sends list wrappers on some releases and arrays on others.
// An empty list is meaningful. Missing/invalid fields are not an all-clear.
const MASTER='de.bmw.infotainment.checkcontrol.CheckControlMaster';
function classify(value){
    let count=0,seen=false,unknown=false,active=false;
    function visit(v,depth){
        if(++count>1024 || depth>8 || !v || typeof v!=='object'){unknown=true;return;}
        if(Array.isArray(v)){
            if(!v.length)seen=true;
            for(const item of v)visit(item,depth+1);
            return;
        }
        if(Object.prototype.hasOwnProperty.call(v,'ccmId') || 'activeState' in v){
            if(!Number.isInteger(v.ccmId)||v.ccmId<0||v.ccmId>65535){unknown=true;return;}
            seen=true;
            const state=v.activeState;
            if(state===0||state==='AKTIV'||state==='ACTIVE')active=true;
            else if(state!==1&&state!=='INAKTIV'&&state!=='NICHT_AKTIV'&&state!=='INACTIVE')unknown=true;
            return;
        }
        let child=false;
        for(const k of Object.keys(v)){
            if(v[k] && typeof v[k]==='object'){
                if(Array.isArray(v[k])&&!v[k].length && !/ccm|checkcontrol|list|entries|items|messages|data|value/i.test(k))continue;
                child=true;visit(v[k],depth+1);
            }
        }
        if(!child)unknown=true;
    }
    visit(value,0);
    return active?'warning':unknown||!seen?'unknown':'clear';
}
const KOMBI='de.bmw.infotainment.KombiIF';
function menuState(v){
    if(!v||typeof v!=='object')return 'unknown';
    let invalid=false;
    for(let i=1;i<=3;i++){
        const n=v['numberCheckControlMessage'+i];
        if(!Number.isInteger(n)||n<0||n>65534){invalid=true;continue;}
        if(n>0&&n<65534)return 'warning';
    }
    return invalid?'unknown':'clear';
}
function monitor(now,provider,onChange,menu){
    const type=menu?'statusMenuCCMessage':'basicList';
    let stamp=-Infinity,mode='unknown',next=-Infinity,generation=0;
    function receive(v,at){
        generation++;
        try{mode=menu?menuState(v):classify(v);}catch(_){mode='unknown';}
        stamp=at;
        onChange();
    }
    function idle(){next=-Infinity;generation++;}
    function poll(t){
        const sub=provider();
        if(!sub||!sub.available||sub.error||t<next||!sub.proxy||!sub.proxy.getValue)return;
        next=t+450;
        const token=++generation;
        try{
            sub.proxy.getValue(type,350).then(v=>{
                if(token!==generation||provider()!==sub||!sub.available||sub.error||now()<t||now()-t>350)return;
                receive(v,t);
            }).catch(()=>{});
        }catch(_){}
    }
    function status(t){
        const sub=provider();
        if(!sub||!sub.available||sub.error||t<stamp||t-stamp>1250)return 'unknown';
        return mode;
    }
    return {receive:v=>receive(v,now()),poll:poll,status:status,idle:idle,seen:()=>stamp!==-Infinity};
}
module.exports={MASTER:MASTER,KOMBI:KOMBI,monitor:monitor,classify:classify,menuState:menuState};
