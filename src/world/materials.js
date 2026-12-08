// 표면 재질. MeshStandardMaterial에 월드 공간 얼룩, 그리드 AO, 젖음을 주입한다.
import * as THREE from 'three';
import { WORLD_NOISE } from './glsl.js';
import { TILE, WALL_H } from '../config.js';

export function createShared(maze) {
  const W = maze.w, H = maze.h;
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { data[i * 4] = maze.grid[i] ? 255 : 0; data[i * 4 + 3] = 255; }
  const mazeTex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  mazeTex.magFilter = mazeTex.minFilter = THREE.NearestFilter;
  mazeTex.needsUpdate = true;

  const WR = 4; // 타일당 젖음 텍셀
  const wetData = new Uint8Array(W * WR * H * WR * 4);
  const wetTex = new THREE.DataTexture(wetData, W * WR, H * WR, THREE.RGBAFormat);
  wetTex.magFilter = wetTex.minFilter = THREE.LinearFilter;
  wetTex.needsUpdate = true;

  return {
    wetRes: WR, wetData, wetTex, wetW: W * WR, wetH: H * WR,
    uniforms: {
      uMaze: { value: mazeTex },
      uMazeSize: { value: new THREE.Vector2(W, H) },
      uWorldSize: { value: new THREE.Vector2(W * TILE, H * TILE) },
      uTile: { value: TILE },
      uWallH: { value: WALL_H },
      uWet: { value: wetTex },
    },
  };
}

const COMMON_FRAG = /* glsl */`
uniform sampler2D uMaze;
uniform vec2 uMazeSize;
uniform vec2 uWorldSize;
uniform float uTile;
uniform float uWallH;
uniform sampler2D uWet;
varying vec3 vWPos;
varying vec3 vWNrm;
${WORLD_NOISE}
float mz(vec2 t){ return texture2D(uMaze, (t + 0.5) / uMazeSize).r; }
float gridAO(vec3 p, vec3 n){
  vec3 q3 = p + n*0.03;
  vec2 q = q3.xz / uTile;
  vec2 t = floor(q), f = q - t;
  float dl = f.x*uTile, dr = (1.0-f.x)*uTile, dd = f.y*uTile, du = (1.0-f.y)*uTile;
  float sl = n.x > 0.5 ? 0.0 : 1.0, sr = n.x < -0.5 ? 0.0 : 1.0, sd = n.z > 0.5 ? 0.0 : 1.0, su = n.z < -0.5 ? 0.0 : 1.0;
  float rl = mz(t+vec2(-1.,0.)), rr = mz(t+vec2(1.,0.)), rd = mz(t+vec2(0.,-1.)), ru = mz(t+vec2(0.,1.));
  const float R = 0.55, K = 0.5;
  float o = 1.0;
  o *= 1.0 - rl*sl*(1.0 - smoothstep(0.0, R, dl))*K;
  o *= 1.0 - rr*sr*(1.0 - smoothstep(0.0, R, dr))*K;
  o *= 1.0 - rd*sd*(1.0 - smoothstep(0.0, R, dd))*K;
  o *= 1.0 - ru*su*(1.0 - smoothstep(0.0, R, du))*K;
  float c;
  c = mz(t+vec2(-1.,-1.))*(1.0-rl)*(1.0-rd)*sl*sd; o *= 1.0 - c*(1.0 - smoothstep(0.0, R, length(vec2(dl,dd))))*K;
  c = mz(t+vec2( 1.,-1.))*(1.0-rr)*(1.0-rd)*sr*sd; o *= 1.0 - c*(1.0 - smoothstep(0.0, R, length(vec2(dr,dd))))*K;
  c = mz(t+vec2(-1., 1.))*(1.0-rl)*(1.0-ru)*sl*su; o *= 1.0 - c*(1.0 - smoothstep(0.0, R, length(vec2(dl,du))))*K;
  c = mz(t+vec2( 1., 1.))*(1.0-rr)*(1.0-ru)*sr*su; o *= 1.0 - c*(1.0 - smoothstep(0.0, R, length(vec2(dr,du))))*K;
  if (abs(n.y) < 0.5) {
    o *= mix(0.5, 1.0, smoothstep(0.0, 0.5, p.y));
    o *= mix(0.6, 1.0, smoothstep(0.0, 0.45, uWallH - p.y));
  } else if (n.y < -0.5) {
    o = mix(o, 1.0, 0.25);
  }
  return o;
}
`;

const SURF = {
  wall: /* glsl */`
    vec3 sp = vWPos; vec3 sn = normalize(vWNrm);
    float along = abs(sn.x) > 0.5 ? sp.z : sp.x;
    float sideSeed = sn.x*1.7 + sn.z*3.1;
    float big = vfbm(vec3(along*0.33, sp.y*0.30, 3.7 + sideSeed));
    float drip = vfbm(vec3(along*2.2, sp.y*0.16, 11.0 + sideSeed*2.0));
    float topBias = mix(0.9, 2.2, vnoise(vec3(along*0.09, 3.0, sideSeed)));
    float s = big*0.75 + drip*0.4 + smoothstep(topBias - 0.6, 2.5, sp.y)*0.3 - 0.66 - vnoise(vec3(along*0.05, 8.0, sideSeed))*0.18;
    float stain = smoothstep(0.0, 0.06, s);
    float tide = smoothstep(0.0, 0.01, s) * (1.0 - smoothstep(0.01, 0.035, s));
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.80, 0.69, 0.49), stain*0.8);
    diffuseColor.rgb *= 1.0 - tide*0.28;
    diffuseColor.rgb *= 0.86 + 0.22*vnoise(vec3(along*0.12, 0.0, sideSeed));
    float damp = (1.0 - smoothstep(0.0, 0.35 + 0.5*vnoise(vec3(along*0.7, 0.0, 1.0)), sp.y)) * smoothstep(0.45, 0.65, vnoise(vec3(along*0.22, 2.0, 5.0 + sideSeed)));
    diffuseColor.rgb *= 1.0 - damp*0.4;
    float surfWet = damp*0.5 + stain*0.1;
  `,
  floor: /* glsl */`
    float wetMap = texture2D(uWet, vWPos.xz / uWorldSize).r;
    float dampN = vfbm(vec3(vWPos.xz*0.32, 7.0));
    float damp = smoothstep(0.60, 0.70, dampN);
    float surfWet = max(damp*0.85, wetMap);
    diffuseColor.rgb *= 0.84 + 0.28*vfbm(vec3(vWPos.xz*0.21, 1.0));
    diffuseColor.rgb *= mix(1.0, 0.48, damp);
    diffuseColor.rgb *= mix(1.0, 0.18, wetMap);
  `,
  ceiling: /* glsl */`
    float cs = vfbm(vec3(vWPos.xz*0.45, 21.0));
    float cst = smoothstep(0.62, 0.66, cs);
    float cring = smoothstep(0.615, 0.625, cs) - smoothstep(0.63, 0.67, cs);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(0.78, 0.65, 0.44), cst*0.65);
    diffuseColor.rgb *= 1.0 - cring*0.35;
    diffuseColor.rgb *= 0.9 + 0.12*vnoise(vec3(vWPos.xz*0.3, 4.0));
    float surfWet = 0.0;
  `,
  paint: /* glsl */`
    diffuseColor.rgb *= 0.88 + 0.16*vfbm(vec3(vWPos*0.8));
    float surfWet = 0.0;
  `,
  metal: /* glsl */`
    float surfWet = 0.0;
  `,
};

const ROUGH = {
  wall: 'roughnessFactor = mix(roughnessFactor, 0.55, surfWet);',
  floor: 'roughnessFactor = mix(roughnessFactor, 0.30, surfWet);',
  ceiling: '', paint: '', metal: '',
};

export function surfaceMaterial(kind, tex, shared, params = {}) {
  const mat = new THREE.MeshStandardMaterial({
    map: tex.map, normalMap: tex.normalMap, roughnessMap: tex.roughnessMap,
    roughness: 1, metalness: 0, ...params,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n vWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + COMMON_FRAG)
      .replace('#include <map_fragment>', '#include <map_fragment>\n' + SURF[kind])
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + ROUGH[kind])
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        float aoF = gridAO(vWPos, normalize(vWNrm));
        reflectedLight.indirectDiffuse *= aoF;
        reflectedLight.indirectSpecular *= aoF;
        reflectedLight.directDiffuse *= mix(1.0, aoF, 0.6);
        reflectedLight.directSpecular *= aoF;
        ${kind === 'ceiling' ? 'reflectedLight.directDiffuse *= 0.2; reflectedLight.directSpecular *= 0.2;' : ''}`);
  };
  mat.customProgramCacheKey = () => 'vanta-' + kind;
  return mat;
}
