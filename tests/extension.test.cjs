const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const Folders = vm.runInNewContext(read('folders.js') + '\nFolders');
const lang = vm.runInNewContext(read('i18n.js') + '\nIGDL');

test('manifest loads the catalog before the UI and references real files', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.content_scripts.at(-1).js, ['i18n.js', 'folders.js', 'content.js']);
  for (const f of [...m.content_scripts.flatMap(c => c.js), m.background.service_worker,
    m.action.default_popup, ...Object.values(m.icons), 'popup.css', 'popup.js', 'offscreen.html', 'offscreen.js']) {
    assert.ok(read(f).length);
  }
  assert.match(read('popup.html'), /i18n\.js[\s\S]*popup\.js/);
});

test('all languages have the same placeholders and cover UI keys', () => {
  const fields = s => (s.match(/\{\d+\}/g) || []).sort();
  for (const values of Object.values(lang.messages)) {
    assert.equal(values.length, Object.keys(lang.languages).length);
    for (const text of values) {
      assert.ok(text.trim());
      assert.deepEqual(fields(text), fields(values[0]));
    }
  }
  for (const file of ['popup.html', 'popup.js', 'content.js']) {
    for (const [, key] of read(file).matchAll(/(?:data-(?:msg|label)="|\bt\(')(\w+)/g)) {
      assert.ok(Object.hasOwn(lang.messages, key), key);
    }
  }
  assert.equal(lang.translate('xx', 'all'), 'Download all');
  assert.equal(lang.translate('tr', 'canceled'), 'İndirme iptal edildi');
  assert.equal(lang.translate('de', 'progress', 2, 5), 'Verarbeitet: 2 von 5');
});

test('browser failures map to actionable messages', () => {
  for (const [error, key] of Object.entries({
    FILE_NO_SPACE: 'space', FILE_ACCESS_DENIED: 'blocked', NETWORK_TIMEOUT: 'network',
    USER_CANCELED: 'canceled', 'HTTP 403': 'expired', 'HTTP 429': 'limit', other: 'failed'
  })) assert.equal(lang.errorKey(error), key);
});

function worker(download) {
  const events = [], requests = [];
  const listener = () => ({ addListener(fn) { this.fire = fn; } });
  const changed = listener();
  const chrome = {
    runtime: { id: 'test', onMessage: listener(), sendMessage: async m => { requests.push(m); } },
    downloads: { download, onChanged: changed, onDeterminingFilename: listener() },
    storage: { sync: { get: (defaults, cb) => cb(defaults) }, onChanged: listener() },
    tabs: { sendMessage: async (_, msg) => events.push(msg) },
    offscreen: { hasDocument: async () => true }
  };
  const ctx = vm.createContext({ chrome, URL, Folders, IGDL: lang, importScripts() {} });
  vm.runInContext(read('background.js'), ctx);
  const submit = token => ctx.enqueue({ token, page: '/stories/demo/1/', meta: {kind:'video'},
    url: 'https://cdninstagram.com/clip.mp4?x=1' }, {tab:{id:1}});
  return { submit, events, requests, changed, ctx };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('canceling the save dialog never starts another download', async () => {
  const w = worker(async () => { throw Error('User cancelled'); });
  w.submit('one');
  await tick();
  assert.equal(w.events.at(-1).state, 'canceled');
  assert.equal(w.requests.length, 0);
});

test('canceled download event is terminal and filename has the owner', async () => {
  let name;
  const w = worker(async opts => { name = opts.filename; return 42; });
  w.submit('one');
  await tick();
  assert.equal(name, 'Instagram/demo/demo_clip.mp4');
  await w.changed.fire({id:42, state:{current:'interrupted'}, error:{current:'USER_CANCELED'}});
  assert.equal(w.events.at(-1).state, 'canceled');
  assert.equal(w.requests.length, 0);
});

test('unresolved save prompts count against the concurrency limit', async () => {
  const pending = [];
  const w = worker(() => new Promise(resolve => pending.push(resolve)));
  for (let i=1; i<=5; i++) w.submit(String(i));
  assert.equal(pending.length, 3);
  pending[0](42);
  await tick();
  await w.changed.fire({id:42, state:{current:'complete'}});
  assert.equal(pending.length, 4);
});

test('folder normalization rejects traversal, absolute paths and device names', () => {
  for (const bad of ['../docs', '/root', 'C:\\temp', 'a//b', 'test/con.txt', 'a/.', 'a/NUL']) {
    assert.equal(Folders.normalize(bad), null);
  }
  assert.equal(Folders.normalize('My Photos\\Stories'), 'My Photos/Stories');
  assert.equal(Folders.rootOf('D:\\Files\\My Photos\\user\\a (1).jpg', 'My Photos/user/a.jpg'), 'D:/Files');
  assert.equal(Folders.rootOf('/tmp/a.jpg', 'My Photos/user/a.jpg'), null);
});
