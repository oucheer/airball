import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScoreJudge } from '../web/src/basketball/scoring.js';
import { DEFAULT_CONFIG } from '../web/src/core/config.js';

const hoop = DEFAULT_CONFIG.basketball.hoop;
const rimY = hoop.rim_center[1];
const rimZ = hoop.rim_center[2];

test('从上向下穿过篮筐中心 → 候选并在继续下降后确认得分', () => {
  const judge = new ScoreJudge(hoop);
  const r1 = judge.update({ x: 0, y: rimY + 0.05, z: rimZ }, { x: 0, y: rimY - 0.01, z: rimZ }, 100);
  assert.equal(r1.scored, false);
  assert.equal(r1.pending, true);
  const r2 = judge.update({ x: 0, y: rimY - 0.01, z: rimZ }, { x: 0, y: rimY - 0.14, z: rimZ }, 116);
  assert.equal(r2.scored, true);
  assert.equal(r2.horizontalOffset <= hoop.score_radius, true);
});

test('从下向上穿过不计分', () => {
  const judge = new ScoreJudge(hoop);
  const r1 = judge.update({ x: 0, y: rimY - 0.1, z: rimZ }, { x: 0, y: rimY + 0.05, z: rimZ }, 100);
  assert.equal(r1.scored, false);
  const r2 = judge.update({ x: 0, y: rimY + 0.05, z: rimZ }, { x: 0, y: rimY + 0.2, z: rimZ }, 116);
  assert.equal(r2.scored, false);
});

test('水平偏移超出得分半径不计分', () => {
  const judge = new ScoreJudge(hoop);
  const off = hoop.score_radius + 0.05;
  const r = judge.update({ x: off, y: rimY + 0.05, z: rimZ }, { x: off, y: rimY - 0.05, z: rimZ }, 100);
  assert.equal(r.scored, false);
  assert.equal(r.reason, 'outside_score_radius');
});

test('擦碰后弹回（未下降到确认深度）不计分', () => {
  const judge = new ScoreJudge(hoop);
  const r1 = judge.update({ x: 0.1, y: rimY + 0.05, z: rimZ }, { x: 0.1, y: rimY - 0.02, z: rimZ }, 100);
  assert.equal(r1.pending, true);
  const r2 = judge.update({ x: 0.1, y: rimY - 0.02, z: rimZ }, { x: 0.1, y: rimY + 0.2, z: rimZ }, 150);
  assert.equal(r2.scored, false);
  assert.equal(r2.reason, 'bounced_out');
  assert.equal(judge.candidate, null);
});

test('候选超时不计分', () => {
  const judge = new ScoreJudge(hoop);
  judge.update({ x: 0, y: rimY + 0.05, z: rimZ }, { x: 0, y: rimY - 0.02, z: rimZ }, 100);
  const r = judge.update({ x: 0, y: rimY - 0.02, z: rimZ }, { x: 0, y: rimY - 0.05, z: rimZ }, 100 + hoop.score_confirm_timeout_ms + 10);
  assert.equal(r.scored, false);
  assert.equal(r.reason, 'confirm_timeout');
});

test('每次投篮只结算一次', () => {
  const judge = new ScoreJudge(hoop);
  judge.update({ x: 0, y: rimY + 0.05, z: rimZ }, { x: 0, y: rimY - 0.02, z: rimZ }, 100);
  const r2 = judge.update({ x: 0, y: rimY - 0.02, z: rimZ }, { x: 0, y: rimY - 0.2, z: rimZ }, 116);
  assert.equal(r2.scored, true);
  const r3 = judge.update({ x: 0, y: rimY + 0.05, z: rimZ }, { x: 0, y: rimY - 0.2, z: rimZ }, 300);
  assert.equal(r3.scored, false);
  assert.equal(r3.reason, 'already_scored');
  judge.reset();
  judge.update({ x: 0, y: rimY + 0.05, z: rimZ }, { x: 0, y: rimY - 0.02, z: rimZ }, 400);
  const r5 = judge.update({ x: 0, y: rimY - 0.02, z: rimZ }, { x: 0, y: rimY - 0.2, z: rimZ }, 416);
  assert.equal(r5.scored, true);
});

test('score_trigger_enabled=false 时不判定', () => {
  const judge = new ScoreJudge({ ...hoop, score_trigger_enabled: false });
  judge.update({ x: 0, y: rimY + 0.05, z: rimZ }, { x: 0, y: rimY - 0.02, z: rimZ }, 100);
  const r = judge.update({ x: 0, y: rimY - 0.02, z: rimZ }, { x: 0, y: rimY - 0.2, z: rimZ }, 116);
  assert.equal(r.scored, false);
});
