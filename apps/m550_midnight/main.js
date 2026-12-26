'use strict';
// Standard RHMI on the centre screen. Never put an independent graphics overlay there.
process.env.MGU_RENDERER='software';
const mgu=require('./kit/mgu');
const controller=require('./driver');
const messages={
    'Off - preview in P':'꺼짐 · P단에서 미리보기',
    'Enabled - waiting for READY':'자동 표시 켜짐 · 주행 준비 대기',
    'Checking P and speed':'P단 및 정지 상태 확인 중',
    'Checking map slot':'순정 지도 사용 여부 확인 중',
    'Needs READY and P':'주행 준비 상태와 P단이 필요합니다',
    'Needs confirmed P':'P단 및 정지 상태를 확인하세요',
    'Requires P at start':'P단에서만 시작할 수 있습니다',
    'Enable only in READY and P':'주행 준비 상태와 P단이 필요합니다',
    'Enable only at rest':'정차한 상태에서만 설정할 수 있습니다',
    'Finish preview in P first':'먼저 P단 미리보기를 끝까지 확인하세요',
    'Preview complete':'미리보기 완료 · 가려진 표시가 없는지 확인하세요',
    'Preview ended':'미리보기 종료',
    'Midnight welcome':'웰컴 애니메이션',
    'Preview - 15 s in P':'P단 미리보기 · 15초 후 종료',
    'Twin dials active':'계기판 표시 중',
    'Disabled - original display':'계기판 표시 및 자동 실행 꺼짐',
    'Disable live mode to preview':'표시 중지를 누른 후 미리보기를 실행하세요',
    'Colour saved':'계기판 색상 저장 완료',
    'Colour saved for next start':'색상 저장 완료',
    'Waiting for READY':'주행 준비 대기',
    'Reverse - stopped':'후진 감지 · 계기판 표시 중지',
    'Cluster warning or lock':'순정 경고 우선 · 계기판 표시 중지'
};
function translate(message) {
    if (Object.prototype.hasOwnProperty.call(messages,message)) return messages[message];
    if (/map|renderer|display|slot/i.test(message)) return '계기판 공간 미확인 · 중앙 화면 사용 가능';
    return message;
}
mgu.run({
    background(bg) {
        // Legacy panel enablement cannot activate the new map view.
        if (bg.settings.get('twinV2')===true) bg.settings.set('twinV2',false);
        return bg.settings.get('mapConfirmed21')===true ? controller(bg) : null;
    },
    start(ctx) {
        const d=ctx.background || controller(ctx);
        d.observe(msg=>Promise.resolve(ctx.ui.text('STATUS',translate(msg))).catch(()=>{}));
        ctx.ui.onClick('PREVIEW',d.preview);
        ctx.ui.onClick('ENABLE',d.enable);
        ctx.ui.onClick('STOP',d.stop);
        ctx.ui.onFocus((n,on)=>{if(n==='MAIN'&&!on)d.leavePreview();});
        ctx.ui.onVisible((n,on)=>{if(n==='MAIN'&&!on)d.leavePreview();});
        require('./center').setup(ctx,d);
    }
});
