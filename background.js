// Crumbs extension service worker: the right-click menu, first-run setup and
// the ✓ badge on pages that are already in Crumbs, saving without the popup,
// and sending what waited while the Pi was off.

import { api, cacheLibrary, getSettings, hasServerPermission, isSavable, urlKey } from './lib.js';
import { quickSave, quickUndo, recall } from './quick.js';
import { allWaiting, sendWaiting } from './waiting.js';

const MENUS = [
  { id: 'crumbs-page', title: 'Save page to Crumbs', contexts: ['page', 'frame', 'selection'] },
  { id: 'crumbs-link', title: 'Save link to Crumbs', contexts: ['link'] },
  { id: 'crumbs-image', title: 'Save page to Crumbs with this image', contexts: ['image'] },
];

chrome.runtime.onInstalled.addListener(async (details) => {
  chrome.contextMenus.removeAll(() => {
    for (const m of MENUS) chrome.contextMenus.create(m);
  });
  setAlarm((await allWaiting()).length); // an update can drop it
  if (details.reason === 'install') {
    const { server } = await chrome.storage.local.get('server');
    if (!server) chrome.runtime.openOptionsPage();
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const kind = { 'crumbs-page': 'page', 'crumbs-link': 'link', 'crumbs-image': 'image' }[info.menuItemId];
  if (!kind) return;
  const pending = {
    kind,
    url: kind === 'link' ? info.linkUrl : (info.pageUrl || tab?.url || ''),
    title: kind === 'link' ? (info.selectionText || info.linkText || '') : (tab?.title || ''),
    srcUrl: kind === 'image' ? info.srcUrl : '',
    tabId: tab?.id ?? null,
    at: Date.now(),
  };
  openPopupFor(pending);
});

function openPopupFor(pending) {
  // Store first (it's quick), but open the popup right away: Chrome only
  // allows openPopup() while the click is still fresh.
  chrome.storage.session.set({ pending });
  chrome.action.openPopup().catch(() => {
    chrome.windows.create({
      url: chrome.runtime.getURL('popup.html?window=1'),
      type: 'popup', width: 420, height: 720, focused: true,
    });
  });
}

// ---------- keyboard shortcuts ----------
// "Open the Crumbs bookmark manager" has no key until you pick one on
// chrome://extensions/shortcuts. It switches to a Crumbs tab that's already
// open, or opens a new one.

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'quick-save') {
    const badge = await quickSave(tab, savedPage).catch(() => '!');
    if (badge === '!') flashBadge(tab.id);
    return;
  }
  if (command !== 'open-crumbs') return;
  const { server } = await getSettings();
  if (!server) return chrome.runtime.openOptionsPage();
  const tabs = await chrome.tabs.query({}).catch(() => []);
  const open = tabs.find((t) => (t.url || '').startsWith(server + '/'));
  if (open) {
    await chrome.tabs.update(open.id, { active: true });
    await chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
  } else {
    await chrome.tabs.create({ url: server + '/' });
  }
});

// flashBadge says "that didn't work" where no message can be shown.
function flashBadge(tabId) {
  chrome.action.setBadgeText({ tabId, text: '!' }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color: '#000' }).catch(() => {});
  setTimeout(() => chrome.tabs.get(tabId).then(markTab).catch(() => {}), 3000);
}

// savedPage and forgetPage keep the ✓ right after a quick save and its undo.
async function savedPage(key, tabId) {
  const { saved } = await chrome.storage.session.get('saved');
  if (saved) await chrome.storage.session.set({ saved: { at: saved.at, keys: [...new Set([...saved.keys, key])] } });
  await chrome.tabs.get(tabId).then(markTab).catch(() => {});
}

async function forgetPage(key, tabId) {
  const { saved } = await chrome.storage.session.get('saved');
  if (saved) await chrome.storage.session.set({ saved: { at: saved.at, keys: saved.keys.filter((k) => k !== key) } });
  await chrome.tabs.get(tabId).then(markTab).catch(() => {});
}

// ---------- messages ----------

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab && sender.tab.id;
  if (msg.type === 'send-waiting' && (sender.url || '').startsWith(chrome.runtime.getURL(''))) {
    flush().then(reply);
    return true; // the answer comes later
  }
  if (msg.type === 'quick-undo') {
    quickUndo(msg.token, tabId).then((key) => key && forgetPage(key, tabId));
  } else if (msg.type === 'quick-edit') {
    recall(msg.token, tabId).then((what) => {
      if (what) openPopupFor({ kind: 'page', url: sender.tab.url, title: sender.tab.title, srcUrl: '', tabId, at: Date.now() });
    });
  } else if (msg.type === 'quick-settings') {
    chrome.runtime.openOptionsPage();
  }
});

// ---------- waiting for the Pi ----------
// While something waits, an alarm tries every five minutes. With nothing
// waiting there is no alarm, so the service worker can stay asleep.

async function flush() {
  const out = await sendWaiting();
  if (out.sent) {
    await chrome.storage.session.remove('saved').catch(() => {});
    for (const tab of await chrome.tabs.query({ active: true }).catch(() => [])) markTab(tab);
  }
  return out;
}

async function setAlarm(waiting) {
  if (!waiting) return chrome.alarms.clear('waiting');
  if (!(await chrome.alarms.get('waiting'))) await chrome.alarms.create('waiting', { delayInMinutes: 1, periodInMinutes: 5 });
}

chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'waiting') flush(); });
chrome.runtime.onStartup.addListener(async () => {
  const n = (await allWaiting()).length;
  await setAlarm(n);
  if (n) flush();
});

// ---------- the ✓ badge ----------
// A tab shows ✓ when its page is already in Crumbs. The saved addresses are
// kept in session storage (it lasts while Chrome is open) and fetched again
// when they are more than a couple of minutes old.

const FRESH_MS = 2 * 60 * 1000;
let loading = null;

async function savedKeys(force = false) {
  const { saved } = await chrome.storage.session.get('saved');
  if (!force && saved && Date.now() - saved.at < FRESH_MS) return new Set(saved.keys);
  if (!loading) {
    loading = (async () => {
      const s = await getSettings();
      if (!s.server || !(await hasServerPermission(s.server))) return null;
      const out = await api('GET', '/api/bookmarks', undefined, { timeout: 15000 });
      // Another server or account while we waited: this list is not theirs.
      const now = await getSettings();
      if (now.server !== s.server || now.token !== s.token || now.auth !== s.auth) return null;
      const keys = [...new Set((out.bookmarks || []).map((b) => urlKey(b.url)).filter(Boolean))];
      await chrome.storage.session.set({ saved: { at: Date.now(), keys } });
      await cacheLibrary(out);
      // Crumbs answers: a good moment for what is waiting.
      if ((await allWaiting()).length) flush();
      return new Set(keys);
    })().catch(() => null).finally(() => { loading = null; });
  }
  // Offline or locked: fall back to what we knew, or nothing.
  return (await loading) || (saved ? new Set(saved.keys) : null);
}

async function markTab(tab) {
  if (!tab || tab.id == null) return;
  const url = tab.url || tab.pendingUrl || '';
  let on = false;
  if (isSavable(url)) {
    const keys = await savedKeys();
    on = !!keys && keys.has(urlKey(url));
  }
  // The tab may have moved on while we were looking.
  const now = await chrome.tabs.get(tab.id).catch(() => null);
  if (!now || (now.url || now.pendingUrl || '') !== url) return;
  await chrome.action.setBadgeText({ tabId: tab.id, text: on ? '✓' : '' }).catch(() => {});
  if (on) await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#000' }).catch(() => {});
}

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url) chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  if (change.url || change.status === 'complete') markTab(tab);
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  chrome.tabs.get(tabId).then(markTab).catch(() => {});
});

// Another server or account: what we knew no longer applies.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'local' && changes.waiting) setAlarm((changes.waiting.newValue || []).length);
  if (area === 'local' && (changes.server || changes.token || changes.auth)) {
    await chrome.storage.session.remove('saved').catch(() => {});
    await chrome.storage.local.remove('library').catch(() => {});
    for (const tab of await chrome.tabs.query({}).catch(() => [])) {
      chrome.action.setBadgeText({ tabId: tab.id, text: '' }).catch(() => {});
      if (tab.active) markTab(tab);
    }
  }
});
