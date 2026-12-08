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
        vec3 t1 = normalize(cross(L, vec3(0.0, 1.0, 0.001)));
        vec3 t2 = cross(L, t1);
        float a = atan(dot(n, t2), dot(n, t1));
        float irisR = 0.40, pupR = 0.07 * uPupil;
        float iris = 1.0 - smoothstep(irisR - 0.015, irisR + 0.01, ang);
        float pupil = 1.0 - smoothstep(pupR - 0.01, pupR + 0.006, ang);

        // 흰자: 탁한 우윳빛 + 핏줄
        vec3 sclera = vec3(0.79, 0.77, 0.69);
        float vn = 1.0 - abs(snoise(n*7.0 + uSeed));
        float vn2 = 1.0 - abs(snoise(n*15.0 + uSeed*1.7));
        float vein = smoothstep(0.94, 0.99, vn) + smoothstep(0.95, 0.995, vn2)*0.6;
        vein *= smoothstep(0.35, 0.95, ang);
        sclera = mix(sclera, vec3(0.62, 0.20, 0.15), clamp(vein, 0.0, 1.0)*0.55);
        sclera *= 0.9 + 0.1*snoise(n*4.0 + uSeed);
        sclera = mix(sclera, vec3(0.72, 0.64, 0.50), smoothstep(0.6, 1.2, ang)*0.4);

        // 홍채: 백내장처럼 뿌옇고 방사형 줄무늬
        float stri = 0.5 + 0.5*sin(a*38.0 + snoise(vec3(a*3.0, ang*20.0, uSeed))*3.0);
        vec3 irisCol = mix(vec3(0.50, 0.52, 0.50), vec3(0.70, 0.71, 0.68), stri*0.6);
        irisCol = mix(irisCol, vec3(0.80, 0.80, 0.77), smoothstep(0.1, 0.32, ang)*0.35);
        irisCol *= 1.0 - 0.55*smoothstep(irisR - 0.09, irisR, ang);   // 테두리 어둡게
        vec3 col = mix(sclera, irisCol, iris);
        col = mix(col, vec3(0.008), pupil);

        vec3 V = normalize(-vViewPos);
        vec3 N = normalize(vViewNrm);
        vec3 U = normalize(uUpView);
        float wrap = dot(N, U)*0.5 + 0.5;
        vec3 lit = col * (0.04 + uEnv * 0.95 * wrap) * lidAO;
        lit += col * uGlow * (1.0 - pupil);
        vec3 H = normalize(U + V);
        float spec = pow(max(dot(N, H), 0.0), 260.0) * (0.25 + uEnv * 3.0);
        vec3 H2 = normalize(normalize(vec3(0.3, 0.6, 0.8)) + V);
        spec += pow(max(dot(N, H2), 0.0), 400.0) * 0.5 * (0.3 + uEnv);
        float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
        lit += vec3(spec + fres*0.02*(0.2+uEnv)) * lidAO;
        gl_FragColor = vec4(lit * mask, 1.0);
        #include <fog_fragment>
      }`,
  });
}
