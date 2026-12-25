import {
  getSettings, applyTheme, parseHttpUrl, isBlockedUrl, extensionFromUrl, extensionFromMime,
  categoryFromExtension, suggestName, EXTENSIONS, formatBytes, explainError,
} from '../shared/lib.js';
import { enableRipples } from '../shared/ripple.js';

const $ = (selector) => document.querySelector(selector);
const ICONS = {
  video: 'M8 6l11 6-11 6z',
  audio: 'M9 18V6l10-2v12M9 18a3 2.5 0 1 1-3-2.5A3 2.5 0 0 1 9 18zm10-2a3 2.5 0 1 1-3-2.5 3 2.5 0 0 1 3 2.5z',
  image: 'M4 5h16v14H4zM4 16l5-5 5 5 2-2 4 4M15.5 9.5h.01',
};

const state = {
  tab: 'video',
  media: { video: [], audio: [], image: [] },
  scanned: false,
  selected: new Set(),
  history: [],
  settings: null,
  activeTab: null,
  scanId: 0,
};

/* ---------- small DOM helpers (text is never parsed as HTML) ---------- */

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(Boolean));
  return node;
}

function icon(category) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[category]);
  svg.append(path);
  return svg;
}

function preview(url, category, alt = '') {
  if (!url) return icon(category);
  const img = el('img', { alt, loading: 'lazy', referrerPolicy: 'no-referrer' });
  img.addEventListener('error', () => img.replaceWith(icon(category)));
  img.src = url;
  return img;
}

function showMessage(text, isError = false) {
  const node = $('#message');
  node.textContent = text || '';
  node.hidden = !text;
  node.classList.toggle('error', isError);
}

async function send(type, payload = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...payload });
  if (!response?.ok) throw new Error(response?.error || 'AquaFlow could not complete that action.');
  return response.data;
}

/* ---------- detection ---------- */

const hasAccess = (url) => chrome.permissions.contains({ origins: [`${url.protocol}//${url.hostname}/*`] });

function sameOrigin(a, b) {
  return parseHttpUrl(a)?.origin === parseHttpUrl(b)?.origin;
}

async function scanActiveTab() {
  const tab = state.activeTab;
  const url = tab?.url || '';
  if (url && !parseHttpUrl(url)) throw new Error('Chrome does not allow extensions to read this page. Open a website, or paste a link.');
  if (isBlockedUrl(url)) throw new Error('This site does not permit downloading, so AquaFlow does not scan it.');
  try {
    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({ target, files: ['content/content.js'] });
    const [frame] = await chrome.scripting.executeScript({ target, func: () => globalThis.AquaFlowScan() });
    return frame.result;
  } catch {
    throw new Error('AquaFlow cannot read this page. Chrome protects some pages, such as the Web Store and built-in viewers.');
  }
}

function directResult(url, ext) {
  const category = categoryFromExtension(ext);
  const result = { pageUrl: url, title: '', videos: [], audios: [], images: [], notes: {} };
  if (category === 'image') result.images.push({ url, ext, title: '', thumb: url });
  else result[`${category}s`].push({ title: '', thumb: '', variants: [{ url, ext, quality: '' }] });
  return result;
}

/** Reads a pasted link. Needs the user's permission for that one site. */
async function scanRemote(url) {
  const ext = extensionFromUrl(url.href);
  if (ext) return directResult(url.href, ext);

  let response;
  try {
    // No cookies: only publicly reachable content is read.
    response = await fetch(url.href, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
  } catch {
    throw new Error('Could not open that link. Check the address, or open the page in a tab and detect it there.');
  }
  if (!response.ok) throw new Error(`The site answered with error ${response.status}. You may need to sign in: open it in a tab instead.`);
  if (isBlockedUrl(response.url)) throw new Error('This link leads to a site that does not permit downloading.');

  const type = response.headers.get('content-type') || '';
  const typeExt = extensionFromMime(type);
  if (typeExt) {
    response.body?.cancel();
    return directResult(url.href, typeExt);
  }
  if (!type.includes('html')) {
    response.body?.cancel();
    throw new Error('That link is not a web page or a supported media file.');
  }
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
  return globalThis.AquaFlowScan(doc, response.url);
}

async function detect(event) {
  event.preventDefault();
  let raw = $('#urlInput').value.trim();
  if (raw && !/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = `https://${raw}`;
  const url = raw ? parseHttpUrl(raw) : null;
  if (raw && !url) return showMessage('Enter a valid web address starting with http or https.', true);
  if (url && isBlockedUrl(url.href)) return showMessage('This site does not permit downloading.', true);

  const useTab = !url || url.href === parseHttpUrl(state.activeTab?.url)?.href;

  // permissions.request must be called directly from the click, before any other await.
  if (!useTab && !extensionFromUrl(url.href)) {
    await chrome.storage.session.set({ pendingUrl: url.href }); // Chrome may close the popup to ask
    const granted = await chrome.permissions.request({ origins: [`${url.protocol}//${url.hostname}/*`] });
    await chrome.storage.session.remove('pendingUrl');
    if (!granted) return showMessage('Permission is needed to read that page. Nothing was accessed.', true);
  }
  await runScan(useTab ? null : url);
}

async function runScan(url) {
  const scanId = ++state.scanId;
  showMessage('');
  $('#loading').hidden = false;
  $('#results').hidden = true;
  $('#selectionBar').hidden = true;
  $('#detectButton').disabled = true;

  try {
    const result = url ? await scanRemote(url) : await scanActiveTab();
    if (scanId !== state.scanId) return;
    state.media = buildMedia(result);
    state.scanned = true;
    state.selected.clear();
    const total = Object.values(state.media).reduce((n, list) => n + list.length, 0);
    if (!state.media[state.tab].length && total) {
      state.tab = ['video', 'audio', 'image'].find((c) => state.media[c].length);
    }
    showNotes(result.notes, total);
    loadSizes(scanId);
  } catch (error) {
    if (scanId !== state.scanId) return;
    state.media = { video: [], audio: [], image: [] };
    state.scanned = false;
    state.selected.clear();
    showMessage(error.message, true);
  } finally {
    if (scanId === state.scanId) {
      $('#loading').hidden = true;
      $('#results').hidden = false;
      $('#detectButton').disabled = false;
      render();
    }
  }
}

function showNotes(notes, total) {
  const parts = [];
  if (notes.protected) parts.push('Protected (DRM) media was skipped.');
  if (notes.streams) parts.push('Streaming media was found; it is not offered as a file.');
  if (!total && notes.frames) parts.push('Embedded players from other sites cannot be read: open them in their own tab.');
  showMessage(parts.join(' '));
}

/** Converts scanner output into list items, filtering anything that cannot be saved. */
function buildMedia(result) {
  const media = { video: [], audio: [], image: [] };
  const pageTitle = result.title;

  for (const category of ['video', 'audio']) {
    const preferred = state.settings[`${category}Format`];
    result[`${category}s`].forEach((entry, index) => {
      const variants = entry.variants
        .filter((v) => !isBlockedUrl(v.url))
        .map((v) => ({ ...v, ext: extensionFromUrl(v.url) || extensionFromMime(v.mime), size: 0 }))
        // WebM holds either audio or video, so it is allowed in both lists.
        .filter((v) => !v.ext || EXTENSIONS[category].includes(v.ext));
      if (!variants.length) return;
      variants.sort((a, b) => (b.ext === preferred) - (a.ext === preferred) || parseInt(b.quality || 0, 10) - parseInt(a.quality || 0, 10));
      const fallback = pageTitle && result[`${category}s`].length > 1 ? `${pageTitle} ${index + 1}` : pageTitle;
      const fileName = suggestName(variants[0].url, entry.title);
      // Generic names such as "video" or "index" are replaced with the page title.
      const name = !entry.title && fallback && /^(media|video|audio|index|file|download|\d+)$/i.test(fileName) ? suggestName('', fallback) : fileName;
      media[category].push({ category, name, thumb: entry.thumb, duration: entry.duration, variants, choice: 0 });
    });
  }

  media.image = result.images
    .filter((i) => !isBlockedUrl(i.url))
    .map((i) => ({
      category: 'image', name: suggestName(i.url, i.title), thumb: i.thumb, width: i.width, height: i.height,
      choice: 0, variants: [{ url: i.url, ext: i.ext === 'jpeg' ? 'jpg' : i.ext, quality: '', size: 0 }],
    }));
  return media;
}

/** Asks servers for file sizes, only where Chrome already permits access. */
async function loadSizes(scanId) {
  const queue = Object.values(state.media).flat().flatMap((item) => item.variants).slice(0, 80);
  const tabUrl = state.activeTab?.url;
  const worker = async () => {
    for (let v = queue.shift(); v && scanId === state.scanId; v = queue.shift()) {
      const url = parseHttpUrl(v.url);
      if (!sameOrigin(v.url, tabUrl) && !(await hasAccess(url))) continue;
      try {
        const response = await fetch(v.url, { method: 'HEAD', signal: AbortSignal.timeout(6000) });
        if (!response.ok || /text\/html/.test(response.headers.get('content-type') || '')) continue;
        v.size = Number(response.headers.get('content-length')) || 0;
        v.ext ||= extensionFromMime(response.headers.get('content-type') || '');
        if (scanId === state.scanId) updateMeta(v);
      } catch { /* size stays unknown */ }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
}

/* ---------- results ---------- */

function describe(item) {
  const v = item.variants[item.choice];
  const parts = [v.ext ? v.ext.toUpperCase() : 'Format unknown'];
  if (v.quality) parts.push(v.quality);
  else if (item.category === 'audio' && v.size && item.duration) parts.push(`≈${Math.round((v.size * 8) / item.duration / 1000)} kbps`);
  parts.push(formatBytes(v.size) || 'Size unknown');
  return parts.join(' · ');
}

function updateMeta(variant) {
  for (const node of document.querySelectorAll('[data-url]')) {
    const item = state.media[state.tab][node.dataset.index];
    if (!item || node.dataset.url !== variant.url) continue;
    const meta = node.querySelector('.meta');
    if (meta) meta.textContent = describe(item);
    else node.title = `${item.name}\n${describe(item)}`;
  }
}

const requestFor = (item) => {
  const v = item.variants[item.choice];
  return { url: v.url, ext: v.ext, category: item.category, name: item.name, thumb: item.thumb };
};

/** Latest history entry for a URL, used to show status next to the media. */
const recordFor = (url) => state.history.find((r) => r.url === url);

function statusText(record) {
  if (!record) return '';
  if (record.status === 'active') return record.total ? `Downloading ${percent(record)}%` : 'Downloading…';
  return { completed: 'Downloaded ✓', failed: 'Failed, see Downloads', cancelled: 'Cancelled' }[record.status];
}

async function download(item, button) {
  button.disabled = true;
  try {
    await send('download', { item: requestFor(item) });
    showMessage('');
  } catch (error) {
    showMessage(error.message, true);
  }
  button.disabled = false;
}

function card(item, index) {
  const v = item.variants[item.choice];
  const meta = el('div', { className: 'meta', textContent: describe(item) });
  const status = el('div', { className: 'state', textContent: statusText(recordFor(v.url)) });
  const button = el('button', { className: 'btn primary', textContent: 'Download' });
  const node = el('article', { className: 'card' },
    el('div', { className: 'thumb' }, preview(item.thumb, item.category)),
    el('div', { className: 'info' }, el('div', { className: 'title', textContent: item.name, title: item.name }), meta),
    button);
  node.dataset.url = v.url;
  node.dataset.index = index;
  const info = node.querySelector('.info');

  if (item.variants.length > 1) {
    const select = el('select', { ariaLabel: 'Quality and format' },
      ...item.variants.map((option, i) => el('option', {
        value: i, textContent: [option.quality || `Option ${i + 1}`, option.ext.toUpperCase()].filter(Boolean).join(' · '),
      })));
    select.value = item.choice;
    select.addEventListener('change', () => {
      item.choice = Number(select.value);
      const url = item.variants[item.choice].url;
      node.dataset.url = url;
      meta.textContent = describe(item);
      status.textContent = statusText(recordFor(url));
    });
    info.append(select);
  }
  info.append(status);
  button.addEventListener('click', () => download(item, button));
  return node;
}

function tile(item, index) {
  const v = item.variants[0];
  const check = el('input', { type: 'checkbox', checked: state.selected.has(v.url), id: `img${index}`, ariaLabel: `Select ${item.name}` });
  check.addEventListener('change', () => {
    state.selected[check.checked ? 'add' : 'delete'](v.url);
    updateSelectionBar();
  });
  const button = el('button', { className: 'btn ghost', textContent: 'Save', ariaLabel: `Download ${item.name}` });
  button.addEventListener('click', () => download(item, button));
  const dimensions = item.width ? `${item.width}×${item.height}` : '';
  const node = el('article', { className: 'tile', title: `${item.name}\n${describe(item)}` },
    el('label', { htmlFor: check.id }, preview(item.thumb, 'image', item.name)),
    check,
    el('footer', {}, el('span', { className: 'state', textContent: shortStatus(v.url) || v.ext.toUpperCase() || dimensions }), button));
  node.dataset.url = v.url;
  node.dataset.index = index;
  return node;
}

function shortStatus(url) {
  const record = recordFor(url);
  if (!record) return '';
  if (record.status === 'active') return record.total ? `${percent(record)}%` : '…';
  return { completed: 'Saved ✓', failed: 'Failed', cancelled: 'Cancelled' }[record.status];
}

function updateSelectionBar() {
  const images = state.media.image;
  const count = state.selected.size;
  $('#selectionBar').hidden = state.tab !== 'image' || !images.length;
  $('#downloadSelected').disabled = !count;
  $('#downloadSelected').textContent = count ? `Download selected (${count})` : 'Download selected';
  $('#selectAll').checked = !!count && count === images.length;
  $('#selectAll').indeterminate = count > 0 && count < images.length;
}

function render() {
  const list = state.media[state.tab];
  $('.tabs').dataset.active = state.tab;
  for (const button of document.querySelectorAll('[data-tab]')) {
    button.setAttribute('aria-selected', button.dataset.tab === state.tab);
    button.querySelector('b').textContent = state.media[button.dataset.tab].length || '';
  }
  const results = $('#results');
  results.classList.toggle('grid', state.tab === 'image' && list.length > 0);
  if (list.length) {
    results.replaceChildren(...list.map(state.tab === 'image' ? tile : card));
  } else {
    const noun = { video: 'videos', audio: 'audio files', image: 'images' }[state.tab];
    results.replaceChildren(el('div', { className: 'empty' },
      el('strong', { textContent: state.scanned ? `No downloadable ${noun}` : 'Ready when you are' }),
      state.scanned ? 'Try playing the media first, then detect again.' : 'Press Detect Media to scan this tab.'));
  }
  updateSelectionBar();
}

/** Updates only the status labels, so menus and scrolling are not disturbed. */
function refreshStatuses() {
  for (const node of document.querySelectorAll('#results [data-url]')) {
    const label = node.querySelector('.state');
    if (node.classList.contains('tile')) label.textContent = shortStatus(node.dataset.url) || label.textContent;
    else label.textContent = statusText(recordFor(node.dataset.url));
  }
}

/* ---------- download manager ---------- */

const percent = (r) => (r.total ? Math.min(100, Math.floor((r.bytes / r.total) * 100)) : 0);

function downloadCard(record) {
  const info = el('div', { className: 'info' }, el('div', { className: 'title', textContent: record.filename, title: record.filename }));
  const actions = el('div', { className: 'actions' });
  const action = (label, type) => {
    const button = el('button', { className: 'btn ghost', textContent: label });
    button.addEventListener('click', async () => {
      button.disabled = true;
      $('#downloadMessage').hidden = true;
      try {
        await send(type, { id: record.id });
      } catch (error) {
        $('#downloadMessage').textContent = error.message;
        $('#downloadMessage').hidden = false;
      }
      button.disabled = false;
    });
    actions.append(button);
  };

  if (record.status === 'active') {
    info.append(el('div', { className: 'progress' }, el('i')), el('div', { className: 'meta' }));
    action('Cancel', 'cancel');
  } else {
    const when = new Date(record.endedAt || record.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    const label = { completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' }[record.status];
    info.append(el('div', { className: 'meta', textContent: [label, formatBytes(record.status === 'completed' ? record.bytes : 0), when].filter(Boolean).join(' · ') }));
    if (record.status === 'failed') info.append(el('div', { className: 'meta', textContent: explainError(record.error) }));
    if (record.status === 'completed') action('Show in folder', 'show');
    else action('Retry', 'retry');
    action('Remove', 'remove');
  }
  info.append(actions);

  const node = el('article', { className: 'card' }, el('div', { className: 'thumb' }, preview(record.thumb, record.category)), info);
  node.dataset.id = record.id;
  node.dataset.status = record.status;
  return node;
}

function renderDownloads() {
  const list = $('#downloadList');
  const ordered = [...state.history].sort((a, b) => (b.status === 'active') - (a.status === 'active'));
  const signature = ordered.map((r) => `${r.id}:${r.status}`).join();

  if (list.dataset.signature !== signature) {
    list.dataset.signature = signature;
    list.replaceChildren(...ordered.map(downloadCard));
    if (!ordered.length) list.append(el('div', { className: 'empty' }, el('strong', { textContent: 'No downloads yet' }), 'Files you save with AquaFlow appear here.'));
  }
  for (const record of ordered.filter((r) => r.status === 'active')) {
    const node = list.querySelector(`[data-id="${record.id}"]`);
    node.querySelector('.progress').classList.toggle('unknown', !record.total);
    node.querySelector('.progress i').style.width = `${percent(record)}%`;
    node.querySelector('.meta').textContent = record.total
      ? `${percent(record)}% · ${formatBytes(record.bytes)} of ${formatBytes(record.total)}`
      : `Downloading · ${formatBytes(record.bytes) || 'starting'}`;
  }
  const active = state.history.filter((r) => r.status === 'active').length;
  $('#badge').hidden = !active;
  $('#badge').textContent = active;
  $('#clearHistory').disabled = state.history.length === active;
}

/** Live progress: Chrome only reports byte counts when asked. */
async function poll() {
  try {
    const active = state.history.filter((r) => r.status === 'active');
    let changed = false;
    for (const record of active) {
      const [item] = await chrome.downloads.search({ id: record.downloadId });
      if (!item || item.state !== 'in_progress') await send('sync');
      else {
        record.bytes = item.bytesReceived;
        record.total = item.totalBytes > 0 ? item.totalBytes : 0;
        changed = true;
      }
    }
    if (changed) {
      renderDownloads();
      refreshStatuses();
    }
  } finally {
    setTimeout(poll, 500);
  }
}

/* ---------- start ---------- */

function switchView(view) {
  if (view === 'settings') return chrome.runtime.openOptionsPage();
  for (const main of document.querySelectorAll('.view')) main.hidden = main.id !== view;
  for (const button of document.querySelectorAll('nav button')) {
    button.toggleAttribute('aria-current', button.dataset.view === view);
    if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
  }
}

async function init() {
  enableRipples();
  state.settings = await getSettings();
  applyTheme(state.settings.theme);
  [state.activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  state.history = (await chrome.storage.local.get('history')).history || [];

  $('#detectForm').addEventListener('submit', detect);
  $('#openSettings').addEventListener('click', () => switchView('settings'));
  for (const button of document.querySelectorAll('nav button')) button.addEventListener('click', () => switchView(button.dataset.view));
  for (const button of document.querySelectorAll('[data-tab]')) {
    button.addEventListener('click', () => {
      state.tab = button.dataset.tab;
      render();
    });
  }
  $('#selectAll').addEventListener('change', (event) => {
    state.selected = new Set(event.target.checked ? state.media.image.map((i) => i.variants[0].url) : []);
    render();
  });
  $('#downloadSelected').addEventListener('click', async () => {
    const items = state.media.image.filter((i) => state.selected.has(i.variants[0].url)).map(requestFor);
    $('#downloadSelected').disabled = true;
    try {
      const { started, failed, error } = await send('downloadMany', { items });
      showMessage(`Started ${started} download${started === 1 ? '' : 's'}.${failed ? ` ${failed} failed: ${error}` : ''}`, !!failed);
      state.selected.clear();
      render();
    } catch (error) {
      showMessage(error.message, true);
      updateSelectionBar();
    }
  });
  $('#clearHistory').addEventListener('click', () => send('clearHistory'));

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.history) {
      state.history = changes.history.newValue || [];
      renderDownloads();
      refreshStatuses();
    }
  });

  render();
  renderDownloads();
  send('sync').catch(() => {});
  poll();

  // Resume a link scan if Chrome closed the popup while asking for permission.
  const { pendingUrl } = await chrome.storage.session.get('pendingUrl');
  if (pendingUrl) {
    await chrome.storage.session.remove('pendingUrl');
    const url = parseHttpUrl(pendingUrl);
    if (url && (await hasAccess(url))) {
      $('#urlInput').value = url.href;
      await runScan(url);
    }
  }
}

init();
