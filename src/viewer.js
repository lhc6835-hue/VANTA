// 크리처 뷰어: 게임 속 괴물 코드를 그대로 불러와 순환 복도에 풀어 둔다
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TILE, WALL_H, MONSTER } from './config.js';
import { Maze } from './world/maze.js';
import { Monster } from './monster/monster.js';
import { setMouth } from './monster/mouth.js';
import { Jumpscare, JS } from './fx/jumpscare.js';
import { isTouch } from './ui/touch.js';

const TOUCH = isTouch();
const $ = (id) => document.getElementById(id);

// ---------- 렌더러 ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, TOUCH ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x111111);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.05, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.495;
controls.minDistance = 0.6;
controls.maxDistance = 40;

// ---------- 순환 복도 지도 ----------
const W = 21, H = 13, X0 = 2, X1 = 18, Z0 = 2, Z1 = 10;
const maze = Object.create(Maze.prototype);
Object.assign(maze, { w: W, h: H, seed: 1, grid: new Uint8Array(W * H).fill(1), kind: new Uint8Array(W * H), doors: [], fuses: [], exit: null, closets: [], arrows: [] });
const ring = [];
for (let x = X0; x <= X1; x++) ring.push([x, Z0]);
for (let z = Z0 + 1; z <= Z1; z++) ring.push([X1, z]);
for (let x = X1 - 1; x >= X0; x--) ring.push([x, Z1]);
for (let z = Z1 - 1; z > Z0; z--) ring.push([X0, z]);
for (const [x, z] of ring) maze.set(x, z, 0);
maze.spawn = [X0, (Z0 + Z1) >> 1];
maze.monsterSpawn = [10, Z0];
const N = ring.length;
const ringIndex = new Map(ring.map((c, i) => [c[0] + ',' + c[1], i]));
const cx = (t) => (t + 0.5) * TILE;

// 벽, 바닥, 조명
const wallMat = new THREE.MeshStandardMaterial({ color: 0x8a7f5e, roughness: 0.9 });
const walls = [];
for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) {
  if (!maze.isWall(x, z)) continue;
  let near = false;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (maze.isFloor(x + dx, z + dz)) near = true;
  if (near) walls.push([x, z]);
}
const wallMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(TILE, WALL_H, TILE), wallMat, walls.length);
const m4 = new THREE.Matrix4();
walls.forEach(([x, z], i) => wallMesh.setMatrixAt(i, m4.makeTranslation(cx(x), WALL_H / 2, cx(z))));
scene.add(wallMesh);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(W * TILE, H * TILE), new THREE.MeshStandardMaterial({ color: 0x4a4232, roughness: 1 }));
floor.rotation.x = -Math.PI / 2;
floor.position.set(W * TILE / 2, 0, H * TILE / 2);
scene.add(floor);
// 천장 높이 표시선 (팔이 짚는 천장 높이)
const ceilLines = new THREE.Group();
{
  const lm = new THREE.LineBasicMaterial({ color: 0x555555, transparent: true, opacity: 0.5 });
  const loop = (o) => {
    const a = cx(X0) + o, b = cx(X1) - o, c = cx(Z0) + o, d = cx(Z1) - o;
    const g = new THREE.BufferGeometry().setFromPoints([[a, c], [b, c], [b, d], [a, d], [a, c]].map(([x, z]) => new THREE.Vector3(x, WALL_H, z)));
    ceilLines.add(new THREE.Line(g, lm));
  };
  loop(-TILE / 2); loop(TILE / 2);
}
scene.add(ceilLines);

const hemi = new THREE.HemisphereLight(0xdedad0, 0x2a2620, 1.1);
scene.add(hemi);
const lamps = [];
for (let i = 0; i < N; i += 4) {
  const [x, z] = ring[i];
  const l = new THREE.PointLight(0xfff3d8, 5, 8, 1.6);
  l.position.set(cx(x), WALL_H - 0.15, cx(z));
  scene.add(l); lamps.push(l);
}

// ---------- 괴물 ----------
const monster = new Monster(scene, maze, { armPairs: TOUCH ? 6 : 9 });
monster.chaseSpeed = 2.6;
monster.surge = 0;
MONSTER.speed.walk = 1.05;

let bright = 1;
const fakePlayer = { pos: new THREE.Vector3(), eyePos: new THREE.Vector3(), crouch: 0 };
const ctx = {
  camera, doorBlocks: null, flashlightOn: false, flashlightToward: false, playerLight: 0.6,
  lightAt: () => Math.min(1, 0.55 * bright), stampWet: null,
};

// 회색 형태 보기용 재질
const clayMat = new THREE.MeshStandardMaterial({ color: 0x9c9c9c, roughness: 0.65, side: THREE.DoubleSide });
const orig = { body: monster.body.material, head: monster.headMesh.material, segs: monster.arms.segs.material, joints: monster.arms.joints.material };
function setClay(on) {
  monster.body.material = on ? clayMat : orig.body;
  monster.headMesh.material = on ? clayMat : orig.head;
  monster.arms.segs.material = on ? clayMat : orig.segs;
  monster.arms.joints.material = on ? clayMat : orig.joints;
}

// ---------- 상태 ----------
let mode = 'idle', mouthMode = 'auto', timeScale = 1, follow = true, stare = true;
function setMode(m) {
  if (m === 'reverse') {
    if (monster.reverseT < 0) { monster.reverseT = 0; monster.pendingTarget = null; monster.route = null; monster.noReverseUntil = 0; }
    return;
  }
  mode = m;
  if (m === 'idle') { monster.state = 'dormant'; monster.dormantT = 1e9; monster.route = null; }
  else { monster.state = m === 'walk' ? 'walk' : 'chase'; monster.replanT = 0; monster.noReverseUntil = monster.t + 1e9; }
  for (const b of $('modes').children) b.classList.toggle('on', b.dataset.m === m);
}
setMode('idle');

// 머리가 지금 링 어디쯤이고 어느 방향으로 가는지
function ringPos() {
  const tx = Math.floor(monster.headPos.x / TILE), tz = Math.floor(monster.headPos.y / TILE);
  let i = ringIndex.get(tx + ',' + tz);
  if (i === undefined) {
    let best = 1e9;
    ring.forEach(([x, z], k) => { const d = Math.hypot(cx(x) - monster.headPos.x, cx(z) - monster.headPos.y); if (d < best) { best = d; i = k; } });
  }
  const a = ring[(i + 1) % N], b = ring[(i - 1 + N) % N];
  const fx = Math.sin(monster.heading), fz = Math.cos(monster.heading);
  const dir = (a[0] - b[0]) * fx + (a[1] - b[1]) * fz >= 0 ? 1 : -1;
  return { i, dir };
}

// 카메라 시점
const tmp = new THREE.Vector3();
function headWorld(v) { return v.copy(monster.head.position); }
function setView(v) {
  const h = headWorld(new THREE.Vector3());
  const fx = Math.sin(monster.heading), fz = Math.cos(monster.heading);
  const mid = monster.sampleBody(4.5);
  if (v === 'front') { controls.target.copy(h).setY(1.2); camera.position.set(h.x + fx * 3.2, 1.55, h.z + fz * 3.2); }
  else if (v === 'side') {
    const t = new THREE.Vector3(mid.x, 1.0, mid.z);
    controls.target.copy(t);
    // 옆에서 보려면 카메라가 벽 너머에 있어야 해서, 벽이 켜져 있으면 반투명으로 바꾼다
    if (wallMode === 'on') setWalls('ghost');
    camera.position.set(t.x + fz * 6, 2.6, t.z - fx * 6);
  } else { controls.target.set(mid.x, 0.8, mid.z); camera.position.set(mid.x + 0.01, 13, mid.z + 0.01); }
  lastHead.copy(h);
}

// ---------- UI ----------
let wallMode = 'on';
function setWalls(w) {
  wallMode = w;
  wallMesh.visible = w !== 'off';
  wallMat.transparent = w === 'ghost';
  wallMat.opacity = w === 'ghost' ? 0.15 : 1;
  wallMat.depthWrite = w !== 'ghost';
  wallMat.needsUpdate = true;
  for (const b of $('walls').children) b.classList.toggle('on', b.dataset.w === w);
}
$('modes').onclick = (e) => { const m = e.target.dataset?.m; if (m) setMode(m); };
$('walls').onclick = (e) => { const w = e.target.dataset?.w; if (w) setWalls(w); };
$('views').onclick = (e) => { const v = e.target.dataset?.v; if (v) setView(v); };
$('mouths').onclick = (e) => {
  const k = e.target.dataset?.k; if (!k) return;
  mouthMode = k;
  for (const b of $('mouths').children) b.classList.toggle('on', b.dataset.k === k);
};
$('tscale').oninput = (e) => { timeScale = +e.target.value; $('tsv').textContent = timeScale.toFixed(1) + '×'; };
$('follow').onchange = (e) => { follow = e.target.checked; lastHead.copy(monster.head.position); };
$('stare').onchange = (e) => { stare = e.target.checked; };
$('clay').onchange = (e) => setClay(e.target.checked);
$('bright').oninput = (e) => { bright = +e.target.value; applyBright(); };
$('fold').onclick = () => { const p = $('panel'); p.classList.toggle('min'); $('fold').textContent = p.classList.contains('min') ? '+' : '–'; };
if (TOUCH && innerWidth < 600) { $('panel').classList.add('min'); $('fold').textContent = '+'; }
function applyBright() {
  hemi.intensity = 1.1 * bright;
  for (const l of lamps) l.intensity = 5 * bright;
  const g = 0.04 + 0.05 * bright;
  scene.background.setRGB(g, g, g * 0.95);
}
applyBright();

// 점프스케어
const scare = new Jumpscare();
const scream = new Audio('sfx/scream.mp3');
scream.preload = 'auto';
$('scare').onclick = () => {
  scare.start(innerWidth / innerHeight);
  try { scream.currentTime = 0; scream.volume = 0.9; scream.play().catch(() => {}); } catch {}
  const f = $('scare-flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  navigator.vibrate?.([250, 40, 150]);
  $('panel').style.visibility = 'hidden'; $('back').style.visibility = 'hidden';
};

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  if (scare.active) scare.setAspect(innerWidth / innerHeight);
});

// ---------- 루프 ----------
const lastHead = new THREE.Vector3();
let warm = true;
const clock = new THREE.Clock();
const STATE_KO = { dormant: '가만히 (대기)', walk: '걷기', chase: '추격' };

function tick() {
  const realDt = Math.min(0.05, clock.getDelta());
  const dt = realDt * timeScale;

  if (scare.active) {
    scare.update(realDt);
    scare.render(renderer);
    if (scare.t > JS.end) { scare.stop(); $('panel').style.visibility = ''; $('back').style.visibility = ''; }
    requestAnimationFrame(tick);
    return;
  }

  // 목표: 링을 따라 앞쪽 몇 칸
  const { i, dir } = ringPos();
  if (mode !== 'idle' && monster.reverseT < 0) {
    const [ax, az] = ring[(i + dir * (mode === 'chase' ? 6 : 5) + N * 4) % N];
    fakePlayer.pos.set(cx(ax), 0, cx(az));
    if (mode === 'walk') {
      monster.replanT -= dt;
      if (monster.replanT <= 0 || !monster.route) { monster.replanT = 0.5; monster.goTo(ax, az); }
    }
  } else fakePlayer.pos.set(-100, 0, -100);
  fakePlayer.eyePos.copy(camera.position);
  // 쳐다보기: 늘 카메라를 알아챈 상태로
  if (stare) monster.awareness = 0.6; // 1에 닿으면 '사냥' 상태로 바뀐다
  else monster.awareness = 0;

  monster.update(dt, fakePlayer, ctx);
  if (mouthMode !== 'auto') setMouth(monster.mouth, mouthMode);

  // 따라가기: 머리가 움직인 만큼 카메라도 같이
  const h = monster.head.position;
  if (warm) { setView('front'); warm = false; }
  if (follow) {
    tmp.subVectors(h, lastHead);
    tmp.y = 0;
    camera.position.add(tmp);
    controls.target.add(tmp);
  }
  lastHead.copy(h);
  controls.update();

  const st = monster.reverseT >= 0 ? '몸 뒤집는 중' : STATE_KO[monster.state] || monster.state;
  $('state').innerHTML = `상태: ${st}<br>속도: ${monster.speed.toFixed(2)} m/s · 입: ${monster.mouth.userData.name === 'open' ? '벌림' : '웃음'}<br>팔 ${monster.arms.arms?.length ?? ''}개`;

  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// 테스트용
window.__viewer = { monster, setMode, setView, setClay, setWalls, camera, controls };
