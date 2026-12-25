import { getSettings, saveSettings, applyTheme, sanitizeName } from '../shared/lib.js';
import { enableRipples } from '../shared/ripple.js';

const $ = (id) => document.getElementById(id);
const FIELDS = ['folder', 'organize', 'askWhere', 'videoFormat', 'audioFormat', 'theme', 'notifications'];
let statusTimer;

function flash(text) {
  $('status').textContent = text;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { $('status').textContent = ''; }, 2500);
}

async function showSiteAccess() {
  const { origins = [] } = await chrome.permissions.getAll();
  $('siteCount').textContent = origins.length
    ? `Allowed: ${origins.map((o) => o.replace(/^.*:\/\//, '').replace(/\/\*$/, '')).join(', ')}`
    : 'No sites have standing access.';
  $('revoke').disabled = !origins.length;
}

async function init() {
  enableRipples();
  const settings = await getSettings();
  if (settings.notifications && !(await chrome.permissions.contains({ permissions: ['notifications'] }))) {
    settings.notifications = false;
  }
  applyTheme(settings.theme);

  for (const key of FIELDS) {
    const field = $(key);
    const prop = field.type === 'checkbox' ? 'checked' : 'value';
    field[prop] = settings[key];
    field.addEventListener('change', async () => {
      // Ask straight from the click so Chrome accepts the permission request.
      if (key === 'notifications' && field.checked) {
        field.checked = await chrome.permissions.request({ permissions: ['notifications'] });
        if (!field.checked) return flash('Notifications were not allowed.');
      }
      if (key === 'folder') field.value = field.value.trim() ? sanitizeName(field.value, '') : '';
      await saveSettings({ [key]: field[prop] });
      if (key === 'theme') applyTheme(field.value);
      flash('Saved');
    });
  }

  $('clearHistory').addEventListener('click', async () => {
    const response = await chrome.runtime.sendMessage({ type: 'clearHistory' });
    flash(response?.ok ? 'History cleared. Active downloads are kept.' : 'Could not clear history.');
  });
  $('revoke').addEventListener('click', async () => {
    const { origins = [] } = await chrome.permissions.getAll();
    if (origins.length) await chrome.permissions.remove({ origins });
    await showSiteAccess();
    flash('Site access removed');
  });

  $('version').textContent = chrome.runtime.getManifest().version;
  await showSiteAccess();
}

init();
