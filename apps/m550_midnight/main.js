'use strict';
// Standard RHMI on the centre screen. Never put an independent graphics overlay there.
process.env.MGU_RENDERER='software';
const mgu=require('./kit/mgu');
const controller=require('./driver');
const translate=require('./korean');
mgu.run({
    background(bg) {
        // Retire the earlier layouts while keeping the current 2.4 settings.
        if (bg.settings.get('twinV2')===true) bg.settings.set('twinV2',false);
        if (bg.settings.get('mapConfirmed21')===true) bg.settings.set('mapConfirmed21',false);
        if (bg.settings.get('mapConfirmed22')===true) bg.settings.set('mapConfirmed22',false);
        if (bg.settings.get('mapConfirmed23')===true) bg.settings.set('mapConfirmed23',false);
        return bg.settings.get('twin24')===true || bg.settings.get('mapConfirmed24')===true ? controller(bg) : null;
    },
    start(ctx) {
        const d=ctx.background || controller(ctx);
        // Use the same preloaded Unicode bundle as the menu labels. Some
        // head units won't refresh a StringId after changing its contents.
        const field=ctx.ui.comp('STATUS');
        let revision=0;
        d.observe(msg=>{
            const id=++revision, row=translate.lookup(msg);
            const fallback=()=>id===revision ? ctx.ui.text('STATUS',translate(msg)) : null;
            const show=()=>row && field && typeof field.setValue==='function'
                ? field.setValue(0,'Text',row.id,'StringId') : fallback();
            Promise.resolve().then(show).catch(fallback).catch(()=>ctx.log.warn('Midnight: status unavailable'));
        });
        ctx.ui.onClick('SIDES',d.enableIntegrated);
        ctx.ui.onClick('PREVIEW',d.preview);
        ctx.ui.onClick('ENABLE',d.enable);
        ctx.ui.onClick('STOP',d.stop);
        ctx.ui.onFocus((n,on)=>{if(n==='MAIN'&&!on)d.leavePreview();});
        ctx.ui.onVisible((n,on)=>{if(n==='MAIN'){if(on)d.report();else d.leavePreview();}});
        require('./center').setup(ctx,d);
    }
});
