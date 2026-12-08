// 모바일 조작: 왼쪽 가상 조이스틱, 오른쪽 드래그 시점, 버튼
export const isTouch = () => matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window && navigator.maxTouchPoints > 0);

export class TouchControls {
  constructor(input, { onPause }) {
    this.input = input;
    const root = this.root = document.createElement('div');
    root.id = 'touch';
    root.innerHTML = `
      <div class="t-zone t-left"></div>
      <div class="t-zone t-right"></div>
      <div class="t-stick"><div class="t-knob"></div></div>
      <button class="t-btn t-pause" data-k="pause" aria-label="일시정지">Ⅱ</button>
      <div class="t-btns">
        <button class="t-btn t-use" data-k="KeyE">사용</button>
        <button class="t-btn" data-k="KeyF">손전등</button>
        <button class="t-btn" data-k="KeyC" data-toggle="1">웅크리기</button>
        <button class="t-btn t-run" data-k="ShiftLeft" data-hold="1">달리기</button>
      </div>`;
    document.body.appendChild(root);
    this.stick = root.querySelector('.t-stick');
    this.knob = root.querySelector('.t-knob');
    this.useBtn = root.querySelector('.t-use');
    this.moveId = null; this.lookId = null;
    this.origin = { x: 0, y: 0 };
    this.last = { x: 0, y: 0 };
    this.crouch = false;
    const R = 56;

    const left = root.querySelector('.t-left');
    left.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      if (this.moveId !== null) return;
      this.moveId = t.identifier;
      this.origin = { x: t.clientX, y: t.clientY };
      this.stick.style.transform = `translate(${t.clientX - 70}px, ${t.clientY - 70}px)`;
      this.stick.classList.add('on');
      e.preventDefault();
    }, { passive: false });
    const right = root.querySelector('.t-right');
    right.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      if (this.lookId !== null) return;
      this.lookId = t.identifier; this.last = { x: t.clientX, y: t.clientY };
      e.preventDefault();
    }, { passive: false });

    root.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this.moveId) {
          let dx = t.clientX - this.origin.x, dy = t.clientY - this.origin.y;
          const d = Math.hypot(dx, dy);
          if (d > R) { dx *= R / d; dy *= R / d; }
          this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
          input.axis.x = dx / R; input.axis.y = -dy / R;
        } else if (t.identifier === this.lookId) {
          input.mdx += (t.clientX - this.last.x) * 2.2;
          input.mdy += (t.clientY - this.last.y) * 2.2;
          this.last = { x: t.clientX, y: t.clientY };
        }
      }
      e.preventDefault();
    }, { passive: false });
    const end = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this.moveId) {
          this.moveId = null; input.axis.x = input.axis.y = 0;
          this.knob.style.transform = ''; this.stick.classList.remove('on');
        }
        if (t.identifier === this.lookId) this.lookId = null;
      }
    };
    root.addEventListener('touchend', end);
    root.addEventListener('touchcancel', end);

    for (const b of root.querySelectorAll('.t-btn')) {
      const k = b.dataset.k;
      b.addEventListener('touchstart', (e) => {
        e.preventDefault(); e.stopPropagation();
        if (k === 'pause') { onPause(); return; }
        if (b.dataset.toggle) {
          this.crouch = !this.crouch;
          b.classList.toggle('active', this.crouch);
          if (this.crouch) input.virt.add(k); else input.virt.delete(k);
        } else if (b.dataset.hold) { input.virt.add(k); b.classList.add('active'); }
        else { input.pressed.add(k); b.classList.add('active'); }
      }, { passive: false });
      b.addEventListener('touchend', (e) => {
        e.preventDefault();
        if (b.dataset.hold) input.virt.delete(k);
        if (!b.dataset.toggle) b.classList.remove('active');
      });
    }
  }
  show(v) { this.root.classList.toggle('show', v); if (!v) { this.input.axis.x = this.input.axis.y = 0; this.input.virt.delete('ShiftLeft'); } }
  setUse(v) { this.useBtn.classList.toggle('ready', v); }
}
