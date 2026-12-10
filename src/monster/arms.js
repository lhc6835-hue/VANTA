// 괴물의 팔: 등뼈 양옆에서 사람 팔이 뻗어 나와 바닥·벽·천장을 짚으며 몸을 끌고 온다.
// 손가락은 비정상적으로 길고 마디가 불거져 있으며, 거미 다리처럼 아치를 그리다 끝으로 표면을 움켜쥔다.
import * as THREE from 'three';
import { TILE, WALL_H } from '../config.js';
import { clamp, noise1 } from '../util/noise.js';

const UP = new THREE.Vector3(0, 1, 0);
const UPPER = 0.78, FORE = 0.84;                  // 팔 길이 (사람보다 길다)
const FINGER = [0.30, 0.26, 0.21];                // 손가락 마디 길이 (손 하나 길이만큼)
const THUMB = [0.22, 0.18];
const SEG_PER_ARM = 2 + 1 + 4 * 3 + 2;            // 위팔, 아래팔, 손바닥, 손가락 4×3, 엄지 2
const JOINT_PER_ARM = 3 + 4 * 3 + 2;              // 어깨, 팔꿈치, 손목, 손가락 마디들

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();

export class Arms {
  /**
   * @param maze 미로 (벽 판정)
   * @param pairs 팔 쌍 개수
   * @param bodyLen 몸 길이
   */
  constructor(scene, maze, pairs, bodyLen, hooks = {}) {
    this.maze = maze; this.hooks = hooks;
    const mat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: true });
    const seg = new THREE.CylinderGeometry(0.72, 1, 1, 7, 1, false);
    seg.translate(0, 0.5, 0);
    const joint = new THREE.SphereGeometry(1, 10, 8);
    this.arms = [];
    const types = ['wall', 'ceiling', 'floor', 'wall', 'floor', 'ceiling'];
    for (let k = 0; k < pairs; k++) {
      // 앞쪽에 촘촘하게
      const s = 0.55 + (bodyLen - 2.0) * Math.pow(k / Math.max(1, pairs - 1), 1.45);
      for (const side of [-1, 1]) {
        const type = types[(k * 2 + (side > 0 ? 1 : 0) + k) % types.length];
        this.arms.push({
          s, side, type,
          plant: new THREE.Vector3(), normal: new THREE.Vector3(0, 1, 0),
          from: new THREE.Vector3(), to: new THREE.Vector3(), toN: new THREE.Vector3(),
          u: -1, init: false, seed: Math.random() * 100,
          hand: new THREE.Vector3(), shoulder: new THREE.Vector3(),
        });
      }
    }
    const n = this.arms.length;
    this.segs = new THREE.InstancedMesh(seg, mat, n * SEG_PER_ARM);
    this.joints = new THREE.InstancedMesh(joint, mat, n * JOINT_PER_ARM);
    for (const im of [this.segs, this.joints]) {
      im.frustumCulled = false; im.castShadow = false; im.receiveShadow = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(im);
    }
    this.segs.count = 0; this.joints.count = 0; // 첫 갱신 전엔 아무것도 그리지 않는다
    this.stepping = 0;
    this.tapT = 0;
  }

  // 자유 공간인가 (타일 기준)
  free(x, z) { return this.maze.isFloor(Math.floor(x / TILE), Math.floor(z / TILE)); }

  // 손 짚을 곳 찾기: base 지점에서 옆(perp) 방향으로
  target(arm, base, perp, out, outN) {
    const side = arm.side;
    let type = arm.type;
    if (type === 'wall') {
      // 옆으로 걸어가며 벽을 찾는다
      let last = 0, hit = false;
      for (let d = 0.1; d <= 1.4; d += 0.05) {
        if (!this.free(base.x + perp.x * side * d, base.z + perp.z * side * d)) { hit = true; break; }
        last = d;
      }
      if (hit) {
        const h = clamp(1.25 + noise1(arm.seed + base.x * 0.7 + base.z) * 0.8, 0.35, WALL_H - 0.3);
        out.set(base.x + perp.x * side * (last + 0.04), h, base.z + perp.z * side * (last + 0.04));
        outN.set(-perp.x * side, 0, -perp.z * side);
        return;
      }
      type = 'floor';
    }
    // 바닥/천장: 옆으로 조금, 자유 공간 안쪽으로
    let off = 0.5;
    while (off > 0.05 && !this.free(base.x + perp.x * side * off, base.z + perp.z * side * off)) off -= 0.05;
    out.set(base.x + perp.x * side * off, type === 'ceiling' ? WALL_H - 0.03 : 0.03, base.z + perp.z * side * off);
    outN.set(0, type === 'ceiling' ? -1 : 1, 0);
  }

  /**
   * @param sample (s) => {x, z, y, tx, tz}  몸 위의 점과 앞쪽 접선
   */
  update(dt, t, sample, speed, agit, listener) {
    let si = 0, ji = 0;
    const maxStep = Math.max(2, Math.floor(this.arms.length / 3));
    this.tapT -= dt;
    for (const arm of this.arms) {
      const b = sample(arm.s);
      const fwd = _a.set(b.tx, 0, b.tz);
      const perp = _b.set(b.tz, 0, -b.tx);       // 오른쪽
      // 어깨: 등뼈 옆
      arm.shoulder.set(b.x + perp.x * arm.side * 0.16, b.y + 0.05, b.z + perp.z * arm.side * 0.16);
      if (!arm.init) {
        const lead0 = arm.s < 1.5 ? 0.85 : 0.3;
        const base = _c.set(b.x + fwd.x * lead0, 0, b.z + fwd.z * lead0);
        this.target(arm, base, perp, arm.plant, arm.normal);
        arm.hand.copy(arm.plant); arm.init = true;
      }
      // 걸음: 손이 너무 멀어지거나 뒤로 처지면 앞쪽으로 다시 짚는다
      if (arm.u < 0) {
        const rel = _c.copy(arm.plant).sub(arm.shoulder);
        const dist = rel.length();
        const behind = rel.x * fwd.x + rel.z * fwd.z;
        const need = dist > (UPPER + FORE) * 0.97 || behind < -0.45 - 0.2 * Math.sin(arm.seed);
        if (need && this.stepping < maxStep) {
          arm.u = 0; this.stepping++;
          arm.from.copy(arm.plant);
          const lead = 0.55 + 0.35 * Math.min(1, speed / 3) + (arm.s < 1.5 ? 0.55 : 0);
          const base = _c.set(b.x + fwd.x * lead, 0, b.z + fwd.z * lead);
          this.target(arm, base, perp, arm.to, arm.toN);
          arm.dur = (0.34 - 0.12 * Math.min(1, speed / 3)) * (0.85 + 0.3 * ((arm.seed * 7) % 1));
        }
      }
      let lift = 0;
      if (arm.u >= 0) {
        arm.u += dt / arm.dur;
        const u = Math.min(1, arm.u);
        const e = u * u * (3 - 2 * u);
        arm.hand.lerpVectors(arm.from, arm.to, e);
        lift = Math.sin(u * Math.PI);
        // 표면에서 떼어 크게 휘두르듯
        arm.hand.addScaledVector(arm.normal.clone().lerp(arm.toN, e).normalize(), lift * 0.32);
        arm.hand.y += lift * 0.12;
        if (arm.u >= 1) {
          arm.u = -1; this.stepping--;
          arm.plant.copy(arm.to); arm.normal.copy(arm.toN); arm.hand.copy(arm.plant);
          if (this.tapT <= 0 && this.hooks.onPlant) { this.tapT = 0.06; this.hooks.onPlant(arm.plant); }
        }
      } else {
        // 짚고 있는 동안: 손이 표면을 아주 조금 미끄러지며 움찔
        arm.hand.copy(arm.plant);
      }

      // ---- 팔 IK (2관절) ----
      const S = arm.shoulder, H = arm.hand;
      const dir = _c.copy(H).sub(S);
      let d = dir.length();
      dir.divideScalar(d || 1);
      d = Math.min(d, (UPPER + FORE) * 0.999);
      const handEff = _d.copy(S).addScaledVector(dir, d);
      // 팔꿈치는 바깥 위로 꺾인다 (거미 다리처럼)
      const pole = new THREE.Vector3(perp.x * arm.side * 0.7, 0.9, perp.z * arm.side * 0.7).addScaledVector(fwd, -0.3);
      pole.addScaledVector(dir, -pole.dot(dir)).normalize();
      const x = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d);
      const y = Math.sqrt(Math.max(0, UPPER * UPPER - x * x));
      const E = new THREE.Vector3().copy(S).addScaledVector(dir, x).addScaledVector(pole, y);

      si = this.seg(si, S, E, 0.065);
      si = this.seg(si, E, handEff, 0.05);
      ji = this.joint(ji, S, 0.075);
      ji = this.joint(ji, E, 0.055);
      ji = this.joint(ji, handEff, 0.042);

      // ---- 손 ----
      const n = arm.normal.clone().lerp(arm.u >= 0 ? arm.toN : arm.normal, 0.5).normalize();
      // 손가락 방향: 팔이 뻗은 방향을 표면에 투영
      const f = new THREE.Vector3().subVectors(handEff, E);
      f.addScaledVector(n, -f.dot(n));
      if (f.lengthSq() < 1e-4) f.copy(fwd);
      f.normalize();
      const r = new THREE.Vector3().crossVectors(n, f).normalize();
      const wrist = handEff;
      const palmEnd = new THREE.Vector3().copy(wrist).addScaledVector(f, 0.17).addScaledVector(n, 0.03);
      si = this.seg(si, wrist, palmEnd, 0.045, 1.7);
      // 쥐는 정도: 들어 올릴 때 오므린다, 가끔 손가락이 따로 꿈틀
      const curl = lift * 0.9 + agit * 0.15;
      for (let j = 0; j < 5; j++) {
        const thumb = j === 4;
        const lens = thumb ? THUMB : FINGER;
        const spread = thumb ? arm.side * 0.9 * -1 : (j - 1.5) * 0.24;
        const tw = noise1(t * (1.3 + j * 0.37) + arm.seed + j * 3.1);
        let p = thumb
          ? new THREE.Vector3().copy(wrist).addScaledVector(f, 0.06).addScaledVector(r, -arm.side * 0.05)
          : new THREE.Vector3().copy(palmEnd).addScaledVector(r, (j - 1.5) * 0.038);
        const base = new THREE.Vector3().copy(f).multiplyScalar(Math.cos(spread)).addScaledVector(r, Math.sin(spread)).normalize();
        // 마디마다: 처음엔 위로 아치, 끝으로 갈수록 표면 쪽으로 꺾인다
        const bends = thumb ? [0.35, -0.8] : [0.75 + 0.25 * tw, -0.05 + 0.15 * tw, -1.1];
        ji = this.joint(ji, p, 0.02);
        for (let k = 0; k < lens.length; k++) {
          const dk = new THREE.Vector3().copy(base).multiplyScalar(1 - curl * 0.6).addScaledVector(n, bends[k] - curl * (k + 1) * 0.5).addScaledVector(f, -curl * 0.4 * k).normalize();
          const q = new THREE.Vector3().copy(p).addScaledVector(dk, lens[k]);
          si = this.seg(si, p, q, 0.021 - k * 0.004);
          if (k < lens.length - 1) ji = this.joint(ji, q, 0.025 - k * 0.003); // 불거진 마디
          p = q;
        }
      }
    }
    this.segs.count = si; this.joints.count = ji;
    this.segs.instanceMatrix.needsUpdate = true;
    this.joints.instanceMatrix.needsUpdate = true;
  }

  seg(i, a, b, r, flat = 1) {
    const d = _s.subVectors(b, a);
    const len = d.length();
    if (len < 1e-5) return i;
    _q.setFromUnitVectors(UP, d.divideScalar(len));
    _m.compose(a, _q, new THREE.Vector3(r * flat, len, r));
    this.segs.setMatrixAt(i, _m);
    return i + 1;
  }

  joint(i, p, r) {
    _m.makeScale(r, r, r).setPosition(p);
    this.joints.setMatrixAt(i, _m);
    return i + 1;
  }

  setVisible(v) { this.segs.visible = v; this.joints.visible = v; }

  dispose() { this.segs.geometry.dispose(); this.joints.geometry.dispose(); this.segs.material.dispose(); }
}
