// 전역 상수. 단위는 미터/초.
export const TILE = 1.6;          // 타일(복도 폭) 크기
export const WALL_H = 2.5;        // 천장 높이
export const MAZE_SIZE = 41;      // 홀수. 타일 단위 미로 크기

export const PLAYER = {
  radius: 0.27,
  eye: 1.63,
  crouchEye: 1.02,
  walk: 1.85,
  sprint: 4.15,
  crouch: 0.95,
  accel: 9.0,
  decel: 11.0,
  staminaDrain: 1 / 6.5,
  staminaRegen: 1 / 9,
};

export const MONSTER = {
  bodyLength: 9.0,
  halfWidth: 0.81,     // 복도 반폭은 0.8 → 벽에 살짝 파묻힘
  height: 2.56,        // 천장 2.5 → 천장에 눌림
  speed: { wander: 1.05, investigate: 1.75, search: 1.45, hunt: 3.55 },
  visionRange: 19,
};

export const QUALITY = {
  low:    { pixelRatio: 0.75, lights: 5, shadows: true,  shadowSize: 256, bloom: true, msaa: 0, texSize: 1024 },
  medium: { pixelRatio: 1.0,  lights: 7, shadows: true,  shadowSize: 512, bloom: true, msaa: 4, texSize: 1024 },
  high:   { pixelRatio: 1.5,  lights: 9, shadows: true,  shadowSize: 768, bloom: true, msaa: 4, texSize: 2048 },
};

export const LIGHT_COLOR = [0.93, 1.0, 0.9]; // 오래된 형광등의 탁한 초록빛
