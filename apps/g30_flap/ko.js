'use strict';

// Both drawing paths look up the same fonts object in the app's own kit
// directory. Keep the shared kit sources and every other app untouched.
const zlib = require('zlib');
const data = require('./g30ko');

// Supply the settings sheet's built-in labels before kit/i18n loads the
// per-app locale object. No shared files or identifiers are rewritten.
function localize(locale) {
    locale.language = 'ko';
    locale.strings = Object.assign({}, locale.strings, {
        Settings: '설정', Back: '뒤로', Done: '완료', Close: '닫기',
        Version: '버전', Confirm: '확인', On: '켜짐', Off: '꺼짐'
    });
}

function install(fonts) {
    const original = fonts.get;
    if (original.g30ko === data.cacheKey) return;
    const faces = data.sizes.map((s) => Object.assign({}, s, {
        family: 'g30ko', cacheKey: data.cacheKey, alpha: null
    }));
    function get(name, size, text) {
        if (name !== 'g30ko' && !(text && /[가-힣]/.test(text))) {
            return original(name, size, text);
        }
        const index = faces.findIndex((f) => f.size >= size);
        const i = index < 0 ? faces.length - 1 : index;
        if (!faces[i].alpha) faces[i].alpha = zlib.inflateSync(Buffer.from(data.sizes[i].alpha, 'base64'));
        return faces[i];
    }
    get.g30ko = data.cacheKey;
    fonts.get = get;
}

module.exports = { install, localize };
