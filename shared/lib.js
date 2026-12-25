// Helpers shared by the popup, settings page and service worker.

export const EXTENSIONS = {
  video: ['mp4', 'webm', 'ogv', 'mov', 'm4v'],
  audio: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus', 'webm'],
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'],
};

const MIME_EXT = {
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv', 'video/quicktime': 'mov',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg',
  'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/flac': 'flac', 'audio/webm': 'webm',
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
};

/** Sites whose terms forbid downloading. AquaFlow never scans or downloads from them. */
const BLOCKED_HOSTS = [
  'youtube.com', 'youtu.be', 'youtube-nocookie.com', 'googlevideo.com', 'ytimg.com',
  'netflix.com', 'nflxvideo.net', 'primevideo.com', 'disneyplus.com', 'hulu.com', 'spotify.com',
];

export const DEFAULT_SETTINGS = {
  theme: 'system',
  folder: 'AquaFlow',
  organize: true,
  askWhere: false,
  videoFormat: 'any',
  audioFormat: 'any',
  notifications: false,
};

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...settings };
}

export async function saveSettings(patch) {
  const settings = { ...(await getSettings()), ...patch };
  await chrome.storage.local.set({ settings });
  return settings;
}

export function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}

/** Returns a URL object for http(s) addresses, otherwise null. */
export function parseHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function isBlockedUrl(value) {
  const host = parseHttpUrl(value)?.hostname.replace(/\.$/, '');
  return !!host && BLOCKED_HOSTS.some((b) => host === b || host.endsWith(`.${b}`));
}

export function extensionFromUrl(value) {
  const url = parseHttpUrl(value);
  if (!url) return '';
  const known = Object.values(EXTENSIONS).flat();
  const fromPath = /\.([a-z0-9]{2,4})$/i.exec(url.pathname)?.[1]?.toLowerCase();
  if (known.includes(fromPath)) return fromPath;
  // Image CDNs often put the format in the query string.
  const fromQuery = (url.searchParams.get('format') || url.searchParams.get('fm') || '').toLowerCase();
  return known.includes(fromQuery) ? fromQuery : '';
}

export function extensionFromMime(mime = '') {
  return MIME_EXT[mime.split(';')[0].trim().toLowerCase()] || '';
}

export function categoryFromExtension(ext) {
  return Object.keys(EXTENSIONS).find((c) => EXTENSIONS[c].includes(ext)) || '';
}

/** Makes a string safe to use as one file or folder name on every OS. */
export function sanitizeName(name, fallback = 'media') {
  let clean = String(name || '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[<>:"/\\|?*~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '');
  clean = Array.from(clean).slice(0, 90).join('').replace(/[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(clean)) clean = `_${clean}`;
  return clean || fallback;
}

/** Suggests a readable filename (without extension) from the URL, falling back to a title. */
export function suggestName(url, title) {
  if (title) return sanitizeName(title);
  let last = parseHttpUrl(url)?.pathname.split('/').filter(Boolean).pop() || '';
  try { last = decodeURIComponent(last); } catch { /* keep the raw text */ }
  return sanitizeName(last.replace(/\.[a-z0-9]{2,4}$/i, ''));
}

/** Relative path inside the Downloads folder, or '' to let Chrome choose the name. */
export function buildDownloadPath(settings, category, name, ext) {
  if (!ext) return '';
  const parts = [];
  if (settings.folder) parts.push(sanitizeName(settings.folder, 'AquaFlow'));
  if (settings.organize) parts.push({ video: 'Video', audio: 'Audio', image: 'Images' }[category] || 'Other');
  parts.push(`${sanitizeName(name)}.${ext}`);
  return parts.join('/');
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i && bytes / 1024 ** i < 10 ? 1 : 0)} ${units[i]}`;
}

/** Plain-language explanations for Chrome's download error codes. */
export function explainError(code = '') {
  const map = {
    NOT_MEDIA: 'The site sent a web page instead of the file. You may need to sign in, or the link expired.',
    SERVER_FORBIDDEN: 'The site refused this download (403). It may not allow saving this file.',
    SERVER_UNAUTHORIZED: 'You need to sign in to the site to download this.',
    SERVER_BAD_CONTENT: 'The file was not found on the server.',
    SERVER_FAILED: 'The server had a problem. Try again later.',
    SERVER_UNREACHABLE: 'The server could not be reached.',
    NETWORK_FAILED: 'The network connection failed. Check your internet and retry.',
    NETWORK_TIMEOUT: 'The connection timed out. Retry in a moment.',
    NETWORK_DISCONNECTED: 'You went offline during the download.',
    FILE_ACCESS_DENIED: 'Chrome is not allowed to write to the download folder.',
    FILE_NO_SPACE: 'There is not enough disk space.',
    FILE_NAME_TOO_LONG: 'The filename is too long.',
    FILE_BLOCKED: 'Your system or Chrome blocked this file.',
    FILE_VIRUS_INFECTED: 'The file was flagged as unsafe and removed.',
    USER_CANCELED: 'You cancelled this download.',
    USER_SHUTDOWN: 'Chrome closed before the download finished.',
    CRASH: 'Chrome closed unexpectedly during the download.',
    LOST: 'Chrome no longer has a record of this download.',
  };
  return map[code] || `The download did not finish${code ? ` (${code})` : ''}.`;
}
