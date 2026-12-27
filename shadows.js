console.log("shadows.js: height-aware sun shadows");
(function () {
  const PXM = 6, HMAX = 255, CS = 0.5, RES = 0.5, SUNRISE = 5.5, SUNSET = 19.5, D = Math.PI / 180;
  const cv = document.createElement('canvas');
  const gl = cv.getContext('webgl2', { premultipliedAlpha: true, antialias: false });
  if (!gl) { console.warn('Shadows need WebGL2'); }

  let heights = {}, buildings = null, trees = null, cached = null;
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
  let geo, comp, buf, vao, U = {};
  function init() {
    geo = prog('in vec3 a; uniform mat3 m; out float h; void main(){h=a.z; gl_Position=vec4((m*vec3(a.xy,1)).xy,0,1);}',
      'in float h; out vec4 o; void main(){o=vec4(h/255.,0,0,1);}');
    comp = prog('void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(p*2.-1.,0,1);}',
      `uniform sampler2D sS,sR,dS,dR; uniform mat3 inv; uniform vec2 size,world; uniform float k; out vec4 o;
       float test(vec2 f){ vec2 uv=f/size;
         vec2 w=(inv*vec3(uv.x,1.-uv.y,1)).xy/world;
         float s=max(texture(sS,w).r,texture(dS,uv).r), r=max(texture(sR,w).r,texture(dR,uv).r);
         return step(r+1.5/255.,s); }
       void main(){ vec2 f=gl_FragCoord.xy;
         float a=k*.25*(test(f+vec2(.7,.3))+test(f+vec2(-.3,.7))+test(f+vec2(-.7,-.3))+test(f+vec2(.3,-.7)));
         o=vec4(vec3(.02,.04,.1)*a,a); }`);
    for (const n of ['sS', 'sR', 'dS', 'dR', 'inv', 'size', 'world', 'k']) U[n] = gl.getUniformLocation(comp, n);
    U.m = gl.getUniformLocation(geo, 'm');
    buf = gl.createBuffer(); vao = gl.createVertexArray();
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    const loc = gl.getAttribLocation(geo, 'a');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
  }
  function target(w, h) {
    const tex = gl.createTexture(), fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, w, h);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, w, h };
  }

  // occluder = { p: [[x,y],...] convex, h: height in px }
  function mesh(list, sweep) {
    const v = [];
    for (const { p, h } of list) {
      for (let i = 1; i < p.length - 1; i++) for (const q of [p[0], p[i], p[i + 1]]) v.push(q[0], q[1], h);
      if (!sweep) continue;
      const ox = sweep[0] * h, oy = sweep[1] * h;
      for (let i = 0; i < p.length; i++) {
        const a = p[i], b = p[(i + 1) % p.length];
        v.push(a[0], a[1], h, b[0], b[1], h, b[0] + ox, b[1] + oy, 0,
               a[0], a[1], h, b[0] + ox, b[1] + oy, 0, a[0] + ox, a[1] + oy, 0);
      }
    }
    return new Float32Array(v);
  }
  function paint(t, data, m) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb); gl.viewport(0, 0, t.w, t.h);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(geo); gl.uniformMatrix3fv(U.m, false, m);
    gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, data.length / 3);
  }

  const height = m => Math.min(HMAX, m * PXM);
  function box(cx, cy, w, l, angle, m) {
    const c = Math.cos(angle), s = Math.sin(angle), x = w / 2, y = l / 2;
    return { h: height(m), p: [[-x, -y], [x, -y], [x, y], [-x, y]].map(([a, b]) => [cx + a * c - b * s, cy + a * s + b * c]) };
  }

  // One-time tree pick: blocked on the collision map, green on the art, outside every building.
  function findTrees() {
    if (!mapImage.complete || !collisionData || !mapWidth) return null;
    const step = 6, w = Math.ceil(mapWidth / step), h = Math.ceil(mapHeight / step);
    const read = img => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.imageSmoothingEnabled = false; x.drawImage(img, 0, 0, w, h); return x;
    };
    const art = read(mapImage).getImageData(0, 0, w, h).data;
    const col = read(collisionCanvas).getImageData(0, 0, w, h).data;
    const mask = read(document.createElement('canvas').getContext('2d').canvas);
    mask.clearRect(0, 0, w, h);
    for (const b of buildings) {
      mask.beginPath(); b.polygon.forEach(q => mask.lineTo(q[0] / step, q[1] / step)); mask.closePath();
      mask.lineWidth = 2; mask.fill(); mask.stroke();
    }
    const used = mask.getImageData(0, 0, w, h).data, out = [];
    for (let y = 0; y < h; y++) for (let x = 0, run = 0; x <= w; x++) {
      const i = (y * w + x) * 4;
      const tree = x < w && !used[i + 3] && art[i + 1] > art[i] + 4 && art[i + 1] > art[i + 2] + 8 && art[i + 1] < 140 &&
        getTerrainType(col[i], col[i + 1], col[i + 2]) === 'BLOCKED';
      if (tree) run++;
      else if (run) {
        out.push(box((x - run / 2) * step, (y + .5) * step, run * step, step, 0, heights.tree || 6)); run = 0;
      }
    }
    return out;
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
    const elev = Math.max(14, 65 * Math.sin(Math.PI * t)) * D;
    const az = Math.atan2(.35, -Math.cos(Math.PI * t));     // west -> south -> east
    const len = 1 / Math.tan(elev);                          // length = height * len
    const sweep = [Math.cos(az) * len, Math.sin(az) * len];
    if (!geo) init();
    if (!trees) try { trees = findTrees(); } catch (e) { console.warn("tree shadows off", e); trees = []; }
    if (!trees) return say('waiting for map images');
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);

    if (!staticBuilt) {
      const w = Math.ceil(mapWidth * CS), h = Math.ceil(mapHeight * CS);
      sS = target(w, h); sR = target(w, h); staticBuilt = true;
    }
    const world = [2 / mapWidth, 0, 0, 0, 2 / mapHeight, 0, -1, -1, 1];
    if (!cached || Math.abs(az - cached.az) > .5 * D || Math.abs(elev - cached.elev) > .5 * D) {
      const all = buildings.map(b => ({ p: b.polygon, h: height(b.height_m) })).concat(trees);
      paint(sS, mesh(all, sweep), world);
      paint(sR, mesh(all), world);
      cached = { az, elev };
    }

    const W = ctx.canvas.width, H = ctx.canvas.height, w = Math.ceil(W * RES), h = Math.ceil(H * RES);
    if (!dS || dS.w !== w || dS.h !== h) {
      for (const o of [dS, dR]) if (o) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fb); }
      cv.width = w; cv.height = h; dS = target(w, h); dR = target(w, h);
    }
    const screen = [2 * M.a / W, -2 * M.b / H, 0, 2 * M.c / W, -2 * M.d / H, 0, 2 * M.e / W - 1, 1 - 2 * M.f / H, 1];
    const list = movers();
    paint(dS, mesh(list, sweep), screen);
    paint(dR, mesh(list), screen);

    const i = M.inverse();   // maps (screen uv, y down) to world
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND); gl.useProgram(comp);
    [sS, sR, dS, dR].forEach((o, n) => {
      gl.activeTexture(gl.TEXTURE0 + n); gl.bindTexture(gl.TEXTURE_2D, o.tex); gl.uniform1i(U[['sS', 'sR', 'dS', 'dR'][n]], n);
    });
    gl.activeTexture(gl.TEXTURE0);
    gl.uniformMatrix3fv(U.inv, false, [i.a * W, i.b * W, 0, i.c * H, i.d * H, 0, i.e, i.f, 1]);
    gl.uniform2f(U.size, w, h); gl.uniform2f(U.world, mapWidth, mapHeight);
    gl.uniform1f(U.k, .45 * Math.min(1, Math.min(hour - SUNRISE, SUNSET - hour)));
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(cv, 0, 0, W, H); ctx.restore();
    say(`drawing: hour ${hour.toFixed(1)}, ${buildings.length} buildings, ${trees.length} tree strips, ${list.length} movers, GL error ${gl.getError()}`);
  }

  window.SBShadows = { draw, status: () => state };
  window.setTimeOfDay = hour => { gameSeconds = (((hour % 24) + 24) % 24) / 24 * DAY_LENGTH; };
})();
