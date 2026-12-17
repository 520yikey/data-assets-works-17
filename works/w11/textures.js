/* 南洋小街 · 写实材质纹理库（程序化生成，无外部图片依赖）
 * 每种材质返回 { map, normalMap, roughnessMap }，均为可平铺纹理。
 * 约定：颜色贴图设 sRGB 编码，法线/粗糙度保持线性。
 */
(function () {
  'use strict';

  function cv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h || w; return c; }
  function rng(seed) { let s = (seed >>> 0) || 1; return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

  // 可平铺的值噪声
  function valueNoise(cells, seed) {
    const r = rng(seed), g = new Float32Array(cells * cells);
    for (let i = 0; i < g.length; i++) g[i] = r();
    return function (x, y) {
      const fx = x * cells, fy = y * cells;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      let tx = fx - x0, ty = fy - y0;
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const xa = ((x0 % cells) + cells) % cells, xb = (xa + 1) % cells;
      const ya = ((y0 % cells) + cells) % cells, yb = (ya + 1) % cells;
      const a = g[ya * cells + xa], b = g[ya * cells + xb], c = g[yb * cells + xa], d = g[yb * cells + xb];
      return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    };
  }
  function fbm(seed, octaves, baseCells) {
    const ns = [];
    for (let i = 0; i < octaves; i++) ns.push(valueNoise(baseCells << i, seed + i * 97));
    return function (x, y) {
      let a = 0, amp = 1, tot = 0;
      for (let i = 0; i < ns.length; i++) { a += ns[i](x, y) * amp; tot += amp; amp *= 0.5; }
      return a / tot;
    };
  }

  function hex2rgb(h) {
    const n = parseInt(h.replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function clamp(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  // 高度图（灰度 canvas）→ 法线贴图
  function heightToNormal(hc, strength) {
    const w = hc.width, h = hc.height;
    const src = hc.getContext('2d').getImageData(0, 0, w, h).data;
    const out = cv(w, h), octx = out.getContext('2d');
    const img = octx.createImageData(w, h), d = img.data;
    const H = (x, y) => src[((((y + h) % h) * w) + ((x + w) % w)) * 4] / 255;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
        const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
        let nx = -dx, ny = -dy, nz = 1;
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
        nx /= l; ny /= l; nz /= l;
        const i = (y * w + x) * 4;
        d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    return out;
  }

  function tex(canvas, srgb, repeat) {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.encoding = THREE.sRGBEncoding;
    t.anisotropy = 8;
    if (repeat) t.repeat.set(repeat[0], repeat[1]);
    return t;
  }

  // 通用：按像素函数生成三张贴图
  function bake(size, fn, normalStrength) {
    const cc = cv(size), hc = cv(size), rc = cv(size);
    const cctx = cc.getContext('2d'), hctx = hc.getContext('2d'), rctx = rc.getContext('2d');
    const ci = cctx.createImageData(size, size), hi = hctx.createImageData(size, size), ri = rctx.createImageData(size, size);
    const cd = ci.data, hd = hi.data, rd = ri.data;
    const out = { r: 0, g: 0, b: 0, h: 0, rough: 0.9 };
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        fn(x / size, y / size, out);
        const i = (y * size + x) * 4;
        cd[i] = clamp(out.r); cd[i + 1] = clamp(out.g); cd[i + 2] = clamp(out.b);
        cd[i + 3] = (out.a === undefined) ? 255 : clamp(out.a);
        const hv = clamp(out.h * 255);
        hd[i] = hd[i + 1] = hd[i + 2] = hv; hd[i + 3] = 255;
        const rv = clamp(out.rough * 255);
        rd[i] = rd[i + 1] = rd[i + 2] = rv; rd[i + 3] = 255;
      }
    }
    cctx.putImageData(ci, 0, 0); hctx.putImageData(hi, 0, 0); rctx.putImageData(ri, 0, 0);
    return { map: tex(cc, true), normalMap: tex(heightToNormal(hc, normalStrength || 2), false), roughnessMap: tex(rc, false) };
  }

  const T = {};

  // 拉毛/水刷石外墙：细颗粒 + 大尺度色斑 + 竖向雨痕
  T.stucco = function (baseHex, seed, opt) {
    opt = opt || {};
    const base = hex2rgb(baseHex);
    const n1 = fbm(seed, 5, 4), n2 = fbm(seed + 31, 3, 24), n3 = valueNoise(256, seed + 77);
    const streak = fbm(seed + 13, 3, 8);
    return bake(opt.size || 512, function (u, v, o) {
      const big = n1(u, v), grain = n2(u, v), fine = n3(u, v);
      // 竖向雨痕：沿 v 方向拉长
      const st = streak(u * 3.0, v * 0.25);
      let k = 0.86 + big * 0.2 + (grain - 0.5) * 0.1 + (fine - 0.5) * 0.06;
      k *= 1 - Math.max(0, st - 0.5) * 0.3;
      o.r = base[0] * k; o.g = base[1] * k; o.b = base[2] * k;
      o.h = 0.5 + (grain - 0.5) * 0.22 + (fine - 0.5) * 0.1;
      o.rough = 0.88 + (fine - 0.5) * 0.1;
    }, opt.normal || 1.3);
  };

  // 条石砌体（柱础、勒脚、塔楼）
  T.ashlar = function (baseHex, seed, rows, cols) {
    const base = hex2rgb(baseHex);
    rows = rows || 4; cols = cols || 2;
    const n1 = fbm(seed, 4, 6), n2 = valueNoise(256, seed + 5);
    const r = rng(seed + 9), tone = [];
    for (let i = 0; i < rows * cols; i++) tone.push(0.9 + r() * 0.2);
    return bake(512, function (u, v, o) {
      const fy = v * rows, row = Math.floor(fy);
      const off = (row % 2) * 0.5;
      const fx = u * cols + off, col = Math.floor(fx);
      const lx = fx - col, ly = fy - row;
      const gap = 0.035;
      const inX = lx > gap && lx < 1 - gap, inY = ly > gap * cols / rows * 2 && ly < 1 - gap * cols / rows * 2;
      const mortar = !(inX && inY);
      const t = tone[(((row % rows) + rows) % rows) * cols + (((col % cols) + cols) % cols)];
      const k = t * (0.9 + n1(u, v) * 0.18) + (n2(u, v) - 0.5) * 0.05;
      if (mortar) { o.r = base[0] * 0.84; o.g = base[1] * 0.83; o.b = base[2] * 0.81; o.h = 0.35; o.rough = 0.95; }
      else { o.r = base[0] * k; o.g = base[1] * k; o.b = base[2] * k; o.h = 0.72 + (n2(u, v) - 0.5) * 0.2; o.rough = 0.82; }
    }, 2.2);
  };

  // 筒瓦屋面：竖向筒瓦 + 横向搭接
  T.roofTile = function (baseHex, seed, cols, rows) {
    const base = hex2rgb(baseHex);
    cols = cols || 8; rows = rows || 6;
    const n1 = fbm(seed, 4, 8), n2 = valueNoise(128, seed + 3);
    const r = rng(seed + 21), tone = [];
    for (let i = 0; i < cols * rows; i++) tone.push(0.82 + r() * 0.36);
    return bake(512, function (u, v, o) {
      const fx = u * cols, col = Math.floor(fx), lx = fx - col;
      const fy = v * rows, row = Math.floor(fy), ly = fy - row;
      // 筒瓦截面：半圆
      const prof = Math.sqrt(Math.max(0, 1 - Math.pow(2 * lx - 1, 2)));
      // 搭接：每片瓦下缘略高
      const lap = 0.25 + 0.75 * (1 - ly);
      const t = tone[(((row % rows) + rows) % rows) * cols + (((col % cols) + cols) % cols)];
      const k = t * (0.85 + n1(u, v) * 0.25) * (0.75 + prof * 0.3);
      const moss = Math.max(0, n1(u * 2, v * 2) - 0.62) * 1.4;
      o.r = base[0] * k * (1 - moss * 0.5) + 40 * moss;
      o.g = base[1] * k * (1 - moss * 0.3) + 52 * moss;
      o.b = base[2] * k * (1 - moss * 0.6) + 30 * moss;
      o.h = prof * 0.75 + lap * 0.25;
      o.rough = 0.78 + (n2(u, v) - 0.5) * 0.15;
    }, 4.5);
  };

  // 沥青路面：骨料颗粒 + 修补色差
  T.asphalt = function (seed) {
    const n1 = fbm(seed, 4, 4), n2 = valueNoise(256, seed + 11), n3 = valueNoise(128, seed + 23);
    return bake(512, function (u, v, o) {
      const patch = n1(u, v), ag = n2(u, v), ag2 = n3(u, v);
      const k = 96 + patch * 22 + (ag - 0.5) * 30 + (ag2 - 0.5) * 14;
      o.r = k; o.g = k + 1; o.b = k + 3;
      o.h = 0.5 + (ag - 0.5) * 0.7 + (ag2 - 0.5) * 0.3;
      o.rough = 0.9 - (ag > 0.78 ? 0.25 : 0);
    }, 3.0);
  };

  // 人行道地砖
  T.paving = function (baseHex, seed, n) {
    const base = hex2rgb(baseHex);
    n = n || 4;
    const r = rng(seed + 3), tone = [];
    for (let i = 0; i < n * n; i++) tone.push(0.88 + r() * 0.22);
    const n1 = fbm(seed, 4, 8), n2 = valueNoise(256, seed + 17);
    return bake(512, function (u, v, o) {
      const fx = u * n, fy = v * n, cx = Math.floor(fx), cy = Math.floor(fy);
      const lx = fx - cx, ly = fy - cy;
      const g = 0.03;
      const joint = lx < g || lx > 1 - g || ly < g || ly > 1 - g;
      const t = tone[(((cy % n) + n) % n) * n + (((cx % n) + n) % n)];
      const k = t * (0.9 + n1(u, v) * 0.16) + (n2(u, v) - 0.5) * 0.06;
      if (joint) { o.r = base[0] * 0.6; o.g = base[1] * 0.6; o.b = base[2] * 0.6; o.h = 0.15; o.rough = 0.95; }
      else { o.r = base[0] * k; o.g = base[1] * k; o.b = base[2] * k; o.h = 0.7 + (n2(u, v) - 0.5) * 0.15; o.rough = 0.8; }
    }, 3.0);
  };

  // 室内地砖（抛光）
  T.floorTile = function (baseHex, seed, n) {
    const base = hex2rgb(baseHex);
    n = n || 4;
    const n1 = fbm(seed, 3, 4), n2 = valueNoise(128, seed + 7);
    return bake(512, function (u, v, o) {
      const fx = u * n, fy = v * n, cx = Math.floor(fx), cy = Math.floor(fy);
      const lx = fx - cx, ly = fy - cy;
      const g = 0.018;
      const joint = lx < g || lx > 1 - g || ly < g || ly > 1 - g;
      const vein = n1(u, v);
      const k = 0.92 + vein * 0.14;
      if (joint) { o.r = base[0] * 0.55; o.g = base[1] * 0.55; o.b = base[2] * 0.55; o.h = 0.3; o.rough = 0.9; }
      else { o.r = base[0] * k; o.g = base[1] * k; o.b = base[2] * k; o.h = 0.7; o.rough = 0.22 + n2(u, v) * 0.12; }
    }, 1.6);
  };

  // 木纹（门框、百叶、桌椅）
  T.wood = function (baseHex, seed) {
    const base = hex2rgb(baseHex);
    const n1 = fbm(seed, 4, 4), n2 = valueNoise(256, seed + 19);
    return bake(512, function (u, v, o) {
      const g1 = n1(u * 0.12, v * 5.0);
      const ring = Math.sin((v * 22 + g1 * 3.2) * Math.PI * 2) * 0.5 + 0.5;
      const k = 0.9 + ring * 0.07 + (n2(u, v) - 0.5) * 0.05 + (g1 - 0.5) * 0.08;
      o.r = base[0] * k; o.g = base[1] * k; o.b = base[2] * k;
      o.h = 0.5 + ring * 0.1;
      o.rough = 0.6 + ring * 0.08;
    }, 1.1);
  };

  // 金属卷帘门
  T.shutter = function (baseHex, seed, slats) {
    const base = hex2rgb(baseHex);
    slats = slats || 16;
    const n1 = fbm(seed, 3, 6);
    return bake(256, function (u, v, o) {
      const fy = v * slats, ly = fy - Math.floor(fy);
      const prof = Math.sin(ly * Math.PI);
      const k = 0.78 + prof * 0.22 + (n1(u, v) - 0.5) * 0.08;
      o.r = base[0] * k; o.g = base[1] * k; o.b = base[2] * k;
      o.h = prof;
      o.rough = 0.42 + (1 - prof) * 0.3;
    }, 4.0);
  };

  // 混凝土（路缘、楼板、台阶）
  T.concrete = function (baseHex, seed) {
    const base = hex2rgb(baseHex);
    const n1 = fbm(seed, 5, 4), n2 = valueNoise(256, seed + 29);
    return bake(512, function (u, v, o) {
      const k = 0.85 + n1(u, v) * 0.22 + (n2(u, v) - 0.5) * 0.08;
      o.r = base[0] * k; o.g = base[1] * k; o.b = base[2] * k;
      o.h = 0.5 + (n2(u, v) - 0.5) * 0.5;
      o.rough = 0.9;
    }, 2.0);
  };

  // 室内乳胶漆
  T.plaster = function (baseHex, seed) {
    const base = hex2rgb(baseHex);
    const n1 = fbm(seed, 3, 4), n2 = valueNoise(128, seed + 41);
    return bake(256, function (u, v, o) {
      const k = 0.94 + n1(u, v) * 0.1;
      o.r = base[0] * k; o.g = base[1] * k; o.b = base[2] * k;
      o.h = 0.5 + (n2(u, v) - 0.5) * 0.1;
      o.rough = 0.84;
    }, 0.8);
  };

  // 条纹遮阳棚布料
  T.fabric = function (c1, c2, seed, stripes) {
    const a = hex2rgb(c1), b = hex2rgb(c2);
    stripes = stripes || 6;
    const n1 = fbm(seed, 3, 16);
    return bake(256, function (u, v, o) {
      const s = Math.floor(u * stripes) % 2 === 0;
      const c = s ? a : b;
      const k = 0.88 + n1(u, v) * 0.2;
      o.r = c[0] * k; o.g = c[1] * k; o.b = c[2] * k;
      o.h = 0.5 + n1(u * 4, v * 4) * 0.3;
      o.rough = 0.92;
    }, 1.5);
  };

  // 草地
  T.grass = function (seed) {
    const n1 = fbm(seed, 4, 8), n2 = valueNoise(256, seed + 53);
    return bake(512, function (u, v, o) {
      const k = 0.75 + n1(u, v) * 0.4 + (n2(u, v) - 0.5) * 0.3;
      o.r = 86 * k; o.g = 132 * k; o.b = 62 * k;
      o.h = n2(u, v);
      o.rough = 0.95;
    }, 2.5);
  };

  // 椰子树干（环纹）
  T.palmTrunk = function (seed) {
    const n1 = fbm(seed, 3, 6);
    return bake(256, function (u, v, o) {
      const ring = Math.sin(v * 34 * Math.PI * 2) * 0.5 + 0.5;
      const k = 0.72 + ring * 0.22 + n1(u, v) * 0.14;
      o.r = 132 * k; o.g = 110 * k; o.b = 84 * k;
      o.h = ring;
      o.rough = 0.9;
    }, 3.0);
  };

  // 棕榈叶片（带叶脉）
  // 棕榈羽状叶：带 alpha 通道（叶轴 + 两侧斜向小叶，小叶之间留缝）
  T.frond = function (seed) {
    const n1 = fbm(seed, 3, 8);
    return bake(512, function (u, v, o) {
      const d = Math.abs(u - 0.5) * 2;                       // 0 叶轴 → 1 边缘
      const env = Math.min(1, v * 6) * Math.pow(1 - v, 0.55) * 1.2;   // 叶片包络
      const t = v * 34 - d * 6.0;                            // 小叶向叶尖倾斜
      const fr = t - Math.floor(t);
      const solid = (d < 0.07) ? 1 : ((d < 0.07 + env * 0.93 * (0.55 + 0.45 * fr) && fr > 0.26) ? 1 : 0);
      o.a = solid ? 255 : 0;
      const k = 0.66 + (1 - d) * 0.32 + n1(u, v) * 0.16 + (fr > 0.86 ? -0.1 : 0) + (v > 0.9 ? -0.12 : 0);
      o.r = 56 * k; o.g = 112 * k; o.b = 46 * k;
      o.h = (1 - d) * 0.6 + fr * 0.25;
      o.rough = 0.58;
    }, 2.0);
  };

  // 招牌灯箱（发光面）
  T.signBox = function (text, sub, bg, fg) {
    const c = cv(512, 192), ctx = c.getContext('2d');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, 512, 192);
    const g = ctx.createLinearGradient(0, 0, 0, 192);
    g.addColorStop(0, 'rgba(255,255,255,.22)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.18)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 192);
    ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 6; ctx.strokeRect(3, 3, 506, 186);
    const font = (px, w) => (w || 600) + ' ' + px + 'px "PingFang SC","Microsoft YaHei",sans-serif';
    let name = text; const max = 8;
    if (name.length > max) name = name.slice(0, max - 1) + '…';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    let fs = 72; ctx.font = font(fs);
    while (ctx.measureText(name).width > 468 && fs > 34) { fs -= 4; ctx.font = font(fs); }
    if (sub) {
      ctx.font = font(30, 500); ctx.fillStyle = 'rgba(255,255,255,.78)';
      ctx.fillText(sub, 256, 40);
      ctx.fillStyle = fg; ctx.font = font(fs);
      ctx.fillText(name, 256, 122);
    } else {
      ctx.fillStyle = fg; ctx.font = font(fs);
      ctx.fillText(name, 256, 100);
    }
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
    return t;
  };

  // 竖排侧招（垂直于墙面，沿街视角可读）
  T.signVertical = function (text, sub, bg, fg) {
    const c = cv(128, 448), ctx = c.getContext('2d');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, 128, 448);
    const g = ctx.createLinearGradient(0, 0, 128, 0);
    g.addColorStop(0, 'rgba(255,255,255,.16)'); g.addColorStop(1, 'rgba(0,0,0,.14)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 448);
    ctx.strokeStyle = 'rgba(0,0,0,.38)'; ctx.lineWidth = 5; ctx.strokeRect(2, 2, 124, 444);
    const font = (px, w) => (w || 600) + ' ' + px + 'px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (sub) {
      ctx.font = font(21, 500); ctx.fillStyle = 'rgba(255,255,255,.8)';
      ctx.fillText(sub, 64, 26);
    }
    let name = String(text).replace(/[\s·&!！]/g, '');
    if (name.length > 6) name = name.slice(0, 6);
    const top = 54, avail = 376;
    const step = avail / name.length;
    const fs = Math.max(26, Math.min(56, Math.floor(step * 0.86)));
    ctx.font = font(fs); ctx.fillStyle = fg;
    for (let i = 0; i < name.length; i++) ctx.fillText(name[i], 64, top + step * (i + 0.5));
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
    return t;
  };

  // 路面标线/文字贴花
  T.decal = function (draw, w, h) {
    const c = cv(w || 256, h || 256), ctx = c.getContext('2d');
    draw(ctx, c.width, c.height);
    const t = new THREE.CanvasTexture(c);
    t.encoding = THREE.sRGBEncoding; t.anisotropy = 8;
    return t;
  };

  window.NY_TEX = T;
})();
