import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVehicle, classify } from './vehicle.js';

test('parseVehicle приймає коректні дані', () => {
  assert.deepEqual(parseVehicle({ height: '4', weight: 40 }), { height: 4, weight: 40 });
});

test('parseVehicle відхиляє висоту поза межами', () => {
  assert.throws(() => parseVehicle({ height: 7 }));
  assert.throws(() => parseVehicle({}));
});

test('classify', () => {
  assert.equal(classify(null, 4), 'unknown');
  assert.equal(classify(3.8, 4), 'blocked');
  assert.equal(classify(4.05, 4), 'blocked'); // запас 10 см
  assert.equal(classify(4.2, 4), 'tight');
  assert.equal(classify(4.5, 4), 'ok');
});
