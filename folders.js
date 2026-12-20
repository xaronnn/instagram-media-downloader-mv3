'use strict';

const Folders = (() => {
  function normalize(value) {
    const path = String(value ?? '').trim().replaceAll('\\', '/').replace(/\/+$/, '');
    if (!path || path.length > 100 || path.split('/').some(part =>
      !part || part.trim() !== part || /[. ]$|[<>:"|?*\x00-\x1f]/.test(part) ||
      /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) return null;
    return path;
  }

  function rootOf(file, suggested) {
    const path = file.replaceAll('\\', '/');
    const suffix = '/' + suggested.split('/').slice(0, -1).join('/');
    const parent = path.slice(0, path.lastIndexOf('/'));
    if (!parent.endsWith(suffix)) return null;
    return parent.slice(0, -suffix.length) || '/';
  }

  function bind(input, language, commit) {
    const preview = input.parentElement.querySelector('output');
    const reset = input.parentElement.querySelector('button');
    let root = '';
    let saved = 'Instagram';
    function paint() {
      const relative = normalize(input.value);
      const t = key => IGDL.translate(language(), key);
      const sep = /^[A-Z]:|^\/\//i.test(root) ? '\\' : '/';
      input.setAttribute('aria-invalid', String(!relative));
      preview.textContent = relative
        ? [(root || 'Downloads').replace(/\/$/, ''), relative, t('accountPath')].join('/').replaceAll('/', sep)
        : t('invalidPath');
      preview.title = root ? t('lastRoot') : t('inside');
    }
    function sync(value) {
      saved = normalize(value) || 'Instagram';
      if (!input.matches(':focus')) input.value = saved;
      paint();
    }
    function save() {
      const value = normalize(input.value);
      if (value && value !== saved) {
        saved = value;
        commit(value);
      }
      paint();
    }
    input.addEventListener('input', paint);
    input.addEventListener('change', save);
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') input.value = saved;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        save();
        if (normalize(input.value)) input.blur();
      }
    });
    reset.onclick = () => {
      input.value = 'Instagram';
      save();
      input.focus();
    };
    chrome.storage.local.get('downloadRoot').then(data => {
      root = data.downloadRoot || '';
      paint();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.downloadRoot) {
        root = changes.downloadRoot.newValue || '';
        paint();
      }
    });
    input.refreshPath = paint;
    input.syncFolder = sync;
    return sync;
  }

  return { normalize, rootOf, bind };
})();
