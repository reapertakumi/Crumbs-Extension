import {
  getSettings, setSettings, normalizeServer, originPatterns, hasServerPermission, LOCKED_MSG,
  request, api, probe, signIn, publicUser, ApiError, hostOf, fillAvatar,
} from './lib.js';
import { allWaiting, removeWaiting, whoIs } from './waiting.js';

const $ = (id) => document.getElementById(id);
const TOGGLES = ['autoDescription', 'autoThumbnail', 'rememberFolder', 'suggestTags', 'closeAfterSave'];

let s = null;
let pendingServer = ''; // server being connected, before it is saved
let checkId = 0;        // the running connection check; a newer step makes it stale

init();

async function init() {
  s = await getSettings();
  for (const key of TOGGLES) {
    const box = $(key);
    box.checked = !!s[key];
    box.onchange = async () => {
      showPreview();
      await setSettings({ [key]: box.checked });
      flash('Saved.');
    };
  }
  showPreview();
  showKeys();
  // Back from Chrome's shortcuts page: show the keys that were set there.
  window.addEventListener('focus', showKeys);
  document.querySelectorAll('.version').forEach((v) => { v.textContent = chrome.runtime.getManifest().version; });
  $('server-form').onsubmit = connect;
  $('login-form').onsubmit = login;
  $('login-cancel').onclick = () => {
    clearMsg();
    render();
    // Opening the sign-in stopped a running check; finish it now.
    if (s.server && $('status-pill').textContent === 'Checking…') checkConnection();
  };
  $('choice-other').onclick = () => showLogin(pendingServer);
  $('switch').onclick = () => { pendingServer = s.server; showLogin(s.server); };
  $('disconnect').onclick = disconnect;
  $('refresh').onclick = async () => {
    const btn = $('refresh');
    if (btn.disabled) return;
    btn.disabled = true;
    btn.classList.add('spinning');
    clearMsg();
    pill('Checking…');
    try { await checkConnection(); } finally {
      btn.disabled = false;
      btn.classList.remove('spinning');
    }
  };
  $('open').onclick = () => chrome.tabs.create({ url: s.server + '/' });
  $('shortcuts').onclick = openShortcuts;
  $('waiting-send').onclick = sendNow;
  chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.waiting) showWaiting(); });
  showWaiting();
  render();
  if (s.server) {
    pill('Checking…');
    checkConnection();
  }
}

// ---------- preview and shortcuts ----------

// showPreview makes the small popup look like the switches.
function showPreview() {
  for (const el of $('preview').querySelectorAll('[data-on], [data-off]')) {
    const { on, off } = el.dataset;
    el.toggleAttribute('hidden', on ? !$(on).checked : $(off).checked);
  }
}

function openShortcuts() { chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); }

// showKeys shows the keys set in Chrome, or a button to set one.
async function showKeys() {
  const mac = /mac/i.test(navigator.platform);
  if (mac) document.querySelectorAll('kbd.mod').forEach((k) => { k.textContent = '⌘'; });
  const cmds = await chrome.commands.getAll();
  for (const [id, name] of [['key-save', '_execute_action'], ['key-quick', 'quick-save'], ['key-open', 'open-crumbs']]) {
    const keys = (cmds.find((c) => c.name === name) || {}).shortcut || '';
    if (keys) {
      // "Alt+Shift+C", or "⌥⇧C" on a Mac.
      $(id).replaceChildren(...(keys.includes('+') ? keys.split('+') : [keys]).map((k) => {
        const el = document.createElement('kbd');
        el.textContent = k;
        return el;
      }));
    } else {
      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.textContent = 'Set a key';
      btn.onclick = openShortcuts;
      $(id).replaceChildren(btn);
    }
  }
}

// ---------- waiting for the Pi ----------

async function showWaiting() {
  const list = (await allWaiting()).sort((a, b) => b.at - a.at);
  $('waiting').hidden = !list.length;
  $('waiting-count').textContent = `${list.length} ${list.length === 1 ? 'crumb' : 'crumbs'}, sent when it’s back`;
  $('waiting-list').replaceChildren(...list.map(waitingRow));
}

function waitingRow(it) {
  const li = document.createElement('li');
  let pic;
  if (it.thumb) {
    pic = new Image();
    pic.src = it.thumb;
    pic.alt = '';
  } else {
    pic = document.createElement('span');
    pic.className = 'no-pic';
    pic.innerHTML = '<svg class="logo" width="24" height="24" aria-hidden="true"><use href="#i-logo"/></svg>';
  }
  const text = document.createElement('div');
  text.className = 'text';
  const line = (cls, s) => { const e = document.createElement('span'); e.className = cls; e.textContent = e.title = s; text.append(e); };
  const name = it.body.name || hostOf(it.body.url);
  line('strong', name);
  line('muted', [it.update ? 'Change in ' + it.folder : it.folder, ago(it.at), it.who !== whoIs(s) && 'for ' + (it.who || 'Guest') + ', sign in as them to send it'].filter(Boolean).join(' · '));
  if (it.error) line('error', it.error);
  // Two clicks: it isn't in Crumbs yet, so there is no Trash to get it back from.
  const del = document.createElement('button');
  const rest = () => {
    del.className = 'icon-btn';
    del.title = 'Remove';
    del.setAttribute('aria-label', 'Remove ' + name);
    del.innerHTML = '<svg width="17" height="17" aria-hidden="true"><use href="#i-trash"/></svg>';
  };
  rest();
  del.onclick = () => {
    if (del.classList.contains('armed')) return removeWaiting(it.id);
    del.classList.add('armed');
    del.textContent = 'Remove?';
    del.setAttribute('aria-label', 'Click again to remove ' + name);
    setTimeout(rest, 3000);
  };
  li.append(pic, text, del);
  return li;
}

function ago(at) {
  const min = Math.round((Date.now() - at) / 60000);
  if (min < 1) return 'just now';
  const f = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (min < 60) return f.format(-min, 'minute');
  return min < 24 * 60 ? f.format(-Math.round(min / 60), 'hour') : f.format(-Math.round(min / 1440), 'day');
}

async function sendNow() {
  const btn = $('waiting-send');
  busy(btn, true, 'Sending…');
  const out = await chrome.runtime.sendMessage({ type: 'send-waiting' }).catch((e) => ({ sent: 0, error: e.message }));
  busy(btn, false);
  if (out.sent) {
    flash(out.sent === 1 ? 'Sent 1 crumb.' : `Sent ${out.sent} crumbs.`);
    checkConnection();
  } else if (out.error) {
    flash('Not sent yet. ' + out.error);
  } else {
    flash('Not sent yet. Try again in a moment.');
  }
}

// ---------- views ----------

function only(id) {
  for (const v of ['connected', 'server-form', 'login-form', 'choice']) $(v).hidden = v !== id;
  // Connecting and signing in get the page to themselves.
  const fresh = id !== 'connected';
  document.body.classList.toggle('fresh', fresh);
  $('sheet').hidden = fresh;
}

function render() {
  if (!s.server) {
    only('server-form');
    $('server').value = pendingServer || '';
    return;
  }
  only('connected');
  const u = s.user || {};
  const name = s.auth === 'guest' ? 'Guest (login is off)' : (u.displayName || u.username || 'Signed in');
  $('acct-name').textContent = s.auth === 'guest' || !s.user ? 'Your jar' : name + '’s jar';
  const how = { token: 'its own sign-in', cookie: 'your Crumbs sign-in in Chrome', guest: 'no sign-in' }[s.auth] || '';
  $('acct-detail').title = s.server + (how ? ', using ' + how : '');
  $('switch').textContent = s.auth === 'guest' ? 'Sign in' : 'Switch account';
  fillAvatar($('avatar'), s.auth === 'guest' ? null : s.user, name);
}

function pill(text, bad = false) {
  $('status-pill').classList.toggle('good', text === 'Connected');
  $('status-pill').textContent = text;
  const u = new URL(s.server);
  $('acct-detail').textContent = (text === 'Connected' ? 'to ' : '· ') + u.host + u.pathname.replace(/\/$/, '');
  $('status-pill').classList.toggle('bad', bad);
}

function showLogin(server, intro) {
  checkId++;
  clearMsg();
  only('login-form');
  $('login-title').textContent = s.server ? 'Sign in' : 'Found it. Now sign in.';
  $('login-cancel').textContent = s.server ? 'Cancel' : 'Back';
  $('login-intro').innerHTML = intro || `Use your Crumbs account on <b>${esc(hostOf(server))}</b>.`;
  $('password').value = '';
  $('username').focus();
}

// ---------- connecting ----------

async function connect(e) {
  e.preventDefault();
  clearMsg();
  let server;
  try { server = normalizeServer($('server').value); }
  catch (err) { return showError(err.message); }

  // Must come first: Chrome only shows the permission prompt during a click.
  let granted = false;
  try { granted = await chrome.permissions.request({ origins: originPatterns(server) }); }
  catch (err) { return showError('Chrome could not ask for permission: ' + err.message); }
  if (!granted) return showError('The extension needs your permission to talk to ' + hostOf(server) + '.');

  busy($('connect'), true, 'Connecting…');
  try {
    const state = await probe(server);
    if (state && state.locked) throw new Error(LOCKED_MSG);
    if (!state || typeof state.setup !== 'boolean') throw new Error('That address answered, but it does not look like Crumbs.');
    if (state.setup) {
      throw new Error('This Crumbs has no accounts yet. Open it in a tab, create the first account, then connect again.');
    }
    pendingServer = server;
    if (state.user && state.guest) {
      showChoice('Login is turned off on this Crumbs, so the extension can save to the owner\'s bookmarks without signing in.',
        'Use without signing in', () => finish(server, { auth: 'guest', token: '', user: null }));
    } else if (state.user) {
      const n = state.user.displayName || state.user.username;
      showChoice(`You're already signed in to Crumbs in Chrome as <b>${esc(n)}</b>.`,
        'Use this account', () => finish(server, { auth: 'cookie', token: '', user: state.user }));
    } else {
      showLogin(server);
    }
  } catch (err) {
    showError(err.message);
  } finally {
    busy($('connect'), false);
  }
}

function showChoice(html, useLabel, onUse) {
  only('choice');
  $('choice-msg').innerHTML = html;
  $('choice-use').textContent = useLabel;
  $('choice-use').onclick = onUse;
}

async function login(e) {
  e.preventDefault();
  clearMsg();
  const server = pendingServer || s.server;
  const username = $('username').value.trim();
  const password = $('password').value;
  if (!username || !password) return;
  busy($('login'), true, 'Signing in…');
  try {
    const out = await signIn(server, username, password);
    $('password').value = '';
    await finish(server, out);
  } catch (err) {
    showError(err.message);
  } finally {
    busy($('login'), false);
  }
}

async function finish(server, { auth, token, user }) {
  checkId++;
  // Signing in as someone else: retire the old token first.
  if (s.server && s.auth === 'token' && s.token && s.token !== token) {
    request(s.server, { method: 'POST', path: '/api/logout', token: s.token }).catch(() => {});
  }
  await setSettings({ server, auth, token: token || '', user: publicUser(user), lastFolder: server === s.server ? s.lastFolder : null });
  s = await getSettings();
  pendingServer = '';
  render();
  pill('Connected');
  showWaiting();
  flash('Connected. Click the Crumbs button in the toolbar on any page to save it.');
}

async function checkConnection() {
  const id = ++checkId;
  const allowed = await hasServerPermission(s.server);
  if (id !== checkId) return;
  if (!allowed) {
    pill('No permission', true);
    return showError('Chrome no longer lets the extension talk to ' + hostOf(s.server) + '. Disconnect and connect again.');
  }
  try {
    const state = await api('GET', '/api/state', undefined, { timeout: 8000 });
    if (id !== checkId) return; // signing in or disconnected meanwhile
    if (state.locked) {
      pill('Locked', true);
      return showError(LOCKED_MSG);
    }
    if (!state.user) {
      pill('Signed out', true);
      pendingServer = s.server;
      return showLogin(s.server, 'Your sign-in has expired. Sign in again to keep saving crumbs.');
    }
    if (s.auth !== 'guest') {
      await setSettings({ user: publicUser(state.user) });
      s = await getSettings();
      render();
    }
    pill('Connected');
    if ((await allWaiting()).length) chrome.runtime.sendMessage({ type: 'send-waiting' }).catch(() => {});
  } catch (err) {
    if (id !== checkId) return;
    pill(err instanceof ApiError && err.status === 423 ? 'Locked' : err instanceof ApiError && err.status === 0 ? 'Offline' : 'Problem', true);
    showError(err.message);
  }
}

async function disconnect() {
  checkId++;
  clearMsg();
  if (s.auth === 'token' && s.token) {
    await request(s.server, { method: 'POST', path: '/api/logout', token: s.token, timeout: 5000 }).catch(() => {});
  }
  // A cookie sign-in is shared with the Crumbs tab, so it is left alone.
  const old = s.server;
  await setSettings({ server: '', auth: '', token: '', user: null, lastFolder: null });
  try { await chrome.permissions.remove({ origins: originPatterns(old) }); } catch { /* fine */ }
  s = await getSettings();
  pendingServer = old;
  render();
  flash('Disconnected.');
}

// ---------- messages ----------

function showError(msg) {
  $('ok').hidden = true;
  $('error').textContent = msg;
  $('error').hidden = false;
}

let flashTimer = 0;
function flash(msg) {
  $('error').hidden = true;
  $('ok').textContent = msg;
  $('ok').hidden = false;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { $('ok').hidden = true; }, 4000);
}

function clearMsg() {
  $('error').hidden = true;
  $('ok').hidden = true;
}

function busy(btn, on, label) {
  if (on) { btn.dataset.label = btn.textContent; btn.textContent = label; }
  else if (btn.dataset.label) btn.textContent = btn.dataset.label;
  btn.disabled = on;
}

function esc(x) {
  return String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
