/* IG Media Downloader - MAIN world hook.
 * Captures Instagram GraphQL/API media payloads, maps them by shortcode / pk,
 * and resolves the exact media behind a clicked DOM element (React fiber first,
 * cache second, element src last). Never guesses between two candidates.
 */
(() => {
  'use strict';
  if (window.__IGDL_HOOK__) return;
  window.__IGDL_HOOK__ = true;

  const MAX_JSON_BYTES = 30 * 1024 * 1024;
  const URL_RE = /^https?:\/\//i;
  const CODE_RE = /^[A-Za-z0-9_-]{5,32}$/;

  /** code -> { code, username, items: [entry] } */
  const posts = new Map();
  /** media pk -> entry */
  const byPk = new Map();
  /** username -> Map(pk -> entry) */
  const byUserStories = new Map();
  /** media pk | "userpk_mediapk" -> entry */
  const storyById = new Map();
  /** highlight reel id -> { id, username, entries: [entry] } */
  const byReel = new Map();

  const isObj = (v) => v !== null && typeof v === 'object';
  const netLog = [];
  const netAll = [];
  function logNet(entry) {
    try {
      netLog.push(entry);
      if (netLog.length > 40) netLog.shift();
    } catch {
      /* ignore */
    }
  }
  function logAll(kind, url) {
    try {
      netAll.push({ kind, url: String(url || '').slice(0, 140), t: Date.now() });
      if (netAll.length > 50) netAll.shift();
    } catch {
      /* ignore */
    }
  }

  function bestCandidate(list) {
    if (!Array.isArray(list)) return null;
    let best = null;
    let area = -1;
    for (const c of list) {
      if (!isObj(c)) continue;
      const url = c.url || c.src;
      if (typeof url !== 'string' || !URL_RE.test(url)) continue;
      const w = Number(c.width) || 0;
      const h = Number(c.height) || 0;
      const a = w * h;
      const bitrate = Number(c.bitrate || c.bit_rate) || 0;
      if (a > area || (a === area && bitrate > best.bitrate)) {
        area = a;
        best = { ...c, url, bitrate };
      }
    }
    return best;
  }

  function pickImage(o) {
    return bestCandidate([bestCandidate(o.image_versions2?.candidates),
      bestCandidate(o.image_versions?.candidates), bestCandidate(o.display_resources),
      { url: o.display_url, ...o.dimensions }]);
  }

  function pickVideo(o) {
    return bestCandidate([bestCandidate(o.video_versions), bestCandidate(o.video_resources),
      { url: o.video_url, ...o.dimensions }]);
  }

  function usernameFrom(o) {
    return (
      (o.user && o.user.username) ||
      (o.owner && o.owner.username) ||
      (o.user_info && o.user_info.username) ||
      null
    );
  }

  function pkFrom(o) {
    if (o.pk !== undefined && o.pk !== null) return String(o.pk);
    if (o.media_id) return String(o.media_id);
    if (typeof o.id === 'string') {
      const parts = o.id.split('_');
      return parts[0] || null;
    }
    return null;
  }

  function entryOf(o, extra) {
    const v = pickVideo(o);
    const i = pickImage(o);
    if (v) {
      const e = {
        kind: 'video',
        url: v.url,
        bitrate: v.bitrate,
        width: Number(v.width) || 0,
        height: Number(v.height) || 0,
        poster: i ? i.url : null,
        duration: Number(o.video_duration) || null,
        pk: pkFrom(o),
        taken_at: Number(o.taken_at) || null,
        username: usernameFrom(o)
      };
      if (extra) Object.assign(e, extra);
      return e;
    }
    if (i) {
      const e = {
        kind: 'image',
        url: i.url,
        width: Number(i.width) || 0,
        height: Number(i.height) || 0,
        pk: pkFrom(o),
        taken_at: Number(o.taken_at) || null,
        username: usernameFrom(o)
      };
      if (extra) Object.assign(e, extra);
      return e;
    }
    return null;
  }

  function carouselChildren(o) {
    if (Array.isArray(o.carousel_media)) return o.carousel_media;
    if (o.carousel_media && Array.isArray(o.carousel_media.media)) return o.carousel_media.media;
    if (Array.isArray(o.edge_sidecar_to_children && o.edge_sidecar_to_children.edges)) {
      return o.edge_sidecar_to_children.edges.map((x) => x && x.node).filter(Boolean);
    }
    return null;
  }

  function upgrade(next) {
    const old = next.pk && byPk.get(String(next.pk));
    if (!old) return;
    const winner = old.kind === next.kind ? bestCandidate([old, next]) :
      (old.kind === 'video' ? old : next);
    for (const entry of [old, next]) {
      for (const key of ['url', 'kind', 'width', 'height', 'bitrate', 'duration', 'poster']) {
        if (winner[key] != null) entry[key] = winner[key];
      }
    }
  }

  function registerPost(o) {
    const code = o.code || o.shortcode;
    if (typeof code !== 'string' || !CODE_RE.test(code)) return;
    if (!code) return;
    const kids = carouselChildren(o);
    const items = [];
    if (kids && kids.length) {
      for (const child of kids) {
        const e = entryOf(child);
        if (e) items.push(e);
      }
    }
    if (!items.length) {
      const e = entryOf(o);
      if (e) items.push(e);
    }
    if (!items.length) return;

    const username = usernameFrom(o);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      it.code = code;
      it._index = i + 1;
      it._postCode = code;
      if (!it.username) it.username = username;
      upgrade(it);
      if (it.pk) byPk.set(String(it.pk), it);
    }
    const prev = posts.get(code);
    if (!prev || prev.items.length < items.length) {
      posts.set(code, {
        code,
        username: username || (prev && prev.username) || null,
        items,
        taken_at: Number(o.taken_at) || null
      });
    } else if (prev.items.length === items.length) {
      prev.username ||= username;
      items.forEach((it, i) => {
        const old = prev.items[i];
        if (old.pk && it.pk && old.pk !== it.pk) return;
        if (old.kind === it.kind) Object.assign(old, bestCandidate([old, it]));
        else if (it.kind === 'video') prev.items[i] = it;
      });
    } else if (!prev.username && username) {
      prev.username = username;
    }
  }

  function registerStoryish(o, ctx) {
    const e = entryOf(o, ctx && ctx.username ? { username: ctx.username } : null);
    if (!e) return;
    const pk = e.pk;
    if (!pk) return;
    if (ctx && ctx.username) e.username = e.username || ctx.username;
    if (ctx && ctx.reelId) e.reelId = String(ctx.reelId);

    upgrade(e);
    storyById.set(String(pk), e);
    if (typeof o.id === 'string') storyById.set(o.id, e);
    byPk.set(String(pk), e);

    if (e.username) {
      let m = byUserStories.get(e.username);
      if (!m) byUserStories.set(e.username, (m = new Map()));
      m.set(String(pk), e);
    }
    if (e.reelId) {
      let r = byReel.get(e.reelId);
      if (!r) byReel.set(e.reelId, (r = { id: e.reelId, username: e.username || null, entries: [] }));
      if (!r.entries.some((x) => x.pk === e.pk)) r.entries.push(e);
      if (!r.username && e.username) r.username = e.username;
    }
  }

  function harvest(root) {
    if (!isObj(root)) return;
    const seen = new WeakSet();
    const stack = [{ v: root, d: 0, username: null, reelId: null, postCode: null, storyCtx: false }];
    let visited = 0;

    while (stack.length && visited < 80000) {
      const { v, d, username, reelId, postCode, storyCtx } = stack.pop();
      if (!isObj(v) || seen.has(v)) continue;
      seen.add(v);
      visited++;

      if (Array.isArray(v)) {
        if (d < 40) {
          for (const it of v) {
            if (isObj(it)) stack.push({ v: it, d: d + 1, username, reelId, postCode, storyCtx });
          }
        }
        continue;
      }

      const ownUser = usernameFrom(v);
      const uname = ownUser || username;
      const ownReel =
        v.items && v.id !== undefined && v.id !== null && !v.code ? String(v.id) : reelId;
      const isReelNode = !!v.items && (v.expiring_at !== undefined || v.latest_reel_media !== undefined || storyCtx);
      const ownStoryCtx = storyCtx || isReelNode;
      const ownCode = v.code || v.shortcode || postCode;
      const hasMedia = !!(v.video_versions || v.video_resources || v.video_url || v.display_url || v.image_versions2 || v.image_versions || v.display_resources || v.carousel_media);

      if (hasMedia) {
        if (ownStoryCtx) {
          registerStoryish(v, { username: uname, reelId: ownReel });
        } else if (ownCode) {
          registerPost(v);
        } else {
          registerStoryish(v, { username: uname, reelId: ownReel });
        }
      }

      if (Array.isArray(v.items)) {
        for (const it of v.items) {
          if (isObj(it)) {
            stack.push({
              v: it,
              d: d + 1,
              username: uname,
              reelId: ownReel,
              postCode: ownStoryCtx ? null : ownCode,
              storyCtx: ownStoryCtx
            });
          }
        }
      }

      if (d < 40) {
        for (const k in v) {
          if (k === 'items') continue;
          let c;
          try {
            c = v[k];
          } catch {
            continue;
          }
          if (!isObj(c)) continue;
          const keyStory = /reels_media|reels__media/i.test(k);
          stack.push({
            v: c,
            d: d + 1,
            username: uname,
            reelId: ownReel,
            postCode: ownStoryCtx ? null : ownCode,
            storyCtx: ownStoryCtx || keyStory
          });
        }
      }
    }
  }

  /* ---------------- SSR payload capture ---------------- */

  const scannedScripts = new WeakSet();
  let scriptScanTimer = 0;

  function scanScripts() {
    if (!document || !document.querySelectorAll) return;
    let scripts;
    try {
      scripts = document.querySelectorAll('script');
    } catch {
      return;
    }
    for (const s of scripts) {
      if (scannedScripts.has(s)) continue;
      scannedScripts.add(s);
      if (s.src) continue;
      let t = '';
      try {
        t = s.textContent || '';
      } catch {
        continue;
      }
      if (t.length < 40 || t.length > MAX_JSON_BYTES) continue;
      if (!/video_versions|image_versions2|carousel_media|"code":"/.test(t)) continue;
      const trimmed = t.trimStart();
      if (trimmed.charCodeAt(0) !== 123 && trimmed.charCodeAt(0) !== 91) continue;
      try {
        harvest(JSON.parse(trimmed));
        logNet({ stage: 'script', len: t.length, posts: posts.size, stories: storyById.size });
      } catch {
        /* not plain JSON */
      }
    }
  }

  function scheduleScriptScan() {
    if (scriptScanTimer) return;
    scriptScanTimer = setTimeout(() => {
      scriptScanTimer = 0;
      scanScripts();
    }, 250);
  }

  try {
    new MutationObserver(scheduleScriptScan).observe(document.documentElement, {
      childList: true,
      subtree: true
    });
  } catch {
    /* ignore */
  }
  setInterval(scanScripts, 2500);
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanScripts, { once: true });
  } else {
    scanScripts();
  }
  window.addEventListener('load', scanScripts, { once: true });

  /* ---------------- network capture ---------------- */

  function shouldInspect(url) {
    return (
      typeof url === 'string' &&
      /instagram\.com/i.test(url) &&
      /\/(graphql|api\/v1|api\/graphql)/i.test(url)
    );
  }

  function inspectText(text) {
    if (!text || text.length > MAX_JSON_BYTES) return;
    const t = text.trimStart();
    if (t.charCodeAt(0) !== 123 /* { */ && t.charCodeAt(0) !== 91 /* [ */) return;
    try {
      harvest(JSON.parse(text));
      logNet({ stage: 'harvest', posts: posts.size, stories: storyById.size, len: text.length });
    } catch {
      logNet({ stage: 'parse-fail', len: text.length });
    }
  }

  function inspectResponse(res, url) {
    try {
      if (!shouldInspect(url)) return;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      logNet({ stage: 'res', url: String(url).slice(0, 120), ct, status: res.status });
      if (!ct.includes('json') && !ct.includes('javascript') && !ct.includes('text/plain')) return;
      const len = Number(res.headers.get('content-length')) || 0;
      if (len && len > MAX_JSON_BYTES) return;
      res
        .clone()
        .text()
        .then((t) => inspectText(t))
        .catch(() => {});
    } catch {
      /* ignore */
    }
  }

  const nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') {
    let fetchImpl = nativeFetch;
    const wrapFetch = (fn) => {
      const wrapped = function (input, init) {
        const p = fn.apply(this, arguments);
        try {
          const url = typeof input === 'string' ? input : input && input.url ? input.url : '';
          logAll('fetch', url);
          p.then((res) => inspectResponse(res, url), () => {});
        } catch {
          /* ignore */
        }
        return p;
      };
      try {
        wrapped.__igdlPatched = true;
      } catch {
        /* ignore */
      }
      return wrapped;
    };
    fetchImpl = wrapFetch(fetchImpl);
    try {
      Object.defineProperty(window, 'fetch', {
        configurable: true,
        enumerable: true,
        get() {
          return fetchImpl;
        },
        set(v) {
          if (typeof v === 'function') fetchImpl = wrapFetch(v);
        }
      });
    } catch {
      window.fetch = fetchImpl;
    }
  }

  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      let abs = String(url || '');
      try {
        abs = new URL(abs, location.href).href;
      } catch {
        /* keep raw */
      }
      this.__igdlUrl = abs;
      logAll('xhr-open', abs);
    } catch {
      /* ignore */
    }
    return nativeOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.open.__igdlPatched = true;
  XMLHttpRequest.prototype.send = function () {
    try {
      this.addEventListener('load', () => {
        try {
          const url = this.__igdlUrl || this.responseURL || '';
          logAll('xhr-load', url);
          if (!shouldInspect(url)) return;
          if (this.responseType === '' || this.responseType === 'text') {
            inspectText(this.responseText);
          } else if (this.responseType === 'json') {
            harvest(this.response);
            logNet({ stage: 'xhr-json', len: 0, posts: posts.size, stories: storyById.size });
          } else {
            logNet({ stage: 'xhr-type', type: this.responseType, posts: posts.size });
          }
        } catch {
          /* ignore */
        }
      });
    } catch {
      /* ignore */
    }
    return nativeSend.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send.__igdlPatched = true;

  /* ---------------- DOM / React resolution ---------------- */

  const SKIP_KEYS = new Set([
    'children',
    'style',
    'className',
    'ref',
    'key',
    '$$typeof',
    '_owner',
    '_store',
    'srcSet'
  ]);

  function scanProps(v, want, budget, depth) {
    if (!isObj(v) || budget.n <= 0 || depth > 5) return null;
    budget.n--;
    try {
      if (v === window) return null;
      if (v.window === v) return null;
    } catch {
      return null;
    }

    if (Array.isArray(v)) {
      for (const it of v) {
        const r = scanProps(it, want, budget, depth + 1);
        if (r) return r;
      }
      return null;
    }

    if (want === 'video') {
      if (Array.isArray(v.video_versions) && v.video_versions.length) {
        const e = entryOf(v);
        if (e) return e;
      }
      const src = v.src || v.videoURL || v.video_url || v.playbackUrl;
      if (typeof src === 'string' && URL_RE.test(src) && /\.mp4(\?|$)/i.test(src)) {
        return { kind: 'video', url: src, width: 0, height: 0 };
      }
    } else if (want === 'image') {
      if ((v.image_versions2 && v.image_versions2.candidates) || (v.image_versions && v.image_versions.candidates)) {
        const e = entryOf(v);
        if (e && e.kind === 'image') return e;
      }
    }

    for (const k in v) {
      if (SKIP_KEYS.has(k) || k[0] === '_') continue;
      let c;
      try {
        c = v[k];
      } catch {
        continue;
      }
      if (!isObj(c)) continue;
      const r = scanProps(c, want, budget, depth + 1);
      if (r) return r;
    }
    return null;
  }

  function fiberOf(el) {
    for (const k in el) {
      if (k.startsWith('__reactFiber$')) return el[k];
      if (k.startsWith('__reactInternalInstance$')) return el[k];
    }
    return null;
  }

  function fiberResolve(el, want) {
    const start = fiberOf(el);
    if (!start) return null;
    let node = start;
    for (let i = 0; node && i < 70; i++, node = node.return) {
      const budget = { n: 2500 };
      const e = scanProps(node.memoizedProps, want, budget, 0);
      if (e && e.kind === want) return e;
    }
    return null;
  }

  const ID_KEYS = new Set([
    'videoFBID',
    'mediaId',
    'media_id',
    'mediaPk',
    'media_pk',
    'pk',
    'videoPlayerUniqueIDOverride',
    'code',
    'shortcode'
  ]);

  function fiberIds(el) {
    let node = fiberOf(el);
    for (let i = 0; node && i < 40; i++, node = node.return) {
      const props = node.memoizedProps;
      if (!isObj(props)) continue;
      const out = new Set();
      const collectFrom = (o, depth) => {
        if (!isObj(o) || depth > 1) return;
        for (const k of ID_KEYS) {
          let val;
          try {
            val = o[k];
          } catch {
            continue;
          }
          if (typeof val !== 'string' && typeof val !== 'number') continue;
          const s = String(val);
          const isCode = k === 'code' || k === 'shortcode';
          if (isCode ? /^[A-Za-z0-9_-]{8,16}$/.test(s) : /^\d{8,25}$/.test(s)) out.add(s);
        }
        if (depth === 0) {
          for (const k of ['media', 'item', 'story', 'post', 'node', 'coreVideoPlayerMetaData']) {
            let val;
            try {
              val = o[k];
            } catch {
              continue;
            }
            if (isObj(val)) collectFrom(val, depth + 1);
          }
        }
      };
      collectFrom(props, 0);
      if (out.size) {
        const arr = Array.from(out);
        arr.sort((a, b) => (/^\d+$/.test(b) ? 1 : 0) - (/^\d+$/.test(a) ? 1 : 0));
        return arr;
      }
    }
    return [];
  }

  function codeFromEl(el) {
    try {
      const a = el.closest('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"], a[href*="/tv/"]');
      if (a) {
        const m = (a.getAttribute('href') || '').match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,32})/);
        if (m) return m[1];
      }
    } catch {
      /* ignore */
    }
    const m2 = location.pathname.match(/^\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,32})/);
    return m2 ? m2[1] : null;
  }

  function tokenOf(url) {
    if (!url) return '';
    try {
      const path = new URL(url, location.href).pathname;
      const name = path.split('/').pop() || '';
      return name.replace(/\.(jpe?g|webp|png|heic|avif)$/i, '').replace(/-\d+$/,'');
    } catch {
      return '';
    }
  }

  function slideIndex(el) {
    const li = el.closest('li');
    if (li && li.parentElement) {
      const idx = Array.prototype.indexOf.call(li.parentElement.children, li);
      if (idx >= 0) return idx;
    }
    return null;
  }

  function aspectClose(w1, h1, w2, h2) {
    if (!w1 || !h1 || !w2 || !h2) return true;
    const a = w1 / h1;
    const b = w2 / h2;
    return Math.abs(a - b) / Math.max(a, b) < 0.08;
  }

  function itemMatchesElement(item, el, want) {
    if (!item || item.kind !== want) return false;
    if (want === 'image' && el.tagName === 'IMG') {
      const t1 = tokenOf(item.url);
      const t2 = tokenOf(el.currentSrc || el.src);
      if (t1 && t2 && t1 !== t2) return false;
      return aspectClose(item.width, item.height, el.naturalWidth, el.naturalHeight);
    }
    if (want === 'video') {
      const ep = el.poster || '';
      const ip = item.poster || '';
      if (ep && ip) {
        const a = tokenOf(ep);
        const b = tokenOf(ip);
        if (a && b) {
          if (a === b) return true;
          return false;
        }
      }
      const dur = Number(el.duration);
      if (item.duration && isFinite(dur) && dur > 0.2 && Math.abs(item.duration - dur) > 0.75) return false;
      return aspectClose(item.width, item.height, el.videoWidth, el.videoHeight);
    }
    return true;
  }

  function pickPostItem(post, el, want) {
    if (!post || !post.items || !post.items.length) return null;
    const items = post.items;
    const idx = slideIndex(el);
    if (idx !== null && items[idx] && itemMatchesElement(items[idx], el, want)) {
      return Object.assign({}, items[idx], { index: idx + 1 });
    }
    const same = items.filter((x) => x.kind === want);
    if (same.length === 1) return Object.assign({}, same[0], { index: items.indexOf(same[0]) + 1 });
    const withIndex = [];
    for (let i = 0; i < items.length; i++) {
      if (itemMatchesElement(items[i], el, want)) withIndex.push(Object.assign({}, items[i], { index: i + 1 }));
    }
    if (withIndex.length === 1) return withIndex[0];
    return null;
  }

  function uniqueStoryMatch(list, el, want) {
    const same = list.filter((x) => x && x.kind === want);
    if (!same.length) return null;
    const byShape = same.filter((x) => itemMatchesElement(x, el, want));
    if (byShape.length === 1) return Object.assign({}, byShape[0]);
    if (byShape.length > 1 && want === 'image') {
      const t = tokenOf(el.currentSrc || el.src);
      const exact = byShape.filter((x) => tokenOf(x.url) === t);
      if (exact.length === 1) return Object.assign({}, exact[0]);
    }
    if (same.length === 1) return Object.assign({}, same[0]);
    return null;
  }

  function storyResolve(el, want) {
    const m = location.pathname.match(/^\/stories\/([^/]+)\/?(\d+)?/);
    if (!m) return null;
    const user = decodeURIComponent(m[1] || '');
    if (m[2] && user !== 'highlights') {
      const exact = storyById.get(m[2]);
      if (exact && exact.kind === want) {
        return Object.assign({}, exact);
      }
    }
    if (user === 'highlights') {
      if (m[2]) {
        const reel = byReel.get(m[2]);
        if (reel) {
          const e = uniqueStoryMatch(reel.entries, el, want);
          if (e) return e;
        }
      }
      const all = [];
      for (const reel of byReel.values()) all.push(...reel.entries);
      return uniqueStoryMatch(all, el, want);
    }
    const set = byUserStories.get(user);
    if (set) {
      const e = uniqueStoryMatch(Array.from(set.values()), el, want);
      if (e) return e;
    }
    return null;
  }

  function storyExact(el, want) {
    if (!/^\/stories\//.test(location.pathname)) return null;
    const m = location.pathname.match(/^\/stories\/([^/]+)\/?(\d+)?/);
    if (!m) return null;
    const user = decodeURIComponent(m[1] || '');
    if (m[2] && user !== 'highlights') {
      const exact = storyById.get(m[2]);
      if (exact && exact.kind === want) return Object.assign({}, exact);
    }
    if (user === 'highlights' && m[2]) {
      const reel = byReel.get(m[2]);
      if (reel) return uniqueStoryMatch(reel.entries, el, want);
    }
    return null;
  }

  function resolve(el, want) {
    if (!el || !el.tagName) return { ok: false, reason: 'bad-element' };
    want = want === 'video' ? 'video' : 'image';
    try {
      scanScripts();
    } catch {
      /* ignore */
    }

    let item = null;
    let source = '';
    const onStoryPage = /^\/stories\//.test(location.pathname);

    if (onStoryPage) {
      item = storyExact(el, want);
      if (item) source = 'story-url';
    }

    const code = codeFromEl(el);
    const post = !onStoryPage && code && posts.has(code) ? posts.get(code) : null;
    if (el.tagName === 'A' && !onStoryPage) {
      const reel = /\/reels?\//.test(el.pathname);
      const first = post?.items?.[0];
      if (first && (!reel || first.kind === 'video')) {
        item = { ...first, code, index: 1 };
        want = first.kind;
        source = 'grid-code';
      } else {
        const media = el.querySelector('video') || el.querySelector('img');
        if (media) el = media;
        if (reel || el.tagName === 'VIDEO') want = 'video';
      }
    }

    if (!item) {
      const ids = fiberIds(el);
      for (const id of ids) {
        const st = storyById.get(id);
        if (st && st.kind === want) {
          item = Object.assign({}, st);
          source = 'fiber-id';
          break;
        }
        if (!onStoryPage) {
          const bk = byPk.get(id);
          if (bk && bk.kind === want) {
            item = Object.assign({}, bk, { index: bk._index || bk.index || null });
            source = 'fiber-id';
            break;
          }
          const pp = posts.get(id);
          if (pp) {
            const c = pickPostItem(pp, el, want);
            if (c) {
              item = c;
              source = 'fiber-id';
              break;
            }
          }
        }
      }
    }

    if (!item && want === 'video' && post) {
      const vids = post.items.filter((x) => x.kind === 'video');
      if (vids.length === 1 && itemMatchesElement(vids[0], el, want)) {
        item = Object.assign({}, vids[0], { index: post.items.indexOf(vids[0]) + 1 });
        source = 'post-cache';
      }
    }

    if (!item && want === 'video') {
      const src = el.currentSrc || el.src || '';
      if (URL_RE.test(src) && /\.mp4(\?|$)/i.test(src)) {
        item = {
          kind: 'video',
          url: src,
          width: el.videoWidth || 0,
          height: el.videoHeight || 0,
          duration: Number(el.duration) || null,
          username: null
        };
        source = 'direct';
      }
    }

    if (!item && onStoryPage) {
      const st = storyResolve(el, want);
      if (st) {
        item = st;
        source = 'story-cache';
      }
    }

    if (!item) {
      const f = fiberResolve(el, want);
      if (f && f.kind === want) {
        item = f;
        source = 'fiber';
        if (!itemMatchesElement(item, el, want)) item = null;
      }
    }

    if (!item && post) {
      const p = pickPostItem(post, el, want);
      if (p) {
        item = p;
        source = 'post-cache';
      }
    }

    if (!item && want === 'image') {
      const variants = (el.srcset || '').split(',').map(part => {
        const [url, descriptor] = part.trim().split(/\s+/);
        const width = descriptor?.endsWith('w') ? parseInt(descriptor, 10) : 0;
        return { url, width, height: width };
      });
      const src = bestCandidate([{ url: el.currentSrc || el.src, width: el.naturalWidth, height: el.naturalWidth }, ...variants])?.url;
      if (src && URL_RE.test(src)) {
        item = { kind: 'image', url: src, width: el.naturalWidth || 0, height: el.naturalHeight || 0 };
        source = 'direct';
      }
    }

    if (!item || item.kind !== want) return { ok: false, reason: 'not-found' };

    const cached = item.pk && byPk.get(String(item.pk));
    const out = cached && cached.kind === item.kind
      ? { ...item, ...bestCandidate([item, cached]) } : { ...item };
    const code2 = out.code || code;
    if (!out.username) {
      if (code2 && posts.has(code2)) out.username = posts.get(code2).username || null;
      else if (out.pk && byPk.has(String(out.pk))) out.username = byPk.get(String(out.pk)).username || null;
    }
    if (!out.code && code2) out.code = code2;
    if (want === 'image' && el.tagName === 'IMG') {
      if (!out.width) out.width = el.naturalWidth || 0;
      if (!out.height) out.height = el.naturalHeight || 0;
    }
    if (want === 'video' && el.tagName === 'VIDEO') {
      if (!out.width) out.width = el.videoWidth || 0;
      if (!out.height) out.height = el.videoHeight || 0;
    }
    return { ok: true, source, item: out };
  }

  /* ---------------- bulk collect ---------------- */

  function collect() {
    try {
      scanScripts();
    } catch {
      /* ignore */
    }
    const out = [];
    const seen = new Set();
    const add = (it, idx) => {
      if (!it || !it.url || seen.has(it.url)) return;
      seen.add(it.url);
      out.push({
        url: it.url,
        kind: it.kind,
        poster: it.poster || null,
        width: it.width || 0,
        height: it.height || 0,
        pk: it.pk || null,
        code: it.code || null,
        username: it.username || null,
        index: idx || null
      });
    };

    const path = location.pathname;
    let m = path.match(/^\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,32})/);
    if (m) {
      const p = posts.get(m[1]);
      if (p) p.items.forEach((it, i) => add(Object.assign({}, it, { username: it.username || p.username, code: p.code }), i + 1));
    }

    m = path.match(/^\/stories\/([^/]+)\/?(\d+)?/);
    if (m) {
      const user = decodeURIComponent(m[1] || '');
      if (user === 'highlights' && m[2]) {
        const reel = byReel.get(m[2]);
        if (reel) {
          reel.entries
            .slice()
            .sort((a, b) => (a.taken_at || 0) - (b.taken_at || 0))
            .forEach((it, i) => add(it, i + 1));
        }
      } else {
        if (m[2]) add(storyById.get(m[2]));
        const set = byUserStories.get(user);
        if (set) {
          Array.from(set.values())
            .sort((a, b) => (a.taken_at || 0) - (b.taken_at || 0))
            .forEach((it, i) => add(it, i + 1));
        }
      }
    }

    try {
      const singleView = /^\/(?:p|reel|reels|tv)\//.test(path) || /^\/stories\//.test(path);
      if (!singleView) {
        document.querySelectorAll('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"], a[href*="/tv/"]').forEach((a) => {
          const mm = (a.getAttribute('href') || '').match(/\/(?:p|reels?|tv)\/([A-Za-z0-9_-]{5,32})/);
          if (!mm) return;
          const p = posts.get(mm[1]);
          if (!p) return;
          const r = a.getBoundingClientRect();
          if (!r.width || !r.height) return;
          p.items.forEach((it, i) => add(Object.assign({}, it, { username: it.username || p.username, code: p.code }), i + 1));
        });
      }
    } catch {
      /* ignore */
    }

    const visible = [];
    try {
      document.querySelectorAll('img, video').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.bottom < -100 || r.top > innerHeight + 100) return;
        if (Math.min(r.width, r.height) < 120) return;
        visible.push(el.getAttribute('data-igdl-id'));
      });
    } catch {
      /* ignore */
    }
    return { items: out, visible };
  }

  /* ---------------- messaging ---------------- */

  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || typeof d !== 'object') return;

    if (d.__igdl === 'resolve') {
      const id = String(d.id || '');
      let payload;
      try {
        const el = document.querySelector('[data-igdl-id="' + CSS.escape(id) + '"]');
        payload = resolve(el, d.want);
      } catch (err) {
        payload = { ok: false, reason: String((err && err.message) || err) };
      }
      payload.__igdl = 'resolved';
      payload.id = id;
      payload.href = location.href;
      window.postMessage(payload, '*');
      return;
    }

    if (d.__igdl === 'collect') {
      let items = [];
      let visible = [];
      try {
        const r = collect();
        items = r.items;
        visible = r.visible;
      } catch (err) {
        /* ignore */
      }
      window.postMessage(
        { __igdl: 'collected', reqId: d.reqId || null, items, visible, href: location.href },
        '*'
      );
    }
  });

  window.postMessage({ __igdl: 'hook-ready' }, '*');

  /* Debug helpers for local verification (safe, read-only). */
  try {
    window.__igdlDebug = function () {
      const postsSample = [];
      let n = 0;
      for (const p of posts.values()) {
        if (n++ >= 25) break;
        postsSample.push({
          code: p.code,
          username: p.username,
          items: p.items.map((i) => ({ kind: i.kind, url: i.url.slice(0, 90), duration: i.duration }))
        });
      }
      const storySample = [];
      n = 0;
      for (const e of storyById.values()) {
        if (n++ >= 25) break;
        storySample.push({ pk: e.pk, kind: e.kind, url: e.url.slice(0, 90), duration: e.duration, username: e.username, reelId: e.reelId });
      }
      return {
        posts: posts.size,
        stories: storyById.size,
        reels: byReel.size,
        users: byUserStories.size,
        postsSample,
        storySample,
        net: netLog.slice(-12),
        netAll: netAll.slice(-20),
        fetchPatched: !!(window.fetch && window.fetch.__igdlPatched),
        xhrPatched: !!(window.XMLHttpRequest && window.XMLHttpRequest.prototype.open.__igdlPatched)
      };
    };
    window.__igdlResolve = function (id, want) {
      try {
        const el = document.querySelector('[data-igdl-id="' + CSS.escape(String(id)) + '"]');
        return resolve(el, want);
      } catch (err) {
        return { ok: false, reason: String((err && err.message) || err) };
      }
    };
    window.__igdlStoryUsers = function () {
      return Array.from(byUserStories.entries()).map(([u, m]) => [u, m.size]);
    };
    window.__igdlStoryList = function (user) {
      const m = byUserStories.get(user);
      if (!m) return [];
      return Array.from(m.values()).map((e) => ({ pk: e.pk, kind: e.kind, url: e.url.slice(0, 100), duration: e.duration, taken_at: e.taken_at }));
    };
    window.__igdlFiber = function (id) {
      const el = document.querySelector('[data-igdl-id="' + CSS.escape(String(id)) + '"]');
      if (!el) return { error: 'no element' };
      let f = fiberOf(el);
      const chain = [];
      for (let i = 0; f && i < 35; i++, f = f.return) {
        const props = f.memoizedProps;
        const keys = props && typeof props === 'object' ? Object.keys(props).slice(0, 30) : [];
        const hints = [];
        if (props && typeof props === 'object') {
          for (const k of keys) {
            const val = props[k];
            if (typeof val === 'string' && /mp4|m3u8|mpd|blob:|video|\.jpg|\.webp/i.test(val)) {
              hints.push(k + '=' + val.slice(0, 100));
            } else if (val && typeof val === 'object') {
              try {
                const s = JSON.stringify(val);
                if (s && /video_versions|image_versions2|\.mp4|\.jpg/i.test(s)) hints.push(k + '=' + s.slice(0, 160));
              } catch {
                /* ignore */
              }
            }
          }
        }
        const state = f.memoizedState;
        const stateKeys = state && typeof state === 'object' ? Object.keys(state).slice(0, 15) : [];
        chain.push({
          i,
          type: typeof f.type === 'string' ? f.type : (f.type && (f.type.displayName || f.type.name)) || typeof f.type,
          keys,
          stateKeys,
          hints
        });
      }
      const resources = [];
      try {
        for (const e of performance.getEntriesByType('resource')) {
          if (/\.mp4|\.m4s|\.mpd|dash/i.test(e.name)) resources.push(e.name.slice(0, 160));
          if (resources.length > 12) break;
        }
      } catch {
        /* ignore */
      }
      return { tag: el.tagName, chain, resources, src: (el.currentSrc || el.src || '').slice(0, 120) };
    };
  } catch {
    /* ignore */
  }
})();
