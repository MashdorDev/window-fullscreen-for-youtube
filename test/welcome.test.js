// node --test
//
// The welcome tab opens once, on a fresh install. Opening it on every update
// would put a tab in front of every existing user each release, and the
// install branch also has to keep recording lastSeenVersion, or a new user's
// first update shows highlights from releases they never had.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const BACKGROUND = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');

// Runs background.js against a stub of the extension API and returns what the
// onInstalled handler did.
function install(details, stored = {}) {
  const opened = [];
  const local = { ...stored };
  let onInstalled;
  const event = () => ({ addListener() {} });
  const chrome = {
    runtime: {
      getManifest: () => ({ version: '1.2.0' }),
      onMessage: event(),
      onInstalled: { addListener: (fn) => { onInstalled = fn; } },
    },
    permissions: { onRemoved: event() },
    storage: {
      local: {
        get: async (defaults) => ({ ...defaults, ...local }),
        set: async (values) => { Object.assign(local, values); },
      },
    },
    tabs: { create: async (props) => { opened.push(props.url); } },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
  };
  vm.runInNewContext(BACKGROUND, { chrome, crypto, fetch });
  onInstalled(details);
  return { opened, local };
}

test('a fresh install opens the welcome page', () => {
  assert.deepEqual(install({ reason: 'install' }).opened, ['welcome.html']);
});

test('a fresh install still records the running version for the update notice', () => {
  assert.equal(install({ reason: 'install' }).local.lastSeenVersion, '1.2.0');
});

test('an update does not open the welcome page', () => {
  assert.deepEqual(install({ reason: 'update', previousVersion: '1.1.0' }).opened, []);
});

test('a browser update or reload does not open the welcome page', () => {
  assert.deepEqual(install({ reason: 'browser_update' }).opened, []);
  assert.deepEqual(install({ reason: 'chrome_update' }).opened, []);
  assert.deepEqual(install({ reason: 'update', previousVersion: '1.2.0' }).opened, []);
});

test('the welcome page only loads files that ship', () => {
  const html = fs.readFileSync(path.join(ROOT, 'welcome.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((m) => m[1]);
  const { ignoreFiles } = require('../web-ext-config.cjs');
  assert.ok(refs.includes('welcome.js'));
  for (const ref of refs) {
    assert.ok(fs.existsSync(path.join(ROOT, ref)), ref + ' is referenced but missing');
    assert.ok(!ignoreFiles.includes(ref.split('/')[0]), ref + ' is left out of the package');
  }
});
