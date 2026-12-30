// ============================================================
// StreetBound - credits screen (credits.js)
//
// Canvas-drawn, like the rest of the startup flow. It plugs into the existing
// title screen WITHOUT editing important.js / main.js:
//
//   - The CREDITS item of the title menu (startup.stage === "title",
//     TITLE_MENU_LABELS[2]) opens it on press + release.
//   - drawStartupFlow / updateStartupFlow (important.js) are wrapped, so while
//     credits are open the EXISTING game loop calls Credits.update()/render().
//     No second animation loop exists.
//   - While open, capture-phase listeners on window swallow pointer / touch /
//     wheel / key events so nothing reaches the title menu (PLAY GAME) or the
//     game. They are removed again on close.
//   - startup.stage is never changed, so closing returns to the title screen
//     exactly as it was: no reload, no loading screen, no montage restart.
//
// Public interface (window.Credits):
//   Credits.open()      open the screen (only from the title stage)
//   Credits.close()     close it and give the title screen back
//   Credits.isActive()  true while open
//   Credits.update(dt)  advance scrolling (called by the wrapped updateStartupFlow)
//   Credits.render(c)   draw one frame into a logical-space 2D context
// ============================================================
(function () {
    "use strict";
    if (window.Credits) return;
    console.log("streetbound-credits1-dedicated-credits-screen");

    if (typeof canvas === "undefined" || typeof ctx === "undefined" ||
        typeof startup === "undefined" || typeof clientToLogical !== "function") {
        console.warn("[Credits] core globals missing - credits screen not installed");
        return;
    }

    // ------------------------------------------------------------ settings

    var FONT = (typeof TITLE_FONT === "string")
        ? TITLE_FONT : "'Segoe UI','Helvetica Neue',Arial,sans-serif";

    var CREDITS_MENU_INDEX = 2;          // PLAY GAME / SETTINGS / CREDITS
    var AUTO_SPEED = 30;                 // logical px per second at 360 px screen height
    var RESUME_DELAY_MS = 1400;          // auto-scroll resumes this long after a touch / drag ends
    var WHEEL_RESUME_MS = 1600;          // ... and after the last wheel tick
    var DRAG_THRESHOLD_PX = 7;           // CSS px of movement before a press becomes a drag
    var FADE_IN_MS = 300;

    var C_AMBER = "#f2a33a";
    var C_AMBER_SOFT = "#d99a52";
    var C_TEXT = "#f1ece1";
    var C_MUTED = "#8d939e";
    var C_LINK = "#5ec4f2";

    // ------------------------------------------------------------ content

    function sound(title, by) {
        return [{ s: "name", t: title }, { s: "by", t: "by " + by }];
    }
    function soundBy(title, by, id) {
        var base = "https://freesound.org/people/" + by + "/sounds/" + id + "/";
        return [
            { s: "name", t: title },
            { s: "by", t: "by " + by },
            { s: "link", label: "Source:", url: base },
            { s: "link", label: "License:", url: "https://creativecommons.org/licenses/by/4.0/" }
        ];
    }

    function buildEntries() {
        var e = [];
        var add = function (list) { for (var i = 0; i < list.length; i++) e.push(list[i]); };

        e.push({ s: "title", t: "STREETBOUND: NAVORIYA - CREDITS" });
        e.push({ s: "gap", h: 34 });

        e.push({ s: "h1", t: "DEVELOPED BY" });
        e.push({ s: "text", t: "Developed by Divanshu Goyal" });
        e.push({ s: "muted", t: "\u00A9 2026 Divanshu Goyal. All rights reserved." });
        e.push({ s: "text", t: "Built with HTML, CSS, JavaScript." });
        e.push({ s: "text", t: "Fonts: System default fonts." });

        e.push({ s: "rule" });
        e.push({ s: "h1", t: "SOUND EFFECTS" });
        e.push({ s: "h2", t: "License: Creative Commons 0 (CC0)" });
        add(sound("Fire Burning Loop", "midimagician"));
        add(sound("Metallic transition.mp3", "Navadaux"));
        add(sound("Police Chatter", "-Andreas"));
        add(sound("Metal Hit 2", "dslrguide"));
        add(sound("metal thud", "zaneclampett"));
        add(sound("Flowing water very close to the river", "Mixigodo"));
        add(sound("iPhone Text Sound", "ukjoncollins"));
        add(sound("Sedan engine loop", "Dmitry_mansurev64"));
        add(sound("Whelen Yelp.wav", "Jefflix"));
        add(sound("Whelen Wail.wav", "Jefflix"));
        add(sound("SS2000_wail_seamless", "ThePeasantJoe"));
        add(sound("diesel engine start.wav", "ElGeorgia"));
        add(sound("pencil_sharpener.wav", "xyzr_kx"));
        add(sound("Clothed Body Hit 1 .wav", "Flem0527"));
        add(sound("Clank Car Crash Collision", "qubodup"));
        add(sound("Footsteps_Grass_Single_02.wav", "BenDrain"));
        add(sound("FX_005_footstep_stone_l.wav", "d00121058"));

        e.push({ s: "rule", short: true });
        e.push({ s: "h2", t: "License: Attribution 4.0 (CC BY 4.0)" });
        add(soundBy("Bang Bullets Gun Smoke Forward - Nova Sound.wav", "NovaSoundTechnology", 653054));
        add(soundBy("Toyota Altezza Lexus IS200 1G-FE Cold Start Idle Loop", "qopsinonstudios", 768640));
        add(soundBy("Miata Start and Stop Exterior.mp3", "TurboTheSergal", 523352));
        add(soundBy("Explosion", "Iwiploppenisse", 156031));

        e.push({ s: "rule" });
        e.push({ s: "h1", t: "IMAGES / ART" });
        e.push({ s: "text", t: "All in-game images and artwork are AI-generated." });
        e.push({ s: "text", t: "Itch.io cover image created by Divanshu Goyal." });

        e.push({ s: "rule" });
        e.push({ s: "h1", t: "PROMO REEL" });
        e.push({ s: "text", t: "Promo Reel by Shadowedits_911 - Shivam Goyal" });

        e.push({ s: "rule" });
        e.push({ s: "h1", t: "SPECIAL THANKS" });
        e.push({ s: "text", t: "Thanks to everyone who tested StreetBound: Navoriya and gave feedback." });
        return e;
    }

    // size / spacing are in logical px at 360 px screen height (multiplied by u = h / 360)
    var STYLES = {
        title: { size: 26, weight: 800, color: C_AMBER,      sp: 3,   before: 0,  after: 0,  lh: 1.3 },
        h1:    { size: 17, weight: 800, color: C_AMBER,      sp: 2.6, before: 0,  after: 14, lh: 1.3 },
        h2:    { size: 12, weight: 700, color: C_AMBER_SOFT, sp: 1.2, before: 4,  after: 4,  lh: 1.4 },
        text:  { size: 14, weight: 500, color: C_TEXT,       sp: 0,   before: 0,  after: 8,  lh: 1.4 },
        muted: { size: 12, weight: 400, color: C_MUTED,      sp: 0,   before: 0,  after: 8,  lh: 1.4 },
        name:  { size: 14, weight: 700, color: C_TEXT,       sp: 0,   before: 20, after: 3,  lh: 1.3 },
        by:    { size: 12, weight: 400, color: C_MUTED,      sp: 0,   before: 0,  after: 0,  lh: 1.35 },
        link:  { size: 10.5, weight: 400, color: C_LINK,     sp: 0,   before: 5,  after: 0,  lh: 1.3 }
    };

    // ------------------------------------------------------------ state

    var S = {
        active: false,
        scroll: 0, vel: 0,
        minS: 0, maxS: 0,
        lastT: 0, openedAt: 0, pauseUntil: 0,
        layout: null,
        // pointer on the credits screen
        pointerId: null, holding: false, moved: false,
        downX: 0, downY: 0, lastY: 0, lastMoveT: 0,
        downOnBack: false, downLink: null, insideBack: false,
        backHover: false, linkHover: false,
        linkFocus: -1,                   // keyboard-selected link (Tab), -1 = none
        prevTouchAction: "", listeners: []
    };

    // CREDITS button press tracking on the title screen (permanent, single set of listeners)
    var btn = { pointerId: null };
    var btnHover = 0;                      // eased 0..1 highlight for the CREDITS menu item

    // ------------------------------------------------------------ layout

    function measureW(c, str, sp) {
        if (!sp) return c.measureText(str).width;
        var t = 0;
        for (var i = 0; i < str.length; i++) t += c.measureText(str[i]).width;
        return t + sp * (str.length - 1);
    }

    function wrapLines(c, str, maxW, sp) {
        var words = str.split(" ");
        var lines = [], cur = "";
        for (var i = 0; i < words.length; i++) {
            var test = cur ? cur + " " + words[i] : words[i];
            if (cur && measureW(c, test, sp) > maxW) { lines.push(cur); cur = words[i]; }
            else cur = test;
        }
        if (cur) lines.push(cur);
        return lines;
    }

    function buildLayout(w, h) {
        var u = h / 360;
        var maxW = Math.min(w * 0.88, 560 * u);
        var c = ctx;
        c.save();
        c.textBaseline = "middle";

        var entries = buildEntries();
        var items = [], links = [];
        var y = 0;

        for (var i = 0; i < entries.length; i++) {
            var en = entries[i];

            if (en.s === "gap") { y += en.h * u; continue; }
            if (en.s === "rule") {
                y += 26 * u;
                items.push({ kind: "rule", y: y, frac: en.short ? 0.12 : 0.26 });
                y += 1 + 26 * u;
                continue;
            }

            var st = STYLES[en.s];
            var size = st.size * u, sp = st.sp * u, lh = size * st.lh;
            var font = st.weight + " " + size + "px " + FONT;
            c.font = font;
            y += st.before * u;

            var item = { kind: "text", y: y, lines: [], lh: lh };

            if (en.s === "link") {
                // "Source: https://..." on one line; shrink the font if it would overflow.
                var lw = measureW(c, en.label + " ", 0), uw = measureW(c, en.url, 0);
                var f = Math.min(1, maxW / (lw + uw));
                var fs = size * f;
                var ff = st.weight + " " + fs + "px " + FONT;
                c.font = ff;
                lw = measureW(c, en.label + " ", 0); uw = measureW(c, en.url, 0);
                var total = lw + uw, left = w / 2 - total / 2;
                var ly = y + lh / 2;
                item.lines.push({ segs: [
                    { t: en.label + " ", x: left, font: ff, color: C_MUTED, size: fs },
                    { t: en.url, x: left + lw, font: ff, color: C_LINK, size: fs, underline: true }
                ] });
                links.push({ url: en.url, x: left + lw, w: uw, y: ly, hh: Math.max(lh, 16 * u) / 2 + 4 * u });
                item.h = lh;
            } else {
                var lines = wrapLines(c, en.t, maxW, sp);
                for (var k = 0; k < lines.length; k++) {
                    var tw = measureW(c, lines[k], sp);
                    item.lines.push({ segs: [{ t: lines[k], x: w / 2 - tw / 2, font: font, color: st.color, size: size, sp: sp }] });
                }
                item.h = lines.length * lh;
            }
            items.push(item);
            y += item.h + st.after * u;
        }
        c.restore();

        var contentH = y;
        var minS = -h * 0.62;                       // title starts in the lower part of the screen
        var maxS = Math.max(minS, contentH - h * 0.55);
        return { key: w + "x" + h, w: w, h: h, u: u, items: items, links: links, contentH: contentH, minS: minS, maxS: maxS };
    }

    function ensureLayout() {
        var w = GAME_WIDTH, h = GAME_HEIGHT;
        if (S.layout && S.layout.key === w + "x" + h) return;
        var oldRange = S.layout ? (S.layout.maxS - S.layout.minS) : 0;
        var frac = oldRange > 0 ? (S.scroll - S.layout.minS) / oldRange : 0;   // keep reading position on resize
        S.layout = buildLayout(w, h);
        S.minS = S.layout.minS; S.maxS = S.layout.maxS;
        S.scroll = S.minS + frac * (S.maxS - S.minS);
        clampScroll();
    }

    function clampScroll() {
        if (S.scroll < S.minS) { S.scroll = S.minS; if (S.vel < 0) S.vel = 0; }
        if (S.scroll > S.maxS) { S.scroll = S.maxS; if (S.vel > 0) S.vel = 0; }
    }

    // ------------------------------------------------------------ back button (fixed, screen space)

    function backRect() {
        var scale = (typeof gameViewport === "object" && gameViewport.scale) ? gameViewport.scale : 1;
        var h = Math.min(60, Math.max(30, 44 / scale));        // >= 44 CSS px tall for comfortable taps
        var m = Math.max(12, 20 / scale);
        var c = ctx;
        c.save();
        c.font = "800 " + Math.round(h * 0.36) + "px " + FONT;
        var tw = measureW(c, "BACK (ESC)", 1.5);
        c.restore();
        var w = Math.max(h * 3.2, tw + h * 0.9);
        return { x: m, y: GAME_HEIGHT - m - h, w: w, h: h };
    }

    function inRect(r, p, pad) {
        pad = pad || 0;
        return p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;
    }

    function linkAt(p) {
        if (!S.layout) return null;
        var cy = p.y + S.scroll;
        var L = S.layout.links;
        for (var i = 0; i < L.length; i++) {
            var k = L[i];
            if (p.x >= k.x - 4 && p.x <= k.x + k.w + 4 && cy >= k.y - k.hh && cy <= k.y + k.hh) return k;
        }
        return null;
    }

    // ------------------------------------------------------------ update

    function update() {
        if (!S.active) return;
        if (startup.stage !== "title") { close(); return; }      // safety: never stay open over another screen
        ensureLayout();

        var now = performance.now();
        var d = Math.min(0.1, Math.max(0, (now - S.lastT) / 1000));
        S.lastT = now;
        var u = S.layout.u;

        if (!S.holding) {
            if (S.vel !== 0) {                                   // swipe / wheel-drag momentum
                S.scroll += S.vel * d;
                S.vel *= Math.exp(-d * 4.5);
                if (Math.abs(S.vel) < 8) S.vel = 0;
            } else if (now >= S.pauseUntil) {
                S.scroll += AUTO_SPEED * u * d;                  // frame-rate independent auto scroll
            }
        }
        clampScroll();
    }

    // ------------------------------------------------------------ render

    function drawSpaced(c, text, x, y, sp) {
        for (var i = 0; i < text.length; i++) {
            c.fillText(text[i], x, y);
            x += c.measureText(text[i]).width + sp;
        }
    }

    function drawBackground(c, w, h, t) {
        var g = c.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, "#07080b");
        g.addColorStop(0.5, "#13161d");
        g.addColorStop(1, "#0a0b0f");
        c.fillStyle = g;
        c.fillRect(0, 0, w, h);

        // warm street-light glow rising from the bottom, very slow pulse
        var pulse = 0.5 + 0.5 * Math.sin(t * 0.0006);
        var warm = c.createRadialGradient(w * 0.5, h * 1.05, 0, w * 0.5, h * 1.05, w * 0.62);
        warm.addColorStop(0, "rgba(214, 112, 34, " + (0.16 + 0.05 * pulse).toFixed(3) + ")");
        warm.addColorStop(1, "rgba(214, 112, 34, 0)");
        c.fillStyle = warm;
        c.fillRect(0, 0, w, h);

        // cool haze, upper right
        var cool = c.createRadialGradient(w * 0.88, h * 0.05, 0, w * 0.88, h * 0.05, w * 0.5);
        cool.addColorStop(0, "rgba(70, 104, 150, 0.14)");
        cool.addColorStop(1, "rgba(70, 104, 150, 0)");
        c.fillStyle = cool;
        c.fillRect(0, 0, w, h);

        // vignette
        var v = c.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, w * 0.68);
        v.addColorStop(0, "rgba(0, 0, 0, 0)");
        v.addColorStop(1, "rgba(0, 0, 0, 0.55)");
        c.fillStyle = v;
        c.fillRect(0, 0, w, h);
    }

    function render(c) {
        if (!S.active) return;
        ensureLayout();
        var w = GAME_WIDTH, h = GAME_HEIGHT, L = S.layout, u = L.u;
        var now = performance.now();

        c.save();
        c.fillStyle = "#000";
        c.fillRect(0, 0, w, h);
        c.globalAlpha = Math.min(1, (now - S.openedAt) / FADE_IN_MS);

        drawBackground(c, w, h, now);

        // ---- scrolling content (clipped to the screen)
        c.save();
        c.beginPath(); c.rect(0, 0, w, h); c.clip();
        c.textAlign = "left";
        c.textBaseline = "middle";
        var sc = S.scroll;
        for (var i = 0; i < L.items.length; i++) {
            var it = L.items[i];
            var sy = it.y - sc;
            if (it.kind === "rule") {
                if (sy < -4 || sy > h + 4) continue;
                var rw = w * it.frac;
                var rg = c.createLinearGradient(w / 2 - rw, 0, w / 2 + rw, 0);
                rg.addColorStop(0, "rgba(242, 163, 58, 0)");
                rg.addColorStop(0.5, "rgba(242, 163, 58, 0.55)");
                rg.addColorStop(1, "rgba(242, 163, 58, 0)");
                c.fillStyle = rg;
                c.fillRect(w / 2 - rw, sy, rw * 2, 1);
                continue;
            }
            if (sy + it.h < -4 || sy > h + 4) continue;           // culled
            for (var li = 0; li < it.lines.length; li++) {
                var line = it.lines[li];
                var ly = sy + li * it.lh + it.lh / 2;
                for (var si = 0; si < line.segs.length; si++) {
                    var sg = line.segs[si];
                    c.font = sg.font;
                    c.fillStyle = sg.color;
                    if (sg.sp) drawSpaced(c, sg.t, sg.x, ly, sg.sp);
                    else c.fillText(sg.t, sg.x, ly);
                    if (sg.underline) c.fillRect(sg.x, ly + sg.size * 0.58, c.measureText(sg.t).width, 1);
                }
            }
        }
        // keyboard-selected link
        if (S.linkFocus >= 0 && L.links[S.linkFocus]) {
            var fk = L.links[S.linkFocus], fy = fk.y - sc;
            c.strokeStyle = "rgba(242, 163, 58, 0.95)";
            c.lineWidth = 1.5;
            c.strokeRect(fk.x - 5, fy - fk.hh + 3, fk.w + 10, fk.hh * 2 - 6);
        }
        c.restore();

        // ---- soft fades where text enters / leaves the screen
        var tf = c.createLinearGradient(0, 0, 0, 42 * u);
        tf.addColorStop(0, "rgba(7, 8, 11, 1)");
        tf.addColorStop(1, "rgba(7, 8, 11, 0)");
        c.fillStyle = tf;
        c.fillRect(0, 0, w, 42 * u);
        var bf = c.createLinearGradient(0, h - 70 * u, 0, h);
        bf.addColorStop(0, "rgba(10, 11, 15, 0)");
        bf.addColorStop(1, "rgba(10, 11, 15, 0.96)");
        c.fillStyle = bf;
        c.fillRect(0, h - 70 * u, w, 70 * u);

        // ---- fixed BACK button (screen space, never scrolls)
        var r = backRect();
        var pressed = S.downOnBack && S.pointerId !== null && S.insideBack;
        var hot = pressed || S.backHover;
        c.save();
        if (pressed) c.translate(0, 1);
        c.fillStyle = pressed ? "rgba(46, 30, 12, 0.92)" : "rgba(10, 11, 16, 0.82)";
        c.fillRect(r.x, r.y, r.w, r.h);
        if (hot) {
            var hg = c.createLinearGradient(r.x, 0, r.x + r.w, 0);
            hg.addColorStop(0, "rgba(242, 163, 58, 0)");
            hg.addColorStop(0.5, "rgba(242, 163, 58, 0.24)");
            hg.addColorStop(1, "rgba(242, 163, 58, 0)");
            c.fillStyle = hg;
            c.fillRect(r.x, r.y, r.w, r.h);
        }
        c.lineWidth = 1.5;
        c.strokeStyle = hot ? "rgba(242, 163, 58, 0.95)" : "rgba(242, 163, 58, 0.6)";
        c.strokeRect(r.x + 0.75, r.y + 0.75, r.w - 1.5, r.h - 1.5);
        var fsz = Math.round(r.h * 0.36);
        c.font = "800 " + fsz + "px " + FONT;
        c.textBaseline = "middle";
        c.textAlign = "left";
        c.fillStyle = C_TEXT;
        var lw = measureW(c, "BACK (ESC)", 1.5);
        drawSpaced(c, "BACK (ESC)", r.x + (r.w - lw) / 2, r.y + r.h / 2 + 1, 1.5);
        c.restore();

        // key legend, right of BACK
        var hmax = w - (r.x + r.w + 16) - r.x;
        if (hmax > 60) {
            c.save();
            c.font = "600 10px " + FONT;
            c.textAlign = "right";
            c.textBaseline = "middle";
            c.fillStyle = C_MUTED;
            c.fillText("Tab Select link   Enter Open   \u2191\u2193 Scroll", w - r.x, r.y + r.h / 2, hmax);
            c.restore();
        }

        c.restore();
    }

    // ------------------------------------------------------------ input while open

    function stop(e) {
        e.stopImmediatePropagation();
        if (e.cancelable) e.preventDefault();
    }

    function setCursor() {
        canvas.style.cursor = (S.backHover || S.linkHover) ? "pointer" : "";
    }

    function releasePointer(e) {
        if (S.pointerId !== null) {
            try { canvas.releasePointerCapture(S.pointerId); } catch (err) { }
        }
        S.pointerId = null;
        S.holding = false;
        S.downOnBack = false;
        S.downLink = null;
        S.insideBack = false;
    }

    // Accept events whose target is the canvas OR the stage (gameContainer).
    // After pause → quit to title, HUD pointer capture can leave e.target as
    // the stage; rejecting those made BACK inert until a full reload.
    function isOurPointerTarget(e) {
        if (!e || !e.target) return false;
        if (e.target === canvas) return true;
        if (typeof gameStage !== "undefined" && gameStage &&
            (e.target === gameStage || (gameStage.contains && gameStage.contains(e.target)))) {
            return true;
        }
        return false;
    }

    function onPointerDown(e) {
        if (!isOurPointerTarget(e)) return;
        stop(e);
        if (S.pointerId !== null) return;                          // a second finger is ignored
        if (e.pointerType === "mouse" && e.button !== 0) return;
        S.pointerId = e.pointerId;
        S.holding = true;                                          // touch-and-hold pauses auto scroll
        S.moved = false;
        S.vel = 0;
        S.downX = e.clientX; S.downY = e.clientY;
        var p = clientToLogical(e.clientX, e.clientY);
        S.lastY = p.y; S.lastMoveT = performance.now();
        S.downOnBack = inRect(backRect(), p, 3);
        S.insideBack = S.downOnBack;
        S.downLink = S.downOnBack ? null : linkAt(p);
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { }
    }

    function onPointerMove(e) {
        var mine = (S.pointerId !== null && e.pointerId === S.pointerId);
        if (!mine && !isOurPointerTarget(e)) return;
        stop(e);
        var p = clientToLogical(e.clientX, e.clientY);

        if (!mine) {                                               // mouse hover
            if (S.pointerId === null && (e.pointerType === "mouse" || e.pointerType === "pen")) {
                S.backHover = inRect(backRect(), p, 3);
                S.linkHover = !S.backHover && !!linkAt(p);
                setCursor();
            }
            return;
        }

        S.insideBack = inRect(backRect(), p, 3);
        var dist = Math.hypot(e.clientX - S.downX, e.clientY - S.downY);
        if (!S.moved && dist > DRAG_THRESHOLD_PX) S.moved = true;
        if (S.moved && !S.downOnBack) {
            var now = performance.now();
            var dy = p.y - S.lastY;
            var dts = Math.max(0.001, (now - S.lastMoveT) / 1000);
            S.scroll -= dy;                                        // content follows the finger 1:1
            S.vel = 0.7 * S.vel + 0.3 * (-dy / dts);               // momentum estimate for release
            clampScroll();
            S.lastMoveT = now;
        }
        S.lastY = p.y;
    }

    function onPointerUp(e) {
        if (S.pointerId === null || e.pointerId !== S.pointerId) { if (isOurPointerTarget(e)) stop(e); return; }
        stop(e);
        var p = clientToLogical(e.clientX, e.clientY);
        var now = performance.now();
        var wasMoved = S.moved, onBack = S.downOnBack, dl = S.downLink;
        var flick = wasMoved && (now - S.lastMoveT) < 90;           // finger still moving when released
        var vel = S.vel;

        releasePointer(e);
        S.pauseUntil = now + RESUME_DELAY_MS;
        S.vel = (flick && !onBack) ? Math.max(-900, Math.min(900, vel)) : 0;

        if (!wasMoved) {
            if (onBack && inRect(backRect(), p, 3)) { close(); return; }
            if (dl && linkAt(p) === dl) {
                try { window.open(dl.url, "_blank", "noopener,noreferrer"); } catch (err) { }
            }
        }
    }

    function onPointerCancel(e) {
        if (S.pointerId !== null && e.pointerId === S.pointerId) {
            stop(e);
            releasePointer(e);
            S.vel = 0;
            S.pauseUntil = performance.now() + RESUME_DELAY_MS;
        } else if (isOurPointerTarget(e)) stop(e);
    }

    function onWheel(e) {
        if (e.ctrlKey) return;                                      // browser zoom still works
        stop(e);
        var scale = (typeof gameViewport === "object" && gameViewport.scale) ? gameViewport.scale : 1;
        var dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 16;                           // lines -> px
        else if (e.deltaMode === 2) dy *= window.innerHeight;      // pages -> px
        S.scroll += dy / scale;
        S.vel = 0;
        S.pauseUntil = performance.now() + WHEEL_RESUME_MS;
        clampScroll();
    }

    function onKeyDown(e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;             // browser shortcuts still work
        stop(e);
        if (e.key === "Escape" || e.code === "Escape") { close(); return; }
        // Tab / Shift+Tab selects a link, Enter opens it (Up / Down keep scrolling the credits).
        if (e.key === "Tab") {
            ensureLayout();
            var nl = S.layout.links.length;
            if (nl) {
                S.linkFocus = e.shiftKey ? (S.linkFocus <= 0 ? nl - 1 : S.linkFocus - 1) : (S.linkFocus + 1) % nl;
                S.scroll = S.layout.links[S.linkFocus].y - GAME_HEIGHT * 0.5;
                S.vel = 0;
                S.pauseUntil = performance.now() + WHEEL_RESUME_MS;
                clampScroll();
            }
            return;
        }
        if (e.key === "Enter") {
            if (!e.repeat && S.linkFocus >= 0 && S.layout && S.layout.links[S.linkFocus]) {
                try { window.open(S.layout.links[S.linkFocus].url, "_blank", "noopener,noreferrer"); } catch (err) { }
            }
            return;
        }
        var h = GAME_HEIGHT, step = 0;
        if (e.key === "ArrowDown") step = 48;
        else if (e.key === "ArrowUp") step = -48;
        else if (e.key === "PageDown") step = h * 0.8;
        else if (e.key === "PageUp") step = -h * 0.8;
        else if (e.key === "Home") { S.scroll = S.minS; S.vel = 0; S.pauseUntil = performance.now() + WHEEL_RESUME_MS; return; }
        else if (e.key === "End") { S.scroll = S.maxS; S.vel = 0; return; }
        if (step) {
            S.scroll += step; S.vel = 0;
            S.pauseUntil = performance.now() + WHEEL_RESUME_MS;
            clampScroll();
        }
    }

    // Touch events: pointer events do the work; these only stop page scrolling / gesture
    // handlers on the canvas (important.js has touch listeners on it).
    function onTouch(e) { if (isOurPointerTarget(e)) stop(e); }
    function onContextMenu(e) { if (isOurPointerTarget(e)) e.preventDefault(); }
    function onBlur() {                                            // lost focus mid-hold: never stay paused
        releasePointer();
        S.vel = 0;
    }

    function listen(target, type, fn, opts) {
        target.addEventListener(type, fn, opts);
        S.listeners.push([target, type, fn, opts]);
    }

    function removeListeners() {
        for (var i = 0; i < S.listeners.length; i++) {
            var l = S.listeners[i];
            l[0].removeEventListener(l[1], l[2], l[3]);
        }
        S.listeners.length = 0;
    }

    // ------------------------------------------------------------ open / close

    function open() {
        if (S.active || startup.stage !== "title") return;
        S.active = true;
        S.linkFocus = -1;

        // Park the title screen's own interaction state.
        startup.hoverIdx = -1; startup.pressIdx = -1; startup.pressInside = false;
        btnHover = 0; startup.hover[CREDITS_MENU_INDEX] = 0;
        btn.pointerId = null;

        // Clear any HUD pointer capture left over from gameplay / pause so BACK works.
        if (typeof CanvasUI !== "undefined" && CanvasUI.cancelAllPresses) CanvasUI.cancelAllPresses();

        S.layout = null; S.vel = 0; S.holding = false; S.pointerId = null;
        S.backHover = false; S.linkHover = false;
        S.lastT = S.openedAt = performance.now();
        S.pauseUntil = 0;
        S.scroll = 0;
        ensureLayout();
        S.scroll = S.minS;                                          // always start at the beginning

        S.prevTouchAction = canvas.style.touchAction;
        canvas.style.touchAction = "none";
        canvas.style.cursor = "";

        var cap = { capture: true, passive: false };
        listen(window, "pointerdown", onPointerDown, cap);
        listen(window, "pointermove", onPointerMove, cap);
        listen(window, "pointerup", onPointerUp, cap);
        listen(window, "pointercancel", onPointerCancel, cap);
        listen(window, "wheel", onWheel, cap);
        listen(window, "keydown", onKeyDown, cap);
        listen(window, "touchstart", onTouch, cap);
        listen(window, "touchmove", onTouch, cap);
        listen(window, "touchend", onTouch, cap);
        listen(window, "touchcancel", onTouch, cap);
        listen(window, "contextmenu", onContextMenu, cap);
        listen(window, "blur", onBlur, false);
    }

    function close() {
        if (!S.active) return;
        S.active = false;
        removeListeners();
        releasePointer();
        S.vel = 0; S.layout = null;
        canvas.style.touchAction = S.prevTouchAction;
        canvas.style.cursor = "";
        S.backHover = false; S.linkHover = false;

        // Title screen is handed back untouched: same stage, no menu item highlighted.
        startup.hoverIdx = -1; startup.pressIdx = -1; startup.pressInside = false;
        btn.pointerId = null;
    }

    // ------------------------------------------------------------ title-screen integration

    // CREDITS menu item: press + release on it opens the screen.
    // Registered once; they ignore everything while credits are open.
    canvas.addEventListener("pointerdown", function (e) {
        if (S.active || startup.stage !== "title" || typeof startupHitIndex !== "function") return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (startupHitIndex(e) === CREDITS_MENU_INDEX) btn.pointerId = e.pointerId;
    });
    canvas.addEventListener("pointerup", function (e) {
        if (btn.pointerId === null || e.pointerId !== btn.pointerId) return;
        btn.pointerId = null;
        if (S.active || startup.stage !== "title") return;
        if (startupHitIndex(e) === CREDITS_MENU_INDEX) open();
    });
    canvas.addEventListener("pointercancel", function () { btn.pointerId = null; });
    canvas.addEventListener("pointermove", function (e) {
        if (S.active || startup.stage !== "title" || typeof startupHitIndex !== "function") return;
        if ((e.pointerType === "mouse" || e.pointerType === "pen") && startupHitIndex(e) === CREDITS_MENU_INDEX) {
            canvas.style.cursor = "pointer";
        }
    });

    // Hook the existing startup-flow update/draw (called by main.js every frame).
    var origUpdate = window.updateStartupFlow;
    var origDraw = window.drawStartupFlow;
    if (typeof origUpdate !== "function" || typeof origDraw !== "function") {
        console.warn("[Credits] startup flow functions not found - credits screen not hooked in");
        return;
    }

    window.updateStartupFlow = function (dt) {
        if (S.active) { update(); return true; }                   // credits own the frame
        var r = origUpdate.apply(this, arguments);
        if (startup.stage === "title") {                           // hover highlight for the CREDITS item
            var on = (startup.hoverIdx === CREDITS_MENU_INDEX);
            var k = 1 - Math.exp(-(Math.min(dt, 4) / 60) * 14);
            btnHover += ((on ? 1 : 0) - btnHover) * k;
            startup.hover[CREDITS_MENU_INDEX] = btnHover;
        }
        return r;
    };

    window.drawStartupFlow = function (c) {
        if (S.active) { render(c); return true; }
        return origDraw.apply(this, arguments);
    };

    window.Credits = { open: open, close: close, isActive: function () { return S.active; }, update: update, render: render };
})();
