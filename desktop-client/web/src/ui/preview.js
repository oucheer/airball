export function icon(el, name) {
  el.style.maskImage = `url("./vendor/lucide/${name}.svg")`;
}

export class FloatingPreview {
  constructor(app) {
    this.app = app;
    this.box = document.getElementById('pip');
    this.fold = document.getElementById('fold');
    this.state = app.config.get('client.preview', {});
    this.fold.onclick = () => this.save({ folded: !this.state.folded });
    document.getElementById('reset-pip').onclick = () => {
      this.state = {};
      this.save({});
    };
    window.addEventListener('resize', () => this.layout());
    for (const id of ['drag', 'resize-pip']) {
      const handle = document.getElementById(id);
      handle.onpointerdown = e => {
        if (e.target.closest('#fold') || this.calibrating || e.button !== 0) return;
        handle.setPointerCapture(e.pointerId);
        const { left, top, width } = this.box.getBoundingClientRect();
        this.box.classList.add('moving');
        handle.onpointermove = event => {
          const dx = event.clientX - e.clientX;
          const dy = event.clientY - e.clientY;
          if (id === 'drag') Object.assign(this.state, { x: left + dx, y: top + dy });
          else this.state.width = Math.max(216, Math.min(innerWidth - 18, 600, width + dx));
          this.layout();
        };
        handle.onlostpointercapture = () => {
          handle.onpointermove = null;
          this.box.classList.remove('moving');
          this.save({});
        };
      };
    }
    this.layout();
  }

  save(patch) {
    this.state = { ...this.state, ...patch };
    this.app.config.set('client.preview', this.state);
    this.layout();
  }

  calibrate(active, progress) {
    this.box.style.setProperty('--progress', `${progress * 360}deg`);
    if (active === this.calibrating) return;
    this.calibrating = active;
    this.layout();
  }

  layout() {
    const { box, state, calibrating } = this;
    const folded = !calibrating && state.folded;
    box.classList.toggle('folded', !!folded);
    box.classList.toggle('calibrating', !!calibrating);
    this.fold.disabled = !!calibrating;
    this.fold.title = folded ? '展开预览' : '收起预览';
    this.fold.setAttribute('aria-label', this.fold.title);
    this.fold.setAttribute('aria-expanded', String(!folded));
    icon(this.fold.firstElementChild, folded ? 'chevron-down' : 'chevron-up');
    box.style.width = state.width && !calibrating ? `${Math.min(state.width, innerWidth - 140)}px` : '';
    const maxX = innerWidth - box.offsetWidth - 8;
    const maxY = innerHeight - box.offsetHeight - 8;
    box.style.left = state.x != null && !calibrating ? `${Math.max(8, Math.min(maxX, state.x))}px` : '';
    box.style.top = state.y != null && !calibrating ? `${Math.max(8, Math.min(maxY, state.y))}px` : '';
  }
}
