'use strict';
require('./ko').localize(require('./kit/locale.json'));
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { Canvas } = require('./kit/canvas');
const UI = require('./ui');
const { createSession } = require('./session');

mgu.run({
    background(ctx) { return createSession(ctx); },
    async start(ctx) {
        const session = ctx.background || createSession(ctx);
        const ui = ctx.ui;
        if (ctx.onPanic) ctx.onPanic(session.setPanic);
        const acts = {};
        [['open','OPEN'], ['close','CLOSED'], ['oem','OEM'], ['drive','DRIVE']].forEach(pair => {
            const id = 'BTN_' + pair[0].toUpperCase();
            acts[pair[0]] = () => session.press(pair[1]);
            if (ctx.hideButton) ctx.hideButton(id);
            ui.onClick(id, acts[pair[0]]);
        });
        const render = async () => {
            const cv = ctx.canvas(UI.W, UI.H) || new Canvas(UI.W, UI.H);
            UI.draw(cv, G, ctx.theme(), session.view(), acts);
            await ui.image('MAIN_GFX', cv);
        };
        const loop = ctx.loop('MAIN', 6, render);
        session.attach(() => ui.isVisible('MAIN') && ui.hasFocus('MAIN') &&
            !ui.isVisible('SETTINGS') && !(ctx.display && ctx.display.sheet), () => loop.kick());
        await render();
    },
});
