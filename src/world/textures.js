// 절차적 PBR 텍스처를 GPU에서 굽는다. (알베도+높이, 거칠기, 노멀)
import * as THREE from 'three';
import { PERIODIC_NOISE } from './glsl.js';

const VERT = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const SURFACES = {
  // 벽지: 가로 2.4m, 세로 2.5m
  wallpaper: /* glsl */`
  void surface(vec2 uv, out vec3 col, out float h, out float r){
    vec2 m = vec2(uv.x*2.4, uv.y*2.5);
    float strip = uv.x*4.0;
    float sx = fract(strip), sid = mod(floor(strip), 4.0);
    float grain = pfbm(uv*vec2(260.,270.), vec2(260.,270.), 4);
    float fiber = pfbm(uv*vec2(1100.,90.), vec2(1100.,90.), 2);
    float ps = fract(sx*9.0);
    float band = smoothstep(0.0,0.05,ps)*smoothstep(0.40,0.35,ps);
    float thin = smoothstep(0.46,0.475,ps)*smoothstep(0.515,0.5,ps);
    // 다이아몬드 무늬 (인쇄 어긋남 포함)
    vec2 mc = vec2(sx*9.0 + 0.5, m.y*11.0);
    float row = floor(mc.y);
    vec2 cell = vec2(fract(mc.x + 0.5*mod(row,2.0)) - 0.5, fract(mc.y) - 0.5);
    float dia = abs(cell.x)*1.7 + abs(cell.y);
    float motif = smoothstep(0.23,0.20,dia) * (1.0 - smoothstep(0.15,0.12,dia)*0.65);
    float dot2 = smoothstep(0.06,0.03,length(cell*vec2(1.7,1.0)));
    vec3 base = vec3(0.79,0.71,0.45);
    col = base;
    col = mix(col, vec3(0.84,0.77,0.52), band*0.55);
    col = mix(col, vec3(0.62,0.53,0.31), thin*0.5);
    col = mix(col, vec3(0.70,0.60,0.36), motif*0.38);
    col = mix(col, vec3(0.66,0.56,0.33), dot2*0.4);
    col *= 0.97 + 0.05*hash12(vec2(sid, 3.0));          // 롤마다 바랜 정도 차이
    col *= 1.0 + grain*0.035 + fiber*0.02;
    // 이음매
    float ds = min(sx, 1.0-sx)*0.6;
    float seam = 1.0 - smoothstep(0.0, 0.0016, ds);
    float seamDirt = 1.0 - smoothstep(0.0, 0.006, ds);
    // 위쪽 이음매가 들뜸
    float peelN = pnoise(vec2(uv.y*18.0, floor(strip+0.5)*3.7), vec2(45.0, 64.0));
    float peel = (1.0 - smoothstep(0.004, 0.018, ds)) * smoothstep(1.75, 2.3, m.y) * smoothstep(0.05, 0.35, peelN) * step(0.4, hash12(vec2(floor(strip+0.5), 9.0)));
    col = mix(col, col*0.62, seamDirt*0.55);
    col = mix(col, vec3(0.86,0.83,0.74), peel*0.6);
    // 하단 때, 상단 누렇게 바램, 문질린 자국
    float gn = pfbm(uv*vec2(14.,6.), vec2(14.,6.), 5);
    float grime = (1.0 - smoothstep(0.0, 0.42 + gn*0.2, m.y));
    col *= mix(vec3(1.0), vec3(0.62,0.54,0.40), grime*(0.65+0.35*gn));
    col *= mix(vec3(1.0), vec3(0.93,0.86,0.68), smoothstep(1.6, 2.5, m.y)*0.8);
    float scuff = smoothstep(0.55, 0.95, pnoise(vec2(uv.x*60.0, m.y*2.0), vec2(60.0, 5.0)) * 0.5 + 0.5) * smoothstep(0.7, 0.85, m.y) * (1.0 - smoothstep(1.05, 1.2, m.y));
    col *= 1.0 - scuff*0.18;
    // 작은 얼룩 점
    vec3 wd = pworley(uv*vec2(18.0, 19.0), vec2(18.0, 19.0));
    float spot = (1.0 - smoothstep(0.03, 0.09, wd.x)) * step(0.82, wd.z);
    col = mix(col, vec3(0.45,0.36,0.20), spot*0.55);
    // 높이
    float bubble = smoothstep(0.35, 0.7, pfbm(uv*vec2(5.0,5.0), vec2(5.0,5.0), 3));
    h = 0.5 + grain*0.10 + fiber*0.05 + band*0.035 + motif*0.05 + bubble*0.12 - seam*0.05 + peel*0.35;
    r = 0.80 + grain*0.05 + grime*0.1 - band*0.07 + spot*0.05;
  }`,

  // 카펫: 1.6m
  carpet: /* glsl */`
  void surface(vec2 uv, out vec3 col, out float h, out float r){
    vec3 w = pworley(uv*240.0, vec2(240.0));
    float loop = 1.0 - smoothstep(0.0, 0.75, w.x);
    float edge = smoothstep(0.0, 0.12, w.y - w.x);
    float fib = pfbm(uv*1024.0, vec2(1024.0), 2);
    float mottle = pfbm(uv*5.0, vec2(5.0), 5);
    float rowv = 0.5 + 0.5*sin(uv.y*240.0*6.2831853);
    vec3 base = vec3(0.47,0.41,0.25);
    col = base * (0.82 + 0.22*mottle + 0.10*(w.z-0.5));
    col = mix(col, vec3(0.42,0.39,0.27), smoothstep(0.2, 0.7, pfbm(uv*11.0+3.0, vec2(11.0), 3))*0.25);
    col *= 0.62 + 0.38*loop*edge;
    col *= 1.0 + fib*0.12;
    col *= 0.97 + 0.03*rowv;
    // 오래된 얼룩
    float st = pfbm(uv*3.0 + 11.0, vec2(3.0), 5);
    float stain = smoothstep(0.28, 0.32, st);
    float ring = smoothstep(0.26, 0.29, st) - smoothstep(0.30, 0.34, st);
    col = mix(col, col*vec3(0.78,0.70,0.55), stain*0.5);
    col *= 1.0 - ring*0.25;
    h = 0.35 + loop*edge*0.45 + fib*0.15;
    r = 0.95 - loop*0.05;
  }`,

  // 천장 텍스 타일: 1.2m (0.6m 타일 2x2)
  ceiling: /* glsl */`
  void surface(vec2 uv, out vec3 col, out float h, out float r){
    vec2 tg = uv*2.0;
    vec2 cid = floor(tg), f = fract(tg);
    float e = min(min(f.x, 1.0-f.x), min(f.y, 1.0-f.y))*0.6;
    float bar = 1.0 - smoothstep(0.0105, 0.0125, e);
    float bevel = smoothstep(0.0125, 0.022, e);
    vec3 wf = pworley(uv*36.0, vec2(36.0));
    float fiss = 1.0 - smoothstep(0.0, 0.07, wf.y - wf.x);
    vec3 wp = pworley(uv*150.0, vec2(150.0));
    float hole = (1.0 - smoothstep(0.06, 0.13, wp.x)) * step(0.35, wp.z);
    float n = pfbm(uv*80.0, vec2(80.0), 4);
    vec3 tile = vec3(0.80,0.78,0.71) * (0.95 + 0.07*hash12(cid+mod(cid,2.0)));
    tile = mix(tile, vec3(0.80,0.74,0.58), smoothstep(0.3,0.9,hash12(cid*3.1))*0.25);
    tile *= 1.0 - fiss*0.25 - hole*0.35 + n*0.04;
    tile *= 0.85 + 0.15*bevel;
    vec3 metal = vec3(0.83,0.83,0.80) * (0.97 + n*0.03);
    col = mix(tile, metal, bar);
    h = mix(0.55 + n*0.06 - fiss*0.12 - hole*0.2, 0.62, bar) * mix(0.75, 1.0, max(bevel, bar));
    r = mix(0.93, 0.42, bar);
  }`,

  // 도장면 (걸레받이, 문, 문틀)
  paint: /* glsl */`
  void surface(vec2 uv, out vec3 col, out float h, out float r){
    float peel = pfbm(uv*140.0, vec2(140.0), 3);
    float sc = pnoise(vec2(uv.x*6.0, uv.y*520.0), vec2(6.0, 520.0));
    float scratch = (1.0 - smoothstep(0.0, 0.05, abs(sc))) * step(0.15, pfbm(uv*vec2(4.0,30.0), vec2(4.0,30.0), 2));
    float chip = smoothstep(0.55, 0.6, pfbm(uv*22.0+5.0, vec2(22.0), 4));
    float dirt = pfbm(uv*7.0, vec2(7.0), 4);
    col = vec3(0.92,0.90,0.84) * (0.96 + dirt*0.06);
    col = mix(col, vec3(0.55,0.52,0.47), scratch*0.6);
    col = mix(col, vec3(0.35,0.32,0.28), chip);
    h = 0.5 + peel*0.06 - scratch*0.12 - chip*0.25;
    r = 0.45 + peel*0.06 + scratch*0.25 + chip*0.4;
  }`,

  // 헤어라인 스테인리스 (엘리베이터)
  metal: /* glsl */`
  void surface(vec2 uv, out vec3 col, out float h, out float r){
    float brush = pfbm(vec2(uv.x*3.0, uv.y*700.0), vec2(3.0, 700.0), 4);
    float smear = pfbm(uv*6.0, vec2(6.0), 4);
    float fp = smoothstep(0.45, 0.6, pfbm(uv*16.0 + 2.0, vec2(16.0), 3));
    col = vec3(0.62,0.62,0.60) * (0.9 + brush*0.12 + smear*0.08);
    col *= 1.0 - fp*0.12;
    h = 0.5 + brush*0.1;
    r = 0.32 + brush*0.06 + smear*0.08 + fp*0.15;
  }`,

  // 형광등 확산판 (프리즘 패턴 + 안에 죽은 벌레)
  panel: /* glsl */`
  void surface(vec2 uv, out vec3 col, out float h, out float r){
    vec2 g = fract(uv*vec2(140.0, 280.0)) - 0.5;
    float pyr = 1.0 - max(abs(g.x), abs(g.y))*2.0;
    float edge = smoothstep(0.0, 0.12, min(min(uv.x, 1.0-uv.x), min(uv.y, 1.0-uv.y)));
    float lamp = 0.75 + 0.25*smoothstep(0.5, 0.0, abs(uv.x-0.3)) + 0.25*smoothstep(0.5, 0.0, abs(uv.x-0.7));
    vec3 wb = pworley(uv*vec2(7.0, 14.0), vec2(7.0, 14.0));
    float bug = (1.0 - smoothstep(0.05, 0.11, wb.x)) * step(0.86, wb.z) * smoothstep(0.75, 0.95, uv.y);
    float dust = pfbm(uv*9.0, vec2(9.0), 4);
    float v = (0.88 + 0.12*pyr) * mix(0.55, 1.0, edge) * lamp * (0.94 + 0.08*dust);
    v *= 1.0 - bug*0.85;
    v *= 1.0 - smoothstep(0.75, 1.0, uv.y)*0.18;  // 한쪽 끝이 누렇게
    col = vec3(v) * mix(vec3(1.0), vec3(1.0,0.92,0.75), smoothstep(0.7,1.0,uv.y));
    h = 0.5; r = 0.5;
  }`,
};

const fragFor = (body) => /* glsl */`
precision highp float;
varying vec2 vUv;
uniform int uMode;
${PERIODIC_NOISE}
${body}
void main(){
  vec3 col; float h, r;
  surface(vUv, col, h, r);
  if (uMode == 0) gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(2.2)), clamp(h, 0.0, 1.0));
  else gl_FragColor = vec4(vec3(clamp(r, 0.04, 1.0)), 1.0);
}`;

const NORMAL_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tH;
uniform vec2 uTexel;
uniform float uStrength;
void main(){
  float l = texture2D(tH, vUv - vec2(uTexel.x, 0.0)).a;
  float r = texture2D(tH, vUv + vec2(uTexel.x, 0.0)).a;
  float d = texture2D(tH, vUv - vec2(0.0, uTexel.y)).a;
  float u = texture2D(tH, vUv + vec2(0.0, uTexel.y)).a;
  vec3 n = normalize(vec3((l - r)*uStrength, (d - u)*uStrength, 1.0));
  gl_FragColor = vec4(n*0.5 + 0.5, 1.0);
}`;

export class TextureBaker {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    const gl = renderer.getContext();
    this.type = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float') ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.aniso = renderer.capabilities.getMaxAnisotropy();
    void gl;
  }

  target(size) {
    const rt = new THREE.WebGLRenderTarget(size, size, {
      type: this.type, depthBuffer: false, generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    });
    rt.texture.anisotropy = this.aniso;
    return rt;
  }

  run(material, rt) {
    this.quad.material = material;
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.scene, this.cam);
    this.renderer.setRenderTarget(prev);
  }

  bake(name, size, normalStrength = 4) {
    const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: fragFor(SURFACES[name]), uniforms: { uMode: { value: 0 } } });
    const albedo = this.target(size), rough = this.target(size), normal = this.target(size);
    this.run(mat, albedo);
    mat.uniforms.uMode.value = 1;
    this.run(mat, rough);
    const nmat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: NORMAL_FRAG, uniforms: { tH: { value: albedo.texture }, uTexel: { value: new THREE.Vector2(1 / size, 1 / size) }, uStrength: { value: normalStrength * size / 1024 } } });
    this.run(nmat, normal);
    mat.dispose(); nmat.dispose();
    albedo.texture.colorSpace = THREE.LinearSRGBColorSpace;
    return { map: albedo.texture, roughnessMap: rough.texture, normalMap: normal.texture };
  }
}

export function bakeAll(renderer, texSize) {
  const b = new TextureBaker(renderer);
  return {
    wall: b.bake('wallpaper', texSize, 3.0),
    carpet: b.bake('carpet', texSize, 6.0),
    ceiling: b.bake('ceiling', 1024, 5.0),
    paint: b.bake('paint', 512, 3.0),
    metal: b.bake('metal', 512, 2.0),
    panel: b.bake('panel', 512, 1.0),
  };
}

// 손전등 쿠키 (중심 핫스팟 + 링 + 반사판 얼룩)
export function flashlightCookie() {
  const s = 256, c = document.createElement('canvas');
  c.width = c.height = s;
  const g = c.getContext('2d');
  const img = g.createImageData(s, s);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const dx = (x + 0.5) / s * 2 - 1, dy = (y + 0.5) / s * 2 - 1;
    const r = Math.hypot(dx, dy);
    const a = Math.atan2(dy, dx);
    let v = Math.exp(-r * r * 9) * 1.0 + 0.35 * Math.exp(-r * r * 2.2);
    v += 0.12 * Math.exp(-Math.pow((r - 0.42) / 0.035, 2));
    v += 0.06 * Math.exp(-Math.pow((r - 0.62) / 0.05, 2));
    v *= 1 + 0.05 * Math.sin(a * 7 + r * 30) + 0.04 * Math.sin(a * 13.0);
    v *= 1 - Math.min(1, Math.max(0, (r - 0.85) / 0.15));
    const q = Math.max(0, Math.min(255, Math.round(Math.pow(v, 1 / 2.2) * 255)));
    const i = (y * s + x) * 4;
    img.data[i] = q; img.data[i + 1] = Math.round(q * 0.97); img.data[i + 2] = Math.round(q * 0.88); img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
