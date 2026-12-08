import * as THREE from 'three';
import { MAZE_SIZE, QUALITY, TILE } from './config.js';
import { Maze } from './world/maze.js';
import { bakeAll, flashlightCookie } from './world/textures.js';
import { createShared } from './world/materials.js';
import { buildLevel } from './world/level.js';
import { LightSystem } from './world/lights.js';
import { Player } from './player/player.js';
import { Input } from './player/input.js';
import { Monster } from './monster/monster.js';
import { Objects } from './game/objects.js';
import { AudioEngine } from './audio/audio.js';
import { Post } from './fx/post.js';
import { Jumpscare, JS } from './fx/jumpscare.js';
import { mulberry32 } from './util/rng.js';
import { TouchControls, isTouch } from './ui/touch.js';
import { clamp, damp, lerp, smoothstep, noise1 } from './util/noise.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');

// ---------- 설정 ----------
const TOUCH = isTouch();
if (TOUCH) document.documentElement.classList.add('touch');
const defaults = { quality: TOUCH ? 'low' : 'medium', sensitivity: 1, bob: 1, fov: 74, volume: 0.9 };
const settings = { ...defaults, ...JSON.parse(localStorage.getItem('vanta-settings') || '{}') };
if (params.get('q')) settings.quality = params.get('q');
const saveSettings = () => localStorage.setItem('vanta-settings', JSON.stringify(settings));
const Q = QUALITY[settings.quality] || QUALITY.medium;

// ---------- 렌더러 ----------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: DEBUG });
renderer.setPixelRatio(Math.min(devicePixelRatio, Q.pixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
$('app').appendChild(renderer.domElement);

const input = new Input(renderer.domElement);
let touch = null;
const audio = new AudioEngine();
audio.mobile = TOUCH;
audio.volume = settings.volume;
const camera = new THREE.PerspectiveCamera(settings.fov, innerWidth / innerHeight, 0.04, 90);

let tex = null, W = null, cookie = null;
const scare = new Jumpscare();
let state = 'loading';
let time = 0;

// ---------- 월드 ----------
function disposeWorld() {
  if (!W) return;
  W.scene.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
    if (o.isLight && o.shadow?.map) o.shadow.map.dispose();
  });
  W.post.composer.dispose();
}

// 층이 깊어질수록 미로가 커지고 괴물이 빨라진다
const floorSize = (f) => Math.min(MAZE_SIZE, 17 + 4 * f);
const floorLabel = (f) => 'B' + f;
const run = { floor: 1, start: 0 };
const BEST_KEY = 'vanta.bestFloor';
const getBest = () => +(localStorage.getItem(BEST_KEY) || 0);

function buildWorld(seed, floor = 1) {
  disposeWorld();
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  scene.fog = new THREE.FogExp2(new THREE.Color(0.03, 0.03, 0.025), 0.05);
  const maze = new Maze(floorSize(floor), seed);
  const shared = createShared(maze);
  const level = buildLevel(maze, tex, shared, rng);
  scene.add(level.group);
  const hemi = new THREE.HemisphereLight(new THREE.Color(0.85, 0.86, 0.8), new THREE.Color(0.2, 0.19, 0.15), 0.1);
  scene.add(hemi);
  const lights = new LightSystem(scene, maze, level, Q);
  lights.permanentKill = true; // 괴물이 지나간 자리는 영영 어둡다

  scene.add(camera);
  // 손전등: 카메라보다 살짝 늦게 따라오는 손
  const flashRig = new THREE.Group();
  const flash = new THREE.SpotLight(new THREE.Color(1, 0.93, 0.8), 0, 26, 0.5, 0.55, 2);
  flash.map = cookie;
  flash.castShadow = true;
  flash.shadow.mapSize.set(1024, 1024);
  flash.shadow.camera.near = 0.1; flash.shadow.camera.far = 26;
  flash.shadow.bias = -0.0004; flash.shadow.normalBias = 0.02;
  flash.position.set(0, 0, 0);
  const flashTarget = new THREE.Object3D(); flashTarget.position.set(0, 0, -6);
  flashRig.add(flash, flashTarget); flash.target = flashTarget;
  scene.add(flashRig);

  const player = new Player(camera, maze, input, settings);
  player.lookYaw = player.yaw;
  player.openTiles = new Set();
  player.onStep = (intensity) => audio.footstep(intensity, player.crouch);

  const hooks = {
    renderer,
    onDoor: (d, open) => { audio.door(d.center.x, d.center.z, open); W.monster.hear(d.center.x, d.center.z, 7); },
    onPickup: (n) => { audio.pickup(); hud.objective(); hud.message(n >= 3 ? '퓨즈를 모두 찾았다. 엘리베이터로 돌아가자.' : `퓨즈를 손에 넣었다. (${n}/3)`, 3.5); W.stats.fuses = n; },
    onInsert: (n) => { audio.clunk(); hud.objective(); },
    onPower: () => {
      const e = W.objects.exit.group.position;
      audio.powerUp(e.x, e.z);
      hud.message('어딘가에서 기계가 깨어나는 소리가 들린다.<br>…그리고 무언가가 그 소리를 들었다.', 5);
      // 전력이 돌아오면서 모든 등이 한 번 깜빡이고, 큰 소음이 괴물을 부른다
      for (const f of W.lights.fixtures) { f.kill = 1; f.restart = 0.6 + Math.random() * 1.4; }
      setTimeout(() => W && W.monster.hear(e.x, e.z, 70), 2500);
      W.monster.farT = 99;
    },
    onElevatorOpen: () => { const e = W.objects.exit.group.position; audio.ding(e.x, e.z); hud.objective(); W.lights.invalidateNear(e.x, e.z, 12); },
    onSpot: () => audio.stinger(),
    onWake: () => { audio.stinger(); hud.objective(); if (state === 'playing') hud.message(floor === 1 ? '뒤쪽 어딘가에서… 무언가가 깨어났다.' : '그것이 따라 내려왔다.', 3.5); },
    onReverse: () => audio.reverse(W.monster.headPos.x, W.monster.headPos.y),
  };
  const objects = new Objects(scene, maze, tex, shared, level, hooks, { floorLabel: floorLabel(floor) });
  player.colliders = objects.colliders;
  const monster = new Monster(scene, maze, hooks);
  // 걷기(1.85)보다 빠르고 전력 질주(4.15)보다 느리다
  monster.chaseSpeed = Math.min(3.5, 2.35 + 0.13 * (floor - 1));
  monster.surge = 0.45;
  monster.dormantT = Math.max(3, 9 - 0.8 * (floor - 1));
  const post = new Post(renderer, scene, camera, Q);
  post.setSize(innerWidth, innerHeight, renderer.getPixelRatio());

  W = {
    seed, floor, scene, maze, shared, level, hemi, lights, flash, flashRig, player, objects, monster, post,
    flashOn: false, battery: 1, fear: 0, playerLight: 1, lightT: 0, wetT: 0, wetDecayT: 0,
    deathT: 0, winT: 0, startTime: 0, stats: { fuses: 0 }, raycaster: new THREE.Raycaster(), focus: null, msgT: 0,
  };
  W.raycaster.far = 1.75;
  return W;
}

// 괴물이 지나간 자리를 적신다
function stampWet(trail, dt) {
  const s = W.shared;
  W.wetT += dt; W.wetDecayT += dt;
  let dirty = false;
  if (W.wetT > 0.15) {
    W.wetT = 0;
    const k = s.wetRes / TILE;
    for (let i = 0; i < trail.length; i += 4) {
      const cx = trail[i].x * k, cz = trail[i].y * k;
      const r = 2.2;
      for (let z = Math.floor(cz - r); z <= Math.ceil(cz + r); z++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if (x < 0 || z < 0 || x >= s.wetW || z >= s.wetH) continue;
        const d = Math.hypot(x + 0.5 - cx, z + 0.5 - cz);
        const v = Math.round(255 * clamp(1.2 - d / r, 0, 1));
        const o = (z * s.wetW + x) * 4;
        if (s.wetData[o] < v) { s.wetData[o] = v; dirty = true; }
      }
    }
  }
  if (W.wetDecayT > 1) {
    W.wetDecayT = 0;
    for (let i = 0; i < s.wetData.length; i += 4) if (s.wetData[i] > 0) { s.wetData[i] = Math.max(0, s.wetData[i] - 2); dirty = true; }
  }
  if (dirty) s.wetTex.needsUpdate = true;
}

// ---------- HUD ----------
const hud = {
  show(v) { $('hud').classList.toggle('show', v); },
  message(html, dur = 3) { $('message').innerHTML = html; $('message').classList.add('show'); W.msgT = dur; },
  objective() {
    const awake = W.monster.state !== 'dormant';
    const main = floorLabel(W.floor);
    const sub = awake ? '멈추지 마라. 초록 화살표를 따라 엘리베이터로' : '초록 화살표를 따라 엘리베이터로';
    $('obj-main').textContent = main; $('obj-sub').textContent = sub;
  },
};

// ---------- 화면 전환 ----------
const screens = ['loading', 'title', 'pause', 'settings', 'death', 'win'];
function showScreen(name) { for (const s of screens) $(s).classList.toggle('show', s === name); }

function startGame() {
  scare.stop();
  audio.init();
  audio.ctx.resume();
  audio.resetMix();
  audio.setBgm('corridors');
  if (state === 'title') run.start = time;
  if (TOUCH) {
    input.fallback = true;
    if (!document.fullscreenElement) try { document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {}); } catch {}
    touch.show(true);
  } else if (!document.pointerLockElement) input.lock();
  state = 'playing';
  input.active = true;
  showScreen(null);
  hud.show(true);
  hud.objective();
  W.startTime = time;
  W.player.frozen = false;
  if (!W.introDone) {
    W.introDone = true;
    if (W.floor === 1) {
      setTimeout(() => state === 'playing' && hud.message('…여긴 어디지.', 2.5), 800);
      setTimeout(() => state === 'playing' && W.monster.state === 'dormant' && hud.message('바닥의 초록 화살표를 따라가면<br>엘리베이터가 있을 것이다.', 3.5), 3600);
    } else {
      hud.message(`${floorLabel(W.floor)}<br><span style="opacity:.6">더 깊이 내려왔다.</span>`, 3);
    }
  }
}

function pauseGame() {
  if (state !== 'playing') return;
  state = 'paused';
  input.active = false;
  touch?.show(false);
  showScreen('pause');
  audio.setPaused(true);
}
function resumeGame() {
  showScreen(null);
  if (TOUCH) touch.show(true); else input.lock();
  state = 'playing';
  input.active = true;
  audio.setPaused(false);
}
function loadFloor(floor, text) {
  showScreen('loading');
  $('loading-text').textContent = text;
  hud.show(false);
  requestAnimationFrame(() => setTimeout(() => {
    buildWorld((Math.random() * 1e9) | 0, floor);
    renderer.compile(W.scene, camera);
    startGame();
  }, 30));
}
function restart() {
  run.floor = 1; run.start = time;
  loadFloor(1, '처음부터 다시…');
}
function nextFloor() {
  run.floor++;
  loadFloor(run.floor, `${floorLabel(run.floor)} 로 내려가는 중…`);
}

const wakeAudio = () => {
  if (state === 'title') { audio.init(); audio.setBgm('title'); }
  audio.wake();
};
// iOS는 touchend/click 에서만 오디오 잠금이 풀린다
for (const ev of ['pointerdown', 'touchend', 'click', 'keydown']) addEventListener(ev, wakeAudio, { capture: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) audio.wake(); });

input.onLockChange = (locked) => {
  if (!locked && state === 'playing') pauseGame();
};
document.addEventListener('pointerlockerror', () => { input.fallback = true; });
addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && state === 'playing' && input.fallback) pauseGame();
  else if (e.code === 'Escape' && state === 'paused' && !$('settings').classList.contains('show')) resumeGame();
});

let settingsReturn = 'title';
function openSettings(from) {
  settingsReturn = from;
  $('set-quality').value = settings.quality;
  $('set-sens').value = settings.sensitivity; $('set-bob').value = settings.bob; $('set-fov').value = settings.fov; $('set-vol').value = settings.volume;
  updateSettingLabels();
  showScreen('settings');
}
function updateSettingLabels() {
  $('v-sens').textContent = (+settings.sensitivity).toFixed(2);
  $('v-bob').textContent = Math.round(settings.bob * 100) + '%';
  $('v-fov').textContent = settings.fov + '°';
  $('v-vol').textContent = Math.round(settings.volume * 100) + '%';
}
for (const [id, key] of [['set-sens', 'sensitivity'], ['set-bob', 'bob'], ['set-fov', 'fov'], ['set-vol', 'volume']]) {
  $(id).addEventListener('input', (e) => {
    settings[key] = +e.target.value; updateSettingLabels(); saveSettings();
    if (key === 'fov') { camera.fov = settings.fov; camera.updateProjectionMatrix(); }
    if (key === 'volume') { audio.volume = settings.volume; if (audio.ready) audio.master.gain.value = settings.volume; }
  });
}
$('btn-settings-back').onclick = () => {
  const q = $('set-quality').value;
  if (q !== settings.quality) { settings.quality = q; saveSettings(); location.reload(); return; }
  showScreen(settingsReturn);
};
$('btn-start').onclick = startGame;
$('btn-settings').onclick = () => openSettings('title');
$('btn-resume').onclick = resumeGame;
$('btn-pause-settings').onclick = () => openSettings('pause');
$('btn-restart').onclick = restart;
$('btn-death-restart').onclick = restart;
$('btn-win-restart').onclick = restart;

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  W?.post.setSize(innerWidth, innerHeight, renderer.getPixelRatio());
  scare.setAspect(innerWidth / innerHeight);
});

const fmtTime = (s) => `${Math.floor(s / 60)}분 ${String(Math.floor(s % 60)).padStart(2, '0')}초`;

// ---------- 게임 업데이트 ----------
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _off = new THREE.Vector3();

function updateFlashlight(dt) {
  const { flash, flashRig } = W;
  // 손 위치: 카메라 오른쪽 아래. 회전은 스프링처럼 늦게 따라옴
  _off.set(0.2, -0.2, -0.1).applyQuaternion(camera.quaternion);
  flashRig.position.copy(camera.position).add(_off);
  _q.copy(camera.quaternion);
  flashRig.quaternion.slerp(_q, 1 - Math.exp(-dt * 13));
  if (input.hit('KeyF') && state === 'playing') {
    W.flashOn = !W.flashOn;
    if (W.flashOn && W.battery <= 0.01) W.flashOn = false;
    audio.ready && audio.toggle();
  }
  if (W.flashOn) W.battery = Math.max(0, W.battery - dt / 200);
  else W.battery = Math.min(1, W.battery + dt / 500);
  if (W.battery <= 0) W.flashOn = false;
  let k = W.flashOn ? 1 : 0;
  // 배터리가 약하거나 괴물이 가까우면 지직거림
  const unstable = (W.battery < 0.2 ? (0.2 - W.battery) * 4 : 0) + Math.max(0, W.fear - 0.6) * 1.5;
  if (k && unstable > 0 && Math.random() < unstable * 0.25) k *= Math.random() * 0.4;
  flash.intensity = damp(flash.intensity, k * 32 * (0.65 + 0.35 * Math.min(1, W.battery * 3)), 30, dt);
  flash.shadow.autoUpdate = W.flashOn;
  $('battery').classList.toggle('show', W.flashOn || W.battery < 0.99);
  $('battery-fill').style.width = (W.battery * 100).toFixed(1) + '%';
}

function updatePlaying(dt) {
  const { player, monster, lights, objects } = W;
  player.update(dt);

  // 상호작용
  W.raycaster.setFromCamera({ x: 0, y: 0 }, camera);
  const it = objects.pick(W.raycaster);
  const prompt = it ? it.prompt() : null;
  $('prompt').innerHTML = prompt || '';
  $('prompt').classList.toggle('show', !!prompt);
  $('crosshair').classList.toggle('active', !!prompt);
  touch?.setUse(!!(it && prompt && prompt.startsWith('[E]')));
  if (it && input.hit('KeyE', 'Mouse0')) it.action();
  if (TOUCH && prompt) $('prompt').innerHTML = prompt.replace('[E] ', '');

  // 소음 → 괴물
  if (player.noise > 0) monster.hear(player.pos.x, player.pos.z, player.noise);

  // 주변 밝기
  W.lightT -= dt;
  if (W.lightT <= 0) { W.lightT = 0.2; W.playerLight = lights.levelAt(player.pos.x, player.pos.z); }

  const cf = new THREE.Vector3(); camera.getWorldDirection(cf);
  const hp = monster.head.position;
  const toM = _v.copy(hp).sub(camera.position);
  const dM = toM.length();
  const flashToward = W.flashOn && toM.normalize().dot(cf) > 0.9;
  monster.update(dt, player, {
    playerLight: W.playerLight, flashlightOn: W.flashOn, flashlightToward: flashToward, camera,
    doorBlocks: (a, b, c, d) => objects.doorBlocks(a, b, c, d),
    lightAt: (x, z) => lights.levelAt(x, z),
    stampWet,
  });

  // 공포 지수
  let near = Infinity;
  for (const p of monster.points) near = Math.min(near, Math.hypot(p.x - player.pos.x, p.y - player.pos.z));
  near = Math.min(near, dM);
  const occluded = !W.maze.los(player.pos.x, player.pos.z, hp.x, hp.z);
  let fear = (1 - smoothstep(2.5, 20, near)) * (occluded ? 0.55 : 1);
  if (monster.state === 'hunt') fear += 0.3;
  if (monster.seesPlayer) fear += 0.15;
  fear = clamp(fear, 0, 1);
  W.fear = damp(W.fear, fear, fear > W.fear ? 3 : 0.6, dt);
  player.fear = W.fear;
  player.heartPulse = Math.exp(-(time - audio.lastBeat) * 9);

  // 잡힘
  if (monster.bodyContact(player.pos.x, player.pos.z)) startDeath();

  // 출구 기계음 (음원이 늦게 로드돼도 붙도록)
  if (!audio.beaconNode && audio.has('motor')) { const g = objects.exit.group.position; audio.beacon(g.x, g.z); }

  // 탈출
  const e = objects.exit;
  if (e && e.state === 'open') {
    const [tx, tz] = objects.elevatorTile;
    player.openTiles.add(tx + ',' + tz);
    if (Math.floor(player.pos.x / TILE) === tx && Math.floor(player.pos.z / TILE) === tz) startWin();
  }

  // 메시지 타이머
  if (W.msgT > 0) { W.msgT -= dt; if (W.msgT <= 0) $('message').classList.remove('show'); }

  // 스태미나 HUD
  $('stamina').classList.toggle('show', player.stamina < 0.99);
  $('stamina').classList.toggle('exhausted', player.exhausted);
  $('stamina').firstElementChild.style.transform = `scaleX(${player.stamina})`;

  // 오디오
  audio.updateMonster(dt, hp, monster.speed, occluded, monster.state, dM);
  audio.updateFear(W.fear, player.exertion, time);
}

function startDeath() {
  if (state !== 'playing') return;
  state = 'dying'; W.deathT = 0;
  W.player.frozen = true;
  W.scareStage = 0;
  scare.start(innerWidth / innerHeight);
  audio.scareStart();
  hud.show(false);
  touch?.show(false);
  $('prompt').classList.remove('show');
}

function startWin() {
  if (state !== 'playing') return;
  audio.stopBeacon();
  { const e = W.objects.exit.group.position; audio.ding(e.x, e.z); }
  state = 'won'; W.winT = 0;
  W.player.frozen = true;
  W.objects.exit.state = 'closing';
  hud.show(false);
  touch?.show(false);
  audio.fadeOut(4);
}

function update(dt) {
  time += dt;
  if (!W) return;
  const { player, lights, monster, objects, post } = W;

  if (state === 'title') {
    player.frozen = true;
    player.lookYaw += Math.sin(time * 0.13) * 0.0009;
    player.lookPitch = Math.sin(time * 0.09) * 0.06;
    player.update(dt);
  } else if (state === 'playing') {
    updatePlaying(dt);
  } else if (state === 'dying') {
    // 점프스케어: 암전 → 눈이 천천히 떠짐 → 응시 → 덮침 → 사망 화면
    W.deathT += dt;
    scare.update(dt);
    if (W.scareStage === 0 && W.deathT > JS.black + 0.1) { W.scareStage = 1; audio.scareOpen(); }
    if (W.scareStage === 1 && W.deathT > JS.holdEnd) { W.scareStage = 2; audio.scareSilence(); }
    if (W.scareStage === 2 && W.deathT > JS.hit) {
      W.scareStage = 3; audio.scareHit();
      $('scare-flash').classList.remove('go'); void $('scare-flash').offsetWidth; $('scare-flash').classList.add('go');
      navigator.vibrate?.([60, 30, 200]);
    }
    if (W.deathT > JS.end && !$('death').classList.contains('show')) {
      const prev = getBest(), rec = W.floor > prev;
      if (rec) localStorage.setItem(BEST_KEY, W.floor);
      $('death-stats').innerHTML = `도달한 층 <b>${floorLabel(W.floor)}</b> · 버틴 시간 ${fmtTime(time - run.start)}<br>` +
        (rec ? '새 최고 기록!' : `최고 기록 ${floorLabel(prev)}`);
      showScreen('death');
      input.unlock();
    }
  } else if (state === 'won') {
    W.winT += dt;
    player.update(dt);
    // 문이 닫히고, 어둠 속에서 아래로 내려간다
    post.u.uFadeColor.value.setRGB(0, 0, 0);
    post.u.uFade.value = smoothstep(1.4, 3.0, W.winT);
    if (W.winT > 3.3 && !W.advancing) { W.advancing = true; nextFloor(); }
  }

  if (state !== 'paused') {
    if (state !== 'playing' && state !== 'dying') {
      // 타이틀에서도 괴물 몸은 계속 숨쉰다 (보이진 않음)
    }
    const pts = W.noKill ? [] : monster.points.concat([monster.headPos]);
    lights.update(dt, time, player.pos, pts);
    objects.update(dt, time, lights);
    updateFlashlight(dt);
    // 주변광: 근처 등의 상태를 따른다
    W.hemi.intensity = damp(W.hemi.intensity, lerp(0.05, 0.26, W.playerLight), 3, dt);
    if (state === 'title') W.playerLight = lights.levelAt(player.pos.x, player.pos.z);
    camera.updateMatrixWorld();
    audio.updateListener(camera);
    audio.updateHums(lights.slots);
    for (const e of lights.events) if (Math.hypot(e.x - player.pos.x, e.z - player.pos.z) < 18) audio.pop(e.x, e.z);
    lights.events.length = 0;
    post.u.uFear.value = W.fear;
    post.u.uPulse.value = player.heartPulse;
    post.u.uExhaust.value = player.exhausted ? 1 : player.exertion * 0.6;
    post.u.uTime.value = time;
  }
}

let last = performance.now();
// 모바일은 30fps로 묶는다: 120Hz 화면에서 CPU를 다 써버리면 오디오가 끊긴다
const FRAME_MIN = TOUCH ? 1 / 30 - 0.004 : 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (FRAME_MIN && (now - last) / 1000 < FRAME_MIN) return;
  const dt = Math.min(0.05, (now - last) / 1000) * (window.__timeScale || 1);
  last = now;
  update(dt);
  input.endFrame();
  if (W) { if (state === 'dying' && scare.active) scare.render(renderer); else W.post.render(dt); }
}

// ---------- 부팅 ----------
async function boot() {
  if (TOUCH) touch = new TouchControls(input, { onPause: () => pauseGame() });
  const step = (p, t) => new Promise((r) => { $('loading-bar').style.width = p + '%'; if (t) $('loading-text').textContent = t; setTimeout(r, 30); });
  await step(10, '벽지를 붙이는 중…');
  tex = bakeAll(renderer, Q.texSize);
  cookie = flashlightCookie();
  await step(45, '복도를 잇는 중…');
  const seed = params.get('seed') ? +params.get('seed') : (Math.random() * 1e9) | 0;
  buildWorld(seed, 1);
  await step(75, '형광등을 켜는 중…');
  renderer.compile(W.scene, camera);
  W.post.render(0.016);
  await step(100, '');
  state = 'title';
  showScreen('title');
  if (getBest()) $('best-floor').textContent = `최고 기록 ${floorLabel(getBest())}`;
  requestAnimationFrame(frame);
  if (DEBUG) window.__vanta = { get W() { return W; }, camera, renderer, startGame, setState: (s) => (state = s), get state() { return state; }, update, startDeath, THREE };
  if (DEBUG) window.__audio = audio;
}
boot();
