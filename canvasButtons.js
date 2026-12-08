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
            invite: { fill: 'rgba(50,42,10,0.80)', fillHover: 'rgba(70,58,14,0.86)', border: 'rgba(241,196,15,0.82)' }
        }
    };

    const PRESSED_SCALE = 0.95;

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
        b.place = opts.place || null;          // (w, h) -> {x, y}
        b.variant = opts.variant || 'default'; // 'default' | 'danger' | 'invite'
        b.variantWhen = opts.variantWhen || null; // optional (btn) => variant name
        b.accent = null;                       // optional thin state colour (siren)
        b.dimmed = false;                      // visual only - still clickable
        b.dimWhen = null;                      // optional () => boolean for the above
        b.disabled = false;                    // visual + not clickable
        b.hideInCutscene = !!opts.hideInCutscene;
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
                    return uiGateOpen(this);
                }
            },
            offsetParent: { get() { return this.isVisible ? gameStage : null; } },
            offsetLeft: { get() { return Math.round(this.rect().x); } },
            offsetTop: { get() { return Math.round(this.rect().y); } },
            offsetWidth: { get() { return Math.round(this.rect().w); } },
            offsetHeight: { get() { return Math.round(this.rect().h); } }
        });

        b.size = function () {
            if (this.kind === 'icon') return { w: THEME.iconSize, h: THEME.iconSize };
            const tw = measure(this.label, THEME.font);
            return { w: Math.max(THEME.pillMinW, Math.ceil(tw) + THEME.pillPadX * 2), h: THEME.pillH };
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
            const b = createButton(bc.id, { kind: 'text', label: bc.label, variant: bc.variant, parent: d });
            d.buttons.push(b);
        });

        if (cfg.swatch) {
            const sw = createButton(cfg.swatch.id, { kind: 'swatch', label: '', parent: d });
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
            const bw = Math.min(124, Math.floor((innerW - bGap * (n - 1)) / Math.max(1, n)));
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
        return a;
    }

    function drawButton(ctx, b, state) {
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

        drawPanelChrome(ctx, x, y, w, h, THEME.radius, fill, stroke, pressed || hover ? 1.8 : 1.5);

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
            ctx.font = THEME.font;
            try { ctx.letterSpacing = '0.6px'; } catch (e) { }
            ctx.fillText(b.label, x + w / 2, y + h / 2 + 0.5);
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
                ctx.fillText(c.swatch.label || 'PAINT COLOR', box.x + box.padX, box.y + r.y + r.h / 2);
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
        if (!b.isVisible || b.disabled) return false;
        if (b.style.pointerEvents === 'none') return false;
        const o = parseFloat(b.style.opacity);
        if (!isNaN(o) && o <= 0) return false;
        return true;
    }

    function inRect(r, x, y, slop) {
        return x >= r.x - slop && x <= r.x + r.w + slop && y >= r.y - slop && y <= r.y + r.h + slop;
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
            if (canPress(b) && inRect(b.rect(), x, y, THEME.hitSlop)) return { btn: b };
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
        if (b) b._pressInside = inRect(b.rect(), p.x, p.y, THEME.hitSlop);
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
    // Frame draw
    // ------------------------------------------------------------------
    let lastCursor = '';
    function draw(ctx) {
        // The gameplay scene is re-rendered underneath the closing map; the
        // buttons are hidden during the map, so they must not appear then.
        if (typeof renderingGameplayUnderMap !== 'undefined' && renderingGameplayUnderMap) return;

        resolveOverlaps();

        let hoverBtn = null;
        if (mouse) {
            const hit = hitTest(mouse.x, mouse.y);
            if (hit && hit.btn) hoverBtn = hit.btn;
        }

        ctx.save();
        ctx.setLineDash([]);
        ctx.shadowColor = 'transparent';
        ctx.globalAlpha = 1;

        for (let i = 0; i < buttonOrder.length; i++) {
            const b = buttonOrder[i];
            if (b.dimWhen) { try { b.dimmed = !!b.dimWhen(); } catch (e) { b.dimmed = false; } }
            if (!b.isVisible) continue;
            drawButton(ctx, b, stateOf(b, hoverBtn));
        }
        for (let i = 0; i < dialogs.length; i++) {
            if (dialogs[i].isVisible) drawDialog(ctx, dialogs[i], hoverBtn);
        }
        ctx.restore();

        const cursor = hoverBtn ? 'pointer' : '';
        if (cursor !== lastCursor) {
            gameStage.style.cursor = cursor;
            lastCursor = cursor;
        }
    }

    // ------------------------------------------------------------------
    // Layout helpers (positions keep the old CSS locations on the stage)
    // ------------------------------------------------------------------
    const W = GAME_WIDTH, H = GAME_HEIGHT;
    const OLD_ICON_HALF = 35;                      // old 70px circles
    const ICON_CY = H - H * 0.25 - OLD_ICON_HALF;  // old bottom: 25%

    // Same centre as the old circle that sat `rightPct` from the right edge.
    const iconRight = (rightPct, cy, extraShiftX) => (w, h) => ({
        x: W - W * rightPct / 100 - OLD_ICON_HALF - (extraShiftX || 0) - w / 2,
        y: (cy === undefined ? ICON_CY : cy) - h / 2
    });
    const centerBottomPx = px => (w, h) => ({ x: (W - w) / 2, y: H - px - h });
    const centerBottomPct = pct => (w, h) => ({ x: (W - w) / 2, y: H - H * pct / 100 - h });

    // ------------------------------------------------------------------
    // Registry of every gameplay button
    // ------------------------------------------------------------------
    function buildRegistry() {
        // --- vehicle / on-foot actions (right side) ---
        createButton('jackBtn', { kind: 'icon', label: '🚘', place: iconRight(10), hideInCutscene: true });
        createButton('exitBtn', { kind: 'icon', label: '👟', place: iconRight(10), hideInCutscene: true });
        createButton('punchBtn', { kind: 'icon', label: '👊', place: iconRight(10, 265 + OLD_ICON_HALF), hideInCutscene: true });

        // --- location interactions (row at 25% from the bottom) ---
        createButton('taxiBtn', { kind: 'icon', label: '🚕', place: iconRight(25), hideInCutscene: true });
        createButton('restaurantBtn', { kind: 'icon', label: '🍔', place: iconRight(40), hideInCutscene: true });
        createButton('blackMarketBtn', { kind: 'icon', label: '💸', place: iconRight(70), hideInCutscene: true });
        createButton('truckBtn', { kind: 'icon', label: '🚚', place: iconRight(70), hideInCutscene: true });

        // --- home ---
        createButton('enterHomeBtn', { kind: 'icon', label: '🏠', place: iconRight(55, undefined, 0.0 + 77), hideInCutscene: true });
        createButton('sleepBtn', { kind: 'icon', label: '🛌', place: iconRight(40), hideInCutscene: true });
        createButton('exitHomeBtn', { kind: 'icon', label: '🚪', place: iconRight(25), hideInCutscene: true });
        createButton('leaveHomeBtn', {
            kind: 'text', label: 'LEAVE HOME', variant: 'danger', hideInCutscene: true,
            place: (w, h) => ({ x: W / 2 + w * 0.1, y: H - 110 - h })
        });

        // --- garage / tow ---
        createButton('repairGarageBtn', { kind: 'text', label: 'REPAIR GARAGE', place: centerBottomPx(110) });
        createButton('towTruckBtn', {
            kind: 'text', label: 'TOW ($250)', place: (w, h) => ({ x: 70, y: H - 20 - h }),
            // Same button becomes LEAVE RACE during a race: dangerous action look.
            variantWhen: b => (b.label === 'LEAVE RACE' ? 'danger' : 'default')
        });

        // --- dealership ---
        createButton('enterDealerBtn', { kind: 'text', label: 'ENTER DEALERSHIP', place: centerBottomPct(20), hideInCutscene: true });
        createButton('exitDealerBtn', { kind: 'text', label: 'EXIT DEALERSHIP', place: centerBottomPct(15), hideInCutscene: true });

        // --- police ---
        createButton('surrenderBtn', { kind: 'text', label: 'SURRENDER', variant: 'danger', place: centerBottomPx(20) });
        createButton('sirenBtn', {
            kind: 'text', label: '🚨 SIREN: OFF',
            // Directly above the exit-vehicle button, right edges aligned.
            place: (w, h) => {
                const ex = registry.get('exitBtn').baseRect();
                return { x: ex.x + ex.w - w, y: ex.y - 10 - h };
            }
        });

        // --- race ---
        createButton('raceJoinButton', { kind: 'text', label: 'JOIN RACE', variant: 'invite', place: centerBottomPct(18) });

        // --- full-map respawn ---
        createButton('respawnBtn', { kind: 'text', label: 'RESPAWN', hideInCutscene: true, place: centerBottomPx(12) });

        // --- confirm panels (buttons are registered by the dialogs) ---
        createDialog('repairModal', {
            title: 'CONFIRM?', width: 250, centerYPct: 0.30,
            lines: [{ id: 'repairModalText', text: '', font: '12px Arial, Helvetica, sans-serif', color: '#d5dae0', lineHeight: 16 }],
            buttons: [
                { id: 'confirmRepairBtn', label: 'CONFIRM' },
                { id: 'cancelRepairBtn', label: 'CANCEL' }
            ]
        });
        createDialog('towModal', {
            title: 'TOW TRUCK', width: 270, centerYPct: 0.30,
            lines: [{ id: 'towModalText', text: 'Tow your vehicle to the Repair Garage for $250?', font: '12px Arial, Helvetica, sans-serif', color: '#d5dae0', lineHeight: 16 }],
            buttons: [
                { id: 'confirmTowBtn', label: 'CONFIRM ($250)' },
                { id: 'cancelTowBtn', label: 'CANCEL' }
            ]
        });
        createDialog('dealershipPanel', {
            width: 250, centerYPct: 0.5, hideInCutscene: true,
            lines: [
                { id: 'carPanelName', text: 'Car Name', font: 'bold 16px Arial, Helvetica, sans-serif', color: THEME.text, lineHeight: 20, gap: 4 },
                { id: 'carPanelPrice', text: '$0', font: 'bold 15px Arial, Helvetica, sans-serif', color: '#e9edf1', lineHeight: 19, gap: 4 },
                { id: 'carPanelStats', text: '', font: '12px Arial, Helvetica, sans-serif', color: THEME.textDim, lineHeight: 16, gap: 10 }
            ],
            swatch: { id: 'carColorSwatch', label: 'PAINT COLOR' },
            buttons: [
                { id: 'buyCarBtn', label: 'BUY' },
                { id: 'closePanelBtn', label: 'CANCEL' }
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
    // Public API
    // ------------------------------------------------------------------
    return {
        THEME: THEME,
        get: id => registry.get(id) || null,
        // Register an extra gameplay button (used as a fallback by initHomeBtn).
        create: (id, opts) => registry.get(id) || createButton(id, opts),
        draw: draw,
        hitTest: hitTest,
        // True when (logical x, y) is over a visible gameplay button/panel.
        isOverUI: (x, y) => !!hitTest(x, y)
    };
})();
