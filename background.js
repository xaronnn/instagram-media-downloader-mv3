/* IG Media Downloader - service worker.
 * Concurrency-limited download queue + header-aware fetch fallback via offscreen document.
 */
'use strict';

importScripts('i18n.js', 'folders.js');
const running = new Set();
const DEFAULTS = { concurrency: 3, subfolder: 'Instagram', enabled: true };
const ALLOWED_HOSTS = [
  'instagram.com',
  'www.instagram.com',
  'cdninstagram.com',
  'fbcdn.net'
];

const queue = {
  settings: Object.assign({}, DEFAULTS),
  jobs: [],
  active: new Map(),
  ready: null
};
let settingsLoaded = false;

function loadSettings() {
  queue.ready = new Promise((resolve) => {
    try {
      chrome.storage.sync.get(DEFAULTS, (v) => {
        queue.settings = Object.assign({}, DEFAULTS, v || {});
        settingsLoaded = true;
        resolve(queue.settings);
        pump();
      });
    } catch {
      settingsLoaded = true;
      resolve(queue.settings);
      pump();
    }
  });
  return queue.ready;
}

loadSettings();

try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    for (const [k, v] of Object.entries(changes)) {
      if (k in DEFAULTS) queue.settings[k] = v.newValue;
    }
    pump();
  });
} catch {
  /* ignore */
}

function hostAllowed(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    return ALLOWED_HOSTS.some((h) => host === h || host.endsWith('.' + h));
  } catch {
    return false;
  }
}

function extFromUrl(url, kind) {
  try {
    const p = new URL(url).pathname;
    const m = p.match(/\.(mp4|jpe?g|webp|png|heic|avif)$/i);
    if (m) {
      const e = m[1].toLowerCase();
      return '.' + (e === 'jpeg' ? 'jpg' : e);
    }
  } catch {
    /* ignore */
  }
  return kind === 'video' ? '.mp4' : '.jpg';
}

function normalizeExt(ext, kind) {
  const fallback = kind === 'video' ? '.mp4' : '.jpg';
  const value = String(ext || '').toLowerCase();
  if (kind === 'video') return '.mp4';
  return /\.(jpe?g|png)$/i.test(value) ? (value === '.jpeg' ? '.jpg' : value) : fallback;
}

function sanitize(s, max) {
  const out = String(s == null ? '' : s)
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .replace(/\.+$/, '');
  return out.slice(0, max || 64) || '';
}

function buildFilename(meta, url, page) {
  const m = meta || {};
  const kind = m.kind === 'video' ? 'video' : 'image';
  const ext = normalizeExt(
    m.ext && /^\.[a-z0-9]{2,5}$/i.test(m.ext) ? m.ext : extFromUrl(url, kind),
    kind
  );
  const story = page?.match(/^\/stories\/(?!highlights(?:\/|$))([\w.]+)/i)?.[1];
  const user = sanitize(String(m.username || story || 'instagram').replace(/^@/, ''), 48) || 'instagram';
  let name = new URL(url).pathname.split('/').pop();
  try { name = decodeURIComponent(name); } catch { /* keep encoded name */ }
  const original = sanitize(name.replace(/\.(mp4|jpe?g|png|webp|avif|heic)$/i, ''), 240);
  const fallback = sanitize([m.code || m.pk || Date.now(), m.index].filter(Boolean).join('_'), 64);
  const stem = original || fallback;
  const prefix = user + '_';
  const base = (stem.toLowerCase().startsWith(prefix.toLowerCase()) ? stem : prefix + stem)
    .slice(0, 240 - ext.length);

  const folder = Folders.normalize(queue.settings.subfolder) || 'Instagram';
  const directory = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(user) ? '_' + user : user;
  return folder + '/' + directory + '/' + base + ext;
}

// Filename determination can run before download() resolves with the ID.
const starting = new Set();
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  if (item.byExtensionId !== chrome.runtime.id) return suggest();
  const job = queue.active.get(item.id) || [...starting].find(j => j.source === item.url);
  if (!job) return suggest();
  suggest({ filename: job.filename, conflictAction: 'uniquify' });
});

async function saveMedia(job, source) {
  job.source = source;
  starting.add(job);
  try {
    const id = await chrome.downloads.download({
      url: source, filename: job.filename, conflictAction: 'uniquify', saveAs: false
    });
    if (typeof id !== 'number') throw new Error('download rejected');
    job.downloadId = id;
    queue.active.set(id, job);
    notify(job, 'started');
  } finally {
    starting.delete(job);
  }
}

/* ---------------- offscreen fetch fallback ---------------- */

let offscreenCreating = null;

async function ensureOffscreen() {
  if (chrome.offscreen && chrome.offscreen.hasDocument) {
    const has = await chrome.offscreen.hasDocument();
    if (has) return;
  }
  if (!offscreenCreating) {
    offscreenCreating = chrome.offscreen
      .createDocument({
        url: 'offscreen.html',
        reasons: ['BLOBS'],
        justification: 'Fetch Instagram media with proper headers and hand a blob URL to downloads'
      })
      .finally(() => {
        offscreenCreating = null;
      });
  }
  await offscreenCreating;
}

function notify(job, state, error) {
  if (!job.tabId) return;
  try {
    chrome.tabs
      .sendMessage(job.tabId, {
        type: 'igdl:status',
        token: job.token,
        state,
        url: job.url,
        error: error || null
      })
      .catch(() => {});
  } catch {
    /* ignore */
  }
}

function finish(job, ok, error) {
  if (!running.delete(job)) return;
  const key = ok ? 'completed' : IGDL.errorKey(error);
  notify(job, ok || key === 'canceled' ? key : 'error', ok ? null : key);
  if (job.offscreenBlob) revokeBlob(job);
  pump();
}

function revokeBlob(job) {
  const token = job.token;
  job.offscreenBlob = null;
  try {
    chrome.runtime
      .sendMessage({ target: 'igdl-offscreen', type: 'revoke', token })
      .catch(() => {});
  } catch {
    /* ignore */
  }
}

async function offscreenFallback(job, reason) {
  try {
    await ensureOffscreen();
    const resp = await chrome.runtime.sendMessage({
      target: 'igdl-offscreen',
      type: 'fetch',
      url: job.url,
      token: job.token
    });
    if (!resp || !resp.ok || !resp.blobUrl) {
      throw new Error((resp && resp.error) || 'fetch failed');
    }
    job.offscreenBlob = resp.blobUrl;
    job.attempts = (job.attempts || 0) + 1;
    await saveMedia(job, resp.blobUrl);
  } catch (err) {
    finish(job, false, String((err && err.message) || err || reason || 'fallback failed'));
  }
}

async function startJob(job) {
  job.attempts = (job.attempts || 0) + 1;
  try {
    await saveMedia(job, job.url);
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (job.attempts < 3 && /network|server_forbidden|failed to fetch/i.test(msg) && IGDL.errorKey(msg) !== 'canceled') offscreenFallback(job, msg).catch(() => finish(job, false, msg));
    else finish(job, false, msg);
  }
}

function pump() {
  if (!settingsLoaded) return;
  const limit = Math.min(8, Math.max(1, Number(queue.settings.concurrency) || 3));
  while (running.size < limit && queue.jobs.length) {
    const job = queue.jobs.shift();
    running.add(job);
    startJob(job).catch((err) => finish(job, false, String((err && err.message) || err)));
  }
}

chrome.downloads.onChanged.addListener(async (delta) => {
  const job = queue.active.get(delta.id);
  if (!job) return;
  const state = delta.state && delta.state.current;
  if (state === 'complete') {
    queue.active.delete(delta.id);
    finish(job, true);
    try {
      const [file] = await chrome.downloads.search({ id: delta.id });
      const root = file?.filename && Folders.rootOf(file.filename, job.filename);
      if (root) await chrome.storage.local.set({ downloadRoot: root });
    } catch { /* The browser may already have removed the download record. */ }
  } else if (state === 'interrupted') {
    queue.active.delete(delta.id);
    let err = delta.error?.current;
    if (!err) {
      try {
        const [item] = await chrome.downloads.search({ id: delta.id });
        err = item?.error;
      } catch { /* Unknown interruptions are terminal. */ }
    }
    if (!job.offscreenBlob && /^(NETWORK_(FAILED|TIMEOUT|DISCONNECTED)|SERVER_(FORBIDDEN|UNAUTHORIZED))$/.test(err)) {
      await offscreenFallback(job, err);
    } else {
      finish(job, false, err);
    }
  }
});

function enqueue(msg, sender) {
  const url = String(msg.url || '');
  if (!hostAllowed(url)) return { ok: false, error: 'unsupported url' };
  const filename = buildFilename(msg.meta || {}, url, msg.page || '');
  const job = {
    url,
    filename,
    token: String(msg.token || Date.now().toString(36)),
    tabId: sender && sender.tab ? sender.tab.id : null,
    page: msg.page || '',
    attempts: 0,
    offscreenBlob: null
  };
  queue.jobs.push(job);
  pump();
  return { ok: true, token: job.token, queued: queue.jobs.length, active: running.size };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.target === 'igdl-offscreen') return;

  if (msg.type === 'igdl:download') {
    sendResponse(enqueue(msg, sender));
    return;
  }
  if (msg.type === 'igdl:stats') {
    sendResponse({ queued: queue.jobs.length, active: running.size });
    return;
  }
  if (msg.type === 'igdl:settings') {
    sendResponse({ settings: queue.settings });
    return;
  }
});
