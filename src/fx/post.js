import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const FinalShader = {
  uniforms: {
    tDiffuse: { value: null }, uTime: { value: 0 }, uFear: { value: 0 }, uGrain: { value: 0.07 },
    uDeath: { value: 0 }, uFade: { value: 0 }, uFadeColor: { value: new THREE.Color(0, 0, 0) }, uRes: { value: new THREE.Vector2(1, 1) },
    uPulse: { value: 0 }, uExhaust: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uTime, uFear, uGrain, uDeath, uFade, uPulse, uExhaust; uniform vec3 uFadeColor; uniform vec2 uRes;
    varying vec2 vUv;
    float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
    float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
    void main(){
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      float k = 0.03 + uFear*0.03 + uPulse*uFear*0.012;
      vec2 uv = c*(1.0 - k*0.5 + k*r2) + 0.5;
      float ca = (0.0012 + uFear*0.0045) * (0.4 + r2*3.0);
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c*ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c*ca).b;
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, vec3(l), 0.42 + uFear*0.35);
      col *= mix(vec3(0.93, 0.98, 1.0), vec3(1.0, 0.98, 0.92), smoothstep(0.0, 0.5, l)); // 어두운 곳은 차갑게
      col = pow(col, vec3(1.08));
      // 비네트 (공포·숨참에 따라 좁아짐)
      float vr = length(c*vec2(1.0, 0.82)) * (1.0 + uFear*0.45 + uExhaust*0.35 + uPulse*uFear*0.08);
      col *= mix(0.25, 1.0, smoothstep(0.85, 0.22, vr));
      // 사망: 가장자리부터 검게 잠식
      float edge = length(c*vec2(1.0, 0.75)) + (vn(c*7.0 + uTime*0.6) - 0.5)*0.12 + (vn(c*23.0 - uTime)*0.04);
      float R = mix(1.1, -0.2, uDeath);
      col *= smoothstep(R, R - 0.18, edge);
      // 필름 그레인: 밝기에 비례 → 반타블랙은 끝까지 검다
      float g = h(vUv*uRes + fract(uTime*61.7)*400.0) - 0.5;
      col += g * uGrain * sqrt(max(l, 0.0)) * 1.6;
      col = mix(col, uFadeColor, uFade);
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }`,
};

export class Post {
  constructor(renderer, scene, camera, quality) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: quality.msaa });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.38, 0.45, 2.6);
    this.bloom.enabled = quality.bloom;
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.final = new ShaderPass(FinalShader);
    this.composer.addPass(this.final);
    this.u = this.final.uniforms;
    this.u.uRes.value.copy(size);
  }
  setSize(w, h, pr) { this.composer.setPixelRatio(pr); this.composer.setSize(w, h); this.u.uRes.value.set(w * pr, h * pr); }
  render(dt) { this.composer.render(dt); }
}
