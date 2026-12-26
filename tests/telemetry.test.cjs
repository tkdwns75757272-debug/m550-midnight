'use strict';
// Synthetic signal inputs only. This does not load the vehicle SDK.
const assert=require('assert').strict;
const telemetry=require('../apps/m550_midnight/telemetry');
async function run(){
    let at=0, active=true, reads=0;
    const h={};
    const data=telemetry({signals:{watch(name,v,fields){
        Object.assign(h,fields);
        return {available:true,proxy:{getValue(key){
            if(key==='statusTyrePressure'||key==='statusTyreTemperature')reads++;
            return Promise.reject(Error('Mock getter without a value'));
        }}};
    }}},()=>at,()=>active);
    await Promise.resolve();
    const feed=(name,values)=>{
        const obj={};
        ['FLH','FRH','RLH','RRH'].forEach((id,n)=>{obj['actualValue'+name+'Tyre'+id]=values[n];});
        h['statusTyre'+name](obj);
    };
    const units=(p,t)=>h.statusNewCurrentUnitsStatusExt({unitOfMeasurementAirPressure:p,unitOfMeasurementTemperature:t});
    const none=[null,null,null,null];
    data.poll();
    assert.equal(reads,2);
    feed('Pressure',[24,25,26,27]);
    assert.deepEqual(data.read().pressure,none);
    at=50;units('BAR','C');data.poll();assert.equal(reads,4);
    feed('Pressure',[24,25,26,27]);feed('Temperature',[58,61,63,66]);
    assert.deepEqual(data.read().pressure,[2.4,2.5,2.6,2.7]);
    assert.deepEqual(data.read().rubber,[18,21,23,26]);
    units('KPA','F');
    assert.deepEqual(data.read().pressure,none);
    assert.deepEqual(data.read().rubber,none);
    feed('Pressure',[2400,2500,65535,2700]);feed('Temperature',[72,108,65535,90]);
    assert.deepEqual(data.read().pressure,[2.4,2.5,null,2.7]);
    assert.deepEqual(data.read().rubber,[0,20,null,10]);
    h.statusSwitchDriveDynamicSport2({displayBoostPressure:127});
    h.statusSwitchDriveDynamicSport2({displayBoostPressure:93});
    assert.equal(data.read().boost,.93);assert.equal(data.read().peak,1.27);
    at+=26000;
    assert.deepEqual(data.read().pressure,none);assert.deepEqual(data.read().rubber,none);
    assert.equal(data.read().boost,null);assert.equal(data.read().peak,null);
    active=false;
    h.ExteriorTemperature({temperatureExterior:97});active=true;data.reset();
    assert.equal(data.read().ambient,8.5);at+=180001;assert.equal(data.read().ambient,null);
    console.log('PASS: TPMS unit timing, four positions, invalid fields, boost peak and expiry.');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
