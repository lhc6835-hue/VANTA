// 문(벽장), 퓨즈함, 출구 퓨즈 패널, 엘리베이터
import * as THREE from 'three';
import { TILE, WALL_H } from '../config.js';
import { GeoBuf, boxInto } from '../world/level.js';
import { surfaceMaterial } from '../world/materials.js';

function wallFrame(cx, cz, dir) {
  // 벽면 중심에 놓이는 그룹. 로컬 +Z = 벽에서 나오는 방향, 로컬 +X = 벽을 볼 때 오른쪽
  const g = new THREE.Group();
  g.position.set((cx + 0.5) * TILE + dir[0] * TILE / 2, 0, (cz + 0.5) * TILE + dir[1] * TILE / 2);
  g.rotation.y = Math.atan2(-dir[0], -dir[1]);
  return g;
}

function meshFromBoxes(boxes, mat, su = 1, sv = su) {
  const b = new GeoBuf();
  for (const [mn, mx] of boxes) boxInto(b, mn, mx, su, false, sv);
  const m = new THREE.Mesh(b.build(), mat);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

function glowSprite(color, size) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  s.scale.setScalar(size);
  return s;
}

function labelTexture(lines, w = 256, h = 96, bg = '#d9d4c3', fg = '#2a2620') {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  g.strokeStyle = fg; g.lineWidth = 4; g.strokeRect(6, 6, w - 12, h - 12);
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach((l, i) => { g.font = `bold ${i === 0 ? 30 : 18}px sans-serif`; g.fillText(l, w / 2, h / 2 + (i - (lines.length - 1) / 2) * 32); });
  // 오래된 느낌
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(60,45,20,${Math.random() * 0.08})`; g.fillRect(Math.random() * w, Math.random() * h, 3, 3); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export class Objects {
  constructor(scene, maze, tex, shared, level, hooks, opts = {}) {
    this.scene = scene; this.maze = maze; this.hooks = hooks;
    this.floorLabel = opts.floorLabel;
    this.group = new THREE.Group(); scene.add(this.group);
    this.interactables = [];
    this.colliders = [];
    this.doors = [];
    this.fuseBoxes = [];
    this.carried = 0; this.inserted = 0;
    this.mats = {
      wall: level.mats.wall,
      trim: level.mats.frame,
      door: surfaceMaterial('paint', tex.paint, shared, { color: new THREE.Color(0.64, 0.6, 0.5) }),
      boxPaint: surfaceMaterial('paint', tex.paint, shared, { color: new THREE.Color(0.42, 0.45, 0.42) }),
      metal: surfaceMaterial('metal', tex.metal, shared, { metalness: 0.9, envMapIntensity: 0.6 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.7 }),
      brass: new THREE.MeshStandardMaterial({ color: 0xc89a52, metalness: 1, roughness: 0.35, envMapIntensity: 0.8 }),
      ceramic: new THREE.MeshStandardMaterial({ color: 0xe9e4d6, roughness: 0.35 }),
    };
    this.buildEnv(level);
    for (const d of maze.doors) this.buildDoor(d);
    maze.fuses.forEach((f) => this.buildFuseBox(f));
    this.buildExit();
    this.buildArrows();
  }

  buildEnv() {
    // 금속 반사용 간단한 환경맵 (누런 복도 + 형광등 띠)
    const s = new THREE.Scene();
    const room = new THREE.Mesh(new THREE.BoxGeometry(6, 3, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.32, 0.27, 0.14), side: THREE.BackSide }));
    s.add(room);
    for (let i = -1; i <= 1; i++) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 1.2), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.9, 3.4) }));
      strip.rotation.x = Math.PI / 2; strip.position.set(i * 2, 1.45, 0); s.add(strip);
    }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.12, 0.1, 0.05) }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -1.45; s.add(floor);
    const pm = new THREE.PMREMGenerator(this.hooks.renderer);
    const env = pm.fromScene(s, 0.03).texture;
    for (const k of ['metal', 'brass']) this.mats[k].envMap = env;
    pm.dispose();
  }

  addCollider(obj, pad = 0) {
    obj.updateWorldMatrix(true, true);
    const b = new THREE.Box3().setFromObject(obj);
    const c = { minX: b.min.x - pad, maxX: b.max.x + pad, minZ: b.min.z - pad, maxZ: b.max.z + pad, active: true };
    this.colliders.push(c);
    return c;
  }

  buildDoor(d) {
    const [px, pz] = d.from;
    const g = wallFrame(px, pz, d.dir);
    const DW = 0.86, J = 0.06, OH = 2.08, T = 0.12;
    const hw = DW / 2 + J;
    const side = meshFromBoxes([
      [[-TILE / 2, 0, -T / 2], [-hw, WALL_H, T / 2]],
      [[hw, 0, -T / 2], [TILE / 2, WALL_H, T / 2]],
      [[-hw, OH + 0.06, -T / 2], [hw, WALL_H, T / 2]],
    ], this.mats.wall, 1 / 2.4, 1 / WALL_H);
    const trim = meshFromBoxes([
      [[-hw, 0, -T / 2 - 0.012], [-DW / 2, OH + 0.06, T / 2 + 0.012]],
      [[DW / 2, 0, -T / 2 - 0.012], [hw, OH + 0.06, T / 2 + 0.012]],
      [[-hw, OH, -T / 2 - 0.012], [hw, OH + 0.06, T / 2 + 0.012]],
    ], this.mats.trim, 2);
    g.add(side, trim);
    const pivot = new THREE.Group();
    pivot.position.set(-DW / 2, 0, 0);
    const panel = meshFromBoxes([[[0.004, 0.012, -0.022], [DW - 0.004, OH - 0.006, 0.022]]], this.mats.door, 1.2);
    pivot.add(panel);
    for (const z of [0.05, -0.05]) {
      const k = new THREE.Mesh(new THREE.SphereGeometry(0.028, 16, 12), this.mats.brass);
      k.position.set(DW - 0.08, 1.0, z); k.castShadow = true; pivot.add(k);
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.05), this.mats.brass);
      st.rotation.x = Math.PI / 2; st.position.set(DW - 0.08, 1.0, z * 0.5); pivot.add(st);
    }
    g.add(pivot);
    this.group.add(g);
    g.updateWorldMatrix(true, true);
    // 파티션 충돌: 월드 박스 계산
    const mkBox = (x0, x1) => {
      const a = g.localToWorld(new THREE.Vector3(x0, 0, -T / 2)), b = g.localToWorld(new THREE.Vector3(x1, 0, T / 2));
      return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z), active: true };
    };
    this.colliders.push(mkBox(-TILE / 2, -hw + 0.02), mkBox(hw - 0.02, TILE / 2));
    const doorCol = mkBox(-DW / 2, DW / 2); this.colliders.push(doorCol);
    const a = g.localToWorld(new THREE.Vector3(-DW / 2, 0, 0)), b = g.localToWorld(new THREE.Vector3(DW / 2, 0, 0));
    const door = { group: g, pivot, panel, angle: 0, target: 0, collider: doorCol, seg: [a.x, a.z, b.x, b.z], center: g.position.clone(), moving: false };
    this.doors.push(door);
    this.interactables.push({
      meshes: [panel], door,
      prompt: () => (door.target > 0.5 ? '[E] 문 닫기' : '[E] 문 열기'),
      action: () => { door.target = door.target > 0.5 ? 0 : 1.7; this.hooks.onDoor?.(door, door.target > 0.5); },
    });
  }

  // 닫힌 문이 시선을 막는지
  doorBlocks(ax, az, bx, bz) {
    for (const d of this.doors) {
      if (d.angle > 0.5) continue;
      const [cx, cz, dx, dz] = d.seg;
      const r = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx);
      if (Math.abs(r) < 1e-9) continue;
      const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / r;
      const u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / r;
      if (t > 0 && t < 1 && u > 0 && u < 1) return true;
    }
    return false;
  }

  buildFuseBox(f) {
    const [cx, cz] = f.cell;
    const g = wallFrame(cx, cz, f.wall);
    const W = 0.17, y0 = 1.05, y1 = 1.5, D = 0.11, t = 0.012;
    const shell = meshFromBoxes([
      [[-W, y0, 0], [W, y1, t]],
      [[-W, y0, 0], [-W + t, y1, D]], [[W - t, y0, 0], [W, y1, D]],
      [[-W, y1 - t, 0], [W, y1, D]], [[-W, y0, 0], [W, y0 + t, D]],
    ], this.mats.boxPaint, 3);
    g.add(shell);
    // 열려 있는 함 뚜껑
    const lidPivot = new THREE.Group(); lidPivot.position.set(-W, 0, D);
    lidPivot.add(meshFromBoxes([[[0, y0, 0], [2 * W, y1, t]]], this.mats.boxPaint, 3));
    lidPivot.rotation.y = -1.95;
    g.add(lidPivot);
    const rail = meshFromBoxes([[[-W + 0.02, 1.255, t], [W - 0.02, 1.285, t + 0.012]]], this.mats.metal, 4);
    const holder = meshFromBoxes([[[-0.1, 1.23, t], [0.1, 1.31, 0.05]]], this.mats.dark, 4);
    g.add(rail, holder);
    const fuse = this.makeFuse();
    fuse.position.set(0, 1.27, 0.075);
    g.add(fuse);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.008, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 2.2, 0.3) }));
    led.position.set(0.12, 1.45, 0.02);
    const glow = glowSprite(new THREE.Color(0.6, 0.33, 0.09), 0.14);
    glow.position.set(0.12, 1.45, 0.05);
    g.add(led, glow);
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.075), new THREE.MeshStandardMaterial({ map: labelTexture(['FUSE', '고압 주의']), roughness: 0.8 }));
    label.position.set(0, y1 + 0.06, 0.004); g.add(label);
    this.group.add(g);
    const box = { group: g, fuse, led, glow, taken: false };
    this.fuseBoxes.push(box);
    this.interactables.push({
      meshes: [fuse, holder, shell], box,
      prompt: () => (box.taken ? null : '[E] 퓨즈 빼기'),
      action: () => {
        if (box.taken) return;
        box.taken = true; fuse.visible = false; this.carried++;
        led.material.color.setRGB(3, 0.1, 0.05); glow.material.color.setRGB(0.4, 0.02, 0.01); glow.scale.setScalar(0.07);
        this.hooks.onPickup?.(this.carried + this.inserted);
      },
    });
  }

  makeFuse() {
    const f = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.1, 24), this.mats.ceramic);
    body.rotation.z = Math.PI / 2;
    f.add(body);
    for (const x of [-0.058, 0.058]) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.029, 0.026, 24), this.mats.brass);
      cap.rotation.z = Math.PI / 2; cap.position.x = x; f.add(cap);
    }
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0265, 0.0265, 0.02, 24), new THREE.MeshStandardMaterial({ color: 0xa8261c, roughness: 0.5 }));
    band.rotation.z = Math.PI / 2; f.add(band);
    f.traverse((o) => { o.castShadow = true; });
    return f;
  }

  buildExit() {
    const ex = this.maze.exit; if (!ex) return;
    const [cx, cz] = ex.cell;
    const g = wallFrame(cx, cz, ex.dir);
    const OW = 0.52, OH = 2.12, FW = 0.08;
    // 개구부 주변 벽
    const wallM = meshFromBoxes([
      [[-TILE / 2, 0, -0.03], [-OW - FW, WALL_H, 0]],
      [[OW + FW, 0, -0.03], [TILE / 2, WALL_H, 0]],
      [[-OW - FW, OH + FW, -0.03], [OW + FW, WALL_H, 0]],
    ], this.mats.wall, 1 / 2.4, 1 / WALL_H);
    const frame = meshFromBoxes([
      [[-OW - FW, 0, -0.03], [-OW, OH + FW, 0.035]],
      [[OW, 0, -0.03], [OW + FW, OH + FW, 0.035]],
      [[-OW - FW, OH, -0.03], [OW + FW, OH + FW, 0.035]],
      [[-OW, 0, -0.06], [OW, 0.012, 0.03]],
    ], this.mats.metal, 2);
    g.add(wallM, frame);
    // 문짝
    const mkPanel = () => meshFromBoxes([[[-OW / 2, 0.012, -0.05], [OW / 2, OH, -0.02]]], this.mats.metal, 1.5);
    const left = mkPanel(), right = mkPanel();
    left.position.x = -OW / 2; right.position.x = OW / 2;
    g.add(left, right);
    // 캐빈 (안쪽을 향하는 면)
    const cab = new GeoBuf();
    const z0 = -0.06, z1 = -1.52, X = 0.74, Y = 2.42;
    cab.quad([X, 0, z0], [X, 0, z1], [X, Y, z1], [X, Y, z0], [-1, 0, 0], [0, 0], [1.5, 0], [1.5, 2.4], [0, 2.4]);
    cab.quad([-X, 0, z1], [-X, 0, z0], [-X, Y, z0], [-X, Y, z1], [1, 0, 0], [0, 0], [1.5, 0], [1.5, 2.4], [0, 2.4]);
    cab.quad([X, 0, z1], [-X, 0, z1], [-X, Y, z1], [X, Y, z1], [0, 0, 1], [0, 0], [1.5, 0], [1.5, 2.4], [0, 2.4]);
    const cabWalls = new THREE.Mesh(cab.build(), this.mats.metal);
    const cf = new GeoBuf();
    cf.quad([-X, 0.005, z0], [X, 0.005, z0], [X, 0.005, z1], [-X, 0.005, z1], [0, 1, 0], [0, 0], [1, 0], [1, 1], [0, 1]);
    const cabFloor = new THREE.Mesh(cf.build(), new THREE.MeshStandardMaterial({ color: 0x1d1c1a, roughness: 0.85 }));
    const cc = new GeoBuf();
    cc.quad([-X, Y, z1], [X, Y, z1], [X, Y, z0], [-X, Y, z0], [0, -1, 0], [0, 0], [1, 0], [1, 1], [0, 1]);
    const cabCeil = new THREE.Mesh(cc.build(), this.mats.metal);
    this.cabLightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.05, 0.05) });
    const cabPanel = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.9), this.cabLightMat);
    cabPanel.rotation.x = Math.PI / 2; cabPanel.position.set(0, Y - 0.01, (z0 + z1) / 2);
    g.add(cabWalls, cabFloor, cabCeil, cabPanel);
    // 층 표시기
    this.indCanvas = document.createElement('canvas'); this.indCanvas.width = 128; this.indCanvas.height = 64;
    this.indTex = new THREE.CanvasTexture(this.indCanvas); this.indTex.colorSpace = THREE.SRGBColorSpace;
    this.indMat = new THREE.MeshBasicMaterial({ map: this.indTex, color: new THREE.Color(1, 1, 1) });
    const ind = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.13), this.indMat);
    ind.position.set(0, OH + FW + 0.15, 0.005);
    const indBox = meshFromBoxes([[[-0.15, OH + FW + 0.07, -0.01], [0.15, OH + FW + 0.23, 0.002]]], this.mats.dark, 2);
    g.add(indBox, ind);
    this.indParts = [indBox, ind];
    this.drawIndicator('--', false);
    // 호출 버튼
    const plate = meshFromBoxes([[[OW + FW + 0.06, 1.02, 0], [OW + FW + 0.14, 1.22, 0.012]]], this.mats.metal, 4);
    this.btnMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.05, 0.04, 0.03) });
    const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.01, 20), this.btnMat);
    btn.rotation.x = Math.PI / 2; btn.position.set(OW + FW + 0.1, 1.12, 0.016);
    g.add(plate, btn);
    this.group.add(g);
    this.exit = { group: g, left, right, open: 0, state: 'off', timer: 0, cabZ: (z0 + z1) / 2 };
    // 캐빈 조명 (처음부터 존재해야 셰이더 재컴파일이 없다)
    this.cabLight = new THREE.PointLight(new THREE.Color(0.85, 0.92, 1.0), 0, 4, 2);
    this.cabLight.position.copy(g.localToWorld(new THREE.Vector3(0, 2.2, (z0 + z1) / 2)));
    this.scene.add(this.cabLight);

    this.elevatorTile = ex.elevator;
    if (!this.maze.fuses.length) {
      this.buildExitSign(g);
      // 도주 모드: 엘리베이터는 처음부터 열려 있다
      const e = this.exit; e.state = 'open'; e.open = 1; e.timer = 10;
      this.drawIndicator(this.floorLabel || 'B1', true);
      this.indParts.forEach((o) => (o.visible = false)); // 그 자리는 비상구 표지가 차지
      this.btnMat.color.setRGB(3, 1.6, 0.3);
      return;
    }
    // 출구 퓨즈 패널 (옆벽)
    const side = [ex.dir[1], -ex.dir[0]];
    const useSide = this.maze.isWall(cx + side[0], cz + side[1]) ? side : [-side[0], -side[1]];
    const pg = wallFrame(cx, cz, useSide);
    const W = 0.24, y0 = 0.98, y1 = 1.62, D = 0.1, t = 0.014;
    const shell = meshFromBoxes([
      [[-W, y0, 0], [W, y1, t]], [[-W, y0, 0], [-W + t, y1, D]], [[W - t, y0, 0], [W, y1, D]],
      [[-W, y1 - t, 0], [W, y1, D]], [[-W, y0, 0], [W, y0 + t, D]],
    ], this.mats.boxPaint, 3);
    pg.add(shell);
    const label = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.11), new THREE.MeshStandardMaterial({ map: labelTexture(['승강기 전원', 'ELEV. PWR  3P']), roughness: 0.8 }));
    label.position.set(0, y1 + 0.08, 0.004); pg.add(label);
    this.slots = [];
    for (let i = 0; i < 3; i++) {
      const y = 1.14 + i * 0.17;
      pg.add(meshFromBoxes([[[-0.11, y - 0.035, t], [0.11, y + 0.035, 0.045]]], this.mats.dark, 4));
      const fz = this.makeFuse(); fz.position.set(0, y, 0.07); fz.visible = false; pg.add(fz);
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.009, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.08, 0.04) }));
      led.position.set(0.17, y, 0.02); pg.add(led);
      const glow = glowSprite(new THREE.Color(0.5, 0.03, 0.015), 0.06); glow.position.set(0.17, y, 0.04); pg.add(glow);
      this.slots.push({ fuse: fz, led, glow });
    }
    this.group.add(pg);
    this.interactables.push({
      meshes: [shell],
      prompt: () => this.inserted >= 3 ? null : this.carried > 0 ? '[E] 퓨즈 끼우기' : `퓨즈가 필요하다 (${this.inserted}/3)`,
      action: () => {
        while (this.carried > 0 && this.inserted < 3) {
          const s = this.slots[this.inserted];
          s.fuse.visible = true; s.led.material.color.setRGB(0.2, 4, 0.4); s.glow.material.color.setRGB(0.05, 0.5, 0.1);
          this.inserted++; this.carried--;
        }
        this.hooks.onInsert?.(this.inserted);
        if (this.inserted >= 3) this.powerUp();
      },
    });
    this.elevatorTile = ex.elevator;
  }

  // 엘리베이터 위 초록 비상구 표지 + 갈림길 바닥 화살표
  buildExitSign(g) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 96;
    const x = c.getContext('2d');
    x.fillStyle = '#0a6b2a'; x.fillRect(0, 0, 256, 96);
    x.fillStyle = '#e8ffe8'; x.font = 'bold 40px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('비상구  EXIT', 128, 50);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.23), new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(2.2, 2.2, 2.2), fog: false }));
    m.position.set(0, WALL_H - 0.2, 0.06);
    const box = meshFromBoxes([[[-0.33, WALL_H - 0.33, 0], [0.33, WALL_H - 0.07, 0.05]]], this.mats.dark, 2);
    const glow = glowSprite(new THREE.Color(0.05, 0.5, 0.15), 1.6); glow.position.set(0, WALL_H - 0.2, 0.2);
    g.add(box, m, glow);
  }

  buildArrows() {
    const arrows = this.maze.arrows || [];
    if (!arrows.length) return;
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d');
    x.clearRect(0, 0, 128, 128);
    x.fillStyle = '#fff';
    x.beginPath(); // 위(-Y)를 가리키는 화살표
    x.moveTo(64, 10); x.lineTo(108, 58); x.lineTo(80, 58); x.lineTo(80, 118); x.lineTo(48, 118); x.lineTo(48, 58); x.lineTo(20, 58); x.closePath(); x.fill();
    const t = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({ map: t, transparent: true, color: new THREE.Color(0.08, 0.85, 0.28), depthWrite: false, fog: true });
    const geo = new THREE.PlaneGeometry(0.62, 0.62); geo.rotateX(-Math.PI / 2);
    const im = new THREE.InstancedMesh(geo, mat, arrows.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    arrows.forEach((a, i) => {
      // 텍스처 위쪽(-Z 방향)이 a.dir 을 향하도록
      q.setFromAxisAngle(up, Math.atan2(-a.dir[0], -a.dir[1]));
      m4.compose(new THREE.Vector3((a.cell[0] + 0.5) * TILE, 0.012, (a.cell[1] + 0.5) * TILE), q, new THREE.Vector3(1, 1, 1));
      im.setMatrixAt(i, m4);
    });
    im.frustumCulled = false;
    this.group.add(im);
  }

  drawIndicator(text, lit) {
    const g = this.indCanvas.getContext('2d');
    g.fillStyle = '#050403'; g.fillRect(0, 0, 128, 64);
    g.font = 'bold 44px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = lit ? '#ff3b1f' : '#2a0d08';
    g.fillText(text, 64, 34);
    this.indTex.needsUpdate = true;
    this.indMat.color.setScalar(lit ? 2.2 : 1);
  }

  powerUp() {
    const e = this.exit;
    e.state = 'arriving'; e.timer = 0;
    this.btnMat.color.setRGB(3, 1.6, 0.3);
    this.hooks.onPower?.();
  }

  update(dt, t, lights) {
    for (const d of this.doors) {
      const prev = d.angle;
      d.angle += (d.target - d.angle) * (1 - Math.exp(-dt * 4.5));
      if (Math.abs(d.angle - d.target) < 0.002) d.angle = d.target;
      d.pivot.rotation.y = d.angle;
      d.collider.active = d.angle < 0.6;
      if (Math.abs(prev - d.angle) > 1e-4) lights?.invalidateNear(d.center.x, d.center.z, 10);
    }
    const e = this.exit; if (!e) return;
    if (e.state === 'arriving') {
      e.timer += dt;
      const floors = ['B9', 'B8', 'B7', 'B6', 'B5', 'B4', 'B3', 'B4', 'B3'];
      const i = Math.min(floors.length - 1, Math.floor(e.timer / 1.45));
      if (i !== e.floorIdx) { e.floorIdx = i; this.drawIndicator(floors[i] + (i < floors.length - 1 ? '▲' : ''), true); }
      if (e.timer > 13) { e.state = 'opening'; e.timer = 0; this.hooks.onElevatorOpen?.(); this.drawIndicator('B3', true); }
    } else if (e.state === 'opening' || e.state === 'open') {
      e.timer += dt;
      if (e.timer > 0.8) e.open = Math.min(1, e.open + dt / 2.6);
      if (e.open >= 1) e.state = 'open';
      const k = Math.min(1, e.open * 3);
      this.cabLightMat.color.setRGB(0.1 + 3 * k, 0.1 + 3.1 * k, 0.1 + 3.3 * k);
      this.cabLight.intensity = 7 * k;
    } else if (e.state === 'closing') {
      e.open = Math.max(0, e.open - dt / 2.2);
    }
    const ease = e.open * e.open * (3 - 2 * e.open);
    e.left.position.x = -0.26 - ease * 0.5;
    e.right.position.x = 0.26 + ease * 0.5;
  }

  pick(raycaster) {
    let best = null, bd = Infinity;
    for (const it of this.interactables) {
      const hits = raycaster.intersectObjects(it.meshes, true);
      if (hits.length && hits[0].distance < bd) { bd = hits[0].distance; best = it; }
    }
    return best;
  }
}
