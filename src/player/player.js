// 1인칭 이동 + 사실적인 카메라 워크 (보행 주기 기반 헤드밥, 관성, 호흡, 기울기)
import * as THREE from 'three';
import { PLAYER, TILE, WALL_H } from '../config.js';
import { clamp, damp, fbm1, lerp } from '../util/noise.js';

class Spring {
  constructor(k = 120, c = 16) { this.k = k; this.c = c; this.x = 0; this.v = 0; }
  update(target, dt) {
    // 저프레임에서도 안정적이도록 잘게 나눠 적분
    const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n;
    for (let i = 0; i < n; i++) { const a = (target - this.x) * this.k - this.v * this.c; this.v += a * h; this.x += this.v * h; }
    return this.x;
  }
  kick(v) { this.v += v; }
}

export class Player {
  constructor(camera, maze, input, settings) {
    this.camera = camera;
    this.maze = maze;
    this.input = input;
    this.settings = settings;
    this.pos = new THREE.Vector3((maze.spawn[0] + 0.5) * TILE, 0, (maze.spawn[1] + 0.5) * TILE);
    const [dx, dz] = maze.spawnDir;
    this.yaw = Math.atan2(-dx, -dz);
    this.pitch = 0;
    this.vel = new THREE.Vector2();
    this.stamina = 1;
    this.exhausted = false;
    this.crouch = 0;
    this.eyeH = PLAYER.eye;
    this.stepPhase = 0;
    this.stepCount = 0;
    this.bobAmt = 0;
    this.speedSm = 0;
    this.yawVel = 0;
    this.lookYaw = 0; this.lookPitch = 0;
    this.springY = new Spring(140, 18);
    this.springPitch = new Spring(90, 13);
    this.springRoll = new Spring(70, 11);
    this.t = 0;
    this.exertion = 0; // 숨참
    this.onStep = null;
    this.colliders = []; // 동적 AABB {minX,maxX,minZ,maxZ, active}
    this.frozen = false;
    this.lookOverride = null; // 사망 연출용
    this.fear = 0;
    this.heartPulse = 0;
    this.noise = 0; // 이번 프레임 발생한 소음 반경
  }

  get eyePos() { return new THREE.Vector3(this.pos.x, this.eyeH, this.pos.z); }

  collide(px, pz) {
    const r = PLAYER.radius;
    const tx0 = Math.floor((px - r) / TILE), tx1 = Math.floor((px + r) / TILE);
    const tz0 = Math.floor((pz - r) / TILE), tz1 = Math.floor((pz + r) / TILE);
    const boxes = [];
    for (let z = tz0 - 1; z <= tz1 + 1; z++) for (let x = tx0 - 1; x <= tx1 + 1; x++)
      if (this.maze.isWall(x, z) && !this.isOpenTile(x, z)) boxes.push([x * TILE, (x + 1) * TILE, z * TILE, (z + 1) * TILE]);
    for (const c of this.colliders) if (c.active) boxes.push([c.minX, c.maxX, c.minZ, c.maxZ]);
    for (let it = 0; it < 3; it++) {
      for (const [x0, x1, z0, z1] of boxes) {
        const cx = clamp(px, x0, x1), cz = clamp(pz, z0, z1);
        const dx = px - cx, dz = pz - cz, d2 = dx * dx + dz * dz;
        if (d2 < r * r) {
          if (d2 > 1e-8) { const d = Math.sqrt(d2), push = r - d; px += dx / d * push; pz += dz / d * push; }
          else {
            // 중심이 박스 안: 가장 가까운 면으로
            const pen = [px - x0, x1 - px, pz - z0, z1 - pz];
            const m = Math.min(...pen), i = pen.indexOf(m);
            if (i === 0) px = x0 - r; else if (i === 1) px = x1 + r; else if (i === 2) pz = z0 - r; else pz = z1 + r;
          }
        }
      }
    }
    return [px, pz];
  }

  isOpenTile(x, z) { return this.openTiles?.has(x + ',' + z); }

  update(dt) {
    this.t += dt;
    const inp = this.input, s = this.settings;
    this.noise = 0;

    // 시선
    if (!this.frozen) {
      const sens = 0.0021 * s.sensitivity;
      this.lookYaw -= inp.mdx * sens;
      this.lookPitch -= inp.mdy * sens;
    }
    this.lookPitch = clamp(this.lookPitch, -1.45, 1.45);
    // 미세한 스무딩: 고개가 0.03초 늦게 따라옴
    const prevYaw = this.yaw;
    this.yaw = damp(this.yaw, this.lookYaw, 38, dt);
    this.pitch = damp(this.pitch, this.lookPitch, 38, dt);
    this.yawVel = damp(this.yawVel, (this.yaw - prevYaw) / Math.max(dt, 1e-4), 8, dt);

    // 이동 입력
    let fx = 0, fz = 0;
    if (!this.frozen) {
      if (inp.down('KeyW', 'ArrowUp')) fz += 1;
      if (inp.down('KeyS', 'ArrowDown')) fz -= 1;
      if (inp.down('KeyA', 'ArrowLeft')) fx -= 1;
      if (inp.down('KeyD', 'ArrowRight')) fx += 1;
      const am = Math.hypot(inp.axis.x, inp.axis.y);
      if (am > 0.12) { fx = inp.axis.x; fz = inp.axis.y; }
    }
    const analog = Math.min(1, Math.hypot(fx, fz));
    const wantCrouch = !this.frozen && inp.down('KeyC', 'ControlLeft');
    this.crouch = damp(this.crouch, wantCrouch ? 1 : 0, 9, dt);
    const moving = fx !== 0 || fz !== 0;
    let sprint = !this.frozen && inp.down('ShiftLeft', 'ShiftRight') && fz > 0.2 && !wantCrouch && !this.exhausted && this.stamina > 0;
    const max = wantCrouch ? PLAYER.crouch : sprint ? PLAYER.sprint : PLAYER.walk;
    const len = (Math.hypot(fx, fz) || 1) / Math.max(analog, 0.35);
    // 뒤/옆걸음은 느리게
    const dirScale = fz < 0 ? 0.7 : fx !== 0 && fz === 0 ? 0.85 : 1;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const wx = (fx * cos - fz * sin) / len * max * dirScale;
    const wz = (-fx * sin - fz * cos) / len * max * dirScale;
    const rate = moving ? PLAYER.accel : PLAYER.decel;
    this.vel.x = damp(this.vel.x, moving ? wx : 0, rate * 0.55, dt);
    this.vel.y = damp(this.vel.y, moving ? wz : 0, rate * 0.55, dt);

    // 스태미나
    const speed = this.vel.length();
    if (sprint && speed > 2.5) { this.stamina -= PLAYER.staminaDrain * dt; this.exertion = Math.min(1, this.exertion + dt * 0.16); }
    else { this.stamina += PLAYER.staminaRegen * dt * (speed < 0.2 ? 1.6 : 1); this.exertion = Math.max(0, this.exertion - dt * 0.045); }
    this.stamina = clamp(this.stamina, 0, 1);
    if (this.stamina <= 0) this.exhausted = true;
    if (this.exhausted && this.stamina > 0.35) this.exhausted = false;

    // 충돌 이동
    const [nx, nz] = this.collide(this.pos.x + this.vel.x * dt, this.pos.z + this.vel.y * dt);
    const realSpeed = Math.hypot(nx - this.pos.x, nz - this.pos.z) / Math.max(dt, 1e-4);
    this.pos.x = nx; this.pos.z = nz;
    this.speedSm = damp(this.speedSm, realSpeed, 10, dt);

    // 보행 주기
    const stepLen = lerp(0.72, 1.02, clamp((this.speedSm - PLAYER.walk) / (PLAYER.sprint - PLAYER.walk), 0, 1)) * lerp(1, 0.62, this.crouch);
    const prevPhase = this.stepPhase;
    this.stepPhase += realSpeed * dt / stepLen;
    this.bobAmt = damp(this.bobAmt, clamp(this.speedSm / PLAYER.walk, 0, 1.6), 6, dt);
    if (Math.floor(this.stepPhase) !== Math.floor(prevPhase)) {
      this.stepCount++;
      const intensity = clamp(this.speedSm / PLAYER.sprint, 0.15, 1) * lerp(1, 0.35, this.crouch);
      this.springY.kick(-0.16 * intensity * s.bob);
      this.springPitch.kick(-0.06 * intensity * s.bob);
      this.onStep?.(intensity, this.stepCount & 1);
      this.noise = Math.max(this.noise, this.crouch > 0.5 ? 1.2 : this.speedSm > 3 ? 15 : 5.5);
    }
    // 멈출 때 상체 쏠림
    if (!moving && this.speedSm > 1.0) this.springPitch.kick(-0.25 * dt * this.speedSm);

    // 카메라 합성
    const ph = (this.stepPhase % 1) * Math.PI * 2;
    const stride = (this.stepPhase % 2) * Math.PI; // 2걸음 = 한 주기
    const A = this.bobAmt * s.bob;
    const sprintK = clamp((this.speedSm - PLAYER.walk) / 2, 0, 1);
    const bobY = -Math.cos(ph) * 0.022 * A * (1 + sprintK * 0.8);
    const bobX = Math.sin(stride) * 0.018 * A * (1 + sprintK * 0.5);
    const bobRoll = Math.sin(stride) * 0.006 * A;
    const bobPitch = Math.cos(ph) * 0.004 * A;

    // 호흡 (숨참이면 크고 빠르게)
    const breathRate = lerp(0.22, 0.62, this.exertion) + this.fear * 0.2;
    this.breathT = (this.breathT || 0) + dt * breathRate * Math.PI * 2;
    const breath = Math.sin(this.breathT) * lerp(0.004, 0.014, this.exertion);
    // 손으로 든 카메라 같은 미세 흔들림
    const sway = 0.0035 + this.fear * 0.006;
    const nYaw = fbm1(this.t * 0.35 + 10) * sway, nPitch = fbm1(this.t * 0.31 + 50) * sway * 0.8;
    // 심장 박동에 맞춘 떨림
    const heart = this.heartPulse * 0.004 * this.fear;

    const strafe = (this.vel.x * cos - this.vel.y * sin);
    const turnRoll = clamp(-this.yawVel * 0.006, -0.03, 0.03) - strafe * 0.006;
    const roll = this.springRoll.update(turnRoll + bobRoll, dt);
    const py = this.springPitch.update(0, dt);
    const yOff = this.springY.update(0, dt);

    this.eyeH = lerp(PLAYER.eye, PLAYER.crouchEye, this.crouch) + bobY + breath + yOff;
    this.eyeH = Math.min(this.eyeH, WALL_H - 0.12);
    const cam = this.camera;
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    cam.position.set(this.pos.x + rx * bobX, this.eyeH, this.pos.z + rz * bobX);

    let yaw = this.yaw + nYaw, pitch = this.pitch + bobPitch + py + nPitch + breath * 0.3 + heart;
    if (this.lookOverride) {
      const o = this.lookOverride;
      const d = o.target.clone().sub(cam.position);
      const ty = Math.atan2(-d.x, -d.z), tp = Math.atan2(d.y, Math.hypot(d.x, d.z));
      let dy = ty - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      o.k = Math.min(1, (o.k || 0) + dt * 2.2);
      yaw = this.yaw + dy * o.k; pitch = lerp(pitch, tp, o.k);
    }
    cam.rotation.set(pitch, yaw, roll, 'YXZ');
  }
}
