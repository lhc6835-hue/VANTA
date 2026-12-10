// 형광등 상태(깜빡임, 고장, 괴물에 의한 소등)와 그림자 포인트 라이트 풀
import * as THREE from 'three';
import { WALL_H, LIGHT_COLOR } from '../config.js';
import { hash1 } from '../util/rng.js';
import { noise1, smoothstep, clamp } from '../util/noise.js';

const BASE_INTENSITY = 4.6;
const RANGE = 11;
const PANEL_GAIN = 3.0;

export class LightSystem {
  constructor(scene, maze, level, quality) {
    this.maze = maze;
    this.fixtures = level.fixtures;
    this.panels = level.panels;
    this.slots = [];
    this.selectTimer = 0;
    this.events = []; // 오디오용: {type, x, z}
    const color = new THREE.Color(...LIGHT_COLOR);
    for (let i = 0; i < quality.lights; i++) {
      const l = new THREE.PointLight(color, 0, RANGE, 2);
      l.castShadow = quality.shadows;
      l.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
      l.shadow.camera.near = 0.05;
      l.shadow.camera.far = RANGE;
      l.shadow.bias = -0.004;
      l.shadow.normalBias = 0.03;
      l.shadow.radius = 2;
      l.shadow.autoUpdate = false;
      l.shadow.needsUpdate = true;
      l.position.set(0, -50, 0);
      scene.add(l);
      this.slots.push({ light: l, fixture: null, fade: 0 });
    }
    this.tmpColor = new THREE.Color();
    this.color = color;
  }

  // 괴물 몸체 점들과의 최소 거리
  static minDist(f, pts) {
    let m = Infinity;
    for (let i = 0; i < pts.length; i++) { const dx = f.x - pts[i].x, dz = f.z - pts[i].y; const d = dx * dx + dz * dz; if (d < m) m = d; }
    return Math.sqrt(m);
  }

  fixtureLevel(f, t, monsterPts, dt) {
    const s = f.seed;
    let v;
    const q = Math.floor(t * 14);
    switch (f.type) {
      case 'dead': v = 0; break;
      case 'flicker': {
        const n = noise1(t * 0.9 + s);
        if (n > 0.4) v = hash1(q + s) > 0.35 ? 1 : 0.15;
        else v = 1 - (hash1(q * 3 + s) > 0.93 ? 0.9 : 0);
        break;
      }
      case 'dying': {
        v = 0.06 + 0.04 * Math.sin(t * 2.3 + s);
        if (noise1(t * 0.5 + s * 2) > 0.45) v = hash1(q + s) > 0.5 ? 0.9 : 0.05;
        break;
      }
      default: {
        v = 1;
        if (noise1(t * 0.2 + s * 7) > 0.94) v = hash1(q + s) > 0.3 ? 1 : 0.1;
      }
    }
    // 괴물 근처: 머리가 다가올 땐 불안하게 깜빡이기만 하고 (검은 팔다리가 불빛 앞에 드러나도록),
    // 꼬리가 지나가면 꺼진다. 지나간 자리는 영영 어둡다
    const n = monsterPts ? monsterPts.length : 0;
    const head = n ? [monsterPts[n - 1]] : null;
    const tail = n > 1 ? [monsterPts[n - 2]] : head;
    const d = head ? LightSystem.minDist(f, head) : 99;
    const dT = tail ? LightSystem.minDist(f, tail) : 99;
    const near = 1 - smoothstep(1.5, 5.0, d);
    if (dT < 1.6) { f.kill = 1; f.restart = 2.2 + hash1(s) * 2.5; if (this.permanentKill) f.type = 'dead'; }
    if (f.kill > 0) {
      if (dT < 1.6) { v = 0; }
      else {
        f.restart -= dt;
        if (f.restart <= 0) f.kill = 0;
        // 형광등 재점등: 짧은 점멸 후 켜짐
        const k = Math.floor(t * 9 + s);
        v *= f.restart > 1.2 ? 0 : (hash1(k) > 0.55 ? 1 : 0.02);
      }
    } else if (near > 0) {
      if (hash1(q * 7.13 + s) < near * 0.35) v *= 0.25;
    }
    if (f.type !== 'dead' && Math.abs(v - f.level) > 0.6 && v < f.level && near > 0 && Math.random() < 0.3) this.events.push({ type: 'pop', x: f.x, z: f.z });
    return v;
  }

  // 특정 위치 주변의 빛 양 (0~1)
  levelAt(x, z) {
    let s = 0;
    for (const f of this.fixtures) {
      const dx = f.x - x, dz = f.z - z, d2 = dx * dx + dz * dz;
      if (d2 > 64) continue;
      if (!this.maze.los(x, z, f.x, f.z)) continue;
      s += f.level / (1 + d2 * 0.35);
    }
    return clamp(s, 0, 1);
  }

  invalidateNear(x, z, r = RANGE) {
    for (const s of this.slots) if (s.fixture) { const dx = s.fixture.x - x, dz = s.fixture.z - z; if (dx * dx + dz * dz < r * r) s.light.shadow.needsUpdate = true; }
  }

  update(dt, t, playerPos, monsterPts) {
    const col = this.tmpColor;
    for (let i = 0; i < this.fixtures.length; i++) {
      const f = this.fixtures[i];
      const target = this.fixtureLevel(f, t, monsterPts, dt);
      // 형광등은 켜질 때 빠르고 꺼질 때 잔광
      f.level += (target - f.level) * (target > f.level ? 0.75 : 0.45);
      const dying = f.type === 'dying' ? 1 : 0;
      const g = f.level * PANEL_GAIN;
      col.setRGB(this.color.r * g + dying * 0.25, this.color.g * g + dying * 0.12, this.color.b * g, THREE.LinearSRGBColorSpace);
      // 꺼진 등도 확산판은 희미하게 보이도록 최소값
      col.r = Math.max(col.r, 0.05); col.g = Math.max(col.g, 0.048); col.b = Math.max(col.b, 0.04);
      this.panels.setColorAt(i, col);
    }
    this.panels.instanceColor.needsUpdate = true;

    // 풀 재배정
    this.selectTimer -= dt;
    if (this.selectTimer <= 0) {
      this.selectTimer = 0.15;
      const cands = [];
      for (const f of this.fixtures) {
        if (f.type === 'dead') continue;
        const dx = f.x - playerPos.x, dz = f.z - playerPos.z, d = Math.hypot(dx, dz);
        if (d > 24) continue;
        const vis = this.maze.los(playerPos.x, playerPos.z, f.x, f.z);
        cands.push({ f, score: d * (vis ? 1 : 2.4) });
      }
      cands.sort((a, b) => a.score - b.score);
      this.desired = new Set(cands.slice(0, this.slots.length).map((c) => c.f));
    }
    const assigned = new Set(this.slots.map((s) => s.fixture).filter(Boolean));
    for (const s of this.slots) {
      const keep = s.fixture && this.desired && this.desired.has(s.fixture);
      if (keep) s.fade = Math.min(1, s.fade + dt * 3);
      else {
        s.fade = Math.max(0, s.fade - dt * 4);
        if (s.fade === 0 && this.desired) {
          for (const f of this.desired) {
            if (!assigned.has(f)) {
              if (s.fixture) assigned.delete(s.fixture);
              s.fixture = f; assigned.add(f);
              s.light.position.set(f.x, WALL_H - 0.42, f.z);
              s.light.shadow.needsUpdate = true;
              break;
            }
          }
        }
      }
      s.light.intensity = s.fixture ? s.fixture.level * s.fade * BASE_INTENSITY : 0;
    }
  }
}
