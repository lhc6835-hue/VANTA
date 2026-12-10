// 죽는 순간: 닿자마자 괴물 눈이 화면으로 달려들고, 비명과 함께 빨간 섬광 → 암전
import * as THREE from 'three';
import { eyeMaterial } from '../monster/shaders.js';
import { makeMouth, updateMouth } from '../monster/mouth.js';
import { clamp, smoothstep, noise1 } from '../util/noise.js';

// 시간표 (초): 즉시 덮침 → lunge 동안 달려듦 → blackout 에 암전 → end 에 사망 화면
export const JS = { hit: 0, lunge: 0.14, blackout: 0.9, end: 1.7 };

const onSurface = (x, y, r) => {
  const d = new THREE.Vector3(x, y, 1).normalize();
  const p = new THREE.Vector3(d.x * 0.4, d.y * 0.448, d.z * 0.488);
  return p.addScaledVector(d, -r * 0.42);
};

export class Jumpscare {
  constructor() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0, 0, 0);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.02, 20);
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
    // 크게 벌린 입
    this.mouth = makeMouth(0.3, 'scream', { center: [0.02, -0.23], fog: false, glow: 0.55, skew: 0.26, lift: 0.06 });
    this.head.add(this.mouth);
    this.t = -1;
    this.shake = new THREE.Vector2();
  }

  get active() { return this.t >= 0; }

  start(aspect) {
    this.t = 0;
    this.camera.aspect = aspect; this.camera.updateProjectionMatrix();
    this.head.position.set(0.02, 0.1, -2.2);
    this.head.rotation.set(0, 0, 0.05);
    for (const e of this.eyes) { e.u.uOpen.value = 1; e.u.uPupil.value = 1.55; e.u.uGlow.value = 0.6; e.u.uLook.value.set(0, 0, 1); }
  }

  setAspect(a) { this.camera.aspect = a; this.camera.updateProjectionMatrix(); }

  update(dt) {
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t;
    // 한순간에 얼굴 앞까지 달려든다 (빠르게 붙고 살짝 튕김)
    const k = smoothstep(0, JS.lunge, t);
    const bounce = Math.sin(clamp((t - JS.lunge) / 0.25, 0, 1) * Math.PI) * 0.05;
    this.head.position.z = -2.2 + 0.85 * k + bounce; // 눈과 입이 화면을 꽉 채우는 거리에서 멈춘다
    for (const e of this.eyes) {
      // 동공은 흰자를 거의 다 먹을 만큼 커져 있고, 떨린다
      e.u.uPupil.value = 1.55 + 0.08 * Math.sin(t * 40 + e.delay * 7);
      e.u.uLook.value.set((Math.random() - 0.5) * 0.04, (Math.random() - 0.5) * 0.03, 1).normalize();
    }
    updateMouth(this.mouth, dt, t * 3, 0.25);
    // 강한 흔들림이 점점 잦아든다
    const amp = 0.08 * (1 - smoothstep(0, JS.blackout, t)) + 0.01;
    this.camera.position.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, 0);
    this.camera.rotation.z = (Math.random() - 0.5) * amp * 1.2;
  }

  get blackout() { return this.t >= JS.blackout; }

  render(renderer) {
    if (this.blackout) { renderer.setClearColor(0x000000, 1); renderer.clear(); return; }
    renderer.render(this.scene, this.camera);
  }

  stop() { this.t = -1; }
}
