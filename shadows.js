console.log("shadows.js: height-aware sun shadows @amongus6666");
(function () {
  const PXM = 6, HMAX = 255, CS = 0.5, RES = 0.5, SUNRISE = 5, SUNSET = 19, D = Math.PI / 180;
  // Falloff: shadow strength next to the caster and at the tip (x the old flat value), and tip blur in metres.
  const NEAR = 1.38, FAR = .6, SOFT_M = 1.1;
  const CELL = 2, MIN_ELEV = 20, NOON_ELEV = 65, WALL_M = 3;
  const cv = document.createElement('canvas');
  const gl = cv.getContext('webgl2', { premultipliedAlpha: true, antialias: false });
  if (!gl) { console.warn('Shadows need WebGL2'); }

  let heights = {}, buildings = null, world = null, cached = null;
  fetch('building_heights.json').then(r => r.json()).then(list => {
    buildings = [];
    for (const b of list) b.polygon.length ? buildings.push(b) : heights[b.type] = b.height_m;
  }).catch(e => console.warn('building_heights.json failed', e));

  function prog(vs, fs) {
    const p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([t, src]) => {
      const s = gl.createShader(t);
      gl.shaderSource(s, '#version 300 es\nprecision highp float;\n' + src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    });
    gl.linkProgram(p);
    return p;
  }
  let geo, comp, moving, fixed, U = {};
  function init() {
    geo = prog(// a = x, y, height, s. s = 1 marks a vertex that slides to the tip of the shadow (height 0).
      'in vec4 a; uniform mat3 m; uniform vec2 sweep; out float h, g; void main(){h=a.z*(1.-a.w); g=1.-a.w; gl_Position=vec4((m*vec3(a.xy+sweep*a.z*a.w,1)).xy,0,1);}',
      'in float h, g; out vec4 o; void main(){o=vec4(h/255.,g,0,1);}');
    comp = prog('void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.-1.,0,1);}',
      `uniform sampler2D sS,sR,dS,dR; uniform mat3 inv; uniform vec2 size,world; uniform float k,soft; uniform vec3 tint; out vec4 o;
       // x: 1 if this point is shadowed. y: distance from the caster, 0 (touching) to 1 (tip).
       vec2 test(vec2 f){ vec2 uv=f/size;
         vec2 w=(inv*vec3(uv.x,1.-uv.y,1)).xy/world;
         vec2 a=texture(sS,w).rg, b=texture(dS,uv).rg;
         float s=max(a.r,b.r), r=max(texture(sR,w).r,texture(dR,uv).r), hit=step(r+1.5/255.,s);
         return vec2(hit, hit*(1.-max(a.g,b.g))); }
       void main(){ vec2 f=gl_FragCoord.xy;
         // 1. roughly how far from the caster is this pixel?
         vec2 q=test(f)+test(f+vec2(soft,0))+test(f-vec2(soft,0))+test(f+vec2(0,soft))+test(f-vec2(0,soft));
         if(q.x==0.){o=vec4(0);return;}
         // 2. blur wider the farther it is, and fade each sample by its own distance
         float rad=mix(.7,max(.7,soft),q.y/q.x), sum=0.;
         for(int i=0;i<12;i++){
           float t=float(i)*2.39996, l=rad*sqrt((float(i)+.5)/12.);
           vec2 c=test(f+l*vec2(cos(t),sin(t)));
           sum+=c.x*mix(${NEAR.toFixed(2)},${FAR.toFixed(2)},smoothstep(0.,1.,c.y)); }
         float a=min(1.,k*sum/12.);
         o=vec4(tint*a,a); }`);
    for (const n of ['sS', 'sR', 'dS', 'dR', 'inv', 'size', 'world', 'k', 'tint', 'soft']) U[n] = gl.getUniformLocation(comp, n);
    U.m = gl.getUniformLocation(geo, 'm'); U.sweep = gl.getUniformLocation(geo, 'sweep');
    moving = vertexArray(); fixed = vertexArray();
  }
  function vertexArray() {
    const buf = gl.createBuffer(), vao = gl.createVertexArray();
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    const loc = gl.getAttribLocation(geo, 'a');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 0, 0);
    return { buf, vao };
  }
  function target(w, h) {
    const tex = gl.createTexture(), fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG8, w, h);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, w, h };
  }

  // Footprint triangles for one convex occluder, plus (into `edges`) the quads that sweep its outline.
  function quad(edges, ax, ay, bx, by, h) {
    edges.push(ax, ay, h, 0, bx, by, h, 0, bx, by, h, 1, ax, ay, h, 0, bx, by, h, 1, ax, ay, h, 1);
  }
  function mesh(list) {
    const fill = [], edges = [];
    for (const { p, h } of list) {
      for (let i = 1; i < p.length - 1; i++) for (const q of [p[0], p[i], p[i + 1]]) fill.push(q[0], q[1], h, 0);
      p.forEach((a, i) => { const b = p[(i + 1) % p.length]; quad(edges, a[0], a[1], b[0], b[1], h); });
    }
    return { data: new Float32Array(fill.concat(edges)), fill: fill.length / 4 };
  }
  // Draws `count` vertices of the bound vertex array into target t, keeping the highest value.
  function paint(t, first, count, m, sweep) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.viewport(0, 0, t.w, t.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(geo); gl.uniformMatrix3fv(U.m, false, m); gl.uniform2f(U.sweep, sweep[0], sweep[1]);
    gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
    gl.drawArrays(gl.TRIANGLES, first, count);
  }

  const height = m => Math.min(HMAX, m * PXM);
  function box(cx, cy, w, l, angle, m) {
    const c = Math.cos(angle), s = Math.sin(angle), x = w / 2, y = l / 2;
    return { h: height(m), p: [[-x, -y], [x, -y], [x, y], [-x, y]].map(([a, b]) => [cx + a * c - b * s, cy + a * s + b * c]) };
  }

  // Building and tree shapes read straight from the collision map, so they match what is drawn.
  // building_heights.json only supplies HEIGHTS: its boxes are offset and larger than the roofs.
  function buildWorld(data, W, H, boxes, treeM) {
    const w = Math.ceil(W / CELL), h = Math.ceil(H / CELL), n = w * h;
    const kind = new Uint8Array(n), hgt = new Uint8Array(n), boxH = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (Math.min(H - 1, y * CELL + 1) * W + Math.min(W - 1, x * CELL + 1)) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (r > 200 && g > 180 && b < 100) kind[y * w + x] = 1;                              // yellow: building
      else if (r > 110 && r < 195 && g > 185 && b < 90) kind[y * w + x] = 2;              // light green: tree
    }
    const centres = boxes.map(b => {
      const xs = b.polygon.map(q => q[0]), ys = b.polygon.map(q => q[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      for (let y = Math.max(0, Math.round(y0 / CELL)); y < Math.min(h, y1 / CELL); y++)
        boxH.fill(b.height_m, y * w + Math.max(0, Math.round(x0 / CELL)), y * w + Math.min(w, Math.round(x1 / CELL)));
      return [(x0 + x1) / 2 / CELL, (y0 + y1) / 2 / CELL, b.height_m];
    });
    const flood = (inside, visit) => {
      const seen = new Uint8Array(n);
      for (let s = 0; s < n; s++) {
        if (seen[s] || !inside(s)) continue;
        const cells = [s]; seen[s] = 1;
        for (let k = 0; k < cells.length; k++) {
          const c = cells[k], x = c % w;
          for (const d of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w])
            if (d >= 0 && d < n && !seen[d] && inside(d)) { seen[d] = 1; cells.push(d); }
        }
        visit(cells);
      }
    };
    // One height per connected roof: the most common box height under it (nearest box if none).
    flood(c => kind[c] === 1, cells => {
      const votes = {};
      let sx = 0, sy = 0, best = 0, m = 0;
      for (const c of cells) { sx += c % w; sy += (c / w) | 0; if (boxH[c]) votes[boxH[c]] = (votes[boxH[c]] || 0) + 1; }
      for (const k in votes) if (votes[k] > best) { best = votes[k]; m = +k; }
      if (!m) {
        let near = Infinity;
        for (const [x, y, v] of centres) {
          const d = (x - sx / cells.length) ** 2 + (y - sy / cells.length) ** 2;
          if (d < near) { near = d; m = v; }
        }
      }
      for (const c of cells) hgt[c] = height(m);
    });
    // Thin boundary walls would otherwise get the height of the building they enclose.
    const morph = (src, keep) => {
      let cur = src;
      for (const step of [1, w]) {
        const out = new Uint8Array(n);
        for (let c = 3 * w; c < n - 3 * w; c++) {
          let count = 0;
          for (let k = -3; k <= 3; k++) count += cur[c + k * step];
          out[c] = keep(count) ? 1 : 0;
        }
        cur = out;
      }
      return cur;
    };
    const solid = kind.map(k => k === 1 ? 1 : 0);
    const core = morph(morph(solid, v => v === 7), v => v > 0);
    flood(c => solid[c] && !core[c], cells => {
      if (cells.length > 400) for (const c of cells) hgt[c] = height(WALL_M);
    });
    for (let c = 0; c < n; c++) if (kind[c] === 2) hgt[c] = height(treeM);

    // Fill: runs of equal height, joined down the rows into rectangles.
    const fill = [], edges = [];
    let open = new Map();
    const close = (r, y) => {
      const x0 = r.x0 * CELL, x1 = r.x1 * CELL, y0 = r.y * CELL, y1 = y * CELL, v = r.v;
      fill.push(x0, y0, v, 0, x1, y0, v, 0, x1, y1, v, 0, x0, y0, v, 0, x1, y1, v, 0, x0, y1, v, 0);
    };
    for (let y = 0; y <= h; y++) {
      const next = new Map();
      for (let x = 0; y < h && x < w;) {
        const v = hgt[y * w + x], x0 = x;
        while (x < w && hgt[y * w + x] === v) x++;
        if (!v) continue;
        const key = x0 + ',' + x + ',' + v;
        next.set(key, open.get(key) || { x0, x1: x, y, v });
        open.delete(key);
      }
      for (const r of open.values()) close(r, y);
      open = next;
    }
    // Outline: every side where a cell is higher than its neighbour, merged into straight runs.
    const at = (x, y) => x < 0 || y < 0 || x >= w || y >= h ? 0 : hgt[y * w + x];
    for (const flat of [true, false]) for (const side of [-1, 1]) {
      for (let a = 0; a < (flat ? h : w); a++) {
        let start = 0, v = 0;
        for (let b = 0; b <= (flat ? w : h); b++) {
          const x = flat ? b : a, y = flat ? a : b;
          const here = at(x, y), edge = here > at(x + (flat ? 0 : side), y + (flat ? side : 0)) ? here : 0;
          if (edge === v) continue;
          if (v) {
            const line = (a + (side > 0 ? 1 : 0)) * CELL;
            if (flat) quad(edges, start * CELL, line, b * CELL, line, v);
            else quad(edges, line, start * CELL, line, b * CELL, v);
          }
          start = b; v = edge;
        }
      }
    }
    return { data: new Float32Array(fill.concat(edges)), fill: fill.length / 4, w, h, hgt };
  }

  function movers() {
    const list = [], see = e => e && isEntityOnScreen(e, 400);
    const all = playerCar && !cars.includes(playerCar) ? cars.concat(playerCar) : cars;
    for (const c of all) {
      if (!see(c)) continue;
      const t = String(c.type || '').toLowerCase();
      const k = ['truck', 'van', 'suv', 'taxi', 'hatchback', 'sports', 'sedan'].find(n => t.includes(n));
      list.push(box(c.x, c.y, c.width, c.length, c.angle, heights['car_npc_' + k] || heights.car_npc || 6));
    }
    const person = e => {
      const s = e.size || 20, x = e.x + s / 2, y = e.y + s / 2, r = s * .32;
      list.push({ h: height(heights.npc || 5), p: [0, 1, 2, 3, 4, 5].map(i => [x + r * Math.cos(i * Math.PI / 3), y + r * Math.sin(i * Math.PI / 3)]) });
    };
    for (const e of npcs.concat(angryDrivers)) if (see(e)) person(e);
    if (!playerCar && !player.ispassenger) person(player);
    if (typeof roadblockState !== 'undefined') for (const b of roadblockState.barricades)
      if (b.intact && see(b)) list.push(box(b.x, b.y, b.length, b.thickness, b.angle, 1.2));
    return list;
  }

  let sS, sR, dS, dR, staticBuilt = false;
  let state = 'draw() never called', key = '';
  function say(msg) {                 // logs once per change of state
    state = msg;
    const k = msg.split(':')[0];
    if (k !== key) { key = k; console.log('shadows: ' + msg); }
  }
  function draw(ctx, M) {
    if (!gl) return say('no WebGL2');
    if (gl.isContextLost()) return say('WebGL context lost');
    if (!buildings) return say('waiting for building_heights.json');
    const hour = getCurrentGameHour();
    if (hour <= SUNRISE || hour >= SUNSET) return say('night');
    const t = (hour - SUNRISE) / (SUNSET - SUNRISE);
    const elev = Math.max(MIN_ELEV, NOON_ELEV * Math.sin(Math.PI * t)) * D;
    const az = Math.atan2(.35, -Math.cos(Math.PI * t));     // west -> south -> east
    const len = 1 / Math.tan(elev);                          // length = height * len
    const sweep = [Math.cos(az) * len, Math.sin(az) * len];
    if (!geo) init();
    if (!world) {
      if (!collisionData || !mapWidth) return say('waiting for the collision map');
      world = buildWorld(collisionData, mapWidth, mapHeight, buildings, heights.tree || 6);
    }

    if (!staticBuilt) {
      const w = Math.ceil(mapWidth * CS), h = Math.ceil(mapHeight * CS);
      sS = target(w, h); sR = target(w, h); staticBuilt = true;
      gl.bindBuffer(gl.ARRAY_BUFFER, fixed.buf);
      gl.bufferData(gl.ARRAY_BUFFER, world.data, gl.STATIC_DRAW);
    }
    const toMap = [2 / mapWidth, 0, 0, 0, 2 / mapHeight, 0, -1, -1, 1];
    if (!cached || Math.abs(az - cached.az) > .5 * D || Math.abs(elev - cached.elev) > .5 * D) {
      gl.bindVertexArray(fixed.vao);
      paint(sS, world.fill, world.data.length / 4 - world.fill, toMap, sweep);
      paint(sR, 0, world.fill, toMap, [0, 0]);
      cached = { az, elev };
    }

    const W = ctx.canvas.__backingW || ctx.canvas.width, H = ctx.canvas.__backingH || ctx.canvas.height, w = Math.ceil(W * RES), h = Math.ceil(H * RES);
    if (!dS || dS.w !== w || dS.h !== h) {
      for (const o of [dS, dR]) if (o) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fb); }
      cv.width = w; cv.height = h; dS = target(w, h); dR = target(w, h);
    }
    const screen = [2 * M.a / W, -2 * M.b / H, 0, 2 * M.c / W, -2 * M.d / H, 0, 2 * M.e / W - 1, 1 - 2 * M.f / H, 1];
    const list = movers();
    const m = mesh(list);
    gl.bindVertexArray(moving.vao); gl.bindBuffer(gl.ARRAY_BUFFER, moving.buf);
    gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STREAM_DRAW);
    paint(dS, m.fill, m.data.length / 4 - m.fill, screen, sweep);
    paint(dR, 0, m.fill, screen, [0, 0]);

    const i = M.inverse();   // maps (screen uv, y down) to world
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND); gl.useProgram(comp);
    [sS, sR, dS, dR].forEach((o, n) => {
      gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, o.tex); gl.uniform1i(U[['sS', 'sR', 'dS', 'dR'][n]], n);
    });
    gl.activeTexture(gl.TEXTURE0);
    gl.uniformMatrix3fv(U.inv, false, [i.a * W, i.b * W, 0, i.c * H, i.d * H, 0, i.e, i.f, 1]);
    gl.uniform1f(U.soft, Math.min(16, SOFT_M * PXM * Math.hypot(M.a, M.b) * RES));
    gl.uniform2f(U.size, w, h); gl.uniform2f(U.world, mapWidth, mapHeight);
    // Midday: near-black navy. Golden hour: blue-purple, a little stronger.
    const g = golden(hour);
    gl.uniform3f(U.tint, .02 + .15 * g, .04 + .05 * g, .1 + .26 * g);
    gl.uniform1f(U.k, (.45 + .05 * g) * Math.min(1, 2 * Math.min(hour - SUNRISE, SUNSET - hour)));
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(cv, 0, 0, W, H); ctx.restore();
    say(`drawing: hour ${hour.toFixed(1)}, ${world.data.length / 4} static vertices, ${list.length} movers, GL error ${gl.getError()}`);
  }

  // ---- Golden hour ----
  // Strength 0..1: sunrise 05:00-07:00, sunset 18:00-19:00, eased at both ends.
  function golden(hour) {
    const ease = (a, b) => { const x = Math.min(1, Math.max(0, (hour - a) / (b - a))); return x * x * (3 - 2 * x); };
    return Math.max(ease(5, 5.5) * (1 - ease(6.5, 7)), ease(18, 18.33) * (1 - ease(18.75, 19)));
  }
  // Warms everything already on the canvas (map, cars, people). Runs before the shadows
  // so they stay cool, and before the night overlay and lights.
  function warm(ctx) {
    const g = golden(getCurrentGameHour());
    if (g <= 0) return;
    const W = ctx.canvas.__backingW || ctx.canvas.width, H = ctx.canvas.__backingH || ctx.canvas.height;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'multiply';   // pulls out blue and some green
    ctx.globalAlpha = g;
    ctx.fillStyle = 'rgb(255,192,128)';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'screen';     // adds an orange glow so it doesn't just darken
    ctx.globalAlpha = .13 * g;
    ctx.fillStyle = 'rgb(255,145,40)';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  window.SBShadows = { draw: (ctx, M) => { warm(ctx); draw(ctx, M); }, status: () => state };
  window.setTimeOfDay = hour => { gameSeconds = (((hour % 24) + 24) % 24) / 24 * DAY_LENGTH; };
})();
