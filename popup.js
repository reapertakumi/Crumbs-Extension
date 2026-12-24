import {
  getSettings, setSettings, api, ApiError, hasServerPermission, publicUser,
  folderTree, folderPath, isSavable, urlKey, cleanURL, youtubeID, hostOf,
  extractPage, fetchImage, makeThumb, makeIcon, chromeFavicon, fillAvatar,
  cacheLibrary, cachedLibrary, cleanTitle, tagCounts, toDataURL, within, youtubeThumbs,
} from './lib.js';
import { addWaiting, allWaiting, dropPage, finishWaiting } from './waiting.js';

const $ = (id) => document.getElementById(id);
const isWindow = new URLSearchParams(location.search).has('window');
if (isWindow) document.body.classList.add('window');

const st = {
  s: null,              // settings
  target: null,         // { kind, url, title, tabId, windowId, favIconUrl, srcUrl }
  page: null,           // what extractPage found
  meta: null,           // what the Pi found (/api/meta)
  folders: [],
  bookmarks: [],
  existing: null,       // a saved bookmark with the same URL
  update: false,        // save updates `existing` instead of making a new one
  dirty: { name: false, desc: false, url: false, folder: false }, // changed by hand
  thumbs: [],           // candidates: { label, load: () => Promise<Blob>, blob?, failed? }
  ti: -1,               // index of the candidate on screen (-1 = none)
  thumbBlob: null,      // what will be uploaded
  thumbIsCurrent: false,// the thumbnail on screen is the one already saved
  thumbRemoved: false,
  thumbStarted: false,
  thumbReq: 0,
  library: null,        // the folders and bookmarks being loaded
  libraryOk: false,
  offline: false,       // the Pi doesn't answer; saving puts it on the waiting list
  cached: null,         // the folders and tags from the last time it did
  pageRead: null,       // the page being read
  preview: null,        // the previews being looked up
  thumbLoading: null,   // the thumbnail being loaded
  iconLoading: null,    // the favicon being loaded
  iconBlob: null,
  iconIsCurrent: false,
  saving: false,
  unsure: false,        // the last save got no answer; it may have worked
  tags: [],             // tags on the bookmark being saved
  savedTags: [],        // tags made in Crumbs, with or without bookmarks
  quickTags: [],        // tags offered as buttons
  renaming: null,       // the tag being renamed in the list of all tags
  renameBusy: false,
  tagIdx: 0,            // highlighted row in the list of all tags
  folderId: null,       // chosen folder (null = Uncategorized)
  folderIdx: 0,         // highlighted row in the folder list
  quick: [],            // folder ids offered as buttons
  creating: false,      // a new folder is being made
};

// icon is the markup of one of the symbols in popup.html.
const icon = (name, size = 16) => `<svg width="${size}" height="${size}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const CHECK = icon('check');

// ---------- start ----------

init().catch((e) => showError(e.message || String(e)));

async function init() {
  st.s = await getSettings();
  $('settings').onclick = () => chrome.runtime.openOptionsPage();
  $('connect-btn').onclick = () => { chrome.runtime.openOptionsPage(); closeSoon(0); };
  $('brand').onclick = (e) => { e.preventDefault(); openCrumbs(); };
  $('open').onclick = openCrumbs;
  if (/mac/i.test(navigator.platform)) $('save-hint').textContent = '⌘ ↵';
  $('done-open').onclick = openCrumbs;
  $('done-close').onclick = () => closeSoon(0);

  if (!st.s.server) return showConnect();
  if (!(await hasServerPermission(st.s.server))) {
    return showConnect('Chrome no longer lets the extension talk to <b>' + esc(st.s.server) + '</b>. Open the settings and connect again.');
  }
  showWho();
  refreshUser();

  st.target = await getTarget();
  const t = st.target;
  $('form').hidden = false;
  setName(cleanTitle(t.title || '', t.url));
  $('url').value = cleanURL(t.url || '');
  setLetter();
  wireForm();

  if (!isSavable(t.url)) {
    st.thumbs = [];
    showEmptyThumb('No preview for this page');
  }

  // Load the library (folders, duplicates) and read the page at the same time.
  st.library = loadLibrary();
  st.pageRead = isSavable(t.url) ? readPage() : Promise.resolve();
  st.preview = findPreviews();
  await st.preview;
}

// findPreviews fills in what the page says about itself, once it is read.
async function findPreviews() {
  const t = st.target;
  await st.library;
  await st.pageRead;
  if (!isSavable(t.url)) return;

  // Ask the Pi when the page itself gave us too little.
  const p = st.page;
  const needMeta = !st.offline && (!p || (!p.images.length && st.s.autoThumbnail) || (!p.description && st.s.autoDescription) || youtubeID(t.url));
  if (needMeta) st.meta = await api('GET', '/api/meta?url=' + encodeURIComponent(t.url), undefined, { timeout: 15000 }).catch(() => null);

  fillText();
  buildThumbs();
  st.iconLoading = Promise.all([st.iconLoading, pickIcon()]);
  if (st.thumbStarted) { // you already picked a picture
    if (st.ti >= 0) updateThumbBar();
    return;
  }
  if (st.s.autoThumbnail || st.thumbIsCurrent) startThumbs();
  else showEmptyThumb('Add a thumbnail', true);
}

// getTarget is what to save: a right-clicked link or image, or the current tab.
async function getTarget() {
  const { pending } = await chrome.storage.session.get('pending').catch(() => ({}));
  if (pending && Date.now() - pending.at < 60_000) {
    await chrome.storage.session.remove('pending').catch(() => {});
    let tab = null;
    if (pending.tabId != null) tab = await chrome.tabs.get(pending.tabId).catch(() => null);
    if (pending.kind === 'link') {
      return { kind: 'link', url: pending.url, title: pending.title || '', tabId: null };
    }
    if (tab) {
      return { kind: pending.kind, url: tab.url, title: tab.title, tabId: tab.id, windowId: tab.windowId, favIconUrl: tab.favIconUrl, srcUrl: pending.srcUrl, active: tab.active };
    }
  }
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) return { kind: 'page', url: '', title: '' };
  return { kind: 'page', url: tab.url || tab.pendingUrl || '', title: tab.title || '', tabId: tab.id, windowId: tab.windowId, favIconUrl: tab.favIconUrl, active: true };
}

async function loadLibrary() {
  st.libraryOk = false;
  st.offline = false;
  try {
    const out = await api('GET', '/api/bookmarks', undefined, { timeout: 10000 });
    st.folders = out.folders || [];
    st.bookmarks = out.bookmarks || [];
    st.savedTags = out.tags || [];
    st.libraryOk = true;
    cacheLibrary(out);
    if ((await allWaiting()).length) chrome.runtime.sendMessage({ type: 'send-waiting' }).catch(() => {});
  } catch (e) {
    if (e instanceof ApiError && e.offline) {
      st.cached = await cachedLibrary();
      st.folders = st.cached.folders;
      st.libraryOk = true;
      setOffline(e.message);
    } else if (e instanceof ApiError && e.status === 423) {
      banner('Crumbs is locked. <button type="button" class="link" id="unlock">Open Crumbs</button> and enter the database key, then open this again.');
      $('unlock').onclick = openCrumbs;
      $('save').disabled = true;
    } else if (e instanceof ApiError && e.status === 401) {
      banner('You are signed out of Crumbs. <button type="button" class="link" id="relogin">Sign in again</button>');
      $('relogin').onclick = () => chrome.runtime.openOptionsPage();
      $('save').disabled = true;
    } else {
      showError(e.message);
    }
  }
  findExisting();
  fillFolders();
  fillTags();
}

// setOffline says on the picture that the Pi is off, and why we think so.
function setOffline(why) {
  st.offline = true;
  $('saved-in').hidden = false;
  $('saved-in').title = why;
  $('saved-in').querySelector('use').setAttribute('href', '#i-clock');
  $('saved-text').textContent = 'Your Pi is off';
  showSaveLabel();
}

// refreshLibrary reloads the bookmarks without touching what the user typed.
async function refreshLibrary() {
  try {
    const out = await api('GET', '/api/bookmarks');
    st.folders = out.folders || [];
    st.bookmarks = out.bookmarks || [];
    st.savedTags = out.tags || [];
    const key = urlKey($('url').value.trim());
    st.existing = st.bookmarks.find((b) => urlKey(b.url) === key) || st.existing;
  } catch { /* keep what we have */ }
}

async function readPage() {
  const t = st.target;
  if (t.kind === 'link' || t.tabId == null) return;
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: t.tabId }, func: extractPage });
    st.page = res && res.result ? res.result : null;
  } catch {
    st.page = null; // chrome:// pages, the Web Store, PDFs and the like
  }
}

// ---------- text fields ----------

// fitText makes a text box as tall as its text; the CSS sets the limits.
function fitText(el, min) {
  el.style.height = min + 'px';
  el.style.height = Math.max(min, el.scrollHeight) + 'px';
}

function setName(v) { $('name').value = v; fitText($('name'), 25); }
function setDesc(v) { $('desc').value = v; fitText($('desc'), 40); }

function pageDescription() {
  const p = st.page, m = st.meta;
  return (p && p.selection) || (p && p.description) || (m && m.description) || '';
}

function fillText() {
  const t = st.target, p = st.page, m = st.meta;
  if (!st.dirty.name && !st.existing) {
    const title = (youtubeID(t.url) && m && m.title) || (p && p.title) || (m && m.title) || t.title;
    if (title) setName(cleanTitle(title, t.url));
  }
  const desc = pageDescription();
  if (st.s.autoDescription && !st.dirty.desc && !st.existing && desc) {
    setDesc(desc.slice(0, 2000));
  }
  updateDescFill();
  setLetter();
}

function updateDescFill() {
  const desc = pageDescription();
  $('desc-fill').hidden = !desc || $('desc').value.trim() === desc.trim();
}

// ---------- folders ----------

// The folders used most recently are buttons. "All" opens the whole list, which
// you can type into to find a folder; a name that isn't there can be created.

function fillFolders(selectId) {
  let want = selectId;
  if (want === undefined) {
    if (st.dirty.folder) want = st.folderId;
    else if (st.existing) want = st.existing.folderId;
    else if (st.s.rememberFolder) want = st.s.lastFolder;
  }
  const ok = want != null && st.folders.some((f) => f.id === want);
  const id = ok ? want : null;
  st.quick = quickFolders(id);
  setFolder(id);
}

// quickFolders is the chosen folder, then the ones saved to last (newer
// bookmarks have higher ids), then the rest in sidebar order.
function quickFolders(id) {
  const recent = st.cached ? st.cached.recent : [...st.bookmarks].sort((a, b) => b.id - a.id).map((b) => b.folderId);
  const known = new Set(st.folders.map((f) => f.id));
  const ids = [st.s.lastFolder, ...recent, ...folderTree(st.folders).map((f) => f.id)].filter((x) => known.has(x));
  return [...new Set([id, ...ids])].slice(0, 6);
}

function folderName(id) {
  return id == null ? 'Uncategorized' : folderPath(st.folders, id);
}

// leafName is the folder's own name, without the folders around it.
function leafName(id) {
  const f = id == null ? null : st.folders.find((x) => x.id === id);
  return f ? f.name : 'Uncategorized';
}

function setFolder(id) {
  st.folderId = id;
  if (!st.quick.includes(id)) st.quick.unshift(id);
  renderFolders();
  showSaveLabel();
}

// pillButton is one folder or tag you can pick with a click.
function pillButton(label, title, on, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = on ? 'pill on' : 'pill';
  b.title = title;
  b.setAttribute('aria-pressed', String(on));
  const name = document.createElement('span');
  name.textContent = label;
  b.append(name);
  b.onclick = onClick;
  return b;
}

// showPills fills a row with buttons and "All" at the end. It stays one row:
// the last ones that don't fit are dropped, but never a chosen one.
function showPills(box, pills, allId, allTitle, onAll) {
  const all = pillButton('All', allTitle, false, onAll);
  all.id = allId;
  all.removeAttribute('aria-pressed');
  all.insertAdjacentHTML('beforeend', icon('down', 12));
  all.setAttribute('aria-haspopup', 'dialog');
  box.replaceChildren(...pills, all);
  while (all.offsetTop > box.firstChild.offsetTop) {
    const drop = pills.findLastIndex((b) => !b.classList.contains('on'));
    if (drop < 0) break;
    pills.splice(drop, 1)[0].remove();
  }
}

function renderFolders() {
  const pills = st.quick.map((id) => pillButton(leafName(id), folderName(id), id === st.folderId, () => {
    st.dirty.folder = true;
    setFolder(id);
    $('folder-pills').querySelector('.on').focus();
  }));
  showPills($('folder-pills'), pills, 'folder-all', 'All folders', openFolderMenu);
}

function showSaveLabel() {
  $('save-label').textContent = st.offline ? 'Save for later' : st.update ? 'Update' : st.folderId == null ? 'Save' : 'Save to ' + leafName(st.folderId);
}

function folderValue() {
  return st.folderId ?? null;
}

function folderMenuOpen() { return !$('folder-menu').hidden; }

function openFolderMenu() {
  if (folderMenuOpen()) return;
  $('folder-menu').hidden = false;
  $('form').inert = true;
  $('folder').setAttribute('aria-expanded', 'true');
  $('folder').value = '';
  $('folder').focus();
  showFolders();
}

function closeFolderMenu(focus = false) {
  if (!folderMenuOpen() || st.creating) return; // a new folder is still being made
  $('folder-menu').hidden = true;
  $('form').inert = false;
  $('folder').setAttribute('aria-expanded', 'false');
  setFolder(st.folderId);
  if (focus) $('folder-all').focus();
}

function showFolders() {
  const q = $('folder').value.trim();
  const ql = q.toLowerCase();
  const items = [];
  if (!q) {
    // The whole tree, indented, like before.
    items.push({ id: null, label: 'Uncategorized' });
    for (const f of folderTree(st.folders)) items.push({ id: f.id, label: f.name, depth: f.depth });
  } else {
    // Matches by name, shown with their full path, names starting with the text first.
    const hits = st.folders
      .filter((f) => f.name.toLowerCase().includes(ql) || folderPath(st.folders, f.id).toLowerCase().includes(ql))
      .map((f) => ({ id: f.id, label: folderPath(st.folders, f.id), starts: f.name.toLowerCase().startsWith(ql) }))
      .sort((a, b) => (b.starts - a.starts) || a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
    if ('uncategorized'.includes(ql)) items.push({ id: null, label: 'Uncategorized' });
    items.push(...hits);
    const exact = st.folders.some((f) => f.name.toLowerCase() === ql);
    if (!exact) items.push({ create: q.slice(0, 100), label: `Create “${q.slice(0, 100)}”` });
  }
  const box = $('folder-list');
  box.textContent = '';
  items.forEach((it) => {
    const d = document.createElement('div');
    d.setAttribute('role', 'option');
    d.innerHTML = icon(it.create ? 'plus' : 'folder');
    const name = document.createElement('span');
    name.textContent = name.title = it.label;
    d.append(name);
    if (it.depth) d.style.paddingLeft = 12 + Math.min(it.depth, 8) * 22 + 'px';
    if (it.create) d.className = 'new';
    else if (it.id === st.folderId) {
      d.className = 'current';
      d.insertAdjacentHTML('beforeend', CHECK);
    }
    d.onmousedown = (e) => e.preventDefault(); // keep typing in the search field
    d.onclick = () => pickFolder(it);
    d._item = it;
    box.append(d);
  });
  // Typing highlights the best match; with no text, the current folder.
  st.folderIdx = q ? 0 : Math.max(0, items.findIndex((it) => !it.create && it.id === st.folderId));
  markFolders();
}

function markFolders() {
  [...$('folder-list').children].forEach((d, i) => {
    d.setAttribute('aria-selected', String(i === st.folderIdx));
    if (i === st.folderIdx) d.scrollIntoView({ block: 'nearest' });
  });
}

async function pickFolder(it) {
  if (st.creating) return;
  if (it.create) {
    st.creating = true;
    await createFolder(it.create);
    st.creating = false;
  } else {
    st.folderId = it.id;
    st.dirty.folder = true;
  }
  closeFolderMenu(true);
}

function folderKey(e) {
  if (e.isComposing) return;
  const opts = $('folder-list').children;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = opts.length;
    if (!n) return;
    st.folderIdx = e.key === 'ArrowDown' ? (st.folderIdx + 1) % n : (st.folderIdx - 1 + n) % n;
    markFolders();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const d = opts[st.folderIdx];
    if (d) pickFolder(d._item);
  }
}

async function createFolder(name) {
  name = name.trim();
  if (!name) return;
  try {
    const f = await api('POST', '/api/folders', { name, parentId: null });
    st.folders.push(f);
    st.folderId = f.id;
    st.dirty.folder = true;
    clearError();
  } catch (e) {
    showError(e.message);
  }
}

// ---------- tags ----------

// Same rules as Crumbs: lowercase, no commas or leading #, up to 40 characters.
function cleanTag(t) {
  return String(t).trim().replace(/^#+/, '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 40);
}

// Every tag in Crumbs, most used first.
function knownTags() {
  const n = tagCounts({ tags: st.savedTags, bookmarks: st.bookmarks });
  for (const [t, c] of st.cached ? st.cached.tags : []) n.set(t, (n.get(t) || 0) + c);
  return [...n.keys()].sort((a, b) => n.get(b) - n.get(a) || a.localeCompare(b));
}

// fillTags picks the tags offered as buttons: the chosen ones, then the ones
// used most.
function fillTags() {
  st.quickTags = [...new Set([...st.tags, ...(st.s.suggestTags ? knownTags() : [])])].slice(0, st.tags.length + 8);
  renderTags();
}

function renderTags() {
  const pills = st.quickTags.map((t) => {
    const b = pillButton(t, t, st.tags.includes(t), () => {
      clearError();
      if (!flipTag(t)) showError(`Tag limit reached. A bookmark can have ${MAX_TAGS} tags.`);
      renderTags();
      ([...$('tag-pills').children].find((x) => x.dataset.tag === t) || $('tag-all')).focus();
    });
    b.dataset.tag = t;
    return b;
  });
  showPills($('tag-pills'), pills, 'tag-all', 'All tags', openTagMenu);
}

const MAX_TAGS = 20; // same as Crumbs

// flipTag switches a tag on or off. It returns false when there is no room.
function flipTag(t) {
  if (st.tags.includes(t)) st.tags = st.tags.filter((x) => x !== t);
  else if (st.tags.length < MAX_TAGS) st.tags.push(t);
  else return false;
  return true;
}

// "All" opens every tag in Crumbs, to switch on and off or to rename.
function openTagMenu() {
  $('tag-menu').hidden = false;
  $('form').inert = true;
  $('tag-find').value = '';
  $('tag-find').focus();
  $('tag-list').scrollTop = 0;
  st.tagIdx = 0;
  st.renaming = null;
  showTags();
}

function closeTagMenu(focus = false) {
  if ($('tag-menu').hidden || st.renameBusy) return;
  $('tag-menu').hidden = true;
  $('form').inert = false;
  // The ones just picked come first, so they are in view.
  st.quickTags = [...new Set([...st.tags, ...st.quickTags])];
  renderTags();
  if (focus) $('tag-all').focus();
}

function showTags() {
  const limit = $('tag-limit');
  if (st.tags.length < MAX_TAGS) limit.textContent = '';
  else if (!limit.textContent) limit.innerHTML = `<b>Tag limit reached</b>${MAX_TAGS} tags is the most. Switch one off to add another.`;
  const q = cleanTag($('tag-find').value);
  const known = knownTags();
  const all = [...known, ...st.tags.filter((t) => !known.includes(t))];
  const items = all.filter((t) => !q || t.includes(q));
  if (q) items.sort((a, b) => b.startsWith(q) - a.startsWith(q));
  const rows = items.map((t) => (t === st.renaming ? renameRow(t) : tagRow(t, 'tag', t, st.tags.includes(t))));
  if (q && !all.includes(q)) rows.push(tagRow(q, 'plus', `Create “${q}”`, false));
  $('tag-list').replaceChildren(...rows);
  st.tagIdx = Math.min(st.tagIdx, Math.max(0, rows.length - 1));
  markTags(false);
}

function tagRow(t, symbol, label, on) {
  const d = document.createElement('div');
  d.setAttribute('role', 'option');
  d.setAttribute('aria-selected', String(on));
  if (on) d.className = 'current';
  d.innerHTML = icon(symbol) + '<span></span>' + (on ? CHECK : '');
  const name = d.querySelector('span');
  name.textContent = name.title = label;
  d.dataset.tag = t;
  d.onmousedown = (e) => e.preventDefault(); // keep typing in the search field
  d.onclick = () => toggleTag(t);
  if (symbol === 'tag') {
    const pen = rowButton('pen', 'Rename ' + t, (e) => { e.stopPropagation(); startRename(t); });
    d.append(pen);
  }
  return d;
}

function rowButton(symbol, title, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'row-btn';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = icon(symbol);
  b.onclick = onClick;
  return b;
}

// ---------- renaming a tag ----------

function startRename(t) {
  if (st.renameBusy) return;
  st.renaming = t;
  showTags();
  const input = $('tag-list').querySelector('.rename input');
  input.focus();
  input.select();
  input.parentNode.scrollIntoView({ block: 'nearest' });
}

function stopRename() {
  if (st.renameBusy) return;
  st.renaming = null;
  showTags();
  $('tag-find').focus();
}

// renameRow is the row of a tag while its name is being changed.
function renameRow(t) {
  const d = document.createElement('div');
  d.className = 'rename';
  d.setAttribute('role', 'group');
  d.dataset.tag = t;
  const input = document.createElement('input');
  input.value = t;
  input.maxLength = 40;
  input.spellcheck = false;
  input.setAttribute('aria-label', 'New name for ' + t);
  const note = document.createElement('p');
  note.setAttribute('role', 'status');
  const say = (msg, warn = false) => { note.textContent = msg; note.classList.toggle('warn', warn); };
  const hint = knownTags().includes(t) ? `Renames “${t}” on every bookmark that uses it` : 'This tag is new, so only its name here changes';
  say(hint);
  let merge = ''; // the existing tag you were warned about

  const submit = async () => {
    if (st.renameBusy) return;
    const to = cleanTag(input.value);
    // Crumbs takes an empty name as "remove this tag everywhere".
    if (!to) return say('Type a name.', true);
    if (to === t) return stopRename();
    if (merge !== to && (knownTags().includes(to) || st.tags.includes(to))) {
      merge = to;
      return say(`“${to}” already exists. Click ✓ again to merge the two; this can't be undone.`, true);
    }
    st.renameBusy = true;
    for (const x of d.querySelectorAll('input, button')) x.disabled = true;
    say('Renaming…');
    try {
      if (knownTags().includes(t)) await api('POST', '/api/tags', { from: t, to }, { timeout: 30000 });
      renamed(t, to);
      st.renameBusy = false;
      $('tag-find').value = '';
      stopRename();
      st.tagIdx = Math.max(0, [...$('tag-list').children].findIndex((x) => x.dataset.tag === to));
      markTags();
    } catch (e) {
      st.renameBusy = false;
      for (const x of d.querySelectorAll('input, button')) x.disabled = false;
      input.focus();
      say(e instanceof ApiError && (e.status === 404 || e.status === 405) ? 'Update Crumbs on your Pi to rename tags.' : e.message, true);
    }
  };

  input.oninput = () => { merge = ''; say(hint); };
  input.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (!e.repeat) submit();
  };
  const ok = rowButton('check', 'Rename', submit);
  ok.classList.add('ok');
  d.append(input, rowButton('x', 'Cancel', stopRename), ok, note);
  return d;
}

// renamed makes what the popup already loaded match the new name.
function renamed(from, to) {
  const swap = (list) => [...new Set((list || []).map((t) => (t === from ? to : t)))];
  for (const b of new Set([...st.bookmarks, ...(st.existing ? [st.existing] : [])])) b.tags = swap(b.tags);
  st.savedTags = swap(st.savedTags);
  st.tags = swap(st.tags);
  st.quickTags = swap(st.quickTags);
}

function markTags(scroll = true) {
  [...$('tag-list').children].forEach((d, i) => {
    d.classList.toggle('at', i === st.tagIdx);
    if (scroll && i === st.tagIdx) d.scrollIntoView({ block: 'nearest' });
  });
}

function toggleTag(t) {
  if (st.renameBusy) return;
  flipTag(t);
  st.renaming = null;
  $('tag-find').value = '';
  $('tag-find').focus();
  showTags();
  st.tagIdx = Math.max(0, [...$('tag-list').children].findIndex((d) => d.dataset.tag === t));
  markTags();
}

function tagListKey(e) {
  if (e.isComposing) return;
  const n = $('tag-list').children.length;
  if (!n) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    st.tagIdx = (st.tagIdx + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    markTags();
  } else if (e.key === 'Enter' || (e.key === ',' && $('tag-find').value.trim())) {
    e.preventDefault();
    toggleTag($('tag-list').children[st.tagIdx].dataset.tag);
  }
}

// ---------- duplicates ----------

function findExisting() {
  const key = urlKey(st.target.url);
  if (!isSavable(st.target.url)) return;
  st.existing = st.bookmarks.find((b) => urlKey(b.url) === key) || null;
  if (!st.existing) return;
  setUpdate(true);
  const b = st.existing;
  // What you typed while this was loading stays.
  if (!st.dirty.name) setName(b.name);
  if (!st.dirty.desc) setDesc(b.description || '');
  st.tags = [...new Set([...(b.tags || []), ...st.tags])];
  if (b.thumb) {
    if (!st.thumbStarted) st.thumbIsCurrent = true;
    if (st.ti >= 0) st.ti++;
    st.thumbs.unshift({ label: 'Saved', current: true, load: () => api('GET', b.thumb, undefined, { raw: true }).then((r) => r.blob()) });
  }
  if (b.icon) {
    st.iconIsCurrent = true;
    st.iconLoading = api('GET', b.icon, undefined, { raw: true }).then((r) => r.blob())
      .then((blob) => { st.iconBlob = blob; showIcon(blob); }).catch(() => {});
  }
}

function setUpdate(on) {
  st.update = on;
  const b = st.existing;
  if (!b) return;
  $('remove').hidden = !on;
  disarmRemove();
  // On the picture: where it's saved. Next to the address: the other choice.
  $('saved-in').hidden = false;
  $('saved-text').textContent = !on ? 'Second copy' : b.folderId == null ? 'Saved' : 'Saved in ' + leafName(b.folderId);
  $('saved-in').title = on ? 'Saved in ' + folderName(b.folderId) : 'This will be a second copy';
  $('copy').hidden = false;
  $('copy').textContent = on ? 'Save a copy' : 'Update instead';
  $('copy').onclick = () => setUpdate(!on);
  // Updating keeps the saved address; a copy gets the one of this page.
  if (!st.dirty.url) $('url').value = on ? b.url : cleanURL(st.target.url);
  showSaveLabel();
}

// ---------- removing ----------

// Removing takes two clicks. Crumbs moves the bookmark to its Trash, so it can
// still be restored there.
let armTimer = 0;

function disarmRemove() {
  clearTimeout(armTimer);
  $('remove').classList.remove('armed');
  $('remove-label').hidden = true;
  $('remove').title = 'Remove from Crumbs';
  $('remove').setAttribute('aria-label', 'Remove from Crumbs');
}

async function removeBookmark() {
  const btn = $('remove');
  const b = st.existing;
  if (!b || st.saving) return;
  if (!btn.classList.contains('armed')) {
    btn.classList.add('armed');
    $('remove-label').hidden = false;
    btn.title = 'Click again to remove';
    btn.setAttribute('aria-label', 'Click again to remove');
    armTimer = setTimeout(disarmRemove, 3000);
    return;
  }
  disarmRemove();
  clearError();
  st.saving = true; // blocks saving while the removal is under way
  btn.disabled = true;
  try {
    await api('DELETE', '/api/bookmarks/' + b.id);
  } catch (e) {
    btn.disabled = false;
    st.saving = false;
    return showError(e.message);
  }
  // Keep the ✓ only if another copy of this page is still saved.
  const key = urlKey(b.url);
  if (!st.bookmarks.some((x) => x.id !== b.id && urlKey(x.url) === key)) {
    const { saved } = await chrome.storage.session.get('saved').catch(() => ({}));
    if (saved) await chrome.storage.session.set({ saved: { at: saved.at, keys: saved.keys.filter((k) => k !== key) } }).catch(() => {});
    if (st.target.tabId != null) chrome.action.setBadgeText({ tabId: st.target.tabId, text: '' }).catch(() => {});
  }
  $('form').hidden = true;
  $('done').hidden = false;
  showDonePic(false);
  $('done-title').textContent = 'Removed from Crumbs';
  $('done-msg').textContent = 'It’s in the Trash in Crumbs if you want it back.';
  if (st.s.closeAfterSave) closeSoon(1300);
}

// ---------- thumbnails ----------

// findPreview is the "Find preview" button. With automatic thumbnails off
// the Pi was not asked yet, so ask it now.
async function findPreview() {
  const hasImages = st.thumbs.some((c) => !c.shot && !c.failed && !c.current);
  if (!hasImages && !st.meta && isSavable(st.target.url)) {
    const req = ++st.thumbReq;
    $('thumb-empty-actions').hidden = true;
    $('thumb-status').textContent = 'Looking for a preview…';
    spin(true);
    st.meta = await api('GET', '/api/meta?url=' + encodeURIComponent(st.target.url), undefined, { timeout: 15000 }).catch(() => null);
    spin(false);
    const shot = st.thumbs.filter((c) => c.shot);
    st.thumbs = st.thumbs.filter((c) => !c.shot && !c.url);
    st.ti = st.thumbs.findIndex((c) => c.blob && c.blob === st.thumbBlob);
    buildThumbs({ withShot: false });
    st.thumbs.push(...shot);
    if (req !== st.thumbReq) return; // you picked a picture meanwhile
  }
  startThumbs();
}

function buildThumbs({ withShot = true } = {}) {
  const t = st.target, p = st.page, m = st.meta;
  const urls = [];
  const add = (u) => { if (u && !urls.includes(u)) urls.push(u); };
  if (t.srcUrl) add(t.srcUrl);
  youtubeThumbs(t.url).forEach(add);
  (p ? p.images : []).forEach(add);
  (m ? m.images : []).forEach(add);
  for (const u of urls) {
    st.thumbs.push({ label: 'Image', url: u, load: async () => makeThumb(await fetchImage(u, !st.offline)) });
  }
  if (withShot && canScreenshot()) st.thumbs.push({ label: 'Screenshot', shot: true, load: screenshot });
}

function canScreenshot() {
  const t = st.target;
  return t.kind !== 'link' && t.windowId != null && t.active !== false && isSavable(t.url);
}

async function screenshot() {
  const dataUrl = await chrome.tabs.captureVisibleTab(st.target.windowId, { format: 'jpeg', quality: 90 });
  const blob = await (await fetch(dataUrl)).blob();
  return makeThumb(blob, 'top');
}

function startThumbs() {
  st.thumbStarted = true;
  $('thumb-empty-actions').hidden = true;
  if (!st.thumbs.length) return showEmptyThumb('No preview found', true);
  // Without a real preview image, a screenshot is the fallback.
  showThumb(0, 1);
}

// showThumb shows candidate i. If it fails it moves on in direction dir.
function showThumb(i, dir = 1) {
  return (st.thumbLoading = loadThumb(i, dir));
}

async function loadThumb(i, dir) {
  const req = ++st.thumbReq;
  const n = st.thumbs.length;
  for (let k = 0; k < n; k++) {
    const idx = ((i + k * dir) % n + n) % n;
    const c = st.thumbs[idx];
    if (c.failed) continue;
    spin(true);
    $('thumb-status').textContent = c.shot ? 'Taking a screenshot…' : 'Loading the preview…';
    try {
      if (!c.blob) c.blob = await c.load();
      if (req !== st.thumbReq) return;
      spin(false);
      return setThumb(c.blob, idx, !!c.current);
    } catch (e) {
      if (c.current && !(e instanceof ApiError && e.status === 404)) {
        // The saved picture is still there: don't replace it with another one.
        if (req !== st.thumbReq) return;
        spin(false);
        st.thumbStarted = false; // offers "Find preview", which tries again
        return showEmptyThumb('Could not load the saved picture', true);
      }
      c.failed = true;
      if (req !== st.thumbReq) return;
    }
  }
  spin(false);
  if (req === st.thumbReq) showEmptyThumb('No preview found', true);
}

function setThumb(blob, idx, isCurrent) {
  st.ti = idx;
  st.thumbBlob = blob;
  st.thumbIsCurrent = isCurrent;
  st.thumbRemoved = false;
  const img = $('thumb-img');
  if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
  img.dataset.url = URL.createObjectURL(blob);
  img.src = img.dataset.url;
  img.hidden = false;
  $('thumb-empty').hidden = true;
  $('thumb-bar').hidden = false;
  updateThumbBar();
}

function updateThumbBar() {
  const live = st.thumbs.filter((c) => !c.failed);
  const pos = live.indexOf(st.thumbs[st.ti]);
  const many = live.length > 1;
  const c = st.thumbs[st.ti];
  $('thumb-count').textContent = `${pos + 1} / ${live.length}`;
  $('pager').title = c ? c.label : '';
  $('pager').hidden = !many;
  $('t-shot').hidden = !canScreenshot() || (c && c.shot);
}

function showEmptyThumb(msg, withActions = false) {
  st.ti = -1;
  st.thumbBlob = null;
  const img = $('thumb-img');
  img.hidden = true;
  $('thumb-empty').hidden = false;
  $('thumb-bar').hidden = true;
  $('thumb-status').textContent = msg;
  $('thumb-empty-actions').hidden = !withActions;
  const canFind = st.thumbs.some((c) => !c.shot && !c.failed) || (!st.meta && isSavable(st.target.url));
  $('t-find').hidden = st.thumbStarted || !canFind;
  $('t-shot2').hidden = !canScreenshot();
}

function stepThumb(dir) {
  const n = st.thumbs.length;
  if (!n) return;
  showThumb(((st.ti + dir) % n + n) % n, dir);
}

async function useScreenshot() {
  let idx = st.thumbs.findIndex((c) => c.shot);
  if (idx < 0) return;
  st.thumbs[idx].failed = false;
  st.thumbs[idx].blob = null; // take a fresh one
  st.thumbStarted = true;
  showThumb(idx, 1);
}

function useFile(file) {
  if (!file || !/^image\//.test(file.type)) return;
  st.thumbLoading = loadFile(file);
}

async function loadFile(file) {
  spin(true);
  try {
    const blob = await makeThumb(file, 'auto').catch(() => makeThumb(file, 'top'));
    st.thumbReq++; // yours wins over a preview that is still loading
    st.thumbs.push({ label: 'Your image', blob, load: async () => blob });
    st.thumbStarted = true;
    setThumb(blob, st.thumbs.length - 1, false);
  } catch {
    showError('That image could not be read.');
  } finally {
    spin(false);
  }
}

function removeThumb() {
  st.thumbReq++;
  spin(false);
  showEmptyThumb('No thumbnail', true);
  st.thumbRemoved = true;
  $('t-find').hidden = !st.thumbs.some((c) => !c.shot && !c.failed);
}

function spin(on) { $('thumb-spin').hidden = !on; }

// ---------- favicon ----------

async function pickIcon() {
  if (st.iconIsCurrent) return;
  const t = st.target, p = st.page, m = st.meta;
  const urls = [];
  const add = (u) => { if (u && !urls.includes(u)) urls.push(u); };
  (p ? p.icons : []).forEach(add);
  if (t.favIconUrl && /^(https?:|data:image\/)/.test(t.favIconUrl)) add(t.favIconUrl);
  (m ? m.icons : []).forEach(add);
  if (isSavable(t.url)) add(chromeFavicon(t.url));
  for (const u of urls) {
    try {
      const blob = await makeIcon(await fetchImage(u, !st.offline));
      if (st.iconIsCurrent) return;
      st.iconBlob = blob;
      return showIcon(blob);
    } catch { /* next */ }
  }
}

function showIcon(blob) {
  const img = $('fav');
  if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
  img.dataset.url = URL.createObjectURL(blob);
  img.src = img.dataset.url;
  img.hidden = false;
  $('fav-letter').textContent = '';
}

function setLetter() {
  if (!$('fav').hidden) return;
  const s = $('name').value.trim() || hostOf($('url').value);
  $('fav-letter').textContent = s ? [...s][0] : '';
}

// ---------- saving ----------

async function save(e) {
  e && e.preventDefault();
  if (st.saving || $('save').disabled) return;
  clearError();
  if (!$('url').value.trim()) return showError('A URL is required.');
  st.saving = true;
  const btn = $('save');
  btn.disabled = true;
  $('save-label').textContent = 'Saving…';
  // Without the list we don't know your last folder, or that this page is
  // already saved. If loading it failed, try once more.
  await st.library;
  if (!st.libraryOk) await (st.library = loadLibrary());
  if (!st.libraryOk) {
    st.saving = false;
    btn.disabled = !$('banner').hidden; // locked or signed out
    return showSaveLabel();
  }
  await within(2000, st.pageRead);
  fillText();
  const url = $('url').value.trim();
  const body = {
    name: $('name').value.trim(),
    url,
    description: $('desc').value.trim(),
    folderId: folderValue(),
  };
  body.tags = st.tags;
  $('save-label').textContent = st.update ? 'Updating…' : 'Saving…';
  const updating = st.update && st.existing;
  try {
    if (st.offline) return await saveForLater(body, updating);
    // It may have been waiting, and sent since this popup opened.
    if (!updating && await dropPage(url)) st.unsure = true;
    const b = updating
      ? await api('PUT', '/api/bookmarks/' + st.existing.id, body)
      : await create(body);

    const problems = [];
    // The bookmark is safe now. Wait for pictures that are still loading.
    await within(10000, picturesReady(updating));
    // A copy needs its own upload of the saved picture.
    if (st.thumbBlob && !(updating && st.thumbIsCurrent)) {
      await api('PUT', `/api/bookmarks/${b.id}/thumb`, st.thumbBlob).catch((err) => problems.push('the thumbnail (' + err.message + ')'));
    } else if (updating && st.thumbRemoved && st.existing.thumb) {
      await api('DELETE', `/api/bookmarks/${b.id}/thumb`).catch((err) => problems.push('the thumbnail change (' + err.message + ')'));
    }
    if (st.iconBlob && !(updating && st.existing.icon)) {
      await api('PUT', `/api/bookmarks/${b.id}/icon`, st.iconBlob).catch((err) => problems.push('the favicon (' + err.message + ')'));
    }
    await setSettings({ lastFolder: body.folderId });
    if (st.target.tabId != null && st.target.kind !== 'link') {
      chrome.action.setBadgeText({ tabId: st.target.tabId, text: '✓' }).catch(() => {});
      chrome.action.setBadgeBackgroundColor({ tabId: st.target.tabId, color: '#000' }).catch(() => {});
    }
    // Remember it as saved, so the ✓ shows when you come back to this page.
    {
      const key = urlKey(b.url || body.url);
      const { saved } = await chrome.storage.session.get('saved').catch(() => ({}));
      // An update can change the address: forget the old one, unless a copy has it.
      const old = updating ? urlKey(st.existing.url) : key;
      const gone = old !== key && !st.bookmarks.some((x) => x.id !== b.id && urlKey(x.url) === old);
      if (saved && key) {
        const keys = new Set(saved.keys);
        if (gone) keys.delete(old);
        await chrome.storage.session.set({ saved: { at: saved.at, keys: [...keys.add(key)] } }).catch(() => {});
      }
    }
    showDone(b, updating, problems);
  } catch (err) {
    if (err instanceof ApiError && err.offline) {
      // The Pi went off in the meantime.
      try { return await saveForLater(body, updating); } catch (e) { err = e; }
    }
    btn.disabled = false;
    showSaveLabel();
    if (err instanceof ApiError && err.status === 409) {
      // The server's duplicate rule said no. Offer to update the saved one.
      await refreshLibrary();
      if (st.existing && !st.update) {
        showError(err.message.replace(/[.!]?$/, '.') + ' You can update the saved one instead.');
        setUpdate(true);
      } else {
        showError(err.message);
      }
    } else if (err instanceof ApiError && err.status === 401) {
      showError('You are signed out of Crumbs. Open the settings to sign in again.');
    } else {
      showError(err.message || String(err));
    }
  } finally {
    st.saving = false;
  }
}

// saveForLater puts the bookmark on the waiting list. It is safe from the first
// line on; the pictures follow while the popup is still open.
async function saveForLater(body, updating) {
  const key = urlKey(body.url);
  const id = await addWaiting({
    body,
    folder: leafName(body.folderId),
    known: st.bookmarks.filter((b) => urlKey(b.url) === key).map((b) => b.id),
    ...(updating ? { update: st.existing.id } : {}),
    hold: Date.now() + 30000,
  });
  await setSettings({ lastFolder: body.folderId });
  await within(8000, picturesReady(updating));
  const thumb = st.thumbBlob && !(updating && st.thumbIsCurrent) ? await toDataURL(st.thumbBlob) : null;
  const icon = st.iconBlob && !(updating && st.existing.icon) ? await toDataURL(st.iconBlob) : null;
  await finishWaiting(id, { thumb, icon, noThumb: !!(updating && st.thumbRemoved) });
  showDone(body, false, [], true);
  chrome.runtime.sendMessage({ type: 'send-waiting' }).catch(() => {}); // perhaps it's back already
}

// create saves a new bookmark, but never twice: a slow Pi can save it and still
// answer too late, which looks like a failure.
async function create(body) {
  if (st.unsure) {
    const b = await findNew(body.url);
    if (b) return api('PUT', '/api/bookmarks/' + b.id, body); // you may have changed something since
  }
  try {
    const b = await api('POST', '/api/bookmarks', body);
    st.unsure = false;
    return b;
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 0) throw e;
    st.unsure = true;
    const b = await findNew(body.url).catch(() => null);
    if (b) return b;
    throw e;
  }
}

// findNew looks for a bookmark with this address that wasn't there before.
async function findNew(url) {
  const out = await api('GET', '/api/bookmarks', undefined, { timeout: 10000 });
  const before = new Set(st.bookmarks.map((b) => b.id));
  const key = urlKey(url);
  return (out.bookmarks || []).find((b) => !before.has(b.id) && urlKey(b.url) === key);
}

async function picturesReady(updating) {
  // An update that keeps its picture and favicon has nothing to look for.
  const keeps = updating && st.existing.thumb && st.existing.icon;
  if (!keeps) await st.preview;
  await st.thumbLoading;
  if (!(updating && st.existing.icon)) await st.iconLoading;
}

function showDone(b, updated, problems, waits = false) {
  $('form').hidden = true;
  $('done').hidden = false;
  showDonePic(!!st.thumbBlob);
  $('done-title').textContent = updated ? 'Updated in Crumbs' : 'Saved to Crumbs';
  const where = b.folderId != null ? folderPath(st.folders, b.folderId) : 'Uncategorized';
  let msg = `It’s in ${where}.`;
  if (waits) {
    $('done-title').textContent = 'Waiting for your Pi';
    msg = `It goes to ${where} as soon as your Pi is back.`;
    $('done-pic').querySelector('use').setAttribute('href', '#i-clock');
    $('done-open').textContent = 'See waiting';
    $('done-open').onclick = () => { chrome.runtime.openOptionsPage(); closeSoon(0); };
  }
  if (problems.length) msg += ' Could not save ' + problems.join(' and ') + '.';
  $('done-msg').textContent = msg;
  $('done-close').focus();
  if (st.s.closeAfterSave && !problems.length) closeSoon(1300);
}

// showDonePic shows the saved thumbnail behind the check mark.
function showDonePic(on) {
  $('done-thumb').hidden = !on;
  if (on) $('done-thumb').src = $('thumb-img').src;
}

// ---------- wiring ----------

function wireForm() {
  // Ctrl+Enter (Cmd+Enter on a Mac) saves from anywhere in the popup. It runs
  // before the fields' own Enter handling, so open menus don't swallow it.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || $('form').hidden) return;
    e.preventDefault();
    e.stopPropagation();
    if (st.creating || st.renameBusy) return;
    // A tag still being typed counts too.
    if (!$('tag-menu').hidden && cleanTag($('tag-find').value)) {
      const t = $('tag-list').children[st.tagIdx]?.dataset.tag;
      if (t && !st.tags.includes(t) && !flipTag(t)) return; // no room: the list says so
    }
    closeFolderMenu();
    closeTagMenu();
    if (!e.repeat) save();
  }, true);
  $('form').addEventListener('submit', save);
  $('remove').onclick = removeBookmark;
  // The error floats over the form: click it, or keep typing, to dismiss it.
  $('error').addEventListener('click', clearError);
  $('form').addEventListener('input', clearError);
  $('name').addEventListener('input', () => {
    // It wraps, but it's one line of text.
    const el = $('name');
    if (/\n/.test(el.value)) el.value = el.value.replace(/\s*\n\s*/g, ' ');
    fitText(el, 25);
    st.dirty.name = true;
    setLetter();
  });
  $('name').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('form').requestSubmit(); } });
  $('url').addEventListener('input', () => { st.dirty.url = true; setLetter(); });
  $('desc').addEventListener('input', () => { fitText($('desc'), 40); st.dirty.desc = true; updateDescFill(); });
  $('desc-fill').onclick = () => { setDesc(pageDescription().slice(0, 2000)); st.dirty.desc = true; updateDescFill(); };

  $('folder').addEventListener('input', showFolders);
  $('folder').addEventListener('keydown', folderKey);
  $('folder-close').onclick = () => closeFolderMenu(true);
  $('folder-menu').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) { e.preventDefault(); closeFolderMenu(true); } });
  $('tag-close').onclick = () => closeTagMenu(true);
  $('tag-find').addEventListener('input', () => { if (st.renameBusy) return; st.tagIdx = 0; st.renaming = null; showTags(); });
  $('tag-find').addEventListener('keydown', tagListKey);
  $('tag-menu').addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) { e.preventDefault(); closeTagMenu(true); } });
  $('tag-menu').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (st.renaming != null) stopRename();
    else closeTagMenu(true);
  });
  // Escape goes back to the form; from there it closes the popup.
  $('folder-menu').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    closeFolderMenu(true);
  });

  $('t-prev').onclick = () => stepThumb(-1);
  $('t-next').onclick = () => stepThumb(1);
  $('t-shot').onclick = useScreenshot;
  $('t-shot2').onclick = useScreenshot;
  $('t-find').onclick = findPreview;
  $('t-remove').onclick = removeThumb;
  $('t-upload').onclick = () => $('t-file').click();
  $('t-upload2').onclick = () => $('t-file').click();
  $('t-file').onchange = () => { useFile($('t-file').files[0]); $('t-file').value = ''; };

  // Paste or drop an image anywhere on the thumbnail.
  document.addEventListener('paste', (e) => {
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); useFile(item.getAsFile()); }
  });
  const box = $('thumb');
  box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('drop'); });
  box.addEventListener('dragleave', () => box.classList.remove('drop'));
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    box.classList.remove('drop');
    useFile(e.dataTransfer.files[0]);
  });
}

// ---------- small helpers ----------

function showConnect(html) {
  $('connect').hidden = false;
  if (html) $('connect-msg').innerHTML = html;
}

function showWho() {
  const s = st.s;
  const name = s.auth === 'guest' ? 'Guest' : (s.user && (s.user.displayName || s.user.username)) || '';
  let addr = s.server;
  try { const u = new URL(s.server); addr = u.host + u.pathname.replace(/\/$/, ''); } catch { /* as typed */ }
  const label = (name ? 'Signed in as ' + name + ' on ' : 'Connected to ') + addr;
  $('avatar').title = label;
  $('avatar').setAttribute('aria-label', label);
  $('avatar').hidden = false;
  $('open').hidden = false;
  fillAvatar($('avatar'), s.auth === 'guest' ? null : s.user, name || 'Guest');
}

// refreshUser picks up a new name or profile picture changed in Crumbs.
async function refreshUser() {
  if (st.s.auth === 'guest') return;
  try {
    const state = await api('GET', '/api/state', undefined, { timeout: 8000 });
    if (state.locked || !state.user) return;
    const u = publicUser(state.user);
    const old = st.s.user || {};
    if (u.avatar !== old.avatar || u.displayName !== old.displayName || u.username !== old.username) {
      st.s.user = u;
      await setSettings({ user: u });
      showWho();
    }
  } catch { /* offline: keep what we have */ }
}

function banner(html) {
  const b = $('banner');
  b.innerHTML = html;
  b.hidden = false;
}

function showError(msg) {
  const el = $('error');
  el.textContent = msg;
  el.title = 'Click to close';
  el.hidden = false;
  if ($('form').hidden && $('connect').hidden && $('done').hidden) $('form').hidden = false;
}

function clearError() { $('error').hidden = true; }

function openCrumbs() {
  if (st.s && st.s.server) chrome.tabs.create({ url: st.s.server + '/' });
  closeSoon(0);
}

function closeSoon(ms) { setTimeout(() => window.close(), ms); }

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
