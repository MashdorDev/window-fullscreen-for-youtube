// Lookups into YouTube's player controls that content.js depends on, kept out
// of its closure so the tests can run them against a fixture of the bar.

// Theater mode is entered through .ytp-size-button. Accounts in YouTube's
// player controls migration (web_player_controls_incremental_migration with
// theater_mode_button) have that button swapped out of the bar for one the
// page app renders into the same slot:
//   div.ytp-injected-control.ytp-injected-control-theater_mode_button
//     > yt-theater-mode-button > button
// Clicking it toggles the same `theater` attribute on the watch container.
// Issue 848 was this: no .ytp-size-button, so theater mode never engaged.
const WFS_THEATER_BUTTON = '.ytp-size-button, .ytp-injected-control-theater_mode_button button';

// The first readable stylesheet rule that sets display:none on `el`, for the
// report when our button is hidden next to visible controls. Only YouTube's
// own sheets give their selector; a <style> element or another host may come
// from another extension, and its selector would say what is installed.
// Null means no inline style and no readable rule: the cause is then a sheet
// the page cannot see, which is where extensions and content blockers put
// theirs.
function wfsHidingRule(el, sheets, mediaMatches) {
  const walk = (rules) => {
    for (const rule of rules) {
      if (rule.media && mediaMatches && !mediaMatches(rule.media.mediaText)) continue;
      if (!rule.selectorText) {
        const hit = rule.cssRules ? walk(rule.cssRules) : null;
        if (hit) return hit;
        continue;
      }
      if (!rule.style || rule.style.display !== 'none') continue;
      try {
        if (el.matches(rule.selectorText)) return rule.selectorText;
      } catch (e) {
        // Selectors with vendor pseudo-elements throw in matches(); they never
        // match a button anyway.
      }
    }
    return null;
  };
  for (const sheet of sheets) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch (e) {
      continue; // cross-origin sheet
    }
    const selector = walk(rules);
    if (!selector) continue;
    let host = 'inline';
    if (sheet.href) {
      try {
        host = new URL(sheet.href).hostname;
      } catch (e) {
        host = 'other';
      }
    }
    return host === 'www.youtube.com'
      ? { source: host, selector: selector.slice(0, 200) }
      : { source: host === 'inline' ? 'inline' : 'other' };
  }
  return null;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { WFS_THEATER_BUTTON, wfsHidingRule };
}
