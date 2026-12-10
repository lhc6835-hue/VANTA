// Web Audio 합성음 + 외부 CC0 음원 (Kenney / OpenGameArt)
const rnd = (a, b) => a + Math.random() * (b - a);
// 음원마다 원래 음량이 달라서 맞춰준다 (corridors -25dB, title -19.5dB, dread -16dB 평균)
const BGM_LEVEL = { title: 0.6, corridors: 0.9 };
const DREAD_MAX = 0.5;

export class AudioEngine {
  constructor() { this.ctx = null; this.ready = false; this.lastBeat = -10; this.volume = 0.9; this.mobile = false; }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    // 모바일은 버퍼를 넉넉히 잡아야 지직거림(언더런)이 안 생긴다
    let ctx;
    try { ctx = new AC({ latencyHint: this.mobile ? 'playback' : 'balanced' }); } catch { ctx = new AC(); }
    this.ctx = ctx;
    this.master = ctx.createGain(); this.master.gain.value = this.volume;
    this.muffle = ctx.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.003; comp.release.value = 0.2;
    this.master.connect(this.muffle).connect(comp).connect(ctx.destination);
    this.limiterIn = comp;
    // 좁은 복도 잔향
    this.reverbSend = ctx.createGain(); this.reverbSend.gain.value = 0.32;
    if (this.mobile) {
      // 모바일: 컨볼루션 대신 가벼운 피드백 딜레이 두 개
      const out = ctx.createGain(); out.gain.value = 0.55; out.connect(this.master);
      for (const [dt, fb] of [[0.037, 0.55], [0.083, 0.45]]) {
        const d = ctx.createDelay(0.2); d.delayTime.value = dt;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200;
        const g = ctx.createGain(); g.gain.value = fb;
        this.reverbSend.connect(d); d.connect(lp).connect(g).connect(d); lp.connect(out);
      }
    } else {
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = this.makeIR(1.6, 2.6);
      this.reverbSend.connect(this.reverb).connect(this.master);
    }
    this.sfx = ctx.createGain(); this.sfx.connect(this.master); this.sfx.connect(this.reverbSend);

    this.noiseBuf = this.makeNoise(3, 'white');
    this.brownBuf = this.makeNoise(4, 'brown');
    this.stepBufs = Array.from({ length: 8 }, () => this.makeStep());

    this.startAmbience();
    this.startMonsterVoice();
    this.startFear();
    this.hums = [];
    this.ready = true;
    this.nextBreath = 0; this.nextBeat = 0;
    this.bgmBus = ctx.createGain(); this.bgmBus.gain.value = 1; this.bgmBus.connect(this.master);
    this.bgm = {};
    this.loadAssets();
  }

  // ----- 외부 에셋 (Kenney / OpenGameArt, CC0) -----
  async loadAssets() {
    this.buf = {};
    const names = ['step_0', 'step_1', 'step_2', 'step_3', 'step_4', 'step_5', 'step_6', 'step_7', 'step_8', 'step_9',
      'door_open_1', 'door_open_2', 'door_close_1', 'door_close_2', 'creak_1', 'creak_2', 'latch', 'click', 'clunk', 'bell',
      'boom', 'motor', 'power', 'zap', 'bgm_title', 'bgm_corridors', 'bgm_dread'];
    // 짧은 효과음 먼저, 큰 배경음은 나중에
    // 다운로드는 병렬, 디코딩은 하나씩 (한꺼번에 디코딩하면 모바일에서 소리가 끊긴다)
    const order = ['bgm_title', 'scream', ...names.filter((n) => !n.startsWith('bgm_')), 'bgm_corridors', 'bgm_dread'];
    const files = order.map((n) => fetch(new URL(`sfx/${n}.mp3`, document.baseURI)).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null));
    for (let i = 0; i < order.length; i++) {
      const n = order[i];
      try {
        const data = await files[i];
        if (!data) continue;
        this.buf[n] = await new Promise((res, rej) => this.ctx.decodeAudioData(data, res, rej));
        if (n.startsWith('bgm_') && this.wantBgm) this.setBgm(this.wantBgm, true);
      } catch (e) { /* 실패하면 합성음으로 대체 */ }
    }
  }

  has(n) { return !!(this.buf && this.buf[n]); }

  // 매 프레임 파라미터를 건드리면 (120Hz 폰에선 초당 수천 번) 오디오 스레드가 밀린다 → 20Hz로 제한
  due(key, every = 0.05) {
    const t = performance.now() / 1000;
    this._due ??= {};
    if (t - (this._due[key] ?? -1) < every) return false;
    this._due[key] = t; return true;
  }

  // 버퍼 재생 헬퍼
  play(n, { at, gain = 1, rate = 1, dest, offset = 0, dur, lp, hp, reverb = true } = {}) {
    if (!this.ready || !this.has(n)) return null;
    const c = this.ctx, t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = this.buf[n]; s.playbackRate.value = rate;
    let node = s;
    if (lp) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; node.connect(f); node = f; }
    if (hp) { const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; node.connect(f); node = f; }
    const g = c.createGain(); g.gain.value = gain; node.connect(g);
    if (dur) { g.gain.setValueAtTime(gain, t + dur * 0.8); g.gain.linearRampToValueAtTime(0, t + dur); }
    if (dest) g.connect(dest);
    else if (at) g.connect(this.at(at[0], at[1], at[2] ?? 1.5));
    else { g.connect(this.master); if (reverb) g.connect(this.reverbSend); }
    s.start(t, offset, dur);
    return s;
  }

  // 배경음: 'title' | 'corridors' | null. 교차 페이드
  setBgm(name, force = false) {
    if (!this.ready) return;
    this.wantBgm = name;
    if (this.curBgm === name && !force) return;
    const c = this.ctx, t = c.currentTime;
    for (const [k, b] of Object.entries(this.bgm)) {
      if (k === name) continue;
      b.g.gain.setTargetAtTime(0, t, 1.2); b.s.stop(t + 6); delete this.bgm[k];
    }
    this.curBgm = name;
    if (!name || this.bgm[name] || !this.has('bgm_' + name)) return;
    const s = c.createBufferSource(); s.buffer = this.buf['bgm_' + name]; s.loop = true;
    const g = c.createGain(); g.gain.value = 0;
    g.gain.setTargetAtTime(BGM_LEVEL[name] ?? 0.5, t, 2.0);
    if (name === 'corridors') {
      // 원곡에 섞인 치직거리는 고음 노이즈를 걷어낸다
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1300; lp.Q.value = 0.5;
      const lp2 = c.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 1300; lp2.Q.value = 0.5;
      s.connect(lp).connect(lp2).connect(g);
    } else s.connect(g);
    g.connect(this.bgmBus); s.start(t);
    this.bgm[name] = { s, g };
    // 공포 레이어: 괴물이 가까울수록 커진다
    if (name === 'corridors' && !this.dread && this.has('bgm_dread')) {
      const ds = c.createBufferSource(); ds.buffer = this.buf.bgm_dread; ds.loop = true;
      const dg = c.createGain(); dg.gain.value = 0;
      ds.connect(dg).connect(this.bgmBus); ds.start(t);
      this.dread = { s: ds, g: dg };
    }
  }

  makeNoise(sec, kind) {
    const sr = this.ctx.sampleRate, n = Math.floor(sec * sr);
    const b = this.ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return b;
  }

  makeIR(sec, decay) {
    const sr = this.ctx.sampleRate, n = Math.floor(sec * sr);
    const b = this.ctx.createBuffer(2, n, sr);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c); let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        // 초기 반사 몇 개 + 감쇠 꼬리 (고역이 먼저 죽는다)
        lp += (Math.random() * 2 - 1 - lp) * (0.5 - 0.42 * Math.min(1, t / sec));
        let v = lp * Math.pow(1 - t / sec, decay);
        if (i === Math.floor(sr * (0.011 + c * 0.003)) || i === Math.floor(sr * 0.023) || i === Math.floor(sr * (0.037 + c * 0.004))) v += 0.5;
        d[i] = v;
      }
    }
    return b;
  }

  makeStep() {
    const sr = this.ctx.sampleRate, n = Math.floor(0.28 * sr);
    const b = this.ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
    const f0 = rnd(65, 95), scuffT = rnd(0.04, 0.08);
    let lp = 0, lp2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const w = Math.random() * 2 - 1;
      lp += (w - lp) * 0.22; lp2 += (lp - lp2) * 0.35; // 카펫이라 먹먹하게
      const env = Math.exp(-t * 32) * (1 - Math.exp(-t * 700));
      const thump = Math.sin(2 * Math.PI * (f0 - 40 * t) * t) * Math.exp(-t * 45) * 0.9;
      const scuff = lp2 * Math.exp(-Math.pow((t - scuffT) * 35, 2)) * 0.55;
      d[i] = lp2 * env * 1.3 + thump + scuff;
    }
    return b;
  }

  src(buf, loop = false) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = loop; if (loop) s.loopStart = 0; return s; }

  panner(ref = 1.5, roll = 1.2, hrtf = false) {
    const p = this.ctx.createPanner();
    // HRTF는 패너 하나당 비용이 커서 괴물 목소리에만 (모바일은 전부 equalpower)
    p.panningModel = hrtf && !this.mobile ? 'HRTF' : 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = 60;
    return p;
  }

  setPos(p, x, y, z) {
    const t = this.ctx.currentTime;
    if (p.positionX) { p.positionX.setTargetAtTime(x, t, 0.02); p.positionY.setTargetAtTime(y, t, 0.02); p.positionZ.setTargetAtTime(z, t, 0.02); }
    else p.setPosition(x, y, z);
  }

  startAmbience() {
    const c = this.ctx;
    const room = this.src(this.brownBuf, true);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260;
    const g = c.createGain(); g.gain.value = 0.05;
    room.connect(lp).connect(g).connect(this.master); room.start();
    // 건물의 낮은 진동
    const sub = c.createOscillator(); sub.frequency.value = 43;
    const sg = c.createGain(); sg.gain.value = 0.012;
    sub.connect(sg).connect(this.master); sub.start();
    // 전체 형광등 웅웅거림 (비방향)
    const hum = c.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 120;
    const hl = c.createBiquadFilter(); hl.type = 'lowpass'; hl.frequency.value = 600;
    this.globalHum = c.createGain(); this.globalHum.gain.value = 0.006;
    hum.connect(hl).connect(this.globalHum).connect(this.master); hum.start();
  }

  // 조명 풀 슬롯별 위치 사운드
  ensureHums(n) {
    while (this.hums.length < n) {
      const c = this.ctx;
      const osc = c.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 120 + rnd(-0.6, 0.6);
      const lp = c.createBiquadFilter(); lp.type = 'bandpass'; lp.frequency.value = rnd(380, 520); lp.Q.value = 1.2;
      const nz = this.src(this.noiseBuf, true); nz.playbackRate.value = rnd(0.9, 1.1);
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = rnd(2800, 4200); bp.Q.value = 9;
      const ng = c.createGain(); ng.gain.value = 0.25;
      const g = c.createGain(); g.gain.value = 0;
      const p = this.panner(0.8, 1.6);
      osc.connect(lp).connect(g);
      if (!this.mobile) { nz.connect(bp).connect(ng).connect(g); nz.start(rnd(0, 1)); }
      g.connect(p).connect(this.master);
      osc.start();
      this.hums.push({ g, p });
    }
  }

  updateHums(slots) {
    if (!this.ready) return;
    if (!this.due('hums')) return;
    const n = Math.min(slots.length, this.mobile ? 2 : 6);
    this.ensureHums(n);
    const t = this.ctx.currentTime;
    slots.forEach((s, i) => {
      if (i >= n) return;
      const h = this.hums[i];
      if (s.fixture) this.setPos(h.p, s.fixture.x, 2.4, s.fixture.z);
      const v = s.fixture ? s.fixture.level * s.fade : 0;
      h.g.gain.setTargetAtTime(v * 0.05, t, 0.03);
    });
  }

  updateListener(cam) {
    if (!this.ready || !this.due('listener')) return;
    const l = this.ctx.listener, t = this.ctx.currentTime;
    const p = cam.position;
    const f = { x: 0, y: 0, z: -1 }, u = { x: 0, y: 1, z: 0 };
    const e = cam.matrixWorld.elements;
    f.x = -e[8]; f.y = -e[9]; f.z = -e[10]; u.x = e[4]; u.y = e[5]; u.z = e[6];
    if (l.positionX) {
      const k = 0.03;
      l.positionX.setTargetAtTime(p.x, t, k); l.positionY.setTargetAtTime(p.y, t, k); l.positionZ.setTargetAtTime(p.z, t, k);
      l.forwardX.setTargetAtTime(f.x, t, k); l.forwardY.setTargetAtTime(f.y, t, k); l.forwardZ.setTargetAtTime(f.z, t, k);
      l.upX.setTargetAtTime(u.x, t, k); l.upY.setTargetAtTime(u.y, t, k); l.upZ.setTargetAtTime(u.z, t, k);
    } else { l.setPosition(p.x, p.y, p.z); l.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z); }
  }

  footstep(intensity, crouch) {
    if (!this.ready) return;
    if (this.has('step_0')) {
      // 같은 소리가 연달아 나오지 않게
      let i; do i = (Math.random() * 10) | 0; while (i === this.lastStep);
      this.lastStep = i;
      // 카펫 위 신발: 고음을 걷어 둔하게, 음량은 작게
      this.play('step_' + i, {
        gain: (0.16 + intensity * 0.32) * rnd(0.85, 1.05) * (1 - crouch * 0.6),
        rate: rnd(0.9, 1.0) * (1 - crouch * 0.08),
        lp: 1500 + intensity * 2200 - crouch * 500, hp: 70, dest: this.sfx,
      });
      return;
    }
    const c = this.ctx;
    const s = this.src(this.stepBufs[(Math.random() * this.stepBufs.length) | 0]);
    s.playbackRate.value = rnd(0.88, 1.08) * (1 - crouch * 0.15);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400 + intensity * 2600 - crouch * 600;
    const g = c.createGain(); g.gain.value = (0.12 + intensity * 0.42) * rnd(0.85, 1.1);
    s.connect(f).connect(g).connect(this.sfx); s.start();
  }

  // ----- 괴물 -----
  startMonsterVoice() {
    const c = this.ctx;
    this.mPan = this.panner(2.2, 1.1, true);
    this.mOcc = c.createBiquadFilter(); this.mOcc.type = 'lowpass'; this.mOcc.frequency.value = 3000;
    this.mGain = c.createGain(); this.mGain.gain.value = 0;
    this.mGain.connect(this.mOcc).connect(this.mPan).connect(this.master);
    const send = c.createGain(); send.gain.value = 0.5; this.mPan.connect(send).connect(this.reverbSend);
    // 존재감용 저음 (작게)
    for (const [f, a, type] of [[34, 0.22, 'sine'], [36.7, 0.18, 'sine'], [69, 0.1, 'triangle']]) {
      const o = c.createOscillator(); o.type = type; o.frequency.value = f;
      const g = c.createGain(); g.gain.value = a;
      o.connect(g).connect(this.mGain); o.start();
    }
    // 목 긁는 숨: 아주 느린 펄스(성대가 덜덜 떨리는 쇳소리) + 거친 바람 소리
    this.rVoice = c.createOscillator(); this.rVoice.type = 'sawtooth'; this.rVoice.frequency.value = 26;
    this.rattleG = c.createGain(); this.rattleG.gain.value = 0;
    const sh = c.createWaveShaper(); const cv = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = i / 128 - 1; cv[i] = Math.tanh(x * 2.5); }
    sh.curve = cv;
    for (const [f, q, a] of [[420, 5, 1], [1150, 6, 0.55], [2600, 8, 0.22]]) {
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
      const g = c.createGain(); g.gain.value = a;
      this.rVoice.connect(bp).connect(g).connect(sh);
    }
    sh.connect(this.rattleG).connect(this.mGain);
    this.rVoice.start();
    const nz = this.src(this.noiseBuf, true);
    const nb = c.createBiquadFilter(); nb.type = 'bandpass'; nb.frequency.value = 1700; nb.Q.value = 0.9;
    this.raspG = c.createGain(); this.raspG.gain.value = 0;
    nz.connect(nb).connect(this.raspG).connect(this.mGain); nz.start();
    this.breathT = 1; this.crackT = 1; this.creakT = 3; this.tickT = 2;
  }

  // 숨 한 번: 들이쉴 땐 거친 바람, 내쉴 땐 그르르르 떨리는 쇳소리
  monsterBreath(hard) {
    const c = this.ctx, t = c.currentTime;
    const dur = hard ? rnd(1.0, 1.4) : rnd(2.2, 3.2);
    const tin = dur * 0.38, tout = dur * 0.55;
    const r = this.raspG.gain, v = this.rattleG.gain, f = this.rVoice.frequency;
    r.cancelScheduledValues(t); v.cancelScheduledValues(t); f.cancelScheduledValues(t);
    r.setValueAtTime(r.value, t); r.linearRampToValueAtTime(hard ? 0.5 : 0.28, t + tin * 0.8); r.linearRampToValueAtTime(0.05, t + tin);
    r.linearRampToValueAtTime(hard ? 0.22 : 0.12, t + tin + 0.1); r.linearRampToValueAtTime(0, t + tin + tout);
    v.setValueAtTime(0, t + tin); v.linearRampToValueAtTime(hard ? 0.55 : 0.32, t + tin + 0.12); v.linearRampToValueAtTime(0, t + tin + tout);
    f.setValueAtTime(rnd(30, 38), t + tin); f.linearRampToValueAtTime(rnd(18, 24), t + tin + tout);
    return dur + rnd(0.1, hard ? 0.3 : 1.5);
  }

  // 관절이 꺾이는 딱 소리 (n번 연달아)
  crack(n, dest, gain = 1) {
    const c = this.ctx; let t = c.currentTime;
    for (let k = 0; k < n; k++) {
      const s = this.src(this.noiseBuf);
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = rnd(900, 3400); bp.Q.value = rnd(4, 9);
      const g = c.createGain(); const d = rnd(0.006, 0.016);
      g.gain.setValueAtTime(gain * rnd(0.9, 2.2), t); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.03);
      s.connect(bp).connect(g).connect(dest); s.start(t, rnd(0, 2.5)); s.stop(t + d + 0.04);
      // 가끔 묵직한 뼈 울림
      if (Math.random() < 0.35) {
        const o = c.createOscillator(); o.frequency.setValueAtTime(rnd(140, 260), t); o.frequency.exponentialRampToValueAtTime(60, t + 0.05);
        const og = c.createGain(); og.gain.setValueAtTime(gain * 0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
        o.connect(og).connect(dest); o.start(t); o.stop(t + 0.08);
      }
      t += rnd(0.018, 0.09);
    }
  }

  // 긴 손가락 끝이 표면을 타다닥 두드림
  ticks(n, dest) {
    const c = this.ctx; let t = c.currentTime;
    for (let k = 0; k < n; k++) {
      const s = this.src(this.noiseBuf);
      const hp = c.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = rnd(2500, 4200); hp.Q.value = 3;
      const g = c.createGain(); g.gain.setValueAtTime(rnd(0.25, 0.5), t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.02);
      s.connect(hp).connect(g).connect(dest); s.start(t, rnd(0, 2.5)); s.stop(t + 0.03);
      t += rnd(0.03, 0.07);
    }
  }

  updateMonster(dt, pos, speed, occluded, state, dist) {
    if (!this.ready) return;
    this.mAcc = (this.mAcc ?? 0) + dt;
    if (!this.due('monster')) return;
    dt = this.mAcc; this.mAcc = 0;
    const t = this.ctx.currentTime;
    this.setPos(this.mPan, pos.x, 1.3, pos.z);
    const moving = Math.min(1, speed / 2);
    const hunting = state === 'hunt' || state === 'chase';
    const base = state === 'dormant' ? 0.3 : 0.6 + moving * 0.4 + (hunting ? 0.25 : 0);
    this.mGain.gain.setTargetAtTime(base * 0.9, t, 0.3);
    this.mOcc.frequency.setTargetAtTime(occluded ? 420 : 5200, t, 0.15);
    // 숨
    this.breathT -= dt;
    if (this.breathT <= 0) this.breathT = this.monsterBreath(hunting && moving > 0.3);
    // 관절 꺾임: 움직일수록 잦다
    this.crackT -= dt * (0.35 + moving * 2.6 + (hunting ? 0.6 : 0));
    if (this.crackT <= 0) { this.crackT = rnd(0.4, 1.2); this.crack(1 + ((Math.random() * (moving > 0.3 ? 4 : 2)) | 0), this.mGain, 0.9); }
    // 삐걱이는 관절
    this.creakT -= dt * (0.25 + moving);
    if (this.creakT <= 0 && this.has('creak_1')) {
      this.creakT = rnd(2.5, 6);
      this.play(Math.random() < 0.5 ? 'creak_1' : 'creak_2', { dest: this.mGain, gain: rnd(0.9, 1.5), rate: rnd(0.35, 0.6), lp: 2600, hp: 180, dur: rnd(0.5, 1.1), offset: rnd(0, 0.2) });
    }
    // 손끝 두드림 (가만히 있을 때 더 자주: 기다리는 듯)
    this.tickT -= dt * (state === 'dormant' ? 0.6 : 0.3 + moving * 0.8);
    if (this.tickT <= 0) { this.tickT = rnd(1.2, 3.5); this.ticks(3 + ((Math.random() * 5) | 0), this.mGain); }
  }

  // ----- 공포 레이어 -----
  startFear() {
    const c = this.ctx;
    this.fearG = c.createGain(); this.fearG.gain.value = 0; this.fearG.connect(this.master);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700; lp.connect(this.fearG);
    this.fearLP = lp;
    for (const f of this.mobile ? [49, 51.8, 73.4] : [49, 51.8, 73.4, 77.9, 146.8 * 1.03]) {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
      const g = c.createGain(); g.gain.value = 0.05; o.connect(g).connect(lp); o.start();
    }
    const tin = c.createOscillator(); tin.frequency.value = 3950;
    this.tinG = c.createGain(); this.tinG.gain.value = 0; tin.connect(this.tinG).connect(this.master); tin.start();
  }

  updateFear(fear, exertion, now) {
    if (!this.ready || !this.due('fear')) return;
    const c = this.ctx, t = c.currentTime;
    this.fearG.gain.setTargetAtTime(Math.pow(fear, 1.6) * 0.6, t, 0.4);
    if (this.dread) this.dread.g.gain.setTargetAtTime(Math.pow(fear, 1.2) * DREAD_MAX, t, 0.8);
    const corr = this.bgm.corridors; if (corr) corr.g.gain.setTargetAtTime(BGM_LEVEL.corridors * (1 - fear * 0.6), t, 0.8);
    this.fearLP.frequency.setTargetAtTime(300 + fear * 1600, t, 0.4);
    this.tinG.gain.setTargetAtTime(fear > 0.82 ? (fear - 0.82) * 0.03 : 0, t, 0.3);
    this.globalHum.gain.setTargetAtTime(0.006 * (1 - fear * 0.7), t, 0.5);
    // 심장
    const bpm = 62 + fear * 88 + exertion * 40;
    if (t >= this.nextBeat) {
      const amp = Math.max(0, fear - 0.15) * 1.1 + exertion * 0.25;
      if (amp > 0.02) { this.thump(t, amp); this.thump(t + 0.24 * 60 / bpm, amp * 0.65); }
      this.lastBeat = now;
      this.nextBeat = t + 60 / bpm;
    }
    // 호흡
    if (t >= this.nextBreath) {
      const rate = 0.25 + exertion * 0.5 + fear * 0.25;
      const dur = 1 / rate;
      const vol = 0.015 + exertion * 0.22 + fear * 0.07;
      this.breath(t, dur * 0.42, vol, true, fear);
      this.breath(t + dur * 0.48, dur * 0.45, vol * 1.1, false, fear);
      this.nextBreath = t + dur;
    }
  }

  thump(t, amp) {
    const c = this.ctx;
    const o = c.createOscillator(); o.frequency.setValueAtTime(62, t); o.frequency.exponentialRampToValueAtTime(34, t + 0.14);
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp * 0.9, t + 0.012); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.25);
  }

  breath(t, dur, vol, inhale, fear) {
    const c = this.ctx;
    const s = this.src(this.noiseBuf); s.playbackRate.value = rnd(0.9, 1.1);
    const f1 = c.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = inhale ? rnd(1300, 1700) : rnd(650, 900); f1.Q.value = 0.9;
    const f2 = c.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = inhale ? 4000 : 2400;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + dur * (inhale ? 0.55 : 0.2));
    if (fear > 0.5) { for (let k = 1; k < 5; k++) g.gain.setValueAtTime(vol * rnd(0.4, 1), t + dur * (0.2 + k * 0.12)); }
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    s.connect(f1).connect(f2).connect(g).connect(this.master);
    s.start(t, rnd(0, 2)); s.stop(t + dur + 0.05);
  }

  // ----- 단발 효과음 -----
  at(x, z, y = 1.5, life = 15) {
    const p = this.panner(1.2, 1.3); this.setPos(p, x, y, z); p.connect(this.master); p.connect(this.reverbSend);
    setTimeout(() => { try { p.disconnect(); } catch {} }, life * 1000);
    return p;
  }

  // 탭/클릭마다 컨텍스트를 깨운다 (iOS 'interrupted', 백그라운드 복귀 등)
  wake() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }

  pop(x, z) {
    if (!this.ready) return;
    this.play('zap', { at: [x, z, 2.4], gain: 0.18, lp: 3500, offset: rnd(0, 4.5), dur: rnd(0.06, 0.18), hp: 1500 });
    const c = this.ctx, t = c.currentTime, out = this.at(x, z, 2.4);
    const s = this.src(this.noiseBuf);
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1800;
    const g = c.createGain(); g.gain.setValueAtTime(0.15, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    s.connect(hp).connect(g).connect(out); s.start(t, rnd(0, 2)); s.stop(t + 0.07);
    const o = c.createOscillator(); o.type = 'square'; o.frequency.value = 120;
    const og = c.createGain(); og.gain.setValueAtTime(0.08, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    o.connect(og).connect(out); o.start(t); o.stop(t + 0.13);
  }

  // 괴물 손이 바닥·벽을 짚는 소리: 손바닥 치는 둔탁한 탁
  handTap(x, z, y, distToPlayer) {
    if (!this.ready || distToPlayer > 16 || !this.has('step_0')) return;
    const near = 1 - distToPlayer / 16;
    this.play('step_' + ((Math.random() * 10) | 0), {
      at: [x, z, y], gain: (0.5 + Math.random() * 0.4) * (0.4 + near * 0.8),
      rate: 0.55 + Math.random() * 0.25, lp: 1400 + near * 1600,
    });
  }

  // 출구 쪽에서 들리는 엘리베이터 기계음 (방향 단서)
  beacon(x, z) {
    this.stopBeacon();
    if (!this.ready || !this.has('motor')) return;
    const c = this.ctx;
    const p = this.panner(2.5, 1.2); this.setPos(p, x, 2, z);
    const s = this.src(this.buf.motor, true); s.playbackRate.value = 0.38;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
    const g = c.createGain(); g.gain.value = 0; g.gain.setTargetAtTime(0.55, c.currentTime, 1.5);
    s.connect(lp).connect(g).connect(p); p.connect(this.master); p.connect(this.reverbSend);
    s.start();
    this.beaconNode = { s, g, p };
  }

  stopBeacon() {
    const b = this.beaconNode; if (!b) return;
    this.beaconNode = null;
    const t = this.ctx.currentTime;
    b.g.gain.setTargetAtTime(0, t, 0.3); b.s.stop(t + 1.5);
    setTimeout(() => { try { b.p.disconnect(); } catch {} }, 2000);
  }

  stinger() {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 4.5);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(3000, t); lp.frequency.exponentialRampToValueAtTime(200, t + 4);
    g.connect(lp).connect(this.master); lp.connect(this.reverbSend);
    for (const f of [55, 58.3, 82.4, 87.3, 116.5, 233 * 1.02, 1760 * 1.01, 1864]) {
      const o = c.createOscillator(); o.type = f > 1000 ? 'sine' : 'sawtooth'; o.frequency.value = f;
      o.frequency.linearRampToValueAtTime(f * 0.97, t + 4);
      const og = c.createGain(); og.gain.value = f > 1000 ? 0.04 : 0.1;
      o.connect(og).connect(g); o.start(t); o.stop(t + 4.6);
    }
    const s = this.src(this.noiseBuf);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.setValueAtTime(5000, t); bp.frequency.exponentialRampToValueAtTime(300, t + 1.2); bp.Q.value = 2;
    const sg = c.createGain(); sg.gain.setValueAtTime(0.5, t); sg.gain.exponentialRampToValueAtTime(0.001, t + 1.3);
    s.connect(bp).connect(sg).connect(this.master); s.start(t); s.stop(t + 1.4);
  }

  reverse(x, z) {
    if (!this.ready) return;
    // 몸을 뒤집을 때: 뼈가 연달아 우드득 꺾이고 관절이 길게 삐걱인다
    const out = this.at(x, z, 1.0);
    this.crack(9, out, 1.4);
    setTimeout(() => this.ready && this.crack(6, out, 1.1), 450);
    this.play('creak_2', { at: [x, z, 1.2], gain: 1.6, rate: 0.3, lp: 2200, dur: 1.4 });
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.frequency.setValueAtTime(90, t + 0.2); o.frequency.exponentialRampToValueAtTime(35, t + 0.6);
    const g = c.createGain(); g.gain.setValueAtTime(0, t + 0.2); g.gain.linearRampToValueAtTime(0.9, t + 0.22); g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    o.connect(g).connect(out); o.start(t + 0.2); o.stop(t + 0.75);
  }


  door(x, z, open) {
    if (!this.ready) return;
    if (this.has('door_open_1')) {
      if (open) { this.play(Math.random() < 0.5 ? 'door_open_1' : 'door_open_2', { at: [x, z, 1.2], gain: 1.4, rate: rnd(0.85, 0.95) }); this.play('creak_' + (1 + (Math.random() * 2 | 0)), { at: [x, z, 1.8], gain: 1.2, rate: rnd(0.7, 0.85) }); }
      else this.play(Math.random() < 0.5 ? 'door_close_1' : 'door_close_2', { at: [x, z, 1.2], gain: 1.6, rate: rnd(0.85, 0.95) });
      return;
    }
    const c = this.ctx, t = c.currentTime, out = this.at(x, z, 1.2);
    const o = c.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(rnd(95, 120), t);
    for (let k = 1; k < 8; k++) o.frequency.linearRampToValueAtTime(rnd(80, 170), t + k * 0.08);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 5;
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.18, t + 0.08); g.gain.linearRampToValueAtTime(0, t + 0.65);
    o.connect(bp).connect(g).connect(out); o.start(t); o.stop(t + 0.7);
    if (!open) {
      const th = c.createOscillator(); th.frequency.setValueAtTime(90, t + 0.45); th.frequency.exponentialRampToValueAtTime(40, t + 0.6);
      const tg = c.createGain(); tg.gain.setValueAtTime(0, t + 0.45); tg.gain.linearRampToValueAtTime(0.7, t + 0.46); tg.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
      th.connect(tg).connect(out); th.start(t + 0.45); th.stop(t + 0.75);
    }
  }

  pickup() {
    if (!this.ready) return;
    this.play('latch', { gain: 1.3, rate: 0.95, dest: this.sfx });
    const c = this.ctx, t = c.currentTime;
    for (const [f, a, d] of [[1240, 0.08, 0.5], [1873, 0.05, 0.35], [2950, 0.03, 0.2], [620, 0.05, 0.15]]) {
      const o = c.createOscillator(); o.frequency.value = f * rnd(0.99, 1.01);
      const g = c.createGain(); g.gain.setValueAtTime(a, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(this.sfx); o.start(t); o.stop(t + d);
    }
  }

  toggle() { if (!this.play('click', { gain: 0.9, rate: rnd(0.95, 1.05), dest: this.sfx })) this.clunk(); }

  clunk() {
    if (!this.ready) return;
    if (this.play('clunk', { gain: 1.2, rate: 0.85, dest: this.sfx })) { this.play('latch', { gain: 0.8, rate: 0.8, dest: this.sfx }); return; }
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    const g = c.createGain(); g.gain.setValueAtTime(0.6, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.connect(g).connect(this.sfx); o.start(t); o.stop(t + 0.3);
  }

  powerUp(x, z) {
    if (!this.ready) return;
    this.play('power', { gain: 1.0, rate: 0.6 });
    if (this.has('motor')) {
      const s = this.play('motor', { at: [x, z, 2], gain: 0.9, rate: 0.55 });
      if (s) { s.loop = true; s.stop(this.ctx.currentTime + 13.5); }
    }
    const c = this.ctx, t = c.currentTime, out = this.at(x, z, 2);
    const o = c.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(30, t); o.frequency.exponentialRampToValueAtTime(120, t + 3);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5, t + 2.5); g.gain.linearRampToValueAtTime(0.15, t + 6);
    o.connect(lp).connect(g).connect(out); o.start(t); o.stop(t + 14);
    // 멀리서 케이블 감기는 소리
    const s = this.src(this.brownBuf, true); const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 180; bp.Q.value = 3;
    const sg = c.createGain(); sg.gain.setValueAtTime(0, t + 2); sg.gain.linearRampToValueAtTime(0.6, t + 4); sg.gain.setValueAtTime(0.6, t + 12); sg.gain.linearRampToValueAtTime(0, t + 13.5);
    s.connect(bp).connect(sg).connect(out); s.start(t); s.stop(t + 14);
  }

  ding(x, z) {
    if (!this.ready) return;
    if (this.has('bell')) {
      this.play('bell', { at: [x, z, 2.2], gain: 2.2, rate: 0.93 });
      setTimeout(() => this.play('bell', { at: [x, z, 2.2], gain: 1.8, rate: 0.78 }), 420);
      this.play('motor', { at: [x, z, 1.2], gain: 0.5, rate: 0.4, offset: 1, dur: 2.8, lp: 600 });
      return;
    }
    const c = this.ctx, t = c.currentTime, out = this.at(x, z, 2.2);
    [[1318.5 * 0.985, 0], [1046.5 * 1.012, 0.42]].forEach(([f, dt]) => {
      for (const [m, a] of [[1, 0.25], [2.76, 0.05], [5.4, 0.02]]) {
        const o = c.createOscillator(); o.frequency.value = f * m;
        const g = c.createGain(); g.gain.setValueAtTime(a, t + dt); g.gain.exponentialRampToValueAtTime(0.0001, t + dt + 2.2);
        o.connect(g).connect(out); o.start(t + dt); o.stop(t + dt + 2.3);
      }
    });
    const s = this.src(this.brownBuf); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400;
    const g = c.createGain(); g.gain.setValueAtTime(0, t + 1); g.gain.linearRampToValueAtTime(1.0, t + 1.5); g.gain.linearRampToValueAtTime(0, t + 3.8);
    s.connect(lp).connect(g).connect(out); s.start(t + 1); s.stop(t + 4);
  }

  // ----- 점프스케어 -----
  // 잡히는 순간: 세상 소리를 전부 끊고, 별도 버스로 공포음만 낸다
  scareStart() {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    this.stopBeacon();
    this.setBgm(null);
    if (this.dread) this.dread.g.gain.setTargetAtTime(0, t, 0.02);
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.master.gain.value, t);
    this.master.gain.linearRampToValueAtTime(0, t + 0.04);
    // 마스터를 우회하는 버스 (리미터는 거친다)
    if (!this.scareBus) {
      this.scareBus = c.createGain();
      this.scareBus.connect(this.limiterIn);
    }
    this.muffle.frequency.cancelScheduledValues(t); this.muffle.frequency.setValueAtTime(20000, t);
    this.scareBus.gain.cancelScheduledValues(t);
    this.scareBus.gain.setValueAtTime(this.volume, t);
    this.scareNodes = [];
    // 아주 낮은 웅웅거림 (서서히)
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.35, t + 2.5);
    g.connect(this.scareBus);
    for (const [f, type, a] of [[41, 'sine', 0.6], [43.3, 'sine', 0.5], [82, 'triangle', 0.25], [123.5, 'triangle', 0.12]]) {
      const o = c.createOscillator(); o.type = type; o.frequency.value = f;
      const og = c.createGain(); og.gain.value = a; o.connect(og).connect(g); o.start(t);
      this.scareNodes.push(o);
    }
    // 이명: 응시하는 동안 서서히 커진다
    const tin = c.createOscillator(); tin.frequency.value = 3700;
    const tg = c.createGain(); tg.gain.setValueAtTime(0, t); tg.gain.linearRampToValueAtTime(0.0, t + 3.2); tg.gain.linearRampToValueAtTime(0.045, t + 6.3);
    tin.connect(tg).connect(this.scareBus); tin.start(t);
    this.scareNodes.push(tin);
    this.scareDrone = g; this.scareTin = tg;
  }

  // 눈꺼풀이 떨어지는 젖은 소리
  scareOpen() {
    if (!this.ready || !this.scareBus) return;
    this.crack(3, this.scareBus, 0.6);
  }

  // 동공이 번지는 순간: 모든 소리가 뚝 끊긴다
  scareSilence() {
    if (!this.ready || !this.scareBus) return;
    const t = this.ctx.currentTime;
    this.scareDrone.gain.cancelScheduledValues(t); this.scareDrone.gain.setTargetAtTime(0, t, 0.02);
    this.scareTin.gain.cancelScheduledValues(t); this.scareTin.gain.setTargetAtTime(0, t, 0.02);
  }

  // 비명
  scareHit() {
    if (!this.ready || !this.scareBus) return;
    const c = this.ctx, t = c.currentTime, out = this.scareBus;
    this.scareDrone.gain.cancelScheduledValues(t); this.scareDrone.gain.setValueAtTime(0, t);
    this.scareTin.gain.cancelScheduledValues(t); this.scareTin.gain.setValueAtTime(0, t);
    const real = this.has('scream');
    if (real) {
      // 녹음된 비명 (앞 무음·끝 잡음은 잘라 둠)
      this.play('scream', { dest: out, gain: 1.0 });
    } else {
    // (음원이 없을 때) 찢어지는 비명: 어긋난 톱니파 + 빠른 떨림 + 왜곡
    const shaper = c.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 4); }
    shaper.curve = curve;
    const sg = c.createGain(); sg.gain.setValueAtTime(0, t); sg.gain.linearRampToValueAtTime(0.85, t + 0.005); sg.gain.setTargetAtTime(0, t + 0.55, 0.22);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(2600, t); bp.frequency.exponentialRampToValueAtTime(700, t + 1.2);
    shaper.connect(bp).connect(sg).connect(out);
    const vib = c.createOscillator(); vib.frequency.value = 23;
    const vg = c.createGain(); vg.gain.value = 40; vib.connect(vg);
    for (const f of [310, 347, 466, 523, 699, 937]) {
      const o = c.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 1.35, t); o.frequency.exponentialRampToValueAtTime(f * 0.7, t + 1.4);
      vg.connect(o.frequency);
      const og = c.createGain(); og.gain.value = 0.22; o.connect(og).connect(shaper);
      o.start(t); o.stop(t + 1.8);
    }
    vib.start(t); vib.stop(t + 1.8);
    // 노이즈 파열
    const n = this.src(this.noiseBuf); const nf = c.createBiquadFilter(); nf.type = 'lowpass';
    nf.frequency.setValueAtTime(9000, t); nf.frequency.exponentialRampToValueAtTime(400, t + 0.8);
    const ng = c.createGain(); ng.gain.setValueAtTime(1.2, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
    n.connect(nf).connect(ng).connect(out); n.start(t); n.stop(t + 1);
    }
    // 저음 충격
    const k = c.createOscillator(); k.frequency.setValueAtTime(95, t); k.frequency.exponentialRampToValueAtTime(28, t + 0.6);
    const kg = c.createGain(); kg.gain.setValueAtTime(1.4, t); kg.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
    k.connect(kg).connect(out); k.start(t); k.stop(t + 1.2);
    this.play('boom', { dest: out, gain: real ? 0.9 : 1.3, rate: 0.85 });
    // 그 뒤로는 침묵
    out.gain.setTargetAtTime(0, t + (real ? 2.0 : 1.4), 0.3);
    for (const o of this.scareNodes) o.stop(t + 3);
    this.scareNodes = [];
  }

  scareEnd() {
    if (!this.scareBus) return;
    const t = this.ctx.currentTime;
    this.scareBus.gain.cancelScheduledValues(t); this.scareBus.gain.setTargetAtTime(0, t, 0.05);
    for (const o of this.scareNodes || []) try { o.stop(t + 0.2); } catch {}
    this.scareNodes = [];
  }

  death() {
    if (!this.ready) return;
    this.stopBeacon();
    this.play('boom', { gain: 1.6, rate: 0.7, reverb: true });
    this.setBgm(null);
    if (this.dread) this.dread.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3);
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(22, t + 2.5);
    const g = c.createGain(); g.gain.setValueAtTime(1.2, t); g.gain.exponentialRampToValueAtTime(0.001, t + 3);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + 3);
    const s = this.src(this.brownBuf); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(2000, t); lp.frequency.exponentialRampToValueAtTime(60, t + 2.5);
    const sg = c.createGain(); sg.gain.setValueAtTime(3, t); sg.gain.exponentialRampToValueAtTime(0.001, t + 2.8);
    s.connect(lp).connect(sg).connect(this.master); s.start(t); s.stop(t + 3);
    this.muffle.frequency.setTargetAtTime(180, t + 0.3, 0.6);
    this.master.gain.setTargetAtTime(0, t + 1.5, 0.8);
  }

  resetMix() {
    if (!this.ready) return;
    this.scareEnd();
    const t = this.ctx.currentTime;
    this.muffle.frequency.cancelScheduledValues(t); this.master.gain.cancelScheduledValues(t);
    this.muffle.frequency.setTargetAtTime(20000, t, 0.1);
    this.master.gain.setTargetAtTime(this.volume, t, 0.3);
  }

  setPaused(p) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.muffle.frequency.setTargetAtTime(p ? 500 : 20000, t, 0.15);
    this.master.gain.setTargetAtTime(this.volume * (p ? 0.4 : 1), t, 0.15);
  }

  fadeOut(sec) { if (this.ready) this.master.gain.setTargetAtTime(0, this.ctx.currentTime, sec / 3); }
}
