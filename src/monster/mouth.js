// 괴물의 입: 사람 입 사진을 흑백으로 오려, 머리 곡면에 감싸 붙이고 비틀어 놓는다.
// 큰 눈(왼쪽 위) 쪽으로 입꼬리가 끌려 올라가고, 작은 눈 쪽은 처진다. 바깥 입술은 반타블랙으로 녹아든다.
import * as THREE from 'three';

const loader = new THREE.TextureLoader();
const cache = {};
export function mouthTexture(name) {
  if (!cache[name]) {
    const t = loader.load(new URL(`tex/mouth_${name}.png`, document.baseURI).href);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    cache[name] = t;
  }
  return cache[name];
}

// 이미지 비율 (가로/세로)
export const MOUTH_ASPECT = { smile: 512 / 226, open: 354 / 269, scream: 319 / 360 };

const vert = /* glsl */`
  uniform float uW, uH, uTime, uSkew, uLift, uLeftStretch, uTwitch;
  uniform vec2 uCenter;
  varying vec2 vUv;
  varying vec3 vViewNrm;
  #include <fog_pars_vertex>
  void main(){
    vUv = uv;
    vec2 q = position.xy;                 // -0.5..0.5
    float x = q.x * uW, y = q.y * uH;
    // 왼쪽(큰 눈 쪽)은 더 늘어나고, 오른쪽은 오그라든다
    x *= x < 0.0 ? uLeftStretch : (2.0 - uLeftStretch);
    // 비스듬한 기울기 + 큰 눈 쪽 입꼬리를 끌어올린다
    float side = clamp(-q.x * 2.0, 0.0, 1.0);
    y += -uSkew * x + uLift * side * side * (0.6 + 0.4 * abs(q.y * 2.0));
    // 작은 눈 쪽 입꼬리는 처진다
    float rside = clamp(q.x * 2.0, 0.0, 1.0);
    y -= uLift * 0.35 * rside * rside;
    // 살아 있는 꿈틀거림, 가끔 왼쪽 입꼬리가 씰룩
    y += 0.004 * sin(uTime * 1.7 + q.x * 11.0) + uTwitch * 0.03 * side * side;
    x += 0.003 * sin(uTime * 1.3 + q.y * 9.0);
    vec2 p = uCenter + vec2(x, y);
    // 머리(타원체 0.4 x 0.448 x 0.488) 표면에 감싼다
    float e = 1.0 - (p.x * p.x) / 0.16 - (p.y * p.y) / 0.2007;
    float z = 0.488 * sqrt(max(e, 0.02)) + 0.03;
    vec3 pos = vec3(p, z);
    vec3 nrm = normalize(vec3(p.x / 0.16, p.y / 0.2007, z / 0.238));
    vViewNrm = normalize(normalMatrix * nrm);
    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;

const frag = /* glsl */`
  uniform sampler2D map;
  uniform float uEnv, uGlow, uBright;
  uniform vec3 uUpView;
  varying vec2 vUv;
  varying vec3 vViewNrm;
  #include <fog_pars_fragment>
  void main(){
    vec4 c = texture2D(map, vUv);
    if (c.a < 0.04) discard;
    float g = c.r;
    // 바깥 입술은 검은 살갗으로 녹아든다 (오려 붙인 테두리가 보이지 않게)
    vec2 d = (vUv - 0.5) * 2.0;
    float ell = length(d * vec2(1.0, 1.08));
    float melt = smoothstep(0.62, 1.0, ell);
    // 밝은 것(이)은 덜 녹고, 입술은 많이 녹는다
    float teeth = smoothstep(0.55, 0.85, g);
    g *= 1.0 - melt * mix(0.8, 0.4, teeth);
    // 입술 쪽은 한 톤 더 어둡게: 이만 하얗게 떠 보이도록
    g = mix(g * 0.75, g, teeth);
    // 눈과 같은 빛: 주변광 + 위쪽에서 감싸는 빛 + 약한 자체 발광
    float wrap = dot(normalize(vViewNrm), normalize(uUpView)) * 0.5 + 0.5;
    float lit = 0.12 + uEnv * 0.8 * wrap + uGlow;
    vec3 col = vec3(g * lit * uBright);
    float a = c.a * (1.0 - smoothstep(0.8, 1.02, ell) * (1.0 - teeth));
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
    #include <fog_fragment>
  }`;

/**
 * @param width 입 폭 (머리 로컬 단위)
 * @param opts center: 머리 로컬 [x,y], skew/lift/leftStretch: 비틀림, fog, glow
 */
export function makeMouth(width, name, opts = {}) {
  const { center = [0.0, -0.2], skew = 0.34, lift = 0.08, leftStretch = 1.18, fog = true, glow = 0.5, bright = 1.0 } = opts;
  const geo = new THREE.PlaneGeometry(1, 1, 28, 12);
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      map: { value: null },
      uW: { value: width }, uH: { value: width / MOUTH_ASPECT[name] },
      uCenter: { value: new THREE.Vector2(center[0], center[1]) },
      uTime: { value: 0 }, uSkew: { value: skew }, uLift: { value: lift }, uLeftStretch: { value: leftStretch }, uTwitch: { value: 0 },
      uEnv: { value: 0.5 }, uGlow: { value: glow }, uBright: { value: bright },
      uUpView: { value: new THREE.Vector3(0, 1, 0) },
    }]),
    vertexShader: vert, fragmentShader: frag,
    transparent: true, depthWrite: false, fog,
  });
  mat.uniforms.map.value = mouthTexture(name);
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 2;
  m.userData = { width, name, twitchT: 2 + Math.random() * 4, twitch: 0 };
  return m;
}

// 표정 바꾸기: 폭은 유지, 높이는 사진 비율대로
export function setMouth(m, name) {
  if (m.userData.name === name) return;
  m.userData.name = name;
  const u = m.material.uniforms;
  u.map.value = mouthTexture(name);
  u.uH.value = m.userData.width / MOUTH_ASPECT[name];
}

// 매 프레임: 꿈틀거림, 씰룩임, 빛
export function updateMouth(m, dt, t, env, upView) {
  const u = m.material.uniforms, d = m.userData;
  u.uTime.value = t;
  d.twitchT -= dt;
  if (d.twitchT <= 0) { d.twitchT = 1.5 + Math.random() * 5; d.twitch = 1; }
  d.twitch = Math.max(0, d.twitch - dt * 5);
  u.uTwitch.value = Math.sin(d.twitch * Math.PI);
  if (env !== undefined) u.uEnv.value = env;
  if (upView) u.uUpView.value.copy(upView);
}
