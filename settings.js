// ============================================================
// StreetBound - settings screen (settings.js)
//
// Canvas-drawn, opened by the SETTINGS item of the title menu exactly like
// credits.js opens Credits:
//
//   - The SETTINGS item (startup.stage === "title", TITLE_MENU_LABELS[1])
//     opens it on press + release.
//   - updateStartupFlow / drawStartupFlow (important.js) are wrapped, so while
//     the screen is open the EXISTING game loop calls update()/render().
//   - While open, capture-phase listeners on window swallow pointer / touch /
//     wheel / key events so nothing reaches the title menu or the game.
//   - startup.stage is never changed: closing returns to the title screen as it
//     was (no reload, no loading screen, no montage restart).
//
// Buttons are drawn with CanvasUI (canvasButtons.js): CanvasUI.drawControl.
//
// GENERAL + INPUT + QUALITY are connected to the game (see "connecting values to the
// game" below).
//   volume              master multiplier for every HTMLMediaElement + the river
//                       Web Audio gain (important.js reads GameSettings.masterVolume())
//   gameIntro           important.js startupBeginMontage() skips the city montage when OFF
//   joystickSensitivity important.js sbJoystickUpdate() scales throw + dead zone
//   controlMode         calls the game's own setControlMode() (its own storage key stays
//                       the source of truth; this screen follows it)
//   QUALITY             every Quality value is published live on window.SBQuality
//                       (fps 30|60, lightOcclusion, riverAnimation,
//                       vehicleEffects, npcCarCount "low"|"normal"); the game files read it.
//                       A toggle row may carry  states:[{value,label} (off), {value,label} (on)]
//                       to show/store two named values instead of ON/OFF.
// Values are saved through the one existing save() / STORAGE_KEY.
//
// ---------------------------------------------------------------- EXTENDING
// The whole page is generated from SCHEMA (sections -> rows). To add an option
// or a section, add an entry; no drawing / input / saving code changes:
//
//   slider  { id, type:"slider", label, min, max, step, def }
//   toggle  { id, type:"toggle", label, def }
//   choice  { id, type:"choice", label?, def, options:[{value,label}, ...] }
//   button  { id, type:"button", label, buttonLabel, action:"<name in ACTIONS>" }
//
// Optional on a row:
//   customOf: { row:"<choice id>", value:"<option value>" }
//        manually changing this row sets that choice row to that value
//        (used by the Quality toggles -> "custom").
// Optional on a choice row (preset behaviour):
//   linked:  ["<row id>", ...]        rows driven by the preset
//   presets: { <option value>: true|false, ... }   value given to every linked row
//
// At runtime:  GameSettings.addSection({id,title,rows:[...]})
//              GameSettings.addRow("<section id>", row)
//              GameSettings.addAction("<name>", fn)
//              GameSettings.shortcuts.push({ action:"Jump", keys:"Space" })
//
// Public interface (window.GameSettings):
//   open() / close() / isActive() / update() / render(c)
//   get(id)  current value (loads the saved settings on first use)
//   getAll() copy of every value        defaults() copy of the defaults
//   STORAGE_KEY
// ============================================================
(function () {
    "use strict";
    if (window.GameSettings) return;
    console.log("streetbound-settings3-general-input-quality-wired");

    if (typeof canvas === "undefined" || typeof ctx === "undefined" ||
        typeof startup === "undefined" || typeof clientToLogical !== "function") {
        console.warn("[Settings] core globals missing - settings screen not installed");
        return;
    }
    if (typeof CanvasUI === "undefined" || typeof CanvasUI.drawControl !== "function") {
        console.warn("[Settings] CanvasUI.drawControl missing - settings screen not installed");
        return;
    }

    // ------------------------------------------------------------ constants

    var FONT = (typeof TITLE_FONT === "string")
        ? TITLE_FONT : "'Segoe UI','Helvetica Neue',Arial,sans-serif";

    var SETTINGS_MENU_INDEX = 1;         // PLAY GAME / SETTINGS / CREDITS
    var STORAGE_KEY = "streetbound.settings";
    var STORAGE_VERSION = 1;
    var DRAG_THRESHOLD_PX = 7;           // CSS px of movement before a press becomes a drag
    var FADE_IN_MS = 300;

    var C_AMBER = "#f2a33a";
    var C_AMBER_SOFT = "#d99a52";
    var C_TEXT = "#f1ece1";
    var C_MUTED = "#8d939e";

    // ------------------------------------------------------------ content

    var SCHEMA = [
        {
            id: "general", title: "General", rows: [
                { id: "volume", type: "slider", label: "Sounds", min: 0, max: 100, step: 1, def: 100 },
                { id: "gameIntro", type: "toggle", label: "Game intro on start", def: true }
            ]
        },
        {
            id: "input", title: "Input", rows: [
                { id: "joystickSensitivity", type: "slider", label: "Joystick sensitivity", min: 0, max: 100, step: 1, def: 50 },
                { id: "keyboardShortcuts", type: "button", label: "Keyboard shortcuts", buttonLabel: "VIEW", keyHint: "K", action: "shortcuts" },
                {
                    id: "controlMode", type: "choice", label: "Controls mode", def: "screen",
                    options: [{ value: "screen", label: "Screen relative" }, { value: "object", label: "Object relative" }]
                }
            ]
        },
        {
            id: "quality", title: "Quality", rows: [
                {
                    id: "qualityPreset", type: "choice", def: "normal",
                    options: [{ value: "low", label: "Low" }, { value: "normal", label: "Normal" }, { value: "custom", label: "Custom" }],
                    linked: ["fps", "lightOcclusion", "riverAnimation", "vehicleEffects", "npcCarCount"],
                    presets: { low: false, normal: true }          // Custom: leaves the toggles alone
                },
                { id: "fps", type: "toggle", label: "FPS (30/60)", def: 60, states: [{ value: 30, label: "30" }, { value: 60, label: "60" }], customOf: { row: "qualityPreset", value: "custom" } },
                { id: "lightOcclusion", type: "toggle", label: "Light occlusion", def: true, customOf: { row: "qualityPreset", value: "custom" } },
                { id: "riverAnimation", type: "toggle", label: "River animation", def: true, customOf: { row: "qualityPreset", value: "custom" } },
                { id: "vehicleEffects", type: "toggle", label: "Vehicle effects", def: true, customOf: { row: "qualityPreset", value: "custom" } },
                { id: "npcCarCount", type: "toggle", label: "Npc/cars count (low/normal)", def: "normal", states: [{ value: "low", label: "LOW" }, { value: "normal", label: "NORMAL" }], customOf: { row: "qualityPreset", value: "custom" } }
            ]
        }
    ];

    // List shown by "Keyboard shortcuts" (rows with header:true are section titles).
    // Built from the ONE shared list in important.js (SB_SHORTCUTS), the same list
    // that fills the SPACE popup, so the two can never disagree.
    var SHORTCUTS = (typeof sbShortcutsFlat === "function") ? sbShortcutsFlat() : [];

    // Named actions for "button" rows.
    var ACTIONS = {
        shortcuts: function () { openList("KEYBOARD SHORTCUTS", SHORTCUTS); }
    };

    // ------------------------------------------------------------ values + saving

    var V = {};                // current values, by row id
    var ROWS = {};             // row id -> row definition
    var loaded = false;

    function rebuildIndex() {
        ROWS = {};
        for (var i = 0; i < SCHEMA.length; i++) {
            var rows = SCHEMA[i].rows;
            for (var k = 0; k < rows.length; k++) ROWS[rows[k].id] = rows[k];
        }
    }

    function hasValue(row) { return row.type !== "button"; }

    // Toggle rows: plain ON/OFF booleans, or two named values (row.states = [off, on]).
    function toggleOn(row) {
        if (row.states) return V[row.id] === row.states[1].value;
        return !!V[row.id];
    }
    function boolToVal(row, b) {
        return row.states ? row.states[b ? 1 : 0].value : !!b;
    }

    function defaultsObj() {
        var d = {};
        for (var id in ROWS) if (hasValue(ROWS[id])) d[id] = ROWS[id].def;
        return d;
    }

    // Returns a valid value for the row, or the default if `v` is unusable.
    function sanitize(row, v) {
        if (row.type === "slider") {
            v = Number(v);
            if (!isFinite(v)) return row.def;
            var step = row.step || 1;
            v = Math.round((v - row.min) / step) * step + row.min;
            return Math.max(row.min, Math.min(row.max, v));
        }
        if (row.type === "toggle") {
            if (row.states) {
                for (var si = 0; si < 2; si++) if (row.states[si].value === v) return v;
                if (typeof v === "boolean") return row.states[v ? 1 : 0].value;   // old ON/OFF save
                return row.def;
            }
            return (typeof v === "boolean") ? v : row.def;
        }
        if (row.type === "choice") {
            for (var i = 0; i < row.options.length; i++) if (row.options[i].value === v) return v;
            return row.def;
        }
        return row.def;
    }

    // A preset must agree with its toggles (a hand-edited save could not).
    function normalizePresets() {
        for (var id in ROWS) {
            var row = ROWS[id];
            if (row.type !== "choice" || !row.presets) continue;
            var p = row.presets[V[id]];
            if (p === undefined) continue;
            for (var i = 0; i < row.linked.length; i++) V[row.linked[i]] = boolToVal(ROWS[row.linked[i]], !!p);
        }
    }

    // Reads localStorage; anything missing / invalid falls back to the default.
    function load() {
        rebuildIndex();
        var saved = null;
        try {
            var raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                var obj = JSON.parse(raw);
                if (obj && typeof obj === "object" && obj.values && typeof obj.values === "object") saved = obj.values;
            }
        } catch (e) { saved = null; }

        V = {};
        for (var id in ROWS) {
            var row = ROWS[id];
            if (!hasValue(row)) continue;
            V[id] = (saved && Object.prototype.hasOwnProperty.call(saved, id)) ? sanitize(row, saved[id]) : row.def;
        }
        normalizePresets();
        loaded = true;
        syncFromGame();                                    // control mode: the game's own saved value wins
        if (V.volume !== undefined) APPLY.volume(V.volume);
        publishQuality();
    }

    function save() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, values: V }));
        } catch (e) { /* private mode / quota: settings just stay in memory */ }
    }

    function ensureLoaded() { if (!loaded) load(); }

    // ------------------------------------------------------------ connecting values to the game

    // ---- Quality: one plain object the game files read every frame (no function calls,
    // no storage reads). Missing object / missing key = default (everything ON, 60, normal).
    var lastShadow = null;
    function publishQuality() {
        var q = window.SBQuality || (window.SBQuality = {});
        q.fps = (V.fps === 30) ? 30 : 60;
        q.lightOcclusion = V.lightOcclusion !== false;
        q.shadowDarkening = V.qualityPreset !== "low";   // no switch: follows the preset
        q.riverAnimation = V.riverAnimation !== false;
        q.vehicleEffects = V.vehicleEffects !== false;
        q.npcCarCount = (V.npcCarCount === "low") ? "low" : "normal";   // read by initSpawns() (entities.js)
        if (lastShadow !== q.shadowDarkening) {
            lastShadow = q.shadowDarkening;
            // ON again mid-game: starts the one-off map analysis if it never ran.
            if (window.ShadowLighting && typeof ShadowLighting.setEnabled === "function") ShadowLighting.setEnabled(q.shadowDarkening);
        }
    }

    // ---- Sounds: ONE master multiplier for all audio.
    // Every sound in the game sets `audio.volume = x` itself (pools, sirens, engine hum,
    // fire, phone sound, river fallback, montage music, bgMusic). Rather than editing every
    // call site, HTMLMediaElement.volume is wrapped once: the game still reads and writes the
    // volume it asked for, the element actually plays at (asked * master). Elements that never
    // set a volume are picked up on their first play().
    var master = 1;                                     // Sounds slider as 0..1
    var REQ = "__sbReqVol";                             // volume the game asked for, per element
    var mediaRefs = [], pruneAt = 64, hookInstalled = false, nativeGet = null, nativeSet = null;

    function trackMedia(el) {
        if (typeof WeakRef !== "function") return;
        if (mediaRefs.length >= pruneAt) {
            var live = [];
            for (var i = 0; i < mediaRefs.length; i++) if (mediaRefs[i].deref()) live.push(mediaRefs[i]);
            mediaRefs = live;
            pruneAt = Math.max(64, mediaRefs.length * 2);
        }
        mediaRefs.push(new WeakRef(el));
    }

    function adoptMedia(el) {                           // element created before the hook / never given a volume
        try {
            var cur = nativeGet.call(el);
            el[REQ] = cur;
            trackMedia(el);
            nativeSet.call(el, cur * master);
        } catch (e) { }
    }

    function installVolumeHook() {
        if (hookInstalled || typeof HTMLMediaElement === "undefined") return;
        var proto = HTMLMediaElement.prototype;
        var d = Object.getOwnPropertyDescriptor(proto, "volume");
        var origPlay = proto.play;
        if (!d || typeof d.get !== "function" || typeof d.set !== "function" || typeof origPlay !== "function") return;
        nativeGet = d.get; nativeSet = d.set;
        hookInstalled = true;
        Object.defineProperty(proto, "volume", {
            configurable: true, enumerable: d.enumerable,
            get: function () { var r = this[REQ]; return (r === undefined) ? nativeGet.call(this) : r; },
            set: function (v) {
                var n = +v;
                if (!(n >= 0 && n <= 1)) { nativeSet.call(this, v); return; }   // invalid: the browser throws exactly as before
                if (this[REQ] === undefined) trackMedia(this);
                this[REQ] = n;
                nativeSet.call(this, n * master);
            }
        });
        proto.play = function () {
            if (this[REQ] === undefined) adoptMedia(this);
            return origPlay.apply(this, arguments);
        };
    }

    function applyVolumeToMedia() {
        if (!hookInstalled) return;
        if (typeof bgMusic !== "undefined" && bgMusic) {           // created in main.js before this file runs
            if (bgMusic[REQ] === undefined) adoptMedia(bgMusic);
            try { nativeSet.call(bgMusic, bgMusic[REQ] * master); } catch (e) { }
        }
        var live = [];
        for (var i = 0; i < mediaRefs.length; i++) {
            var el = mediaRefs[i].deref();
            if (!el) continue;
            live.push(mediaRefs[i]);
            try { nativeSet.call(el, el[REQ] * master); } catch (e) { }
        }
        mediaRefs = live;
    }

    // ---- Controls mode: the game already owns this (setControlMode saves it under its own
    // key and the first-time panel / map panel / keys 1+2 change it). This screen mirrors it.
    function syncFromGame() {
        if (typeof controlMode !== "undefined" && typeof CONTROL_MODE_OBJECT !== "undefined") {
            V.controlMode = (controlMode === CONTROL_MODE_OBJECT) ? "object" : "screen";
        }
    }

    // Applied by setValue() the moment a row changes. gameIntro and joystickSensitivity need
    // no push: important.js reads them live through GameSettings.get().
    var APPLY = {
        volume: function (v) { master = Math.max(0, Math.min(1, v / 100)); applyVolumeToMedia(); },
        controlMode: function (v) {
            if (typeof setControlMode === "function" && typeof CONTROL_MODE_OBJECT !== "undefined") {
                setControlMode(v === "object" ? CONTROL_MODE_OBJECT : CONTROL_MODE_SCREEN);
            }
        }
    };

    // The one place values change (UI taps and slider drags both go through it).
    function setValue(row, val) {
        V[row.id] = sanitize(row, val);
        if (APPLY[row.id]) APPLY[row.id](V[row.id]);      // General + Input: act on the game at once
        if (row.type === "choice" && row.presets && row.presets[V[row.id]] !== undefined) {
            for (var i = 0; i < row.linked.length; i++) V[row.linked[i]] = boolToVal(ROWS[row.linked[i]], !!row.presets[V[row.id]]);
        }
        if (row.customOf) V[row.customOf.row] = row.customOf.value;
        publishQuality();                                  // Quality: act on the game at once
    }

    // ------------------------------------------------------------ state

    function holder() { return { scroll: 0, vel: 0, min: 0, max: 0 }; }

    var S = {
        active: false,
        main: holder(),                  // page scroll
        modal: null,                     // { title, rows, scroll holder } while a popup is open
        lastT: 0, openedAt: 0,
        layout: null,
        hoverCtl: null, backHover: false, closeHover: false,
        focus: -1, kbd: false,           // keyboard focus: index into layout.ctls
        prevTouchAction: "", listeners: []
    };
    var P = {                            // the one pointer being tracked
        id: null, hit: null, inside: false, mode: "none",   // none | undecided | scroll | slider
        downX: 0, downY: 0, lastY: 0, lastMoveT: 0, mouse: false
    };
    var btn = { pointerId: null };       // SETTINGS press tracking on the title screen
    var btnHover = 0;                    // eased 0..1 highlight for the SETTINGS menu item

    // ------------------------------------------------------------ helpers

    function vpScale() {
        return (typeof gameViewport === "object" && gameViewport.scale) ? gameViewport.scale : 1;
    }

    function measureW(c, str, sp) {
        if (!sp) return c.measureText(str).width;
        var t = 0;
        for (var i = 0; i < str.length; i++) t += c.measureText(str[i]).width;
        return t + sp * (str.length - 1);
    }

    function drawSpaced(c, text, x, y, sp) {
        for (var i = 0; i < text.length; i++) {
            c.fillText(text[i], x, y);
            x += c.measureText(text[i]).width + sp;
        }
    }

    function inRect(r, p, pad) {
        pad = pad || 0;
        return p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;
    }

    function backRect() {                // same geometry as the Credits BACK button
        var scale = vpScale();
        var h = Math.min(60, Math.max(30, 44 / scale));
        var m = Math.max(12, 20 / scale);
        var c = ctx;
        c.save();
        c.font = "800 " + Math.round(h * 0.36) + "px " + FONT;
        var tw = measureW(c, "BACK (ESC)", 1.5);
        c.restore();
        var w = Math.max(h * 3.2, tw + h * 0.9);
        return { x: m, y: GAME_HEIGHT - m - h, w: w, h: h };
    }

    // ------------------------------------------------------------ layout (content coordinates)

    function buildLayout(w, h) {
        var u = h / 360, scale = vpScale();
        var maxW = Math.min(w * 0.88, 560 * u);
        var x0 = (w - maxW) / 2, x1 = x0 + maxW;
        var rowH = Math.max(38 * u, 44 / scale);          // >= 44 CSS px tall: comfortable taps
        var btnH = rowH - 6 * u;
        var items = [], ctls = [];
        var c = ctx;
        c.save();

        var y = 26 * u;
        items.push({ kind: "title", y: y, h: 34 * u, text: "SETTINGS" });
        y += 34 * u + 22 * u;

        for (var si = 0; si < SCHEMA.length; si++) {
            var sec = SCHEMA[si];
            if (si > 0) {
                y += 18 * u;
                items.push({ kind: "rule", y: y });
                y += 1 + 22 * u;
            }
            items.push({ kind: "section", y: y, h: 24 * u, text: sec.title.toUpperCase() });
            y += 24 * u + 8 * u;

            for (var ri = 0; ri < sec.rows.length; ri++) {
                var row = sec.rows[ri];
                var last = (ri === sec.rows.length - 1);
                var item = { kind: "row", row: row, y: y, x0: x0, x1: x1, divider: !last };

                if (row.type === "toggle" || row.type === "button") {
                    var bw = (row.type === "toggle") ? ((row.states && row.states[1].label.length > 3) ? 84 * u : 64 * u) : 84 * u;
                    item.h = rowH;
                    item.labelMaxW = maxW - bw - 14 * u;
                    ctls.push({ row: row, type: row.type, rect: { x: x1 - bw, y: y + (rowH - btnH) / 2, w: bw, h: btnH } });
                } else if (row.type === "slider") {
                    item.h = rowH;
                    c.font = "500 14px " + FONT;
                    var lw = c.measureText(row.label).width;
                    var valueW = 40 * u;
                    var trackX = Math.max(x0 + lw + 18 * u, x0 + maxW * 0.40);
                    var trackW = x1 - valueW - 10 * u - trackX;
                    item.labelMaxW = trackX - x0 - 10 * u;
                    item.valueX = x1;
                    ctls.push({
                        row: row, type: "slider",
                        track: { x: trackX, w: trackW, cy: y + rowH / 2 },
                        rect: { x: trackX - 12 * u, y: y, w: trackW + 24 * u, h: rowH }
                    });
                } else if (row.type === "choice") {
                    var labelH = row.label ? 24 * u : 0;
                    item.h = labelH + btnH + 8 * u;
                    item.labelH = labelH;
                    var n = row.options.length, gap = 8 * u;
                    var ow = (maxW - gap * (n - 1)) / n;
                    for (var oi = 0; oi < n; oi++) {
                        ctls.push({
                            row: row, type: "option", value: row.options[oi].value, label: row.options[oi].label,
                            rect: { x: x0 + oi * (ow + gap), y: y + labelH, w: ow, h: btnH }
                        });
                    }
                } else {
                    item.h = rowH;                // unknown type: reserve the space, draw nothing
                }
                items.push(item);
                y += item.h;
            }
        }
        c.restore();

        // Keep the end of the page clear of the fixed BACK button.
        var backTop = backRect().y;
        var contentH = y + (h - backTop) + 10 * u;
        var holderMax = Math.max(0, contentH - h);
        return { key: w + "x" + h, w: w, h: h, u: u, items: items, ctls: ctls, backTop: backTop,
                 contentH: contentH, max: holderMax, x0: x0, x1: x1 };
    }

    function ensureLayout() {
        var w = GAME_WIDTH, h = GAME_HEIGHT;
        if (S.layout && S.layout.key === w + "x" + h) return;
        S.layout = buildLayout(w, h);
        S.main.min = 0; S.main.max = S.layout.max;
        clampHolder(S.main);
    }

    function clampHolder(hd) {
        if (hd.scroll < hd.min) { hd.scroll = hd.min; if (hd.vel < 0) hd.vel = 0; }
        if (hd.scroll > hd.max) { hd.scroll = hd.max; if (hd.vel > 0) hd.vel = 0; }
    }

    // ------------------------------------------------------------ popup list (keyboard shortcuts)

    function openList(title, rows) {
        S.modal = { title: title, rows: rows, h: holder() };
        S.closeHover = false;
    }

    function closeList() {
        S.modal = null;
        S.closeHover = false;
    }

    function modalLayout() {
        var w = GAME_WIDTH, h = GAME_HEIGHT, scale = vpScale();
        var pw = Math.min(w * 0.84, 380);
        var pad = 16, titleH = 40, rowH = 32;
        var btnH = Math.max(34, 44 / scale);
        var listH = S.modal.rows.length * rowH;
        var ph = Math.min(h - 24, titleH + listH + btnH + pad * 3);
        var px = (w - pw) / 2, py = (h - ph) / 2;
        var viewH = ph - titleH - btnH - pad * 3;
        var list = { x: px + pad, y: py + titleH + pad, w: pw - pad * 2, h: viewH };
        var close = { x: px + pw / 2 - 60, y: py + ph - pad - btnH, w: 120, h: btnH };
        var hd = S.modal.h;
        hd.min = 0; hd.max = Math.max(0, listH - viewH);
        clampHolder(hd);
        return { panel: { x: px, y: py, w: pw, h: ph }, list: list, close: close, rowH: rowH, titleH: titleH, pad: pad };
    }

    // ------------------------------------------------------------ hit testing

    // What is under logical point p?  Returns { kind, ctl? } or null.
    function hitAt(p) {
        if (S.modal) {
            var M = modalLayout();
            if (inRect(M.close, p, 3)) return { kind: "close" };
            if (inRect(M.panel, p, 0)) return { kind: "panel" };
            return { kind: "outside" };
        }
        if (inRect(backRect(), p, 3)) return { kind: "back" };
        if (p.y > S.layout.backTop - 2) return null;           // under the fixed bottom bar
        var cy = p.y + S.main.scroll;
        var cp = { x: p.x, y: cy };
        var L = S.layout.ctls;
        for (var i = 0; i < L.length; i++) {
            if (inRect(L[i].rect, cp, L[i].type === "slider" ? 0 : 2)) return { kind: "ctl", ctl: L[i] };
        }
        return null;
    }

    function sameHit(a, b) {
        if (!a || !b) return a === b;
        return a.kind === b.kind && a.ctl === b.ctl;
    }

    function sliderFromX(ctl, px) {
        var t = ctl.track, row = ctl.row;
        var f = t.w > 0 ? (px - t.x) / t.w : 0;
        f = Math.max(0, Math.min(1, f));
        return row.min + f * (row.max - row.min);
    }

    function activate(hit, p) {
        if (hit.kind === "back") { close(); return; }
        if (hit.kind === "close" || hit.kind === "outside") { closeList(); return; }
        if (hit.kind !== "ctl") return;
        var ctl = hit.ctl, row = ctl.row;
        if (ctl.type === "toggle") { setValue(row, boolToVal(row, !toggleOn(row))); save(); }
        else if (ctl.type === "option") { setValue(row, ctl.value); save(); }
        else if (ctl.type === "slider") { setValue(row, sliderFromX(ctl, p.x)); save(); }
        else if (ctl.type === "button") { var fn = ACTIONS[row.action]; if (fn) fn(row); }
    }

    // ------------------------------------------------------------ update

    function stepHolder(hd, d) {
        if (hd.vel !== 0 && !(P.mode === "scroll" && P.id !== null)) {
            hd.scroll += hd.vel * d;
            hd.vel *= Math.exp(-d * 4.5);
            if (Math.abs(hd.vel) < 8) hd.vel = 0;
        }
        clampHolder(hd);
    }

    function update() {
        if (!S.active) return;
        if (startup.stage !== "title") { close(); return; }      // never stay open over another screen
        ensureLayout();
        var now = performance.now();
        var d = Math.min(0.1, Math.max(0, (now - S.lastT) / 1000));
        S.lastT = now;
        stepHolder(S.main, d);
        if (S.modal) { modalLayout(); stepHolder(S.modal.h, d); }
    }

    // ------------------------------------------------------------ render

    function drawBackground(c, w, h, t) {              // same look as Credits
        var g = c.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, "#07080b");
        g.addColorStop(0.5, "#13161d");
        g.addColorStop(1, "#0a0b0f");
        c.fillStyle = g;
        c.fillRect(0, 0, w, h);

        var pulse = 0.5 + 0.5 * Math.sin(t * 0.0006);
        var warm = c.createRadialGradient(w * 0.5, h * 1.05, 0, w * 0.5, h * 1.05, w * 0.62);
        warm.addColorStop(0, "rgba(214, 112, 34, " + (0.16 + 0.05 * pulse).toFixed(3) + ")");
        warm.addColorStop(1, "rgba(214, 112, 34, 0)");
        c.fillStyle = warm;
        c.fillRect(0, 0, w, h);

        var cool = c.createRadialGradient(w * 0.88, h * 0.05, 0, w * 0.88, h * 0.05, w * 0.5);
        cool.addColorStop(0, "rgba(70, 104, 150, 0.14)");
        cool.addColorStop(1, "rgba(70, 104, 150, 0)");
        c.fillStyle = cool;
        c.fillRect(0, 0, w, h);

        var v = c.createRadialGradient(w / 2, h / 2, h * 0.35, w / 2, h / 2, w * 0.68);
        v.addColorStop(0, "rgba(0, 0, 0, 0)");
        v.addColorStop(1, "rgba(0, 0, 0, 0.55)");
        c.fillStyle = v;
        c.fillRect(0, 0, w, h);
    }

    function stateOf(hit) {                             // 'pressed' | 'hover' | 'normal' for a hit target
        if (P.id !== null && P.inside && P.mode === "undecided" && sameHit(P.hit, hit)) return "pressed";
        if (P.id === null && sameHit(S.hoverHit, hit)) return "hover";
        return "normal";
    }

    function drawRule(c, w, y, frac) {
        var rw = w * frac;
        var rg = c.createLinearGradient(w / 2 - rw, 0, w / 2 + rw, 0);
        rg.addColorStop(0, "rgba(242, 163, 58, 0)");
        rg.addColorStop(0.5, "rgba(242, 163, 58, 0.55)");
        rg.addColorStop(1, "rgba(242, 163, 58, 0)");
        c.fillStyle = rg;
        c.fillRect(w / 2 - rw, y, rw * 2, 1);
    }

    function drawSlider(c, ctl, sy, u) {                // sy: screen y of the row top
        var row = ctl.row, t = ctl.track;
        var cy = t.cy - ctl.rect.y + sy;
        var f = (V[row.id] - row.min) / ((row.max - row.min) || 1);
        var pressed = (P.id !== null && P.mode !== "scroll" && P.hit && P.hit.ctl === ctl);
        var hot = pressed || (P.id === null && S.hoverHit && S.hoverHit.ctl === ctl);

        c.save();
        c.lineCap = "round";
        c.lineWidth = 4 * u;
        c.strokeStyle = "rgba(255, 255, 255, 0.16)";
        c.beginPath(); c.moveTo(t.x, cy); c.lineTo(t.x + t.w, cy); c.stroke();
        c.strokeStyle = C_AMBER;
        c.beginPath(); c.moveTo(t.x, cy); c.lineTo(t.x + t.w * f, cy); c.stroke();

        var kx = t.x + t.w * f, kr = (pressed ? 10 : (hot ? 9 : 8)) * u;
        c.shadowColor = "rgba(0, 0, 0, 0.55)";
        c.shadowBlur = 5;
        c.shadowOffsetY = 1;
        c.beginPath(); c.arc(kx, cy, kr, 0, Math.PI * 2);
        c.fillStyle = "#f6f2e8";
        c.fill();
        c.shadowColor = "transparent";
        c.lineWidth = 2;
        c.strokeStyle = C_AMBER;
        c.stroke();
        c.restore();
    }

    function drawRows(c, w, h, L, u) {
        var sc = S.main.scroll;
        for (var i = 0; i < L.items.length; i++) {
            var it = L.items[i];
            var sy = it.y - sc;
            var ih = it.h || 1;
            if (sy + ih < -6 || sy > h + 6) continue;                  // culled

            if (it.kind === "title") {
                c.font = "800 " + (26 * u) + "px " + FONT;
                c.fillStyle = C_AMBER;
                var tw = measureW(c, it.text, 3 * u);
                drawSpaced(c, it.text, w / 2 - tw / 2, sy + it.h / 2, 3 * u);
            } else if (it.kind === "rule") {
                drawRule(c, w, sy, 0.26);
            } else if (it.kind === "section") {
                c.font = "800 " + (17 * u) + "px " + FONT;
                c.fillStyle = C_AMBER;
                drawSpaced(c, it.text, L.x0, sy + it.h / 2, 2.6 * u);
            } else if (it.kind === "row") {
                var row = it.row;
                if (row.label) {
                    var ly = (row.type === "choice") ? sy + it.labelH / 2 : sy + it.h / 2;
                    var fs = 14 * u, f = "500 " + fs + "px " + FONT;
                    c.font = f;
                    var maxLW = (row.type === "choice") ? (L.x1 - L.x0) : it.labelMaxW;
                    var lw = c.measureText(row.label).width;
                    if (lw > maxLW) { fs = Math.max(9, fs * maxLW / lw); c.font = "500 " + fs + "px " + FONT; }
                    c.fillStyle = (row.type === "choice") ? C_AMBER_SOFT : C_TEXT;
                    c.fillText(row.label, L.x0, ly);
                }
                if (row.type === "slider") {
                    c.font = "700 " + (13 * u) + "px " + FONT;
                    c.fillStyle = C_TEXT;
                    c.textAlign = "right";
                    c.fillText(String(V[row.id]), it.valueX, sy + it.h / 2);
                    c.textAlign = "left";
                }
                if (it.divider && row.type !== "choice") {
                    c.fillStyle = "rgba(255, 255, 255, 0.06)";
                    c.fillRect(L.x0, sy + it.h - 1, L.x1 - L.x0, 1);
                }
            }
        }

        // controls (drawn through CanvasUI so they match the gameplay buttons)
        for (var k = 0; k < L.ctls.length; k++) {
            var ctl = L.ctls[k], r = ctl.rect;
            var ry = r.y - sc;
            if (ry + r.h < -6 || ry > h + 6) continue;
            if (ctl.type === "slider") { drawSlider(c, ctl, ry, u); drawFocusRing(c, k, r, ry); continue; }
            var on, label, variant = "default";
            if (ctl.type === "toggle") {
                on = toggleOn(ctl.row);
                label = ctl.row.states ? ctl.row.states[on ? 1 : 0].label : (on ? "ON" : "OFF");
                if (on) variant = "selected";
            }
            else if (ctl.type === "option") { label = ctl.label; if (V[ctl.row.id] === ctl.value) variant = "selected"; }
            else { label = ctl.row.buttonLabel || "OPEN"; if (ctl.row.keyHint) label += " [" + ctl.row.keyHint + "]"; }
            CanvasUI.drawControl(c, { x: r.x, y: ry, w: r.w, h: r.h, label: label, variant: variant },
                stateOf({ kind: "ctl", ctl: ctl }));
            drawFocusRing(c, k, r, ry);
        }
    }

    // Amber outline on the control that the keyboard (arrow keys) has selected.
    function drawFocusRing(c, k, r, ry) {
        if (!S.kbd || S.modal || S.focus !== k) return;
        c.save();
        c.strokeStyle = C_AMBER;
        c.lineWidth = 2;
        c.strokeRect(r.x - 3, ry - 3, r.w + 6, r.h + 6);
        c.restore();
    }

    // Key legend in the bottom bar, right of the BACK button.
    function drawKeyHints(c, w) {
        var br = backRect();
        var maxW = w - (br.x + br.w + 16) - br.x;
        if (maxW < 60) return;
        c.save();
        c.font = "600 10px " + FONT;
        c.textAlign = "right";
        c.textBaseline = "middle";
        c.fillStyle = C_MUTED;
        c.fillText("\u2191\u2193 Select   \u2190\u2192 Adjust   Enter Apply   K Shortcuts   PgUp/PgDn Scroll", w - br.x, br.y + br.h / 2, maxW);
        c.restore();
    }

    function drawScrollbar(c, w, h, L, u) {
        if (L.max <= 0) return;
        var trackTop = 12 * u, trackBot = L.backTop - 8 * u;
        var th = trackBot - trackTop;
        var bh = Math.max(24 * u, th * (h / L.contentH));
        var by = trackTop + (th - bh) * (S.main.scroll / L.max);
        c.fillStyle = "rgba(242, 163, 58, 0.35)";
        c.fillRect(w - 6 * u, by, 3 * u, bh);
    }

    function drawBack(c, hit) {                         // same look as the Credits BACK button
        var r = backRect();
        var pressed = (P.id !== null && P.mode === "undecided" && P.inside && P.hit && P.hit.kind === "back");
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
        c.font = "800 " + Math.round(r.h * 0.36) + "px " + FONT;
        c.textBaseline = "middle";
        c.textAlign = "left";
        c.fillStyle = C_TEXT;
        var lw = measureW(c, "BACK (ESC)", 1.5);
        drawSpaced(c, "BACK (ESC)", r.x + (r.w - lw) / 2, r.y + r.h / 2 + 1, 1.5);
        c.restore();
    }

    function drawModal(c, w, h) {
        var M = modalLayout(), md = S.modal;
        c.fillStyle = "rgba(0, 0, 0, 0.62)";
        c.fillRect(0, 0, w, h);
        CanvasUI.drawPanel(c, M.panel.x, M.panel.y, M.panel.w, M.panel.h, 14,
            "rgba(12,14,20,0.95)", "rgba(242,163,58,0.45)", 1.5);

        c.textBaseline = "middle";
        c.textAlign = "left";
        c.font = "800 15px " + FONT;
        c.fillStyle = C_AMBER;
        var tw = measureW(c, md.title, 2);
        drawSpaced(c, md.title, M.panel.x + (M.panel.w - tw) / 2, M.panel.y + M.titleH / 2 + 4, 2);

        c.save();
        c.beginPath(); c.rect(M.list.x - 2, M.list.y, M.list.w + 4, M.list.h); c.clip();
        var sc = md.h.scroll;
        for (var i = 0; i < md.rows.length; i++) {
            var ry = M.list.y + i * M.rowH - sc;
            if (ry + M.rowH < M.list.y - 2 || ry > M.list.y + M.list.h + 2) continue;
            var cy = ry + M.rowH / 2;
            var rw = md.rows[i];
            if (rw.header) {
                c.font = "800 12px " + FONT;
                c.fillStyle = C_AMBER;
                c.textAlign = "left";
                drawSpaced(c, rw.action, M.list.x, cy, 2);
            } else {
                c.font = "800 12px " + FONT;
                var kw = c.measureText(rw.keys).width;
                c.font = "500 14px " + FONT;
                c.fillStyle = C_TEXT;
                c.textAlign = "left";
                c.fillText(rw.action, M.list.x, cy, Math.max(60, M.list.w - kw - 14));
                c.font = "800 12px " + FONT;
                c.fillStyle = C_AMBER;
                c.textAlign = "right";
                c.fillText(rw.keys, M.list.x + M.list.w, cy);
            }
            c.fillStyle = "rgba(255, 255, 255, 0.06)";
            c.fillRect(M.list.x, ry + M.rowH - 1, M.list.w, 1);
        }
        c.restore();
        c.textAlign = "left";

        CanvasUI.drawControl(c, { x: M.close.x, y: M.close.y, w: M.close.w, h: M.close.h, label: "CLOSE [ESC]" },
            (P.id !== null && P.mode === "undecided" && P.inside && P.hit && P.hit.kind === "close") ? "pressed"
                : (S.closeHover && P.id === null ? "hover" : "normal"));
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

        c.save();
        c.beginPath(); c.rect(0, 0, w, h); c.clip();
        c.textAlign = "left";
        c.textBaseline = "middle";
        drawRows(c, w, h, L, u);
        c.restore();

        // fades where content enters / leaves the screen (bottom one is opaque behind BACK)
        var tf = c.createLinearGradient(0, 0, 0, 20 * u);
        tf.addColorStop(0, "rgba(7, 8, 11, 1)");
        tf.addColorStop(1, "rgba(7, 8, 11, 0)");
        c.fillStyle = tf;
        c.fillRect(0, 0, w, 20 * u);
        var bt = L.backTop - 8 * u;
        var bf = c.createLinearGradient(0, bt - 26 * u, 0, bt);
        bf.addColorStop(0, "rgba(10, 11, 15, 0)");
        bf.addColorStop(1, "rgba(10, 11, 15, 1)");
        c.fillStyle = bf;
        c.fillRect(0, bt - 26 * u, w, 26 * u);
        c.fillStyle = "rgba(10, 11, 15, 1)";
        c.fillRect(0, bt, w, h - bt);

        drawScrollbar(c, w, h, L, u);
        drawBack(c);
        drawKeyHints(c, w);
        if (S.modal) drawModal(c, w, h);

        c.restore();
    }

    // ------------------------------------------------------------ input while open

    function stop(e) {
        e.stopImmediatePropagation();
        if (e.cancelable) e.preventDefault();
    }

    function curHolder() { return S.modal ? S.modal.h : S.main; }

    function setCursor() {
        var hov = S.backHover || S.closeHover || (S.hoverHit && S.hoverHit.kind === "ctl");
        canvas.style.cursor = hov ? "pointer" : "";
    }

    function releasePointer() {
        if (P.id !== null) { try { canvas.releasePointerCapture(P.id); } catch (err) { } }
        P.id = null; P.hit = null; P.inside = false; P.mode = "none";
    }

    // Accept events whose target is the canvas OR the stage (gameContainer).
    // After pause → quit to title, a HUD button can leave pointer capture on
    // gameStage so e.target is the stage instead of the canvas; rejecting
    // those made BACK / CLOSE inert until a full reload.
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
        if (P.id !== null) return;                                 // a second finger is ignored
        if (e.pointerType === "mouse" && e.button !== 0) return;
        ensureLayout();
        var p = clientToLogical(e.clientX, e.clientY);
        P.id = e.pointerId;
        P.mouse = (e.pointerType === "mouse");
        P.downX = e.clientX; P.downY = e.clientY;
        P.lastY = p.y; P.lastMoveT = performance.now();
        P.hit = hitAt(p);
        P.inside = true;
        P.mode = "undecided";
        curHolder().vel = 0;
        if (P.hit && P.hit.kind === "ctl" && P.hit.ctl.type === "slider" && P.mouse) {
            P.mode = "slider";                                     // mouse: drag the knob at once
            setValue(P.hit.ctl.row, sliderFromX(P.hit.ctl, p.x));
        }
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { }
    }

    function onPointerMove(e) {
        var mine = (P.id !== null && e.pointerId === P.id);
        if (!mine && !isOurPointerTarget(e)) return;
        stop(e);
        var p = clientToLogical(e.clientX, e.clientY);

        if (!mine) {                                               // mouse hover
            if (P.id === null && (e.pointerType === "mouse" || e.pointerType === "pen")) {
                ensureLayout();
                var hh = hitAt(p);
                S.hoverHit = (hh && hh.kind === "ctl") ? hh : null;
                S.backHover = !!(hh && hh.kind === "back");
                S.closeHover = !!(hh && hh.kind === "close");
                if (hh && (hh.kind === "back" || hh.kind === "close")) S.hoverHit = hh;
                setCursor();
            }
            return;
        }

        var cur = hitAt(p);
        P.inside = sameHit(cur, P.hit) ||
            (!!cur && !!P.hit && cur.kind === "ctl" && P.hit.kind === "ctl" && cur.ctl === P.hit.ctl);

        if (P.mode === "slider") {
            setValue(P.hit.ctl.row, sliderFromX(P.hit.ctl, p.x));
            return;
        }

        var dx = e.clientX - P.downX, dy = e.clientY - P.downY;
        if (P.mode === "undecided" && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
            var onSlider = P.hit && P.hit.kind === "ctl" && P.hit.ctl.type === "slider";
            if (onSlider && Math.abs(dx) > Math.abs(dy)) {         // horizontal on a slider: change the value
                P.mode = "slider";
                setValue(P.hit.ctl.row, sliderFromX(P.hit.ctl, p.x));
                return;
            }
            if (P.hit && (P.hit.kind === "back" || P.hit.kind === "close")) return;   // buttons never scroll
            P.mode = "scroll";
        }
        if (P.mode === "scroll") {
            var hd = curHolder(), now = performance.now();
            var ddy = p.y - P.lastY;
            var dts = Math.max(0.001, (now - P.lastMoveT) / 1000);
            hd.scroll -= ddy;                                      // content follows the finger 1:1
            hd.vel = 0.7 * hd.vel + 0.3 * (-ddy / dts);
            clampHolder(hd);
            P.lastMoveT = now;
        }
        P.lastY = p.y;
    }

    function onPointerUp(e) {
        if (P.id === null || e.pointerId !== P.id) { if (isOurPointerTarget(e)) stop(e); return; }
        stop(e);
        var p = clientToLogical(e.clientX, e.clientY);
        var now = performance.now();
        var mode = P.mode, hit = P.hit, inside = P.inside;
        var hd = curHolder();
        var flick = (mode === "scroll") && (now - P.lastMoveT) < 90;
        var vel = hd.vel;

        releasePointer();
        hd.vel = flick ? Math.max(-900, Math.min(900, vel)) : 0;

        if (mode === "slider") { save(); return; }
        if (mode === "undecided" && hit && inside) {
            var again = hitAt(p);
            if (again && sameHit(again, hit)) activate(hit, p);
        }
    }

    function onPointerCancel(e) {
        if (P.id !== null && e.pointerId === P.id) {
            stop(e);
            if (P.mode === "slider") save();
            releasePointer();
            curHolder().vel = 0;
        } else if (isOurPointerTarget(e)) stop(e);
    }

    function onWheel(e) {
        if (e.ctrlKey) return;                                      // browser zoom still works
        stop(e);
        var dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 16;
        else if (e.deltaMode === 2) dy *= window.innerHeight;
        var hd = curHolder();
        hd.scroll += dy / vpScale();
        hd.vel = 0;
        clampHolder(hd);
    }

    // ---- keyboard navigation of the page ----
    // Up / Down = previous / next row, Left / Right = adjust slider, switch ON/OFF or move
    // between the options of a row, Enter = press, K = keyboard shortcuts popup,
    // PgUp / PgDn / Home / End = scroll, Esc = back.
    function ctlGroups() {                    // control indexes grouped by settings row
        var L = S.layout.ctls, groups = [], last = null;
        for (var i = 0; i < L.length; i++) {
            if (L[i].row !== last) { groups.push([]); last = L[i].row; }
            groups[groups.length - 1].push(i);
        }
        return groups;
    }

    function revealFocus() {                  // scroll the page so the focused control is visible
        var L = S.layout;
        if (!L || S.focus < 0 || !L.ctls[S.focus]) return;
        var r = L.ctls[S.focus].rect, u = L.u, hd = S.main;
        var top = 14 * u, bottom = L.backTop - 12 * u;
        if (r.y - hd.scroll < top) hd.scroll = r.y - top;
        else if (r.y + r.h - hd.scroll > bottom) hd.scroll = r.y + r.h - bottom;
        hd.vel = 0;
        clampHolder(hd);
    }

    function moveFocus(dir) {                 // dir: +1 = next row, -1 = previous row
        ensureLayout();
        var L = S.layout.ctls, n = L.length;
        if (!n) return;
        S.kbd = true;
        if (S.focus < 0 || S.focus >= n) { S.focus = dir > 0 ? 0 : n - 1; revealFocus(); return; }
        var groups = ctlGroups(), gi = 0, g, k;
        for (g = 0; g < groups.length; g++) if (groups[g].indexOf(S.focus) >= 0) gi = g;
        gi = Math.max(0, Math.min(groups.length - 1, gi + dir));
        var grp = groups[gi], pick = grp[0];
        for (k = 0; k < grp.length; k++) {
            var c = L[grp[k]];
            if (c.type === "option" && V[c.row.id] === c.value) pick = grp[k];   // land on the selected option
        }
        S.focus = pick;
        revealFocus();
    }

    function adjustFocus(dir, fine) {         // dir: +1 = right, -1 = left
        ensureLayout();
        var L = S.layout.ctls;
        S.kbd = true;
        if (S.focus < 0 || S.focus >= L.length) { S.focus = 0; revealFocus(); return; }
        var ctl = L[S.focus], row = ctl.row;
        if (ctl.type === "slider") {
            setValue(row, V[row.id] + dir * (row.step || 1) * (fine ? 1 : 5));
            save();
        } else if (ctl.type === "toggle") {
            setValue(row, boolToVal(row, dir > 0));
            save();
        } else if (ctl.type === "option") {
            var groups = ctlGroups(), grp = null;
            for (var g = 0; g < groups.length; g++) if (groups[g].indexOf(S.focus) >= 0) grp = groups[g];
            if (grp) {
                var np = grp.indexOf(S.focus) + dir;
                if (np >= 0 && np < grp.length) S.focus = grp[np];
            }
        }
    }

    function applyFocus() {                   // Enter
        ensureLayout();
        var L = S.layout.ctls;
        if (S.focus < 0 || S.focus >= L.length) return;
        S.kbd = true;
        var ctl = L[S.focus];
        if (ctl.type === "slider") return;     // sliders use Left / Right
        activate({ kind: "ctl", ctl: ctl }, null);
    }

    function onKeyDown(e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;             // browser shortcuts still work
        stop(e);
        var key = e.key;
        if (key === "Escape" || e.code === "Escape") { if (S.modal) closeList(); else close(); return; }
        var h = GAME_HEIGHT, step = 0, hd = curHolder();
        if (!S.modal) {
            if (key === "ArrowDown") { moveFocus(1); return; }
            if (key === "ArrowUp") { moveFocus(-1); return; }
            if (key === "ArrowRight") { adjustFocus(1, e.shiftKey); return; }
            if (key === "ArrowLeft") { adjustFocus(-1, e.shiftKey); return; }
            if (key === "Enter") { if (!e.repeat) applyFocus(); return; }
            if ((key === "k" || key === "K") && !e.repeat) { if (ACTIONS.shortcuts) ACTIONS.shortcuts(); return; }
        } else {                                                    // shortcuts popup: arrows scroll it
            if (key === "ArrowDown") step = 48;
            else if (key === "ArrowUp") step = -48;
        }
        if (key === "PageDown") step = h * 0.8;
        else if (key === "PageUp") step = -h * 0.8;
        else if (key === "Home") { hd.scroll = hd.min; hd.vel = 0; return; }
        else if (key === "End") { hd.scroll = hd.max; hd.vel = 0; return; }
        if (step) { hd.scroll += step; hd.vel = 0; clampHolder(hd); }
    }

    function onTouch(e) { if (isOurPointerTarget(e)) stop(e); }
    function onContextMenu(e) { if (isOurPointerTarget(e)) e.preventDefault(); }
    function onBlur() {                                             // lost focus mid-press: never stay stuck
        if (P.mode === "slider") save();
        releasePointer();
        S.main.vel = 0;
        if (S.modal) S.modal.h.vel = 0;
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
        if (window.Credits && typeof window.Credits.isActive === "function" && window.Credits.isActive()) return;
        S.active = true;

        // Park the title screen's own interaction state.
        startup.hoverIdx = -1; startup.pressIdx = -1; startup.pressInside = false;
        btnHover = 0; startup.hover[SETTINGS_MENU_INDEX] = 0;
        btn.pointerId = null;

        // Clear any HUD pointer capture left over from gameplay / pause so BACK works.
        if (typeof CanvasUI !== "undefined" && CanvasUI.cancelAllPresses) CanvasUI.cancelAllPresses();

        load();                                                      // saved values (or defaults) every time it opens

        S.layout = null; S.modal = null;
        S.focus = -1; S.kbd = false;
        S.main = holder();
        P.id = null; P.hit = null; P.inside = false; P.mode = "none";
        S.hoverHit = null; S.backHover = false; S.closeHover = false;
        S.lastT = S.openedAt = performance.now();
        ensureLayout();
        S.main.scroll = 0;                                           // always start at the top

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
        if (P.mode === "slider") save();
        S.active = false;
        removeListeners();
        releasePointer();
        S.modal = null; S.layout = null;
        canvas.style.touchAction = S.prevTouchAction;
        canvas.style.cursor = "";
        S.hoverHit = null; S.backHover = false; S.closeHover = false;

        // Title screen is handed back untouched: same stage, no menu item highlighted.
        startup.hoverIdx = -1; startup.pressIdx = -1; startup.pressInside = false;
        btn.pointerId = null;
    }

    // ------------------------------------------------------------ title-screen integration

    // SETTINGS menu item: press + release on it opens the screen.
    canvas.addEventListener("pointerdown", function (e) {
        if (S.active || startup.stage !== "title" || typeof startupHitIndex !== "function") return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        if (startupHitIndex(e) === SETTINGS_MENU_INDEX) btn.pointerId = e.pointerId;
    });
    canvas.addEventListener("pointerup", function (e) {
        if (btn.pointerId === null || e.pointerId !== btn.pointerId) return;
        btn.pointerId = null;
        if (S.active || startup.stage !== "title") return;
        if (startupHitIndex(e) === SETTINGS_MENU_INDEX) open();
    });
    canvas.addEventListener("pointercancel", function () { btn.pointerId = null; });
    canvas.addEventListener("pointermove", function (e) {
        if (S.active || startup.stage !== "title" || typeof startupHitIndex !== "function") return;
        if ((e.pointerType === "mouse" || e.pointerType === "pen") && startupHitIndex(e) === SETTINGS_MENU_INDEX) {
            canvas.style.cursor = "pointer";
        }
    });

    // Hook the existing startup-flow update/draw (called by main.js every frame).
    // Works in either load order with credits.js: each wrapper hands the frame to
    // the previous one while it is not open itself.
    var origUpdate = window.updateStartupFlow;
    var origDraw = window.drawStartupFlow;
    if (typeof origUpdate !== "function" || typeof origDraw !== "function") {
        console.warn("[Settings] startup flow functions not found - settings screen not hooked in");
        return;
    }

    window.updateStartupFlow = function (dt) {
        if (S.active) { update(); return true; }                     // settings own the frame
        var r = origUpdate.apply(this, arguments);
        if (startup.stage === "title") {                             // hover highlight for the SETTINGS item
            var on = (startup.hoverIdx === SETTINGS_MENU_INDEX);
            var k = 1 - Math.exp(-(Math.min(dt, 4) / 60) * 14);
            btnHover += ((on ? 1 : 0) - btnHover) * k;
            startup.hover[SETTINGS_MENU_INDEX] = btnHover;
        }
        return r;
    };

    window.drawStartupFlow = function (c) {
        if (S.active) { render(c); return true; }
        return origDraw.apply(this, arguments);
    };

    // ------------------------------------------------------------ public interface

    rebuildIndex();
    installVolumeHook();
    ensureLoaded();                                   // saved values are live from boot (volume, intro)

    window.GameSettings = {
        STORAGE_KEY: STORAGE_KEY,
        open: open, close: close, isActive: function () { return S.active; },
        update: update, render: render,
        get: function (id) { ensureLoaded(); if (id === "controlMode") syncFromGame(); return V[id]; },
        masterVolume: function () { return master; },
        getAll: function () { ensureLoaded(); return JSON.parse(JSON.stringify(V)); },
        defaults: function () { return defaultsObj(); },
        schema: SCHEMA,
        shortcuts: SHORTCUTS,
        addAction: function (name, fn) { ACTIONS[name] = fn; },
        addSection: function (sec) {
            SCHEMA.push(sec); rebuildIndex(); S.layout = null;
            if (loaded) load();
        },
        addRow: function (sectionId, row) {
            for (var i = 0; i < SCHEMA.length; i++) {
                if (SCHEMA[i].id === sectionId) { SCHEMA[i].rows.push(row); rebuildIndex(); S.layout = null; if (loaded) load(); return true; }
            }
            return false;
        }
    };
})();
