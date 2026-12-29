'use strict';
/**
 * G30 Flap — one screen for the requested mode and two independent replies.
 * An accepted request and a DME command percentage are not position feedback.
 * Keep the renderer strictly observational. Only an explicit button target
 * receives an action callback. Settings use the kit's native tab or HMI bar.
 */
require('./ko').install(require('./kit/fonts'));

const W = 1600, H = 520;
const REQUEST = { OPEN: '열림 요청', CLOSED: '닫힘 요청', OEM: '순정 제어 요청' };
const BUTTONS = [
    ['OPEN', '열기', 'open'], ['CLOSED', '닫기', 'close'],
    ['OEM', '순정', 'oem'], ['DRIVE', '상시 열림', 'drive']
];

function text(cv, s, x, y, size, color, max, align, font) {
    if (!s) return;
    const opts = { align: align || 'left', font: font || 'label', literal: true };
    let value = String(s);
    const w = cv.textWidth(value, size, opts);
    if (w > max) {
        size = Math.max(18, Math.floor(size * max / w));
        if (cv.textWidth(value, size, opts) > max) {
            while (value.length > 1 && cv.textWidth(value + '…', size, opts) > max) value = value.slice(0, -1);
            value += '…';
        }
    }
    cv.text(value, x, y, size, color, opts);
}

function demo(v) { return !v.releasePending && (v.demo || v.simulated); }
function disabled(v) { return !v.releasePending && !demo(v) && v.armedSetting === false; }
function previous(v) { return v.lastRequest && v.lastRequest !== v.requested; }

// A stale success must never survive a lost link, simulation or a new request.
function bankState(v, b) {
    if (demo(v)) return ['모의 제어', 'sim'];
    if (disabled(v)) return ['제어 꺼짐', 'idle'];
    if (v.comm === 'ERROR') return ['통신 오류', 'warn'];
    if (v.comm !== 'OK') return ['연결 없음', 'warn'];
    if (v.waitingReturn) return ['확인 대기', 'idle'];
    if (v.busy) return ['응답 대기 중', 'idle'];
    // A failed paired adjustment may have already returned one or both
    // banks to OEM control. Never keep the original green check in that case.
    if (b && b.present && b.released === false) {
        if (b.noReply) return ['응답 없음', 'warn'];
        if (b.refused) return ['수락 실패', 'warn'];
        return ['복귀 미확인', 'warn'];
    }
    if (b && b.conflict) return ['명령값 불일치', 'warn'];
    if (b && b.present && b.released === true && (v.releasePending || b.rollback || !previous(v))) {
        return ['순정 요청 수락', 'oem'];
    }
    if (v.blocked || v.releasePending) return ['제어 차단', 'warn'];
    if (!v.real || !b || !b.present) return ['연결 미확인', 'idle'];
    if (previous(v)) return ['응답 미확인', 'idle'];
    if (b.accepted === false) return ['수락 실패', 'warn'];
    if (b.accepted === true) return ['요청 수락', 'ok'];
    return [v.error || v.accepted === false ? '응답 미확인' : '요청 대기', 'idle'];
}

function message(v, states) {
    if (v.checkingReturn) return ['순정 복귀 확인 중', 'warn'];
    if (v.waitingNetwork) return ['두 제어기 연결 확인 중', 'idle'];
    if (v.releasePending && (v.error === 'storage' || v.error === 'conditions'))
        return ['자동 재개 중지', 'warn'];
    if (v.releasePending) return ['순정 복귀 미확인', 'warn'];
    if (demo(v)) return ['데모 · 차량 전송 안 함', 'sim'];
    if (disabled(v)) return ['실제 제어 꺼짐', 'idle'];
    if (v.comm === 'ERROR') return ['차량 통신 오류', 'warn'];
    if (v.comm !== 'OK') return ['차량 연결 없음', 'warn'];
    if (v.busy) return ['응답 확인 중', 'idle'];
    if (states.every(s => s[1] === 'oem') && v.banks.every(b => b.rollback))
        return ['양쪽 순정 요청 수락', 'oem'];
    if (v.blocked) return ['실제 제어가 차단됨', 'warn'];
    if (!v.real) return ['제어기 연결 미확인', 'warn'];
    if (previous(v)) return ['응답 미확인', 'idle'];
    if (states.some((s) => s[1] === 'oem')) {
        if (v.requested === 'OEM' && states.every((s) => s[1] === 'oem') && v.accepted === true && !v.error) {
            return ['양쪽 순정 요청 수락', 'oem'];
        }
        return ['요청 실패 · 순정 복귀 요청', 'warn'];
    }
    const n = states.filter((s) => s[1] === 'ok').length;
    if (n === 1) return ['한쪽만 수락', 'warn'];
    if (v.error || v.accepted === false || states.some((s) => s[1] === 'warn')) return ['요청 실패', 'warn'];
    if (n === 2 && v.accepted === true) return ['양쪽 요청 수락', 'ok'];
    if (v.running === false) return ['시동 신호 대기', 'idle'];
    return ['응답 미확인', 'idle'];
}

// Dual-ring status mark. The ring is deliberately not a valve position dial.
function statusMark(cv, G, x, y, color, state) {
    cv.circle(x, y, 52, G.withAlpha(color, 0.055));
    cv.arc(x, y, 50, 52, 0, 360, G.withAlpha(color, 0.26));
    cv.arc(x, y, 38, 41, 0, 360, color);
    if (state === 'ok' || state === 'oem') {
        cv.line(x - 17, y, x - 4, y + 13, 5, color);
        cv.line(x - 4, y + 13, x + 19, y - 13, 5, color);
    } else if (state === 'warn') {
        cv.line(x, y - 17, x, y + 3, 5, color);
        cv.circle(x, y + 14, 3.5, color);
    } else if (state === 'sim') {
        cv.roundRect(x - 18, y - 13, 36, 24, 3, color);
        cv.roundRect(x - 15, y - 10, 30, 18, 1, '#131a24');
        cv.line(x, y + 10, x, y + 17, 3, color);
        cv.line(x - 10, y + 17, x + 10, y + 17, 3, color);
    } else {
        for (let i = -1; i <= 1; i++) cv.circle(x + 13 * i, y, 3, color);
    }
}

const details = {
    busy:'진단 통신 사용 중', transport:'통신 요청 거절', call:'통신 호출 오류',
    response:'응답 형식 오류', path:'기존 제어 방식 미확인', link:'연결 미확인',
    pending:'최종 응답 미확인', timeout:'응답 없음', refused:'제어기 거부', conditions:'조건 변경'
};

function interrupted(v) {
    if (!v.failedStage || v.waitingReturn || v.checkingReturn || v.busy || !v.real || v.comm !== 'OK' || v.error === 'storage' ||
        !v.banks || v.banks.some(b => b.conflict)) return '';
    const bank = v.banks.findIndex(b => b.driveIssue);
    if (bank < 0 && !v.banks.some(b => b.rollback)) return '';
    const cause = bank < 0 ? '조건 변경' :
        'DME ' + (bank + 1) + ' ' + (details[v.banks[bank].driveIssue] || '요청 실패');
    return v.failedStage + ' 중단 · ' + cause +
        (v.releasePending ? ' · 복귀 미확인 · 연결 확인 후 순정 선택' :
            v.cleanBusy && v.selected === 'DRIVE' ? ' · 다음 시동 대기' : ' · 반복 중지');
}

function bank(cv, G, t, v, i, x, y, w, h, b, state, colors) {
    const cy = Math.round(y + h / 2), col = colors[state[1]];
    cv.card(x, y, w, h, 16, [[0, t.panelTop], [1, t.panelBottom]]);
    cv.strokeRoundRect(x, y, w, h, 16, 1.5, t.panelEdge);
    statusMark(cv, G, x + 94, cy, col, state[1]);
    cv.fillRect(x + 178, cy - 52, 1.5, 104, G.withAlpha(t.text, 0.14));
    const tx = x + 212, tw = w - 228;
    text(cv, 'DME ' + (i + 1), tx, cy - 36, 24, t.text, tw, 'left', 'bold');
    text(cv, state[0], tx, cy + 11, 37, col, tw);
    const pct = b && b.commandedPct;
    const valid = state[1] === 'ok' && Number.isFinite(pct) && pct >= 0 && pct <= 100;
    const detail = !v.busy && !v.waitingReturn && v.comm === 'OK' && v.releasePending &&
        b && b.present && b.released === false && details[b.returnIssue];
    text(cv, detail || '명령값  ' + (valid ? Math.round(pct) + '%' : '–'), tx, cy + 52, 24,
        detail ? t.text : colors.muted, tw);
}

function draw(cv, G, t, v, acts) {
    cv.clear(t.bg);
    const muted = G.mix(t.dim, t.text, 0.34);
    const colors = { warn: t.warn, sim: t.accent2, idle: muted, ok: '#68dfbb', oem: t.accent2, muted };
    const sim = demo(v);
    const pages = ['배기 플랩'];
    G.frame(cv, t, pages, 0, sim ? [{ text: '데모', color: t.warn }] : []);
    const bottom = G.pageBottom(cv) - (cv.own ? G.MARGIN : 8);
    const band = bottom - (cv.own ? 158 : 78);
    const top = G.TOP + 82, height = band - top - 18;
    const cy = Math.round(top + height / 2);
    const banks = v.banks || [];
    const states = [0, 1].map((i) => bankState(v, banks[i]));
    const msg = message(v, states);
    const follow = v.selected === 'DRIVE';

    // Driving mode, program selection and repeat interval are separate from DME replies.
    G.stripes(cv, t, 42, G.TOP + 34, 74);
    text(cv, v.driveName || '주행 모드 미확인', 136, G.TOP + 46, 29, t.text, 380);
    cv.fillRect(541, G.TOP + 21, 1.5, 31, t.tick);
    const saveError = v.programmeSaved === false;
    const programme = sim ? '데모 · 차량 전송 안 함' : !v.armedSetting ? '실제 제어 꺼짐' :
        follow && v.programmeSaved && v.armedSetting ? '상시 열림 켜짐 · 저장 확인' :
        follow ? '상시 열림 설정 켜짐' : '상시 열림 설정 꺼짐';
    text(cv, saveError ? '설정 저장 미확인' : programme, 568, G.TOP + 45, 25,
        saveError ? t.warn : follow ? t.accent2 : muted, 366);
    const engine = sim ? '데모 데이터' : v.running ? '엔진 작동 중' : '시동 신호 대기';
    text(cv, engine, 1228, G.TOP + 45, 24, muted, 315, 'right');
    cv.fillRect(1256, G.TOP + 21, 1.5, 31, t.tick);
    const repeat = v.holdSeconds > 0 && !sim && !disabled(v) && !v.blocked && v.real && v.comm === 'OK' && v.holding && !v.releasePending;
    const halted = !v.waitingReturn && !v.checkingReturn && (v.releasePending || !!v.failedStage);
    text(cv, halted ? '재요청 중지' : repeat ? v.holdSeconds + '초마다 재요청' :
        '재요청 ' + (v.holdSeconds ? '대기' : '꺼짐'), 1556, G.TOP + 45, 24, muted, 275, 'right');

    bank(cv, G, t, v, 0, 40, top, 504, height, banks[0], states[0], colors);
    bank(cv, G, t, v, 1, 1056, top, 504, height, banks[1], states[1], colors);
    const title = v.checkingReturn ? '순정 복귀 요청' : v.waitingNetwork ? '통신 복구 대기' : v.waitingReturn ? '자동 확인 대기' :
        halted ? '자동 제어 중지' : disabled(v) ? '제어 대기' : REQUEST[v.requested] || '요청 대기';
    text(cv, title, 800, cy - 19, 51, t.text, 486, 'center');
    text(cv, msg[0], 800, cy + 27, 29, colors[msg[1]], 482, 'center');
    text(cv, '실제 플랩 위치는 확인할 수 없습니다', 800, cy + 68, 22, muted, 484, 'center');

    // Preserve safety messages while a steering-wheel prompt is visible.
    cv.fillRect(42, band, 1516, 1, t.panelEdge);
    const note = v.note || {};
    let hint = note.text;
    if (!hint || hint === v.driveName) hint = follow ? '에코 프로에서는 순정 제어를 요청합니다' : '버튼으로 제어 방식을 선택하세요';
    if (v.releasePending && !note.warn) hint = '순정 제어로 돌아갔는지 확인되지 않았습니다';
    else if (v.error && !note.warn && !sim && msg[1] !== 'oem') hint = '제어 오류 · 차량 연결과 설정을 확인하세요';
    else if (disabled(v) && !note.warn) hint = '설정에서 실제 제어와 데모를 선택할 수 있습니다';
    else if (repeat && !note.warn && hint.indexOf('재전송') !== -1) hint = follow ? '에코 프로에서는 순정 제어를 요청합니다' : '수동 제어 · 주행 모드 연동 꺼짐';
    const warn = v.releasePending || note.warn || (v.error && !sim && msg[1] !== 'oem');
    text(cv, interrupted(v) || hint, 44, band + 47, 23, warn ? t.warn : muted, 724);
    cv.fillRect(799, band + 21, 1.5, 32, t.panelEdge);
    const wheel = v.wheel || {};
    text(cv, wheel.text || '캔슬 길게 누르기 꺼짐', 1556, band + 47, 23,
        wheel.mode === 'learn' ? t.warn : t.text, 724, 'right');

    // HMI-only layouts use the native lower bar. Fullscreen uses kit targets.
    if (cv.own) BUTTONS.forEach((b, i) => {
        const manual = b[0] === 'OPEN' || b[0] === 'CLOSED';
        const unavailable = disabled(v) || (b[0] !== 'OEM' && (v.busy || v.waitingNetwork || v.releasePending ||
            (!sim && (v.blocked || (manual && v.canManual === false)))));
        const selected = b[0] === v.selected && !unavailable;
        const opts = { key: 'g30_' + b[0], busy: !!unavailable };
        if (selected) { opts.color = t.crit; opts.primary = true; }
        G.button(cv, t, 40 + i * 386, bottom - 68, 362, 68, b[1], acts && acts[b[2]], opts);
    });
    return cv;
}

module.exports = { W, H, draw };
