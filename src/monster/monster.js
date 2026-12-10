// 괴물: 복도 한가운데 매달린 마디진 등뼈 + 양옆으로 뻗어 벽·천장·바닥을 짚는 긴 손가락의 팔들 + 머리
import * as THREE from 'three';
import { makeMouth, setMouth, updateMouth } from './mouth.js';
import { Arms } from './arms.js';
import { MONSTER, TILE, PLAYER } from '../config.js';
import { clamp, damp, lerp, smoothstep, fbm1, noise1 } from '../util/noise.js';
import { vantaMaterial, eyeMaterial } from './shaders.js';

const SP = 0.1;            // 트레일 간격
const RINGS = 72, RAD = 30;
const L = MONSTER.bodyLength;

// 닿으면 죽는 범위 (팔들이 복도를 꽉 채운다)
function bodyProfile(s) {
  const end = s > L - 1.5 ? Math.max(0, (L - s) / 1.5) : 1;
  return { w: 0.76 * end, h: 1 };
}

// 등뼈: 마디마다 불거지고, 가운데가 처지며 꼬리는 바닥으로 늘어진다
export function spine(s) {
  const bump = Math.pow(Math.abs(Math.sin(s * Math.PI / 0.38)), 5);
  const neck = smoothstep(0, 0.7, s);
  const tail = 1 - smoothstep(L - 3.2, L, s);
  const r = (0.1 + 0.08 * neck + 0.07 * bump * neck) * (0.2 + 0.8 * tail);
  const y = 1.32 - 0.28 * smoothstep(0.4, 3.0, s) - 0.55 * smoothstep(L - 3.5, L, s) + 0.05 * Math.sin(s * 1.7);
  return { r, y };
}

class Eye {
  constructor(parent, { pos, radius, tilt, yaw, pitch, seed, lidUp, lidDown, lag }) {
    this.mat = eyeMaterial(seed);
    this.mat.uniforms.uTilt.value = tilt;
    this.mat.uniforms.uLidUp.value = lidUp;
    this.mat.uniforms.uLidDown.value = lidDown;
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 32), this.mat);
    this.mesh.position.copy(pos);
    this.mesh.rotation.set(pitch, yaw, 0, 'YXZ');
    this.basePos = pos.clone();
    parent.add(this.mesh);
    this.seed = seed;
    this.lag = lag;
    this.look = new THREE.Vector3(0, 0, 1);
    this.sacc = new THREE.Vector3();
    this.saccT = 0;
    this.blinkT = 2 + Math.random() * 5;
    this.blink = 0; // 0 열림 → 1 감김
    this.blinkDur = 0.18;
    this.half = 0;
    this.open = 1;
  }
  update(dt, t, worldTarget, aware, env, upView) {
    const u = this.mat.uniforms;
    // 목표 방향 (눈 로컬)
    this.mesh.updateWorldMatrix(true, false);
    const local = this.mesh.worldToLocal(worldTarget.clone()).normalize();
    // 시선이 너무 옆으로 가지 않게
    local.z = Math.max(local.z, 0.75); local.normalize();
    // 동공은 눈 중앙 근처에 머문다 (멍하게 응시)
    local.lerp(new THREE.Vector3(0, 0, 1), 0.6).normalize();
    this.saccT -= dt;
    if (this.saccT <= 0) {
      this.saccT = aware > 0.5 ? 0.25 + Math.random() * 0.9 : 0.5 + Math.random() * 2.2;
      const r = aware > 0.5 ? 0.06 : 0.35;
      this.sacc.set((Math.random() - 0.5) * r, (Math.random() - 0.5) * r * 0.7, 0);
    }
    const target = aware > 0.15 ? local.add(this.sacc) : new THREE.Vector3(this.sacc.x * 1.6, this.sacc.y * 1.6, 1);
    target.normalize();
    // 비동기: 눈마다 반응 속도가 다름 + 미세 떨림
    this.look.lerp(target, 1 - Math.exp(-dt * this.lag));
    this.look.x += noise1(t * 7 + this.seed) * 0.004; this.look.y += noise1(t * 6.3 + this.seed * 2) * 0.004;
    u.uLook.value.copy(this.look).normalize();

    // 깜빡임: 눈마다 따로, 가끔 반만 감음
    this.blinkT -= dt;
    if (this.blinkT <= 0) {
      this.blinkT = 2.5 + Math.random() * 7;
      this.blink = 1e-4;
      this.blinkDur = Math.random() < 0.25 ? 0.6 + Math.random() * 0.6 : 0.16 + Math.random() * 0.1;
      this.half = Math.random() < 0.3 ? 0.55 : 1;
    }
    let close = 0;
    if (this.blink > 0) {
      this.blink += dt / this.blinkDur;
      close = Math.sin(Math.min(1, this.blink) * Math.PI) * this.half;
      if (this.blink >= 1) this.blink = 0;
    }
    // 의식하면 눈이 커진다
    const wide = lerp(0.85, 1.18, aware);
    this.open = damp(this.open, wide, 3, dt);
    u.uOpen.value = this.open * (1 - close);
    u.uPupil.value = damp(u.uPupil.value, (aware > 0.6 ? 1.25 : 1) * (1 + 0.06 * noise1(t * 0.5 + this.seed)), 1.5, dt);
    u.uEnv.value = env;
    u.uUpView.value.copy(upView);
    // 머리 표면 위에서 아주 느리게 미끄러짐
    this.mesh.position.set(
      this.basePos.x + fbm1(t * 0.11 + this.seed) * 0.012,
      this.basePos.y + fbm1(t * 0.09 + this.seed * 3) * 0.012,
      this.basePos.z);
  }
}

export class Monster {
  constructor(scene, maze, hooks = {}) {
    this.scene = scene;
    this.maze = maze;
    this.hooks = hooks;
    this.group = new THREE.Group();
    scene.add(this.group);

    // 몸체 지오메트리
    const vcount = RINGS * RAD;
    const geo = new THREE.BufferGeometry();
    this.posArr = new Float32Array(vcount * 3);
    this.nrmArr = new Float32Array(vcount * 3);
    const sArr = new Float32Array(vcount);
    const idx = [];
    for (let i = 0; i < RINGS - 1; i++) for (let j = 0; j < RAD; j++) {
      const a = i * RAD + j, b = i * RAD + (j + 1) % RAD, c = (i + 1) * RAD + j, d = (i + 1) * RAD + (j + 1) % RAD;
      idx.push(a, c, b, b, c, d);
    }
    for (let i = 0; i < RINGS; i++) for (let j = 0; j < RAD; j++) sArr[i * RAD + j] = (i / (RINGS - 1)) * L;
    geo.setIndex(idx);
    geo.setAttribute('position', new THREE.BufferAttribute(this.posArr, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.nrmArr, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aS', new THREE.BufferAttribute(sArr, 1));
    this.bodyMat = vantaMaterial({ amp: 0.03, freq: 2.2, body: true });
    this.bodyMat.side = THREE.DoubleSide;
    this.body = new THREE.Mesh(geo, this.bodyMat);
    this.body.frustumCulled = false;
    this.body.castShadow = false; this.body.receiveShadow = false;
    this.group.add(this.body);

    // 머리
    this.headMat = vantaMaterial({ amp: 0.045, freq: 2.0 });
    const hg = new THREE.IcosahedronGeometry(0.4, 5);
    this.head = new THREE.Group();
    this.headMesh = new THREE.Mesh(hg, this.headMat);
    this.headMesh.scale.set(1.0, 1.12, 1.22);
    this.head.add(this.headMesh);
    this.group.add(this.head);

    // 눈: 크기, 기울기, 높이, 방향이 모두 다르다
    const onSurface = (x, y, r) => {
      const d = new THREE.Vector3(x, y, 1).normalize();
      const p = new THREE.Vector3(d.x * 0.4, d.y * 0.448, d.z * 0.488);
      return p.addScaledVector(d, -r * 0.42);
    };
    this.eyes = [
      new Eye(this.head, { pos: onSurface(-0.36, 0.16, 0.115), radius: 0.115, tilt: 0.24, yaw: -0.08, pitch: -0.03, seed: 3.1, lidUp: 0.46, lidDown: 0.34, lag: 9 }),
      new Eye(this.head, { pos: onSurface(0.34, -0.02, 0.068), radius: 0.068, tilt: -0.14, yaw: 0.12, pitch: 0.06, seed: 7.7, lidUp: 0.38, lidDown: 0.26, lag: 4.5 }),
    ];

    // 입: 눈 아래, 머리 폭의 절반 남짓. 흑백 사진이라 어둠 속에서도 희게 떠 보인다
    this.mouth = makeMouth(0.42, 'smile', { center: [0.035, -0.2] });
    this.head.add(this.mouth);

    this.arms = new Arms(scene, maze, hooks.armPairs ?? 9, L, { onPlant: (p) => hooks.onHandPlant?.(p) });

    this.trail = [];
    this.headPos = new THREE.Vector2();
    this.heading = 0;
    this.route = null; this.routeS = 0;
    this.state = 'dormant';
    this.stateT = 0;
    this.speed = 0;
    this.target = null;
    this.awareness = 0;
    this.lastKnown = null;
    this.lostT = 0;
    this.replanT = 0;
    this.reverseT = -1;
    this.emerge = 1;
    this.headLook = new THREE.Vector2();
    this.tilt = 0;
    this.farT = 0;
    this.agit = 0;
    this.points = [];      // 조명/소리용 몸체 샘플 (x,z)
    this.seesPlayer = false;
    this.spotCooldown = 0;
    this.t = 0;
    this.spawn();
  }

  spawn() {
    const m = this.maze;
    const [sx, sz] = m.monsterSpawn;
    // 스폰 지점까지 이어지는 경로를 따라 미리 몸을 깔아둔다
    const d = m.bfs(sx, sz);
    // 꼬리는 플레이어에게서 먼 쪽으로 (머리가 플레이어를 향하도록)
    const dP = m.spawn ? m.bfs(...m.spawn) : null;
    let best = null, bestScore = -1e9;
    for (let i = 0; i < d.length; i++) if (d[i] >= 7 && d[i] <= 9) {
      const sc = dP ? dP[i] : 0;
      if (sc > bestScore) { bestScore = sc; best = i; }
    }
    const tail = best !== null ? [best % m.w, (best / m.w) | 0] : [sx, sz];
    const p = m.path(tail[0], tail[1], sx, sz) || [[sx, sz]];
    const route = this.makeRoute(p, new THREE.Vector2((p[0][0] + 0.5) * TILE, (p[0][1] + 0.5) * TILE));
    this.trail = [];
    for (let s = 0; s <= route.length; s += SP) this.trail.unshift(this.sampleRoute(route, s));
    this.headPos.copy(this.trail[0]);
    const t1 = this.trail[1] || this.trail[0];
    this.heading = Math.atan2(this.headPos.x - t1.x, this.headPos.y - t1.y);
    this.state = 'dormant'; this.dormantT = 14;
  }

  // 타일 경로 → 모서리를 둥글린 폴리라인
  makeRoute(tiles, start) {
    const pts = [start.clone()];
    for (let i = 1; i < tiles.length; i++) pts.push(new THREE.Vector2((tiles[i][0] + 0.5) * TILE, (tiles[i][1] + 0.5) * TILE));
    const out = [pts[0]];
    const R = 0.62;
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], b = pts[i], c = pts[i + 1];
      const din = b.clone().sub(a), dout = c.clone().sub(b);
      const lin = din.length(), lout = dout.length();
      din.normalize(); dout.normalize();
      if (din.dot(dout) > 0.99) { out.push(b); continue; }
      const r = Math.min(R, lin * 0.5, lout * 0.5);
      const p0 = b.clone().addScaledVector(din, -r), p2 = b.clone().addScaledVector(dout, r);
      for (let k = 0; k <= 6; k++) {
        const t = k / 6, it = 1 - t;
        out.push(new THREE.Vector2(it * it * p0.x + 2 * it * t * b.x + t * t * p2.x, it * it * p0.y + 2 * it * t * b.y + t * t * p2.y));
      }
    }
    if (pts.length > 1) out.push(pts[pts.length - 1]);
    const cum = [0];
    for (let i = 1; i < out.length; i++) cum.push(cum[i - 1] + out[i].distanceTo(out[i - 1]));
    return { pts: out, cum, length: cum[cum.length - 1], tiles };
  }

  sampleRoute(r, s) {
    if (r.pts.length === 1) return r.pts[0].clone();
    s = clamp(s, 0, r.length);
    let i = 1;
    while (i < r.cum.length - 1 && r.cum[i] < s) i++;
    const seg = r.cum[i] - r.cum[i - 1] || 1;
    const t = (s - r.cum[i - 1]) / seg;
    return r.pts[i - 1].clone().lerp(r.pts[i], t);
  }

  tileOf(v) { return [Math.floor(v.x / TILE), Math.floor(v.y / TILE)]; }

  goTo(tx, tz) {
    const [hx, hz] = this.tileOf(this.headPos);
    const p = this.maze.path(hx, hz, tx, tz);
    if (!p || p.length < 2) { this.route = null; return false; }
    // 다음 칸이 몸 뒤쪽이면 몸을 뒤집는다 (머리가 몸속으로 가라앉았다가 반대편에서 솟아남)
    const nx = (p[1][0] + 0.5) * TILE - this.headPos.x, nz = (p[1][1] + 0.5) * TILE - this.headPos.y;
    const fwd = new THREE.Vector2(Math.sin(this.heading), Math.cos(this.heading));
    const len = Math.hypot(nx, nz);
    if (len > 0.3 && (nx * fwd.x + nz * fwd.y) / len < -0.35 && this.reverseT < 0 && this.t > (this.noReverseUntil || 0)) {
      this.reverseT = 0; this.pendingTarget = [tx, tz];
      this.route = null;
      return true;
    }
    this.route = this.makeRoute(p, this.headPos);
    this.routeS = 0;
    return true;
  }

  randomTileNear(cx, cz, minD, maxD) {
    const d = this.maze.bfs(cx, cz);
    const c = [];
    for (let i = 0; i < d.length; i++) if (d[i] >= minD && d[i] <= maxD) c.push(i);
    if (!c.length) return null;
    const i = c[Math.floor(Math.random() * c.length)];
    return [i % this.maze.w, (i / this.maze.w) | 0];
  }

  hear(x, z, radius) {
    if (radius <= 0 || this.state === 'hunt' || this.state === 'dormant' || this.state === 'chase') return;
    const [hx, hz] = this.tileOf(this.headPos);
    const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE);
    if (Math.hypot(x - this.headPos.x, z - this.headPos.y) > radius * 1.2) return;
    const p = this.maze.path(hx, hz, tx, tz);
    if (!p || p.length * TILE > radius * 1.35) return;
    this.setState('investigate');
    this.goTo(tx, tz);
    this.hooks.onHear?.();
  }

  setState(s) {
    if (this.state === s) return;
    this.state = s; this.stateT = 0;
  }

  bodyContact(px, pz) {
    // 머리
    if (Math.hypot(px - this.headPos.x, pz - this.headPos.y) < 0.95 && this.emerge > 0.5) return true;
    for (let i = 0; i < this.trail.length; i += 3) {
      const s = i * SP;
      if (s > L) break;
      const pr = bodyProfile(s);
      const q = this.trail[i];
      if (Math.hypot(px - q.x, pz - q.y) < Math.min(pr.w, 0.76) + PLAYER.radius - 0.04) return true;
    }
    return false;
  }

  update(dt, player, ctx) {
    this.t += dt;
    const t = this.t;
    this.stateT += dt;
    this.spotCooldown -= dt;

    // ---------- 인지 ----------
    const eye = player.eyePos;
    const hx = this.headPos.x, hz = this.headPos.y;
    const dist = Math.hypot(eye.x - hx, eye.z - hz);
    const fwd = new THREE.Vector2(Math.sin(this.heading), Math.cos(this.heading));
    const toP = new THREE.Vector2(eye.x - hx, eye.z - hz).normalize();
    const facing = fwd.dot(toP);
    let los = dist < 30 && this.maze.los(hx, hz, eye.x, eye.z) && !(ctx.doorBlocks?.(hx, hz, eye.x, eye.z));
    let range = MONSTER.visionRange * lerp(0.45, 1, ctx.playerLight) * lerp(1, 0.65, player.crouch);
    if (ctx.flashlightOn) range = Math.max(range, ctx.flashlightToward ? 30 : 20);
    const canSee = los && dist < range && (facing > -0.2 || dist < 3.5) && this.emerge > 0.6 && this.state !== 'dormant';
    this.seesPlayer = canSee;
    if (canSee) this.awareness = Math.min(1.2, this.awareness + dt / (0.25 + dist * 0.07));
    else this.awareness = Math.max(0, this.awareness - dt * 0.12);

    // ---------- 상태 ----------
    this.replanT -= dt;
    const [ptx, ptz] = [Math.floor(player.pos.x / TILE), Math.floor(player.pos.z / TILE)];
    if (this.state === 'dormant') {
      this.dormantT -= dt;
      if (this.dormantT <= 0) { this.setState(this.chaseSpeed ? 'chase' : 'wander'); this.hooks.onWake?.(); }
    }
    if (this.state === 'chase') {
      // 추격: 플레이어가 어디 있는지 늘 안다
      if (canSee && this.spotCooldown <= 0) { this.hooks.onSpot?.(); this.spotCooldown = 25; }
      if (this.replanT <= 0 && this.reverseT < 0) { this.replanT = 0.5; this.goTo(ptx, ptz); }
    } else if (canSee && this.awareness >= 1 && this.state !== 'hunt' && this.state !== 'dormant') {
      this.setState('hunt');
      if (this.spotCooldown <= 0) { this.hooks.onSpot?.(); this.spotCooldown = 20; }
    }
    if (this.state === 'hunt') {
      if (canSee) { this.lostT = 0; this.lastKnown = [ptx, ptz]; }
      else {
        this.lostT += dt;
        if (this.lostT < 1.6) this.lastKnown = [ptx, ptz]; // 모퉁이를 돈 직후엔 아직 안다
      }
      if (this.replanT <= 0 && this.reverseT < 0) { this.replanT = 0.35; this.goTo(...this.lastKnown); }
      if (this.lostT > 7) { this.setState('search'); this.searchT = 0; }
    } else if (this.state === 'investigate') {
      if (!this.route && this.reverseT < 0) { this.setState('search'); this.searchT = 0; this.lastKnown = this.tileOf(this.headPos); }
    } else if (this.state === 'search') {
      this.searchT = (this.searchT || 0) + dt;
      if (!this.route && this.reverseT < 0) {
        const c = this.lastKnown || this.tileOf(this.headPos);
        const r = this.randomTileNear(c[0], c[1], 2, 8);
        if (r) this.goTo(...r);
      }
      if (this.searchT > 22) this.setState('wander');
    } else if (this.state === 'wander') {
      // 디렉터: 너무 오래 멀리 있으면 플레이어 근처로 배회
      const pd = Math.hypot(player.pos.x - hx, player.pos.z - hz);
      this.farT = pd > 22 ? this.farT + dt : Math.max(0, this.farT - dt * 2);
      if (!this.route && this.reverseT < 0) {
        let r;
        if (this.farT > 40) { r = this.randomTileNear(ptx, ptz, 4, 10); this.farT = 10; }
        else { const [cx, cz] = this.tileOf(this.headPos); r = this.randomTileNear(cx, cz, 10, 26); }
        if (r) this.goTo(...r);
      }
    }

    // ---------- 이동 ----------
    const targetSpeed = this.state === 'dormant' ? 0 : this.state === 'chase' ? this.chaseSpeed + (canSee ? this.surge ?? 0.45 : 0) : MONSTER.speed[this.state] ?? 1;
    this.speed = damp(this.speed, targetSpeed, this.state === 'hunt' || this.state === 'chase' ? 1.4 : 2.5, dt);
    this.agit = damp(this.agit, this.state === 'hunt' ? 1 : this.state === 'chase' ? 0.8 : this.state === 'investigate' ? 0.4 : 0, 2, dt);

    if (this.reverseT >= 0) {
      this.reverseT += dt;
      const T1 = 0.7, T2 = 1.7;
      if (this.reverseT < T1) this.emerge = 1 - this.reverseT / T1;
      else if (!this.reversed) {
        this.reversed = true;
        this.trail.reverse();
        this.trail = this.trail.slice(0, Math.ceil(L / SP) + 2);
        this.headPos.copy(this.trail[0]);
        const b = this.trail[2] || this.trail[0];
        this.heading = Math.atan2(this.headPos.x - b.x, this.headPos.y - b.y);
        this.hooks.onReverse?.();
      } else this.emerge = clamp((this.reverseT - T1) / (T2 - T1), 0, 1);
      if (this.reverseT >= T2) {
        this.reverseT = -1; this.reversed = false; this.emerge = 1;
        this.noReverseUntil = this.t + 8;
        if (this.pendingTarget) { const pt = this.pendingTarget; this.pendingTarget = null; this.goTo(...pt); }
      }
    } else if (this.route) {
      this.routeS += this.speed * dt;
      const p = this.sampleRoute(this.route, this.routeS);
      const ahead = this.sampleRoute(this.route, this.routeS + 0.25);
      const dx = ahead.x - p.x, dz = ahead.y - p.y;
      if (dx * dx + dz * dz > 1e-6) {
        const h = Math.atan2(dx, dz);
        let dh = h - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        this.heading += dh * (1 - Math.exp(-dt * 10));
      }
      this.headPos.copy(p);
      if (this.routeS >= this.route.length - 0.01) this.route = null;
    }

    // 트레일 갱신
    if (this.trail.length === 0) this.trail.push(this.headPos.clone());
    this.trail[0].copy(this.headPos);
    if (this.trail.length < 2 || this.trail[0].distanceTo(this.trail[1]) >= SP) this.trail.splice(1, 0, this.headPos.clone());
    const maxPts = Math.ceil(L / SP) + 2;
    if (this.trail.length > maxPts) this.trail.length = maxPts;

    this.buildBody();
    this.updateHead(dt, t, player, ctx);
    this.arms.update(dt, t, (s) => this.sampleBody(s), this.speed, this.agit);
    // 쫓아오다 가까워지면 입이 벌어진다
    const hungry = (this.state === 'chase' || this.state === 'hunt') && dist < (this.mouth.userData.name === 'open' ? 8 : 7);
    setMouth(this.mouth, hungry ? 'open' : 'smile');

    // 몸체 샘플점
    this.points.length = 0;
    for (let i = 0; i < this.trail.length; i += 12) this.points.push(this.trail[i]);
    // 지나간 자리 젖음
    ctx.stampWet?.(this.trail, dt);
    this.bodyMat.uniforms.uTime.value = t;
    this.headMat.uniforms.uTime.value = t;
    this.bodyMat.uniforms.uAgit.value = this.agit;
    this.headMat.uniforms.uAgit.value = this.agit;
  }

  // 몸 위 s 지점: 위치, 높이, 앞쪽(머리 쪽) 접선
  sampleBody(s) {
    const tr = this.trail, n = tr.length;
    const f = Math.min(s / SP, n - 1.001);
    const k = Math.max(0, Math.min(Math.floor(f), n - 2)), u = f - k;
    const a = tr[k], b = tr[Math.min(n - 1, k + 1)];
    const k0 = Math.max(0, k - 2), k1 = Math.min(n - 1, k + 3);
    let tx = tr[k0].x - tr[k1].x, tz = tr[k0].y - tr[k1].y;
    const tl = Math.hypot(tx, tz) || 1;
    return { x: a.x + (b.x - a.x) * u, z: a.y + (b.y - a.y) * u, y: spine(s).y, tx: tx / tl, tz: tz / tl };
  }

  buildBody() {
    const pos = this.posArr, nrm = this.nrmArr, tr = this.trail;
    const n = tr.length;
    const total = (n - 1) * SP;
    const cosT = [], sinT = [];
    for (let j = 0; j < RAD; j++) {
      const a = (j / RAD) * Math.PI * 2;
      const c = Math.cos(a), s = Math.sin(a);
      const e = 1;
      cosT.push(Math.sign(c) * Math.pow(Math.abs(c), e));
      sinT.push(Math.sign(s) * Math.pow(Math.abs(s), e));
    }
    for (let i = 0; i < RINGS; i++) {
      let s = (i / (RINGS - 1)) * L;
      const sc = Math.min(s, total);
      const f = sc / SP;
      const k = Math.min(Math.floor(f), n - 2), t = f - k;
      const a = tr[Math.max(0, k)], b = tr[Math.min(n - 1, k + 1)];
      const cx = a.x + (b.x - a.x) * t, cz = a.y + (b.y - a.y) * t;
      // 접선
      const k0 = Math.max(0, k - 2), k1 = Math.min(n - 1, k + 3);
      let tx = tr[k0].x - tr[k1].x, tz = tr[k0].y - tr[k1].y;
      const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const sx = tz, sz = -tx; // 옆 방향
      const sp = spine(s);
      // 머리가 가라앉는 동안 앞부분이 부풀어 오름
      const bulge = (1 - this.emerge) * (1 - smoothstep(0, 1.5, s)) * 0.15;
      const rr = sp.r + bulge;
      for (let j = 0; j < RAD; j++) {
        const o = (i * RAD + j) * 3;
        const lx = cosT[j] * rr, ly = sinT[j] * rr * 1.15;
        pos[o] = cx + sx * lx;
        pos[o + 1] = sp.y + ly;
        pos[o + 2] = cz + sz * lx;
        let nx = sx * cosT[j], ny = sinT[j], nz = sz * cosT[j];
        // 앞/뒤 캡에선 축 방향 성분 추가
        const nl = Math.hypot(nx, ny, nz) || 1;
        nrm[o] = nx / nl; nrm[o + 1] = ny / nl; nrm[o + 2] = nz / nl;
      }
    }
    this.body.geometry.attributes.position.needsUpdate = true;
    this.body.geometry.attributes.normal.needsUpdate = true;
  }

  updateHead(dt, t, player, ctx) {
    const fwd = new THREE.Vector2(Math.sin(this.heading), Math.cos(this.heading));
    const eye = player.eyePos;
    const aware = clamp(this.awareness, 0, 1);
    // 머리 위치: 몸 앞쪽 윗부분에서 튀어나옴
    const sink = 1 - this.emerge;
    const bob = Math.sin(t * 1.3) * 0.03 + fbm1(t * 0.4 + 5) * 0.05;
    const hp = new THREE.Vector3(this.headPos.x + fwd.x * lerp(0.12, -0.4, sink), lerp(1.55, 0.9, sink) + bob, this.headPos.y + fwd.y * lerp(0.12, -0.4, sink));
    this.head.position.copy(hp);
    this.head.scale.setScalar(lerp(1, 0.4, sink));

    // 플레이어 쪽으로 고개를 돌림 (제한적)
    const dx = eye.x - hp.x, dz = eye.z - hp.z;
    let rel = Math.atan2(dx, dz) - this.heading; rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    const pitchTo = Math.atan2(eye.y - hp.y, Math.hypot(dx, dz));
    const look = aware > 0.2 || this.seesPlayer;
    const wy = look ? clamp(rel, -1.0, 1.0) : fbm1(t * 0.15 + 1) * 0.6;
    const wp = look ? clamp(pitchTo, -0.6, 0.5) : fbm1(t * 0.12 + 9) * 0.2;
    this.headLook.x = damp(this.headLook.x, wy, look ? 3 : 0.8, dt);
    this.headLook.y = damp(this.headLook.y, wp, look ? 3 : 0.8, dt);
    // 갸웃: 인지할수록 크게, 사냥 중엔 경련
    const tiltTarget = 0.1 + aware * (0.32 + Math.sin(t * 0.37) * 0.12) + (this.state === 'hunt' ? noise1(t * 9) * 0.08 : 0);
    this.tilt = damp(this.tilt, tiltTarget, 1.5, dt);
    const jerk = this.state === 'hunt' && Math.sin(t * 13.1) > 0.97 ? 0.05 : 0;
    this.head.rotation.set(-this.headLook.y + jerk, this.heading + this.headLook.x, this.tilt, 'YXZ');

    const env = ctx.lightAt ? ctx.lightAt(hp.x, hp.z) : 0.5;
    this.env = damp(this.env ?? env, env, 4, dt);
    const upView = new THREE.Vector3(0, 1, 0).transformDirection(ctx.camera.matrixWorldInverse);
    for (const e of this.eyes) e.update(dt, t, eye, aware, this.env, upView);
    updateMouth(this.mouth, dt, t, this.env, upView);
  }
}
