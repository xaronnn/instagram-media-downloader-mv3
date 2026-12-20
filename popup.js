'use strict';

const DEFAULTS = { language: 'en', enabled: true, concurrency: 3, subfolder: 'Instagram' };

const el = (id) => document.getElementById(id);
const enabledBtn = el('enabled');
const conc = el('conc');
const concVal = el('concVal');
const folder = el('folder');
const statusEl = el('status');

let language = 'en';
const t = key => IGDL.translate(language, key);
function renderLanguage(code) {
  language = IGDL.localize(document, code);
  document.documentElement.lang = language;
  folder.refreshPath();
  refreshStats();
}

function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(DEFAULTS, (v) => resolve(Object.assign({}, DEFAULTS, v || {})));
  });
}

function save(patch) {
  chrome.storage.sync.set(patch);
}

function paintSwitch(on) {
  enabledBtn.classList.toggle('on', !!on);
  enabledBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
}

function withActiveTab(fn) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs && tabs[0];
    if (!tab || !tab.id) {
      fn(null);
      return;
    }
    fn(tab);
  });
}

function askPage(tab) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 1200);
    try {
      chrome.tabs.sendMessage(tab.id, { type: 'igdl:page-info' }, (resp) => {
        clearTimeout(timer);
        if (chrome.runtime.lastError) resolve(null);
        else resolve(resp || null);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

async function refreshStats() {
  const stats = await new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: 'igdl:stats' }, (r) => resolve(r || { queued: 0, active: 0 }));
    } catch {
      resolve({ queued: 0, active: 0 });
    }
  });
  el('queueCount').textContent = String(stats.queued || 0);
  el('activeCount').textContent = String(stats.active || 0);

  withActiveTab(async (tab) => {
    if (!tab) {
      el('pageCount').textContent = '-';
      return;
    }
    const info = await askPage(tab);
    if (info && info.instagram) {
      el('pageCount').textContent = String(info.count || 0);
      statusEl.textContent = info.enabled ? t('ready') : t('off');
    } else {
      el('pageCount').textContent = '-';
      statusEl.textContent = t('inactive');
    }
  });
}

async function init() {
  const s = await getSettings();
  paintSwitch(s.enabled);
  conc.value = String(Math.min(8, Math.max(1, Number(s.concurrency) || 3)));
  concVal.textContent = conc.value;
  Folders.bind(folder, () => language, subfolder => save({ subfolder }))(s.subfolder);

  enabledBtn.addEventListener('click', () => {
    const on = !enabledBtn.classList.contains('on');
    paintSwitch(on);
    save({ enabled: on });
  });

  conc.addEventListener('input', () => {
    concVal.textContent = conc.value;
    save({ concurrency: Number(conc.value) || 3 });
  });


  el('openIg').addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://www.instagram.com/' });
  });

  renderLanguage(s.language);
  document.querySelector('[data-language]').onchange = e => {
    renderLanguage(e.target.value);
    save({ language });
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes.subfolder) folder.syncFolder(changes.subfolder.newValue);
    if (area === 'sync' && changes.language) renderLanguage(changes.language.newValue);
  });
  setInterval(refreshStats, 1200);
}

init();
