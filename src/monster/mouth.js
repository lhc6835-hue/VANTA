// 괴물의 입: 사람 입 사진을 흑백으로 오려 붙인다 (반타블랙 머리 위에 떠 있는 듯한 위화감)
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

// 머리 곡면을 따라 살짝 휜 판
export function makeMouth(width, name, { brightness = 0.8, fog = true } = {}) {
  const h = width / MOUTH_ASPECT[name];
  const geo = new THREE.PlaneGeometry(width, h, 16, 6);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    p.setZ(i, -1.1 * x * x - 0.5 * y * y);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshBasicMaterial({
    map: mouthTexture(name), transparent: true, alphaTest: 0.05, depthWrite: false,
    color: new THREE.Color().setScalar(brightness), fog, toneMapped: true,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 2;
  m.userData = { width, name };
  return m;
}

// 같은 판 크기를 유지하며 표정을 바꾼다 (가로 폭 고정)
export function setMouth(m, name) {
  if (m.userData.name === name) return;
  m.userData.name = name;
  m.material.map = mouthTexture(name);
  const h0 = m.userData.width / MOUTH_ASPECT.smile;
  m.scale.y = (m.userData.width / MOUTH_ASPECT[name]) / h0;
  m.material.needsUpdate = true;
}
