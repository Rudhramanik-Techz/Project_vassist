import test from 'node:test';
import assert from 'node:assert/strict';
import { locate, HazardMonitor } from '../src/hazards.js';

const frame = { width: 480, height: 640 };
// Builds the box an object of the given height would make at a distance.
function at(label, height, width, distance, offset = 0) {
  const f = 0.73 * 640;
  const h = (height * f) / distance, w = (width * f) / distance;
  const cx = 240 + (offset * f) / distance;
  return locate({ label, x1: cx - w / 2, x2: cx + w / 2, y1: 320 - h / 2, y2: 320 + h / 2 }, frame);
}

test('estimates distance from apparent size', () => {
  assert.ok(Math.abs(at('chair', 0.9, 0.5, 2).distance - 2) < 0.01);
});

test('an object cut off by the frame is still treated as near', () => {
  const p = locate({ label: 'person', x1: 100, x2: 380, y1: 0, y2: 640 }, frame);
  assert.ok(p.distance < 1);
  assert.equal(p.level, 2);
});

test('only objects in the walking path are hazards', () => {
  assert.equal(at('chair', 0.9, 0.5, 2).position, 'ahead');
  assert.equal(at('chair', 0.9, 0.5, 2).level, 1);
  const side = at('chair', 0.9, 0.5, 3, 1);
  assert.equal(side.position, 'right');
  assert.equal(side.level, 0);
});

test('vehicles are dangerous from further away', () => {
  assert.equal(at('car', 1.5, 1.8, 5).level, 2);
  assert.equal(at('chair', 0.9, 0.5, 5).level, 0);
});

test('speaks after two frames, then stays quiet until escalation or cooldown', () => {
  const m = new HazardMonitor();
  const far = [at('chair', 0.9, 0.5, 3)], near = [at('chair', 0.9, 0.5, 1)];
  assert.equal(m.update(far, 0), null);
  assert.equal(m.update(far, 200).text, 'Chair in your path, 4 steps.');
  assert.equal(m.update(far, 400), null);
  assert.equal(m.update(near, 600).text, 'Stop. Chair ahead, 1 step.');
  assert.equal(m.update(near, 800), null);
  assert.ok(m.update(near, 5000));
});

test('most urgent hazard wins', () => {
  const m = new HazardMonitor();
  const scene = [at('chair', 0.9, 0.5, 3), at('car', 1.5, 1.8, 4)];
  m.update(scene, 0);
  assert.equal(m.update(scene, 200).label, 'car');
});

test('a new hazard is announced even during the cooldown of one that left', () => {
  const m = new HazardMonitor();
  const near = [at('person', 1.65, 0.5, 1.2)];
  m.update(near, 0);
  assert.ok(m.update(near, 200));
  m.update([], 1500);
  m.update(near, 1700);
  assert.ok(m.update(near, 1900));
});
