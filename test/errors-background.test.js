// node --test
//
// The background half of breakage reports: background.js checks consent again
// before anything leaves the machine and sends the event. The page half, what
// errors.js builds and when, is in errors.test.js. Both run against a stub of
// the extension API.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const BACKGROUND = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');

const VIDEO_ID = 'dQw4w9WgXcQ';
const TITLE = 'Never Gonna Give You Up';
const TYPED = 'my private search';
const PRIVATE = [VIDEO_ID, 'youtube.com/watch', TITLE, TYPED, '11111111'];

function assertNothingPrivate(value) {
  const json = JSON.stringify(value);
  for (const secret of PRIVATE) assert.ok(!json.includes(secret), 'report contains ' + secret);
}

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
