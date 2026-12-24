// Crumbs that could not be sent because the Pi was off. They wait in Chrome's
// storage; the service worker sends them once Crumbs answers again.
//
// An item is { id, at, who, body, folder, known, update?, thumb?, icon?,
// noThumb?, hold?, error? }:
//   who     the account it was saved for; it is never sent to another one
//   folder  the folder's name, in case its id means something else by then
//   known   ids of saved bookmarks with the same address at the time; any other
//           match on the server means this one already arrived
//   update  the id of the bookmark to change, instead of making a new one
//   hold    not before this time: pictures or an Undo may still be coming

import { api, ApiError, getSettings, urlKey } from './lib.js';

const change = (fn) => navigator.locks.request('waiting', async () => {
  const list = await allWaiting();
  const next = fn(list);
  if (next) await chrome.storage.local.set({ waiting: next });
});

export async function allWaiting() {
  const { waiting } = await chrome.storage.local.get('waiting');
  return Array.isArray(waiting) ? waiting : [];
}

export function whoIs(s) {
  return s.auth === 'guest' ? '' : (s.user && s.user.username) || '';
}

// addWaiting keeps one item per page: saving again replaces the earlier one.
export async function addWaiting(item) {
  const s = await getSettings();
  const it = { id: crypto.randomUUID(), at: Date.now(), who: whoIs(s), known: [], ...item };
  const key = urlKey(it.body.url);
  await change((list) => [...list.filter((x) => !(x.who === it.who && urlKey(x.body.url) === key && x.update === it.update && !x.known.length && !it.known.length)), it]);
  return it.id;
}

// finishWaiting adds the pictures and lets the item go. A picture that does not
// fit in Chrome's storage is left out; the bookmark matters more.
export async function finishWaiting(id, patch, hold = 0) {
  const set = (p) => change((list) => list.map((x) => (x.id === id ? { ...x, hold, ...p } : x)));
  await set(patch).catch(() => set({}));
}

export function removeWaiting(id) {
  return change((list) => list.filter((x) => x.id !== id));
}

// dropPage forgets what waits for a page that is being saved right now. It lets
// a sending round finish first. It returns whether there was anything.
export async function dropPage(url) {
  const key = urlKey(url);
  const mine = (x) => !x.update && urlKey(x.body.url) === key;
  if (!(await allWaiting()).some(mine)) return false;
  await navigator.locks.request('sending', () => change((list) => list.filter((x) => !mine(x))));
  return true;
}

// sendWaiting sends what is due. It returns { sent, left, error }.
export function sendWaiting() {
  return navigator.locks.request('sending', async () => {
    const who = whoIs(await getSettings());
    const due = (await allWaiting()).filter((x) => x.who === who && !(x.hold > Date.now()));
    let sent = 0;
    let error = '';
    if (due.length) {
      try {
        const lib = await api('GET', '/api/bookmarks', undefined, { timeout: 15000 });
        for (const it of due) {
          // Removed, or another account signed in, while the others were sent.
          if (whoIs(await getSettings()) !== who) break;
          if (!(await allWaiting()).some((x) => x.id === it.id)) continue;
          try {
            await sendOne(it, lib);
          } catch (e) {
            if (!(e instanceof ApiError) || [0, 401, 423].includes(e.status) || e.status >= 500) throw e;
            // Crumbs doesn't want this one: say why, and go on with the rest.
            error = e.message;
            await change((list) => list.map((x) => (x.id === it.id ? { ...x, error: e.message } : x)));
            continue;
          }
          await removeWaiting(it.id);
          sent++;
        }
      } catch (e) {
        error = e.message || String(e);
      }
    }
    return { sent, left: (await allWaiting()).length, error };
  });
}

async function sendOne(it, lib) {
  const folders = lib.folders || [];
  const books = lib.bookmarks || (lib.bookmarks = []);
  const body = { ...it.body };
  if (body.folderId != null) {
    const f = folders.find((x) => x.id === body.folderId && x.name === it.folder)
      || folders.find((x) => x.name === it.folder) || folders.find((x) => x.id === body.folderId);
    body.folderId = f ? f.id : null;
  }
  const key = urlKey(body.url);
  let b = it.update ? books.find((x) => x.id === it.update) : null;
  const updating = !!b;
  if (updating) {
    b = { ...b, ...(await api('PUT', '/api/bookmarks/' + b.id, body)) };
  } else if ((b = books.find((x) => !it.known.includes(x.id) && urlKey(x.url) === key))) {
    // Already there: add what is new, change nothing else.
    const tags = [...new Set([...(b.tags || []), ...body.tags])].slice(0, 20);
    const description = b.description || body.description;
    if (tags.length !== (b.tags || []).length || description !== (b.description || '')) {
      await api('PUT', '/api/bookmarks/' + b.id, { name: b.name, url: b.url, folderId: b.folderId, description, tags });
      Object.assign(b, { tags, description });
    }
  } else {
    try {
      b = await api('POST', '/api/bookmarks', body);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return; // duplicates are off and it's there
      throw e;
    }
    books.push(b);
  }
  // The bookmark is in. A picture Crumbs refuses is no reason to send it again.
  const put = (kind, method, data) => api(method, `/api/bookmarks/${b.id}/${kind}`, data).catch((e) => {
    if (!(e instanceof ApiError) || e.status === 0) throw e;
  });
  if (it.thumb && (updating || !b.thumb)) await put('thumb', 'PUT', await toBlob(it.thumb));
  else if (updating && it.noThumb && b.thumb) await put('thumb', 'DELETE');
  if (it.icon && !b.icon) await put('icon', 'PUT', await toBlob(it.icon));
}

const toBlob = async (dataURL) => (await fetch(dataURL)).blob();
