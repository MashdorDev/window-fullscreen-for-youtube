// node --test
//
// GlitchTip issue 848 (WFS-1): on accounts in YouTube's player controls
// migration the bar has no .ytp-size-button, so theater mode never engaged.
// The fixtures are the right-hand control group as those reports and the
// current player describe it.

const test = require('node:test');
const assert = require('node:assert');

const { WFS_THEATER_BUTTON, wfsHidingRule } = require('../controls.js');

// Just enough DOM for these selectors: tags, classes, ids, descendant
// combinators and selector lists. Node has no DOM and the repo takes no
// dependencies.
function parse(html) {
  const root = { tag: '#root', classes: [], id: '', children: [], parent: null };
  let node = root;
  for (const [, close, tag, attrs] of html.matchAll(/<(\/?)([\w-]+)([^>]*)>/g)) {
    if (close) {
      node = node.parent;
      continue;
    }
    const cls = /class="([^"]*)"/.exec(attrs);
    const id = /id="([^"]*)"/.exec(attrs);
    const el = {
      tag,
      classes: cls ? cls[1].split(/\s+/) : [],
      id: id ? id[1] : '',
      children: [],
      parent: node,
    };
    node.children.push(el);
    node = el;
  }
  return root;
}

function matchesCompound(el, compound) {
  for (const [, kind, name] of compound.matchAll(/([.#]?)([\w-]+)/g)) {
    if (kind === '.' && !el.classes.includes(name)) return false;
    if (kind === '#' && el.id !== name) return false;
    if (kind === '' && el.tag !== name) return false;
  }
  return true;
}

function matches(el, selector) {
  return selector.split(',').some((part) => {
    const steps = part.trim().split(/\s+/).reverse();
    if (!matchesCompound(el, steps[0])) return false;
    let at = el.parent;
    for (const step of steps.slice(1)) {
      while (at && !matchesCompound(at, step)) at = at.parent;
      if (!at) return false;
      at = at.parent;
    }
    return true;
  });
}

function querySelector(root, selector) {
  for (const child of root.children) {
    if (matches(child, selector)) return child;
    const hit = querySelector(child, selector);
    if (hit) return hit;
  }
  return null;
}

// 0.5.4 breadcrumb: siblings ytp-injected-control:48, ytp-remote-button:0,
// ytp-button:0 (ours), ytp-fullscreen-button:48. The injected control's
// contents are what YouTube's page app renders into it.
const MIGRATED_BAR = `
<div class="ytp-right-controls">
  <div class="ytp-right-controls-left">
    <button class="ytp-subtitles-button ytp-button"></button>
    <button class="ytp-button ytp-settings-button"></button>
  </div>
  <div class="ytp-right-controls-right">
    <div class="ytp-injected-control ytp-injected-control-theater_mode_button">
      <yt-theater-mode-button class="ytwTheaterModeButtonHost">
        <button class="ytwPlayerIconButtonHost ytdWatchPlayerControlsMigrationButton"></button>
      </yt-theater-mode-button>
    </div>
    <button class="ytp-remote-button ytp-button"></button>
    <button id="wfs-button" class="ytp-button wfs-button"></button>
    <button class="ytp-fullscreen-button ytp-button"></button>
  </div>
</div>`;

// The same group without the migration, as the delhi player renders it.
const LEGACY_BAR = `
<div class="ytp-right-controls">
  <div class="ytp-right-controls-right">
    <button class="ytp-size-button ytp-button"></button>
    <button class="ytp-remote-button ytp-button"></button>
    <button id="wfs-button" class="ytp-button wfs-button"></button>
    <button class="ytp-fullscreen-button ytp-button"></button>
  </div>
</div>`;

test('the migrated bar resolves to the injected theater button', () => {
  const btn = querySelector(parse(MIGRATED_BAR), WFS_THEATER_BUTTON);
  assert.ok(btn, 'no theater control found');
  assert.equal(btn.tag, 'button');
  assert.ok(btn.classes.includes('ytwPlayerIconButtonHost'));
});

test('the legacy bar still resolves to the size button', () => {
  const btn = querySelector(parse(LEGACY_BAR), WFS_THEATER_BUTTON);
  assert.ok(btn.classes.includes('ytp-size-button'));
});

test('an injected control that renders nothing is not a theater button', () => {
  // YouTube leaves the slot empty while theater mode is unavailable, which is
  // the 0.5.4 report with ytp-injected-control:0.
  const empty = MIGRATED_BAR.replace(/<yt-theater-mode-button[\s\S]*?<\/yt-theater-mode-button>/, '');
  assert.equal(querySelector(parse(empty), WFS_THEATER_BUTTON), null);
});

function ourButton() {
  const el = querySelector(parse(MIGRATED_BAR), '#wfs-button');
  el.matches = (selector) => {
    if (selector.includes('::')) throw new SyntaxError('pseudo-element');
    return matches(el, selector);
  };
  return el;
}

const rule = (selectorText, display) => ({ selectorText, style: { display } });

test('a YouTube rule hiding the button is reported with its selector', () => {
  const sheets = [{
    href: 'https://www.youtube.com/s/player/e03ac44d/www-player.css',
    cssRules: [
      rule('.ytp-delhi-modern .ytp-button.ytp-expand-right-bottom-section-button', 'none'),
      rule('.html5-main-video::-webkit-media-controls', 'none'),
      rule('.ytp-right-controls-right .ytp-button', 'flex'),
      rule('.ytp-right-controls-right .ytp-button', 'none'),
    ],
  }];
  assert.deepEqual(wfsHidingRule(ourButton(), sheets), {
    source: 'www.youtube.com',
    selector: '.ytp-right-controls-right .ytp-button',
  });
});

test('a rule from anywhere else is reported without its selector', () => {
  const style = [{ href: null, cssRules: [rule('#wfs-button', 'none')] }];
  assert.deepEqual(wfsHidingRule(ourButton(), style), { source: 'inline' });
  const other = [{ href: 'https://example.com/a.css', cssRules: [rule('.wfs-button', 'none')] }];
  assert.deepEqual(wfsHidingRule(ourButton(), other), { source: 'other' });
});

test('media rules count only while their query matches', () => {
  const sheets = [{
    href: 'https://www.youtube.com/s/player/e03ac44d/www-player.css',
    cssRules: [{ media: { mediaText: '(max-width: 400px)' }, cssRules: [rule('.wfs-button', 'none')] }],
  }];
  assert.equal(wfsHidingRule(ourButton(), sheets, () => false), null);
  assert.equal(wfsHidingRule(ourButton(), sheets, () => true).selector, '.wfs-button');
});

test('unreadable sheets are skipped, and nothing found is null', () => {
  const crossOrigin = {
    href: 'https://fonts.googleapis.com/css',
    get cssRules() {
      throw new Error('SecurityError');
    },
  };
  assert.equal(wfsHidingRule(ourButton(), [crossOrigin]), null);
});
