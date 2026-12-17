/* 南洋小街 · 第一人称漫游（PointerLock + WASD，含碰撞与楼梯）
 * 依赖：NY3D.build() 返回的 { colliders, surfaces, dims }
 */
(function () {
  'use strict';

  const EYE = 1.62, RADIUS = 0.32, STEP = 0.6;

  function Walker(camera, world, dom) {
    this.camera = camera; this.world = world; this.dom = dom;
    this.pos = new THREE.Vector3(world.layout.eastX - 6, 0, 0);
    this.vel = new THREE.Vector3();
    this.yaw = -Math.PI / 2; this.pitch = 0;
    this.onGround = true;
    this.enabled = false;
    this.keys = {};
    this.locked = false;
    this.dragging = false;
    this.lastMouse = null;
    this.speed = 4.2;
    this.onChange = null;
    this._bind();
  }

  Walker.prototype._bind = function () {
    const self = this;
    window.addEventListener('keydown', e => {
      if (!self.enabled) return;
      self.keys[e.code] = true;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].indexOf(e.code) >= 0) e.preventDefault();
    });
    window.addEventListener('keyup', e => { self.keys[e.code] = false; });
    document.addEventListener('pointerlockchange', () => {
      self.locked = (document.pointerLockElement === self.dom);
      if (self.onLock) self.onLock(self.locked);
    });
    document.addEventListener('mousemove', e => {
      if (!self.enabled) return;
      if (self.locked) {
        self.yaw -= e.movementX * 0.0022;
        self.pitch -= e.movementY * 0.0022;
      } else if (self.dragging) {
        const dx = e.clientX - self.lastMouse[0], dy = e.clientY - self.lastMouse[1];
        self.lastMouse = [e.clientX, e.clientY];
        self.yaw -= dx * 0.004; self.pitch -= dy * 0.004;
      }
      self.pitch = Math.max(-1.35, Math.min(1.35, self.pitch));
    });
    this.dom.addEventListener('mousedown', e => {
      if (!self.enabled || self.locked) return;
      self.dragging = true; self.lastMouse = [e.clientX, e.clientY];
    });
    window.addEventListener('mouseup', () => { self.dragging = false; });
    this.dom.addEventListener('dblclick', () => { if (self.enabled) self.lock(); });
  };

  Walker.prototype.lock = function () {
    if (this.dom.requestPointerLock) this.dom.requestPointerLock();
  };
  Walker.prototype.unlock = function () {
    if (document.exitPointerLock) document.exitPointerLock();
  };

  Walker.prototype.teleport = function (x, y, z, yaw, pitch) {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    if (yaw !== undefined) this.yaw = yaw;
    if (pitch !== undefined) this.pitch = pitch;
    this._apply();
    if (this.onChange) this.onChange();
  };

  Walker.prototype.groundAt = function (x, z, y) {
    let best = null;
    const S = this.world.surfaces;
    for (let i = 0; i < S.length; i++) {
      const s = S[i];
      if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
      const sy = s.f(x, z);
      if (sy <= y + STEP && (best === null || sy > best)) best = sy;
    }
    return best;
  };

  Walker.prototype.collide = function () {
    const C = this.world.colliders, p = this.pos;
    const lo = p.y + 0.42, hi = p.y + 1.5;
    for (let it = 0; it < 3; it++) {
      let moved = false;
      for (let i = 0; i < C.length; i++) {
        const c = C[i];
        if (c.y1 <= lo || c.y0 >= hi) continue;
        const nx = Math.max(c.x0, Math.min(p.x, c.x1));
        const nz = Math.max(c.z0, Math.min(p.z, c.z1));
        let dx = p.x - nx, dz = p.z - nz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= RADIUS * RADIUS) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          p.x = nx + dx / d * RADIUS; p.z = nz + dz / d * RADIUS;
        } else {
          // 圆心在盒内：沿最近边推出
          const l = p.x - c.x0, r = c.x1 - p.x, t = p.z - c.z0, b = c.z1 - p.z;
          const m = Math.min(l, r, t, b);
          if (m === l) p.x = c.x0 - RADIUS; else if (m === r) p.x = c.x1 + RADIUS;
          else if (m === t) p.z = c.z0 - RADIUS; else p.z = c.z1 + RADIUS;
        }
        moved = true;
      }
      if (!moved) break;
    }
  };

  Walker.prototype.update = function (dt) {
    if (!this.enabled) return;
    dt = Math.min(dt, 0.05);
    const k = this.keys;
    let fx = 0, fz = 0;
    if (k.KeyW || k.ArrowUp) fz += 1;
    if (k.KeyS || k.ArrowDown) fz -= 1;
    if (k.KeyA || k.ArrowLeft) fx -= 1;
    if (k.KeyD || k.ArrowRight) fx += 1;
    const len = Math.hypot(fx, fz);
    if (len > 0) { fx /= len; fz /= len; }
    const run = (k.ShiftLeft || k.ShiftRight) ? 2.1 : 1;
    const sp = this.speed * run;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    // 相机朝向：yaw=0 看向 -Z
    const wx = (-sin) * fz + cos * fx;
    const wz = (-cos) * fz - sin * fx;
    this.vel.x += (wx * sp - this.vel.x) * Math.min(1, dt * 12);
    this.vel.z += (wz * sp - this.vel.z) * Math.min(1, dt * 12);

    const p = this.pos;
    p.x += this.vel.x * dt; p.z += this.vel.z * dt;
    this.collide();

    const g = this.groundAt(p.x, p.z, p.y);
    if (g === null) {
      // 没有可站立面：回退
      p.x -= this.vel.x * dt; p.z -= this.vel.z * dt;
      this.vel.x = this.vel.z = 0;
    } else {
      if (k.Space && this.onGround) { this.vel.y = 4.6; this.onGround = false; }
      if (!this.onGround || p.y > g + 0.02) {
        this.vel.y -= 18 * dt;
        p.y += this.vel.y * dt;
        if (p.y <= g) { p.y = g; this.vel.y = 0; this.onGround = true; }
        else this.onGround = false;
      } else {
        // 上台阶/坡：平滑贴合
        p.y += (g - p.y) * Math.min(1, dt * 18);
        this.vel.y = 0; this.onGround = true;
      }
    }
    this._apply();
    if (this.onChange) this.onChange();
  };

  Walker.prototype._apply = function () {
    this.camera.position.set(this.pos.x, this.pos.y + EYE, this.pos.z);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
    this.camera.rotation.z = 0;
  };

  Walker.prototype.floor = function () {
    const y = this.pos.y;
    if (y > this.world.dims.Y3 - 0.6) return 3;
    if (y > this.world.dims.Y2 - 0.6) return 2;
    return 1;
  };

  Walker.prototype.zone = function () {
    const d = this.world.dims, p = this.pos;
    const az = Math.abs(p.z);
    if (az <= d.ROAD) return '车行道';
    if (az <= d.HALF) return '人行道';
    if (az <= d.HALF + d.D_SHOP) return '骑楼廊道';
    if (az <= d.HALF + d.D_BACK) return (this.floor() === 1 ? '店铺内' : '房间内');
    return '后巷';
  };

  window.NY_WALKER = Walker;
})();
