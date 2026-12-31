import * as T from '../../vendor/three.module.js';
import { MOTION_CLIPS } from './motionClips.js';

const Q = T.Quaternion;

/**
 * Runtime sampler for the retargeted CMU mocap clips in motionClips.js.
 *
 * Each clip stores half-frame local quaternions [x, y, z, w] for the 17 engine
 * bones plus the vertical hips offset in metres. Sampling interpolates
 * neighbouring frames with quaternion slerp; looping clips wrap seamlessly.
 */
export class ClipSampler {
  constructor(name) {
    const clip = MOTION_CLIPS[name];
    if (!clip) throw new Error(`unknown motion clip: ${name}`);
    this.name = name;
    this.fps = clip.fps;
    this.frames = clip.frames;
    this.loop = Boolean(clip.loop);
    this.duration = clip.duration;
    this.release = Number(clip.release || 0);
    this.dy = clip.hipsDy;
    this.bones = {};
    for (const [bone, list] of Object.entries(clip.bones)) {
      this.bones[bone] = list.map(q => new Q(q[0], q[1], q[2], q[3]));
    }
  }

  /** Frame indices + blend factor for a clip time (seconds). */
  _indices(time) {
    const last = this.frames - 1;
    let t = Number.isFinite(time) ? time : 0;
    let pos;
    if (this.loop) {
      const d = this.duration || 1;
      t = ((t % d) + d) % d;
      pos = (t * this.fps) % this.frames;
    } else {
      t = Math.max(0, Math.min(this.duration, t));
      pos = Math.min(t * this.fps, last);
    }
    const i0 = Math.floor(pos);
    const alpha = pos - i0;
    const i1 = this.loop ? (i0 + 1) % this.frames : Math.min(i0 + 1, last);
    return { i0: Math.min(i0, last), i1, alpha };
  }

  /**
   * Sample the clip at `time` into `out` = { quats: {bone: Quaternion}, dy }.
   * Reuses the quaternion objects in `out` so the per-frame cost is zero-alloc.
   */
  sampleAt(time, out) {
    const { i0, i1, alpha } = this._indices(time);
    for (const [bone, list] of Object.entries(this.bones)) {
      const target = out.quats[bone] || (out.quats[bone] = new Q());
      if (i0 === i1 || alpha <= 0) target.copy(list[i0]);
      else target.copy(list[i0]).slerp(list[i1], alpha);
    }
    out.dy = this.dy[i0] + (this.dy[i1] - this.dy[i0]) * alpha;
    return out;
  }
}

export function createClipSampler(name) {
  return new ClipSampler(name);
}
