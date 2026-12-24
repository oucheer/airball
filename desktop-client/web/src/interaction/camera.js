import * as T from '../../vendor/three.module.js';

export class TrainingCamera extends T.PerspectiveCamera {
  constructor() {
    super(57, 1, 0.045, 65);
    this.elapsed = 0;
    this.lift = this.push = 0;
    this.aim = new T.Vector3();
  }

  get entering() { return this.elapsed < 2.5; }
  skip() { this.elapsed = 2.5; }

  update(dt, ball, state, fixed, side) {
    if (fixed) this.skip();
    this.elapsed += dt;
    const narrow = T.MathUtils.smoothstep(1.35 - this.aspect, 0, 0.92);
    const shot = state === 'IN_FLIGHT';
    const scored = state === 'SCORED';
    const alpha = fixed ? 1 : 1 - Math.exp(-dt * (shot || scored ? 6 : 3.8));
    this.lift = T.MathUtils.lerp(this.lift, fixed ? 0 : shot ? T.MathUtils.clamp((ball.y - 1.7) * 0.62, 0, 2.9) : scored ? 0.76 : 0, alpha);
    this.push = T.MathUtils.lerp(this.push, fixed ? 0 : scored ? 0.96 : shot ? 0.41 : 0, alpha);
    const glide = 1 - T.MathUtils.smoothstep(this.elapsed, 0, 2.5);
    this.position.set(side * (1.82 - 1.07 * narrow + glide * 3.63), 1.82 - glide * 1.36 + this.push * 0.61,
      -4.85 - narrow * 0.38 + this.push + glide * 5.26);
    this.aim.set(side * glide * 3.5, 1.54 + 0.39 * narrow - glide * 0.41 + this.lift, 2.1 + glide * 3.35);
    this.lookAt(this.aim);
  }
}
