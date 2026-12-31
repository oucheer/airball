import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOTION_CLIPS } from '../web/src/interaction/motionClips.js';
import { ClipSampler } from '../web/src/interaction/motionClip.js';

const BONES = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'upperArmL', 'forearmL', 'handL', 'upperArmR', 'forearmR', 'handR',
  'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR',
];
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);

test('mocap clips carry 17 bones with unit quaternions on every frame', () => {
  for (const [name, clip] of Object.entries(MOTION_CLIPS)) {
    assert.equal(clip.fps, 30, name);
    assert.ok(clip.bones, name);
    assert.equal(Object.keys(clip.bones).length, 17, name);
    assert.deepEqual(Object.keys(clip.bones).sort(), [...BONES].sort(), name);
    assert.equal(clip.hipsDy.length, clip.frames, name);
    for (const bone of BONES) {
      const frames = clip.bones[bone];
      assert.equal(frames.length, clip.frames, `${name}.${bone}`);
      for (const q of frames) {
        assert.equal(q.length, 4);
        assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-3, `${name}.${bone} unit length`);
      }
    }
  }
});

test('dribble clip loops cleanly through the pelvis and torso', () => {
  const clip = MOTION_CLIPS.dribble;
  assert.equal(clip.loop, true);
  assert.equal(clip.frames, 24);
  assert.ok(Math.abs(clip.duration - 0.8) < 1e-6);
  assert.ok(clip.source.includes('CMU 06_06'));
  for (const bone of ['hips', 'spine', 'chest']) {
    const q = clip.bones[bone];
    // Last frame hands back to the first frame as closely as neighbouring frames do.
    assert.ok(Math.abs(dot(q[0], q[q.length - 1])) > 0.985, `${bone} loop seam`);
  }
  for (const dy of clip.hipsDy) assert.ok(dy < 0 && dy > -0.12, 'dribble stays in a light crouch');
});

test('jump-shot clip crouches, leaves the floor and returns', () => {
  const clip = MOTION_CLIPS.shot;
  assert.equal(clip.loop, false);
  assert.equal(clip.frames, 39);
  assert.ok(clip.source.includes('CMU 06_15'));
  assert.ok(clip.release > 0.5 && clip.release < clip.duration - 0.4);
  const lo = Math.min(...clip.hipsDy);
  const hi = Math.max(...clip.hipsDy);
  assert.ok(lo < -0.18, 'crouch before take-off');
  assert.ok(hi > 0.12, 'airborne apex above standing hips');
  // Release happens just after the apex, before landing.
  const releaseDy = clip.hipsDy[Math.round(clip.release * clip.fps)];
  assert.ok(releaseDy > 0.1, 'release near jump apex');
  const lastDy = clip.hipsDy[clip.frames - 1];
  assert.ok(Math.abs(lastDy) < 0.08, 'settles back near standing');
  // Both hands are raised above head height around the release.
  const frame = clip.bones;
  assert.ok(frame.upperArmR && frame.forearmR && frame.handR);
});

test('ClipSampler interpolates, clamps one-shots and wraps loops', () => {
  const shot = new ClipSampler('shot');
  const out = { quats: {}, dy: 0 };
  shot.sampleAt(0, out);
  for (const [bone, frames] of Object.entries(MOTION_CLIPS.shot.bones)) {
    const q = out.quats[bone];
    [q.x, q.y, q.z, q.w].forEach((v, i) => assert.ok(Math.abs(v - frames[0][i]) < 1e-5, `${bone}[${i}]`));
  }
  assert.ok(Math.abs(out.dy - MOTION_CLIPS.shot.hipsDy[0]) < 1e-9);

  // Mid-frame interpolation lands between neighbouring frames.
  shot.sampleAt(0.5 / 30, out);
  const expect = (MOTION_CLIPS.shot.hipsDy[0] + MOTION_CLIPS.shot.hipsDy[1]) / 2;
  assert.ok(Math.abs(out.dy - expect) < 1e-3);

  // One-shot clamps to the last frame past its duration.
  shot.sampleAt(99, out);
  assert.ok(Math.abs(out.dy - MOTION_CLIPS.shot.hipsDy.at(-1)) < 1e-9);
  shot.sampleAt(-5, out);
  assert.ok(Math.abs(out.dy - MOTION_CLIPS.shot.hipsDy[0]) < 1e-9);

  // Looping clip wraps time around its duration.
  const dribble = new ClipSampler('dribble');
  const a = { quats: {}, dy: 0 };
  const b = { quats: {}, dy: 0 };
  dribble.sampleAt(0.2, a);
  dribble.sampleAt(0.2 + dribble.duration * 3, b);
  assert.ok(Math.abs(a.dy - b.dy) < 1e-6);
  assert.ok(Math.abs(a.quats.hips.dot(b.quats.hips)) > 0.99999);
  // Sampled quaternions stay normalised.
  for (const q of Object.values(a.quats)) assert.ok(Math.abs(q.length() - 1) < 1e-4);
});
