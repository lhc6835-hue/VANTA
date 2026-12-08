// 죽는 순간: 암전 → 어둠 속에서 눈 두 개가 천천히 떠진다 → 깜빡이지 않고 응시 → 덮친다
import * as THREE from 'three';
import { eyeMaterial } from '../monster/shaders.js';
import { clamp, smoothstep, noise1 } from '../util/noise.js';

// 시간표 (초)
// 암전 → 천천히 뜸 → 3초 응시 → 동공이 커짐 → 잠깐 정적 → 비명 + 빨간 섬광
export const JS = { black: 0.9, openEnd: 3.4, holdEnd: 6.4, dilate: 0.45, hit: 7.5, end: 8.4 };

const onSurface = (x, y, r) => {
  const d = new THREE.Vector3(x, y, 1).normalize();
  const p = new THREE.Vector3(d.x * 0.4, d.y * 0.448, d.z * 0.488);
  return p.addScaledVector(d, -r * 0.42);
};

export class Jumpscare {
  constructor() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0, 0, 0);
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.02, 20);
    this.head = new THREE.Group();
    this.scene.add(this.head);
    // 괴물의 실제 눈과 같은 배치: 크기·기울기·높이가 다르다
    const defs = [
      { pos: onSurface(-0.36, 0.16, 0.115), radius: 0.115, tilt: 0.24, yaw: -0.08, pitch: -0.03, seed: 3.1, lidUp: 0.46, lidDown: 0.34 },
      { pos: onSurface(0.34, -0.02, 0.068), radius: 0.068, tilt: -0.14, yaw: 0.12, pitch: 0.06, seed: 7.7, lidUp: 0.38, lidDown: 0.26 },
    ];
    this.eyes = defs.map((d, i) => {
      const mat = eyeMaterial(d.seed);
      mat.fog = false;
      const u = mat.uniforms;
      u.uTilt.value = d.tilt; u.uLidUp.value = d.lidUp; u.uLidDown.value = d.lidDown;
      u.uOpen.value = 0; u.uEnv.value = 0.2; u.uGlow.value = 0.5;
      const m = new THREE.Mesh(new THREE.SphereGeometry(d.radius, 48, 32), mat);
      m.position.copy(d.pos);
      m.rotation.set(d.pitch, d.yaw, 0, 'YXZ');
      this.head.add(m);
      // 왼쪽 큰 눈이 아주 조금 먼저 뜬다
      return { mesh: m, u, delay: i * 0.35 };
    });
    this.t = -1;
    this.shake = new THREE.Vector2();
  }

  get active() { return this.t >= 0; }

  start(aspect) {
    this.t = 0;
    this.camera.aspect = aspect; this.camera.updateProjectionMatrix();
    this.head.position.set(0.02, -0.07, -2.05);
    this.head.rotation.set(0, 0, 0.05);
    for (const e of this.eyes) { e.u.uOpen.value = 0; e.u.uPupil.value = 0.85; e.u.uLook.value.set(0, 0, 1); }
  }

  setAspect(a) { this.camera.aspect = a; this.camera.updateProjectionMatrix(); }

  update(dt) {
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t;
    const { black, openEnd, holdEnd, dilate, hit } = JS;
    for (const e of this.eyes) {
      // 천천히, 걸리듯이 뜬다. 평소 크기까지만 (부릅뜨지 않는다), 깜빡이지 않는다
      let o = smoothstep(black + e.delay, openEnd, t);
      o = o - 0.04 * Math.max(0, Math.sin(o * 9)) * (1 - o);
      e.u.uOpen.value = clamp(o, 0, 1);
      // 응시가 끝나면 빈 동공이 확 번진다
      const d = smoothstep(holdEnd, holdEnd + dilate, t);
      e.u.uPupil.value = 0.85 + 0.75 * d * d; // 흰자가 가는 테두리로만 남을 만큼
      e.u.uGlow.value = 0.42 + 0.1 * smoothstep(openEnd, holdEnd, t);
      e.u.uLook.value.set(noise1(t * 3 + e.delay * 9) * 0.01 * (1 - d), noise1(t * 2.6 + 4 + e.delay) * 0.008 * (1 - d), 1).normalize();
    }
    // 아주 천천히 다가온다
    this.head.position.z = -2.05 + 0.3 * smoothstep(black, hit, t);
    // 비명 순간에만 흔들림
    const amp = t >= hit ? 0.03 * (1 - smoothstep(hit, hit + 0.4, t)) : 0.0012;
    this.camera.position.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, 0);
    this.camera.rotation.z = (Math.random() - 0.5) * amp * 0.6;
  }

  // 덮친 뒤 암전 여부
  get blackout() { return this.t >= JS.hit + 0.12; }

  render(renderer) {
    if (this.blackout) { renderer.setClearColor(0x000000, 1); renderer.clear(); return; }
    renderer.render(this.scene, this.camera);
  }

  stop() { this.t = -1; }
}
