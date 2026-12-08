import { TILE } from '../config.js';
import { mulberry32 } from '../util/rng.js';

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export class Maze {
  constructor(size, seed) {
    this.w = size; this.h = size; this.seed = seed;
    this.rng = mulberry32(seed);
    this.grid = new Uint8Array(size * size).fill(1); // 1 = 벽
    this.kind = new Uint8Array(size * size);          // 0 복도, 1 방, 2 기둥홀
    this.doors = [];
    this.fuses = [];
    this.exit = null;
    this.generate();
  }

  idx(x, z) { return z * this.w + x; }
  inBounds(x, z) { return x >= 0 && z >= 0 && x < this.w && z < this.h; }
  isWall(x, z) { return !this.inBounds(x, z) || this.grid[this.idx(x, z)] === 1; }
  isFloor(x, z) { return !this.isWall(x, z); }
  set(x, z, v) { if (this.inBounds(x, z)) this.grid[this.idx(x, z)] = v; }

  static toTile(w) { return Math.floor(w / TILE); }
  static center(t) { return (t + 0.5) * TILE; }

  generate() {
    const r = this.rng, W = this.w, H = this.h;
    // 1) 재귀 백트래커
    const stack = [[1, 1]];
    this.set(1, 1, 0);
    while (stack.length) {
      const [x, z] = stack[stack.length - 1];
      const opts = r.shuffle(DIRS.slice()).filter(([dx, dz]) => {
        const nx = x + dx * 2, nz = z + dz * 2;
        return nx > 0 && nz > 0 && nx < W - 1 && nz < H - 1 && this.isWall(nx, nz);
      });
      if (!opts.length) { stack.pop(); continue; }
      const [dx, dz] = opts[0];
      this.set(x + dx, z + dz, 0);
      this.set(x + dx * 2, z + dz * 2, 0);
      stack.push([x + dx * 2, z + dz * 2]);
    }

    // 2) 작은 방
    const rooms = r.int(5, 7);
    for (let i = 0; i < rooms; i++) {
      const rw = r.pick([3, 3, 5, 5, 7]), rh = r.pick([3, 3, 5]);
      const x0 = 1 + 2 * r.int(0, (W - 2 - rw) >> 1), z0 = 1 + 2 * r.int(0, (H - 2 - rh) >> 1);
      if (x0 + rw >= W - 1 || z0 + rh >= H - 1) continue;
      for (let z = z0; z < z0 + rh; z++) for (let x = x0; x < x0 + rw; x++) { this.set(x, z, 0); this.kind[this.idx(x, z)] = 1; }
    }
    // 3) 기둥 홀 (백룸 느낌의 넓은 공간)
    const halls = 2;
    for (let i = 0; i < halls; i++) {
      const s = r.pick([7, 9]);
      const x0 = 1 + 2 * r.int(1, (W - 4 - s) >> 1), z0 = 1 + 2 * r.int(1, (H - 4 - s) >> 1);
      for (let z = z0; z < z0 + s; z++) for (let x = x0; x < x0 + s; x++) {
        const pillar = x % 2 === 0 && z % 2 === 0 && x > x0 && z > z0 && x < x0 + s - 1 && z < z0 + s - 1;
        this.set(x, z, pillar ? 1 : 0);
        if (!pillar) this.kind[this.idx(x, z)] = 2;
      }
    }

    // 4) 막다른 길 일부 뚫기 + 추가 루프 (괴물을 우회할 길이 있어야 함)
    for (const [x, z] of this.deadEndCells()) {
      if (!r.chance(0.55)) continue;
      const opts = r.shuffle(DIRS.slice()).filter(([dx, dz]) => {
        const nx = x + dx * 2, nz = z + dz * 2;
        return this.isWall(x + dx, z + dz) && nx > 0 && nz > 0 && nx < W - 1 && nz < H - 1 && this.isFloor(nx, nz);
      });
      if (opts.length) this.set(x + opts[0][0], z + opts[0][1], 0);
    }
    for (let z = 1; z < H - 1; z++) for (let x = 1; x < W - 1; x++) {
      if (!this.isWall(x, z) || (x % 2) === (z % 2)) continue;
      const horiz = x % 2 === 0;
      const a = horiz ? this.isFloor(x - 1, z) && this.isFloor(x + 1, z) : this.isFloor(x, z - 1) && this.isFloor(x, z + 1);
      if (a && r.chance(0.05)) this.set(x, z, 0);
    }

    this.placeObjectives();
  }

  openDirs(x, z) { return DIRS.filter(([dx, dz]) => this.isFloor(x + dx, z + dz)); }

  deadEndCells() {
    const out = [];
    for (let z = 1; z < this.h - 1; z += 2) for (let x = 1; x < this.w - 1; x += 2)
      if (this.isFloor(x, z) && this.kind[this.idx(x, z)] === 0 && this.openDirs(x, z).length === 1) out.push([x, z]);
    return out;
  }

  bfs(sx, sz) {
    const dist = new Int32Array(this.w * this.h).fill(-1);
    const q = new Int32Array(this.w * this.h);
    let h = 0, t = 0;
    dist[this.idx(sx, sz)] = 0; q[t++] = this.idx(sx, sz);
    while (h < t) {
      const i = q[h++], x = i % this.w, z = (i / this.w) | 0;
      for (const [dx, dz] of DIRS) {
        const nx = x + dx, nz = z + dz;
        if (this.isWall(nx, nz)) continue;
        const j = this.idx(nx, nz);
        if (dist[j] >= 0) continue;
        dist[j] = dist[i] + 1; q[t++] = j;
      }
    }
    return dist;
  }

  path(sx, sz, tx, tz) {
    if (this.isWall(tx, tz) || this.isWall(sx, sz)) return null;
    const N = this.w * this.h;
    const prev = new Int32Array(N).fill(-1);
    const q = new Int32Array(N);
    let h = 0, t = 0;
    const s = this.idx(sx, sz), g = this.idx(tx, tz);
    prev[s] = s; q[t++] = s;
    while (h < t) {
      const i = q[h++];
      if (i === g) break;
      const x = i % this.w, z = (i / this.w) | 0;
      for (const [dx, dz] of DIRS) {
        const nx = x + dx, nz = z + dz;
        if (this.isWall(nx, nz)) continue;
        const j = this.idx(nx, nz);
        if (prev[j] >= 0) continue;
        prev[j] = i; q[t++] = j;
      }
    }
    if (prev[g] < 0) return null;
    const out = [];
    for (let i = g; i !== s; i = prev[i]) out.push([i % this.w, (i / this.w) | 0]);
    out.push([sx, sz]);
    return out.reverse();
  }

  // 월드 좌표 시선 체크 (타일 DDA)
  los(ax, az, bx, bz) {
    let x = Math.floor(ax / TILE), z = Math.floor(az / TILE);
    const ex = Math.floor(bx / TILE), ez = Math.floor(bz / TILE);
    const dx = bx - ax, dz = bz - az;
    const sx = Math.sign(dx), sz = Math.sign(dz);
    const tdx = dx !== 0 ? Math.abs(TILE / dx) : Infinity, tdz = dz !== 0 ? Math.abs(TILE / dz) : Infinity;
    let tmx = dx !== 0 ? ((sx > 0 ? (x + 1) * TILE - ax : ax - x * TILE) / Math.abs(dx)) : Infinity;
    let tmz = dz !== 0 ? ((sz > 0 ? (z + 1) * TILE - az : az - z * TILE) / Math.abs(dz)) : Infinity;
    for (let n = 0; n < 200; n++) {
      if (this.isWall(x, z)) return false;
      if (x === ex && z === ez) return true;
      if (tmx < tmz) { if (tmx > 1) return true; tmx += tdx; x += sx; } else { if (tmz > 1) return true; tmz += tdz; z += sz; }
    }
    return true;
  }

  placeObjectives() {
    const r = this.rng;
    const floors = [];
    for (let z = 1; z < this.h - 1; z += 2) for (let x = 1; x < this.w - 1; x += 2) if (this.isFloor(x, z) && this.kind[this.idx(x, z)] === 0) floors.push([x, z]);
    // 스폰: 가장자리 근처 아무 곳
    const corner = r.int(0, 3);
    const cx = corner & 1 ? this.w - 2 : 1, cz = corner & 2 ? this.h - 2 : 1;
    floors.sort((a, b) => (Math.abs(a[0] - cx) + Math.abs(a[1] - cz)) - (Math.abs(b[0] - cx) + Math.abs(b[1] - cz)));
    this.spawn = floors[r.int(0, 3)];
    const dS = this.bfs(...this.spawn);

    let deads = this.deadEndCells().filter(([x, z]) => !(x === this.spawn[0] && z === this.spawn[1]));
    // 출구: 가장 먼 막다른 길. 그 뒤쪽 벽 타일이 엘리베이터
    deads.sort((a, b) => dS[this.idx(...b)] - dS[this.idx(...a)]);
    for (const [x, z] of deads) {
      const [[ox, oz]] = this.openDirs(x, z);
      const ex = x - ox, ez = z - oz;
      if (!this.inBounds(ex, ez)) continue;
      // 엘리베이터 타일 주변에 다른 바닥이 있으면 안 됨 (캐빈이 보이지 않도록)
      let ok = true;
      for (const [dx, dz] of DIRS) { const nx = ex + dx, nz = ez + dz; if (!(nx === x && nz === z) && this.isFloor(nx, nz)) ok = false; }
      if (!ok) continue;
      this.exit = { cell: [x, z], open: [ox, oz], elevator: [ex, ez], dir: [-ox, -oz] };
      break;
    }
    if (!this.exit) { const [x, z] = deads[0]; const [[ox, oz]] = this.openDirs(x, z); this.exit = { cell: [x, z], open: [ox, oz], elevator: [x - ox, z - oz], dir: [-ox, -oz] }; }
    deads = deads.filter(([x, z]) => !(x === this.exit.cell[0] && z === this.exit.cell[1]));

    // 퓨즈: 서로 멀리 떨어진 막다른 길 3곳 (최원점 탐욕)
    const chosen = [];
    const anchors = [this.spawn, this.exit.cell];
    const anchorDists = anchors.map((a) => this.bfs(...a));
    const cand = deads.filter(([x, z]) => dS[this.idx(x, z)] > 10);
    for (let k = 0; k < 3 && cand.length; k++) {
      let best = null, bestScore = -1;
      for (const c of cand) {
        const i = this.idx(...c);
        let m = Infinity;
        for (const d of anchorDists) m = Math.min(m, d[i] < 0 ? 999 : d[i]);
        const score = m + r() * 4;
        if (score > bestScore) { bestScore = score; best = c; }
      }
      chosen.push(best);
      anchorDists.push(this.bfs(...best));
      cand.splice(cand.indexOf(best), 1);
    }
    this.fuses = chosen.map(([x, z]) => { const [[ox, oz]] = this.openDirs(x, z); return { cell: [x, z], wall: [-ox, -oz] }; });

    // 벽장 문: 남은 막다른 길 + 퓨즈 하나
    const closetCells = r.shuffle(cand.slice()).slice(0, 5);
    if (chosen[1]) closetCells.push(chosen[1]);
    for (const [x, z] of closetCells) {
      const [[ox, oz]] = this.openDirs(x, z);
      const px = x + ox, pz = z + oz; // 통로 타일
      if (this.kind[this.idx(px, pz)] !== 0) continue;
      this.doors.push({ cell: [x, z], from: [px, pz], dir: [-ox, -oz] });
    }

    // 괴물 스폰: 플레이어와 먼 곳
    const far = floors.filter(([x, z]) => dS[this.idx(x, z)] > 26 && this.openDirs(x, z).length >= 2);
    this.monsterSpawn = far.length ? r.pick(far) : floors[floors.length - 1];
    this.spawnDir = this.openDirs(...this.spawn)[0];
  }
}
