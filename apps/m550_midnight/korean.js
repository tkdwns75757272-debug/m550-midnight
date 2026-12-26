'use strict';
// Display strings only. The controller, settings and renderer retain their original keys.
const messages={
    'No readiness signal':'01 · 차량 주행 준비 신호 미확인',
    'No selector signal':'02 · 변속기 P단 신호를 확인할 수 없습니다',
    'No current speed':'03 · 현재 속도 신호를 받지 못했습니다',
    'Missing master confirmation':'04 · 차량 경고 목록을 확인할 수 없습니다',
    'Missing menu confirmation':'05 · 계기판 경고 신호를 확인할 수 없습니다',
    'Checking renderer':'계기판 표시 서비스 연결 중',
    'Renderer not responding':'06 · 계기판 표시 서비스 응답 없음',
    'Panel status unavailable':'07 · 계기판 표시 영역 정보 미확인',
    'Panel unavailable':'08 · 계기판 표시 서비스 사용 불가',
    'Panel check failed':'09 · 계기판 표시 영역 확인 실패',
    'Panel in use or locked':'10 · 계기판이 사용 중이거나 잠겨 있습니다',
    'Panel ownership changed':'11 · 계기판 표시 권한 변경',
    'Unexpected panel layer':'12 · 계기판에 다른 표시가 감지됐습니다',
    'Checking panel':'양쪽 계기판 표시 영역 확인 중',
    'Integrated active':'통합 계기판 표시 중 · 자동 실행 켜짐',
    'Checking alerts':'차량 경고 확인 중 · 순정 화면 유지',
    'Check Control unavailable':'13 · 차량 경고 신호 미확인 · 순정 화면 유지',
    'Off - preview in P':'꺼짐 · 주행 준비 후 P단에서 켜세요',
    'Enabled - waiting for READY':'자동 실행 켜짐 · 주행 준비 대기 중',
    'Checking P and speed':'P단 및 정지 상태 확인 중',
    'Checking map slot':'소형 계기판 표시 영역 확인 중',
    'Needs READY and P':'주행 준비 후 P단에서 켜세요',
    'Needs confirmed P':'16 · P단 및 정지 상태를 확인하세요',
    'Requires P at start':'P단에서만 시작할 수 있습니다',
    'Enable only in READY and P':'15 · 주행 준비 상태가 아닙니다',
    'Enable only at rest':'정차한 상태에서만 설정할 수 있습니다',
    'Finish preview in P first':'P단에서 소형 계기판 미리보기를 먼저 마치세요',
    'Preview complete':'미리보기 완료 · 가려진 표시가 없는지 확인하세요',
    'Preview ended':'소형 계기판 미리보기 종료',
    'Midnight welcome':'웰컴 영상 재생 중',
    'Preview - 15 s in P':'소형 계기판 미리보기 · 15초 후 종료',
    'Twin dials active':'소형 계기판 표시 중',
    'Disabled - original display':'계기판 표시 및 자동 실행 꺼짐',
    'Disable live mode to preview':'표시를 중지한 후 미리보기를 실행하세요',
    'Colour saved':'계기판 색상을 변경했습니다',
    'Colour saved for next start':'계기판 색상 설정을 변경했습니다',
    'Waiting for READY':'주행 준비 대기 중',
    'Reverse - stopped':'후진 감지 · 순정 화면으로 전환',
    'Cluster warning or lock':'14 · 차량 경고 또는 표시 잠금 · 순정 화면 우선',
    'Signal changed':'차량 신호 변경 · 표시 중지',
    'Stopped - timing or signal':'통신 지연 또는 신호 이상 · 표시 중지',
    'Stopped - check gear signal':'변속기 신호 미확인 · 표시 중지',
    'Stopped - invalid speed':'속도 신호 이상 · 표시 중지',
    'Stopped - stale or missing signal':'차량 신호 지연 또는 끊김 · 표시 중지',
    'Stopped - vehicle signal lost':'차량 신호 끊김 · 표시 중지',
    'Missing vehicle interface':'차량 정보 연결 불가 · 표시 중지',
    'No READY, P or fresh speed':'주행 준비 상태와 P단, 속도를 확인하세요',
    'Panel signal lost':'계기판 신호 끊김 · 표시 중지',
    'Requires ID7 panel 1920x720':'1920×720 계기판이 필요합니다',
    'Requires ID7 map 1088x480':'1088×480 지도 영역이 필요합니다',
    'Panel not idle or unsupported':'계기판이 사용 중이거나 지원되지 않습니다',
    'Panel timeout':'계기판 응답 시간 초과 · 표시 중지',
    'Map timeout':'지도 영역 응답 시간 초과 · 표시 중지',
    'Panel slow':'계기판 응답 지연 · 표시 중지',
    'Display link slow':'화면 연결 지연 · 표시 중지',
    'Display disconnected':'화면 연결 끊김 · 표시 중지',
    'Renderer refused layer':'표시 요청이 거부되었습니다',
    'Welcome unavailable':'웰컴 영상을 불러올 수 없습니다',
    'Welcome texture rejected':'웰컴 영상 표시 실패'
};
// Assign prebuilt StringIds for fixed states. Dynamic renderer errors still
// use the runtime text API, after translation.
module.exports=function translate(key){
    if(Object.prototype.hasOwnProperty.call(messages,key))return messages[key];
    if(/^(?:Another app uses |Map hosted by |Panel hosted by )/.test(key))return '다른 앱이 표시 영역을 사용 중입니다';
    if(/in use or locked|busy|not idle/i.test(key))return '표시 영역이 사용 중이거나 잠겨 있습니다';
    if(/reconnected|released|ownership changed/i.test(key))return '표시 영역 변경 · 순정 화면으로 전환';
    if(/panel|display|renderer|layer|expiry|upload/i.test(key))return '계기판 표시 불가 · 순정 화면 유지';
    if(/map/i.test(key))return '지도 영역 미확인 · 소형 계기판 표시 중지';
    if(/speed|signal|gear/i.test(key))return '차량 신호 미확인 · 표시 중지';
    return '표시 상태를 확인할 수 없습니다';
};
module.exports.resources=Object.keys(messages).map((key,i)=>({
    key:key, id:'SID_M550_STATE_'+String(100+i), value:messages[key]
}));
module.exports.lookup=key=>module.exports.resources.find(row=>row.key===key);
