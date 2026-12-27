'use strict';
// Offline only. Exercise the real kit software canvas, GPU command recorder,
// settings sheet and bitmap data. No app startup or diagnostic imports.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const app = path.resolve(__dirname, '../apps/g30_flap');
const runtime = path.resolve(__dirname, '../kit/runtime');
const ko = require(path.join(app, 'ko'));
ko.localize(require(path.join(runtime, 'locale.json')));
const {t} = require(path.join(runtime, 'i18n'));
const {theme, ids} = require(path.join(runtime, 'themes'));
const {Recorder, play, atlasById} = require(path.join(runtime, 'record'));
const {Canvas} = require(path.join(runtime, 'canvas'));
const G = require(path.join(runtime, 'gauges'));
const fonts = require(path.join(runtime, 'fonts'));
const spec = require(path.join(app, 'app.json'));
const {listSheet} = require(path.join(runtime, 'sheet'));
const orig = Module._load;
let UI;
try {
    // The builder copies the runtime under the app's own ./kit on the unit.
    Module._load = function (name, parent, main) {
        return orig(name === './kit/fonts' ? path.join(runtime, 'fonts') : name, parent, main);
    };
    UI = require(path.join(app, 'ui'));
} finally { Module._load = orig; }

const bank = (accepted, pct) => ({present:true, accepted, commandedPct:pct});
const successful = {
    real:true, armedSetting:true, running:true, busy:false, comm:'OK',
    requested:'OPEN', selected:'DRIVE', accepted:true, holdSeconds:5, holding:true,
    driveName:'스포츠 플러스', banks:[bank(true,10), bank(true,10)],
    wheel:{mode:'flap', text:'캔슬 3초 · 상시 열림 켜기 및 끄기'}
};
function frame(changes, id, own, extra, scale) {
    const v = Object.assign({}, successful, changes);
    const r = new Recorder(UI.W, UI.H, {textScale:scale || 1});
    r.own = own !== false;
    r.extra = extra || 0;
    const lines = [], calls = [];
    const act = {};
    ['open','close','oem','drive'].forEach((k) => { act[k] = () => calls.push(k); });
    const draw = r.text.bind(r);
    r.text = function(s,x,y,size,c,opt) {
        const value = opt && opt.literal ? String(s) : t(s);
        lines.push(value);
        const w = draw(s,x,y,size,c,opt);
        const left = x - w * (opt && opt.align === 'right' ? 1 : opt && opt.align === 'center' ? .5 : 0);
        assert(left >= 0 && left + w <= UI.W && y <= UI.H + r.extra && y >= size, 'outside ' + value);
        return w;
    };
    UI.draw(r,G,theme(id || 'm_tricolour'),v,act);
    assert.deepStrictEqual(calls, []);
    return {r, lines, calls};
}
function raster(r) { return play(r.words(), new Canvas(UI.W, UI.H + r.extra)); }

function test() {
    const corpus = fs.readdirSync(app).filter((f) => (f.endsWith('.js') && f !== 'g30ko.js') || f === 'app.json')
        .map((f) => fs.readFileSync(path.join(app, f),'utf8')).join('');
    const chars = new Set(corpus.match(/[가-힣·°–—…→℃×]/g));
    for (let i = 32; i < 127; ++i) chars.add(String.fromCharCode(i));
    assert.strictEqual(t('SETTINGS'), '설정');
    assert.strictEqual(t('Version 0.1.2'), '버전 0.1.2');
    assert.strictEqual(t('Back'), '뒤로');
    assert.strictEqual(t('Done'), '완료');
    const before = fonts.get;
    ko.install(fonts);
    assert.strictEqual(before, fonts.get, 'install once');
    assert.strictEqual(fonts.get('label', 20, 'DME').family, 'label');
    for (const size of [18, 50]) {
        const f = fonts.get('bold',size,'배기 플랩');
        assert.strictEqual(f.family, 'g30ko');
        assert.strictEqual(f.alpha.length, f.atlasW * f.atlasH);
        for (const ch of chars) {
            const g = f.glyphs[ch.codePointAt(0)];
            assert(g, 'Run g30-font.py for ' + ch);
            const [x,y,w,h] = g;
            assert(x >= 0 && y >= 0 && x+w <= f.atlasW && y+h <= f.atlasH);
            let ink = false;
            for (let i = y; i < y + h && !ink; i++) {
                for (let j = x; j < x+w; j++) if (f.alpha[i*f.atlasW+j]) ink = true;
            }
            assert(ink || ch === ' ', 'empty ' + ch);
        }
    }
    const good = frame();
    assert.deepStrictEqual(good.r.targets.map((x) => x.key), ['g30_OPEN','g30_CLOSED','g30_OEM','g30_DRIVE']);
    good.r.targets.forEach((x) => x.run());
    assert.deepStrictEqual(good.calls, ['open','close','oem','drive']);
    assert(good.lines.includes('양쪽 요청 수락'));
    assert(frame({programmeSaved:true}).lines.includes('상시 열림 켜짐 · 저장 확인'));
    assert(frame({programmeSaved:false}).lines.includes('설정 저장 미확인'));
    assert(!frame({programmeSaved:true,demo:true}).lines.includes('상시 열림 켜짐 · 저장 확인'));
    assert(good.lines.includes('명령값  10%'));
    assert(good.lines.includes('실제 플랩 위치는 확인할 수 없습니다'));
    assert(!good.lines.includes('열림'));
    assert.deepStrictEqual(frame({busy:true}).r.targets.map((x) => x.key), ['g30_OEM']);
    assert.deepStrictEqual(frame({armedSetting:false}).r.targets, []);
    assert.strictEqual(frame({armedSetting:false,demo:true,canManual:false}).r.targets.length, 4);
    assert.deepStrictEqual(frame({releasePending:true,armedSetting:false}).r.targets.map((x) => x.key), ['g30_OEM']);
    assert.deepStrictEqual(frame({canManual:false}).r.targets.map((x) => x.key), ['g30_OEM','g30_DRIVE']);
    assert.deepStrictEqual(frame({},'ice',false).r.targets, []);
    for (const id of ids()) for (const scale of [.75, 1.25]) {
        const q = frame({},id,true,100,scale);
        assert([...q.r.atlases].some((a) => atlasById(a).family === 'g30ko'));
    }
    const canvas = new Canvas(UI.W, UI.H);
    UI.draw(canvas, G, theme('amber'), successful);
    assert(canvas.d.some((x,i) => i % 4 === 0 && x > 200));
    assert(raster(good.r).d.some((x,i) => i % 4 === 0 && x > 200));
    for (const [delta, phrase] of [
        [{simulated:true, demo:true}, '모의 제어'],
        [{armedSetting:false}, '실제 제어 꺼짐'],
        [{blocked:true}, '제어 차단'],
        [{busy:true}, '응답 확인 중'],
        [{comm:'NONE'}, '차량 연결 없음'],
        [{comm:'ERROR'}, '차량 통신 오류'],
        [{banks:[bank(true,10),bank(false,null)], accepted:false}, '한쪽만 수락'],
        [{banks:[], accepted:null, running:false}, '시동 신호 대기'],
        [{lastRequest:'CLOSED'}, '응답 미확인'],
        [{releasePending:true, blocked:true}, '순정 복귀 미확인'],
        [{releasePending:true, checkingReturn:true, busy:true}, '순정 복귀 확인 중'],
        [{banks:[{present:true,released:true},{present:true,released:false}],releasePending:true,blocked:true}, '복귀 미확인'],
        [{banks:[{present:true,released:true},bank(false,null)],accepted:false}, '요청 실패 · 순정 복귀 요청'],
        [{requested:'OEM',banks:[{present:true,released:true},{present:true,released:true}]}, '양쪽 순정 요청 수락'],
        [{banks:[],accepted:false,error:'timeout'}, '요청 실패'],
        [{wheel:{mode:'learn',text:'버튼에서 손을 떼고 기다리세요'}, busy:true}, '버튼에서 손을 떼고 기다리세요']
    ]) {
        const q = frame(delta);
        assert(q.lines.includes(phrase), phrase);
        assert(!q.lines.includes('양쪽 요청 수락'), phrase);
    }
    const wait = {releasePending:true,waitingReturn:true,blocked:true};
    const reading = frame({...wait,busy:true}).lines;
    assert.deepStrictEqual(reading,frame(wait).lines);
    assert(reading.includes('자동 확인 대기'));
    assert(!reading.includes('순정 복귀 요청'));
    assert(!reading.includes('순정 복귀 확인 중'));
    const failed = frame({releasePending:true,banks:[
        {present:true,released:false,noReply:true},{present:true,released:false,refused:true}
    ]}).lines;
    assert(failed.includes('응답 없음') && failed.includes('수락 실패'));
    for (const [returnIssue,detail] of Object.entries({
        busy:'진단 통신 사용 중', transport:'통신 요청 거절', call:'통신 호출 오류',
        response:'응답 형식 오류', path:'기존 제어 방식 미확인', link:'연결 미확인',
        pending:'최종 응답 미확인', timeout:'응답 없음', refused:'제어기 거부'
    })) {
        const row = {present:true,released:false,returnIssue};
        const view = {banks:[row,row],releasePending:true,blocked:true};
        const lines = frame(view).lines;
        assert.strictEqual(lines.filter(x=>x===detail).length,2,detail);
        assert(lines.includes('자동 제어 중지') && lines.includes('순정 복귀 미확인'));
        assert(!frame({...view,comm:'NONE'}).lines.includes(detail));
        assert(!frame({...view,waitingReturn:true}).lines.includes(detail));
    }
    const settings = {schema:spec.settings, get:k => spec.settings.find((s) => s.key === k).default,
        display:k => { const s=spec.settings.find((a)=>a.key===k); return (s.options||[]).find((a)=>a[0]===s.default)[1]; }};
    const sheet = listSheet(settings, null, {version:spec.version});
    const sheetRec = new Recorder(UI.W,UI.H);
    sheet.draw(sheetRec,theme('ice'));
    sheet.choose();
    sheet.draw(sheetRec,theme('ice'));
    assert([...sheetRec.atlases].some((a) => atlasById(a).family === 'g30ko'));
    console.log('PASS G30 UI • CPU canvas, recorded GPU commands, Korean settings, ' + chars.size + ' glyphs per size, statuses and targets');
}

if (require.main === module) test();
module.exports = {frame,raster};
