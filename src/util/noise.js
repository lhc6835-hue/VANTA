// 게임플레이용 1D/2D 부드러운 값 노이즈
import { hash1 } from './rng.js';

const fade = (t) => t * t * (3 - 2 * t);

export function noise1(x) {
  const i = Math.floor(x), f = x - i;
  return (hash1(i) * (1 - fade(f)) + hash1(i + 1) * fade(f)) * 2 - 1;
}

export function fbm1(x, oct = 3) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise1(x); n += a; x *= 2.03; a *= 0.5; }
  return s / n;
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
