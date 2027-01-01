/* ============================================================================
 * StreetBound - canvasButtons.js
 *
 * Shared, canvas-rendered gameplay buttons (replaces the old HTML buttons).
 *
 *  - ONE registry holds every contextual gameplay button: label, kind, screen
 *    position (in logical GAME_WIDTH x GAME_HEIGHT coordinates - the same
 *    stage the canvas uses, so letterboxing / resize / orientation just work).
 *  - ONE draw routine (CanvasUI.draw) paints them in a single visual style.
 *  - ONE input path (capture listeners on #gameContainer) hit-tests them for
 *    mouse, pen and touch, and keeps the joystick / canvas handlers from also
 *    reacting to a tap that landed on a button.
 *
 * Each button is a tiny DOM-compatible object ("facade"): gameplay code keeps
 * using the exact API it always used - btn.style.display = 'flex' / 'none',
 * btn.addEventListener('click' | 'pointerdown', fn), btn.click(),
 * btn.dispatchEvent(...), btn.innerText = '...' - so no button behaviour,
 * visibility rule, cooldown or shortcut had to change.
 *
 *  press   -> 'pointerdown' listeners run immediately
 *  release -> 'click' listeners run if the pointer is still on the button
 *
 * HUD LAYOUT (contextual buttons are NOT placed one by one any more):
 *  - ACTION ZONE (bottom-right, 3 permanent slots, the only buttons that may
 *    grey out): PUNCH | ENTER/EXIT | INTERACT. The slots are real canvas
 *    buttons that forward press/release to the existing facade of the
 *    interaction currently selected (jackBtn/exitBtn, punchBtn, and the ten
 *    location/job/house facades). The facades stay the source of truth for
 *    visibility and for every click handler; they are just never drawn alone.
 *  - SPECIAL ACTIONS column (below the money/clock card): SURRENDER, JOIN RACE,
 *    LEAVE HOME and TOW / LEAVE RACE (always last = bottom-most). Only
 *    buttons whose own conditions are met are shown.
 *  - VEHICLE CONTROLS bar (below the minimap, only while in a vehicle): SIREN.
 * ========================================================================== */

const CanvasUI = (function () {
    'use strict';

    // ------------------------------------------------------------------
    // Visual theme (single source of truth for every gameplay button)
    // ------------------------------------------------------------------
    const THEME = {
        radius: 12,
        iconSize: 54,          // square icon buttons
        pillH: 32,             // text buttons
        pillPadX: 16,
        pillMinW: 84,
        hitSlop: 6,            // extra touch tolerance around every button
        font: 'bold 12px Arial, Helvetica, sans-serif',
        iconFont: '24px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif',
        text: '#f2f4f7',
        textDim: '#aeb6bf',
        fill: 'rgba(16,18,24,0.74)',
        fillHover: 'rgba(36,40,50,0.84)',
        fillPressed: 'rgba(6,7,10,0.90)',
        border: 'rgba(255,255,255,0.26)',
        borderHover: 'rgba(255,255,255,0.50)',
        borderPressed: 'rgba(255,255,255,0.62)',
        highlight: 'rgba(255,255,255,0.10)',
        shadow: 'rgba(0,0,0,0.45)',
        variants: {
            // Meaningful states only: dangerous actions and race invitation.
            danger: { fill: 'rgba(54,16,16,0.80)', fillHover: 'rgba(74,22,22,0.86)', border: 'rgba(231,76,60,0.82)' },
            invite: { fill: 'rgba(50,42,10,0.80)', fillHover: 'rgba(70,58,14,0.86)', border: 'rgba(241,196,15,0.82)' },
            // Selected option / ON toggle (used by the Settings screen).
            selected: { fill: 'rgba(60,40,12,0.86)', fillHover: 'rgba(82,54,14,0.90)', border: 'rgba(242,163,58,0.92)' }
        }
    };

    const PRESSED_SCALE = 0.95;
    const SLOT_D = 52;                 // action-zone circle diameter (logical px)

    // ------------------------------------------------------------------
    // Text measuring (private offscreen context, independent of drawGame)
    // ------------------------------------------------------------------
    let measureCtx = null;
    const measureCache = new Map();
    function measure(text, font) {
        const key = font + '|' + text;
        let w = measureCache.get(key);
        if (w === undefined) {
            if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
            measureCtx.font = font;
            w = measureCtx.measureText(text).width;
            if (measureCache.size > 400) measureCache.clear();
            measureCache.set(key, w);
        }
        return w;
    }

    function wrapLines(text, font, maxW) {
        const out = [];
        String(text || '').split('\n').forEach(para => {
            const words = para.split(' ');
            let line = '';
            words.forEach(word => {
                const test = line ? line + ' ' + word : word;
                if (line && measure(test, font) > maxW) { out.push(line); line = word; }
                else line = test;
            });
            out.push(line);
        });
        return out;
    }

    // ------------------------------------------------------------------
    // Event helpers (DOM-compatible enough for the existing handlers)
    // ------------------------------------------------------------------
    function makeEvent(type, target, src) {
        return {
            type: type,
            target: target,
            currentTarget: target,
            pointerType: (src && src.pointerType) || 'mouse',
            clientX: src ? src.clientX : 0,
            clientY: src ? src.clientY : 0,
            isTrusted: false,
            defaultPrevented: false,
            preventDefault() { this.defaultPrevented = true; },
            stopPropagation() { },
            stopImmediatePropagation() { }
        };
    }

    function fire(target, type, ev) {
        const list = target.listeners[type];
        if (!list || !list.length) return;
        const e = ev || makeEvent(type, target, null);
        list.slice().forEach(fn => {
            try { fn.call(target, e); }
            catch (err) { console.error('[CanvasUI] ' + target.id + ' ' + type + ' handler failed:', err); }
        });
    }

    // ------------------------------------------------------------------
    // Button facade
    // ------------------------------------------------------------------
    const hudPanels = { special: null, vehicle: null };   // rects set by layoutHud()
    const registry = new Map();      // id -> button | dialog | text line
    const buttonOrder = [];          // standalone buttons, draw order
    const dialogs = [];              // modal-style panels (draw last)

    function baseFacade(id) {
        return {
            id: id,
            listeners: {},
            style: { display: 'none', visibility: '', pointerEvents: '', opacity: '' },
            addEventListener(type, fn) {
                (this.listeners[type] = this.listeners[type] || []).push(fn);
            },
            removeEventListener(type, fn) {
                const l = this.listeners[type];
                if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); }
            }
        };
    }

    // Is the whole gameplay UI allowed to exist right now?
    function uiGateOpen(btn) {
        if (typeof startup !== 'undefined' && startup && startup.stage !== 'done') return false;
        if (typeof cityMontageActive !== 'undefined' && cityMontageActive) return false;
        if (btn && btn.hideInCutscene && gameStage.classList.contains('opening-cutscene')) return false;
        return true;
    }

    function createButton(id, opts) {
        opts = opts || {};
        const b = baseFacade(id);
        b.isCanvasButton = true;
        b.kind = opts.kind || 'text';          // 'icon' | 'text' | 'swatch'
        b.label = opts.label || '';
        b.keyHint = opts.key || '';            // keyboard shortcut shown on the button, e.g. 'Z' -> "SURRENDER [Z]"
        b.place = opts.place || null;          // (w, h) -> {x, y}
        b.variant = opts.variant || 'default'; // 'default' | 'danger' | 'invite'
        b.variantWhen = opts.variantWhen || null; // optional (btn) => variant name
        b.accent = null;                       // optional thin state colour (siren)
        b.dimmed = false;                      // visual only - still clickable
        b.dimWhen = null;                      // optional () => boolean for the above
        b.disabled = false;                    // visual + not clickable
        b.hideInCutscene = !!opts.hideInCutscene;
        b.group = opts.group || null;          // 'slot' | 'special' | 'vehicle' | 'interact' | 'enterExit' | 'punch'
        b.fontOverride = opts.font || null;    // compact text buttons
        b.padX = opts.padX;                    // overrides THEME.pillPadX
        b.minW = opts.minW;                    // overrides THEME.pillMinW
        b.fixedW = opts.fixedW || 0;
        b.fixedH = opts.h || 0;
        b.ownHitSlop = opts.hitSlop;           // overrides THEME.hitSlop
        b.visibleWhen = opts.visibleWhen || null;
        b.circle = !!opts.circle;              // circular hit area (action zone)
        b.virtual = !!opts.virtual;            // logic-only facade: presented by an action slot, never drawn/hit itself
        b._fade = 1;                           // layout fade-in multiplier
        b.parent = opts.parent || null;        // owning dialog, if any
        if (b.parent) b.style.display = '';    // dialog children follow their dialog's display
        b._rect = null;                        // set by dialog layout for children
        b._pressId = null;
        b._pressInside = false;

        Object.defineProperties(b, {
            innerText: { get() { return this.label; }, set(v) { this.label = String(v); } },
            textContent: { get() { return this.label; }, set(v) { this.label = String(v); } },
            innerHTML: { get() { return this.label; }, set(v) { this.label = String(v).replace(/<[^>]*>/g, ''); } },
            isVisible: {
                get() {
                    if (this.style.display === 'none' || this.style.visibility === 'hidden') return false;
                    if (this.parent && !this.parent.isVisible) return false;
                    if (this.visibleWhen && !this.visibleWhen()) return false;
                    return uiGateOpen(this);
                }
            },
            offsetParent: { get() { return this.isVisible ? gameStage : null; } },
            offsetLeft: { get() { return Math.round(this.rect().x); } },
            offsetTop: { get() { return Math.round(this.rect().y); } },
            offsetWidth: { get() { return Math.round(this.rect().w); } },
            offsetHeight: { get() { return Math.round(this.rect().h); } }
        });

        // Label as drawn: the live label (gameplay code changes it) + the fixed key hint.
        b.shownLabel = function () {
            return this.kind === 'text' && this.keyHint ? this.label + ' [' + this.keyHint + ']' : this.label;
        };

        b.size = function () {
            if (this.kind === 'icon') return { w: THEME.iconSize, h: THEME.iconSize };
            if (this.kind === 'action') return { w: SLOT_D, h: SLOT_D };
            if (this.kind === 'badge') return { w: 18, h: 18 };
            const font = this.fontOverride || THEME.font;
            const padX = this.padX !== undefined ? this.padX : THEME.pillPadX;
            const minW = this.minW !== undefined ? this.minW : THEME.pillMinW;
            const tw = measure(this.shownLabel(), font);
            return {
                w: this.fixedW || Math.max(minW, Math.ceil(tw) + padX * 2),
                h: this.fixedH || THEME.pillH
            };
        };

        // Where the registry puts this button (before overlap resolution).
        b.baseRect = function () {
            if (this._rect) return this._rect;                 // laid out by its dialog
            const s = this.size();
            const p = this.place ? this.place(s.w, s.h) : { x: 0, y: 0 };
            return { x: p.x, y: p.y, w: s.w, h: s.h };
        };

        // Actual rectangle: base position, nudged up only if it would cover
        // another visible button (see resolveOverlaps).
        b.rect = function () {
            const r = this.baseRect();
            return this._dy ? { x: r.x, y: r.y + this._dy, w: r.w, h: r.h } : r;
        };
        b._dy = 0;

        b.getBoundingClientRect = function () {
            const r = this.rect();
            const sr = gameStage.getBoundingClientRect();
            const k = sr.width / GAME_WIDTH || 1;
            return {
                left: sr.left + r.x * k, top: sr.top + r.y * k,
                right: sr.left + (r.x + r.w) * k, bottom: sr.top + (r.y + r.h) * k,
                width: r.w * k, height: r.h * k, x: sr.left + r.x * k, y: sr.top + r.y * k
            };
        };

        b.dispatchEvent = function (ev) {
            if (ev && ev.type) fire(this, ev.type, ev);
            return true;
        };
        b.click = function () { fire(this, 'click', makeEvent('click', this, null)); };

        registry.set(id, b);
        if (!b.parent) buttonOrder.push(b);
        return b;
    }

    // ------------------------------------------------------------------
    // Dialog (confirm panels). Same visual language, buttons are facades.
    // ------------------------------------------------------------------
    function createDialog(id, cfg) {
        const d = baseFacade(id);
        d.isCanvasDialog = true;
        d.cfg = cfg;
        d.texts = {};
        d.buttons = [];
        d.swatchBtn = null;
        d._box = null;
        d.hideInCutscene = !!cfg.hideInCutscene;

        Object.defineProperty(d, 'isVisible', {
            get() { return this.style.display !== 'none' && this.style.visibility !== 'hidden' && uiGateOpen(this); }
        });

        (cfg.lines || []).forEach(line => {
            const t = baseFacade(line.id);
            t.isCanvasText = true;
            t.text = line.text || '';
            t.font = line.font;
            t.color = line.color || THEME.text;
            Object.defineProperties(t, {
                innerText: { get() { return this.text; }, set(v) { this.text = String(v); } },
                textContent: { get() { return this.text; }, set(v) { this.text = String(v); } }
            });
            d.texts[line.id] = t;
            registry.set(line.id, t);
        });

        (cfg.buttons || []).forEach(bc => {
            const b = createButton(bc.id, { kind: 'text', label: bc.label, variant: bc.variant, parent: d, key: bc.key });
            d.buttons.push(b);
        });

        if (cfg.swatch) {
            const sw = createButton(cfg.swatch.id, { kind: 'swatch', label: '', parent: d, key: cfg.swatch.key });
            d.swatchBtn = sw;
        }

        // Compute panel + children rectangles (logical coordinates).
        d.layout = function () {
            const c = this.cfg;
            const padX = 16, padY = 14, gap = 8, btnH = THEME.pillH;
            const panelW = c.width || 260;
            const innerW = panelW - padX * 2;
            const rows = [];
            let h = padY;

            if (c.title) {
                rows.push({ type: 'title', text: c.title, y: h, h: 20 });
                h += 20 + gap;
            }
            (c.lines || []).forEach(line => {
                const t = this.texts[line.id];
                const lh = line.lineHeight || 16;
                const wrapped = wrapLines(t.text, t.font, innerW);
                rows.push({ type: 'text', t: t, lines: wrapped, lh: lh, y: h, h: wrapped.length * lh });
                h += wrapped.length * lh + (line.gap === undefined ? gap : line.gap);
            });
            if (this.swatchBtn) {
                rows.push({ type: 'swatch', y: h, h: 26 });
                h += 26 + gap;
            }
            const btnY = h + 2;
            h = btnY + btnH + padY;

            const panelH = h;
            const px = Math.round((GAME_WIDTH - panelW) / 2);
            let py = Math.round(GAME_HEIGHT * (c.centerYPct || 0.5) - panelH / 2);
            py = Math.max(8, Math.min(GAME_HEIGHT - panelH - 8, py));

            // Children
            const n = this.buttons.length;
            const bGap = 10;
            const bw = Math.min(150, Math.floor((innerW - bGap * (n - 1)) / Math.max(1, n)));
            const totalBW = bw * n + bGap * (n - 1);
            let bx = px + (panelW - totalBW) / 2;
            this.buttons.forEach(b => {
                b._rect = { x: Math.round(bx), y: py + btnY, w: bw, h: btnH };
                bx += bw + bGap;
            });
            rows.forEach(r => {
                if (r.type === 'swatch') {
                    const sw = this.swatchBtn;
                    sw._rect = { x: px + panelW - padX - 56, y: py + r.y, w: 56, h: 26 };
                }
            });

            this._box = { x: px, y: py, w: panelW, h: panelH, rows: rows, padX: padX };
            return this._box;
        };

        registry.set(id, d);
        dialogs.push(d);
        return d;
    }

    // ------------------------------------------------------------------
    // Drawing
    // ------------------------------------------------------------------
    function rr(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.arcTo(x + w, y, x + w, y + r, r);
        ctx.lineTo(x + w, y + h - r);
        ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
        ctx.lineTo(x + r, y + h);
        ctx.arcTo(x, y + h, x, y + h - r, r);
        ctx.lineTo(x, y + r);
        ctx.arcTo(x, y, x + r, y, r);
        ctx.closePath();
    }

    function drawPanelChrome(ctx, x, y, w, h, radius, fill, stroke, lineW) {
        ctx.save();
        ctx.shadowColor = THEME.shadow;
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 2;
        rr(ctx, x, y, w, h, radius);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.restore();

        // Border + faint top highlight (no glow).
        rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, radius);
        ctx.lineWidth = lineW;
        ctx.strokeStyle = stroke;
        ctx.stroke();

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(x + radius, y + 1.5);
        ctx.lineTo(x + w - radius, y + 1.5);
        ctx.lineWidth = 1;
        ctx.strokeStyle = THEME.highlight;
        ctx.stroke();
        ctx.restore();
    }

    function buttonAlpha(b) {
        let a = 1;
        const o = parseFloat(b.style.opacity);
        if (!isNaN(o)) a = Math.max(0, Math.min(1, o));
        if (b.disabled) a *= 0.45;
        else if (b.dimmed) a *= 0.5;
        a *= b._fade;
        return a;
    }

    // Small key cap ("Q", "Tab") whose RIGHT edge is at rx, vertically centred on cy.
    function drawKeycap(ctx, text, rx, cy, alpha) {
        if (!text) return;
        ctx.save();
        ctx.globalAlpha = alpha === undefined ? 1 : alpha;
        ctx.shadowColor = 'transparent';
        ctx.font = 'bold 10px Arial, Helvetica, sans-serif';
        const w = Math.max(16, Math.ceil(measure(text, ctx.font)) + 10), h = 16;
        rr(ctx, rx - w, cy - h / 2, w, h, 4);
        ctx.fillStyle = 'rgba(0,0,0,0.70)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255,255,255,0.70)';
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, rx - w / 2, cy + 0.5);
        ctx.restore();
    }

    // Action-zone slot: round, always drawn; greyed out when unavailable.
    function drawSlot(ctx, b, state) {
        const r = b.rect();
        const on = !b.disabled;
        const pressed = on && state === 'pressed';
        const hover = on && state === 'hover';
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        const rad = r.w / 2 * (pressed ? PRESSED_SCALE : 1);

        ctx.save();
        ctx.globalAlpha = on ? 1 : 0.42;
        ctx.shadowColor = THEME.shadow;
        ctx.shadowBlur = on ? 8 : 4;
        ctx.shadowOffsetY = 2;
        ctx.beginPath();
        ctx.arc(cx, cy + (pressed ? 1 : 0), rad, 0, Math.PI * 2);
        ctx.fillStyle = pressed ? THEME.fillPressed : (hover ? THEME.fillHover : (on ? THEME.fill : 'rgba(22,24,30,0.70)'));
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.lineWidth = on ? 1.8 : 1.2;
        ctx.strokeStyle = on ? (hover || pressed ? THEME.borderPressed : 'rgba(255,255,255,0.55)') : 'rgba(255,255,255,0.22)';
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = 'rgba(0,0,0,0.7)';
        ctx.shadowBlur = 2;
        ctx.shadowOffsetY = 1;
        ctx.font = '20px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
        ctx.fillStyle = THEME.text;
        ctx.fillText(b.slotIcon || '', cx, cy - 6);
        ctx.font = 'bold 8px Arial, Helvetica, sans-serif';
        try { ctx.letterSpacing = '0.4px'; } catch (e) { }
        ctx.fillStyle = on ? THEME.text : THEME.textDim;
        ctx.fillText(b.slotLabel || '', cx, cy + 14);
        try { ctx.letterSpacing = '0px'; } catch (e) { }
        ctx.restore();
        drawKeycap(ctx, b.keyHint, cx - r.w / 2 - 4, cy, on ? 0.95 : 0.5);   // key cap on the left of the circle
    }

    // Small count badge on INTERACT when several interactions are in range.
    function drawBadge(ctx, b, state) {
        const r = b.rect();
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r.w / 2, 0, Math.PI * 2);
        ctx.fillStyle = state === 'pressed' ? '#c89b0a' : '#f1c40f';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = 'rgba(0,0,0,0.55)';
        ctx.stroke();
        ctx.fillStyle = '#111';
        ctx.font = 'bold 11px Arial, Helvetica, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.label, cx, cy + 0.5);
        ctx.restore();
        drawKeycap(ctx, b.keyHint, cx - r.w / 2 - 3, cy, 0.95);
    }

    function drawButton(ctx, b, state) {
        if (b.kind === 'action') return drawSlot(ctx, b, state);
        if (b.kind === 'badge') return drawBadge(ctx, b, state);
        const r = b.rect();
        const alpha = buttonAlpha(b);
        if (alpha <= 0) return;

        const vName = b.variantWhen ? b.variantWhen(b) : b.variant;
        const v = THEME.variants[vName] || null;
        const pressed = state === 'pressed';
        const hover = state === 'hover';

        let fill = v ? (hover ? v.fillHover : v.fill) : (hover ? THEME.fillHover : THEME.fill);
        let stroke = v ? v.border : (hover ? THEME.borderHover : THEME.border);
        if (pressed) {
            fill = THEME.fillPressed;
            stroke = v ? v.border : THEME.borderPressed;
        }
        if (b.accent && !v) stroke = b.accent;

        ctx.save();
        ctx.globalAlpha = alpha;

        let x = r.x, y = r.y, w = r.w, h = r.h;
        if (pressed) {
            const dw = w * (1 - PRESSED_SCALE), dh = h * (1 - PRESSED_SCALE);
            x += dw / 2; y += dh / 2 + 1; w -= dw; h -= dh;
        }

        drawPanelChrome(ctx, x, y, w, h, Math.min(THEME.radius, h / 2), fill, stroke, pressed || hover ? 1.8 : 1.5);

        ctx.shadowColor = 'rgba(0,0,0,0.7)';
        ctx.shadowBlur = 2;
        ctx.shadowOffsetY = 1;
        ctx.fillStyle = THEME.text;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        if (b.kind === 'icon') {
            ctx.font = THEME.iconFont;
            ctx.fillText(b.label, x + w / 2, y + h / 2 + 1);
        } else if (b.kind === 'swatch') {
            ctx.shadowColor = 'transparent';
            const ci = document.getElementById('carColorPicker');
            rr(ctx, x + 5, y + 5, w - 10, h - 10, 6);
            ctx.fillStyle = (ci && ci.value) || '#ffffff';
            ctx.fill();
            ctx.lineWidth = 1;
            ctx.strokeStyle = 'rgba(255,255,255,0.55)';
            ctx.stroke();
        } else {
            const text = b.shownLabel ? b.shownLabel() : b.label;
            let fnt = b.fontOverride || THEME.font;
            const needW = measure(text, fnt) + text.length * 0.6;
            if (needW > w - 8) {                       // never let "LABEL [KEY]" overflow its button
                const mm = /(\d+(?:\.\d+)?)px/.exec(fnt);
                if (mm) fnt = fnt.replace(mm[0], Math.max(8, parseFloat(mm[1]) * (w - 8) / needW).toFixed(1) + 'px');
            }
            ctx.font = fnt;
            try { ctx.letterSpacing = '0.6px'; } catch (e) { }
            ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
            try { ctx.letterSpacing = '0px'; } catch (e) { }
        }
        ctx.restore();
    }

    function drawDialog(ctx, d, hoverBtn) {
        const box = d.layout();
        const c = d.cfg;
        ctx.save();
        ctx.globalAlpha = 1;
        // Soft scrim so the panel reads against bright daytime scenes.
        drawPanelChrome(ctx, box.x, box.y, box.w, box.h, 14,
            'rgba(12,14,20,0.90)', 'rgba(255,255,255,0.30)', 1.5);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.shadowColor = 'rgba(0,0,0,0.6)';
        ctx.shadowBlur = 2;
        ctx.shadowOffsetY = 1;

        box.rows.forEach(r => {
            if (r.type === 'title') {
                ctx.font = 'bold 15px Arial, Helvetica, sans-serif';
                ctx.fillStyle = THEME.text;
                ctx.fillText(r.text, box.x + box.w / 2, box.y + r.y + 2);
            } else if (r.type === 'text') {
                ctx.font = r.t.font;
                ctx.fillStyle = r.t.color;
                r.lines.forEach((ln, i) => {
                    ctx.fillText(ln, box.x + box.w / 2, box.y + r.y + i * r.lh);
                });
            } else if (r.type === 'swatch') {
                ctx.font = 'bold 11px Arial, Helvetica, sans-serif';
                ctx.fillStyle = THEME.textDim;
                ctx.textAlign = 'left';
                ctx.textBaseline = 'middle';
                ctx.fillText((c.swatch.label || 'PAINT COLOR') + (c.swatch.key ? ' [' + c.swatch.key + ']' : ''), box.x + box.padX, box.y + r.y + r.h / 2);
                ctx.textAlign = 'center';
                ctx.textBaseline = 'top';
            }
        });
        ctx.restore();

        const kids = d.buttons.concat(d.swatchBtn ? [d.swatchBtn] : []);
        kids.forEach(b => drawButton(ctx, b, stateOf(b, hoverBtn)));
    }

    // ------------------------------------------------------------------
    // Input state
    // ------------------------------------------------------------------
    let mouse = null;                 // last mouse/pen logical position (hover)
    const presses = new Map();        // pointerId -> button
    const blockedTouches = new Set(); // touch identifiers that started on a button/panel

    function stateOf(b, hoverBtn) {
        if (b._pressId !== null && b._pressInside) return 'pressed';
        if (hoverBtn === b) return 'hover';
        return 'normal';
    }

    function canPress(b) {
        if (b.virtual) return false;
        if (!b.isVisible || b.disabled) return false;
        if (b.style.pointerEvents === 'none') return false;
        const o = parseFloat(b.style.opacity);
        if (!isNaN(o) && o <= 0) return false;
        return true;
    }

    function inRect(r, x, y, slop) {
        return x >= r.x - slop && x <= r.x + r.w + slop && y >= r.y - slop && y <= r.y + r.h + slop;
    }

    // Button hit area: circles for the action zone, otherwise the rectangle
    // plus the button's own touch tolerance.
    function hitsBtn(b, x, y) {
        const r = b.rect();
        const slop = b.ownHitSlop !== undefined ? b.ownHitSlop : THEME.hitSlop;
        if (b.circle) {
            const dx = x - (r.x + r.w / 2), dy = y - (r.y + r.h / 2);
            const rad = r.w / 2 + slop;
            return dx * dx + dy * dy <= rad * rad;
        }
        return inRect(r, x, y, slop);
    }

    // Returns the pressable button under (x, y), or {swallow:true} for a dialog
    // panel background, or null. Topmost first: dialogs, then reverse draw order.
    function hitTest(x, y) {
        for (let i = dialogs.length - 1; i >= 0; i--) {
            const d = dialogs[i];
            if (!d.isVisible) continue;
            const box = d.layout();
            const kids = d.buttons.concat(d.swatchBtn ? [d.swatchBtn] : []);
            for (let k = kids.length - 1; k >= 0; k--) {
                const b = kids[k];
                if (canPress(b) && inRect(b.rect(), x, y, 3)) return { btn: b };
            }
            if (inRect(box, x, y, 0)) return { swallow: true };
        }
        for (let i = buttonOrder.length - 1; i >= 0; i--) {
            const b = buttonOrder[i];
            if (b.group === 'slot' && b.isVisible && b.disabled && hitsBtn(b, x, y)) {
                return { swallow: true };       // greyed slot: absorb the tap, do nothing
            }
            if (canPress(b) && hitsBtn(b, x, y)) return { btn: b };
        }
        // Shared HUD panels absorb taps on their padding (no joystick start).
        if (uiGateOpen(null)) {
            for (const k in hudPanels) {
                const p = hudPanels[k];
                if (p && inRect(p, x, y, 0)) return { swallow: true };
            }
        }
        return null;
    }

    function toLogical(e) {
        return clientToLogical(e.clientX, e.clientY);
    }

    function onPointerDown(e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const p = toLogical(e);
        if (e.pointerType === 'mouse' || e.pointerType === 'pen') mouse = p;
        const hit = hitTest(p.x, p.y);
        if (!hit) return;

        // The tap belongs to the UI: nothing underneath (map tap, nav arrow,
        // minimap, phone swipe, title screen) may also react to it.
        e.stopPropagation();
        if (!hit.btn) return;

        const b = hit.btn;
        b._pressId = e.pointerId;
        b._pressInside = true;
        presses.set(e.pointerId, b);
        try { gameStage.setPointerCapture(e.pointerId); } catch (err) { }
        fire(b, 'pointerdown', e);
    }

    function onPointerMove(e) {
        const p = toLogical(e);
        if (e.pointerType === 'mouse' || e.pointerType === 'pen') mouse = p;
        const b = presses.get(e.pointerId);
        if (b) b._pressInside = hitsBtn(b, p.x, p.y);
    }

    function endPress(e, activate) {
        const b = presses.get(e.pointerId);
        if (!b) return false;
        presses.delete(e.pointerId);
        const inside = b._pressInside;
        b._pressId = null;
        b._pressInside = false;
        try { gameStage.releasePointerCapture(e.pointerId); } catch (err) { }
        if (activate && inside && canPress(b)) fire(b, 'click', e);
        return true;
    }

    // Drop every in-flight press and release pointer capture. Required when
    // pause / title screens take over: otherwise a HUD button that still
    // holds capture retargets all later events to gameStage, and the
    // Settings / Credits screens (which used to require e.target === canvas)
    // never see the BACK button press after QUIT TO MAIN MENU.
    function cancelAllPresses() {
        presses.forEach((b, id) => {
            b._pressId = null;
            b._pressInside = false;
            try { gameStage.releasePointerCapture(id); } catch (err) { }
        });
        presses.clear();
        blockedTouches.clear();
    }

    function onPointerUp(e) {
        if (endPress(e, true)) e.stopPropagation();
    }

    function onPointerCancel(e) {
        endPress(e, false);
    }

    function onPointerLeave(e) {
        if (e.pointerType === 'mouse' || e.pointerType === 'pen') mouse = null;
    }

    // Touch events are separate from pointer events: block the joystick and
    // the canvas swipe tracker for touches that begin on a button or panel.
    function onTouchStart(e) {
        for (let i = 0; i < e.changedTouches.length; i++) {
            const t = e.changedTouches[i];
            const p = clientToLogical(t.clientX, t.clientY);
            if (hitTest(p.x, p.y)) {
                blockedTouches.add(t.identifier);
                e.stopPropagation();
                if (e.cancelable) e.preventDefault();
            }
        }
    }

    function onTouchEnd(e) {
        let any = false;
        for (let i = 0; i < e.changedTouches.length; i++) {
            if (blockedTouches.delete(e.changedTouches[i].identifier)) any = true;
        }
        if (any) e.stopPropagation();
    }

    function installInput() {
        const cap = { capture: true, passive: false };
        gameStage.addEventListener('pointerdown', onPointerDown, cap);
        gameStage.addEventListener('pointermove', onPointerMove, cap);
        gameStage.addEventListener('pointerup', onPointerUp, cap);
        gameStage.addEventListener('pointercancel', onPointerCancel, cap);
        gameStage.addEventListener('pointerleave', onPointerLeave, cap);
        gameStage.addEventListener('touchstart', onTouchStart, cap);
        gameStage.addEventListener('touchend', onTouchEnd, cap);
        gameStage.addEventListener('touchcancel', onTouchEnd, cap);
    }

    // ------------------------------------------------------------------
    // Overlap resolution: buttons keep their registry position unless two
    // visible buttons would cover each other; then the later one is stacked
    // directly above (never changes which button exists or what it does).
    // ------------------------------------------------------------------
    const STACK_GAP = 6;
    function resolveOverlaps() {
        const placed = [];
        for (let i = 0; i < buttonOrder.length; i++) {
            const b = buttonOrder[i];
            b._dy = 0;
            if (b.group) continue;               // laid out by layoutHud()
            if (!b.isVisible) continue;
            const base = b.baseRect();
            let y = base.y;
            for (let pass = 0; pass < 6; pass++) {
                let moved = false;
                for (let k = 0; k < placed.length; k++) {
                    const o = placed[k];
                    const overlap = base.x < o.x + o.w + 2 && base.x + base.w + 2 > o.x &&
                                    y < o.y + o.h + STACK_GAP && y + base.h + STACK_GAP > o.y;
                    if (overlap) { y = o.y - STACK_GAP - base.h; moved = true; }
                }
                if (!moved) break;
            }
            b._dy = y - base.y;
            placed.push({ x: base.x, y: y, w: base.w, h: base.h });
        }
    }

    // ------------------------------------------------------------------
    // HUD layout: action zone, special-actions column, vehicle bar
    // ------------------------------------------------------------------
    const W = GAME_WIDTH, H = GAME_HEIGHT;

    // Action-zone circle centres (controller-style triangle, bottom-right).
    const SLOT_POS = {
        actionPunch:     { x: W - 85, y: 234 },
        actionEnterExit: { x: W - 33, y: 283 },
        actionInteract:  { x: W - 89, y: 325 }
    };

    // Every contextual location / job / house interaction. Order = priority
    // when several appear in the same frame (same order the F key always used).
    const INTERACT_IDS = [
        'taxiBtn', 'blackMarketBtn', 'restaurantBtn', 'truckBtn', 'repairGarageBtn',
        'enterDealerBtn', 'exitDealerBtn', 'enterHomeBtn', 'sleepBtn', 'exitHomeBtn',
        'walletBtn'
    ];
    const INTERACT_INFO = {
        taxiBtn:         { icon: '🚕', label: 'TAXI' },
        blackMarketBtn:  { icon: '💸', label: 'MARKET' },
        restaurantBtn:   { icon: '🍔', label: 'EAT' },
        truckBtn:        { icon: '🚚', label: 'CARGO' },
        repairGarageBtn: { icon: '🔧', label: 'REPAIR' },
        enterDealerBtn:  { icon: '🏢', label: 'DEALER' },
        exitDealerBtn:   { icon: '🚪', label: 'EXIT' },
        enterHomeBtn:    { icon: '🏠', label: 'HOME' },
        sleepBtn:        { icon: '🛌', label: 'SLEEP' },
        exitHomeBtn:     { icon: '🚪', label: 'EXIT' },
        walletBtn:       { icon: '👛', label: 'WALLET' }
    };

    // Top -> bottom. TOW / LEAVE RACE is deliberately LAST: it is always the
    // bottom-most button of the column whenever it is visible.
    const SPECIAL_IDS = ['surrenderBtn', 'raceJoinButton', 'leaveHomeBtn', 'towTruckBtn'];
    const VEHICLE_IDS = ['sirenBtn'];     // future: horn, indicators, lights...

    const COL = { x: 20, pad: 4, btnW: 120, btnH: 26, gap: 5, belowCard: 6, fadeSec: 0.15, glide: 0.09 };
    const VBAR = { right: W - 8, y: 172, pad: 4, gap: 4 };
    const CARD_BOTTOM_FALLBACK = 101;     // MONEY_HUD.y + MONEY_HUD.h

    // INTERACT selection state: the interaction that became available most
    // recently wins (you are walking towards it); the badge can cycle.
    const interact = { appeared: {}, counter: 0, sel: null, manual: false, cands: [] };

    function computeInteract() {
        const cands = INTERACT_IDS.map(id => registry.get(id)).filter(b => b && b.isVisible);
        const ids = cands.map(b => b.id);
        let added = false;
        ids.forEach(id => { if (!interact.appeared[id]) { interact.appeared[id] = ++interact.counter; added = true; } });
        Object.keys(interact.appeared).forEach(id => { if (ids.indexOf(id) < 0) delete interact.appeared[id]; });
        if (added) interact.manual = false;
        const keep = interact.manual && interact.sel && ids.indexOf(interact.sel.id) >= 0;
        if (!keep) {
            let best = null, bestN = -1;
            cands.forEach(b => { if (interact.appeared[b.id] > bestN) { best = b; bestN = interact.appeared[b.id]; } });
            interact.sel = best;
            interact.manual = false;
        }
        interact.cands = cands;
        return interact;
    }

    function cycleInteract() {
        const st = computeInteract();
        if (st.cands.length < 2) return;
        const i = st.cands.indexOf(st.sel);
        st.sel = st.cands[(i + 1) % st.cands.length];
        st.manual = true;
    }

    // Keyboard version of tapping a HUD button (also works for the virtual facades such
    // as punchBtn). Does exactly what a tap does: press, then release inside.
    function pressButton(id) {
        const b = registry.get(id);
        if (!b || !b.isCanvasButton) return false;
        if (!b.isVisible || b.disabled) return false;
        if (b.style.pointerEvents === 'none') return false;
        const o = parseFloat(b.style.opacity);
        if (!isNaN(o) && o <= 0) return false;
        fire(b, 'pointerdown', makeEvent('pointerdown', b, { pointerType: 'keyboard' }));
        fire(b, 'click', makeEvent('click', b, { pointerType: 'keyboard' }));
        return true;
    }

    function openDialogNow() {
        for (let i = dialogs.length - 1; i >= 0; i--) if (dialogs[i].isVisible) return dialogs[i];
        return null;
    }

    // Enter / Esc / C inside a confirm panel: 'confirm' = first button, 'cancel' = last
    // button, 'swatch' = paint colour. Returns true when a key was consumed.
    function dialogKey(action) {
        const d = openDialogNow();
        if (!d) return false;
        let b = null;
        if (action === 'confirm') b = d.buttons[0];
        else if (action === 'cancel') b = d.buttons[d.buttons.length - 1];
        else if (action === 'swatch') b = d.swatchBtn;
        if (!b) return false;
        if (!b.isVisible || b.disabled) return true;
        fire(b, 'pointerdown', makeEvent('pointerdown', b, { pointerType: 'keyboard' }));
        fire(b, 'click', makeEvent('click', b, { pointerType: 'keyboard' }));
        return true;
    }

    // F key: run exactly what the INTERACT slot currently shows.
    function triggerInteract() {
        const st = computeInteract();
        if (st.sel) fire(st.sel, 'click', makeEvent('click', st.sel, null));
    }

    function centreRect(pos, d) { return { x: pos.x - d / 2, y: pos.y - d / 2, w: d, h: d }; }

    function setSlot(slot, target, icon, label) {
        slot.target = target;
        slot.slotIcon = icon;
        slot.slotLabel = label;
        slot.disabled = !target;
        slot.style.display = 'flex';
        slot._rect = centreRect(SLOT_POS[slot.id], SLOT_D);
    }

    const spState = {};          // special-column glide / fade state per button
    let layoutLastT = 0;

    function layoutHud() {
        const now = performance.now();
        if (!layoutLastT) layoutLastT = now;
        const dt = Math.min(0.05, (now - layoutLastT) / 1000);
        layoutLastT = now;

        // ---- Action zone ----
        const punchB = registry.get('punchBtn');
        const jackB = registry.get('jackBtn');
        const exitB = registry.get('exitBtn');
        setSlot(registry.get('actionPunch'),
            punchB && punchB.isVisible ? punchB : null, '👊', 'PUNCH');
        if (jackB && jackB.isVisible) setSlot(registry.get('actionEnterExit'), jackB, '🚘', 'ENTER');
        else if (exitB && exitB.isVisible) setSlot(registry.get('actionEnterExit'), exitB, '👟', 'EXIT');
        else setSlot(registry.get('actionEnterExit'), null, '🚘', 'ENTER');

        const st = computeInteract();
        const info = st.sel ? INTERACT_INFO[st.sel.id] : null;
        setSlot(registry.get('actionInteract'), st.sel, info ? info.icon : '✋', info ? info.label : 'USE');

        const badge = registry.get('actionInteractCycle');
        const ip = SLOT_POS.actionInteract;
        badge.label = String(st.cands.length);
        badge.style.display = st.cands.length > 1 ? 'flex' : 'none';
        badge._rect = { x: ip.x - 27, y: ip.y - 27, w: 18, h: 18 };   // on the upper-left rim of INTERACT

        // ---- Special actions column ----
        const cardBottom = typeof getHudCardBottom === 'function' ? getHudCardBottom() : CARD_BOTTOM_FALLBACK;
        const items = SPECIAL_IDS.map(id => registry.get(id)).filter(b => b && b.isVisible);
        Object.keys(spState).forEach(id => { if (!items.some(b => b.id === id)) delete spState[id]; });
        hudPanels.special = null;
        if (items.length) {
            const top = cardBottom + COL.belowCard + COL.pad;
            const pitch = COL.btnH + COL.gap;
            const k = 1 - Math.exp(-dt / COL.glide);
            let prevY = null, maxFade = 0;
            items.forEach((b, i) => {
                const target = top + i * pitch;
                let s = spState[b.id];
                if (!s) s = spState[b.id] = { y: target, a: 0 };
                else s.y += (target - s.y) * k;
                if (Math.abs(target - s.y) < 0.3) s.y = target;
                // Never closer than one pitch to the item above, never above the card.
                s.y = Math.max(s.y, prevY === null ? top : prevY + pitch);
                prevY = s.y;
                s.a = Math.min(1, s.a + dt / COL.fadeSec);
                b._fade = s.a;
                maxFade = Math.max(maxFade, s.a);
                b._rect = { x: COL.x + COL.pad, y: Math.round(s.y), w: COL.btnW, h: COL.btnH };
            });
            const first = spState[items[0].id].y, last = spState[items[items.length - 1].id].y;
            hudPanels.special = {
                x: COL.x, y: Math.round(first) - COL.pad,
                w: COL.btnW + COL.pad * 2, h: Math.round(last - first) + COL.btnH + COL.pad * 2,
                alpha: maxFade
            };
        }

        // ---- Vehicle controls bar (only while in a vehicle) ----
        const vitems = VEHICLE_IDS.map(id => registry.get(id)).filter(b => b && b.isVisible);
        hudPanels.vehicle = null;
        if (vitems.length) {
            let total = VBAR.pad * 2 + VBAR.gap * (vitems.length - 1);
            const sizes = vitems.map(b => b.size());
            sizes.forEach(s => { total += s.w; });
            let x = VBAR.right - total + VBAR.pad;
            const bh = sizes[0].h;
            vitems.forEach((b, i) => {
                b._rect = { x: Math.round(x), y: VBAR.y + VBAR.pad, w: sizes[i].w, h: sizes[i].h };
                x += sizes[i].w + VBAR.gap;
            });
            hudPanels.vehicle = { x: VBAR.right - total, y: VBAR.y, w: total, h: bh + VBAR.pad * 2, alpha: 1 };
        }
    }

    function drawHudPanels(ctx) {
        for (const k in hudPanels) {
            const p = hudPanels[k];
            if (!p) continue;
            ctx.save();
            ctx.globalAlpha = p.alpha;
            drawPanelChrome(ctx, p.x, p.y, p.w, p.h, 12, 'rgba(10,12,16,0.50)', 'rgba(255,255,255,0.16)', 1.2);
            ctx.restore();
        }
    }

    // ------------------------------------------------------------------
    // Frame draw
    // ------------------------------------------------------------------
    let lastCursor = '';
    function draw(ctx) {
        // The gameplay scene is re-rendered underneath the closing map; the
        // buttons are hidden during the map, so they must not appear then.
        if (typeof renderingGameplayUnderMap !== 'undefined' && renderingGameplayUnderMap) return;

        resolveOverlaps();
        layoutHud();

        let hoverBtn = null;
        if (mouse) {
            const hit = hitTest(mouse.x, mouse.y);
            if (hit && hit.btn) hoverBtn = hit.btn;
        }

        ctx.save();
        ctx.setLineDash([]);
        ctx.shadowColor = 'transparent';
        ctx.globalAlpha = 1;

        drawHudPanels(ctx);
        for (let i = 0; i < buttonOrder.length; i++) {
            const b = buttonOrder[i];
            if (b.dimWhen) { try { b.dimmed = !!b.dimWhen(); } catch (e) { b.dimmed = false; } }
            if (b.virtual || !b.isVisible) continue;
            drawButton(ctx, b, stateOf(b, hoverBtn));
        }
        for (let i = 0; i < dialogs.length; i++) {
            if (dialogs[i].isVisible) drawDialog(ctx, dialogs[i], hoverBtn);
        }
        // Minimap opens the full map with H: show the key under it (gameplay only).
        if (uiGateOpen(null) && typeof gameActive !== 'undefined' && gameActive) {
            // left of the minimap ring (clear of the hunger / health icons on the ring)
            drawKeycap(ctx, 'H', ctx.canvas.width - 82 - 73 - 8, 82, 0.9);
        }
        ctx.restore();

        const cursor = hoverBtn ? 'pointer' : '';
        if (cursor !== lastCursor) {
            gameStage.style.cursor = cursor;
            lastCursor = cursor;
        }
    }

    // ------------------------------------------------------------------
    // Registry of every gameplay button
    // ------------------------------------------------------------------
    function buildRegistry() {
        // --- ACTION ZONE slots (always drawn; the only buttons that grey out) ---
        const slotOpts = { kind: 'action', group: 'slot', circle: true, hitSlop: 4, hideInCutscene: true };
        const slots = ['actionPunch', 'actionEnterExit', 'actionInteract'].map(id => {
            const slot = createButton(id, slotOpts);
            slot.style.display = 'flex';
            slot.target = null;
            slot.disabled = true;
            slot.addEventListener('pointerdown', e => {
                slot._t = slot.target;
                if (slot._t) fire(slot._t, 'pointerdown', e);
            });
            slot.addEventListener('click', e => {
                const t = slot._t;
                slot._t = null;
                if (t && t.isVisible) fire(t, 'click', e);
            });
            return slot;
        });
        registry.get('actionPunch').keyHint = 'Q';
        registry.get('actionEnterExit').keyHint = 'E';
        registry.get('actionInteract').keyHint = 'F';
        const badge = createButton('actionInteractCycle', { kind: 'badge', group: 'slot', circle: true, hitSlop: 6, hideInCutscene: true, key: 'Tab' });
        badge.addEventListener('click', cycleInteract);

        // --- Facades whose handlers/visibility logic gameplay code owns.
        //     They are never drawn on their own; the slots/column/bar above
        //     present and trigger them. ---
        createButton('punchBtn',  { kind: 'icon', label: '👊', group: 'punch',     virtual: true, hideInCutscene: true });
        createButton('jackBtn',   { kind: 'icon', label: '🚘', group: 'enterExit', virtual: true, hideInCutscene: true });
        createButton('exitBtn',   { kind: 'icon', label: '👟', group: 'enterExit', virtual: true, hideInCutscene: true });

        // INTERACT: jobs, locations, house, dealership, garage, sleep.
        [['taxiBtn', '🚕'], ['restaurantBtn', '🍔'], ['blackMarketBtn', '💸'], ['truckBtn', '🚚'],
         ['enterHomeBtn', '🏠'], ['sleepBtn', '🛌'], ['exitHomeBtn', '🚪'], ['walletBtn', '👛']].forEach(p => {
            createButton(p[0], { kind: 'icon', label: p[1], group: 'interact', virtual: true, hideInCutscene: true });
        });
        createButton('repairGarageBtn', { kind: 'text', label: 'REPAIR GARAGE', group: 'interact', virtual: true });
        createButton('enterDealerBtn', { kind: 'text', label: 'ENTER DEALERSHIP', group: 'interact', virtual: true, hideInCutscene: true });
        createButton('exitDealerBtn', { kind: 'text', label: 'EXIT DEALERSHIP', group: 'interact', virtual: true, hideInCutscene: true });

        // SPECIAL ACTIONS column (compact, same size for all).
        const sp = { kind: 'text', group: 'special', font: 'bold 11px Arial, Helvetica, sans-serif',
                     fixedW: COL.btnW, h: COL.btnH, hitSlop: 2 };
        createButton('surrenderBtn', Object.assign({ label: 'SURRENDER', variant: 'danger', key: 'Z' }, sp));
        createButton('raceJoinButton', Object.assign({ label: 'JOIN RACE', variant: 'invite', key: 'J' }, sp));
        createButton('leaveHomeBtn', Object.assign({ label: 'LEAVE HOME', variant: 'danger', hideInCutscene: true, key: 'V' }, sp));
        createButton('towTruckBtn', Object.assign({
            label: 'TOW ($250)', key: 'L',
            // Same button becomes LEAVE RACE during a race: dangerous action look.
            variantWhen: b => (b.label === 'LEAVE RACE' ? 'danger' : 'default')
        }, sp));

        // VEHICLE CONTROLS bar (only while the player is in a vehicle).
        createButton('sirenBtn', {
            kind: 'text', label: '🚨 SIREN: OFF', group: 'vehicle', key: 'G',
            font: 'bold 11px Arial, Helvetica, sans-serif', padX: 8, minW: 0, h: 22, hitSlop: 10,
            visibleWhen: () => typeof playerCar !== 'undefined' && !!playerCar
        });

        // --- full-map respawn (separate full-screen flow, intentionally not part of the HUD layout) ---
        createButton('respawnBtn', {
            kind: 'text', label: 'RESPAWN', hideInCutscene: true, key: 'R',
            place: (w, h) => ({ x: (W - w) / 2, y: H - 12 - h })
        });

        // --- confirm panels (buttons are registered by the dialogs) ---
        createDialog('repairModal', {
            title: 'CONFIRM?', width: 290, centerYPct: 0.30,
            lines: [{ id: 'repairModalText', text: '', font: '12px Arial, Helvetica, sans-serif', color: '#d5dae0', lineHeight: 16 }],
            buttons: [
                { id: 'confirmRepairBtn', label: 'CONFIRM', key: 'Enter' },
                { id: 'cancelRepairBtn', label: 'CANCEL', key: 'Esc' }
            ]
        });
        createDialog('towModal', {
            title: 'TOW TRUCK', width: 340, centerYPct: 0.30,
            lines: [{ id: 'towModalText', text: 'Tow your vehicle to the Repair Garage for $250?', font: '12px Arial, Helvetica, sans-serif', color: '#d5dae0', lineHeight: 16 }],
            buttons: [
                { id: 'confirmTowBtn', label: 'CONFIRM ($250)', key: 'Enter' },
                { id: 'cancelTowBtn', label: 'CANCEL', key: 'Esc' }
            ]
        });
        createDialog('dealershipPanel', {
            width: 290, centerYPct: 0.5, hideInCutscene: true,
            lines: [
                { id: 'carPanelName', text: 'Car Name', font: 'bold 16px Arial, Helvetica, sans-serif', color: THEME.text, lineHeight: 20, gap: 4 },
                { id: 'carPanelPrice', text: '$0', font: 'bold 15px Arial, Helvetica, sans-serif', color: '#e9edf1', lineHeight: 19, gap: 4 },
                { id: 'carPanelStats', text: '', font: '12px Arial, Helvetica, sans-serif', color: THEME.textDim, lineHeight: 16, gap: 10 }
            ],
            swatch: { id: 'carColorSwatch', label: 'PAINT COLOR', key: 'C' },
            buttons: [
                { id: 'buyCarBtn', label: 'BUY', key: 'Enter' },
                { id: 'closePanelBtn', label: 'CANCEL', key: 'Esc' }
            ]
        });
    }

    // Native colour chooser stays a (hidden) input: there is no canvas
    // equivalent. The canvas swatch just opens it, so painting is unchanged.
    function installColorInput() {
        let ci = document.getElementById('carColorPicker');
        if (!ci) {
            ci = document.createElement('input');
            ci.type = 'color';
            ci.id = 'carColorPicker';
            ci.value = '#ffffff';
            ci.setAttribute('aria-hidden', 'true');
            ci.tabIndex = -1;
            ci.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;' +
                'pointer-events:none;border:0;padding:0;margin:0;';
            document.body.appendChild(ci);
        }
        registry.get('carColorSwatch').addEventListener('click', () => {
            try { if (ci.showPicker) ci.showPicker(); else ci.click(); }
            catch (err) { try { ci.click(); } catch (e2) { } }
        });
    }

    buildRegistry();
    installColorInput();
    installInput();

    // ------------------------------------------------------------------
    // Stand-alone drawing helpers (used by the Settings screen, which lives on
    // the title stage where the gameplay registry is intentionally closed).
    // They reuse drawButton / drawPanelChrome, so the look is identical.
    // spec: { x, y, w, h, label, variant?, font?, disabled?, opacity? }
    // state: 'normal' | 'hover' | 'pressed'
    // ------------------------------------------------------------------
    function drawControl(ctx, spec, state) {
        const rect = { x: spec.x, y: spec.y, w: spec.w, h: spec.h };
        const b = {
            kind: 'text', label: spec.label || '', keyHint: spec.key || '', variant: spec.variant || 'default',
            shownLabel() { return this.keyHint ? this.label + ' [' + this.keyHint + ']' : this.label; },
            variantWhen: null, accent: null, dimmed: false, disabled: !!spec.disabled,
            fontOverride: spec.font || null, _fade: 1,
            style: { opacity: spec.opacity === undefined ? '' : String(spec.opacity) },
            rect() { return rect; }
        };
        drawButton(ctx, b, state || 'normal');
    }

    // ------------------------------------------------------------------
    // Public API
    // ------------------------------------------------------------------
    return {
        THEME: THEME,
        // Settings screen helpers (see drawControl above).
        drawControl: drawControl,
        drawPanel: drawPanelChrome,
        get: id => registry.get(id) || null,
        // Register an extra gameplay button (used as a fallback by initHomeBtn).
        create: (id, opts) => registry.get(id) || createButton(id, opts),
        draw: draw,
        hitTest: hitTest,
        // F key: trigger whatever the INTERACT slot currently shows.
        triggerInteract: triggerInteract,
        // Tab key: switch to the next available INTERACT action (same as the count badge).
        cycleInteract: cycleInteract,
        // Keyboard presses for HUD buttons / confirm panels (see important.js keydown).
        press: pressButton,
        // Drop in-flight presses / pointer capture (pause, title, settings).
        cancelAllPresses: cancelAllPresses,
        isDialogOpen: () => !!openDialogNow(),
        dialogKey: dialogKey,
        // Read-only layout snapshot (used by the layout tests).
        debugLayout: () => ({
            panels: JSON.parse(JSON.stringify(hudPanels)),
            interact: { sel: interact.sel && interact.sel.id, cands: interact.cands.map(b => b.id) },
            rects: Object.fromEntries(Array.from(registry.entries())
                .filter(e => e[1].isCanvasButton && !e[1].parent && !e[1].virtual && e[1].isVisible)
                .map(e => [e[0], Object.assign({ disabled: !!e[1].disabled }, e[1].rect())]))
        }),
        // True when (logical x, y) is over a visible gameplay button/panel.
        isOverUI: (x, y) => !!hitTest(x, y)
    };
})();

/* ============================================================================
 * PAUSE: round button left of the minimap, plus the pause screen.
 * Keys: M or Esc. While paused updateGame() stops and drawGame() shows a
 * frozen copy of the last frame. Window capture listeners keep every tap and
 * key press away from the game underneath.
 * ========================================================================== */
window.SBPause = (function () {
    'use strict';
    const R = 16, IN_MS = 240, OUT_MS = 160;
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let state = 'off';                 // off | open | closing
    let since = 0, focus = 0, hover = -1, press = null, bounce = 0;
    let suspended = false;             // quit to the title: PLAY GAME continues from here
    let snap = null, audios = [];
    const touches = new Set();

    const btnPos = () => ({ x: GAME_WIDTH - 163, y: 28 });
    const items = () => {
        const x = GAME_WIDTH / 2 - 105, y = GAME_HEIGHT / 2 - 16;
        return [{ x: x, y: y, w: 210, h: 36, label: 'RESUME', key: 'M' },
                { x: x, y: y + 48, w: 210, h: 36, label: 'QUIT TO MAIN MENU', key: 'X' }];
    };

    function canPause() {
        return state === 'off' && startup.stage === 'done' && gameActive &&
            !(typeof cityMontageActive !== 'undefined' && cityMontageActive) &&
            !showFullMap && !fullMapAnimating && !window.ambulanceCallTimer &&
            // Short scenes that run on real-time timers must finish first.
            !(window.streetBoundTimeScale < 1) &&                                  // arrest slow motion
            !(typeof arrestTransitionStarted !== 'undefined' && arrestTransitionStarted) &&   // arrest fades
            !document.getElementById('raceBlackTransition');                       // race start fade
    }

    function holdAudio() {
        const list = [typeof bgMusic !== 'undefined' ? bgMusic : null,
                      typeof policeRadioCallSound !== 'undefined' ? policeRadioCallSound : null];
        if (typeof cars !== 'undefined') cars.forEach(c => c && list.push(c.sirenAudio, c.humAudio, c.fireAudio));
        audios = list.filter(a => a && !a.paused);
        audios.forEach(a => a.pause());
        if (typeof riverSndStop === 'function') riverSndStop();
    }
    function releaseAudio() {
        audios.forEach(a => a.play().catch(() => {}));
        audios = [];
    }

    function pause() {
        if (!canPause()) return;
        if (playerPhoneOpen) closePlayerPhone();
        clearActiveMoves();
        // HUD may still hold pointer capture from a half-finished tap; drop it
        // so later title / settings / credits input is not retargeted to gameStage.
        if (typeof CanvasUI !== 'undefined' && CanvasUI.cancelAllPresses) CanvasUI.cancelAllPresses();
        snap = document.createElement('canvas');
        snap.width = Math.round(GAME_WIDTH * gameViewport.pixelScaleX);
        snap.height = Math.round(GAME_HEIGHT * gameViewport.pixelScaleY);
        snap.getContext('2d').drawImage(canvas, 0, 0);
        state = 'open'; since = performance.now(); focus = 0; hover = -1; press = null;
        holdAudio();
        gameStage.style.cursor = '';
    }

    function resume() {
        if (state !== 'open') return;
        state = 'closing'; since = performance.now(); press = null;
    }
    function finishResume() {
        state = 'off'; snap = null;
        clearActiveMoves();
        if (typeof CanvasUI !== 'undefined' && CanvasUI.cancelAllPresses) CanvasUI.cancelAllPresses();
        releaseAudio();
    }

    function quit() {
        if (state !== 'open') return;
        state = 'off'; snap = null; press = null; suspended = true;
        gameActive = false;
        startup.stage = 'title';
        startup.hoverIdx = -1; startup.pressIdx = -1; startup.pressInside = false;
        startup.hover = [0, 0, 0];
        // Ensure no HUD capture remains when the title (and Settings / Credits) take over.
        if (typeof CanvasUI !== 'undefined' && CanvasUI.cancelAllPresses) CanvasUI.cancelAllPresses();
        gameStage.style.cursor = '';
    }

    // Called by startupPlayPressed(): skip loading and montage, the world is still there.
    function resumeFromTitle() {
        if (!suspended) return false;
        suspended = false;
        startup.stage = 'done';
        gameActive = true;
        startupStartFadeIn();
        releaseAudio();
        return true;
    }

    const run = i => (i === 0 ? resume() : quit());

    // ---- drawing ------------------------------------------------------
    function drawButtonIcon(c) {
        if (!(startup.stage === 'done' && gameActive) || showFullMap || fullMapAnimating ||
            (typeof cityMontageActive !== 'undefined' && cityMontageActive)) return;
        const p = btnPos();
        const t = Math.min(1, (performance.now() - bounce) / 220);
        const s = press && press.hit === 'btn' ? 0.9 : 1 + (calm ? 0 : Math.sin(t * Math.PI) * 0.12);
        c.save();
        c.translate(p.x, p.y); c.scale(s, s);
        c.fillStyle = hover === 'btn' ? 'rgba(36,40,50,0.90)' : 'rgba(16,18,24,0.78)';
        c.strokeStyle = 'rgba(255,255,255,0.45)'; c.lineWidth = 1.5;
        c.beginPath(); c.arc(0, 0, R, 0, Math.PI * 2); c.fill(); c.stroke();
        c.fillStyle = '#f2f4f7';
        c.fillRect(-6, -7, 4, 14); c.fillRect(2, -7, 4, 14);
        c.restore();
        // keycap, same side as the H hint
        CanvasUI.drawPanel(c, p.x - R - 22, p.y - 8, 16, 16, 4, 'rgba(16,18,24,0.78)', 'rgba(255,255,255,0.35)', 1);
        c.save();
        c.fillStyle = '#f2f4f7'; c.font = 'bold 10px Arial'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText('M', p.x - R - 14, p.y + 0.5);
        c.restore();
    }

    const ease = t => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);

    // Returns true while the pause screen owns the frame.
    function draw(c) {
        if (state === 'off') return false;
        const el = performance.now() - since;
        if (state === 'closing' && el >= OUT_MS) {
            c.drawImage(snap, 0, 0, GAME_WIDTH, GAME_HEIGHT);
            finishResume();
            return true;
        }
        const k = state === 'open' ? (calm ? 1 : ease(el / IN_MS)) : 1 - ease(el / OUT_MS);
        const w = GAME_WIDTH, h = GAME_HEIGHT;
        c.save();
        c.drawImage(snap, 0, 0, w, h);
        c.fillStyle = 'rgba(6,8,14,' + 0.66 * k + ')';
        c.fillRect(0, 0, w, h);
        c.globalAlpha = k;
        c.translate(w / 2, h / 2 + (calm ? 0 : (1 - k) * 18));
        const s = calm ? 1 : 0.94 + 0.06 * k;
        c.scale(s, s);
        c.translate(-w / 2, -h / 2);
        CanvasUI.drawPanel(c, w / 2 - 130, h / 2 - 78, 260, 164, 14, 'rgba(14,16,22,0.94)', 'rgba(255,255,255,0.20)', 1.5);
        c.fillStyle = '#f2f4f7'; c.font = '800 22px Arial'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText('PAUSED', w / 2, h / 2 - 48);
        items().forEach((it, i) => {
            const lag = state === 'open' && !calm ? ease((el - 60 - i * 60) / IN_MS) : 1;
            const pressed = press && press.hit === i && press.inside;
            c.save();
            c.globalAlpha = k * lag;
            c.translate(0, (1 - lag) * 10);
            CanvasUI.drawControl(c, Object.assign({ variant: focus === i ? 'selected' : 'default', opacity: k * lag }, it),
                pressed ? 'pressed' : (hover === i ? 'hover' : 'normal'));
            c.restore();
        });
        c.restore();
        return true;
    }

    // ---- input --------------------------------------------------------
    function hitAt(clientX, clientY) {
        const p = clientToLogical(clientX, clientY);
        if (state === 'off') {
            const b = btnPos();
            return canPause() && Math.hypot(p.x - b.x, p.y - b.y) <= R + 8 ? 'btn' : -1;
        }
        return items().findIndex(r => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y - 4 && p.y <= r.y + r.h + 4);
    }
    const swallow = e => { e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault(); };

    function onDown(e) {
        const hit = gameStage.contains(e.target) ? hitAt(e.clientX, e.clientY) : -1;
        if (state === 'off' && hit !== 'btn') return;
        swallow(e);
        if (state === 'closing' || hit === -1 || press || (e.pointerType === 'mouse' && e.button !== 0)) return;
        press = { id: e.pointerId, hit: hit, inside: true };
        if (hit !== 'btn') focus = hit;
    }
    function onMove(e) {
        const hit = hitAt(e.clientX, e.clientY);
        if (press && press.id === e.pointerId) press.inside = hit === press.hit;
        hover = e.pointerType === 'touch' ? -1 : hit;
        if (state === 'off') return;
        swallow(e);
        gameStage.style.cursor = hit !== -1 ? 'pointer' : '';
    }
    function onUp(e) {
        if (!press || press.id !== e.pointerId) { if (state !== 'off') swallow(e); return; }
        swallow(e);
        const hit = press.hit, ok = e.type === 'pointerup' && hitAt(e.clientX, e.clientY) === hit;
        press = null;
        if (!ok) return;
        if (hit === 'btn') { bounce = performance.now(); pause(); }
        else run(hit);
    }
    // Touch events drive the joystick separately from pointer events.
    function onTouch(e) {
        let mine = state !== 'off';
        for (const t of e.changedTouches) {
            if (e.type === 'touchstart') {
                if (mine || (gameStage.contains(e.target) && hitAt(t.clientX, t.clientY) === 'btn')) {
                    touches.add(t.identifier); mine = true;
                }
            } else if (touches.has(t.identifier)) {
                mine = true;
                if (e.type !== 'touchmove') touches.delete(t.identifier);
            }
        }
        if (mine) swallow(e);
    }
    function onKey(e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const k = (e.key || '').toLowerCase();
        const esc = k === 'escape', m = k === 'm';
        if (state === 'off') {
            // Esc keeps its old job when the phone or a confirm panel is open.
            if ((m || (esc && !playerPhoneOpen && !CanvasUI.isDialogOpen())) && !e.repeat && canPause()) {
                swallow(e); bounce = performance.now(); pause();
            }
            return;
        }
        swallow(e);
        if (state !== 'open' || e.repeat) return;
        if (m || esc) resume();
        else if (k === 'x') quit();
        else if (k === 'arrowup' || k === 'w') focus = 0;
        else if (k === 'arrowdown' || k === 's') focus = 1;
        else if (k === 'tab') focus = 1 - focus;
        else if (k === 'enter' || k === ' ') run(focus);
    }

    const cap = { capture: true, passive: false };
    window.addEventListener('pointerdown', onDown, cap);
    window.addEventListener('pointermove', onMove, cap);
    window.addEventListener('pointerup', onUp, cap);
    window.addEventListener('pointercancel', onUp, cap);
    ['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach(t => window.addEventListener(t, onTouch, cap));
    window.addEventListener('keydown', onKey, cap);

    return {
        get active() { return state !== 'off'; },
        draw: draw, drawButton: drawButtonIcon, resumeFromTitle: resumeFromTitle
    };
})();
