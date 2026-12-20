/* IG Media Downloader - offscreen document.
 * Fetches media with Instagram cookies/referrer (bypasses CORS via host permissions)
 * and exposes a blob URL that chrome.downloads can consume.
 */
'use strict';

const blobs = new Map();

async function fetchBlob(url, token) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      referrer: 'https://www.instagram.com/',
      referrerPolicy: 'strict-origin-when-cross-origin',
      signal: ctrl.signal,
      headers: {
        Accept: '*/*',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    if (!blob.size) throw new Error('empty body');
    const blobUrl = URL.createObjectURL(blob);
    blobs.set(token, blobUrl);
    return { ok: true, blobUrl, size: blob.size, type: blob.type || '' };
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object' || msg.target !== 'igdl-offscreen') return;

  if (msg.type === 'fetch') {
    const token = String(msg.token || '');
    fetchBlob(String(msg.url || ''), token).then(
      (r) => sendResponse(r),
      (err) => sendResponse({ ok: false, error: String((err && err.message) || err) })
    );
    return true;
  }

  if (msg.type === 'revoke') {
    const token = String(msg.token || '');
    const u = blobs.get(token);
    if (u) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        /* ignore */
      }
      blobs.delete(token);
    }
    sendResponse({ ok: true });
    return;
  }
});
