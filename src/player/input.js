export class Input {
  constructor(dom) {
    this.dom = dom;
    this.keys = new Set();
    this.pressed = new Set();
    this.mdx = 0; this.mdy = 0;
    this.axis = { x: 0, y: 0 }; // 아날로그 이동 (모바일)
    this.virt = new Set();      // 가상 버튼으로 눌린 키
    this.locked = false;
    addEventListener('keydown', (e) => {
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'ControlLeft', 'Tab'].includes(e.code) && this.locked) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked && !(this.fallback && this.active)) return;
      // 일부 브라우저의 포인터락 튐 방지
      if (Math.abs(e.movementX) > 300 || Math.abs(e.movementY) > 300) return;
      this.mdx += e.movementX; this.mdy += e.movementY;
    });
    document.addEventListener('mousedown', (e) => { if (this.locked || (this.fallback && this.active)) this.pressed.add('Mouse' + e.button); });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.dom;
      this.onLockChange?.(this.locked);
    });
  }
  lock() {
    const fail = () => { this.fallback = true; };
    try {
      const p = this.dom.requestPointerLock({ unadjustedMovement: true });
      p?.catch?.(() => { try { const q = this.dom.requestPointerLock(); q?.catch?.(fail); } catch { fail(); } });
    } catch { fail(); }
  }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
  down(...codes) { return codes.some((c) => this.keys.has(c) || this.virt.has(c)); }
  hit(...codes) { return codes.some((c) => this.pressed.has(c)); }
  endFrame() { this.pressed.clear(); this.mdx = 0; this.mdy = 0; }
}
