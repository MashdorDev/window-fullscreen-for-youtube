// The key a hotkey is stored and matched by, shared by the page and the
// options recorder.
//
// KeyboardEvent.key follows the active layout, so with Russian active the F
// key reads as "а" and a stored Shift+F never matches (issue #35). When the
// layout produces a printable character outside ASCII, fall back to the
// physical key from KeyboardEvent.code: KeyF is F on any layout. A Latin
// layout keeps using .key, so on AZERTY or Dvorak the hotkey still follows the
// letter printed on the keycap rather than the QWERTY position.

function wfsCodeKey(code) {
  const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(code || '');
  return m ? (m[1] || m[2]) : null;
}

function wfsEventKey(e) {
  const key = e.key || '';
  if (key.length === 1 && !/^[\x20-\x7e]$/.test(key)) {
    const physical = wfsCodeKey(e.code);
    if (physical) return physical;
  }
  return key;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { wfsCodeKey, wfsEventKey };
}
