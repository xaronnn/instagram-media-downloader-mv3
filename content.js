/* IG Media Downloader - content script (isolated world).
 * UI layer: download button on every eligible photo/video, bulk panel, toasts.
 * Resolution is delegated to page-hook.js in the MAIN world.
 */
(() => {
  'use strict';
  if (window.__IGDL_CONTENT__) return;
  window.__IGDL_CONTENT__ = true;

  const DEFAULTS = {
    language: 'en',
    enabled: true,
    concurrency: 3,
    subfolder: 'Instagram',
    showOnImage: true,
    showOnVideo: true
  };

  const state = {
    settings: Object.assign({}, DEFAULTS),
    reg: new Map(),
    seq: 0,
    waiters: new Map(),
    collectWaiters: new Map(),
    bulk: null,
    pageCount: 0,
    lastCollect: 0
  };

  const t = (key, ...args) => IGDL.translate(state.settings.language, key, ...args);
  function renderLanguage() {
    host.lang = IGDL.localize(shadow, state.settings.language);
    shadow.querySelector('[data-k="subfolder"]').refreshPath();
    for (const rec of state.reg.values()) rec.btn.title = downloadLabel(rec.el);
    updatePanelCount();
    if (state.bulk && progressBox) progressBox.set(state.bulk.done + state.bulk.failed + state.bulk.canceled, state.bulk.total);
    shadow.querySelector('.igdl-browse[aria-expanded="true"]')?.click();
  }
  function downloadLabel(el) {
    return t(wantOf(el) === 'video' ? 'saveVideo' : 'savePhoto');
  }
  let host = null;
  let shadow = null;
  let layer = null;
  let panel = null;
  let panelCount = null;
  let toastBox = null;
  let progressBox = null;
  let scanTimer = 0;
  let posTimer = 0;
  let positionFrame = 0;

  const ICON_DOWNLOAD =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 3h2v10.17l3.59-3.58L18 11l-6 6-6-6 1.41-1.42L11 13.17V3z"/><path d="M5 19h14v2H5z"/></svg>';
  const ICON_CHECK =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z"/></svg>';
  const ICON_ERROR =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 1 21h22L12 2zm1 15h-2v-2h2v2zm0-4h-2V8h2v5z"/></svg>';
  const ICON_GEAR =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.4 13a7.6 7.6 0 0 0 .05-1 7.6 7.6 0 0 0-.05-1l2.1-1.63-2-3.46-2.5 1a7.3 7.3 0 0 0-1.73-1l-.38-2.66h-4l-.38 2.66a7.3 7.3 0 0 0-1.73 1l-2.5-1-2 3.46L6.4 11a7.6 7.6 0 0 0-.05 1 7.6 7.6 0 0 0 .05 1l-2.1 1.63 2 3.46 2.5-1a7.3 7.3 0 0 0 1.73 1l.38 2.66h4l.38-2.66a7.3 7.3 0 0 0 1.73-1l2.5 1 2-3.46L19.4 13zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"/></svg>';

  const STYLE = `
    :host { all: initial; --igdl-panel-top: 64px; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; }
    .igdl-btn {
      position: absolute; width: 30px; height: 30px; border-radius: 50%;
      border: 1px solid rgba(255,255,255,.32); background: rgba(12,14,18,.62);
      color: #fff; display: grid; place-items: center; cursor: pointer; padding: 0;
      backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
      box-shadow: 0 2px 8px rgba(0,0,0,.35); opacity: .92;
      transition: opacity .15s ease, background .15s ease;
      pointer-events: auto; z-index: 2;
    }
    .igdl-btn:hover { opacity: 1; background: linear-gradient(45deg,#f09433,#e6683c 25%,#dc2743 50%,#cc2366 75%,#bc1888); transform: scale(1.06); }
    .igdl-btn svg { width: 17px; height: 17px; fill: currentColor; display: block; }
    .igdl-btn[data-state="pending"] { opacity: 1; }
    .igdl-btn[data-state="pending"] svg { display: none; }
    .igdl-btn[data-state="pending"]::after {
      content: ""; width: 15px; height: 15px; border-radius: 50%;
      border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; animation: igdl-spin .7s linear infinite;
    }
    .igdl-btn[data-state="done"] { background: #1fa855; border-color: #2fce6d; }
    .igdl-btn[data-state="error"] { background: #c0392b; border-color: #e74c3c; }
    .igdl-btn[data-state="hidden"] { display: none; }
    @keyframes igdl-spin { to { transform: rotate(360deg); } }

    .igdl-panel {
      position: absolute; right: 18px; top: var(--igdl-panel-top); pointer-events: auto;
      display: flex; align-items: center; gap: 8px; padding: 7px 9px 7px 12px;
      border-radius: 999px; background: rgba(14,16,22,.86); color: #fff;
      border: 1px solid rgba(255,255,255,.14); box-shadow: 0 8px 28px rgba(0,0,0,.4);
      backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
      font-size: 12px; font-weight: 600; user-select: none; z-index: 3;
    }
    .igdl-dot { width: 8px; height: 8px; border-radius: 50%; background: linear-gradient(45deg,#f09433,#dc2743,#bc1888); box-shadow: 0 0 10px rgba(220,39,67,.8); }
    .igdl-count { letter-spacing: .2px; white-space: nowrap; opacity: .92; }
    .igdl-main {
      border: 0; border-radius: 999px; padding: 7px 12px; cursor: pointer; color: #fff;
      background: linear-gradient(45deg,#f09433,#e6683c 25%,#dc2743 50%,#cc2366 75%,#bc1888);
      font-size: 12px; font-weight: 700; display: flex; align-items: center; gap: 6px;
    }
    .igdl-main:disabled { opacity: .55; cursor: default; }
    .igdl-main svg { width: 14px; height: 14px; fill: #fff; }
    .igdl-gear { width: 28px; height: 28px; border-radius: 50%; border: 0; background: rgba(255,255,255,.1); color: #fff; cursor: pointer; display: grid; place-items: center; }
    .igdl-gear svg { width: 15px; height: 15px; fill: #fff; }
    .igdl-gear:hover { background: rgba(255,255,255,.2); }

    .igdl-pop {
      position: absolute; right: 18px; top: calc(var(--igdl-panel-top) + 52px); width: min(412px, 100vw - 36px); padding: 22px; max-height:calc(100dvh - var(--igdl-panel-top) - 68px); overflow-y:auto; color-scheme: dark;
      border-radius: 14px; background: rgba(16,18,24,.95); color: #fff;
      border: 1px solid rgba(255,255,255,.12); box-shadow: 0 14px 40px rgba(0,0,0,.5);
      backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
      pointer-events: auto; z-index: 4; display: none;
    }
    .igdl-lang { background:linear-gradient(105deg,#522340,#272039); padding:12px; border-radius:10px; font-weight:600; }
    .igdl-lang select { padding:7px 10px; border-radius:8px; color:white; background:#211b29; border:1px solid #ffffff40; font-size:13px; cursor:pointer; }
    .igdl-pop :focus-visible { outline:2px solid #ff87bd; outline-offset:2px; }
    .igdl-switch { border:0; }
    .igdl-pop.open { display: block; }
    .igdl-list { width:min(348px, 100vw - 36px); padding:0; overflow:hidden; color-scheme:dark; }
    .igdl-list-head { display:flex; align-items:center; justify-content:space-between; padding:0 12px; height:42px; font-size:13px; }
    .igdl-items { overflow-y:auto; max-height:min(640px, 100dvh - var(--igdl-panel-top) - 114px); overscroll-behavior:contain; }
    .igdl-item { display:flex; align-items:center; gap:12px; height:64px; padding:7px 12px; border-top:1px solid #ffffff15; }
    .igdl-item:hover { background:#ffffff09; }
    .igdl-thumb { width:46px; height:48px; flex:none; border-radius:7px; background:#30323c; display:grid; place-items:center; overflow:hidden; }
    .igdl-thumb img { width:46px; height:48px; object-fit:cover; }
    .igdl-info { flex:1; min-width:0; font-size:13px; }
    .igdl-info b { display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
    .igdl-info small { display:block; margin-top:4px; color:#b7bdcc; font-size:11px; }
    .igdl-gear[aria-expanded="true"] { background:#bc1888; }
    .igdl-item button { width:32px; height:32px; flex:none; }
    .igdl-item button:disabled { opacity:.65; cursor:wait; }
    .igdl-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; font-size: 12px; color: #d9dce3; }
    .igdl-row:last-child { margin-bottom: 0; }
    .igdl-pop input[type="range"] { width: 110px; accent-color: #dc2743; }
    .igdl-pop input[type="text"] {
      width: 120px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.18);
      border-radius: 8px; color: #fff; padding: 4px 8px; font-size: 12px; outline: none;
    }
    .igdl-switch { width: 34px; height: 20px; border-radius: 999px; background: rgba(255,255,255,.2); position: relative; cursor: pointer; transition: background .15s; }
    .igdl-switch.on { background: #1fa855; }
    .igdl-switch::after { content: ""; position: absolute; width: 16px; height: 16px; border-radius: 50%; background: #fff; top: 2px; left: 2px; transition: left .15s; }
    .igdl-switch.on::after { left: 16px; }
    .igdl-hint { font-size:12px; line-height:1.55; color:#aeb5c7; border-top:1px solid #ffffff18; margin-top:18px; padding-top:14px; }
    .igdl-pop:not(.igdl-list) { border-radius:20px; background:linear-gradient(150deg,#22232e,#11131b 65%); }
    .igdl-pop .igdl-row { font-size:14px; margin-bottom:18px; gap:10px; }
    .igdl-pop .igdl-lang { border-radius:13px; padding:14px; background:#ffffff08; }
    .igdl-lang select { font-size:14px; padding:9px 14px; background:#161720; }
    .igdl-conc { font-size:13px; background:#ffffff10; border-radius:7px; padding:4px 9px; }
    .igdl-pop .path-editor { display:grid; grid-template-columns:1fr auto; align-items:center; gap:9px; color:#eef0f5; font-size:14px; }
    .igdl-pop .path-editor button { background:transparent; color:#ff9fbc; font:600 12px system-ui; border:none; cursor:pointer; padding:5px 0 5px 10px; }
    .igdl-pop .path-editor input[type="text"] { grid-column:1/-1; width:100%; min-width:0; padding:12px 14px; font:14px/1.4 system-ui; border:1px solid #424552; background:#0e1017; color:white; border-radius:10px; }
    .igdl-pop .path-editor input[type="text"]:focus { border-color:#fc83aa; outline:3px solid #fa689320; }
    .igdl-pop .path-editor output { grid-column:1/-1; font:12px/1.6 Consolas,monospace; overflow-wrap:anywhere; color:#b6c2da; padding:9px 12px; background:#ffffff08; border-radius:8px; }
    .igdl-pop .path-editor input[aria-invalid=true] + output { color:#ffabb2; background:#ff617519; }
    .igdl-pop .path-editor small { grid-column:1/-1; color:#aeb5c7; font-size:12px; }

    .igdl-toasts { position: absolute; top: 16px; left: 50%; transform: translateX(-50%); display: flex; flex-direction: column; gap: 8px; align-items: center; pointer-events: none; z-index: 5; }
    .igdl-toast {
      padding: 9px 14px; border-radius: 10px; background: rgba(16,18,24,.94); color: #fff;
      font-size: 12px; border: 1px solid rgba(255,255,255,.14); box-shadow: 0 10px 30px rgba(0,0,0,.45);
      max-width: 70vw; text-align: center; animation: igdl-in .18s ease-out;
    }
    .igdl-toast.err { border-color: rgba(231,76,60,.7); }
    .igdl-toast.ok { border-color: rgba(46,204,113,.6); }
    @keyframes igdl-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
    .igdl-progress { display: flex; flex-direction: column; gap: 6px; min-width: 210px; }
    .igdl-bar { height: 4px; border-radius: 999px; background: rgba(255,255,255,.18); overflow: hidden; }
    .igdl-bar i { display: block; height: 100%; width: 0%; background: linear-gradient(45deg,#f09433,#dc2743,#bc1888); transition: width .2s ease; }
  `;

  const hasChrome = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;

  function settingsGet() {
    if (!hasChrome) return Promise.resolve(Object.assign({}, DEFAULTS));
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.get(DEFAULTS, (v) => resolve(Object.assign({}, DEFAULTS, v || {})));
      } catch {
        resolve(Object.assign({}, DEFAULTS));
      }
    });
  }

  function settingsSet(patch) {
    Object.assign(state.settings, patch);
    if (hasChrome) {
      try {
        chrome.storage.sync.set(patch);
      } catch {
        /* ignore */
      }
    }
  }

  /* ---------------- DOM UI ---------------- */

  function buildUi() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'igdl-host';
    host.setAttribute('data-igdl-root', '1');
    host.style.cssText =
      'position:fixed;inset:0;z-index:2147483000;pointer-events:none;';
    shadow = host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = STYLE;

    layer = document.createElement('div');
    layer.className = 'igdl-layer';
    layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;';

    panel = document.createElement('div');
    panel.className = 'igdl-panel';
    panel.innerHTML =
      '<span class="igdl-dot"></span><span class="igdl-count"></span>' +
      '<button class="igdl-main" type="button">' +
      ICON_DOWNLOAD +
      '<span data-msg="all"></span></button>' +
      '<button class="igdl-gear igdl-browse" type="button" data-label="list" aria-expanded="false" aria-controls="igdl-list"><svg viewBox="0 0 24 24"><path d="M2 4h4v3H2zm6 0h14v3H8zM2 11h4v3H2zm6 0h14v3H8zM2 18h4v3H2zm6 0h14v3H8z"/></svg></button>' +
      '<button class="igdl-gear" type="button" data-label="settings" aria-expanded="false">' +
      ICON_GEAR +
      '</button>';

    panelCount = panel.querySelector('.igdl-count');

    const pop = document.createElement('div');
    pop.className = 'igdl-pop';
    pop.innerHTML = `
      <label class="igdl-row igdl-lang"><span data-msg="language"></span><select data-language></select></label>
      <div class="igdl-row"><span data-msg="enabled"></span><button type="button" class="igdl-switch on" data-k="enabled" data-label="enabled"></button></div>
      <label class="igdl-row"><span data-msg="parallel"></span><input type="range" min="1" max="8" step="1" value="3" data-k="concurrency"><b class="igdl-conc">3</b></label>
      <div class="path-editor">
        <b data-msg="destination"></b>
        <button type="button" data-msg="reset"></button>
        <input type="text" data-label="folder" maxlength="100" value="Instagram" spellcheck="false" autocomplete="off" data-k="subfolder">
        <output aria-live="polite"></output>
        <small data-msg="inside"></small>
      </div>
      <div class="igdl-hint" data-msg="hint"></div>
    `;

    toastBox = document.createElement('div');
    toastBox.className = 'igdl-toasts';

    shadow.append(style, layer, panel, pop, toastBox);
    (document.body || document.documentElement).appendChild(host);

    const mainBtn = panel.querySelector('.igdl-main');
    mainBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      bulkDownload(mainBtn);
    });

    toastBox.setAttribute('aria-live', 'polite');
    pop.querySelector('select').onchange = e => {
      settingsSet({ language: e.target.value });
      renderLanguage();
    };
    const closeList = setupList(panel.querySelector('.igdl-browse'), pop);
    panel.querySelector('.igdl-gear:not(.igdl-browse)').addEventListener('click', (e) => {
      closeList();
      e.preventDefault();
      e.stopPropagation();
      const open = pop.classList.toggle('open');
      e.currentTarget.setAttribute('aria-expanded', String(open));
      if (open) pop.querySelector('select').focus();
    });

    const sw = pop.querySelector('[data-k="enabled"]');
    sw.addEventListener('click', () => {
      const on = !sw.classList.contains('on');
      sw.classList.toggle('on', on);
      settingsSet({ enabled: on });
      applyEnabled();
    });

    const range = pop.querySelector('[data-k="concurrency"]');
    const conc = pop.querySelector('.igdl-conc');
    range.addEventListener('input', () => {
      conc.textContent = range.value;
      settingsSet({ concurrency: Number(range.value) || 3 });
    });

    const folder = pop.querySelector('[data-k="subfolder"]');
    Folders.bind(folder, () => state.settings.language, subfolder => settingsSet({ subfolder }));

    syncPopControls(pop, range, conc, folder, sw);
    renderLanguage();
    startTimers();
    applyEnabled();
  }

  function syncPopControls(pop, range, conc, folder, sw) {
    const s = state.settings;
    range.value = String(Math.min(8, Math.max(1, Number(s.concurrency) || 3)));
    conc.textContent = range.value;
    folder.syncFolder(s.subfolder);
    sw.classList.toggle('on', !!s.enabled);
    sw.setAttribute('aria-pressed', String(!!s.enabled));
  }

  function applyEnabled() {
    if (!host) return;
    const on = !!state.settings.enabled;
    panel.style.display = on ? '' : 'none';
    layer.style.display = on ? '' : 'none';
    if (!on) {
      shadow.querySelector('.igdl-pop').classList.remove('open');
      shadow.querySelector('.igdl-browse[aria-expanded="true"]')?.click();
      for (const rec of state.reg.values()) {
        rec.btn.style.display = 'none';
      }
    } else {
      scan();
    }
  }

  function toast(msg, kind) {
    if (!toastBox) return;
    const el = document.createElement('div');
    el.className = 'igdl-toast' + (kind ? ' ' + kind : '');
    el.textContent = msg;
    toastBox.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity .25s';
      setTimeout(() => el.remove(), 260);
    }, kind === 'err' ? 4200 : 2600);
    while (toastBox.children.length > 3) toastBox.firstChild.remove();
  }

  function progressToast() {
    if (progressBox) return progressBox;
    const wrap = document.createElement('div');
    wrap.className = 'igdl-toast igdl-progress';
    wrap.innerHTML = '<span class="igdl-ptext">0/0</span><div class="igdl-bar"><i></i></div>';
    toastBox.appendChild(wrap);
    progressBox = {
      el: wrap,
      text: wrap.querySelector('.igdl-ptext'),
      bar: wrap.querySelector('.igdl-bar i'),
      set(done, total) {
        this.text.textContent = t('progress', done, total);
        this.bar.style.width = total ? Math.round((done / total) * 100) + '%' : '0%';
      },
      close() {
        wrap.remove();
        progressBox = null;
      }
    };
    return progressBox;
  }

  /* ---------------- scanning & buttons ---------------- */

  const dialogs = 'dialog[open], [aria-modal="true"], [role="dialog"]';
  function card(el) {
    if (isStoryPage()) return null;
    const a = el.closest('a[href]');
    if (!a || a.origin !== location.origin || !/\/(p|reels?|tv)\/[\w-]{5,32}\/?$/.test(a.pathname)) return null;
    const r = a.getBoundingClientRect();
    return r.width >= 64 && r.height >= 64 ? a : null;
  }

  function front(x, y) {
    return document.elementsFromPoint(x, y).find(n => n !== host);
  }

  function avatarOwner(el) {
    if (el.tagName !== 'IMG' || !el.closest('header') || el.closest('article, [role="dialog"]')) return null;
    const name = location.pathname.match(/^\/([\w.]+)\/(?:(?:reels|tagged)\/)?$/)?.[1];
    if (!name || /^(explore|reels|accounts|direct|stories|p|reel|tv)$/i.test(name)) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width < 72 || Math.abs(rect.width - rect.height) > 5) return null;
    return name;
  }

  function isEligible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest('[data-igdl-root]')) return false;
    const tag = el.tagName;
    const r = el.getBoundingClientRect();
    const link = card(el);
    if (link) {
      if (el !== link) return false;
      return wantOf(link) === 'video' ? state.settings.showOnVideo : state.settings.showOnImage;
    }
    if (tag === 'IMG') {
      if (!state.settings.showOnImage) return false;
      if (avatarOwner(el)) return true;
      if (r.width < 130 || r.height < 130) return false;
      const nw = el.naturalWidth || 0;
      const nh = el.naturalHeight || 0;
      if (nw && (nw < 130 || nh < 130)) return false;
      const src = el.currentSrc || el.src || '';
      if (!/^https?:/i.test(src) && nw < 130) return false;
      try {
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
      } catch {
        /* ignore */
      }
      return true;
    }
    if (tag === 'VIDEO') {
      if (!state.settings.showOnVideo) return false;
      return r.width >= 130 && r.height >= 110;
    }
    return false;
  }

  function makeButton(rec) {
    const btn = document.createElement('button');
    btn.style.display = 'none';
    btn.type = 'button';
    btn.className = 'igdl-btn';
    btn.dataset.state = 'idle';
    btn.dataset.id = rec.id;
    btn.title = downloadLabel(rec.el);
    btn.innerHTML = ICON_DOWNLOAD;

    const stop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      if (e.type === 'click' && !rec.clicking) {
        rec.clicking = true;
        try {
          onItemClick(rec);
        } finally {
          setTimeout(() => {
            rec.clicking = false;
          }, 250);
        }
      }
    };
    for (const ev of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart', 'touchend', 'click', 'dblclick']) {
      btn.addEventListener(ev, stop, { capture: true });
    }
    return btn;
  }

  function setBtnState(rec, st) {
    rec.state = st;
    rec.btn.dataset.state = st;
    if (st === 'pending') rec.btn.innerHTML = '';
    else if (st === 'done') rec.btn.innerHTML = ICON_CHECK;
    else if (st === 'error') rec.btn.innerHTML = ICON_ERROR;
    else rec.btn.innerHTML = ICON_DOWNLOAD;
    if (st === 'idle') rec.btn.disabled = false;
  }

  let cardStyles;
  function mountCard(rec) {
    const el = rec.el;
    if (!cardStyles) {
      cardStyles = new CSSStyleSheet();
      cardStyles.replaceSync(STYLE + '.igdl-btn { inset: 0; width: 100%; height: 100%; }');
    }
    if (!rec.mount) {
      const mount = document.createElement('span');
      mount.dataset.igdlRoot = '1';
      mount.style.cssText = 'all:initial;position:absolute;display:block;z-index:5;pointer-events:none;';
      const root = mount.attachShadow({ mode: 'open' });
      root.adoptedStyleSheets = [cardStyles];
      root.append(rec.btn);
      rec.mount = mount;
    }
    // Keep the control outside the link's hover subtree and leave its
    // containing block intact for Instagram's likes/comments overlay.
    const mount = rec.mount;
    if (mount.parentNode !== el.parentNode) el.after(mount);
    const small = el.getBoundingClientRect().width < 190;
    const size = small ? '26px' : '30px';
    const inset = small ? '7px' : '10px';
    Object.assign(mount.style, { width: size, height: size });
    if (CSS.supports('left', 'anchor(right)') && CSS.supports('anchor-name', '--igdl')) {
      const name = '--' + rec.id;
      if (rec.oldAnchor === undefined) {
        rec.oldAnchor = el.style.anchorName;
        const current = getComputedStyle(el).anchorName;
        rec.anchor = current && current !== 'none' ? current + ', ' + name : name;
      }
      if (el.style.anchorName !== rec.anchor) el.style.anchorName = rec.anchor;
      mount.style.positionAnchor = name;
      mount.style.top = 'calc(anchor(top) + ' + inset + ')';
      mount.style.left = 'calc(anchor(right) - ' + size + ' - ' + inset + ')';
    } else {
      const box = el.getBoundingClientRect();
      mount.style.top = '0px';
      mount.style.left = '0px';
      const origin = mount.getBoundingClientRect();
      mount.style.top = box.top - origin.top + parseInt(inset, 10) + 'px';
      mount.style.left = box.right - origin.left - parseInt(size, 10) - parseInt(inset, 10) + 'px';
    }
  }

  function register(el) {
    if (state.reg.has(el)) return;

    state.seq += 1;
    const id = 'igdl' + state.seq + Date.now().toString(36);
    try {
      el.setAttribute('data-igdl-id', id);
    } catch {
      return;
    }

    const rec = {
      id,
      el,
      btn: null,
      state: 'idle',
      fit: '',
      shown: true
    };
    rec.btn = makeButton(rec);
    try {
      rec.fit = getComputedStyle(el).objectFit || '';
    } catch {
      rec.fit = '';
    }
    if (el.tagName === 'A') mountCard(rec);
    else layer.appendChild(rec.btn);
    state.reg.set(el, rec);
    updatePanelCount();

    if (rec.mount) return;
    const onResize = () => {
      try {
        rec.fit = getComputedStyle(el).objectFit || '';
      } catch {
        /* ignore */
      }
    };
    el.addEventListener('load', onResize, { passive: true });
    el.addEventListener('loadedmetadata', onResize, { passive: true });
  }

  function unregister(el) {
    const rec = state.reg.get(el);
    if (!rec) return;
    rec.mount?.remove();
    if (rec.anchor && el.style.anchorName === rec.anchor) {
      el.style.anchorName = rec.oldAnchor;
    }
    rec.btn.remove();
    state.reg.delete(el);
    updatePanelCount();
  }

  function scan() {
    if (!state.settings.enabled || !host) return;
    const nodes = document.querySelectorAll('img, video, a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"], a[href*="/tv/"]');
    for (const el of nodes) {
      if (state.reg.has(el)) continue;
      if (!isEligible(el)) continue;
      if (el.tagName === 'VIDEO' && !state.settings.showOnVideo) continue;
      if (el.tagName === 'IMG' && !state.settings.showOnImage) continue;
      register(el);
    }
    for (const [el, rec] of state.reg) {
      if (!el.isConnected) unregister(el);
      else if (!isEligible(el)) {
        rec.btn.style.display = 'none';
        rec.hidden = true;
      } else {
        if (rec.mount) mountCard(rec);
        rec.hidden = false;
      }
    }
    positionAll();
  }

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = 0;
      scan();
    }, 50);
  }

  function contentRect(el, fit) {
    const r = el.getBoundingClientRect();
    if (fit !== 'contain' && fit !== 'scale-down') return r;
    const w = el.naturalWidth || el.videoWidth || 0;
    const h = el.naturalHeight || el.videoHeight || 0;
    if (!w || !h || !r.width || !r.height) return r;
    const scale = Math.min(r.width / w, r.height / h);
    const cw = w * scale;
    const ch = h * scale;
    return {
      left: r.left + (r.width - cw) / 2,
      top: r.top + (r.height - ch) / 2,
      width: cw,
      height: ch,
      right: r.left + (r.width + cw) / 2,
      bottom: r.top + (r.height + ch) / 2
    };
  }

  function isStoryPage() {
    return location.pathname.startsWith('/stories/');
  }

  function clippedBounds(el, rect, story) {
    let { left, top, right, bottom } = rect;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const css = getComputedStyle(p);
      if (!story && (p.getAttribute('aria-hidden') === 'true' || css.opacity === '0' || css.visibility === 'hidden')) return null;
      // A carousel track can be wider than the screen. Keep walking up
      // to its actual clipping viewport and the enclosing post.
      const clipX = css.overflowX !== 'visible' || (!story && p.tagName === 'ARTICLE');
      const clipY = css.overflowY !== 'visible';
      if (!clipX && !clipY) continue;
      const box = p.getBoundingClientRect();
      if (clipX && box.width) {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
      if (clipY && box.height) {
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
      if (right <= left || bottom <= top) return null;
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  function positionAll() {
    if (!state.settings.enabled || !host) return;
    const modal = front(innerWidth / 2, innerHeight / 2)?.closest(dialogs);
    const story = isStoryPage();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const seen = new Set();
    for (const rec of state.reg.values()) {
      const el = rec.el;
      if (!el.isConnected) {
        unregister(el);
        continue;
      }
      if (rec.hidden) {
        rec.btn.style.display = 'none';
        continue;
      }
      if (modal && !modal.contains(el)) {
        rec.btn.style.display = 'none';
        rec.shown = false;
        continue;
      }
      // Native card controls scroll and clip with their containing block.
      if (rec.mount) {
        if (rec.btn.style.display) rec.btn.style.display = '';
        continue;
      }
      const rect = story ? clippedBounds(el, el.getBoundingClientRect(), true) : contentRect(el, rec.fit);
      if (
        !rect ||
        rect.width < 64 ||
        rect.height < 64 ||
        rect.top < -7 ||
        rect.right < 60 ||
        rect.left > vw - 8 ||
        rect.bottom < 40 ||
        rect.top > vh - 8
      ) {
        rec.btn.style.display = 'none';
        rec.shown = false;
        continue;
      }
      const size = rect.width < 190 ? 26 : 30;
      const inset = size === 26 ? 7 : 10;
      const activeStory = story && rect.left <= vw / 2 && rect.right >= vw / 2;
      const topOffset = activeStory ? 58 : inset;
      const left = Math.max(4, rect.right - size - inset);
      const top = Math.max(4, rect.top + topOffset);
      if (!story) {
        const visible = clippedBounds(el, rect, false);
        // Never move a hidden slide's control onto the visible slide.
        if (!visible || visible.width < rect.width * 0.95 ||
            left < visible.left || left + size > Math.min(visible.right, vw) ||
            top < visible.top || top + size > Math.min(visible.bottom, vh)) {
          rec.btn.style.display = 'none';
          rec.shown = false;
          continue;
        }
      }
      const hit = front(left + size / 2, top + size / 2);
      const scope = el.parentElement;
      const dialog = hit?.closest(dialogs);
      if (!hit || (dialog && !dialog.contains(el)) ||
          (!scope?.contains(hit) && !hit.contains(el) && !scope?.parentElement?.contains(hit) && !el.closest('article, section')?.contains(hit))) {
        rec.btn.style.display = 'none';
        continue;
      }
      const key = Math.round(left) + ':' + Math.round(top);
      if (seen.has(key)) {
        rec.btn.style.display = 'none';
        rec.shown = false;
        continue;
      }
      seen.add(key);
      rec.btn.style.display = '';
      rec.btn.style.width = size + 'px';
      rec.btn.style.height = size + 'px';
      rec.btn.style.transition = story ? 'none' : '';
      rec.btn.style.transform = 'translate3d(' + left + 'px,' + top + 'px,0)';
      rec.btn.style.left = '0';
      rec.btn.style.top = '0';
      rec.shown = true;
    }
  }

  function updatePanelCount() {
    if (!panelCount) return;
    const n = Math.max(state.reg.size, state.pageCount || 0);
    panelCount.textContent = t('count', n);
  }

  function startTimers() {
    if (posTimer) return;
    let storyDirty = false;
    const moving = new Set();
    const requestPosition = () => {
      if (positionFrame) return;
      positionFrame = requestAnimationFrame(() => {
        positionFrame = 0;
        if (storyDirty) {
          storyDirty = false;
          scan();
        } else positionAll();
        for (const node of moving) {
          if (!node.isConnected || !node.getAnimations().some(a => a.playState === 'running' && a.transitionProperty)) moving.delete(node);
        }
        if (state.settings.enabled && (isStoryPage() || moving.size)) requestPosition();
      });
    };
    requestPosition();
    posTimer = setInterval(() => {
      if (!document.hidden && !positionFrame) requestPosition();
    }, 140);
    window.addEventListener('scroll', requestPosition, { capture: true, passive: true });
    window.addEventListener('resize', requestPosition, { passive: true });
    document.addEventListener('transitionrun', e => {
      if (!['transform', 'translate', 'left', 'right'].includes(e.propertyName) ||
          !e.target.closest('article, [role="dialog"], li, ul') && !e.target.querySelector('[data-igdl-id]')) return;
      moving.add(e.target);
      requestPosition();
    }, true);
    setInterval(() => {
      if (document.hidden) return;
      scan();
      refreshPageCount();
    }, 1600);
    new MutationObserver(() => {
      if (isStoryPage()) storyDirty = true;
      else scheduleScan();
      // Modal insertion/removal is a DOM mutation; hide/show controls without
      // waiting for the periodic positioning tick.
      requestPosition();
    }).observe(document.documentElement, {
      attributes: true, attributeFilter: ['href', 'aria-hidden', 'aria-modal', 'open', 'role'],
      childList: true,
      subtree: true
    });
  }

  /* ---------------- messaging to MAIN world ---------------- */

  function wantOf(el) {
    if (el?.tagName === 'A' && (/\/reels?\//.test(el.pathname) || el.querySelector('video'))) return 'video';
    return el && el.tagName === 'VIDEO' ? 'video' : 'image';
  }

  const profileCache = new Map();
  async function profileMedia(el, username) {
    const src = el.currentSrc || el.src;
    const key = username + ':' + src;
    const cached = profileCache.get(key);
    if (cached && cached.until > Date.now()) return cached.result;
    let user;
    try {
      const response = await fetch('/api/v1/users/web_profile_info/?username=' + encodeURIComponent(username), {
        credentials: 'same-origin', headers: { 'X-IG-App-ID': '936619743392459' },
        signal: AbortSignal.timeout(4500)
      });
      if (response.ok) {
        const data = (await response.json()).data?.user;
        if (data?.username?.toLowerCase() === username.toLowerCase()) user = data;
      }
    } catch { /* Use the avatar already delivered to this page. */ }
    const candidates = [
      user?.hd_profile_pic_url_info,
      ...(Array.isArray(user?.hd_profile_pic_versions) ? user.hd_profile_pic_versions : []),
      { url: user?.profile_pic_url_hd, hd: true },
      ...(el.srcset || '').split(',').map(part => {
        const [url, descriptor] = part.trim().split(/\s+/);
        const width = descriptor?.endsWith('w') ? parseInt(descriptor, 10) : 0;
        return { url, width, height: width };
      }),
      { url: src, width: el.naturalWidth, height: el.naturalHeight },
      { url: user?.profile_pic_url }
    ].filter(c => /^https:\/\/(?:[\w-]+\.)*(?:cdninstagram\.com|fbcdn\.net|instagram\.com)\//i.test(c?.url));
    if (!candidates.length) return { ok: false };
    const area = c => Number(c.width) * Number(c.height) || 0;
    await Promise.all(candidates.filter(c => !area(c) && c.url !== src).map(c => new Promise(resolve => {
      const img = new Image();
      const timer = setTimeout(resolve, 2000);
      img.onload = img.onerror = () => {
        clearTimeout(timer);
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        resolve();
      };
      img.src = c.url;
    })));
    const chosen = candidates.sort((a, b) => area(b) - area(a))[0];
    const result = { ok: true, source: 'profile', item: {
      kind: 'image', username, url: chosen.url, width: chosen.width, height: chosen.height
    }};
    if (profileCache.size >= 40) profileCache.delete(profileCache.keys().next().value);
    profileCache.set(key, { result, until: Date.now() + (user ? 300000 : 30000) });
    return result;
  }

  function requestResolve(rec, timeoutMs) {
    if (rec.resolving) return rec.resolving;
    const owner = avatarOwner(rec.el);
    rec.resolving = (owner ? profileMedia(rec.el, owner) : resolveOnce(rec, timeoutMs))
      .finally(() => { rec.resolving = null; });
    return rec.resolving;
  }

  function resolveOnce(rec, timeoutMs) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        state.waiters.delete(rec.id);
        resolve({ ok: false, reason: 'timeout' });
      }, timeoutMs || 6000);
      state.waiters.set(rec.id, {
        timer,
        resolve: (payload) => {
          clearTimeout(timer);
          state.waiters.delete(rec.id);
          resolve(payload);
        }
      });
      window.postMessage(
        { __igdl: 'resolve', id: rec.id, want: wantOf(rec.el), href: location.href },
        '*'
      );
    });
  }

  let collectSeq = 0;
  function collectPage(timeoutMs) {
    const reqId = 'c' + ++collectSeq + Date.now().toString(36);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        state.collectWaiters.delete(reqId);
        resolve({ items: [], visible: [] });
      }, timeoutMs || 5000);
      state.collectWaiters.set(reqId, {
        timer,
        resolve: (payload) => {
          clearTimeout(timer);
          state.collectWaiters.delete(reqId);
          resolve(payload);
        }
      });
      window.postMessage({ __igdl: 'collect', reqId, href: location.href }, '*');
    });
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.__igdl === 'resolved') {
      const w = state.waiters.get(d.id);
      if (w) w.resolve(d);
      return;
    }
    if (d.__igdl === 'collected') {
      const w = state.collectWaiters.get(d.reqId);
      if (w) w.resolve(d);
    }
  });

  async function refreshPageCount() {
    if (Date.now() - state.lastCollect < 2800) return;
    state.lastCollect = Date.now();
    const got = await collectPage(2500);
    state.pageCount = Math.max(state.reg.size, (got.items || []).length);
    updatePanelCount();
  }

  /* ---------------- downloads ---------------- */

  function extFor(url, kind) {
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

  function mediaOwner(item, el, path = location.pathname) {
    if (item.username) return item.username;
    const story = path.match(/^\/stories\/(?!highlights(?:\/|$))([\w.]+)/i);
    if (story) return story[1];
    const link = el?.closest('a[href]')?.pathname || '';
    const author = link.match(/^\/([\w.]+)\/(?:p|reels?|tv)\//)?.[1];
    if (author) return author;
    const header = el?.closest('article')?.querySelector('header a[href^="/"]');
    const owner = header?.pathname?.match(/^\/([\w.]+)\/?$/)?.[1];
    if (owner) return owner;
    const profile = path.match(/^\/([\w.]+)\/(?:(?:reels|tagged)\/)?$/)?.[1];
    return profile && !/^(explore|reels|accounts|direct|stories|p|reel|tv)$/.test(profile) ? profile : null;
  }

  function metaFor(item, el) {
    return {
      kind: item.kind || wantOf(el),
      username: mediaOwner(item, el),
      code: item.code || null,
      pk: item.pk || null,
      index: item.index || null,
      taken_at: item.taken_at || null,
      ext: extFor(item.url, item.kind)
    };
  }

  function sendDownload(item, el, rec, onToken) {
    if (!hasChrome || !chrome.runtime || !chrome.runtime.id) {
      toast(t('reload'), 'err');
      return Promise.resolve(null);
    }
    const token = (crypto.randomUUID && crypto.randomUUID()) || 't' + Date.now() + Math.random().toString(36).slice(2);
    if (rec) rec.token = token;
    onToken?.(token);
    const msg = {
      type: 'igdl:download',
      url: item.url,
      token,
      meta: metaFor(item, el),
      page: location.pathname
    };
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (resp) => {
          if (chrome.runtime.lastError || !resp || !resp.ok) {
            const errText =
              (resp && resp.error) ||
              (chrome.runtime.lastError && chrome.runtime.lastError.message) ||
              'unknown';
            if (/context invalidated|extension context/i.test(errText)) {
              toast(t('reload'), 'err');
            } else {
              toast(t(IGDL.errorKey(errText)), 'err');
            }
            resolve(null);
            return;
          }
          resolve(token);
        });
      } catch (err) {
        toast(t('failed'), 'err');
        resolve(null);
      }
    });
  }

  async function onItemClick(rec) {
    if (rec.state === 'pending') return;
    setBtnState(rec, 'pending');
    const res = await requestResolve(rec);
    if (!res || !res.ok || !res.item || !res.item.url) {
      setBtnState(rec, 'error');
      toast(t('missing'), 'err');
      setTimeout(() => setBtnState(rec, 'idle'), 2200);
      return;
    }
    rec.item = res.item;
    rec.source = res.source;
    const token = await sendDownload(res.item, rec.el, rec);
    if (!token) {
      setBtnState(rec, 'error');
      setTimeout(() => setBtnState(rec, 'idle'), 2200);
      return;
    }
  }

  function updateBatch(b) {
    if (state.bulk !== b) return;
    const processed = b.done + b.failed + b.canceled;
    progressToast().set(processed, b.total);
    if (processed < b.total) return;
    progressBox.close();
    state.bulk = null;
    toast(t('summary', b.done, b.canceled, b.failed), b.failed ? 'err' : b.canceled ? '' : 'ok');
  }

  function handleStatus(msg) {
    if (!['completed', 'error', 'canceled'].includes(msg.state)) return;
    const batch = state.bulk;
    if (batch?.tokens.delete(msg.token)) {
      if (msg.state === 'completed') batch.done++;
      else if (msg.state === 'canceled') batch.canceled++;
      else batch.failed++;
      updateBatch(batch);
      return;
    }
    const button = listDownloads.get(msg.token);
    const rec = Array.from(state.reg.values()).find(r => r.token === msg.token);
    const success = msg.state === 'completed';
    const canceled = msg.state === 'canceled';
    if (button) {
      listDownloads.delete(msg.token);
      button.disabled = false;
      button.innerHTML = success ? ICON_CHECK : canceled ? ICON_DOWNLOAD : ICON_ERROR;
    }
    if (rec) {
      rec.token = null;
      const status = success ? 'done' : canceled ? 'idle' : 'error';
      setBtnState(rec, status);
      if (!canceled) setTimeout(() => {
        if (rec.state === status) setBtnState(rec, 'idle');
      }, 2600);
    }
    const key = success || canceled ? msg.state : msg.error || 'failed';
    toast(t(key), success ? 'ok' : canceled ? '' : 'err');
  }

  if (hasChrome) {
    try {
      chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'igdl:status') {
          handleStatus(msg);
          return;
        }
        if (msg.type === 'igdl:page-info') {
          sendResponse({
            instagram: true,
            enabled: !!state.settings.enabled,
            count: Math.max(state.reg.size, state.pageCount || 0),
            bulk: !!state.bulk
          });
        }
      });
    } catch {
      /* ignore */
    }
  }

  const listDownloads = new Map();

  function mediaRow(item) {
    const row = document.createElement('div');
    row.className = 'igdl-item';
    row.innerHTML = '<span class="igdl-thumb"></span><div class="igdl-info"><b></b><small></small></div><button type="button" class="igdl-gear"></button>';
    const video = item.kind === 'video';
    const thumb = row.firstElementChild;
    thumb.textContent = video ? '▶' : '▧';
    const src = video ? item.poster : item.url;
    if (/^https:\/\/(?:[\w-]+\.)*(?:cdninstagram\.com|fbcdn\.net|instagram\.com)\//i.test(src)) {
      const img = new Image();
      img.loading = 'lazy';
      img.alt = '';
      img.onerror = () => thumb.textContent = video ? '▶' : '▧';
      img.src = src;
      thumb.replaceChildren(img);
    }
    const owner = item.username ? '@' + item.username : t('unknown');
    const type = t(video ? 'video' : 'photo');
    row.querySelector('b').textContent = owner;
    row.querySelector('small').textContent = [type, item.width && item.height ? item.width + ' × ' + item.height : '', item.index > 1 ? '#' + item.index : ''].filter(Boolean).join(' · ');
    const button = row.querySelector('button');
    button.innerHTML = ICON_DOWNLOAD;
    button.title = owner + ' · ' + t(video ? 'saveVideo' : 'savePhoto');
    button.onclick = async () => {
      button.disabled = true;
      button.textContent = '…';
      let pending;
      const token = await sendDownload(item, null, null, id => {
        pending = id;
        listDownloads.set(id, button);
      });
      if (!token) {
        listDownloads.delete(pending);
        button.disabled = false;
        button.innerHTML = ICON_ERROR;
      }
    };
    return row;
  }

  function setupList(toggle, settings) {
    const box = document.createElement('section');
    box.id = 'igdl-list';
    box.className = 'igdl-pop igdl-list';
    box.innerHTML = '<div class="igdl-list-head"><b aria-live="polite"></b><button type="button" class="igdl-gear" data-label="close">×</button></div><div class="igdl-items" tabindex="0"></div>';
    shadow.append(box);
    const title = box.querySelector('b');
    const rows = box.lastElementChild;
    let timer, generation = 0, lastPath, signature;
    function close() {
      generation++;
      clearInterval(timer);
      toggle.setAttribute('aria-expanded', 'false');
      box.classList.remove('open');
      rows.replaceChildren();
    }
    async function refresh() {
      const path = location.pathname;
      const key = path + '|' + Array.from(state.reg.values(), r => r.hidden ? '' : r.el.href || r.el.currentSrc || r.id).join('|');
      if (key === signature) return;
      signature = key;
      const ticket = ++generation;
      if (lastPath !== path) {
        title.textContent = t('loading');
        rows.replaceChildren();
        lastPath = path;
      }
      const list = await gatherMedia();
      if (ticket !== generation || path !== location.pathname) return;
      title.textContent = list.length ? t('count', list.length) : t('empty');
      if (!list.length) signature = null;
      const offset = rows.scrollTop;
      const previous = new Map(Array.from(rows.children, row => [row.mediaUrl, row]));
      const fragment = document.createDocumentFragment();
      for (const item of list) {
        const row = previous.get(item.url) || mediaRow(item);
        row.mediaUrl = item.url;
        fragment.append(row);
      }
      rows.replaceChildren(fragment);
      rows.scrollTop = offset;
    }
    toggle.onclick = () => {
      if (box.classList.contains('open')) return close();
      settings.classList.remove('open');
      panel.querySelector('[data-label="settings"]').setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-expanded', 'true');
      box.classList.add('open');
      lastPath = signature = null;
      refresh();
      timer = setInterval(refresh, 1400);
    };
    box.querySelector('button').onclick = close;
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && box.classList.contains('open')) {
        e.stopPropagation();
        close();
        toggle.focus();
      }
    }, true);
    return close;
  }

  async function gatherMedia() {
    const path = location.pathname;
    const singleView = /^\/(?:p|reel|reels|tv)\//.test(path) || /^\/stories\//.test(path);
    const collected = await collectPage(5000);
    const items = (collected.items || []).slice();

    if (!singleView || !items.length) {
      const known = new Set(items.map(it => it.code).filter(Boolean));
      const recs = Array.from(state.reg.values()).filter(r => {
        if (!r.el.isConnected || r.hidden) return false;
        const code = r.el.pathname?.split('/').filter(Boolean).pop();
        return !code || !known.has(code);
      });
      const resolved = await Promise.all(
        recs.map(async (r) => {
          const res = await requestResolve(r, 5000);
          if (!res?.ok || !res.item) return null;
          const item = res.item;
          const el = r.el;
          return { ...item, username: mediaOwner(item, el, path),
            poster: item.poster || el.poster || el.querySelector('img')?.currentSrc };
        })
      );
      for (const it of resolved) if (it) items.push(it);
    }

    const unique = new Map();
    for (const it of items) {
      if (!it?.url || unique.has(it.url)) continue;
      unique.set(it.url, { ...it, username: mediaOwner(it, null, path) });
    }
    return Array.from(unique.values());
  }

  async function bulkDownload(mainBtn) {
    if (state.bulk) return;
    mainBtn.disabled = true;
    const path = location.pathname;
    const list = await gatherMedia();
    mainBtn.disabled = false;
    if (path !== location.pathname) return;
    if (!list.length) {
      toast(t('empty'), 'err');
      return;
    }

    const b = { total: list.length, done: 0, failed: 0, canceled: 0, tokens: new Set() };
    state.bulk = b;
    const p = progressToast();
    if (p) p.set(0, b.total);

    for (const item of list) {
      let pending;
      const token = await sendDownload(item, null, null, id => {
        pending = id;
        b.tokens.add(id);
      });
      if (!token) {
        b.tokens.delete(pending);
        b.failed++;
        updateBatch(b);
      }
      await new Promise(r => setTimeout(r, 40));
    }
  }

  /* ---------------- boot ---------------- */

  async function boot() {
    state.settings = await settingsGet();
    buildUi();
    scan();
    if (hasChrome) {
      try {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== 'sync') return;
          let touched = false;
          for (const k of Object.keys(changes)) {
            if (k in DEFAULTS) {
              state.settings[k] = changes[k].newValue;
              touched = true;
            }
          }
          if (touched && host) {
            if (changes.language && host.lang !== state.settings.language) renderLanguage();
            const pop = shadow.querySelector('.igdl-pop');
            const range = pop.querySelector('[data-k="concurrency"]');
            const conc = pop.querySelector('.igdl-conc');
            const folder = pop.querySelector('[data-k="subfolder"]');
            const sw = pop.querySelector('[data-k="enabled"]');
            syncPopControls(pop, range, conc, folder, sw);
            applyEnabled();
            refreshPageCount();
          }
        });
      } catch {
        /* ignore */
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
