// "Save without the popup": one key saves the page to the last folder and shows
// a small message on the page, with an Undo.

import {
  api, ApiError, cacheLibrary, cachedLibrary, chromeFavicon, cleanTitle, cleanURL, extractPage, fetchImage, folderLabel,
  getSettings, hasServerPermission, isSavable, makeIcon, makeThumb, toDataURL, urlKey, within, youtubeID, youtubeThumbs,
} from './lib.js';
import { addWaiting, finishWaiting, removeWaiting } from './waiting.js';
import { showToast } from './toast.js';

const UNDO_MS = 6000;
const busy = new Set(); // tabs being saved

// quickSave returns what the badge of the tab should be: '✓', '' or '!'.
export async function quickSave(tab, onSaved) {
  if (!tab || tab.id == null || busy.has(tab.id)) return null;
  const s = await getSettings();
  if (!s.server || !(await hasServerPermission(s.server))) {
    chrome.runtime.openOptionsPage();
    return null;
  }
  if (!isSavable(tab.url)) return '!'; // chrome:// pages and the like
  busy.add(tab.id);
  try {
    return await run(tab, s, onSaved);
  } finally {
    busy.delete(tab.id);
  }
}

async function run(tab, s, onSaved) {
  const token = crypto.randomUUID();
  const say = (t) => toast(tab.id, { token, ms: UNDO_MS, ...t });
  // Before the message is on the page, or it would be in the picture.
  const shot = s.autoThumbnail ? await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 85 }).catch(() => '') : '';
  await say({ badge: 'busy', title: 'Saving…', text: cleanTitle(tab.title, tab.url), ms: 60000 });

  const [page, lib] = await Promise.all([
    within(3000, chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractPage }).then(([r]) => r && r.result)),
    api('GET', '/api/bookmarks', undefined, { timeout: 8000 }).catch((e) => e),
  ]);
  const off = lib instanceof ApiError && lib.offline;
  if (lib instanceof Error && !off) return problem(say, lib);
  if (!off) await cacheLibrary(lib);
  const { folders } = off ? await cachedLibrary() : lib;

  const url = cleanURL(tab.url);
  const key = urlKey(url);
  const there = off ? null : lib.bookmarks.find((b) => urlKey(b.url) === key);
  if (there) {
    await remember(token, { kind: 'edit', tabId: tab.id });
    await say({ badge: 'saved', title: 'Already in ' + folderLabel(folders, there.folderId), text: there.name, button: 'Edit', action: 'quick-edit' });
    return '✓';
  }

  const yt = youtubeID(url);
  let meta = null;
  if (!off && (!page || yt || (s.autoDescription && !page.description) || (s.autoThumbnail && !page.images.length))) {
    meta = await api('GET', '/api/meta?url=' + encodeURIComponent(url), undefined, { timeout: 6000 }).catch(() => null);
  }
  const folder = s.rememberFolder ? folders.find((f) => f.id === s.lastFolder) : null;
  const body = {
    name: cleanTitle((yt && meta && meta.title) || (page && page.title) || (meta && meta.title) || tab.title, url),
    url,
    description: s.autoDescription ? ((page && (page.selection || page.description)) || (meta && meta.description) || '').slice(0, 2000) : '',
    folderId: folder ? folder.id : null,
    tags: [],
  };
  const where = folder ? folder.name : 'Uncategorized';

  let saved = null;
  if (!off) {
    try {
      saved = await api('POST', '/api/bookmarks', body);
    } catch (e) {
      if (!(e instanceof ApiError && e.offline)) return problem(say, e);
    }
  }
  const item = { body, folder: where, hold: Date.now() + 30000 };
  const waitId = saved ? '' : await addWaiting(item);
  const undone = await remember(token, saved ? { kind: 'saved', id: saved.id, tabId: tab.id, title: body.name, key } : { kind: 'waiting', id: waitId, tabId: tab.id, title: body.name });
  await say(saved
    ? { badge: 'saved', title: 'Saved to ' + where, text: body.name, button: 'Undo', action: 'quick-undo' }
    : { badge: 'waiting', title: 'Waiting for your Pi', text: `Goes to ${where} when it’s back`, button: 'Undo', action: 'quick-undo' });
  const until = Date.now() + UNDO_MS + 1000;
  if (saved) await onSaved(key, tab.id);

  // The pictures can follow: the bookmark is safe.
  const pics = { thumb: null, icon: null };
  const urls = [...youtubeThumbs(url), ...((page && page.images) || []), ...((meta && meta.images) || [])];
  const icons = [...((page && page.icons) || []), ...(/^(https?:|data:image\/)/.test(tab.favIconUrl || '') ? [tab.favIconUrl] : []), chromeFavicon(url)];
  await within(12000, Promise.all([
    s.autoThumbnail && (async () => {
      pics.thumb = await first(urls, async (u) => makeThumb(await fetchImage(u, !off)))
        || (shot && await makeThumb(await (await fetch(shot)).blob(), 'top').catch(() => null));
      if (pics.thumb) await toast(tab.id, { token, picture: await toDataURL(pics.thumb) });
    })(),
    (async () => { pics.icon = await first(icons, async (u) => makeIcon(await fetchImage(u, !off))); })(),
  ]));
  if (await undone()) return '';
  if (saved) {
    const put = (kind, blob) => blob && api('PUT', `/api/bookmarks/${saved.id}/${kind}`, blob).catch(() => {});
    await Promise.all([put('thumb', pics.thumb), put('icon', pics.icon)]);
    return '✓';
  }
  // Not sent before the Undo is over.
  await finishWaiting(waitId, { thumb: pics.thumb && await toDataURL(pics.thumb), icon: pics.icon && await toDataURL(pics.icon) }, until);
  return '';
}

async function first(urls, load) {
  for (const u of new Set(urls)) {
    try { return await load(u); } catch { /* next */ }
  }
  return null;
}

async function problem(say, e) {
  const out = e instanceof ApiError && e.status === 401;
  await say({ badge: 'problem', title: 'Not saved', text: out ? 'You are signed out of Crumbs.' : e.message || String(e), ms: 8000, ...(out ? { button: 'Sign in', action: 'quick-settings' } : {}) });
  return '!';
}

function toast(tabId, t) {
  return chrome.scripting.executeScript({ target: { tabId }, func: showToast, args: [t] }).catch(() => {}); // PDFs and the like can't show it
}

// What a message on a page can do is kept here; the page only knows its token.
async function remember(token, what) {
  await chrome.storage.session.set({ ['quick-' + token]: what });
  setTimeout(() => chrome.storage.session.remove('quick-' + token).catch(() => {}), 25000);
  return async () => !!(await chrome.storage.session.get('undone-' + token))['undone-' + token];
}

export async function recall(token, tabId) {
  const k = 'quick-' + token;
  const what = (await chrome.storage.session.get(k))[k];
  return what && what.tabId === tabId ? what : null;
}

// quickUndo takes the bookmark back. It returns the page's key when a saved
// bookmark was removed.
export async function quickUndo(token, tabId) {
  const what = await recall(token, tabId);
  if (!what || (what.kind !== 'saved' && what.kind !== 'waiting')) return null;
  await chrome.storage.session.remove('quick-' + token);
  await chrome.storage.session.set({ ['undone-' + token]: true });
  try {
    if (what.kind === 'saved') await api('DELETE', '/api/bookmarks/' + what.id);
    else await removeWaiting(what.id);
  } catch (e) {
    await chrome.storage.session.remove('undone-' + token);
    await toast(tabId, { token, badge: 'problem', title: 'Could not undo', text: e.message, ms: 8000 });
    return null;
  }
  await toast(tabId, { token, badge: 'undone', title: 'Removed again', text: what.title, ms: 2500 });
  setTimeout(() => chrome.storage.session.remove('undone-' + token).catch(() => {}), 25000);
  return what.kind === 'saved' ? what.key : null;
}
