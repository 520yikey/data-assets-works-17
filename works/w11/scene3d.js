/* 南洋小街 · 写实三维场景构建器
 * 坐标：X 沿街（东 = +X），Y 向上，Z 横向（南侧 +Z，北侧 -Z）。
 * 街道横断面（南侧为例）：车行道 z∈[-3.5,3.5] → 人行道 |z|∈[3.5,4.5] → 骑楼柱线 d=0（|z|=4.5）
 *   → 骑楼廊道 d∈[0,3] → 店面 d=3 → 后墙 d=9。
 * 全部静态几何按「材质 + 侧」合批，减少 draw call。
 */
(function () {
  'use strict';

  const D = window.NANYANG_DATA;
  const S = D.street;
  const T = window.NY_TEX;

  const HALF = S.width / 2;          // 4.5 柱线
  const ROAD = 3.5;                  // 车行道半宽
  const Y1 = 0.15;                   // 室内/廊道地坪
  const Y2 = S.floorH[0];            // 4.5 二层楼面
  const Y3 = Y2 + S.floorH[1];       // 8.1 三层楼面
  const YT = Y3 + S.floorH[2];       // 11.7 屋面
  const D_SHOP = S.arcadeDepth;      // 3.0 店面线
  const D_BACK = S.unitDepth;        // 9.0 后墙
  const D_CORR = 2.4;                // 二三层外廊进深
  const WT = 0.2;                    // 墙厚
  const SLAB = 0.25;                 // 楼板厚

  const FACADES = ['#dcc088', '#a6c0d2', '#dba17c', '#a8c6a6', '#d8ae5f', '#aeb5d5', '#dba38e'];

  // ---------------- 工具 ----------------
  function scaleBoxUV(g, w, h, d, tile, off) {
    const uv = g.attributes.uv;
    const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) {
      for (let i = 0; i < 4; i++) {
        const k = f * 4 + i;
        uv.setXY(k, uv.getX(k) * dims[f][0] / tile + off, uv.getY(k) * dims[f][1] / tile + off);
      }
    }
    uv.needsUpdate = true;
  }

  function quadGeo(p0, p1, p2, p3, tile) {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array([p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z]);
    const e1 = new THREE.Vector3().subVectors(p1, p0), e2 = new THREE.Vector3().subVectors(p3, p0);
    const n = e1.cross(e2).normalize();
    let idx = [0, 1, 2, 0, 2, 3];
    if (n.y < 0) { idx = [0, 2, 1, 0, 3, 2]; n.negate(); }
    const uLen = p0.distanceTo(p1) / tile, vLen = p0.distanceTo(p3) / tile;
    const uv = new Float32Array([0, 0, uLen, 0, uLen, vLen, 0, vLen]);
    const nn = new Float32Array([n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z]);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nn, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  }

  // ---------------- 布局 ----------------
  function computeLayout(extraNorthStair) {
    const south = D.south.map(u => Object.assign({}, u));
    const north = D.north.map(u => Object.assign({}, u));
    if (extraNorthStair) {
      north.push({ no: '楼梯', name: '北侧楼梯间', cat: '通道', status: '营业中', w: 3.0, pos: '西端', group: '—', by: '—', gap: true });
    }
    const sum = a => a.reduce((s, u) => s + u.w, 0);
    const sLen = sum(south), nLen = sum(north);
    const anchor = a => { const i = a.findIndex(u => u.no === '厕所'); let s = 0; for (let k = 0; k < i; k++) s += a[k].w; return s + a[i].w / 2; };
    const sStart = anchor(south), nStart = anchor(north);
    function place(arr, startX, side) {
      let x = startX; const out = [];
      arr.forEach((u, i) => { const cx = x - u.w / 2; out.push(Object.assign({}, u, { cx, side, idx: i })); x -= u.w; });
      return out;
    }
    const L = { south: place(south, sStart, 'south'), north: place(north, nStart, 'north') };
    L.totalLen = Math.max(sLen, nLen);
    L.eastX = Math.max(sStart, nStart);
    L.westX = Math.min(sStart - sLen, nStart - nLen);
    L.cx = (L.eastX + L.westX) / 2;
    return L;
  }

  // ---------------- 主构建 ----------------
  function build(opts) {
    opts = opts || {};
    const scene = new THREE.Scene();
    const layout = computeLayout(true);
    const colliders = [];      // {x0,x1,z0,z1,y0,y1}
    const surfaces = [];       // {x0,x1,z0,z1,f(x,z)}
    const pickBoxes = [];      // {mesh, u}
    const batches = {};
    const sideMeshes = { south: [], north: [], other: [] };
    const roofMeshes = [];
    const decoMeshes = [];
    const groundMeshes = [];
    const catTopMeshes = [];
    const fenceMeshes = [];
    const lights = [];         // 室内灯位 {x,y,z,side}
    const M = {};

    function emit(mat, geo, side, tag) {
      const k = (side || 'o') + '|' + mat.uuid + '|' + (tag || '');
      if (!batches[k]) batches[k] = { mat, geos: [], side: side || 'o', tag: tag || '' };
      batches[k].geos.push(geo);
    }
    function emitBox(mat, side, x, y, z, w, h, d, tile, tag) {
      const g = new THREE.BoxGeometry(w, h, d);
      scaleBoxUV(g, w, h, d, tile || 2, (Math.abs(x * 0.37 + z * 0.53 + y * 0.21)) % 1);
      g.translate(x, y, z);
      emit(mat, g, side, tag);
    }
    function col(x0, x1, z0, z1, y0, y1) {
      colliders.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: Math.min(z0, z1), z1: Math.max(z0, z1), y0, y1 });
    }
    function surf(x0, x1, z0, z1, f) {
      surfaces.push({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: Math.min(z0, z1), z1: Math.max(z0, z1), f });
    }
    const flat = y => () => y;

    // ---------- 材质 ----------
    function std(set, o) {
      return new THREE.MeshStandardMaterial(Object.assign({
        map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap,
        roughness: 1, metalness: 0, envMapIntensity: 0.42
      }, o || {}));
    }
    M.stucco = {};
    const stuccoSet = T.stucco('#ece7dd', 11, { size: 512, normal: 1.4 });
    FACADES.forEach((c, i) => {
      M.stucco[i] = std(stuccoSet, { color: new THREE.Color(c).convertSRGBToLinear() });
    });
    M.stuccoGap = std(stuccoSet, { color: new THREE.Color('#e4dfd3').convertSRGBToLinear() });
    M.ashlar = std(T.ashlar('#cfc5b1', 23, 4, 2), { normalScale: new THREE.Vector2(0.8, 0.8) });
    M.ashlarDark = std(T.ashlar('#9aa0a4', 29, 5, 2), { normalScale: new THREE.Vector2(1.2, 1.2) });
    M.roof = std(T.roofTile('#a85a44', 37, 8, 6), { normalScale: new THREE.Vector2(1.6, 1.6), side: THREE.DoubleSide });
    M.asphalt = std(T.asphalt(41), { normalScale: new THREE.Vector2(1.0, 1.0) });
    M.pave = std(T.paving('#c9c0ad', 43, 4), {});
    M.paveArcade = std(T.paving('#bfa98c', 47, 6), {});
    M.floorIn = std(T.floorTile('#d9d2c4', 53, 4), { envMapIntensity: 0.22 });
    M.floorUp = std(T.floorTile('#c7b8a2', 59, 4), { envMapIntensity: 0.22 });
    M.wood = std(T.wood('#7c5c44', 61), {});
    M.woodDark = std(T.wood('#5a3a26', 67), {});
    M.shutter = std(T.shutter('#aab1b6', 71, 18), { metalness: 0.55 });
    M.concrete = std(T.concrete('#b9b6ae', 73), { normalScale: new THREE.Vector2(0.55, 0.55) });
    M.plaster = std(T.plaster('#efece4', 79), { envMapIntensity: 0.12 });
    M.plasterWarm = std(T.plaster('#e8dcc8', 83), { envMapIntensity: 0.12 });
    M.fabricRed = std(T.fabric('#c8463a', '#efe6d6', 89, 6), { side: THREE.DoubleSide });
    M.fabricGreen = std(T.fabric('#2f7a58', '#efe6d6', 97, 6), { side: THREE.DoubleSide });
    M.grass = std(T.grass(101), {});
    M.trunk = std(T.palmTrunk(103), {});
    M.frond = std(T.frond(107), { alphaTest: 0.34 });
    M.trim = new THREE.MeshStandardMaterial({ color: new THREE.Color('#f7f4ec').convertSRGBToLinear(), roughness: 0.62, metalness: 0, envMapIntensity: 0.42 });
    M.metalDark = new THREE.MeshStandardMaterial({ color: new THREE.Color('#3a3f45').convertSRGBToLinear(), roughness: 0.45, metalness: 0.7, envMapIntensity: 0.6 });
    M.metalLight = new THREE.MeshStandardMaterial({ color: new THREE.Color('#b8bec4').convertSRGBToLinear(), roughness: 0.35, metalness: 0.8, envMapIntensity: 0.7 });
    M.glass = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#9fc3d6').convertSRGBToLinear(), roughness: 0.06, metalness: 0.15,
      transparent: true, opacity: 0.24, envMapIntensity: 0.42
    });
    M.glassDark = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#42525c').convertSRGBToLinear(), roughness: 0.08, metalness: 0.3,
      transparent: true, opacity: 0.72, envMapIntensity: 1.0
    });
    M.lightPanel = new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff4dc').convertSRGBToLinear() });
    M.flower = new THREE.MeshStandardMaterial({ color: new THREE.Color('#d9503f').convertSRGBToLinear(), roughness: 0.9 });
    M.hedge = std(T.grass(109), { color: new THREE.Color('#7fae68').convertSRGBToLinear() });
    M.bollard = new THREE.MeshStandardMaterial({ color: new THREE.Color('#e2a92e').convertSRGBToLinear(), roughness: 0.5, metalness: 0.3 });
    M.paint = new THREE.MeshStandardMaterial({ color: new THREE.Color('#e9e4d2').convertSRGBToLinear(), roughness: 0.8 });
    M.black = new THREE.MeshStandardMaterial({ color: new THREE.Color('#1c1f22').convertSRGBToLinear(), roughness: 0.7 });

    const catMat = {};
    Object.keys(D.categories).forEach(k => {
      catMat[k] = new THREE.MeshStandardMaterial({
        color: new THREE.Color(D.categories[k].color).convertSRGBToLinear(), roughness: 0.55, metalness: 0.05
      });
    });

    // ---------- 铺位 ----------
    function buildUnit(u) {
      const side = u.side, sgn = side === 'south' ? 1 : -1;
      const w = u.w, hw = w / 2;
      const kind = u.no === '厕所' ? 'toilet' : (u.no === '通道' ? 'passage' : (u.no === '楼梯' ? 'stair' : 'shop'));
      const cat = D.categories[u.cat] || { color: '#888888' };
      const isOpen = u.status === '营业中';
      const isEmpty = u.status === '空置';
      const wall = (kind === 'shop') ? M.stucco[u.idx % FACADES.length] : M.stuccoGap;
      const X = lx => u.cx + lx;
      const Z = d => sgn * (HALF + d);

      function bx(lx0, lx1, d0, d1, y0, y1, mat, o) {
        o = o || {};
        emitBox(mat, side, X((lx0 + lx1) / 2), (y0 + y1) / 2, Z((d0 + d1) / 2),
          Math.abs(lx1 - lx0), Math.abs(y1 - y0), Math.abs(d1 - d0), o.tile || 2, o.tag);
        if (o.collide) col(X(lx0), X(lx1), Z(d0), Z(d1), y0, y1);
      }
      // 朝向街道的贴图面
      function facePlane(tex, lx, d, y, pw, ph, emissive) {
        const g = new THREE.PlaneGeometry(pw, ph);
        const m = new THREE.MeshStandardMaterial({
          map: tex, roughness: 0.4, metalness: 0, envMapIntensity: 0.45,
          emissive: emissive ? new THREE.Color('#ffffff') : new THREE.Color('#000000'),
          emissiveMap: emissive ? tex : null, emissiveIntensity: emissive ? 0.55 : 0
        });
        const mesh = new THREE.Mesh(g, m);
        mesh.position.set(X(lx), y, Z(d));
        mesh.rotation.y = (sgn > 0) ? Math.PI : 0;
        mesh.userData.side = side;
        scene.add(mesh);
        if (side === 'south') sideMeshes.south.push(mesh); else sideMeshes.north.push(mesh);
        return mesh;
      }

      // ===== 一层 =====
      // 廊道地面
      bx(-hw, hw, 0, D_SHOP, 0, Y1, M.paveArcade, { tile: 1.6 });
      // 店面地面
      bx(-hw, hw, D_SHOP, D_BACK, 0, Y1, (kind === 'shop') ? M.floorIn : M.paveArcade, { tile: 1.8 });
      surf(X(-hw), X(hw), Z(0), Z(D_BACK), flat(Y1));

      // 山墙（两侧）
      const pw0 = kind === 'passage' ? D_SHOP : D_SHOP;
      const inner = (kind === 'shop') ? M.plasterWarm : wall;
      bx(-hw, -hw + 0.12, pw0, D_BACK, Y1, Y2 - SLAB, inner, { collide: true, tile: 3 });
      bx(hw - 0.12, hw, pw0, D_BACK, Y1, Y2 - SLAB, inner, { collide: true, tile: 3 });
      // 后墙
      if (kind !== 'passage') {
        bx(-hw, hw, D_BACK - 0.24, D_BACK, Y1, Y2 - SLAB, (kind === 'shop') ? M.plaster : wall, { collide: true, tile: 3 });
        // 后窗
        bx(-0.6, 0.6, D_BACK - 0.27, D_BACK + 0.03, Y1 + 1.3, Y1 + 2.5, M.glassDark, {});
        bx(-0.68, 0.68, D_BACK - 0.25, D_BACK + 0.02, Y1 + 1.22, Y1 + 2.58, M.trim, {});
      } else {
        // 通道：两侧短墙
        bx(-hw, -hw + 0.12, D_BACK - 0.24, D_BACK, Y1, Y2 - SLAB, wall, { collide: true });
        bx(hw - 0.12, hw, D_BACK - 0.24, D_BACK, Y1, Y2 - SLAB, wall, { collide: true });
      }

      // 店面墙与门洞
      const dw = Math.min(w - 1.3, 2.7), dh = 2.95;
      if (kind === 'shop') {
        bx(-hw, -dw / 2, D_SHOP, D_SHOP + WT, Y1, Y2 - SLAB, wall, { collide: true });
        bx(dw / 2, hw, D_SHOP, D_SHOP + WT, Y1, Y2 - SLAB, wall, { collide: true });
        bx(-dw / 2, dw / 2, D_SHOP, D_SHOP + WT, Y1 + dh, Y2 - SLAB, wall, {});
        // 门套
        bx(-dw / 2 - 0.08, -dw / 2, D_SHOP - 0.03, D_SHOP + WT + 0.03, Y1, Y1 + dh + 0.08, M.trim, {});
        bx(dw / 2, dw / 2 + 0.08, D_SHOP - 0.03, D_SHOP + WT + 0.03, Y1, Y1 + dh + 0.08, M.trim, {});
        bx(-dw / 2 - 0.08, dw / 2 + 0.08, D_SHOP - 0.03, D_SHOP + WT + 0.03, Y1 + dh, Y1 + dh + 0.1, M.trim, {});
        if (isOpen) {
          // 玻璃门扇（向内开启）
          for (const sx of [-1, 1]) {
            const g = new THREE.BoxGeometry(0.04, dh - 0.1, dw / 2 - 0.05);
            g.translate(0, 0, -(dw / 4));
            g.rotateY(sx * 1.25);
            g.translate(X(sx * (dw / 2 - 0.04)), Y1 + dh / 2, Z(D_SHOP + 0.12));
            emit(M.glass, g, side);
          }
          // 门头玻璃
          bx(-dw / 2, dw / 2, D_SHOP + 0.06, D_SHOP + 0.1, Y1 + dh - 0.02, Y1 + dh, M.trim, {});
        } else {
          // 卷帘门（落下）
          bx(-dw / 2, dw / 2, D_SHOP + 0.05, D_SHOP + 0.11, Y1, Y1 + dh, M.shutter, { collide: true, tile: 0.9 });
        }
      } else if (kind === 'toilet') {
        bx(-hw, hw, D_SHOP, D_SHOP + WT, Y1, Y2 - SLAB, wall, { collide: true });
        // 门（关闭）
        bx(-0.5, 0.5, D_SHOP - 0.02, D_SHOP + 0.02, Y1, Y1 + 2.1, M.woodDark, { tile: 1.2 });
        bx(-0.58, 0.58, D_SHOP - 0.04, D_SHOP, Y1, Y1 + 2.2, M.trim, {});
      } else if (kind === 'passage') {
        // 通道：前后贯通，无墙
        bx(-hw, hw, D_SHOP, D_SHOP + 0.1, Y2 - SLAB - 0.35, Y2 - SLAB, wall, {});
      }

      // 骑楼柱
      for (const sx of [-1, 1]) {
        const cx = sx * (hw - 0.28);
        bx(cx - 0.25, cx + 0.25, 0, 0.5, Y1, Y2 - SLAB, M.ashlar, { collide: true, tile: 1.4 });
        bx(cx - 0.33, cx + 0.33, -0.06, 0.56, Y1, Y1 + 0.42, M.ashlar, { tile: 1.4 });
        bx(cx - 0.32, cx + 0.32, -0.05, 0.55, Y2 - SLAB - 0.24, Y2 - SLAB, M.trim, {});
      }
      // 檐口梁
      bx(-hw, hw, -0.04, 0.5, Y2 - SLAB - 0.02, Y2 - SLAB + 0.06, M.trim, {});

      // 招牌灯箱
      if (kind === 'shop') {
        const sh = 0.86, sw = Math.min(w - 0.8, 3.4);
        const tex = T.signBox(u.name, u.no, cat.color, '#ffffff');
        bx(-sw / 2 - 0.06, sw / 2 + 0.06, -0.30, -0.14, Y2 - SLAB - sh - 0.06, Y2 - SLAB - 0.02, M.metalDark, { tag: 'deco' });
        facePlane(tex, 0, -0.54, Y2 - SLAB - sh / 2 - 0.04, sw, sh, true);
        // 竖排侧招（双面），沿街视角可读
        const sv = T.signVertical(u.name, u.no, cat.color, '#ffffff');
        const svm = new THREE.MeshStandardMaterial({
          map: sv, roughness: 0.45, metalness: 0, envMapIntensity: 0.45,
          emissive: new THREE.Color('#ffffff'), emissiveMap: sv, emissiveIntensity: 0.5
        });
        const sx = -hw + 0.32, sy = Y2 - SLAB - 1.45, sd = -1.02;
        emitBox(M.metalDark, side, X(sx), sy, Z(sd), 0.07, 2.24, 0.66, 1, 'deco');
        for (const dir of [1, -1]) {
          const pm = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 2.1), svm);
          pm.position.set(X(sx) + dir * 0.04, sy, Z(sd));
          pm.rotation.y = dir * Math.PI / 2;
          pm.userData.side = side;
          scene.add(pm);
          if (side === 'south') sideMeshes.south.push(pm); else sideMeshes.north.push(pm);
        }
        // 侧招吊杆
        emitBox(M.metalDark, side, X(sx), Y2 - SLAB - 0.3, Z(sd + 0.3), 0.05, 0.05, 0.62, 1, 'deco');
        emitBox(M.metalDark, side, X(sx), Y2 - SLAB - 0.3, Z(-0.02), 0.05, 0.3, 0.05, 1, 'deco');
      }

      // 一层店铺陈设
      if (kind === 'shop' && isOpen) furnish(u, Y1, side, sgn, X, Z, w, hw, D_SHOP + WT + 0.1, 0);

      // 吊顶 + 灯盘（店铺）
      if (kind === 'shop') {
        bx(-hw + 0.12, hw - 0.12, D_SHOP + WT, D_BACK - 0.24, Y2 - SLAB - 0.1, Y2 - SLAB, M.plaster, { tile: 3 });
        emitBox(M.lightPanel, side, X(0), Y2 - SLAB - 0.11, Z((D_SHOP + D_BACK) / 2), 1.5, 0.03, 0.32, 2);
        emitBox(M.lightPanel, side, X(0), Y2 - SLAB - 0.11, Z(D_SHOP + 1.5), 1.5, 0.03, 0.32, 2);
        lights.push({ x: X(0), y: Y2 - SLAB - 0.7, z: Z((D_SHOP + D_BACK) / 2), side });
      }

      // 遮阳棚
      if (kind === 'shop' && isOpen) {
        const g = new THREE.BoxGeometry(dw + 0.5, 0.05, 1.5);
        scaleBoxUV(g, dw + 0.5, 0.05, 1.5, 0.5, 0);
        g.rotateX(sgn * 0.24);
        g.translate(X(0), Y1 + dh + 0.34, Z(D_SHOP - 0.68));
        emit((u.idx % 2 === 0) ? M.fabricRed : M.fabricGreen, g, side);
      }

      // ===== 二、三层 =====
      const stair = (kind === 'stair');
      const slabD = stair ? 3.3 : D_BACK;
      for (let f = 0; f < 2; f++) {
        const y0 = f === 0 ? Y2 : Y3;
        const y1 = y0 + S.floorH[f + 1];
        // 楼板（同时是下层天花 / 本层地面）
        if (f === 0) bx(-hw, hw, 0, slabD, y0 - SLAB, y0, M.concrete, { tile: 3 });
        else bx(-hw, hw, 0, slabD, y0 - SLAB, y0, M.concrete, { tile: 3 });
        // 外廊地面（面层）
        bx(-hw, hw, 0.14, D_CORR, y0, y0 + 0.02, M.paveArcade, { tile: 1.6 });
        // 栏杆（实心栏板 + 压顶）
        bx(-hw + 0.5, hw - 0.5, 0, 0.14, y0, y0 + 1.02, wall, { collide: true, tile: 2 });
        bx(-hw + 0.5, hw - 0.5, -0.04, 0.18, y0 + 1.02, y0 + 1.1, M.trim, {});
        // 楼层梁
        bx(-hw, hw, -0.04, 0.5, y1 - SLAB - 0.42, y1 - SLAB, wall, { tile: 2 });
        bx(-hw, hw, -0.08, 0.52, y1 - SLAB - 0.5, y1 - SLAB - 0.42, M.trim, {});
        // 柱
        for (const sx of [-1, 1]) {
          const cx = sx * (hw - 0.28);
          bx(cx - 0.25, cx + 0.25, 0, 0.5, y0, y1 - SLAB - 0.42, M.ashlar, { collide: true, tile: 1.4 });
        }
        if (stair) continue;
        // 房间隔墙
        const inner2 = (kind === 'shop') ? M.plaster : wall;
        bx(-hw, -hw + 0.12, D_CORR, D_BACK, y0, y1 - SLAB, inner2, { collide: true, tile: 3 });
        bx(hw - 0.12, hw, D_CORR, D_BACK, y0, y1 - SLAB, inner2, { collide: true, tile: 3 });
        bx(-hw, hw, D_BACK - 0.24, D_BACK, y0, y1 - SLAB, (kind === 'shop') ? M.plaster : wall, { collide: true, tile: 3 });
        bx(-0.6, 0.6, D_BACK - 0.02, D_BACK + 0.03, y0 + 1.0, y0 + 2.2, M.glassDark, {});
        bx(-0.68, 0.68, D_BACK, D_BACK + 0.05, y0 + 0.92, y0 + 2.28, M.trim, {});
        // 房间地面
        bx(-hw + 0.12, hw - 0.12, D_CORR + WT, D_BACK - 0.24, y0, y0 + 0.02, M.floorUp, { tile: 1.8 });
        surf(X(-hw), X(hw), Z(D_CORR + WT), Z(D_BACK - 0.24), flat(y0));
        // 房间前墙：门 + 窗
        const drw = 1.0, drh = 2.15;
        const doorX = (u.idx % 2 === 0) ? -hw * 0.45 : hw * 0.45;
        const winW = Math.min(1.5, w - drw - 1.0);
        const winX = (doorX < 0) ? hw * 0.4 : -hw * 0.4;
        // 门两侧墙
        const segs = [];
        const a = -hw, b = hw;
        const d0 = doorX - drw / 2, d1 = doorX + drw / 2;
        const w0 = winX - winW / 2, w1 = winX + winW / 2;
        segs.push([a, Math.min(d0, w0)]);
        if (d0 < w0) { segs.push([d0, d1]); segs.push([d1, w0]); }
        else { segs.push([w0, w1]); segs.push([w1, d0]); }
        segs.push([Math.max(d1, w1), b]);
        segs.forEach(s => { if (s[1] - s[0] > 0.02) bx(s[0], s[1], D_CORR, D_CORR + WT, y0, y1 - SLAB, wall, { collide: true }); });
        // 门楣 / 窗楣 / 窗台
        bx(d0, d1, D_CORR, D_CORR + WT, y0 + drh, y1 - SLAB, wall, {});
        bx(w0, w1, D_CORR, D_CORR + WT, y0 + 0.95, y0 + 1.0, M.trim, {});
        bx(w0, w1, D_CORR, D_CORR + WT, y0 + 2.25, y1 - SLAB, wall, {});
        // 窗玻璃 + 窗框
        bx(w0, w1, D_CORR + 0.06, D_CORR + 0.1, y0 + 1.0, y0 + 2.25, M.glassDark, {});
        bx(w0 - 0.05, w0, D_CORR - 0.02, D_CORR + WT, y0 + 1.0, y0 + 2.25, M.trim, {});
        bx(w1, w1 + 0.05, D_CORR - 0.02, D_CORR + WT, y0 + 1.0, y0 + 2.25, M.trim, {});
        bx((w0 + w1) / 2 - 0.025, (w0 + w1) / 2 + 0.025, D_CORR + 0.04, D_CORR + 0.12, y0 + 1.0, y0 + 2.25, M.trim, {});
        // 门套
        bx(d0 - 0.06, d0, D_CORR - 0.02, D_CORR + WT, y0, y0 + drh, M.trim, {});
        bx(d1, d1 + 0.06, D_CORR - 0.02, D_CORR + WT, y0, y0 + drh, M.trim, {});
        bx(d0 - 0.06, d1 + 0.06, D_CORR - 0.02, D_CORR + WT, y0 + drh, y0 + drh + 0.08, M.trim, {});
        // 室内灯盘
        emitBox(M.lightPanel, side, X(0), y1 - SLAB - 0.03, Z((D_CORR + D_BACK) / 2), 1.2, 0.03, 0.3, 2);
        lights.push({ x: X(0), y: y1 - SLAB - 0.5, z: Z((D_CORR + D_BACK) / 2), side });
        // 店内陈设
        furnish(u, y0, side, sgn, X, Z, w, hw, D_CORR + WT + 0.1, (u.idx % 2 === 0) ? -1 : 1);
      }
      // 楼梯间：二三层补建山墙与后墙（梯段井道需要封闭）
      if (stair) {
        bx(-hw, -hw + 0.12, D_SHOP, D_BACK, Y2 - SLAB, YT - SLAB, wall, { collide: true });
        bx(hw - 0.12, hw, D_SHOP, D_BACK, Y2 - SLAB, YT - SLAB, wall, { collide: true });
        bx(-hw, hw, D_BACK - 0.24, D_BACK, Y2 - SLAB, YT - SLAB, wall, { collide: true });
      }
      // 类别色顶板（隐藏屋顶后可见，用于平面图）
      {
        const c2 = new THREE.Color((kind === 'shop') ? cat.color : '#e6e1d6').convertSRGBToLinear();
        const g = new THREE.BoxGeometry(w - 0.06, 0.05, D_BACK - 0.1);
        g.translate(u.cx, YT + 0.03, Z(D_BACK / 2));
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c2 }));
        m.visible = false;
        scene.add(m);
        catTopMeshes.push(m);
      }
      // 屋面板（楼梯间满铺，避免梯段上方露天）
      bx(-hw, hw, 0, (stair ? D_BACK : slabD), YT - SLAB, YT, M.concrete, { tile: 3, tag: 'roof' });

      // 外廊可行走面（整条连续）
      // （在 buildRow 后统一添加）

      // ===== 屋顶 =====
      const ridgeD = D_BACK / 2, pitch = 0.36, rise = ridgeD * pitch;
      const eave = 0.45;
      const p = (lx, d, y) => new THREE.Vector3(X(lx), y, Z(d));
      emit(M.roof, quadGeo(p(-hw, -eave, YT + 0.02), p(hw, -eave, YT + 0.02), p(hw, ridgeD, YT + rise), p(-hw, ridgeD, YT + rise), 2.6), side, 'roof');
      emit(M.roof, quadGeo(p(-hw, D_BACK + eave, YT + 0.02), p(hw, D_BACK + eave, YT + 0.02), p(hw, ridgeD, YT + rise), p(-hw, ridgeD, YT + rise), 2.6), side, 'roof');
      // 屋脊
      emitBox(M.ashlarDark, side, X(0), YT + rise + 0.06, Z(ridgeD), w, 0.16, 0.34, 1.2, 'roof');
      // 檐口封檐板
      bx(-hw, hw, -eave - 0.03, -eave + 0.02, YT - 0.14, YT + 0.04, M.trim, { tag: 'roof' });
      bx(-hw, hw, D_BACK + eave - 0.02, D_BACK + eave + 0.03, YT - 0.14, YT + 0.04, M.trim, { tag: 'roof' });
      // 山墙（每排两端）
      if (u.rowEnd) {
        const g = new THREE.BufferGeometry();
        const s = u.rowEnd === 'east' ? 1 : -1;
        const x = X(s * hw);
        const v = [x, YT, Z(0), x, YT, Z(D_BACK), x, YT + rise, Z(ridgeD)];
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
        g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([s, 0, 0, s, 0, 0, s, 0, 0]), 3));
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 4.5, 0, 2.25, 0.8]), 2));
        g.setIndex(s > 0 ? [0, 2, 1] : [0, 1, 2]);
        emit(wall, g, side, 'roof');
      }
      // 山花（临街巴洛克山墙）
      if (kind === 'shop' && (u.idx % 2 === 0)) {
        const gw = Math.min(w * 0.4, 2.0);
        const g = new THREE.CylinderGeometry(gw, gw, 0.3, 28, 1, false, 0, Math.PI);
        g.rotateZ(Math.PI / 2); g.rotateY(Math.PI / 2); g.scale(1, 1, 0.8);
        g.translate(X(0), YT + 0.12, Z(-0.02));
        emit(M.trim, g, side, 'roof');
        const oc = new THREE.CylinderGeometry(0.32, 0.32, 0.34, 20);
        oc.rotateX(Math.PI / 2);
        oc.translate(X(0), YT + 0.62, Z(-0.02));
        emit(M.glassDark, oc, side, 'roof');
        const fin = new THREE.ConeGeometry(0.18, 0.5, 10);
        fin.translate(X(0), YT + gw * 0.8 + 0.36, Z(-0.02));
        emit(M.trim, fin, side, 'roof');
      }

      // 楼梯间
      if (stair) buildStair(u, side, sgn, X, Z, w, hw, wall);

      // 拾取盒
      const pk = new THREE.Mesh(new THREE.BoxGeometry(w, YT, D_BACK),
        new THREE.MeshBasicMaterial({ visible: false }));
      pk.position.set(u.cx, YT / 2, Z(D_BACK / 2));
      pk.userData = u;
      scene.add(pk);
      pickBoxes.push(pk);
    }

    // ---------- 店内陈设 ----------
    function furnish(u, y0, side, sgn, X, Z, w, hw, d0, doorSide) {
      const cat = u.cat;
      const d1 = D_BACK - 0.3;
      const cxl = (doorSide === 0) ? -hw * 0.5 : -doorSide * hw * 0.45;
      // 收银台
      emitBox(M.woodDark, side, X(cxl), y0 + 0.55, Z(d0 + 0.9), 1.6, 1.1, 0.6, 1.2);
      col(X(cxl - 0.8), X(cxl + 0.8), Z(d0 + 0.6), Z(d0 + 1.2), y0, y0 + 1.1);
      emitBox(M.trim, side, X(cxl), y0 + 1.12, Z(d0 + 0.9), 1.7, 0.05, 0.7, 1.2);
      // 收银机
      emitBox(M.black, side, X(cxl), y0 + 1.32, Z(d0 + 0.9), 0.42, 0.32, 0.3, 1.0);
      // 背墙墙裙（窗下）+ 窗上灯箱带，避免大面积空白墙
      emitBox(M.woodDark, side, X(0), y0 + 0.5, Z(D_BACK - 0.27), w - 0.3, 1.0, 0.04, 1.2);
      emitBox(M.trim, side, X(0), y0 + 3.02, Z(D_BACK - 0.26), w - 0.5, 0.66, 0.03, 1.2);
      emitBox(catMat[cat] || M.trim, side, X(0), y0 + 3.02, Z(D_BACK - 0.285), w - 0.7, 0.52, 0.04, 1.2);
      if (cat === '餐厅' || cat === '档口') {
        const n = Math.max(2, Math.floor((w - 1.6) / 1.5));
        for (let i = 0; i < n; i++) {
          const lx = -hw + 0.9 + i * ((w - 1.8) / Math.max(1, n - 1));
          for (const dz of [d0 + 1.7, d0 + 3.5]) {
            if (dz > d1 - 0.6) continue;
            emitBox(M.wood, side, X(lx), y0 + 0.74, Z(dz), 0.8, 0.05, 0.8, 1.0);
            emitBox(M.metalDark, side, X(lx), y0 + 0.36, Z(dz), 0.08, 0.72, 0.08, 1.0);
            emitBox(M.metalDark, side, X(lx), y0 + 0.02, Z(dz), 0.42, 0.04, 0.42, 1.0);
            col(X(lx - 0.4), X(lx + 0.4), Z(dz - 0.4), Z(dz + 0.4), y0, y0 + 0.8);
            for (const sx of [-0.62, 0.62]) {
              emitBox(M.woodDark, side, X(lx + sx), y0 + 0.44, Z(dz), 0.36, 0.05, 0.36, 1.0);
              emitBox(M.metalDark, side, X(lx + sx), y0 + 0.22, Z(dz), 0.06, 0.44, 0.06, 1.0);
            }
          }
        }
      } else {
        for (const sx of [-1, 1]) {
          const lx = sx * (hw - 0.42);
          if (Math.abs(lx - cxl) < 0.9) continue;
          emitBox(M.wood, side, X(lx), y0 + 0.9, Z((d0 + d1) / 2), 0.42, 1.8, d1 - d0 - 0.4, 1.2);
          col(X(lx - 0.21), X(lx + 0.21), Z(d0 + 0.2), Z(d1 - 0.2), y0, y0 + 1.8);
          for (let k = 0; k < 4; k++) {
            emitBox(M.trim, side, X(lx), y0 + 0.3 + k * 0.42, Z((d0 + d1) / 2), 0.44, 0.03, d1 - d0 - 0.42, 1.2);
          }
        }
        const mid = (d0 + d1) / 2 + 0.6;
        emitBox(M.wood, side, X(0), y0 + 0.45, Z(mid), 1.1, 0.9, 1.8, 1.2);
        col(X(-0.55), X(0.55), Z(mid - 0.9), Z(mid + 0.9), y0, y0 + 0.9);
        for (let k = 0; k < 3; k++) {
          emitBox(M.trim, side, X(0), y0 + 0.95, Z(mid - 0.6 + k * 0.6), 0.7, 0.12, 0.4, 1.2);
        }
      }
    }

    // ---------- 楼梯间（双跑折返） ----------
    function buildStair(u, side, sgn, X, Z, w, hw, wall) {
      const dA = 3.3, dB = 7.0, dL = D_BACK - 0.24;
      const fw = (w - 0.1) / 2;
      const flights = [
        { y0: Y1, rise: (Y2 - Y1) / 2, left: true },
        { y0: Y1 + (Y2 - Y1) / 2, rise: (Y2 - Y1) / 2, left: false },
        { y0: Y2, rise: (Y3 - Y2) / 2, left: true },
        { y0: Y2 + (Y3 - Y2) / 2, rise: (Y3 - Y2) / 2, left: false }
      ];
      const N = 13;
      flights.forEach(fl => {
        const run = dB - dA, stepRun = run / N, stepRise = fl.rise / N;
        const lx0 = fl.left ? -hw + 0.05 : 0.05, lx1 = fl.left ? -0.05 : hw - 0.05;
        for (let i = 0; i < N; i++) {
          const d0 = fl.left ? dA + i * stepRun : dB - (i + 1) * stepRun;
          const top = fl.y0 + (i + 1) * stepRise;
          emitBox(M.concrete, side, X((lx0 + lx1) / 2), top - 0.16, Z(d0 + stepRun / 2),
            lx1 - lx0, 0.32, stepRun, 1.2);
        }
        // 梯段底板
        const len = Math.sqrt(run * run + fl.rise * fl.rise);
        const ang = Math.atan2(fl.rise, run);
        const g = new THREE.BoxGeometry(lx1 - lx0, 0.14, len);
        scaleBoxUV(g, lx1 - lx0, 0.14, len, 1.5, 0);
        g.rotateX(fl.left ? -ang : ang);
        g.translate(X((lx0 + lx1) / 2), fl.y0 + fl.rise / 2 - 0.22, Z((dA + dB) / 2));
        emit(M.concrete, g, side);
        // 可行走斜面
        const sgnD = fl.left ? 1 : -1;
        const yBase = fl.y0, yTop = fl.y0 + fl.rise;
        surf(X(lx0), X(lx1), Z(dA), Z(dB), (x, z) => {
          const d = Math.abs(z) - HALF;
          const t = Math.min(1, Math.max(0, (d - dA) / run));
          return fl.left ? yBase + t * fl.rise : yTop - t * fl.rise;
        });
        // 梯段扶手：沿梯段倾斜，贴中间隔墙一侧
        const hg = new THREE.BoxGeometry(0.05, 0.06, len);
        hg.rotateX(fl.left ? -ang : ang);
        hg.translate(X(fl.left ? -0.13 : 0.13), fl.y0 + fl.rise / 2 + 0.95, Z((dA + dB) / 2));
        emit(M.metalDark, hg, side);
        // 扶手立柱
        for (let k = 0; k <= 3; k++) {
          const t = k / 3;
          const dd = fl.left ? dA + t * run : dB - t * run;
          const yy = fl.left ? fl.y0 + t * fl.rise : fl.y0 + (1 - t) * fl.rise;
          emitBox(M.metalDark, side, X(fl.left ? -0.13 : 0.13), yy + 0.47, Z(dd), 0.04, 0.94, 0.04, 1.0);
        }
      });
      // 休息平台
      [Y1 + (Y2 - Y1) / 2, Y2 + (Y3 - Y2) / 2].forEach(y => {
        emitBox(M.concrete, side, X(0), y - 0.1, Z((dB + dL) / 2), w, 0.2, dL - dB, 1.5);
        surf(X(-hw), X(hw), Z(dB), Z(dL), flat(y));
      });
      // 中间隔墙
      emitBox(wall, side, X(0), (Y1 + YT) / 2, Z((dA + dB) / 2), 0.1, YT - Y1, dB - dA, 2);
      col(X(-0.05), X(0.05), Z(dA), Z(dB), Y1, YT);
      // 一层右半封堵墙（梯段下方不进入）
      emitBox(wall, side, X((0.05 + hw) / 2), (Y1 + Y2 - SLAB) / 2, Z(dA + 0.08), hw - 0.05, Y2 - SLAB - Y1, 0.16, 2);
      col(X(0.05), X(hw), Z(dA), Z(dA + 0.16), Y1, Y2 - SLAB);
      // 楼梯间灯
      [Y2 - 0.6, Y3 - 0.6].forEach(y => {
        emitBox(M.lightPanel, side, X(0), y, Z((dA + dB) / 2), 0.3, 0.03, 1.2, 2);
        lights.push({ x: X(0), y: y - 0.4, z: Z((dA + dB) / 2), side });
      });
    }

    // ---------- 逐排构建 ----------
    ['south', 'north'].forEach(side => {
      const arr = layout[side];
      arr.forEach((u, i) => {
        u.rowEnd = (i === 0) ? 'east' : (i === arr.length - 1 ? 'west' : null);
        buildUnit(u);
      });
      const sgn = side === 'south' ? 1 : -1;
      const x0 = Math.min.apply(null, arr.map(u => u.cx - u.w / 2));
      const x1 = Math.max.apply(null, arr.map(u => u.cx + u.w / 2));
      // 外廊连续可行走面
      surf(x0, x1, sgn * HALF, sgn * (HALF + D_CORR), flat(Y2));
      surf(x0, x1, sgn * HALF, sgn * (HALF + D_CORR), flat(Y3));
      // 外廊两端封口栏板
      [Y2, Y3].forEach(y => {
        [x0, x1].forEach(x => {
          emitBox(M.stuccoGap, side, x, y + 0.55, sgn * (HALF + D_CORR / 2), 0.14, 1.1, D_CORR, 2);
          col(x - 0.07, x + 0.07, sgn * HALF, sgn * (HALF + D_CORR), y, y + 1.1);
        });
      });
    });

    // ---------- 地面与道路 ----------
    const xa = layout.westX - 40, xb = layout.eastX + 40;
    // 草地基底
    emitBox(M.grass, 'o', (xa + xb) / 2, -0.06, 0, xb - xa + 80, 0.1, 200, 6, 'ground');
    // 车行道
    emitBox(M.asphalt, 'o', (xa + xb) / 2, -0.02, 0, xb - xa, 0.1, ROAD * 2, 5, 'ground');
    surf(xa, xb, -ROAD, ROAD, flat(0));
    // 人行道 + 路缘
    for (const sgn of [1, -1]) {
      emitBox(M.pave, 'o', (xa + xb) / 2, 0.02, sgn * (ROAD + (HALF - ROAD) / 2), xb - xa, 0.2, HALF - ROAD, 2.2, 'ground');
      emitBox(M.concrete, 'o', (xa + xb) / 2, 0.06, sgn * (ROAD + 0.08), xb - xa, 0.26, 0.16, 1.5, 'ground');
      surf(xa, xb, sgn * ROAD, sgn * HALF, flat(Y1));
      // 后巷
      emitBox(M.concrete, 'o', (xa + xb) / 2, 0.02, sgn * (HALF + D_BACK + 5), xb - xa, 0.2, 10, 4, 'ground');
      surf(xa, xb, sgn * (HALF + D_BACK), sgn * (HALF + D_BACK + 10), flat(Y1));
      // 围墙
      emitBox(M.ashlar, 'o', (xa + xb) / 2, 1.2, sgn * (HALF + D_BACK + 10), xb - xa, 2.4, 0.24, 1.6, 'fence');
      col(xa, xb, sgn * (HALF + D_BACK + 9.88), sgn * (HALF + D_BACK + 10.12), 0, 2.4);
    }
    // 车道标线
    for (let x = layout.westX - 30; x < layout.eastX + 30; x += 6) {
      emitBox(M.paint, 'o', x, 0.035, 0, 3.0, 0.01, 0.15, 2, 'ground');
    }
    // 停止线
    [layout.eastX + 6, layout.westX - 6].forEach(x => {
      emitBox(M.paint, 'o', x, 0.035, 0, 0.35, 0.01, ROAD * 2 - 0.4, 2, 'ground');
    });

    // ---------- 行道树 / 花坛 / 挡车桩 / 路灯 ----------
    const prng = seed => { let v = (seed >>> 0) || 1; return () => { v = (Math.imul(v, 1664525) + 1013904223) >>> 0; return v / 4294967296; }; };
    function palm(x, z, h, seed) {
      const sgn = (z >= 0) ? 1 : -1;
      const g = new THREE.CylinderGeometry(0.15, 0.26, h, 12, 6);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * (h / 1.2));
      g.translate(x, h / 2, z);
      emit(M.trunk, g, 'o', 'deco');
      col(x - 0.28, x + 0.28, z - 0.28, z + 0.28, 0, h);
      // 羽状叶：V 形截面条带 + alpha 贴图，沿长度下垂
      function frond(a, len, rise, droop, W) {
        // 朝建筑一侧的叶片按可用进深截短，并改为向上生长，避免穿入外廊
        const c = Math.cos(a) * sgn, sa = Math.abs(Math.sin(a));
        let L = len;
        if (c > 0.02) {
          const room = 0.72 - W * sa;
          L = Math.min(len, Math.max(0.3, room / c));
          rise = Math.min(1.6, rise + (len - L) * 0.5);
          droop = droop * 0.6;
        }
        len = L;
        const seg = 8, pos = [], nor = [], uvs = [], idx = [];
        for (let k = 0; k <= seg; k++) {
          const t = k / seg;
          const r = t * len;
          const yy = t * rise - Math.pow(t, 1.9) * len * droop;
          for (const sd of [-1, 0, 1]) {
            pos.push(sd * W, yy - Math.abs(sd) * W * 0.42, r);
            nor.push(sd * 0.38, 0.92, 0);
            uvs.push(sd * 0.5 + 0.5, t);
          }
          if (k < seg) {
            const q = k * 3;
            // 正反两套三角形：配合单面材质，两侧都按朝上的法线受光（双面材质会在背面翻转法线导致发黑）
            idx.push(q, q + 1, q + 3, q + 1, q + 4, q + 3, q + 1, q + 2, q + 4, q + 2, q + 5, q + 4);
            idx.push(q, q + 3, q + 1, q + 1, q + 3, q + 4, q + 1, q + 4, q + 2, q + 2, q + 4, q + 5);
          }
        }
        const fg = new THREE.BufferGeometry();
        fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
        fg.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3));
        fg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
        fg.setIndex(idx);
        fg.rotateY(a);
        fg.translate(x, h, z);
        emit(M.frond, fg, 'o', 'deco');
      }
      const r0 = prng(Math.round(seed * 977) + 13);
      const n1 = 11, n2 = 7;
      for (let i = 0; i < n1; i++) frond((i / n1) * Math.PI * 2 + seed, 2.7 + r0() * 0.6, 0.3 + r0() * 0.3, 0.44 + r0() * 0.2, 0.46);
      for (let i = 0; i < n2; i++) frond((i / n2) * Math.PI * 2 + seed * 1.7 + 0.4, 1.9 + r0() * 0.5, 0.85 + r0() * 0.45, 0.22 + r0() * 0.12, 0.4);
      const nut = new THREE.SphereGeometry(0.24, 10, 8);
      nut.translate(x, h + 0.04, z);
      emit(M.hedge, nut, 'o', 'deco');
    }
    const palmXs = [];
    for (let x = layout.westX - 4, i = 0; x <= layout.eastX + 4; x += 13, i++) {
      palm(x, HALF - 0.8, 8.0 + (i % 3) * 0.5, i * 1.3); palmXs.push(x);
      palm(x + 6.5, -(HALF - 0.8), 7.7 + (i % 4) * 0.4, i * 2.1); palmXs.push(x + 6.5);
    }
    // 花坛
    for (let x = layout.westX + 5; x < layout.eastX - 4; x += 13) {
      for (const sgn of [1, -1]) {
        const z = sgn * (HALF - 0.55);
        emitBox(M.ashlar, 'o', x, 0.32, z, 3.0, 0.5, 0.8, 1.2, 'deco');
        emitBox(M.hedge, 'o', x, 0.66, z, 2.8, 0.3, 0.6, 1.0, 'deco');
        emitBox(M.flower, 'o', x, 0.86, z, 2.6, 0.14, 0.5, 1.0, 'deco');
        col(x - 1.5, x + 1.5, z - 0.4, z + 0.4, 0, 0.9);
      }
    }
    // 挡车桩
    for (let x = layout.westX - 6; x < layout.eastX + 6; x += 4.2) {
      if (palmXs.some(px => Math.abs(px - x) < 1.4)) continue;   // 让开行道树
      for (const sgn of [1, -1]) {
        const z = sgn * (ROAD + 0.25);
        const g = new THREE.TorusGeometry(0.34, 0.05, 8, 16, Math.PI);
        g.rotateY(Math.PI / 2);
        g.translate(x, 0.15, z);
        emit(M.bollard, g, 'o', 'deco');
        col(x - 0.1, x + 0.1, z - 0.36, z + 0.36, 0, 0.6);
      }
    }
    // 路灯
    for (let x = layout.westX + 2; x < layout.eastX; x += 26) {
      for (const sgn of [1, -1]) {
        const z = sgn * (ROAD + 0.55);
        emitBox(M.metalDark, 'o', x, 2.6, z, 0.12, 5.2, 0.12, 1, 'deco');
        emitBox(M.metalDark, 'o', x, 5.2, z - sgn * 0.5, 0.1, 0.08, 1.1, 1, 'deco');
        emitBox(M.lightPanel, 'o', x, 5.12, z - sgn * 0.95, 0.34, 0.05, 0.5, 1, 'deco');
        col(x - 0.1, x + 0.1, z - 0.1, z + 0.1, 0, 5.2);
      }
    }
    // 长椅
    for (let x = layout.westX + 12; x < layout.eastX - 8; x += 26) {
      for (const sgn of [1, -1]) {
        const z = sgn * (HALF - 0.55);
        emitBox(M.wood, 'o', x, 0.62, z, 1.8, 0.06, 0.45, 1.0, 'deco');
        emitBox(M.wood, 'o', x, 0.9, z + sgn * 0.2, 1.8, 0.4, 0.05, 1.0, 'deco');
        emitBox(M.metalDark, 'o', x - 0.8, 0.38, z, 0.06, 0.5, 0.4, 1.0, 'deco');
        emitBox(M.metalDark, 'o', x + 0.8, 0.38, z, 0.06, 0.5, 0.4, 1.0, 'deco');
        col(x - 0.9, x + 0.9, z - 0.25, z + 0.25, 0, 1.1);
      }
    }

    // ---------- 东端钟楼 ----------
    (function tower() {
      const tx = layout.eastX + 3.6, tz = HALF + 5.2, tw = 5.4, th = YT + 4.2;
      emitBox(M.ashlar, 'o', tx, th / 2, tz, tw, th, tw, 1.6, 'tower');
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        emitBox(M.trim, 'o', tx + sx * (tw / 2 - 0.22), th / 2, tz + sz * (tw / 2 - 0.22), 0.52, th, 0.52, 1.6, 'tower');
      }
      for (let y = Y2; y < th - 1; y += S.floorH[1]) {
        emitBox(M.trim, 'o', tx, y, tz, tw + 0.3, 0.22, tw + 0.3, 1.6, 'tower');
      }
      for (const [dx, dz, ry] of [[0, tw / 2 + 0.03, 0], [0, -tw / 2 - 0.03, Math.PI], [tw / 2 + 0.03, 0, Math.PI / 2], [-tw / 2 - 0.03, 0, -Math.PI / 2]]) {
        const g = new THREE.BoxGeometry(1.7, th - Y2 - 1.4, 0.08);
        g.rotateY(ry);
        g.translate(tx + dx, (Y2 + th) / 2 - 0.2, tz + dz);
        emit(M.glassDark, g, 'o', 'tower');
        const f = new THREE.CylinderGeometry(1.15, 1.15, 0.1, 32);
        f.rotateX(Math.PI / 2); f.rotateY(ry);
        f.translate(tx + dx * 1.02, th - 2.6, tz + dz * 1.02);
        emit(M.trim, f, 'o', 'tower');
      }
      emitBox(M.trim, 'o', tx, th + 0.2, tz, tw + 0.9, 0.4, tw + 0.9, 1.6, 'tower');
      const roof = new THREE.ConeGeometry(tw * 0.84, 3.4, 4);
      roof.rotateY(Math.PI / 4);
      roof.translate(tx, th + 0.4 + 1.7, tz);
      emit(M.roof, roof, 'o', 'tower');
      const sp = new THREE.CylinderGeometry(0.04, 0.07, 2.4, 8);
      sp.translate(tx, th + 0.4 + 3.4 + 1.2, tz);
      emit(M.metalDark, sp, 'o', 'tower');
      col(tx - tw / 2, tx + tw / 2, tz - tw / 2, tz + tw / 2, 0, th);
    })();

    // ---------- 东西入口门楼 ----------
    [layout.eastX + 9, layout.westX - 9].forEach((gx, gi) => {
      for (const sgn of [1, -1]) {
        emitBox(M.ashlar, 'o', gx, 3.6, sgn * (HALF + 1.2), 0.95, 7.2, 0.95, 1.4, 'gate');
        emitBox(M.trim, 'o', gx, 7.35, sgn * (HALF + 1.2), 1.2, 0.3, 1.2, 1.4, 'gate');
        col(gx - 0.5, gx + 0.5, sgn * (HALF + 1.2) - 0.5, sgn * (HALF + 1.2) + 0.5, 0, 7.2);
      }
      emitBox(M.trim, 'o', gx, 8.0, 0, 0.75, 1.0, S.width + 3.4, 1.4, 'gate');
      const tex = T.signBox(gi === 0 ? '南洋小街 · 东入口' : '南洋小街 · 西入口', '', '#2f6f55', '#ffffff');
      for (const dir of [1, -1]) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(S.width + 2.4, 0.9),
          new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, envMapIntensity: 0.45, emissive: new THREE.Color('#ffffff'), emissiveMap: tex, emissiveIntensity: 0.35 }));
        m.position.set(gx + dir * 0.4, 8.0, 0);
        m.rotation.y = dir * Math.PI / 2;
        scene.add(m);
      }
    });

    // ---------- 合批 ----------
    const merged = [];
    Object.keys(batches).forEach(k => {
      const b = batches[k];
      const geos = b.geos.map(g => (g.index ? g : g));
      let geo;
      try {
        geo = THREE.BufferGeometryUtils.mergeBufferGeometries(geos, false);
      } catch (e) {
        console.warn('merge failed', b.tag, e);
        return;
      }
      const mesh = new THREE.Mesh(geo, b.mat);
      mesh.userData.side = b.side;
      const isGlass = (b.mat === M.glass || b.mat === M.glassDark);
      mesh.castShadow = !isGlass && b.tag !== 'ground';
      mesh.receiveShadow = true;
      scene.add(mesh);
      merged.push(mesh);
      if (b.tag === 'roof') roofMeshes.push(mesh);
      else if (b.tag === 'deco') decoMeshes.push(mesh);
      else if (b.tag === 'ground') groundMeshes.push(mesh);
      else if (b.tag === 'fence') fenceMeshes.push(mesh);
      if (b.side === 'south') sideMeshes.south.push(mesh);
      else if (b.side === 'north') sideMeshes.north.push(mesh);
      else sideMeshes.other.push(mesh);
    });

    // ---------- 灯光 ----------
    const hemi = new THREE.HemisphereLight('#d6e6ff', '#a89a80', 0.26);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight('#ffe9cc', 1.25);
    sun.position.set(layout.cx + 36, 96, 27);
    sun.target.position.set(layout.cx, 0, 0);
    scene.add(sun); scene.add(sun.target);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const sc = sun.shadow.camera;
    sc.left = -95; sc.right = 95; sc.top = 55; sc.bottom = -55; sc.near = 5; sc.far = 260;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.035;

    // 室内动态点光池（跟随相机，就近点亮）
    const pool = [];
    for (let i = 0; i < 4; i++) {
      const p = new THREE.PointLight('#ffe6bf', 0, 9, 2);
      scene.add(p); pool.push(p);
    }
    function updateLights(cam) {
      const near = lights.map(l => ({ l, d: (l.x - cam.x) * (l.x - cam.x) + (l.z - cam.z) * (l.z - cam.z) + (l.y - cam.y) * (l.y - cam.y) }))
        .sort((a, b) => a.d - b.d);
      for (let i = 0; i < pool.length; i++) {
        const it = near[i];
        if (it && it.d < 30 * 30) {
          pool[i].position.set(it.l.x, it.l.y, it.l.z);
          pool[i].intensity = 4.2;
        } else pool[i].intensity = 0;
      }
    }

    return {
      scene, layout, colliders, surfaces, pickBoxes, lights,
      sideMeshes, roofMeshes, decoMeshes, groundMeshes, catTopMeshes, fenceMeshes, merged,
      sun, hemi, updateLights,
      dims: { HALF, ROAD, Y1, Y2, Y3, YT, D_SHOP, D_BACK, D_CORR },
      materials: M
    };
  }

  window.NY3D = { build: build, FACADES: FACADES };
})();
