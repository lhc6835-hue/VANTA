import * as THREE from 'three';
import { SIMPLEX3 } from '../world/glsl.js';

// 반타블랙: 조명 계산 없음, 그림자 없음, 하이라이트 없음. 실루엣만 남는다.
export function vantaMaterial({ amp = 0.06, freq = 1.3, body = false } = {}) {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uAmp: { value: amp }, uFreq: { value: freq }, uLen: { value: 9 }, uAgit: { value: 0 },
    }]),
    vertexShader: /* glsl */`
      uniform float uTime, uAmp, uFreq, uLen, uAgit;
      ${body ? 'attribute float aS;' : ''}
      ${SIMPLEX3}
      #include <fog_pars_vertex>
      void main(){
        vec3 p = position;
        vec3 wp = (modelMatrix * vec4(p, 1.0)).xyz;
        float t = uTime;
        float s = ${body ? 'aS' : '0.0'};
        float d = snoise(wp*uFreq + vec3(0.0, t*0.22, t*0.35)) * uAmp;
        d += snoise(wp*uFreq*3.1 + vec3(t*0.5, 0.0, -t*0.4)) * uAmp * 0.28;
        ${body ? `
        float front = 1.0 - smoothstep(0.0, 1.6, s);
        d += sin(s*2.3 - t*(2.6 + uAgit*2.0)) * 0.035 * (1.0 - smoothstep(4.0, 8.0, s));
        d *= 1.0 + front*1.6 + uAgit*0.8;
        ` : 'd *= 1.0 + uAgit*0.6;'}
        p += normal * d;
        ${body ? 'p.y = max(p.y, 0.002);' : ''}
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <fog_pars_fragment>
      void main(){
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        #include <fog_fragment>
      }`,
  });
}

export function eyeMaterial(seed) {
  return new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uLook: { value: new THREE.Vector3(0, 0, 1) },
      uTilt: { value: 0 }, uOpen: { value: 1 }, uPupil: { value: 1 }, uEnv: { value: 0.5 },
      uSeed: { value: seed }, uLidUp: { value: 0.42 }, uLidDown: { value: 0.3 },
      uUpView: { value: new THREE.Vector3(0, 1, 0) }, uGlow: { value: 0.04 },
    }]),
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vViewPos; varying vec3 vViewNrm;
      #include <fog_pars_vertex>
      void main(){
        vN = normalize(position);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewPos = mvPosition.xyz;
        vViewNrm = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uLook, uUpView;
      uniform float uTilt, uOpen, uPupil, uEnv, uSeed, uLidUp, uLidDown, uGlow;
      varying vec3 vN; varying vec3 vViewPos; varying vec3 vViewNrm;
      ${SIMPLEX3}
      #include <fog_pars_fragment>
      void main(){
        vec3 n = normalize(vN);
        float c = cos(uTilt), s = sin(uTilt);
        vec2 p = vec2(c*n.x - s*n.y, s*n.x + c*n.y);
        float ax = p.x / 0.9;
        float shape = max(0.0, 1.0 - ax*ax);
        // 위 눈꺼풀은 비대칭 곡선 (안쪽이 더 처짐)
        float upper = uOpen * uLidUp * pow(shape, 0.7) * (1.0 - 0.18*p.x);
        float lower = -uOpen * uLidDown * pow(shape, 1.1) * (1.0 + 0.12*p.x);
        float dU = upper - p.y, dL = p.y - lower;
        float aa = fwidth(p.y) * 1.2 + 0.002;
        float mask = smoothstep(0.0, aa, dU) * smoothstep(0.0, aa, dL) * step(0.05, n.z);
        if (mask <= 0.0) { gl_FragColor = vec4(0.0,0.0,0.0,1.0); 
          #include <fog_fragment>
          return; }
        float lidAO = smoothstep(0.0, 0.16, min(dU, dL));

        vec3 L = normalize(uLook);
        float ang = acos(clamp(dot(n, L), -1.0, 1.0));
        // 동공: 반사도 테두리도 없는 빈 구멍. 가장자리만 아주 약간 번진다
        float pupR = 0.44 * uPupil;
        float pupil = 1.0 - smoothstep(pupR - 0.16, pupR + 0.02, ang);
        pupil = pupil*pupil*(3.0-2.0*pupil);
        // 흰자: 탁한 단색. 눈꺼풀 쪽으로 갈수록 살짝 어둡다
        vec3 sclera = vec3(0.70, 0.69, 0.64);
        sclera *= mix(0.78, 1.0, smoothstep(0.9, 0.2, ang));
        vec3 V = normalize(-vViewPos);
        vec3 N = normalize(vViewNrm);
        vec3 U = normalize(uUpView);
        float wrap = dot(N, U)*0.5 + 0.5;
        vec3 lit = sclera * (0.05 + uEnv * 0.75 * wrap) * lidAO;
        lit += sclera * uGlow;
        // 젖은 광택은 흰자에만, 아주 약하게
        vec3 H = normalize(U + V);
        lit += vec3(pow(max(dot(N, H), 0.0), 180.0) * (0.1 + uEnv*0.6)) * lidAO * (1.0 - pupil);
        lit *= 1.0 - pupil;
        gl_FragColor = vec4(lit * mask, 1.0);
        #include <fog_fragment>
      }`,
  });
}
