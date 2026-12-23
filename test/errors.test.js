// node --test
//
// Breakage reports leave the user's machine, so the promise in the privacy
// policy lives here: nothing goes out without consent, and what does go out
// never carries the page address, the video, its title or anything typed. None
// of that shows up in a manual click-through, where a leak looks exactly like a
// report working. errors.js builds the event in the page, background.js checks
// consent again and sends it; both run here against a stub of the extension
// API.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const ERRORS = fs.readFileSync(path.join(ROOT, 'errors.js'), 'utf8');
const BACKGROUND = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');

// The moz-extension id is random per install, so it identifies a device.
const ORIGIN = 'moz-extension://11111111-2222-3333-4444-555555555555/';
const VIDEO_ID = 'dQw4w9WgXcQ';
const WATCH_URL = 'https://www.youtube.com/watch?v=' + VIDEO_ID;
const TITLE = 'Never Gonna Give You Up';
const TYPED = 'my private search';
const PRIVATE = [VIDEO_ID, 'youtube.com/watch', TITLE, TYPED, '11111111'];

function assertNothingPrivate(value) {
  const json = JSON.stringify(value);
  for (const secret of PRIVATE) assert.ok(!json.includes(secret), 'report contains ' + secret);
}

// Loads errors.js into a fake page. Storage answers only when loadSettings()
// is called, the way the real callback arrives after the scripts have run.
function page({ consent = true, href = WATCH_URL, sendMessage, storageThrows = false } = {}) {
  const listeners = {};
  const changeListeners = [];
  const sent = [];
  let answerStorage = () => {};
  const window = { addEventListener: (type, fn) => { listeners[type] = fn; } };
  const chrome = {
    runtime: {
      getURL: (p) => ORIGIN + p,
      sendMessage: sendMessage || ((msg) => { sent.push(msg.event); return Promise.resolve(); }),
    },
    storage: {
      sync: {
        get: (defaults, cb) => {
          if (storageThrows) throw new Error('storage is not available');
          answerStorage = () => cb({ ...defaults, healthReporting: consent });
        },
      },
      onChanged: { addListener: (fn) => changeListeners.push(fn) },
    },
  };
  vm.runInNewContext(ERRORS, { window, location: { href }, chrome });
  return {
    sent,
    loadSettings: () => answerStorage(),
    setConsent: (on) => changeListeners.forEach((fn) => fn({ healthReporting: { newValue: on } }, 'sync')),
    throwError: (error) => listeners.error({ error }),
    reject: (reason) => listeners.unhandledrejection({ reason }),
    report: (broken) => window.wfsReport(broken),
    crumb: (...args) => window.wfsCrumb(...args),
  };
}

function ready(options) {
  const p = page(options);
  p.loadSettings();
  return p;
}

// An error thrown by our own code, in V8's stack format, with a YouTube frame
// in the middle the way a MutationObserver callback looks.
function ours(message, line = 120, name = 'TypeError') {
  return Object.assign(new Error(message), {
    name,
    stack: [
      name + ': ' + message,
      '    at applySettings (' + ORIGIN + 'content.js:' + line + ':9)',
      '    at Ra (https://www.youtube.com/s/desktop/12ab/jsbin/desktop_polymer.js:4:11)',
      '    at scheduleWork (' + ORIGIN + 'content.js:900:5)',
    ].join('\n'),
  });
}

// --- Consent -------------------------------------------------------------------

test('nothing is sent while the setting is off', () => {
  const p = ready({ consent: false });
  p.report(['buttonNotInjected']);
  p.throwError(ours('boom'));
  assert.deepEqual(p.sent, []);
});

test('turning the setting off mid-session stops reports', () => {
  const p = ready();
  p.setConsent(false);
  p.report(['buttonNotInjected']);
  assert.deepEqual(p.sent, []);
});

test('turning the setting on mid-session starts them', () => {
  const p = ready({ consent: false });
  p.setConsent(true);
  p.report(['buttonNotInjected']);
  assert.equal(p.sent.length, 1);
});

test('a failure before the setting has loaded is sent once consent is known', () => {
  // errors.js is loaded first so that content.js's own startup is covered,
  // and the storage answer only arrives after that startup has run.
  const p = page();
  p.throwError(ours('thrown during startup'));
  assert.deepEqual(p.sent, []);
  p.loadSettings();
  assert.equal(p.sent.length, 1);
});

test('a failure before the setting has loaded is dropped when it is off', () => {
  const p = page({ consent: false });
  p.throwError(ours('thrown during startup'));
  p.report(['buttonNotInjected']);
  p.loadSettings();
  p.setConsent(true);
  assert.deepEqual(p.sent, []);
});

test('without storage consent cannot be confirmed, so nothing is sent', () => {
  const p = page({ storageThrows: true });
  p.report(['buttonNotInjected']);
  p.throwError(ours('boom'));
  assert.deepEqual(p.sent, []);
});

// --- Contents ------------------------------------------------------------------

test('a report never carries the page address, video, title or typed text', () => {
  const p = ready();
  p.crumb('ui', 'enter windowed fullscreen', { theater: true, chat: false });
  p.throwError(ours('Failed to load ' + WATCH_URL + ' "' + TITLE + '" after typing ' + TYPED));
  p.report(['buttonNotInjected']);
  assert.equal(p.sent.length, 2);
  assertNothingPrivate(p.sent);
});

test('an exception keeps its type and where in our code it was thrown', () => {
  const p = ready();
  p.throwError(ours('anything'));
  const [exception] = p.sent[0].exception.values;
  assert.equal(exception.type, 'TypeError');
  assert.equal(exception.value, 'in content.js:120');
  assert.equal(p.sent[0].level, 'error');
  assert.equal(p.sent[0].tags.signal, 'exception');
});

test('frames drop page scripts and the per-install id, in both browsers\' formats', () => {
  const p = ready();
  const err = new Error('x');
  err.stack = [
    'applySettings@' + ORIGIN + 'content.js:120:9',
    'Ra@https://www.youtube.com/s/desktop/12ab/jsbin/desktop_polymer.js:4:11',
    'scheduleWork@' + ORIGIN + 'content.js:900:5',
  ].join('\n');
  p.throwError(err);
  p.throwError(ours('y', 130));
  for (const event of p.sent) {
    const { frames } = event.exception.values[0].stacktrace;
    // Oldest first, the way Sentry renders them.
    assert.deepEqual(frames.map((f) => f.function), ['scheduleWork', 'applySettings']);
    assert.deepEqual(frames.map((f) => f.filename), ['app:///content.js', 'app:///content.js']);
  }
  assertNothingPrivate(p.sent);
  assert.ok(!JSON.stringify(p.sent).includes('desktop_polymer'));
});

test('a selector report names what broke, grouped by what broke', () => {
  const p = ready();
  p.report(['menuItemsNotInjected', 'buttonNotInjected']);
  const [event] = p.sent;
  assert.equal(event.level, 'warning');
  assert.equal(event.message.formatted, 'Health check failed: buttonNotInjected, menuItemsNotInjected');
  assert.deepEqual(event.fingerprint, ['selector-health', 'buttonNotInjected', 'menuItemsNotInjected']);
  assert.deepEqual(event.tags, { surface: 'content', signal: 'selector-health' });
});

test('a report from the settings page says so', () => {
  const p = ready({ href: ORIGIN + 'options.html' });
  p.report(['x']);
  assert.equal(p.sent[0].tags.surface, 'options');
});

test('breadcrumbs keep only the last twenty', () => {
  const p = ready();
  for (let i = 0; i < 25; i++) p.crumb('ui', 'step ' + i);
  p.report(['x']);
  const messages = p.sent[0].breadcrumbs.values.map((c) => c.message);
  assert.equal(messages.length, 20);
  assert.equal(messages[0], 'step 5');
  assert.equal(messages[19], 'step 24');
});

test('a report carries the breadcrumbs as they were when it was made', () => {
  const p = ready();
  p.crumb('ui', 'before');
  p.report(['x']);
  p.crumb('ui', 'after');
  assert.deepEqual(p.sent[0].breadcrumbs.values.map((c) => c.message), ['before']);
});

test('YouTube\'s own errors are not reported', () => {
  const p = ready();
  const theirs = new Error('theirs');
  theirs.stack = 'Error: theirs\n    at Ra (https://www.youtube.com/s/desktop/12ab/jsbin/desktop_polymer.js:4:11)';
  p.throwError(theirs);
  p.reject(theirs);
  p.reject('a rejection with no stack');
  p.throwError(undefined);
  assert.deepEqual(p.sent, []);
});

test('an unhandled rejection from our code is reported like a throw', () => {
  const p = ready();
  p.reject(ours('rejected'));
  assert.equal(p.sent[0].exception.values[0].mechanism.type, 'onerror');
});

// --- Dedupe and caps -----------------------------------------------------------

test('the same selector report is sent once per page, in any order', () => {
  const p = ready();
  p.report(['a', 'b']);
  p.report(['b', 'a']);
  assert.equal(p.sent.length, 1);
});

test('an exception thrown in a loop is sent once', () => {
  const p = ready();
  for (let i = 0; i < 1000; i++) p.throwError(ours('loop'));
  assert.equal(p.sent.length, 1);
});

test('the same type thrown in two places is two reports', () => {
  const p = ready();
  p.throwError(ours('x', 120));
  p.throwError(ours('x', 340));
  assert.equal(p.sent.length, 2);
});

test('different selector reports stay separate', () => {
  const p = ready();
  p.report(['a']);
  p.report(['a', 'b']);
  assert.equal(p.sent.length, 2);
});

test('no more than five reports leave one page', () => {
  const p = ready();
  for (let i = 0; i < 8; i++) p.report(['signal' + i]);
  for (let i = 0; i < 3; i++) p.throwError(ours('x', 500 + i));
  assert.equal(p.sent.length, 5);
});

test('failures held during startup are deduped and capped the same way', () => {
  const p = page();
  for (let i = 0; i < 1000; i++) p.throwError(ours('loop'));
  for (let i = 0; i < 8; i++) p.report(['signal' + i]);
  p.loadSettings();
  assert.equal(p.sent.length, 5);
  assert.equal(p.sent.filter((e) => e.exception).length, 1);
});

test('a report held back for lack of consent is not counted', () => {
  const p = ready({ consent: false });
  for (let i = 0; i < 8; i++) p.report(['signal' + i]);
  p.setConsent(true);
  p.report(['signal0']);
  assert.equal(p.sent.length, 1);
});

// --- When the message or the network fails -------------------------------------

async function unhandledRejectionsDuring(fn) {
  const seen = [];
  const onRejection = (reason) => seen.push(reason);
  process.on('unhandledRejection', onRejection);
  try {
    await fn();
    await new Promise((resolve) => setTimeout(resolve, 10));
  } finally {
    process.off('unhandledRejection', onRejection);
  }
  return seen;
}

test('a page whose extension was updated away drops the report quietly', () => {
  const p = ready({
    sendMessage: () => { throw new Error('Extension context invalidated.'); },
  });
  assert.doesNotThrow(() => p.report(['x']));
  assert.doesNotThrow(() => p.throwError(ours('y')));
});

test('a background that cannot be reached does not become an unhandled rejection', async () => {
  const seen = await unhandledRejectionsDuring(() => {
    const p = ready({
      sendMessage: () => Promise.reject(new Error('Could not establish connection. Receiving end does not exist.')),
    });
    p.report(['x']);
  });
  assert.deepEqual(seen, []);
});

// Loads background.js with consent set as given and returns what it sent.
function background({ healthReporting = true, perms = {}, fetch } = {}) {
  const requests = [];
  const synced = {};
  let onMessage;
  let onRemoved;
  const event = () => ({ addListener() {} });
  const chrome = {
    runtime: {
      getManifest: () => ({ version: '1.2.0' }),
      onMessage: { addListener: (fn) => { onMessage = fn; } },
      onInstalled: event(),
    },
    permissions: {
      getAll: async () => perms,
      onRemoved: { addListener: (fn) => { onRemoved = fn; } },
    },
    storage: {
      sync: {
        get: async (defaults) => ({ ...defaults, healthReporting }),
        set: async (values) => { Object.assign(synced, values); },
      },
    },
  };
  const send = fetch || (async (url, init) => { requests.push({ url, init }); });
  vm.runInNewContext(BACKGROUND, { chrome, crypto, fetch: send, URL });
  return {
    requests,
    synced,
    revoke: (removed) => onRemoved(removed),
    async deliver(event) {
      onMessage({ type: 'wfs-event', event });
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

const EVENT = { level: 'warning', message: { formatted: 'Health check failed: x' }, tags: { surface: 'content' } };

test('the background sends nothing while the setting is off', async () => {
  const bg = background({ healthReporting: false });
  await bg.deliver(EVENT);
  assert.deepEqual(bg.requests, []);
});

test('in Firefox the setting is not enough without the data permission', async () => {
  const bg = background({ perms: { data_collection: [] } });
  await bg.deliver(EVENT);
  assert.deepEqual(bg.requests, []);
});

test('in Firefox the setting and the data permission together send', async () => {
  const bg = background({ perms: { data_collection: ['technicalAndInteraction'] } });
  await bg.deliver(EVENT);
  assert.equal(bg.requests.length, 1);
});

test('in Chrome, which has no data permission, the setting is consent', async () => {
  const bg = background({ perms: { permissions: ['storage'] } });
  await bg.deliver(EVENT);
  assert.equal(bg.requests.length, 1);
});

test('withdrawing the Firefox permission turns the setting off', () => {
  const bg = background();
  bg.revoke({ data_collection: ['technicalAndInteraction'] });
  assert.equal(bg.synced.healthReporting, false);
});

test('the request carries no referrer, cookies or page address', async () => {
  const bg = background();
  await bg.deliver(EVENT);
  const [{ url, init }] = bg.requests;
  assert.equal(init.credentials, 'omit');
  assert.equal(init.referrerPolicy, 'no-referrer');
  assert.equal(init.mode, 'no-cors');
  assert.ok(url.startsWith('https://glitchtip.dorzairi.com/'));
  const [header, item, payload] = init.body.split('\n').map((line) => JSON.parse(line));
  assert.equal(header.event_id, payload.event_id);
  assert.equal(item.type, 'event');
  assert.equal(payload.release, 'window-fullscreen-for-youtube@1.2.0');
  assert.equal(payload.message.formatted, 'Health check failed: x');
  assert.equal(payload.request, undefined);
  assert.equal(payload.user, undefined);
  assertNothingPrivate(init.body);
});

test('a network failure is dropped, not retried or thrown', async () => {
  let calls = 0;
  const seen = await unhandledRejectionsDuring(async () => {
    const bg = background({ fetch: async () => { calls += 1; throw new TypeError('NetworkError when attempting to fetch resource.'); } });
    await bg.deliver(EVENT);
    await bg.deliver(EVENT);
  });
  assert.deepEqual(seen, []);
  assert.equal(calls, 2, 'one request per report, no retries');
});
