'use strict';
// Shared env (ORBTM-14), the Windows pages: the kit every page of it is built from, the Mac's EnvKit.swift in markup (the mock's
// `.ev-*` classes, envkit.css). Nothing here knows a screen. A page loads it first and reads `window.EV`.
//
// - Words: every visible string is in i18n/<lang>/env.json (`E('hub.title')` is `t('env.hub.title')`).
// - Names and folders go through the streamer aliases (`EV.shown`, `EV.name`, `EV.path`, `EV.folder`) while streamer mode is on.
// - Nothing is written with innerHTML unescaped: every dynamic text goes through `EV.esc`.
(() => {
  // A key's Windows wording (`<key>.w`: "this PC", File Explorer) wins over the Mac's when the dictionary has one.
  const T = (k, p) => {
    if (!window.t) return k;
    const w = window.t(k + '.w', p);
    return w !== k + '.w' ? w : window.t(k, p);
  };
  const E = (k, p) => T('env.' + k, p);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const ic = (n, c = '') => `<svg class="ic ${c}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  const BOT = '0b17b07b-0b17-4b07-8b17-0b17b07b0b17';
  const isBot = (id) => id === BOT;

  const SPRITE = `<svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true">
<symbol id="i-check" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></symbol>
<symbol id="i-bot" viewBox="0 0 24 24"><rect x="4.5" y="8" width="15" height="11.5" rx="3.5"/><path d="M12 4.5V8"/><circle cx="12" cy="3.8" r=".9" fill="currentColor" stroke="none"/><circle cx="9.4" cy="13.4" r="1.25" fill="currentColor" stroke="none"/><circle cx="14.6" cy="13.4" r="1.25" fill="currentColor" stroke="none"/><path d="M2.5 12.5v3M21.5 12.5v3"/></symbol>
<symbol id="i-doc" viewBox="0 0 24 24"><path d="M14 3H7.5A2.5 2.5 0 0 0 5 5.5v13A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V8z"/><path d="M14 3v3.5A1.5 1.5 0 0 0 15.5 8H19"/></symbol>
<symbol id="i-doc-plus" viewBox="0 0 24 24"><path d="M14 3H7.5A2.5 2.5 0 0 0 5 5.5v13A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V8z"/><path d="M14 3v3.5A1.5 1.5 0 0 0 15.5 8H19"/><path d="M12 11.5v6M9 14.5h6"/></symbol>
<symbol id="i-key" viewBox="0 0 24 24"><circle cx="8" cy="15.5" r="4.5"/><path d="M11.3 12.2 19.5 4M16.5 7l2.5 2.5M14.5 9l2 2"/></symbol>
<symbol id="i-lock" viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10.5" rx="2.6"/><path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7"/><path d="M12 14.6v2.4"/></symbol>
<symbol id="i-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.8"/><path d="M12 7.2V12l3.2 2"/></symbol>
<symbol id="i-warn" viewBox="0 0 24 24"><path d="M10.3 4.3a2 2 0 0 1 3.4 0l7.6 13.2a2 2 0 0 1-1.7 3H4.4a2 2 0 0 1-1.7-3z"/><path d="M12 9.5v4.3"/><circle cx="12" cy="17" r=".95" fill="currentColor" stroke="none"/></symbol>
<symbol id="i-danger" viewBox="0 0 24 24"><path d="M12 2.8 19.6 6v5.6c0 4.6-3.2 8.3-7.6 9.6-4.4-1.3-7.6-5-7.6-9.6V6z"/><path d="M12 8v4.6"/><circle cx="12" cy="15.8" r=".95" fill="currentColor" stroke="none"/></symbol>
<symbol id="i-sync" viewBox="0 0 24 24"><path d="M19.5 12a7.5 7.5 0 0 1-13.4 4.6M4.5 12A7.5 7.5 0 0 1 17.9 7.4"/><path d="M18.3 3.6v3.9h-3.9M5.7 20.4v-3.9h3.9"/></symbol>
<symbol id="i-link-off" viewBox="0 0 24 24"><path d="M9.5 14.5l-1.7 1.7a3.2 3.2 0 0 1-4.5-4.5L5 10M14.5 9.5l1.7-1.7a3.2 3.2 0 0 1 4.5 4.5L19 14M15 9l1.2-1.2M3.5 3.5l17 17"/></symbol>
<symbol id="i-wifi-off" viewBox="0 0 24 24"><path d="M2.5 9a14 14 0 0 1 4-2.6M10.2 5.1A14 14 0 0 1 21.5 9M5.3 12.3a9.5 9.5 0 0 1 4-2.2M14.8 10.2a9.5 9.5 0 0 1 3.9 2.1M8.6 15.6a5 5 0 0 1 6.8 0"/><circle cx="12" cy="19" r="1" fill="currentColor" stroke="none"/><path d="M3.5 3.5l17 17"/></symbol>
<symbol id="i-search" viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.5 15.5 20.5 20.5"/></symbol>
<symbol id="i-chev-d" viewBox="0 0 24 24"><path d="M6.5 9.5 12 15l5.5-5.5"/></symbol>
<symbol id="i-chev-l" viewBox="0 0 24 24"><path d="M14.5 6 8.5 12l6 6"/></symbol>
<symbol id="i-terminal" viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M7.2 9.5 10 12l-2.8 2.5M12.5 15H17"/></symbol>
<symbol id="i-ellipsis" viewBox="0 0 24 24"><circle cx="5.8" cy="12" r="1.55" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.55" fill="currentColor" stroke="none"/><circle cx="18.2" cy="12" r="1.55" fill="currentColor" stroke="none"/></symbol>
<symbol id="i-folder" viewBox="0 0 24 24"><path d="M3 7.2A2.2 2.2 0 0 1 5.2 5h3.6c.6 0 1.1.3 1.5.7L11.6 7.5h7.2A2.2 2.2 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/></symbol>
<symbol id="i-crown" viewBox="0 0 24 24"><path d="M4.5 17 3.3 7.8l5 3.7L12 5.5l3.7 6 5-3.7L19.5 17z"/><path d="M5 20.3h14"/></symbol>
<symbol id="i-shield" viewBox="0 0 24 24"><path d="M12 2.8 19.6 6v5.6c0 4.6-3.2 8.3-7.6 9.6-4.4-1.3-7.6-5-7.6-9.6V6z"/><path d="M8.8 12.2l2.2 2.2 4.2-4.4"/></symbol>
<symbol id="i-person" viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.8"/><path d="M4.8 20.5a7.2 7.2 0 0 1 14.4 0"/></symbol>
<symbol id="i-person-plus" viewBox="0 0 24 24"><circle cx="10" cy="8" r="3.8"/><path d="M2.8 20.5a7.2 7.2 0 0 1 11.6-5.7M18.5 13.5v7M15 17h7"/></symbol>
<symbol id="i-person-minus" viewBox="0 0 24 24"><circle cx="10" cy="8" r="3.8"/><path d="M2.8 20.5a7.2 7.2 0 0 1 11.6-5.7M15 17h7"/></symbol>
<symbol id="i-person-x" viewBox="0 0 24 24"><circle cx="10" cy="8" r="3.8"/><path d="M2.8 20.5a7.2 7.2 0 0 1 11.6-5.7M16 14.5l5 5M21 14.5l-5 5"/></symbol>
<symbol id="i-undo" viewBox="0 0 24 24"><path d="M8.5 14 4 9.5 8.5 5"/><path d="M4 9.5h10.5a5.5 5.5 0 0 1 0 11H11"/></symbol>
<symbol id="i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol>
<symbol id="i-xmark" viewBox="0 0 24 24"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></symbol>
<symbol id="i-info" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.8"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r="1" fill="currentColor" stroke="none"/></symbol>
<symbol id="i-stop" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.8"/><rect x="9" y="9" width="6" height="6" rx="1.2"/></symbol>
<symbol id="i-door" viewBox="0 0 24 24"><path d="M13.5 4H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6.5"/><path d="M10 12h11M17.5 8.5 21 12l-3.5 3.5"/></symbol>
<symbol id="i-hourglass" viewBox="0 0 24 24"><path d="M6.5 3h11M6.5 21h11M8 3v2.8c0 2 1.5 3.4 4 6.2-2.5 2.8-4 4.2-4 6.2V21M16 3v2.8c0 2-1.5 3.4-4 6.2 2.5 2.8 4 4.2 4 6.2V21"/></symbol>
<symbol id="i-mail" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.8"/><path d="M4 7l8 6 8-6"/></symbol>
<symbol id="i-eye" viewBox="0 0 24 24"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></symbol>
<symbol id="i-eye-off" viewBox="0 0 24 24"><path d="M6.6 6.9C3.9 8.6 2.5 12 2.5 12S6 18.5 12 18.5c1.9 0 3.6-.6 5-1.5M10 5.7c.6-.1 1.3-.2 2-.2 6 0 9.5 6.5 9.5 6.5s-.8 1.6-2.4 3.2M9.9 9.9a3 3 0 0 0 4.2 4.2M3.5 3.5l17 17"/></symbol>
<symbol id="i-envshare" viewBox="0 0 24 24"><circle cx="8.2" cy="12" r="3"/><path d="M11.2 12h8.3M16.6 12v2.6M19.5 12v3"/><path d="M4.2 7.3A9.2 9.2 0 0 1 18.6 5.4"/><path d="M18.9 2.6v3h-3"/><path d="M19.8 16.7A9.2 9.2 0 0 1 5.4 18.6"/><path d="M5.1 21.4v-3h3"/></symbol>
</svg>`;

  // ---------- streamer aliases (the Mac's Streamer.swift + EnvAlias) ----------
  const X = { on: false, names: {}, home: '' };
  const WORDS = ['AMBER', 'RIVER', 'NORTH', 'PINE', 'CEDAR', 'MAPLE', 'BIRCH', 'EMBER', 'CORAL', 'DELTA', 'ORBIT', 'SOLAR', 'LUNAR', 'STONE', 'CLOUD', 'FROST', 'OCEAN', 'MESA', 'TIDE', 'ASPEN'];
  function fnv(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    return h >>> 0;
  }
  function fake(kind, real) {
    const s = String(real ?? '');
    const list = Array.isArray(X.names[kind]) ? X.names[kind] : X.names.title;
    if (!s || !Array.isArray(list) || !list.length) return s;
    return list[fnv(s) % list.length];
  }
  const lastPart = (p) => String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(p);
  /** A project's title as the screens show it. */
  const shown = (title) => (X.on ? fake('project', title) : title);
  /** A variable's name, keeping its tail ("STRIPE_KEY" -> "AMBER_KEY"). */
  function aliasName(n) {
    if (!X.on || !n) return n;
    const parts = String(n).split('_');
    return parts.length > 1 ? WORDS[fnv(String(n)) % WORDS.length] + '_' + parts[parts.length - 1] : WORDS[fnv(String(n)) % WORDS.length];
  }
  /** A file's path: each folder a made-up project name; the env file's own name stays. */
  function aliasPath(p) {
    if (!X.on || !p) return p;
    const parts = String(p).split('/');
    for (let i = 0; i < parts.length - 1; i++) if (parts[i]) parts[i] = fake('project', parts[i]);
    return parts.join('/');
  }
  function aliasDir(d) {
    if (!X.on || !d) return d;
    return String(d).split('/').map((x) => (x ? fake('project', x) : '')).join('/');
  }
  function tildify(p) {
    const s = String(p);
    const home = X.home;
    if (home && (s === home || s.startsWith(home + '\\') || s.startsWith(home + '/'))) return '~' + s.slice(home.length).replace(/\\/g, '/');
    return s.replace(/\\/g, '/');
  }
  /** A folder as the screens show it: ~/..., or the made-up one in streamer mode. */
  const folder = (p) => (X.on ? (p ? '~/code/' + fake('project', lastPart(p)) : p) : tildify(p));
  const projectName = (p) => (X.on ? fake('project', lastPart(p)) : lastPart(p));

  // ---------- small values ----------
  function hash(s) {
    let h = 2166136261;
    const b = new TextEncoder().encode(String(s));
    for (const x of b) h = Math.imul(h ^ x, 16777619);
    return h >>> 0;
  }
  const initials = (name, max = 2) => {
    const w = String(name || '').trim().split(/\s+/).filter(Boolean);
    const s = w.slice(0, max).map((x) => [...x][0]).join('');
    return (s || '?').toLocaleUpperCase(locale());
  };
  const locale = () => (window.I18N && window.I18N.locale) || document.documentElement.lang || 'en';
  const upper = (s) => String(s).toLocaleUpperCase(locale());
  const tag = (n) => (n == null ? '' : '#' + String(n).padStart(4, '0'));
  const PAIRS = [[12, 3], [13, 5], [11, 3], [10, 2], [7, 6], [13, 9], [15, 7], [7, 12], [11, 6], [13, 14], [14, 12], [10, 3]];
  const colorsOf = (id) => (isBot(id) ? [14, 6] : PAIRS[hash(id) % PAIRS.length]);
  const letter = (title) => {
    const f = [...String(title || '').trim()][0];
    return f ? upper(f) : '?';
  };
  const variantOf = (id) => hash(id) % 5;

  /** The people's photos come only from the app's own places: https, or the staging API's plain http on this PC. */
  function photoOk(u) {
    if (typeof u !== 'string' || !u) return false;
    try {
      const x = new URL(u);
      if (x.username || x.password) return false;
      if (x.protocol === 'https:') return true;
      return x.protocol === 'http:' && (x.hostname === '127.0.0.1' || x.hostname === 'localhost');
    } catch {
      return false;
    }
  }

  // ---------- atoms (the mock's) ----------
  /** A person: their photo, initials only without one; the robot for Orbit Bot. `cls`: me | pend. */
  function av(p, s = 2, cls = '', badge = '') {
    p = p || { id: '?', name: '?' };
    const [c1, c2] = colorsOf(p.id || '?');
    const ini = isBot(p.id) ? ic('bot') : esc(s <= 1.5 ? initials(p.name, 1) : initials(p.name));
    const photo = photoOk(p.avatar) ? `<img src="${esc(p.avatar)}" alt="" draggable="false" referrerpolicy="no-referrer" data-fb="1">` : '';
    return `<span class="ev-av ${cls}" style="--s:${s}rem;--c1:var(--a${c1});--c2:var(--a${c2})" role="img" aria-label="${esc(p.name)}">${photo ? '' : ini}${photo}${badge}</span>`;
  }
  // A photo that doesn't load falls back to the initials.
  document.addEventListener('error', (e) => {
    const im = e.target;
    if (!im || im.tagName !== 'IMG' || !im.dataset.fb) return;
    const host = im.parentElement;
    const name = host && host.getAttribute('aria-label');
    im.remove();
    if (host && !host.textContent.trim() && !host.querySelector('svg')) host.insertAdjacentHTML('afterbegin', esc(initials(name || '?')));
  }, true);

  const faces = (list, max = 3, s = 1.375) =>
    `<span class="ev-faces">${list.slice(0, max).map((p) => av(p, s)).join('')}${list.length > max ? `<span class="more" style="--s:${s}rem">${esc(E('kit.faces.plus', { count: list.length - max }))}</span>` : ''}</span>`;
  const tile = (title, id, s = 2.5, cls = '') => {
    const v = id ? variantOf(id) : 0;
    return `<span class="ev-pt ${v ? 'v' + (v + 1) : ''} ${cls}" style="--s:${s}rem" aria-hidden="true">${esc(letter(title))}</span>`;
  };
  const pathHTML = (p) => {
    p = aliasPath(p);
    const i = p.lastIndexOf('/');
    return i < 0 ? `<span class="ev-path">${esc(p)}</span>` : `<span class="ev-path"><span class="dir">${esc(p.slice(0, i + 1))}</span>${esc(p.slice(i + 1))}</span>`;
  };
  const pill = (k, icon, t) => `<span class="ev-pill ${k}">${icon ? ic(icon) : ''}${esc(t)}</span>`;
  const ROLE = { owner: ['own', 'crown'], admin: ['adm', 'shield'], member: ['', 'person'], invited: ['wait', 'clock'] };
  const roleTitle = (r) => E('kit.role.' + r);
  const rolePill = (r) => pill(ROLE[r][0], ROLE[r][1], roleTitle(r));
  const STATUS = { ok: ['ok', 'check'], warn: ['warn', 'warn'], off: ['off', 'link-off'], syncing: ['ok syncing', 'sync'], bad: ['bad', 'wifi-off'] };
  const statusPill = (k, t) => pill(STATUS[k][0], STATUS[k][1], t);
  const varTag = (n, danger) => `<span class="ev-var"${danger ? ' style="background:rgba(var(--red-rgb),.14);color:var(--red-soft)"' : ''}>${esc(aliasName(n))}</span>`;
  const note = (text) => `<p class="ev-note">${ic('info')}${esc(text)}</p>`;
  const cb = () => `<span class="ev-cb">${ic('check')}</span>`;
  const spin = () => '<span class="ev-spin"></span>';

  /** A localized line with `{mark}` places filled with ready markup (the rest escaped). */
  function splice(raw, runs) {
    let out = '';
    let rest = String(raw);
    while (rest) {
      let at = -1;
      let key = null;
      for (const k of Object.keys(runs)) {
        const i = rest.indexOf(k);
        if (i >= 0 && (at < 0 || i < at)) { at = i; key = k; }
      }
      if (key === null) { out += esc(rest); break; }
      out += esc(rest.slice(0, at)) + runs[key];
      rest = rest.slice(at + key.length);
    }
    return out;
  }
  /** "**2** files": the number stressed, the rest as it comes. */
  function stress(words, part) {
    const s = String(words);
    const p = String(part);
    const i = p ? s.indexOf(p) : -1;
    return i < 0 ? esc(s) : esc(s.slice(0, i)) + `<b>${esc(p)}</b>` + esc(s.slice(i + p.length));
  }

  /** A button. kind: '' | pri | dgr | solid (dgr solid) | ghost | red (ghost red). size: lg | sm | xs. */
  function btn(label, { kind = '', size = '', icon = '', act = '', data = {}, disabled = false, kbd = '', title = '', id = '', aria = '' } = {}) {
    const d = Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
    const cls = ['ev-btn', size, ...String(kind).split(' ').filter(Boolean)].filter(Boolean).join(' ');
    return `<button type="button" class="${cls}"${act ? ` data-act="${esc(act)}"` : ''}${d}${id ? ` id="${esc(id)}"` : ''}${disabled ? ' disabled' : ''}${title ? ` title="${esc(title)}"` : ''}${aria ? ` aria-label="${esc(aria)}"` : ''}>${icon ? ic(icon) : ''}${esc(label)}${kbd ? ` <span class="kbd">${esc(kbd)}</span>` : ''}</button>`;
  }
  const iconBtn = (icon, { act = '', data = {}, label = '', size = 'sm', expanded = null, id = '' } = {}) => {
    const d = Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
    return `<button type="button" class="ev-btn icon ${size}" ${act ? `data-act="${esc(act)}"` : ''}${d} aria-label="${esc(label)}" title="${esc(label)}" aria-haspopup="menu"${expanded != null ? ` aria-expanded="${expanded}"` : ''}${id ? ` id="${esc(id)}"` : ''}>${ic(icon)}</button>`;
  };

  /** The segmented control (`.ev-seg`): items [[id, label, count?, dot?]]; the thumb slides. */
  function seg(items, current, { act = 'seg', sm = false, label = '' } = {}) {
    const i = Math.max(0, items.findIndex((x) => x[0] === current));
    return `<div class="ev-seg ${sm ? 'sm' : ''}" role="radiogroup" style="--i:${i};--n:${items.length}"${label ? ` aria-label="${esc(label)}"` : ''}><span class="th"></span>${items.map(([id, t, n, dot], k) =>
      `<button type="button" role="radio" aria-checked="${k === i}" data-act="${esc(act)}" data-v="${esc(id)}">${esc(t)}${n != null ? ` <span class="n">${n}</span>` : ''}${dot ? '<span class="dot"></span>' : ''}</button>`).join('')}</div>`;
  }

  /** An inline confirm (`.ev-confirm`): opens under its row, Esc closes it. `tone`: '' (danger) | accent. */
  function confirm({ open, icon = 'person-minus', title, text, ok, busyText = '', busy = false, error = '', tone = '', act = 'confirm', data = {} }) {
    const accent = tone === 'accent';
    const kind = accent ? 'pri' : 'dgr solid';
    const okBtn = busy
      ? `<button type="button" class="ev-btn sm ${kind}" disabled>${spin()}${esc(busyText || ok)}</button>`
      : btn(ok, { size: 'sm', kind, act, data });
    return `<div class="ev-confirm ${open ? 'open' : ''}"><div><div class="in" role="alertdialog" aria-label="${esc(title)}"${accent ? ' style="background:rgba(var(--accent-rgb),.08);box-shadow:inset 0 0 0 1px rgba(var(--accent-rgb),.3);border-radius:.75rem"' : ''}>
      <span class="ico"${accent ? ' style="background:rgba(var(--accent-rgb),.16);color:var(--accent-soft)"' : ''}>${ic(icon)}</span>
      <div><b>${esc(title)}</b><p>${esc(text)}</p>${error ? `<p style="color:var(--red-soft);margin-top:.25rem">${ic('warn')} ${esc(error)}</p>` : ''}</div>
      <div class="btns">${btn(E('kit.cancel'), { size: 'sm', act: 'cancel', data, disabled: busy })}${okBtn}</div></div></div></div>`;
  }

  /** The orbit: the project tile in the middle, its people on the ring (invited ones dashed). */
  function orbit({ title = '', id = '', people = [], pending = [], w = 11, ember = false, lit = false, land = false, stamp = false, empty = false } = {}) {
    const all = [...people.map((p) => [p, false]), ...pending.map((p) => [p, true])];
    const n = all.length;
    const seats = all.map(([p, pend], k) => {
      const a = ((-90 + (360 / Math.max(n, 1)) * k) * Math.PI) / 180;
      const x = 50 + 44.3 * Math.cos(a);
      const y = 50 + 37.5 * Math.sin(a);
      const s = w * (n > 6 ? 0.15 : 0.17);
      return `<span class="seat ${land ? 'ev-land' : ''}" style="left:${x}%;top:${y}%;${land ? `animation-delay:${0.25 + k * 0.07}s` : ''}">${av(p, s, pend ? 'pend' : '')}</span>`;
    }).join('');
    const path = 'M 10 56 A 78 42 0 1 1 166 56 A 78 42 0 1 1 10 56';
    return `<div class="ev-orb ${lit ? 'lit' : ''}" style="--w:${w}rem" aria-hidden="true">
      <svg viewBox="0 0 176 112"><defs><radialGradient id="evBloom"><stop offset="0" stop-color="rgb(var(--accent-rgb))" stop-opacity=".32"/><stop offset="1" stop-color="rgb(var(--accent-rgb))" stop-opacity="0"/></radialGradient></defs>
        <ellipse class="bloom" cx="88" cy="56" rx="60" ry="44"/><ellipse class="ring2" cx="88" cy="56" rx="86" ry="51"/><ellipse class="ring" cx="88" cy="56" rx="78" ry="42"/></svg>
      ${empty ? `<span class="ev-pt" style="--s:${w * 0.22}rem;opacity:.9">${ic('doc')}</span>` : tile(title, id, w * 0.25, land ? 'ev-land' : '')}
      <svg viewBox="0 0 176 112" class="front" style="z-index:2"><path class="ring" d="M 10 56 A 78 42 0 0 0 166 56"/>
        ${ember ? `<circle class="ember" r="2.6"><animateMotion dur="${ember === 'fast' ? '1.4s' : '9s'}" repeatCount="indefinite" path="${path}"/></circle>` : ''}</svg>
      ${seats}${stamp ? `<span class="stamp ev-land" style="animation-delay:.55s">${ic('check')}</span>` : ''}</div>`;
  }

  /** The sender, an arc to the project, the project still dashed (`.ev-hand`). */
  const hand = (from, title, id, s = 3.5) =>
    `<div class="ev-hand" aria-hidden="true">${av(from, s)}<svg class="arc" viewBox="0 0 72 40"><path d="M4 30 C 20 4, 52 4, 68 30"/><path d="M62 24l6 6-8 2" style="stroke-dasharray:none;animation:none"/></svg>${tile(title, id, s, 'wait')}</div>`;

  /** A friends grid, every one visible (`.ev-grid`); `tip`: the full name as the tooltip. */
  function friendGrid(people, checked, { already = new Set(), columns = 4, act = 'pick' } = {}) {
    return `<div class="ev-grid" style="grid-template-columns:repeat(${columns},minmax(0,1fr))" role="group">${people.map((p) => {
      const on = checked.has(p.id) || already.has(p.id);
      const full = [p.name, tag(p.tag)].filter(Boolean).join(' ');
      return `<button type="button" class="ev-ft ${already.has(p.id) ? 'in' : ''}" role="checkbox" aria-checked="${on}" aria-label="${esc(full)}" title="${esc(p.name)}" data-act="${act}" data-id="${esc(p.id)}"${already.has(p.id) ? ' disabled' : ''}>${av(p, 2)}<span style="min-width:0"><span class="nm">${esc(p.name)}</span><span class="tg">${esc(tag(p.tag))}</span></span>${cb()}</button>`;
    }).join('')}</div>`;
  }

  // ---------- times ----------
  function parseDate(s) {
    if (!s) return null;
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  function ago(d) {
    const sec = Math.round((Math.min(d.getTime(), Date.now()) - Date.now()) / 1000);
    const f = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
    const units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
    for (const [u, s] of units) if (Math.abs(sec) >= s) return f.format(Math.round(sec / s), u);
    return f.format(0, 'second');
  }
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const isToday = (d) => sameDay(d, new Date());
  const isYesterday = (d) => sameDay(d, new Date(Date.now() - 86400000));
  const clock = (d) => new Intl.DateTimeFormat(locale(), { timeStyle: 'short' }).format(d);
  const clockFull = (d) => new Intl.DateTimeFormat(locale(), { dateStyle: 'long', timeStyle: 'medium' }).format(d);
  const dayLong = (d) => new Intl.DateTimeFormat(locale(), { dateStyle: 'long' }).format(d);
  const dayShort = (d) => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long' }).format(d);
  const list = (xs) => {
    try { return new Intl.ListFormat(locale(), { style: 'long', type: 'conjunction' }).format(xs); } catch { return xs.join(', '); }
  };

  // ---------- menus (one action list feeds the "..." button and the right-click) ----------
  let openMenu = null;
  function closeMenu() {
    if (!openMenu) return;
    const { el, anchor, onKey, onDown } = openMenu;
    openMenu = null;
    el.remove();
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('blur', closeMenu);
    if (anchor && anchor.setAttribute) anchor.setAttribute('aria-expanded', 'false');
  }
  /** actions: [{ id, title, danger, run }] or '-'. `at`: the button's element or { x, y }. */
  function popMenu(actions, at) {
    closeMenu();
    const items = actions.filter(Boolean);
    if (!items.length) return;
    const el = document.createElement('div');
    el.className = 'ev-menu';
    el.setAttribute('role', 'menu');
    el.innerHTML = items.map((it, k) => (it === '-' ? '<hr>' : `<button type="button" role="menuitem" data-k="${k}" class="${it.danger ? 'red' : ''}">${esc(it.title)}</button>`)).join('');
    el.style.position = 'fixed';
    el.style.visibility = 'hidden';
    document.body.appendChild(el);
    const r = el.getBoundingClientRect();
    let x;
    let y;
    let anchor = null;
    if (at && at.getBoundingClientRect) {
      anchor = at;
      const b = at.getBoundingClientRect();
      x = b.right - r.width;
      y = b.bottom + 6;
      at.setAttribute('aria-expanded', 'true');
    } else {
      x = at.x;
      y = at.y;
    }
    x = Math.max(8, Math.min(x, innerWidth - r.width - 8));
    y = Math.max(8, Math.min(y, innerHeight - r.height - 8));
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    el.style.visibility = '';
    const btns = [...el.querySelectorAll('button')];
    let cur = -1;
    const mark = (n) => { btns.forEach((b, i) => b.classList.toggle('hov', i === n)); cur = n; };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); if (anchor && anchor.focus) anchor.focus(); }
      // The menu's keys are its own: the page under it (the hub's list) doesn't move or act on them too.
      else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); mark((cur + 1) % btns.length); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); mark((cur - 1 + btns.length) % btns.length); }
      else if (e.key === 'Enter' && cur >= 0) { e.preventDefault(); e.stopPropagation(); btns[cur].click(); }
    };
    const onDown = (e) => { if (!el.contains(e.target)) closeMenu(); };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', closeMenu);
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-k]');
      if (!b) return;
      const it = items[Number(b.dataset.k)];
      closeMenu();
      if (it && it.run) it.run();
    });
    openMenu = { el, anchor, onKey, onDown };
    if (btns[0]) mark(0);
  }

  /** Sets up a page: the sprite, the body class, the streamer names and the home folder. */
  function setup({ names, home }) {
    X.names = names || {};
    X.home = home || '';
  }
  function mount(cls = '') {
    document.body.classList.add('ev');
    if (cls) document.body.classList.add(cls);
    if (!document.getElementById('evSprite')) {
      const d = document.createElement('div');
      d.id = 'evSprite';
      d.innerHTML = SPRITE;
      document.body.prepend(d);
    }
    const app = document.getElementById('app');
    return app;
  }
  const win = () => window.orbEnv && window.orbEnv.win;
  /** The page's line to the main side's own work (envwindows.js): a promise of its answer, or { error } when it fails. */
  async function call(op, ...args) {
    try {
      return await window.orbEnv.win(op, ...args);
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  }
  /** The engine's actions (window.orbEnv.call): the text of an error, or null when it worked. */
  async function engine(method, ...args) {
    try {
      const r = await window.orbEnv.call(method, ...args);
      if (r && typeof r === 'object' && !Array.isArray(r) && 'error' in r && r.error) return { error: String(r.error) };
      return { value: r };
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  }
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  window.EV = {
    T, E, esc, ic, $, $$, X, fake, shown, aliasName, aliasPath, aliasDir, folder, projectName, tildify, hash, initials, upper, tag, colorsOf, letter, variantOf,
    av, faces, tile, pathHTML, pill, rolePill, roleTitle, statusPill, varTag, note, cb, spin, splice, stress, btn, iconBtn, seg, confirm, orbit, hand, friendGrid,
    parseDate, ago, isToday, isYesterday, clock, clockFull, dayLong, dayShort, list, popMenu, closeMenu, setup, mount, call, engine, reduced, win, isBot, photoOk,
    SPRITE,
  };
})();
