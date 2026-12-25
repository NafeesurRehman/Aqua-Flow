// Owns every download and the history, so work continues after the popup closes.
import {
  getSettings, parseHttpUrl, isBlockedUrl, buildDownloadPath, explainError, sanitizeName, EXTENSIONS,
} from '../shared/lib.js';

const HISTORY_LIMIT = 200;

/* ---------- history storage (writes are queued to avoid races) ---------- */

let queue = Promise.resolve();

function updateHistory(mutate) {
  const task = queue.then(async () => {
    const { history = [] } = await chrome.storage.local.get('history');
    const next = (await mutate(history)) || history;
    // Trim old finished entries but never drop an active one.
    let finished = 0;
    const trimmed = next.filter((r) => r.status === 'active' || ++finished <= HISTORY_LIMIT);
    await chrome.storage.local.set({ history: trimmed });
    return trimmed;
  });
  queue = task.catch((error) => console.warn('AquaFlow history:', error.message));
  return task;
}

/* ---------- state tracking ---------- */

/** Copies Chrome's view of a download into our record. Returns true if it just finished. */
function applyItem(record, item) {
  if (record.status !== 'active') return false;
  record.bytes = item.bytesReceived;
  record.total = item.totalBytes > 0 ? item.totalBytes : 0;
  if (item.filename && !/^text\/html/i.test(item.mime || '')) record.filename = item.filename.split(/[\\/]/).pop();

  if (item.state === 'complete') {
    // A login or error page saved in place of media counts as a failure.
    if (/^text\/html/i.test(item.mime || '')) {
      record.status = 'failed';
      record.error = 'NOT_MEDIA';
    } else {
      record.status = 'completed';
      record.bytes = record.total = item.fileSize > 0 ? item.fileSize : item.bytesReceived;
    }
  } else if (item.state === 'interrupted') {
    record.status = item.error === 'USER_CANCELED' ? 'cancelled' : 'failed';
    record.error = item.error || '';
  } else {
    return false;
  }
  record.endedAt = Date.now();
  return true;
}

/** Brings all active records up to date with Chrome. */
async function sync() {
  const done = [];
  await updateHistory(async (history) => {
    for (const record of history) {
      if (record.status !== 'active') continue;
      const [item] = await chrome.downloads.search({ id: record.downloadId });
      if (!item || item.url !== record.url) {
        Object.assign(record, { status: 'failed', error: 'LOST', endedAt: Date.now() });
      } else if (applyItem(record, item)) {
        done.push(record);
      }
    }
  });
  for (const record of done) await finish(record);
}

async function finish(record) {
  if (record.error === 'NOT_MEDIA') {
    await chrome.downloads.removeFile(record.downloadId).catch(() => {});
  }
  const settings = await getSettings();
  if (!settings.notifications || record.status === 'cancelled') return;
  if (!chrome.notifications || !(await chrome.permissions.contains({ permissions: ['notifications'] }))) return;
  chrome.notifications.create(`aquaflow-${record.id}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('assets/icons/icon128.png'),
    title: record.status === 'completed' ? 'Download complete' : 'Download failed',
    message: record.status === 'completed' ? record.filename : `${record.filename}: ${explainError(record.error)}`,
  });
}

/* ---------- actions ---------- */

async function startDownload(request, { allowSaveAs = true } = {}) {
  const { url, category, ext = '', name, thumb = '' } = request || {};
  if (!parseHttpUrl(url)) throw new Error('Only http and https links can be downloaded.');
  if (isBlockedUrl(url)) throw new Error('This site does not permit downloading.');
  if (!EXTENSIONS[category] || (ext && !EXTENSIONS[category].includes(ext))) {
    throw new Error('Unsupported media type.');
  }

  const settings = await getSettings();
  const options = { url, conflictAction: 'uniquify', saveAs: allowSaveAs && settings.askWhere };
  const path = buildDownloadPath(settings, category, name, ext);
  if (path) options.filename = path;

  const downloadId = await chrome.downloads.download(options);
  const record = {
    id: crypto.randomUUID(),
    downloadId,
    url: parseHttpUrl(url).href,
    category,
    ext,
    name: sanitizeName(name),
    filename: ext ? `${sanitizeName(name)}.${ext}` : sanitizeName(name),
    thumb: parseHttpUrl(thumb) ? thumb : '',
    status: 'active',
    bytes: 0,
    total: 0,
    startedAt: Date.now(),
  };
  await updateHistory((history) => [record, ...history]);
  await sync(); // it may have finished before the record was saved
  return record;
}

const actions = {
  download: ({ item }) => startDownload(item),

  async downloadMany({ items }) {
    let started = 0;
    const errors = [];
    for (const item of (items || []).slice(0, 300)) {
      try {
        await startDownload(item, { allowSaveAs: false });
        started++;
      } catch (error) {
        errors.push(error.message);
      }
    }
    return { started, failed: errors.length, error: errors[0] || '' };
  },

  async cancel({ id }) {
    const { history = [] } = await chrome.storage.local.get('history');
    const record = history.find((r) => r.id === id && r.status === 'active');
    if (record) await chrome.downloads.cancel(record.downloadId).catch(() => {});
    await sync();
  },

  async retry({ id }) {
    const { history = [] } = await chrome.storage.local.get('history');
    const record = history.find((r) => r.id === id);
    if (!record || record.status === 'active') return;
    await startDownload(record);
    await updateHistory((list) => list.filter((r) => r.id !== id));
  },

  async show({ id }) {
    const { history = [] } = await chrome.storage.local.get('history');
    const record = history.find((r) => r.id === id);
    const [item] = record ? await chrome.downloads.search({ id: record.downloadId }) : [];
    if (!item || item.url !== record.url || item.exists === false) {
      throw new Error('The file was moved or deleted.');
    }
    chrome.downloads.show(record.downloadId);
  },

  async remove({ id }) {
    await updateHistory((history) => history.filter((r) => r.id !== id || r.status === 'active'));
  },

  async clearHistory() {
    await updateHistory((history) => history.filter((r) => r.status === 'active'));
  },

  sync: () => sync(),
};

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Accept requests only from AquaFlow's own pages.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  if (!Object.hasOwn(actions, message?.type)) return false;
  Promise.resolve(actions[message.type](message))
    .then((data) => respond({ ok: true, data }))
    .catch((error) => respond({ ok: false, error: error.message }));
  return true;
});

chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state || delta.filename) sync();
});
chrome.runtime.onStartup.addListener(() => sync());
chrome.runtime.onInstalled.addListener(() => sync());
