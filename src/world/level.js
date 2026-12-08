// 미로 → 메시. 8x8 타일 청크로 나눠 컬링 효율을 확보한다.
import * as THREE from 'three';
import { TILE, WALL_H } from '../config.js';
import { surfaceMaterial } from './materials.js';

const CHUNK = 8;
const BB_H = 0.1, BB_T = 0.014;

export class GeoBuf {
  constructor() { this.p = []; this.n = []; this.uv = []; }
  quad(a, b, c, d, n, ua, ub, uc, ud) {
    // a,b,c,d 반시계 (n 방향에서 볼 때)
    this.p.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 0; i < 6; i++) this.n.push(...n);
    this.uv.push(...ua, ...ub, ...uc, ...ua, ...uc, ...ud);
  }
  build() {
    if (!this.p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// 축 정렬 박스의 보이는 면을 추가 (바닥면 제외)
export function boxInto(buf, min, max, uvScale = 1, skipBottom = true, vScale = uvScale) {
  const [x0, y0, z0] = min, [x1, y1, z1] = max;
  const s = uvScale, sv = vScale;
  const faces = [
    [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], 'z'],
    [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], 'z'],
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], 'x'],
    [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], 'x'],
    [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], 'y'],
  ];
  if (!skipBottom) faces.push([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], 'y']);
  for (const [a, b, c, d, n, ax] of faces) {
    const uvOf = (p) => ax === 'z' ? [p[2] * s * -n[0], p[1] * sv] : ax === 'x' ? [p[0] * s * n[2], p[1] * sv] : [p[0] * s, p[2] * s];
    buf.quad(a, b, c, d, n, uvOf(a), uvOf(b), uvOf(c), uvOf(d));
  }
}

export function buildLevel(maze, tex, shared, rng) {
  const ex = maze.exit;
  const skipFace = (x, z, dx, dz) => ex && x === ex.cell[0] && z === ex.cell[1] && dx === ex.dir[0] && dz === ex.dir[1];
  const group = new THREE.Group();
  const mats = {
    wall: surfaceMaterial('wall', tex.wall, shared),
    floor: surfaceMaterial('floor', tex.carpet, shared),
    ceiling: surfaceMaterial('ceiling', tex.ceiling, shared),
    base: surfaceMaterial('paint', tex.paint, shared, { color: new THREE.Color(0.55, 0.47, 0.34) }),
    frame: surfaceMaterial('paint', tex.paint, shared, { color: new THREE.Color(0.85, 0.84, 0.8) }),
  };
  const W = maze.w, H = maze.h;
  const chunksX = Math.ceil(W / CHUNK), chunksZ = Math.ceil(H / CHUNK);
  const cornerKeys = new Set();
  const wallMeshes = [];

  for (let cz = 0; cz < chunksZ; cz++) for (let cx = 0; cx < chunksX; cx++) {
    const B = { wall: new GeoBuf(), floor: new GeoBuf(), ceiling: new GeoBuf(), base: new GeoBuf() };
    for (let z = cz * CHUNK; z < Math.min(H, (cz + 1) * CHUNK); z++) for (let x = cx * CHUNK; x < Math.min(W, (cx + 1) * CHUNK); x++) {
      if (maze.isWall(x, z)) continue;
      const x0 = x * TILE, x1 = x0 + TILE, z0 = z * TILE, z1 = z0 + TILE;
      const fu = (px, pz) => [px / 1.6, pz / 1.6];
      B.floor.quad([x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0], [0, 1, 0], fu(x0, z1), fu(x1, z1), fu(x1, z0), fu(x0, z0));
      const cu = (px, pz) => [px / 1.2, pz / 1.2];
      B.ceiling.quad([x0, WALL_H, z0], [x1, WALL_H, z0], [x1, WALL_H, z1], [x0, WALL_H, z1], [0, -1, 0], cu(x0, z0), cu(x1, z0), cu(x1, z1), cu(x0, z1));

      const sides = [
        // [dx,dz, 법선, 벽면 왼쪽아래, 오른쪽아래 (방 안에서 볼 때)]
        [1, 0, [-1, 0, 0], [x1, z0], [x1, z1]],
        [-1, 0, [1, 0, 0], [x0, z1], [x0, z0]],
        [0, 1, [0, 0, -1], [x1, z1], [x0, z1]],
        [0, -1, [0, 0, 1], [x0, z0], [x1, z0]],
      ];
      for (const [dx, dz, n, L, R] of sides) {
        if (!maze.isWall(x + dx, z + dz) || skipFace(x, z, dx, dz)) continue;
        // 오른쪽 방향 = cross(-n, up)
        const rx = n[2], rz = -n[0];
        const u = (px, pz) => (px * rx + pz * rz) / 2.4;
        const uL = u(L[0], L[1]), uR = u(R[0], R[1]);
        B.wall.quad([L[0], 0, L[1]], [R[0], 0, R[1]], [R[0], WALL_H, R[1]], [L[0], WALL_H, L[1]], n,
          [uL, 0], [uR, 0], [uR, 1], [uL, 1]);
        // 걸레받이
        const ox = n[0] * BB_T, oz = n[2] * BB_T;
        const mn = [Math.min(L[0], R[0], L[0] + ox), 0, Math.min(L[1], R[1], L[1] + oz)];
        const mx = [Math.max(L[0], R[0], L[0] + ox), BB_H, Math.max(L[1], R[1], L[1] + oz)];
        boxInto(B.base, mn, mx, 1.0);
        // 볼록 모서리 마감
        for (const [ex, ez, P] of [[-rx, -rz, L], [rx, rz, R]]) {
          if (maze.isFloor(x + ex, z + ez) && maze.isFloor(x + ex + dx, z + ez + dz)) {
            const key = `${P[0].toFixed(2)},${P[1].toFixed(2)},${n[0]},${n[2]}`;
            if (cornerKeys.has(key)) continue;
            cornerKeys.add(key);
            const cxp = P[0] + ex * BB_T, czp = P[1] + ez * BB_T;
            boxInto(B.base, [Math.min(P[0], cxp, P[0] + ox), 0, Math.min(P[1], czp, P[1] + oz)], [Math.max(P[0], cxp, P[0] + ox), BB_H, Math.max(P[1], czp, P[1] + oz)], 1.0);
          }
        }
      }
    }
    for (const k of Object.keys(B)) {
      const g = B[k].build();
      if (!g) continue;
      const m = new THREE.Mesh(g, mats[k]);
      m.receiveShadow = true;
      m.castShadow = k === 'wall' || k === 'base';
      m.matrixAutoUpdate = false;
      group.add(m);
      if (k === 'wall') wallMeshes.push(m);
    }
  }

  // 형광등 위치
  const fixtures = [];
  for (let z = 1; z < H; z += 2) for (let x = 1; x < W; x += 2) {
    if (maze.isWall(x, z)) continue;
    const kind = maze.kind[maze.idx(x, z)];
    if (kind === 2 && ((x + z) & 3) !== 2) continue;
    const alongX = maze.isFloor(x + 1, z) || maze.isFloor(x - 1, z);
    const alongZ = maze.isFloor(x, z + 1) || maze.isFloor(x, z - 1);
    let rotY = alongX && !alongZ ? Math.PI / 2 : (!alongX && alongZ ? 0 : (rng() < 0.5 ? 0 : Math.PI / 2));
    const roll = rng();
    const type = roll < 0.11 ? 'dead' : roll < 0.21 ? 'flicker' : roll < 0.27 ? 'dying' : 'ok';
    fixtures.push({ x: (x + 0.5) * TILE, z: (z + 0.5) * TILE, tx: x, tz: z, rotY, type, seed: rng() * 1000, level: 1, kill: 0, restart: 0 });
  }

  // 등기구 인스턴스: 확산판(발광) + 프레임
  const panelGeo = new THREE.PlaneGeometry(0.56, 1.16);
  panelGeo.rotateX(Math.PI / 2);
  const panelMat = new THREE.MeshBasicMaterial({ map: tex.panel.map, color: 0xffffff, toneMapped: true });
  const panels = new THREE.InstancedMesh(panelGeo, panelMat, fixtures.length);
  const fb = new GeoBuf();
  const fw = 0.035, fd = 0.025, hw = 0.31, hl = 0.61;
  boxInto(fb, [-hw, -fd, -hl], [hw, 0, -hl + fw], 4, false);
  boxInto(fb, [-hw, -fd, hl - fw], [hw, 0, hl], 4, false);
  boxInto(fb, [-hw, -fd, -hl], [-hw + fw, 0, hl], 4, false);
  boxInto(fb, [hw - fw, -fd, -hl], [hw, 0, hl], 4, false);
  const frames = new THREE.InstancedMesh(fb.build(), mats.frame, fixtures.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  fixtures.forEach((f, i) => {
    q.setFromEuler(e.set(0, f.rotY, 0));
    m4.compose(new THREE.Vector3(f.x, WALL_H - 0.006, f.z), q, new THREE.Vector3(1, 1, 1));
    panels.setMatrixAt(i, m4);
    m4.compose(new THREE.Vector3(f.x, WALL_H, f.z), q, new THREE.Vector3(1, 1, 1));
    frames.setMatrixAt(i, m4);
    panels.setColorAt(i, new THREE.Color(1, 1, 1));
  });
  panels.instanceColor.setUsage(THREE.DynamicDrawUsage);
  frames.receiveShadow = true;
  group.add(panels, frames);

  return { group, mats, fixtures, panels, wallMeshes, panelMat };
}
