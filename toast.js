// showToast runs inside the web page (chrome.scripting), so it must not use
// anything from outside its own body. It shows the message of a quick save, or
// changes the one on screen. The page can't see into it or style it, and
// nothing in it needs the page's permission (inline styles, images).
//   t: { token, badge, title, text, picture?, button?, action?, ms }
export async function showToast(t) {
  const old = globalThis.__crumbsToast;
  if (t.picture && !t.title) {
    if (old && old.token === t.token) old.setPicture(t.picture);
    return;
  }
  const make = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  const symbol = (d) => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.append(p);
    return svg;
  };
  const SHAPES = {
    saved: 'M5 12.5l4.5 4.5L19 7.5',
    waiting: 'M12 5.5v7l4.5 2.5',
    undone: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
    problem: 'M12 5v8M12 18v.1',
    busy: 'M6 12h.1M12 12h.1M18 12h.1',
  };

  let ui = old;
  if (!ui || !ui.host.isConnected) {
    const host = document.createElement('crumbs-toast');
    const root = host.attachShadow({ mode: 'closed' });
    const css = new CSSStyleSheet();
    css.replaceSync(`
      :host { all: initial !important; position: fixed !important; z-index: 2147483647 !important; top: 16px !important; right: 16px !important; }
      * { box-sizing: border-box; }
      .t { position: relative; display: flex; align-items: center; gap: 13px; width: min(372px, calc(100vw - 32px)); min-height: 66px; padding: 10px 14px 10px 10px;
        border-radius: 20px; overflow: hidden; background: #000; color: #fff; box-shadow: 0 0 0 1px #ffffff26, 0 12px 34px #0005;
        font: 14px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; text-align: left; animation: in .18s ease-out; }
      @keyframes in { from { transform: translateY(-14px); opacity: 0; } }
      .p { position: relative; flex: none; width: 70px; height: 46px; border-radius: 12px; background: #262626; }
      canvas { display: block; width: 70px; height: 46px; border-radius: 12px; }
      .b { position: absolute; right: -9px; bottom: -5px; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 2.5px #000; }
      svg { width: 14px; height: 14px; fill: none; stroke: #000; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; }
      .x { flex: 1; min-width: 0; padding-left: 5px; }
      .h { font-size: 14.5px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .s { color: #ababab; font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .problem .s { white-space: normal; }
      button { all: unset; box-sizing: border-box; flex: none; height: 34px; padding: 0 15px; border-radius: 99px; background: #fff; color: #000; font-size: 13.5px; font-weight: 600; line-height: 34px; cursor: pointer; }
      button:hover { background: #e4e4e4; }
      button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
      .l { position: absolute; left: 0; bottom: 0; width: 100%; height: 3px; background: #fff; transform-origin: left; }
      @media (prefers-reduced-motion: reduce) { .t { animation: none; } }`);
    root.adoptedStyleSheets = [css];
    const box = make('div', 't');
    box.setAttribute('role', 'status');
    root.append(box);
    ui = { host, box, timer: 0, picture: '' };
    ui.setPicture = async (dataURL) => {
      ui.picture = dataURL;
      try {
        const bin = atob(dataURL.slice(dataURL.indexOf(',') + 1));
        const bmp = await createImageBitmap(new Blob([Uint8Array.from(bin, (c) => c.charCodeAt(0))]));
        const c = make('canvas');
        c.width = 210; c.height = 138;
        const k = Math.max(210 / bmp.width, 138 / bmp.height);
        c.getContext('2d').drawImage(bmp, (210 - bmp.width * k) / 2, (138 - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
        const p = box.querySelector('.p');
        p.querySelector('canvas')?.remove();
        p.prepend(c);
      } catch { /* the message is fine without it */ }
    };
    globalThis.__crumbsToast = ui;
    document.documentElement.append(host);
  }

  if (ui.token !== t.token) ui.picture = '';
  ui.token = t.token;
  clearTimeout(ui.timer);
  const pic = make('div', 'p');
  const badge = make('span', 'b');
  badge.append(symbol(SHAPES[t.badge]));
  pic.append(badge);
  const text = make('div', 'x');
  text.append(make('div', 'h', t.title), make('div', 's', t.text));
  ui.box.className = 't ' + t.badge;
  ui.box.replaceChildren(pic, text);
  if (t.button) {
    const b = make('button', '', t.button);
    b.type = 'button';
    b.addEventListener('click', (e) => {
      if (!e.isTrusted) return; // only a real click, not the page's scripts
      b.remove();
      chrome.runtime.sendMessage({ type: t.action, token: t.token }).catch(() => {});
      if (t.action !== 'quick-undo') ui.host.remove();
    });
    ui.box.append(b);
  }
  const image = t.picture || ui.picture;
  if (image) ui.setPicture(image);
  if (t.button === 'Undo') {
    const line = make('div', 'l');
    ui.box.append(line);
    line.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: t.ms, fill: 'forwards' });
  }
  ui.timer = setTimeout(() => ui.host.remove(), t.ms);
}
