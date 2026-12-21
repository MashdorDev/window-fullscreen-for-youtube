// node --test
//
// Issue #35: the hotkey has to fire on the same physical key whatever layout
// is active, without moving it for people on Latin layouts other than QWERTY.

const test = require('node:test');
const assert = require('node:assert');

const { wfsCodeKey, wfsEventKey } = require('../hotkey.js');

test('a Cyrillic layout falls back to the physical key', () => {
  assert.equal(wfsEventKey({ key: 'А', code: 'KeyF' }), 'F');
  assert.equal(wfsEventKey({ key: 'а', code: 'KeyF' }), 'F');
});

test('a Latin layout keeps the printed letter', () => {
  assert.equal(wfsEventKey({ key: 'F', code: 'KeyF' }), 'F');
  // AZERTY: the key printed A sits where QWERTY has Q.
  assert.equal(wfsEventKey({ key: 'a', code: 'KeyQ' }), 'a');
});

test('named keys and unmapped codes pass through', () => {
  assert.equal(wfsEventKey({ key: 'F2', code: 'F2' }), 'F2');
  assert.equal(wfsEventKey({ key: 'ё', code: 'Backquote' }), 'ё');
  assert.equal(wfsEventKey({ key: '1', code: 'Digit1' }), '1');
});

test('wfsCodeKey reads letters and digits only', () => {
  assert.equal(wfsCodeKey('KeyZ'), 'Z');
  assert.equal(wfsCodeKey('Digit0'), '0');
  assert.equal(wfsCodeKey('Numpad1'), null);
  assert.equal(wfsCodeKey(undefined), null);
});
