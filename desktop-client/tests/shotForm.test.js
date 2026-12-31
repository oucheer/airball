import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateShotForm,
  evaluateShotMetrics,
  summarizeShotForms,
  SHOT_FORM_THRESHOLDS,
} from '../web/src/training/shotForm.js';

test('出手质量：理想出手（高、伸直）得高分且无建议', () => {
  const f = evaluateShotMetrics({ wrist_height_m: 0.9, elbow_angle_3d_deg: 165, arm_extension: 0.97 });
  assert.equal(f.available, true);
  assert.equal(f.score, 100);
  assert.equal(f.level, '优秀');
  assert.equal(f.levelKey, 'great');
  assert.deepEqual(f.tips, []);
  assert.equal(f.parts.height, 1);
  assert.equal(f.parts.elbow, 1);
  assert.equal(f.parts.extension, 1);
});

test('出手质量：低出手点/屈肘/未伸展给出对应建议与较低分数', () => {
  const f = evaluateShotMetrics({ wrist_height_m: 0.2, elbow_angle_3d_deg: 90, arm_extension: 0.6 });
  assert.ok(f.score < 45, `score=${f.score}`);
  assert.equal(f.levelKey, 'poor');
  assert.equal(f.tips.length, 3);
  assert.ok(f.tips.some((t) => t.includes('出手点偏低')));
  assert.ok(f.tips.some((t) => t.includes('肘部未伸直')));
  assert.ok(f.tips.some((t) => t.includes('伸展不足')));
});

test('出手质量：分数随指标单调提升', () => {
  const low = evaluateShotMetrics({ wrist_height_m: 0.3, elbow_angle_3d_deg: 100, arm_extension: 0.7 });
  const mid = evaluateShotMetrics({ wrist_height_m: 0.55, elbow_angle_3d_deg: 125, arm_extension: 0.82 });
  const high = evaluateShotMetrics({ wrist_height_m: 0.75, elbow_angle_3d_deg: 140, arm_extension: 0.9 });
  assert.ok(low.score < mid.score && mid.score < high.score, `${low.score}/${mid.score}/${high.score}`);
  assert.equal(high.score, 100);
});

test('出手质量：权重与阈值配置一致', () => {
  const w = SHOT_FORM_THRESHOLDS.weights;
  assert.ok(Math.abs(w.height + w.elbow + w.extension - 1) < 1e-9);
});

test('出手质量：无 3D 特征时 available=false 且不抛错', () => {
  assert.equal(evaluateShotForm(undefined).available, false);
  assert.equal(evaluateShotForm({ world_available: false }).score, null);
  assert.equal(evaluateShotForm({ world_available: true, wrist_height_m: 0.5 }).available, false);
  assert.equal(evaluateShotForm({ world_available: true, wrist_height_m: 0.5, elbow_angle_3d_deg: 140 }).available, false);
  const ok = evaluateShotForm({
    world_available: true,
    wrist_height_m: 0.6,
    elbow_angle_3d_deg: 150,
    arm_extension: 0.92,
    wrist_world: [0.1, -0.6, 0.2],
  });
  assert.equal(ok.available, true);
  assert.ok(ok.score >= 80, `score=${ok.score}`);
});

test('出手汇总：按平均指标重新评分并保留样本数', () => {
  assert.equal(summarizeShotForms([]), null);
  assert.equal(summarizeShotForms([{ available: false }]), null);
  const forms = [
    evaluateShotMetrics({ wrist_height_m: 0.6, elbow_angle_3d_deg: 140, arm_extension: 0.9 }),
    evaluateShotMetrics({ wrist_height_m: 0.7, elbow_angle_3d_deg: 150, arm_extension: 0.94 }),
    { available: false },
  ];
  const s = summarizeShotForms(forms);
  assert.equal(s.samples, 2);
  assert.equal(s.avg_wrist_height_m, 0.65);
  assert.equal(s.avg_elbow_angle_3d_deg, 145);
  assert.equal(s.avg_arm_extension, 0.92);
  // 高度 0.65 → 0.8，肘角/伸展满分 → 0.4*0.8 + 0.3 + 0.3 = 0.92
  assert.equal(s.score, 92);
  assert.equal(s.level, '优秀');
});
