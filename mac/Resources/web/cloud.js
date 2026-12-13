'use strict';

// The welcome (first launch: sign in, or a hacker name), Settings, your profile, friends and messages,
// the leaderboard, the themes and the notifications (views of the activity bar, git.js), feedback and app updates. Your level and rank (xp.js) show in the top bar and on your profile. Names can repeat: the API gives every Mac a
// tag (#0427) and name + tag is unique, like Discord. Swift's Cloud talks to the API, pushes its state through
// window.__radar.cloud and answers the page through the "cloud" handler (with replies).
window.Cloud = (() => {
  // The computer and the command key, as this platform names them (the Windows app sets __platform, preload.js).
  const MACHINE = window.__platform === 'win32' ? 'PC' : 'Mac';
  const MOD = window.__platform === 'win32' ? 'Ctrl+' : '⌘';
  // A place in the app's menus, in the words the menus use (i18n/<lang>/menu.json): the Ring is in the Mac's Chat menu
  // and the Windows app's File menu (AppDelegate.swift, windows/src/main.js buildMenu).
  const menuPath = (...keys) => keys.map((k) => t(k)).join(' › ');
  const RING_PATH = () => menuPath(window.__platform === 'win32' ? 'menu.title.file' : 'menu.title.chat', 'menu.shortcutsWheel');
  const call = (type, payload) => window.webkit.messageHandlers.cloud.postMessage(Object.assign({ type }, payload || {}));
  const MAX = 16;
  // An API or app error code as a friendly line: errors.<code>, else the generic one.
  const errMsg = (code) => (code && I18N.has(`errors.${code}`) ? t(`errors.${code}`, { machine: MACHINE }) : t('common.error.generic'));
  // "December 11, 2026 at 3:20 PM", or '' for no date.
  const longDate = (iso) => {
    const d = iso ? new Date(iso) : null;
    return d && !isNaN(d) ? I18N.fmtDate(d, { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  };
  // The sentence's list items and links: the translated text is escaped whole, then {name} marks become the given HTML.
  const withLinks = (key, links, params) => {
    const marks = {};
    Object.keys(links).forEach((k) => (marks[k] = `\u0001${k}\u0001`));
    let s = esc(t(key, Object.assign({}, params, marks)));
    for (const k of Object.keys(links)) s = s.split(marks[k]).join(links[k]);
    return s;
  };
  const errorText = (code, until) => {
    if (code === 'feedback_banned') {
      const d = longDate(until);
      return d ? t('errors.feedback_banned.until', { date: d }) : t('errors.feedback_banned');
    }
    return errMsg(code);
  };
  // The app moves the chat windows pinned above the dashboard out of the way while a menu is open.
  const tellModal = (open) => {
    try {
      window.webkit.messageHandlers.radar.postMessage({ type: 'modal', open });
    } catch {}
  };
  const tagText = (t) => (t ? `#${String(t).padStart(4, '0')}` : '');
  // A download arrow over a tray; while an update downloads, the arrow keeps dropping into the tray.
  // A speech bubble: the feedback window's title.
  const BUBBLE = '<svg viewBox="0 0 24 24"><path d="M5 4.5h14a2 2 0 0 1 2 2V15a2 2 0 0 1-2 2h-7.5L6.5 21v-4H5a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2z"/><circle cx="8.2" cy="10.8" r="1.1"/><circle cx="12" cy="10.8" r="1.1"/><circle cx="15.8" cy="10.8" r="1.1"/></svg>';
  const ARROW = '<svg viewBox="0 0 16 16"><path class="ar" d="M8 2.5v7.5M4.6 6.8 8 10.2l3.4-3.4"/><path d="M3 13.5h10"/></svg>';
  // Friends list: standard person and speech-bubble icons (SF Symbols person.crop.circle / bubble.left), stroked in currentColor.
  const FR_SVG = (d) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const FR_IC = {
    person: FR_SVG('<circle cx="8" cy="8" r="6.25"/><circle cx="8" cy="6.3" r="2.1"/><path d="M3.7 12.7c.9-2 2.4-2.9 4.3-2.9s3.4.9 4.3 2.9"/>'),
    bubble: FR_SVG('<path d="M3.5 2.75h9a1.75 1.75 0 0 1 1.75 1.75v5a1.75 1.75 0 0 1-1.75 1.75H7.2L4.4 13.75v-2.5h-.9A1.75 1.75 0 0 1 1.75 9.5v-5A1.75 1.75 0 0 1 3.5 2.75z"/>'),
    // The Friends screen's own: person.badge.plus, checkmark, clock, chevron.right, person.2, magnifyingglass, xmark,
    // doc.on.doc (SF Symbols' shapes).
    addp: FR_SVG('<circle cx="6.2" cy="5.4" r="2.5"/><path d="M1.6 13.6c.7-2.6 2.4-3.9 4.6-3.9 1.2 0 2.2.4 3 1.1"/><path d="M12.3 8.6v5M9.8 11.1h5"/>'),
    check: FR_SVG('<path d="M3.5 8.4l2.9 2.9 6.1-6.6"/>'),
    clock: FR_SVG('<circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.2 1.5"/>'),
    chev: FR_SVG('<path d="M6 3.5l4.5 4.5L6 12.5"/>'),
    people: FR_SVG('<circle cx="5.8" cy="5.6" r="2.3"/><path d="M1.8 13.2c.6-2.4 2.1-3.6 4-3.6s3.4 1.2 4 3.6"/><circle cx="11.2" cy="6.2" r="1.8"/><path d="M11.4 9.7c1.6.1 2.6 1.1 3 3"/>'),
    search: FR_SVG('<circle cx="7" cy="7" r="4.6"/><path d="M10.4 10.4l3.6 3.6"/>'),
    clear: FR_SVG('<path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8"/>'),
    copy: FR_SVG('<rect x="5.25" y="5.25" width="8" height="8" rx="1.6"/><path d="M10.75 5.25V3.9a1.4 1.4 0 0 0-1.4-1.4H3.9a1.4 1.4 0 0 0-1.4 1.4v5.45a1.4 1.4 0 0 0 1.4 1.4h1.35"/>'),
  };
  // The nudge's mark (messages.js GLYPH): a chat bubble with two buzz lines, before "nudged you" in a friend's row.
  const FR_NDG = '<svg class="ndg-g" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.6h6a1.6 1.6 0 0 1 1.6 1.6v4.2A1.6 1.6 0 0 1 11 11H8.2L6 12.8V11H5a1.6 1.6 0 0 1-1.6-1.6V5.2A1.6 1.6 0 0 1 5 3.6z"/><path d="M1.6 5.8c-.6 1-.6 2.6 0 3.6M14.4 5.8c.6 1 .6 2.6 0 3.6"/></svg>';

  let S = null; // latest state
  let modal = null; // 'first' | 'menu' | 'update' | 'feedback' | 'sanctions'
  let shownError = null;
  let shownNameError = null;
  let waitFor = null; // { test, then, until }: runs once a state shows the name just sent
  let feedbackDraft = ''; // the feedback window's text, kept until it's sent
  let feedbackFiles = []; // and its photos and videos, { ref, name, size, mime, kind } (the app keeps the files, by ref)
  let feedbackSending = false; // a send is under way (the window may have been closed and opened again meanwhile)
  let feedbackRepaint = null; // the open feedback window's redraw, for a send that ends after it was opened again
  // What the app does for the window beyond pick and send (FeedbackFiles.swift: paste, drop, the big view). The Windows app
  // shares this page and doesn't yet: there the files are picked only, and a click on one opens nothing.
  let fbkApp = false;
  let fbkTaking = false; // the app is looking at files dropped or pasted on the window (FeedbackFiles.swift begin)
  let feedbackUp = null; // while files go up: each one's { sent, total } and then { done }, by ref (FeedbackFiles.swift pushes it)
  let feedbackHooks = null; // the open feedback window's answers to the app: the drop overlay, dropped files, upload progress
  // Any window that takes the feedback window's place (close, an update, What's New, sign-out) lets go of it first: the app
  // stops taking drops for it and its big view's keys go.
  function leaveFeedback() {
    if (feedbackHooks) feedbackHooks.leave();
  }
  // Restrictions (the API's sanctions.ts): v1/me/sanctions, asked once signed in, every 15 minutes, when the heartbeat's
  // `suspended` changes and after an appeal. { id, scope: social | feedback | full, state: active | lifted, notice, ends_at,
  // appeal, appeals_left }; 'lifted' ones are those an accepted appeal lifted lately.
  let sx = [];
  let sxAt = 0;
  let sxSuspended = false;
  let sxOpened = false; // the window opened by itself once this launch, for a suspension
  const sxDrafts = {}; // an appeal's text by sanction id, kept until it's sent

  const root = document.createElement('div');
  root.id = 'cloudui';
  document.body.appendChild(root);
  const q = (sel) => root.querySelector(sel);
  const brand = document.querySelector('.brand');
  // The identity corner (renderId): your picture with your status, name, rank, badge and ORB. Unread messages and friend
  // requests count on the friends icon on the left edge.
  const live = document.getElementById('id-live');
  const SKELETON =
    '<button class="id-me" type="button" aria-haspopup="menu" aria-expanded="false">' +
    '<span class="id-av"><span class="id-face"></span><i class="id-st" hidden></i></span>' +
    '<span class="id-txt"><span class="id-name"><b></b><i class="id-tag"></i></span>' +
    '<span class="id-rank"><span class="id-rk"><span class="id-rn"></span><span class="id-lv"></span></span><i class="id-xp" aria-hidden="true"><i></i></i></span></span>' +
    '</button><span class="id-bdg"></span>';
  const BRAND = '<img class="id-logo" src="logo.png" alt=""><b class="id-word">ORBITERM</b>';
  const $id = (sel) => brand.querySelector(sel);

  // Your ORB in the top bar (CONTRACT v3: units of 1/10000 ORB, shown floored to 2 decimals, tabular). Social keeps it:
  // /v1/orb/me, every `orb` push, `orb_settings` for the shared numbers, and the heartbeat's copy (render()). Nothing
  // shows until the API has sent it.
  const orbNow = () => {
    const o = window.Social && Social.orb && Social.orb();
    return o && Number.isFinite(o.balance) ? o : (S && S.orb && typeof S.orb === 'object' && Number.isFinite(S.orb.balance) ? S.orb : null);
  };
  // 12.40 up to 99,999.99, then 123.45K and 1.23M so the top bar still fits.
  const orbNum = (units) => {
    const v = Math.floor(Math.max(0, Number(units) || 0) / 100) / 100;
    if (v < 1e5) return I18N.fmtNumber(v, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const [d, u] = v < 1e6 ? [1e3, 'K'] : [1e6, 'M'];
    return `${(Math.floor((v / d) * 100) / 100).toFixed(2)}${u}`;
  };
  let orbShown = null; // the balance (units) the chip last showed
  let orbAnim = 0;
  let orbPopEl = null; // the chip's popover while it's open
  let orbBeat = ''; // the heartbeat's last `orb` (Cloud.swift / the Windows app's cloud.js), as text

  function render(s) {
    if (!s) return;
    S = s;
    liveSeen(s);
    renderId(s);
    // A heartbeat brought a new `orb`: the chip and the fire buttons take it (Social skips it when a push was newer).
    const beat = s.orb && typeof s.orb === 'object' && Number.isFinite(s.orb.balance) ? JSON.stringify(s.orb) : '';
    if (beat && beat !== orbBeat) {
      orbBeat = beat;
      Social.setOrb(s.orb, true);
    }
    // The badge you display, beside your name (badges.js).
    window.Badges?.paintTop();
    if (waitFor && (Date.now() > waitFor.until || waitFor.test(s))) {
      const w = waitFor;
      waitFor = null;
      if (w.test(s)) w.then(s);
    }
    renderUpdate();
    renderUpdateModal();
    if (s.updateError && s.updateError !== shownError) {
      toast(s.updateError === 'not_writable' ? t('cloud.update.notWritable') : t('cloud.update.failed'));
    }
    shownError = s.updateError;
    // A name picked offline that the API refused once it was back.
    if (s.nameError && s.nameError !== shownNameError) {
      toast(s.nameError === 'name_full' ? t('cloud.name.fullSaved') : s.nameError === 'name_reserved' ? t('cloud.name.reservedSaved') : t('cloud.name.saveFailed'));
    }
    shownNameError = s.nameError;
    // The welcome until there's a name: a token taken to sign in with (the welcome's "begin") has none yet.
    if (s.reachable && (s.registered === false || (s.registered && !s.hackerName))) openFirst();
    else if (modal === 'first' && s.registered && s.hackerName) {
      // The welcome is over: whoever got through it agreed to the Terms by doing so (the line under its buttons).
      window.Account?.agreeTerms();
      close();
    }
    if (modal === 'menu') {
      renderInfo();
      renderActivity();
    }
    else if (shown === 'friends') meCard();
    // Friends and messages need a signed-in Mac, with its name (a suspended account gets none of them).
    if (s.registered && s.hackerName && s.reachable && !s.suspended && !Social.state()) Social.load();
    // Restrictions too while suspended: a 403 account_suspended at launch leaves `registered` unset, yet v1/me/sanctions still
    // answers (the API's routes.ts SUSPENDED_OK).
    if (s.reachable && ((s.registered && s.hackerName) || s.suspended) && (!!s.suspended !== sxSuspended || Date.now() - sxAt > 15 * 60e3)) {
      sxSuspended = !!s.suspended;
      loadSanctions();
    }
    badges();
  }

  // The top-left corner. No name yet (the welcome): the app's logo and name, still. Else built once, then updated in place:
  // a heartbeat must never rebuild the picture (it would flash) or the ORB capsule (it would cut its animation short).
  function renderId(s) {
    if (!s) return;
    if (!s.hackerName) {
      if (!$id('.id-logo')) brand.innerHTML = BRAND;
      brand.title = t('cloud.brand.profile');
      return;
    }
    brand.removeAttribute('title');
    if (!$id('.id-me')) {
      orbPopClose();
      brand.innerHTML = SKELETON;
    }
    const x = s.xp, r = Xp.rank(x ? x.level : 1);
    const A = window.Account?.state();
    // Your picture only once signed in with it, else your name's first letter on your rank's colour.
    const pic = A && A.signedIn && A.avatar;
    const letter = s.hackerName.trim().charAt(0).toUpperCase();
    const face = pic ? `pic:${pic}` : `mono:${letter}`;
    const f = $id('.id-face');
    if (f.dataset.k !== face) {
      f.dataset.k = face;
      if (pic) {
        f.innerHTML = `<img class="id-pic" alt="" src="${esc(pic)}">`;
        // A picture that can't load (offline, gone): the letter again.
        f.firstChild.onerror = () => {
          f.dataset.k = `mono:${letter}`;
          f.innerHTML = `<b class="id-mono" aria-hidden="true">${esc(letter)}</b>`;
        };
      } else f.innerHTML = `<b class="id-mono" aria-hidden="true">${esc(letter)}</b>`;
    }
    $id('.id-av').style.setProperty('--rc', r.color);
    $id('.id-rank').style.setProperty('--rc', r.color);
    $id('.id-name b').textContent = s.hackerName;
    $id('.id-tag').textContent = tagText(s.tag);
    $id('.id-rn').textContent = x ? `${r.name} · ` : '';
    $id('.id-lv').textContent = x ? t('cloud.id.lv', { level: x.level }) : '';
    const bar = $id('.id-xp');
    bar.hidden = !x;
    if (x) bar.firstChild.style.width = `${Xp.pct(x).toFixed(1)}%`;
    paintStatus();
    ensureOrb();
    paintSanctions();
  }

  // Your status, cut into the picture's corner (the same classes the dot has everywhere: p-online, p-idle, p-dnd,
  // p-invisible; p-offline = this app can't reach the server). Not known yet: no dot and no hole, never green by default.
  function paintStatus() {
    const me = $id('.id-me');
    if (!me || !S) return;
    const st = S.reachable === false ? 'offline' : (Social.state()?.me?.status || '');
    const dot = $id('.id-st'), av = $id('.id-av');
    dot.hidden = !st;
    dot.className = `id-st${st ? ` p-${st}` : ''}`;
    av.classList.toggle('has-st', !!st);
    const word = st === 'offline' ? t('cloud.status.offline') : st && Social.PRESENCE[st] ? Social.PRESENCE[st].label : st;
    const x = S.xp, r = Xp.rank(x ? x.level : 1);
    const xpTip = !x ? '' : x.to ? `${Xp.num(x.xp - x.from)} / ${Xp.num(x.to - x.from)} XP` : `${Xp.num(x.xp)} XP`;
    const xpSay = !x ? '' : x.to ? t('cloud.xp.of', { a: Xp.num(x.xp - x.from), b: Xp.num(x.to - x.from) }) : t('cloud.xp.n', { n: Xp.num(x.xp) });
    me.title = `${t('cloud.me.menu')}${word ? ` · ${word}` : ''}${x ? ` · ${t('cloud.me.levelLine', { level: x.level, rank: r.name, xp: xpTip, today: Xp.dur(x.today) })}` : ''}`;
    me.setAttribute('aria-label', `${S.hackerName}${tagText(S.tag)}${word ? `, ${word}` : ''}.${x ? ` ${t('cloud.me.levelAria', { level: x.level, rank: r.name, xp: xpSay })}` : ''} ${t('cloud.me.menu')}`);
  }

  // Your ORB capsule: added once the balance is known, after the badge slot, and never removed (the economy can be off
  // on a server: then it never appears). No placeholder. paintOrb keeps its number.
  function ensureOrb() {
    const o = orbNow();
    if (!o || $id('.orb-chip') || !$id('.id-bdg')) return;
    orbShown = o.balance;
    $id('.id-bdg').insertAdjacentHTML(
      'afterend',
      `<button class="orb-chip" type="button" aria-haspopup="dialog" aria-expanded="${orbPopEl ? 'true' : 'false'}" aria-label="${esc(t('cloud.orb.aria', { amount: Social.orbText(o.balance) }))}" title="${esc(t('cloud.orb.title'))}">` +
        `<img src="orb.png" alt=""><span class="orb-v"><span class="orb-n">${orbNum(o.balance)}</span><i class="orb-tick" aria-hidden="true"></i></span></button>`,
    );
  }

  // How much of the update has downloaded, " 42%" (nothing when it isn't downloading).
  const pct = () => (S.updateProgress == null ? '' : ` ${I18N.fmtNumber((Math.round(S.updateProgress * 100)) / 100, { style: 'percent' })}`);
  function renderUpdate() {
    const b = $('update');
    const busy = !!S.updating;
    b.hidden = !(S.update || busy);
    b.disabled = busy;
    b.classList.toggle('busy', busy);
    // A day after a newer version came out, an older one earns no XP (the API): the button says so.
    b.classList.toggle('paused', !busy && !!S.xpPaused);
    // Short label so the top bar fits; the version and progress are in the tooltip and in settings.
    setHTML(b, `${ARROW}<span>${esc(busy ? `${t('cloud.update.updating')}${pct() || '…'}` : S.xpPaused ? t('cloud.update.btnPaused') : t('cloud.update.btn'))}</span>`);
    b.title = busy
      ? S.updating + pct()
      : S.update
        ? S.xpPaused
          ? t('cloud.update.tipPaused', { version: S.update.version })
          : S.updateReady
            ? t('cloud.update.tipReady', { version: S.update.version })
            : t('cloud.update.tipOut', { version: S.update.version })
        : '';
  }

  async function update() {
    if (!S || !S.update || S.updating) return;
    const r = await call('update').catch(() => ({ error: 'offline' }));
    if (r && r.error) toast(errorText(r.error));
  }

  // ---------- what's new, then install ----------
  // The top bar's update button, the settings row and the "update available" notice open this first: the new version
  // and what changed in it (the release notes, a line each), so nobody restarts the app without knowing why.
  // On the Mac, only its own lines (whatsnew.js).
  const noteLines = (notes) =>
    window.WhatsNew?.on ? WhatsNew.lines(notes) : String(notes || '')
      .split(/\n+/)
      .map((l) => l.replace(/^\s*[-•*]\s*/, '').trim())
      .filter(Boolean);
  // Release notes and the developer's notifications, escaped, with their links and GitHub names marked: a link opens in
  // the browser (the app sends every web link the page follows there, Mac and Windows), @name is that GitHub user and
  // opens their profile.
  function richText(text) {
    const s = String(text ?? '');
    const re = /(https?:\/\/[^\s<>"'`]+)|(^|[^\w@./-])@([A-Za-z0-9](?:-?[A-Za-z0-9]){0,38})(?![\w-])/g;
    let out = '', last = 0, m;
    while ((m = re.exec(s))) {
      if (m[1]) {
        // The sentence's punctuation isn't part of the link, nor a ")" opened before it.
        let url = m[1];
        for (;;) {
          if (/[.,;:!?'"\]]$/.test(url)) url = url.slice(0, -1);
          else if (url.endsWith(')') && url.split('(').length < url.split(')').length) url = url.slice(0, -1);
          else break;
        }
        try { new URL(url); } catch { continue; }
        out += esc(s.slice(last, m.index)) + `<a class="rt-link" href="${esc(url)}" title="${esc(url)}">${esc(url)}</a>`;
        last = re.lastIndex = m.index + url.length;
      } else {
        const name = m[3];
        out += esc(s.slice(last, m.index) + m[2]) +
          `<a class="rt-user" href="https://github.com/${name}" title="github.com/${name}">@${name}</a>`;
        last = re.lastIndex;
      }
    }
    return out + esc(s.slice(last));
  }
  function openUpdate() {
    if (!S || !S.update || modal === 'first' || modal === 'update') return;
    const u = S.update, lines = noteLines(u.notes);
    leaveFeedback();
    modal = 'update';
    tellModal(true);
    root.className = 'on';
    root.innerHTML = `
      <div class="pk hk upd crt-on">
        <div class="pk-border"></div>
        <div class="pk-title"><img class="hk-logo" src="logo.png" alt=""><b>${esc(t('cloud.update.title'))}</b><span class="for">${esc(S.version || '?')} → ${esc(u.version)}</span></div>
        <div class="hk-body">
          <div class="hk-h">${esc(t('cloud.update.whatsNew', { version: u.version }))}</div>
          <ul class="up-notes">${(lines.length ? lines : [t('cloud.update.fixes')]).map((l) => `<li>${richText(l)}</li>`).join('')}</ul>
          <div class="up-bar" hidden><i></i></div>
          <p class="hk-status up-status"></p>
        </div>
        <div class="pk-foot"><span class="pk-sel note">${esc(t('cloud.update.restartNote'))}</span><button class="pk-cancel">${esc(t('cloud.update.later'))}</button><button class="pk-ok up-go">${esc(t('cloud.update.now'))}</button></div>
      </div>`;
    q('.pk-cancel').onclick = close;
    q('.up-go').onclick = update;
    root.onmousedown = (e) => {
      if (e.target === root && !S.updating) close();
    };
    renderUpdateModal();
  }
  // While it downloads and installs: the progress, and no way out (the app restarts at the end).
  function renderUpdateModal() {
    if (modal !== 'update') return;
    const busy = !!S.updating;
    if (!busy && !S.update) return close();
    const go = q('.up-go'), st = q('.up-status');
    go.disabled = q('.pk-cancel').disabled = busy;
    go.textContent = busy ? t('cloud.update.updatingDots') : t('cloud.update.now');
    st.className = `hk-status up-status${busy ? ' ok' : ''}`;
    st.textContent = busy ? S.updating + pct() : '';
    // The download as a bar, so a long one never looks frozen.
    const bar = q('.up-bar');
    bar.hidden = !(busy && S.updateProgress != null);
    bar.firstElementChild.style.width = `${Math.round((S.updateProgress || 0) * 100)}%`;
  }

  // ---------- what's new, after the update; tips (whatsnew.js) ----------
  // The same window read back, with one button: the notes of the version you're on (Help → What's New, the "updated"
  // note in the corner, Settings' version row) or of an older one (the notifications). What you voted for on the
  // Roadmap comes first and is marked, then the highlights; the rest behind "all changes". Opened from Settings, ok goes
  // back there.
  let wnUnread = false; // the notes of the version that came by itself, not opened yet (the app keeps it, until then)
  let wnBack = null; // the Settings category it came from
  const current = (list) => WhatsNew.find(list, S && S.version, S && S.build);
  async function openWhatsNew(version) {
    if (!S || !window.WhatsNew?.on || modal === 'first' || modal === 'update') return;
    // The version you're on even when it's older than the newest few (asked for by its build).
    const r = version ? WhatsNew.find(await WhatsNew.releases(), version) : await WhatsNew.release(S.version, S.build);
    const list = await WhatsNew.releases();
    wnList = list || wnList;
    if (!r) return toast(list ? t('cloud.whatsnew.none') : errorText('offline'));
    const items = await WhatsNew.voted(r.version).catch(() => []);
    if (modal === 'first' || modal === 'update') return;
    const { top, more } = WhatsNew.arrange(r, items);
    const li = (l, rest) =>
      `<li${rest ? ' class="wn-rest" hidden' : ''}>${richText(l.text)}${l.voted ? ` <em class="wn-voted">${esc(t('cloud.whatsnew.voted'))}</em>` : ''}</li>`;
    wnBack = modal === 'menu' ? window.Settings?.current() || 'settings' : modal === 'whatsnew' || modal === 'tips' ? wnBack : null;
    leaveFeedback();
    modal = 'whatsnew';
    tellModal(true);
    root.className = 'on';
    root.innerHTML = `
      <div class="pk hk upd crt-on">
        <div class="pk-border"></div>
        <div class="pk-title"><img class="hk-logo" src="logo.png" alt=""><b>ORBITERM</b><span class="for">${esc(r.version)}</span></div>
        <div class="hk-body">
          <div class="hk-h">${esc(t('cloud.update.whatsNew', { version: r.version }))}</div>
          <ul class="up-notes">${(top.length ? top : [{ text: t('cloud.update.fixes') }]).map((l) => li(l)).join('')}${more.map((l) => li(l, true)).join('')}</ul>
          ${more.length ? `<button type="button" class="wn-more">${esc(t('cloud.whatsnew.all', { count: top.length + more.length }))}</button>` : ''}
        </div>
        <div class="pk-foot"><span class="pk-sel note" title="${esc(I18N.fmtDate(new Date(r.publishedAt), { dateStyle: 'medium', timeStyle: 'short' }))}">${esc(t('cloud.whatsnew.cameOut', { when: ago(r.publishedAt) }))}</span><button class="pk-ok wn-ok">${esc(t('common.ok'))}</button></div>
      </div>`;
    const all = q('.wn-more');
    if (all) {
      all.onclick = () => {
        root.querySelectorAll('.wn-rest').forEach((el) => (el.hidden = false));
        all.remove();
      };
    }
    q('.wn-ok').onclick = closeWhatsNew;
    root.onmousedown = (e) => {
      if (e.target === root) closeWhatsNew();
    };
    // Opened: the version that came by itself stops counting in the notifications.
    if (wnUnread && (!version || r === current(list))) {
      wnUnread = false;
      window.webkit.messageHandlers.radar.postMessage({ type: 'whatsNewRead' });
      badges();
      if (shown === 'notifications') renderNotes();
    }
  }
  // Help → Tips: the features few people find, a sentence each, with the keys as they're set now.
  async function openTips() {
    if (!S || !window.WhatsNew?.on || modal === 'first' || modal === 'update') return;
    const keyOf = await WhatsNew.keys();
    if (modal === 'first' || modal === 'update') return;
    wnBack = modal === 'menu' ? window.Settings?.current() || 'settings' : modal === 'whatsnew' || modal === 'tips' ? wnBack : null;
    leaveFeedback();
    modal = 'tips';
    tellModal(true);
    root.className = 'on';
    root.innerHTML = `
      <div class="pk hk upd crt-on">
        <div class="pk-border"></div>
        <div class="pk-title"><img class="hk-logo" src="logo.png" alt=""><b>${esc(t('cloud.tips.title'))}</b></div>
        <div class="hk-body">
          <div class="hk-h">${esc(t('cloud.tips.head'))}</div>
          <ul class="up-notes">${WhatsNew.tips(keyOf).map((t) => `<li><b>${esc(t.title)}</b> · ${esc(t.text)}</li>`).join('')}</ul>
        </div>
        <div class="pk-foot"><span class="pk-sel note">${esc(t('cloud.tips.foot'))}</span><button class="pk-ok wn-ok">${esc(t('common.ok'))}</button></div>
      </div>`;
    q('.wn-ok').onclick = closeWhatsNew;
    root.onmousedown = (e) => {
      if (e.target === root) closeWhatsNew();
    };
  }
  function closeWhatsNew() {
    const back = wnBack;
    wnBack = null;
    close();
    if (back) openMenu(back);
  }

  // The name's state reaches the page as a push from the app, before or after the call's reply.
  function whenState(test, then) {
    if (S && test(S)) then(S);
    else waitFor = { test, then, until: Date.now() + 10_000 };
  }

  // ---------- name field: live counter, allowed characters ----------
  function nameField(box, own, onReady) {
    const $$ = (sel) => box.querySelector(sel);
    const input = $$('.hk-input'), count = $$('.hk-count'), status = $$('.hk-status'), field = $$('.hk-field'), hint = $$('.hk-hint');
    const set = (cls, msg) => {
      status.className = `hk-status ${cls}`;
      status.textContent = msg;
    };
    const nudge = () => {
      field.classList.remove('shake');
      void field.offsetWidth;
      field.classList.add('shake');
      if (hint) {
        hint.classList.add('flash');
        setTimeout(() => hint.classList.remove('flash'), 900);
      }
    };
    function check() {
      const v = input.value, name = v.trim();
      count.textContent = `${v.length}/${MAX}`;
      count.classList.toggle('full', v.length >= MAX);
      // Settings: the input is as wide as the name, so the tag sits right after it.
      input.style.setProperty('--n', v.length || input.placeholder.length);
      set('', '');
      onReady(name.length >= 2 && name !== own);
    }
    // Letters, digits, _ . - and single spaces between words (a trailing one is fine while typing; it's trimmed).
    input.addEventListener('input', () => {
      const v = input.value;
      const clean = v.replace(/[^A-Za-z0-9_. -]/g, '').replace(/ {2,}/g, ' ').replace(/^ /, '').slice(0, MAX);
      if (clean !== v) {
        const at = Math.max(0, (input.selectionStart || 0) - (v.length - clean.length));
        input.value = clean;
        input.setSelectionRange(at, at);
        nudge();
      }
      check();
    });
    check();
    setTimeout(() => {
      input.focus();
      input.select();
    }, 80);
    return { input, set, nudge };
  }

  // Sends the name; on success the new state arrives (pushed by the app) and closes the dialog.
  // Offline, the app keeps the name and sends it when the API answers again ("queued").
  function submitter(type, f, ok, done) {
    return async () => {
      if (ok.disabled) return f.nudge();
      const name = f.input.value.trim();
      ok.disabled = true;
      f.set('wait', type === 'register' ? t('cloud.name.registering') : t('cloud.name.saving'));
      const r = await call(type, { name }).catch(() => ({ error: 'offline' }));
      if (r.error) {
        f.set('bad', errorText(r.error));
        ok.disabled = r.error !== 'offline';
        return f.nudge();
      }
      if (r.queued) {
        toast(t('cloud.name.queued', { machine: MACHINE }));
        return close();
      }
      done(name);
    };
  }

  // ---------- first launch: the welcome ----------
  // One screen, three ways in, alike and none pushed: sign in with GitHub, sign in with a code sent by e-mail, or just
  // pick a hacker name and go on as a guest (this computer only; the account menu signs in later). Signing in to an
  // account you have brings back its name, XP and friends at once (a reinstall, another computer), with nothing asked.
  // A new account picks its name next, its GitHub login or its address's first half offered (editable before it's
  // saved). Signing in needs a token first: the app takes one without a name ("begin",
  // Cloud.swift), which the API keeps out of sight until there's a name. The window stays until the app has a name; a
  // restart halfway comes back to it, and to the name for an account signed in to already.
  let wel = null; // { step, email, timer, busy }: the step shown, the address a code went to, the wait for GitHub
  const welErr = (code) => (window.Account?.errText ? Account.errText(code) : errorText(code));
  const nameInput = () =>
    `<label class="hk-field"><span class="hk-prompt">$</span><input class="hk-input" maxlength="${MAX}" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="${esc(t('cloud.name.placeholder'))}"><span class="hk-count"></span></label>`;
  // Under it, who sees the name: the choice of a name is where it becomes public (GDPR art. 25), so it's said here.
  const nameHint = `<p class="hk-hint">${esc(t('cloud.name.hint1', { max: MAX }))}</p>` +
    `<p class="hk-hint">${esc(t('cloud.name.hint2'))}</p>`;
  // Under the three ways in: pressing one of them is agreeing to the Terms. The Privacy Notice is only information, so
  // there's no checkbox (the Terms are recorded by the API when the welcome ends: Account.agreeTerms).
  const LEGAL = 'https://orbiterm.dev';
  const termsLine = () =>
    `<p class="hk-hint wel-terms">${withLinks('cloud.terms.line', {
      terms: `<a href="${LEGAL}/terms/" target="_blank" rel="noopener noreferrer">${esc(t('cloud.terms.terms'))}</a>`,
      privacy: `<a href="${LEGAL}/privacy/" target="_blank" rel="noopener noreferrer">${esc(t('cloud.terms.privacy'))}</a>`,
    })}</p>`;

  function openFirst() {
    if (modal === 'first') return;
    leaveFeedback();
    modal = 'first';
    tellModal(true);
    root.className = 'on first';
    root.innerHTML = `
      <div class="pk hk wel crt-on">
        <div class="pk-border"></div>
        <div class="pk-title"><img class="hk-logo" src="logo.png" alt=""><b>ORBITERM</b><span class="for">${esc(t('cloud.welcome.for'))}</span></div>
        <div class="wel-step"></div>
      </div>`;
    const box = q('.wel');
    box.addEventListener('click', welClick);
    box.addEventListener('keydown', welKey);
    // `resume`: opened with a token already (a restart halfway): the account says which step (a new account without its
    // name: the name).
    wel = { step: '', email: '', timer: 0, busy: false, resume: !!(S && S.registered) };
    welcome('pick');
    if (wel.resume) window.Account?.load();
  }

  function welSay(msg, cls = '') {
    const st = q('.wel .hk-status');
    if (!st) return;
    st.className = `hk-status ${cls}`;
    st.textContent = msg;
  }

  function welcome(step, msg = '', cls = '') {
    if (modal !== 'first' || !wel) return;
    clearInterval(wel.timer);
    wel.step = step;
    const A = window.Account?.state();
    const GH = window.Account?.GH || '';
    const back = `<button type="button" class="pk-cancel" data-w="pick">${esc(t('cloud.welcome.back'))}</button>`;
    let body = '', foot = '';
    if (step === 'pick') {
      body =
        `<p class="hk-line dim" style="--n:18;--d:0.25s"><span>&gt; ${esc(t('cloud.welcome.link'))}</span></p>` +
        `<p class="hk-line" style="--n:29;--d:0.95s"><span>&gt; ${esc(t('cloud.welcome.identify'))}</span></p>` +
        '<div class="wel-ways">' +
        `<button type="button" class="wel-way" data-w="github">${GH}<span><b>${esc(t('cloud.welcome.github'))}</b><small>${esc(t('cloud.welcome.githubSub'))}</small></span></button>` +
        `<button type="button" class="wel-way" data-w="email"><i>@</i><span><b>${esc(t('cloud.welcome.email'))}</b><small>${esc(t('cloud.welcome.emailSub'))}</small></span></button>` +
        `<button type="button" class="wel-way" data-w="name"><i>$</i><span><b>${esc(t('cloud.welcome.name'))}</b><small>${esc(t('cloud.welcome.nameSub', { machine: MACHINE }))}</small></span></button>` +
        `</div><p class="hk-status"></p><p class="hk-hint">${esc(t('cloud.welcome.haveAccount'))}</p>${termsLine()}`;
      foot = `<span class="pk-sel note">${esc(t('cloud.welcome.footPick'))}</span>`;
    } else if (step === 'name') {
      body = `<div class="hk-h">${esc(t('cloud.welcome.nameHead'))}</div>${nameInput()}<p class="hk-status"></p>${nameHint}`;
      foot = `${back}<span class="pk-sel note">${esc(t('cloud.welcome.footName', { machine: MACHINE }))}</span><button type="button" class="pk-ok" disabled>${esc(t('cloud.welcome.enter'))}</button>`;
    } else if (step === 'email') {
      body =
        `<div class="hk-h">${esc(t('cloud.welcome.emailHead'))}</div>` +
        `<label class="hk-field"><span class="hk-prompt">@</span><input class="hk-input wel-email" type="email" maxlength="254" spellcheck="false" autocomplete="email" autocapitalize="off" placeholder="${esc(t('cloud.welcome.emailPlaceholder'))}"></label>` +
        `<p class="hk-status"></p><p class="hk-hint">${esc(t('cloud.welcome.emailHint'))}</p>`;
      foot = `${back}<span class="pk-sel note"></span><button type="button" class="pk-ok" data-w="send">${esc(t('cloud.welcome.sendCode'))}</button>`;
    } else if (step === 'code') {
      body =
        `<div class="hk-h">${esc(t('cloud.welcome.codeHead'))}</div>` +
        `<p class="wel-p">${I18N.html('cloud.welcome.codeSent', { email: wel.email })}</p>` +
        `<label class="hk-field"><span class="hk-prompt">#</span><input class="hk-input wel-code" inputmode="numeric" maxlength="6" spellcheck="false" autocomplete="one-time-code" placeholder="${esc(t('cloud.welcome.codePlaceholder'))}"></label>` +
        '<p class="hk-status"></p>' +
        `<p class="hk-hint">${withLinks('cloud.welcome.noCode', {
          again: `<button type="button" class="wel-link" data-w="send">${esc(t('cloud.welcome.newCode'))}</button>`,
          other: `<button type="button" class="wel-link" data-w="email">${esc(t('cloud.welcome.otherAddress'))}</button>`,
        })}</p>`;
      foot = `${back}<span class="pk-sel note"></span><button type="button" class="pk-ok" data-w="verify">${esc(t('cloud.welcome.signIn'))}</button>`;
    } else if (step === 'github') {
      body =
        `<div class="hk-h">${esc(t('cloud.welcome.githubHead'))}</div>` +
        `<p class="wel-p">${esc(t('cloud.welcome.githubWait'))}</p>` +
        '<p class="hk-status"></p>' +
        `<p class="hk-hint">${withLinks('cloud.welcome.noTab', { again: `<button type="button" class="wel-link" data-w="github">${esc(t('cloud.welcome.openAgain'))}</button>` })}</p>`;
      foot = `${back}<span class="pk-sel note"></span>`;
    } else if (step === 'newname') {
      // Signed in to a new account: its name, the last step. GitHub's login offered; an address's other account offered
      // instead (GitHub said that address is theirs; a code to it proves it, then the two are one, account.js's hint).
      const who = A && A.github ? `${GH}<b>${esc(A.github)}</b>` : `@ <b>${esc(A && A.email)}</b>`;
      body =
        `<div class="hk-h">${esc(t('cloud.welcome.newHead'))}</div><p class="wel-p"><span class="acct-ok">${esc(t('cloud.welcome.signedIn'))}</span> ${who}</p>` +
        `<p class="wel-p">${esc(t('cloud.welcome.lastStep'))}</p>` +
        `${nameInput()}<p class="hk-status"></p>${nameHint}` +
        (A && A.emailHint
          ? `<div class="wel-other"><span>${I18N.html('cloud.welcome.hintOther', { email: A.emailHint })}</span><button type="button" class="mn-btn go" data-w="hint">${esc(t('cloud.welcome.hintGo'))}</button></div>`
          : '');
      // Back: another way in (the address of an account you already have, or just a name).
      foot = `${back}<span class="pk-sel note">${esc(t('cloud.welcome.footNew'))}</span><button type="button" class="pk-ok" disabled>${esc(t('cloud.welcome.enter'))}</button>`;
    }
    const host = q('.wel-step');
    host.innerHTML = `<div class="hk-body">${body}</div><div class="pk-foot">${foot}</div>`;
    if (msg) welSay(msg, cls);
    if (step === 'name' || step === 'newname') {
      const ok = host.querySelector('.pk-ok');
      const input = host.querySelector('.hk-input');
      // GitHub's login, or else the address's first half (the owner chose to offer it, 2026-11-14), as it fits a hacker
      // name (letters, digits, _ . - stay; 16 at most). Only offered: the field stays editable before anything is saved.
      const from = step === 'newname' && A ? A.github || String(A.email || wel.email || '').split('@')[0] : '';
      const login = from.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, MAX);
      if (login.length >= 2) input.value = login;
      const f = nameField(host, null, (ready) => (ok.disabled = !ready));
      const submit = submitter('register', f, ok, (name) =>
        whenState((s) => s.registered && s.hackerName === name, (s) => toast(t('cloud.welcome.hello', { name: `${s.hackerName}${tagText(s.tag)}` }))),
      );
      ok.onclick = submit;
      f.input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submit();
      });
    } else {
      const input = host.querySelector('.wel-email, .wel-code');
      // (Nothing focused on the three ways: none of them is the one to take.)
      if (input) {
        if (step === 'email') input.value = wel.email;
        // The sixth digit signs in (a pasted code too).
        if (step === 'code') input.addEventListener('input', () => input.value.replace(/\D/g, '').length === 6 && welVerify());
        setTimeout(() => input.focus(), 80);
      }
    }
  }

  function welClick(e) {
    const b = e.target.closest('[data-w]');
    if (!b || b.disabled || !wel) return;
    const w = b.dataset.w;
    if (w === 'pick' || w === 'name' || w === 'email') return welcome(w);
    if (w === 'github') return welGithub();
    if (w === 'send') return welSend();
    if (w === 'verify') return welVerify();
    if (w === 'hint') {
      wel.email = window.Account?.state()?.emailHint || '';
      return welSend();
    }
  }

  function welKey(e) {
    if (!wel) return;
    if (e.key === 'Escape' && ['name', 'email', 'code', 'github', 'newname'].includes(wel.step)) return welcome('pick');
    if (e.key !== 'Enter') return;
    if (e.target.closest('.wel-email')) welSend();
    if (e.target.closest('.wel-code')) welVerify();
  }

  // A token to sign in with (Cloud.begin), taken the first time a sign-in starts. Nil when it can't be had.
  async function welBegin() {
    if (S && S.registered) return true;
    const r = await call('begin').catch(() => ({ error: 'offline' }));
    if (r && r.error) {
      welSay(welErr(r.error), 'bad');
      return false;
    }
    return true;
  }

  async function welGithub() {
    welcome('github', t('cloud.welcome.opening'), 'wait');
    if (!(await welBegin())) return;
    const r = await call('social', { method: 'POST', path: 'v1/auth/github', body: {} }).catch(() => ({ error: 'offline' }));
    if (!wel || wel.step !== 'github') return;
    if (!r || r.error) return welSay(welErr(r?.error), 'bad');
    await call('openSignIn', { url: r.url }).catch(() => {});
    welSay(t('cloud.welcome.waiting'), 'wait');
    // The browser comes back to the API, not here: ask the account every 2 s (and when the app comes to the front).
    const until = Date.now() + 10 * 60_000;
    clearInterval(wel.timer);
    wel.timer = setInterval(() => {
      if (modal !== 'first' || !wel || wel.step !== 'github') return clearInterval(wel?.timer);
      if (Date.now() > until) {
        clearInterval(wel.timer);
        return welSay(t('cloud.welcome.tooLong'), 'bad');
      }
      window.Account?.load();
    }, 2000);
  }

  async function welSend() {
    const input = q('.wel-email');
    if (input) wel.email = input.value.trim();
    if (!wel.email) return welcome('email');
    if (wel.busy) return;
    wel.busy = true;
    welSay(t('cloud.welcome.sending'), 'wait');
    const ok = await welBegin();
    const r = ok ? await call('social', { method: 'POST', path: 'v1/auth/email', body: { email: wel.email } }).catch(() => ({ error: 'offline' })) : null;
    wel.busy = false;
    if (!ok) return;
    if (!r || r.error) return welSay(welErr(r?.error), 'bad');
    welcome('code', t('cloud.welcome.codeOnWay', { email: wel.email }), 'ok');
  }

  async function welVerify() {
    const input = q('.wel-code');
    const code = (input ? input.value : '').replace(/\D/g, '');
    if (code.length !== 6) return input?.focus();
    if (wel.busy) return;
    wel.busy = true;
    welSay(t('cloud.welcome.checking'), 'wait');
    const r = await call('social', { method: 'POST', path: 'v1/auth/email/verify', body: { email: wel.email, code } }).catch(() => ({ error: 'offline' }));
    wel.busy = false;
    if (!r || r.error) {
      welSay(welErr(r?.error), 'bad');
      return input?.select();
    }
    // The account says what's next (welAccount): its name and XP, or a name for a new one; a merge question if this
    // computer had its own (account.js).
    welSay(t('cloud.welcome.signedInShort'), 'ok');
    window.Account?.load();
  }

  // The account as account.js loaded it: a sign-in finished (in the browser, with a code, or before a restart).
  function welAccount() {
    if (modal !== 'first' || !wel || wel.step === 'done') return;
    const A = window.Account?.state();
    if (!A) return;
    const resume = wel.resume;
    wel.resume = false;
    // This computer had something of its own: account.js asks which name to keep (or to bring back a deleted account).
    if (A.pending) return welSay(t('cloud.welcome.oneMore'), 'wait');
    // GitHub came back without signing in (turned down, cut short, refused): why, at once, not after 10 minutes.
    if (wel.step === 'github' && A.githubFailed) {
      clearInterval(wel.timer);
      return welSay(welErr(A.githubFailed), 'bad');
    }
    if (!A.signedIn) return;
    // A new account without its name: the name, right after signing in or on coming back to it; not again after "back"
    // (another way in was asked for) until another sign-in.
    if (!A.name) return resume || wel.step === 'github' || wel.step === 'code' ? welcome('newname') : undefined;
    // An account with its name: it's back. The app takes it in (name, XP), and the window closes once it has.
    clearInterval(wel.timer);
    wel.step = 'done';
    welSay(t('cloud.welcome.backSay', { name: `${A.name}${tagText(A.tag)}` }), 'ok');
    whenState((s) => s.registered && !!s.hackerName, (s) => toast(t('cloud.welcome.back2', { name: `${s.hackerName}${tagText(s.tag)}` })));
    call('refresh').then((s) => s && render(s)).catch(() => {});
  }
  window.addEventListener('account', welAccount);
  // Back from the browser: a GitHub sign-in may be done.
  window.addEventListener('focus', () => modal === 'first' && wel && S && S.registered && window.Account?.load());

  // ---------- Settings ----------
  // One window, Settings only, as macOS System Settings: its categories down the left are the only way around it
  // (settings.js). Opened by the gear, the app menu's Settings… and the account menu. Your name#tag and status are
  // in the account menu (account.js), your profile is a page of its own (openProfile).
  // which: 'settings' or nothing (the category used last), 'keys' (Shortcuts), a category's id (that one), or
  // 'profile' (the profile page, for what still asks the menu for it).
  function openMenu(which) {
    if (!S) return;
    if (which === 'profile') {
      if (modal === 'menu') close();
      return openProfile();
    }
    const pane = which === 'keys' ? 'shortcuts' : which === 'settings' ? null : which || null;
    if (modal === 'menu') return showTab(pane);
    if (modal) return;
    modal = 'menu';
    tellModal(true);
    root.className = 'on';
    // The yellow and green lights do nothing here, so they're drawn dim (Apple HIG, Settings).
    root.innerHTML = `
      <div class="mn-wrap"><div class="pk hk menu crt-on">
        <div class="pk-border"></div>
        <div class="pk-title"><span class="lights"><i class="l-close" title="${esc(t('common.close'))}"></i><i class="l-min off" aria-hidden="true"></i><i class="l-max off" aria-hidden="true"></i></span><img class="hk-logo" src="logo.png" alt=""><b>${esc(t('cloud.settings.title'))}</b></div>
        <div class="mn-body">
          <section class="mn-page mn-settings" data-page="settings">${window.Settings.html({ max: MAX, tag: tagText(S.tag), ui: UI, savers: SAVERS, notesai: NOTESAI, archive: ARCHIVE(), trash: TRASH(), keys: KEYS })}</section>
        </div>
        <div class="pk-foot"><span class="pk-sel note">${esc(t('cloud.settings.escClose'))}</span></div>
      </div></div>`;

    // settings: its categories (settings.js). The hacker name is changed on your profile ("Edit profile", rename below).
    const settings = q('.mn-settings');
    window.Settings.mount(settings);
    settings.querySelector('.arc-open')?.addEventListener('click', openArchive);
    settings.querySelector('.trash-open')?.addEventListener('click', openTrash);

    q('.hk-sw.act').onclick = toggleActivity;
    q('.hk-sw.brd').onclick = toggleBoard;
    q('.hk-sw.tkn').onclick = () => toggleTokens('tokensName');
    q('.hk-sw.tkd').onclick = () => toggleTokens('tokensDetail');
    q('.hk-sw.tks').onclick = toggleShareTokens;
    window.Community?.mountSettings(q('.mn-settings'));
    window.Account?.mount(q('.acct-host'));
    window.Account?.mountDanger?.(q('.danger-host'));
    window.Profile?.mount(q('.prof-host'));
    // Clean Up's settings (Cleanup.swift keeps them): the line on the map, its threshold, when a chat counts as idle, and the way in.
    const cuPost = (m) => window.webkit.messageHandlers.radar.postMessage({ type: 'cleanupPrefs', ...m });
    const cuSug = q('.hk-sw.cu-sug');
    if (cuSug) cuSug.onclick = () => cuPost({ suggest: window.__cleanupPrefs ? !window.__cleanupPrefs.suggest : false });
    const cuSwap = q('.cu-swap'), cuIdle = q('.cu-idle'), cuNow = q('.cu-now');
    if (cuSwap) cuSwap.onclick = (e) => { const b = e.target.closest('button[data-v]'); if (b) cuPost({ swapGB: Number(b.dataset.v) }); };
    if (cuIdle) cuIdle.onclick = (e) => { const b = e.target.closest('button[data-v]'); if (b) cuPost({ idleHours: Number(b.dataset.v) }); };
    if (cuNow) cuNow.onclick = () => { close(); window.GitView?.view('cleanup'); };
    const pwr = q('.hk-sw.pwr-auto');
    if (pwr) pwr.onclick = () => window.webkit.messageHandlers.radar.postMessage({ type: 'powerSaveAuto', on: !window.__powerSave?.auto });
    const dcOn = q('.hk-sw.dc-on'), dcProj = q('.hk-sw.dc-proj'), dcAct = q('.hk-sw.dc-act');
    if (dcOn) dcOn.onclick = () => window.webkit.messageHandlers.radar.postMessage({ type: 'discordPresence', on: !window.__discord?.on });
    if (dcProj) dcProj.onclick = () => window.webkit.messageHandlers.radar.postMessage({ type: 'discordProject', on: !window.__discord?.project });
    if (dcAct) dcAct.onclick = () => window.webkit.messageHandlers.radar.postMessage({ type: 'discordActive', on: !window.__discord?.active });
    // Shortcuts: the list (renderKeys) and its search
    const find = q('.ks-find');
    if (find) {
      find.addEventListener('input', filterKeys);
      // Esc in a search with something typed empties it first, as macOS's search fields; then it closes Settings.
      find.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !find.value) return;
        e.stopPropagation();
        find.value = '';
        filterKeys();
      });
      renderKeys();
    }
    q('.l-close').onclick = close;
    root.onmousedown = (e) => {
      if (e.target === root) close();
    };
    showTab(pane);
    renderInfo();
    renderActivity();
    renderPower();
    renderCleanup();
    renderDiscord();
    renderSocial();
    // Whatever changed while you weren't looking (a missed live event, another device) shows when the menu opens.
    Social.load();
  }

  // ---------- feedback: its own window over the main menu, opened by the speech bubble beside it ----------
  // Goes straight to the developer with who sent it and when, no e-mail; ⌘↩ sends, esc goes back to the menu. Up to
  // 4000 characters (the API and the database hold the same limit); the count shows once it's close.
  const FEEDBACK_MAX = 4000;
  // Photos and videos go with it (araştırma/feedback-ekleri, option 1 "Tray"): each one a small picture inside the box, under
  // the words. The app picks, pastes and takes the files dropped on the window, checks each one (type, first bytes, 10 MB a
  // photo, 50 MB a video, 4 files with 1 video at most, the same picture twice), makes its small picture and does the upload;
  // the page gets what each file is under a ref and shows one large from orbiterm-fbk://file/<ref>. It never sees a path.
  const FBK_FILES = 4;
  const askApp = (type, payload) => {
    try {
      return window.webkit.messageHandlers.cloud.postMessage(Object.assign({ type }, payload)).catch(() => ({ error: 'offline' }));
    } catch {
      return Promise.resolve({ error: 'offline' });
    }
  };
  const fbkSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const fbkDur = (s) => {
    const n = Math.max(0, Math.round(s || 0));
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
  };
  // A long name loses its middle: file names differ at their end ("…19.30.12.png", "…19.31.40.png").
  const fbkMid = (name, n) => {
    const c = [...String(name || '')];
    if (c.length <= n) return c.join('');
    const tail = Math.min(c.length, Math.round(n * 0.72));
    return c.slice(0, n - 1 - tail).join('') + '…' + c.slice(-tail).join('');
  };
  const fbkType = (f) => (String(f.name).includes('.') ? String(f.name).split('.').pop().toUpperCase() : '');
  const fbkSrc = (ref) => `orbiterm-fbk://file/${encodeURIComponent(ref)}`;
  const fbkRing = (p) => `<span class="fe-ring"><svg viewBox="0 0 40 40"><circle class="bg" cx="20" cy="20" r="16"/><circle class="fg" cx="20" cy="20" r="16" stroke-dasharray="${((p / 100) * 100.5).toFixed(1)} 200"/></svg>${p}%</span>`;
  const FBK_SVG = (d, box = 16, cls = '') => `<svg class="fbk-ic${cls}" viewBox="0 0 ${box} ${box}" aria-hidden="true">${d}</svg>`;
  const FBK_IC = {
    plus: FBK_SVG('<path d="M8 3v10M3 8h10"/>'),
    x: FBK_SVG('<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>'),
    play: FBK_SVG('<path d="M5.2 3.4v9.2a.6.6 0 0 0 .9.5l7.3-4.6a.6.6 0 0 0 0-1L6.1 2.9a.6.6 0 0 0-.9.5z"/>', 16, ' fill'),
    check: FBK_SVG('<path d="M3.5 8.4l2.9 2.9 6.1-6.4"/>'),
    warn: FBK_SVG('<path d="M8 2.2 14.3 13H1.7z"/><path d="M8 6.4v3.1"/><circle class="dot" cx="8" cy="11.3" r=".55"/>'),
    same: FBK_SVG('<rect x="2.5" y="4.5" width="7.5" height="9" rx="1.4"/><path d="M6 4.5V3.6c0-.8.6-1.4 1.4-1.4h4.7c.8 0 1.4.6 1.4 1.4v6.3c0 .8-.6 1.4-1.4 1.4H10"/>'),
    drop: FBK_SVG('<path d="M12 3.5v10.5M7.8 10l4.2 4.2 4.2-4.2"/><path d="M3.5 14.5v3.2c0 1.2 1 2.3 2.3 2.3h12.4c1.3 0 2.3-1 2.3-2.3v-3.2"/>', 24),
    left: FBK_SVG('<path d="M10 3.5 5.5 8l4.5 4.5"/>'),
    right: FBK_SVG('<path d="M6 3.5 10.5 8 6 12.5"/>'),
  };
  // A file that can't go, or the API's refusal at send time, in words that name the limit (the window's status line).
  const fbkErr = (e) => {
    const key = { too_big: e.kind === 'video' ? 'videoBig' : 'imageBig', bad_type: 'badType', empty: 'badType', too_many_files: 'tooMany', day_limit: 'dayLimit', read: 'read' }[e.error];
    const msg = key ? t(`cloud.feedback.err.${key}`) : errorText(e.error, e.until);
    return e.name ? `${msg} · ${e.name}` : msg;
  };
  // A file that wasn't added (picked, pasted or dropped), as its note under the box: { same, name, why }.
  const fbkNote = (e) => {
    if (e.error === 'same_file') return { same: true, ref: e.same, name: e.name || '', why: t('cloud.feedback.why.same', { other: e.sameName || '' }) };
    let why;
    if (e.error === 'too_big') {
      const video = e.kind === 'video';
      why = e.size ? t(video ? 'cloud.feedback.why.videoBig' : 'cloud.feedback.why.imageBig', { size: fbkSize(e.size) }) : t(video ? 'cloud.feedback.err.videoBig' : 'cloud.feedback.err.imageBig');
    } else if (e.error === 'bad_type') why = t('cloud.feedback.why.badType');
    else if (e.error === 'too_many_files') why = t(e.kind === 'video' && e.videos ? 'cloud.feedback.why.oneVideo' : 'cloud.feedback.why.fourFiles');
    else if (e.error === 'read' || e.error === 'empty') why = t('cloud.feedback.err.read');
    else why = errorText(e.error, e.until);
    return { name: e.name || '', why };
  };

  // Feedback (the activity bar's foot): a window of its own that sends straight to the developer.
  function openFeedback() {
    if (modal) return;
    modal = 'feedback';
    tellModal(true);
    root.className = 'on';
    root.innerHTML = `
      <div class="pk hk fbk crt-on">
        <div class="pk-border"></div>
        <div class="pk-title"><span class="lights"><i class="l-close" title="${esc(t('common.close'))}"></i><i class="l-min"></i><i class="l-max"></i></span>${BUBBLE}<b>${esc(t('cloud.feedback.title'))}</b></div>
        <div class="hk-body">
          <div class="hk-field fbk-field fbk-box">
            <textarea class="fbk-in" maxlength="${FEEDBACK_MAX}" placeholder="${esc(t('cloud.feedback.placeholder'))}"></textarea>
            <div class="fbk-tray" role="list" aria-label="${esc(t('cloud.feedback.attached'))}"></div>
            <div class="fbk-bar"><button type="button" class="fbk-add">${FBK_IC.plus}${esc(t('cloud.feedback.attach'))}</button><span class="fbk-hint"></span><span class="fbk-count"></span></div>
          </div>
          <div class="fbk-notes"></div>
          <div class="fbk-live" aria-live="polite"></div>
        </div>
        <div class="pk-foot"><span class="fe-bar" hidden></span><span class="pk-sel hk-status fbk-status"></span><button class="pk-ok fbk-send" title="${MOD}↩" disabled>${esc(t('cloud.feedback.send'))}</button></div>
        <div class="fbk-drop" aria-hidden="true" hidden><div>${FBK_IC.drop}<b></b><span></span></div></div>
      </div>`;
    const $ = (sel) => root.querySelector(sel);
    const win = $('.fbk'), box = $('.fbk-in'), send = $('.fbk-send'), status = $('.fbk-status');
    const field = $('.fbk-box'), tray = $('.fbk-tray'), add = $('.fbk-add'), hint = $('.fbk-hint'), count = $('.fbk-count');
    const notesEl = $('.fbk-notes'), live = $('.fbk-live'), bar = $('.fe-bar'), drop = $('.fbk-drop');
    let picking = false; // the picker (or a paste) is being looked at: one at a time, so the count can't be gone around
    let notes = []; // what wasn't added, until its × or the next pick
    let same = null; // the file a "same picture" note points at: its tile has an amber ring
    const fresh = new Set(); // files just added: they come in once with a small animation
    let zoneKey = null; // what the app was last told about drops (FeedbackFiles.zone)
    let ql = null; // the big view: { ref }
    const busy = () => picking || feedbackSending || fbkTaking;
    const here = () => modal === 'feedback' && root.contains(add);
    const tell = (msg) => (live.textContent = msg);
    const say = (cls, msg) => {
      status.className = `pk-sel hk-status fbk-status ${cls}`;
      status.textContent = msg;
    };

    // The app takes files dropped on the dashboard (and ⌘V's) while this window is open, counting the ones it shows; while it is
    // busy (a pick, a send, files being looked at) the app holds a drag without taking it.
    const zone = () => {
      const on = here();
      const have = feedbackFiles.map((f) => f.ref);
      const key = on ? have.join(',') : '-';
      if (key === zoneKey) return;
      zoneKey = key;
      if (!on) drop.hidden = true;
      askApp('fbkZone', { on, have });
    };

    const tile = (f) => {
      const vid = f.kind === 'video' ? `<span class="fe-play">${FBK_IC.play}</span>${f.dur ? `<span class="fe-dur">${fbkDur(f.dur)}</span>` : ''}` : '';
      const meta = f.kind === 'video' && f.dur ? `${fbkDur(f.dur)} · ${fbkSize(f.size)}` : fbkSize(f.size);
      const pic = f.thumb ? `<img src="${esc(f.thumb)}" alt="">` : `<span class="fbk-doc">${esc(fbkType(f))}</span>`;
      return `<figure class="fbk-tile${f.ref === same ? ' same' : ''}${fresh.has(f.ref) ? ' in' : ''}" role="listitem" data-ref="${esc(f.ref)}">
        <button type="button" class="fbk-pic" aria-label="${esc(t('cloud.feedback.openAria', { name: f.name, meta }))}">${pic}${vid}<span class="fbk-mark"></span></button>
        <button type="button" class="fe-x" title="${esc(t('cloud.feedback.remove'))}" aria-label="${esc(t('cloud.feedback.removeAria', { name: f.name }))}">${FBK_IC.x}</button>
        <figcaption class="fbk-cap" title="${esc(f.name)}">${esc(fbkMid(f.name, 16))}<i>${meta}</i></figcaption></figure>`;
    };
    const paintTray = () => {
      tray.innerHTML = feedbackFiles.map(tile).join('');
      fresh.clear();
      paintMarks();
    };
    const paintNotes = () => {
      notesEl.innerHTML = notes
        .map((n, i) => {
          const who = n.name ? withLinks('cloud.feedback.notAdded', { name: `<b title="${esc(n.name)}">${esc(fbkMid(n.name, 30))}</b>` }) : '';
          return `<div class="fbk-note${n.same ? ' same' : ''}" role="${n.same ? 'status' : 'alert'}">${n.same ? FBK_IC.same : FBK_IC.warn}<span>${who}<span class="why">${esc(n.why)}</span></span><button type="button" class="nx" data-i="${i}" aria-label="${esc(t('cloud.feedback.dismiss'))}">${FBK_IC.x}</button></div>`;
        })
        .join('');
    };
    // While sending: each picture's mark (waiting, a ring with its percent, ✓, or ⚠ if it didn't make it), the bar for all.
    const paintMarks = () => {
      const up = feedbackSending && feedbackUp;
      for (const el of tray.querySelectorAll('.fbk-tile')) {
        const st = up && feedbackUp[el.dataset.ref];
        let key = '', html = '';
        if (up && !st) [key, html] = ['wait', `<span class="fe-wait">${esc(t('cloud.feedback.wait'))}</span>`];
        else if (st && st.done === true) [key, html] = ['done', `<span class="fe-done">${FBK_IC.check}</span>`];
        else if (st && st.done === false) [key, html] = ['fail', `<span class="fe-fail">${FBK_IC.warn}</span>`];
        else if (st) {
          const p = Math.min(99, Math.floor(((st.sent || 0) / Math.max(1, st.total || 1)) * 100));
          [key, html] = [`r${p}`, fbkRing(p)];
        }
        const mark = el.querySelector('.fbk-mark');
        if (mark.dataset.k !== key) {
          mark.dataset.k = key;
          mark.innerHTML = html;
        }
      }
      if (!up || !feedbackFiles.length) return (bar.hidden = true);
      const all = feedbackFiles.reduce((a, f) => a + (f.size || 0), 0) || 1;
      let sent = 0, done = 0;
      for (const f of feedbackFiles) {
        const st = feedbackUp[f.ref];
        if (!st) continue;
        if (st.done !== undefined) {
          sent += f.size || 0;
          done++;
        } else sent += Math.min(f.size || 0, st.sent || 0);
      }
      bar.hidden = false;
      bar.style.setProperty('--p', String(Math.round((sent / all) * 100)));
      status.className = 'pk-sel hk-status fbk-status wait';
      status.innerHTML = withLinks('cloud.feedback.sendingN', { done: `<b>${done}</b>` }, { n: feedbackFiles.length });
    };
    const update = () => {
      const n = box.value.length;
      send.disabled = !box.value.trim() || busy();
      if (feedbackSending) return feedbackUp ? paintMarks() : say('wait', t('cloud.feedback.sending'));
      bar.hidden = true;
      say(n >= FEEDBACK_MAX ? 'full' : '', n > FEEDBACK_MAX - 400 ? `${n} / ${FEEDBACK_MAX}` : '');
    };
    // The bar under the box (add, the hint, the count), what's pressable, and the app's drop zone.
    const refresh = () => {
      const n = feedbackFiles.length, full = n >= FBK_FILES;
      field.classList.toggle('has', n > 0);
      win.classList.toggle('sending', feedbackSending);
      add.disabled = busy() || full;
      hint.innerHTML = full
        ? esc(t('cloud.feedback.full'))
        : !fbkApp
          ? ''
          : n && feedbackFiles.some((f) => f.kind === 'video')
            ? esc(t('cloud.feedback.morePhotos', { count: FBK_FILES - n }))
            : withLinks('cloud.feedback.hint', { key: `<kbd>${esc(MOD)}V</kbd>` });
      count.className = `fbk-count${full ? ' full' : ''}`;
      count.innerHTML = n ? withLinks('cloud.feedback.count', { n: `<b>${n}</b>` }) : esc(t('cloud.feedback.upTo'));
      if (ql) {
        const rm = root.querySelector('.fbk-ql .rm');
        if (rm) rm.disabled = busy();
      }
      update();
      zone();
    };

    // A video the app couldn't read (WebM): its length from the page's own player, through the same ref address.
    const fillDur = (f) => {
      const v = document.createElement('video');
      v.preload = 'metadata';
      v.muted = true;
      const done = () => {
        v.onloadedmetadata = v.onerror = null;
        v.removeAttribute('src');
        v.load();
      };
      v.onloadedmetadata = () => {
        if (isFinite(v.duration) && v.duration > 0 && feedbackFiles.includes(f)) {
          f.dur = v.duration;
          if (!f.w && v.videoWidth) [f.w, f.h] = [v.videoWidth, v.videoHeight];
          if (here() && !ql) paintTray();
        }
        done();
      };
      v.onerror = done;
      v.src = fbkSrc(f.ref);
    };
    // The answer to a pick, a paste or a drop: the files in, and what wasn't added said under the box until the next one.
    const took = (r) => {
      // This window went while the app was looking: what it took goes to the one open now (files are the window's, not one
      // drawing's), or is let go. Taken while a send is going (a page out of step): let go too, it isn't in that send.
      const refsOf = () => (r && Array.isArray(r.files) ? r.files.map((f) => f.ref) : []);
      if (!here()) {
        if (modal === 'feedback' && feedbackHooks && feedbackHooks.added !== took) return feedbackHooks.added(r);
        if (refsOf().length) askApp('fbkDrop', { refs: refsOf() });
        return;
      }
      if (feedbackSending) {
        if (refsOf().length) askApp('fbkDrop', { refs: refsOf() });
        return refresh();
      }
      if (!r || r.busy) return refresh();
      const files = Array.isArray(r.files) ? r.files : [];
      const errs = r.error ? [r] : Array.isArray(r.errors) ? r.errors : [];
      feedbackFiles = feedbackFiles.concat(files);
      files.forEach((f) => fresh.add(f.ref));
      notes = errs.map(fbkNote);
      same = (notes.find((n) => n.same) || {}).ref || null;
      if (files.length) tell(t('cloud.feedback.say.added', { count: files.length, name: files[0].name }));
      paintTray();
      paintNotes();
      refresh();
      files.filter((f) => f.kind === 'video' && !f.dur).forEach(fillDur);
    };
    const ask = async (type) => {
      picking = true;
      refresh();
      try {
        return await askApp(type, { have: feedbackFiles.map((f) => f.ref) });
      } finally {
        picking = false;
      }
    };
    add.onclick = async () => {
      if (busy()) return;
      took(await ask('fbkPick'));
    };
    const remove = (ref, keys) => {
      if (busy()) return -1;
      const i = feedbackFiles.findIndex((f) => f.ref === ref);
      if (i < 0) return -1;
      const f = feedbackFiles[i];
      feedbackFiles = feedbackFiles.filter((x) => x.ref !== ref);
      askApp('fbkDrop', { refs: [ref] });
      if (same === ref) same = null;
      tell(t('cloud.feedback.say.removed', { name: f.name }));
      paintTray();
      refresh();
      if (keys) (tray.querySelectorAll('.fbk-pic')[Math.min(i, feedbackFiles.length - 1)] || add).focus();
      return i;
    };
    tray.onclick = (e) => {
      const el = e.target.closest('.fbk-tile');
      if (!el) return;
      if (e.target.closest('.fe-x')) return remove(el.dataset.ref);
      if (e.target.closest('.fbk-pic') && fbkApp && !feedbackSending) openQL(el.dataset.ref, e.detail === 0);
    };
    tray.onkeydown = (e) => {
      const el = e.target.closest('.fbk-pic') && e.target.closest('.fbk-tile');
      if (!el || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
      e.preventDefault();
      remove(el.dataset.ref, true);
    };
    notesEl.onclick = (e) => {
      const b = e.target.closest('.nx');
      if (!b) return;
      const [n] = notes.splice(Number(b.dataset.i), 1);
      paintNotes();
      if (n && n.same && same === n.ref) {
        same = null;
        paintTray();
      }
      (notesEl.querySelector('.nx') || box).focus();
    };

    // ---- the big view: Quick Look over the whole app; ← → go through the files, space, esc or done close it ----
    const closeQL = (back = true) => {
      if (!ql) return;
      const ref = ql.ref;
      ql = null;
      removeEventListener('keydown', qlKeys, true);
      root.querySelectorAll('.fbk-scrim, .fbk-ql').forEach((el) => el.remove());
      if (!back) return;
      const pic = [...tray.querySelectorAll('.fbk-tile')].find((el) => el.dataset.ref === ref);
      (pic ? pic.querySelector('.fbk-pic') : box).focus();
    };
    const step = (d) => {
      const n = feedbackFiles.length;
      const i = feedbackFiles.findIndex((f) => f.ref === (ql && ql.ref));
      if (n > 1 && i >= 0) openQL(feedbackFiles[(i + d + n) % n].ref, true);
    };
    const qlRemove = () => {
      if (!ql || busy()) return;
      const i = remove(ql.ref);
      if (i < 0) return;
      if (!feedbackFiles.length) return closeQL();
      openQL(feedbackFiles[Math.min(i, feedbackFiles.length - 1)].ref, true);
    };
    function qlKeys(e) {
      if (!ql || !here()) return removeEventListener('keydown', qlKeys, true);
      const k = e.key;
      const panel = root.querySelector('.fbk-ql');
      const onButton = e.target instanceof Element && e.target.closest('.fbk-ql button:not(.done)');
      const stop = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      if (k === 'ArrowLeft' || k === 'ArrowRight') {
        stop();
        step(k === 'ArrowLeft' ? -1 : 1);
      } else if (k === 'Escape' || ((k === ' ' || k === 'Enter') && !onButton)) {
        stop();
        closeQL();
      } else if ((k === 'Delete' || k === 'Backspace') && !busy()) {
        stop();
        qlRemove();
      } else if (k === 'Tab' && panel) {
        // The focus stays in the big view while it's open.
        const els = [...panel.querySelectorAll('button:not(:disabled), video')];
        const at = els.indexOf(document.activeElement);
        stop();
        els[(at + (e.shiftKey ? -1 : 1) + els.length) % els.length]?.focus();
      } else if (e.metaKey && k === 'Enter') stop();
    }
    function openQL(ref, key) {
      const i = feedbackFiles.findIndex((f) => f.ref === ref);
      if (i < 0) return;
      const again = !!ql;
      if (!again) addEventListener('keydown', qlKeys, true);
      ql = { ref };
      const f = feedbackFiles[i], n = feedbackFiles.length;
      const meta = [`<b>${esc(fbkType(f))}</b>`, f.kind === 'video' && f.dur ? fbkDur(f.dur) : '', f.w && f.h ? `${f.w} × ${f.h}` : '', fbkSize(f.size)].filter(Boolean).join(' · ');
      const media = f.kind === 'video'
        ? `<video src="${esc(fbkSrc(f.ref))}"${f.thumb ? ` poster="${esc(f.thumb)}"` : ''} controls autoplay playsinline></video>`
        : `<img src="${esc(fbkSrc(f.ref))}" alt="${esc(f.name)}">`;
      root.querySelector('.fbk-ql')?.remove();
      if (!root.querySelector('.fbk-scrim')) {
        root.insertAdjacentHTML('beforeend', '<div class="fbk-scrim"></div>');
        root.querySelector('.fbk-scrim').onclick = () => closeQL();
      }
      root.insertAdjacentHTML('beforeend', `<div class="fbk-ql${key || again ? ' key' : ''}" role="dialog" aria-modal="true" aria-label="${esc(f.name)}">
        <header><span class="nm" title="${esc(f.name)}">${esc(f.name)}</span><span class="of">${esc(t('cloud.feedback.of', { i: i + 1, n }))}</span><span class="nav"><button type="button" class="prev" aria-label="${esc(t('cloud.feedback.prev'))}"${n < 2 ? ' disabled' : ''}>${FBK_IC.left}</button><button type="button" class="next" aria-label="${esc(t('cloud.feedback.next'))}"${n < 2 ? ' disabled' : ''}>${FBK_IC.right}</button></span></header>
        <div class="view">${media}</div>
        <footer><span class="meta">${meta} &nbsp; <kbd>${esc(t('cloud.feedback.keys'))}</kbd></span><button type="button" class="rm"${busy() ? ' disabled' : ''}>${FBK_IC.x}${esc(t('cloud.feedback.remove'))}</button><button type="button" class="done">${esc(t('cloud.feedback.done'))}</button></footer>
      </div>`);
      const panel = root.querySelector('.fbk-ql');
      panel.querySelector('.prev').onclick = () => step(-1);
      panel.querySelector('.next').onclick = () => step(1);
      panel.querySelector('.rm').onclick = qlRemove;
      panel.querySelector('.done').onclick = () => closeQL();
      panel.querySelector('.done').focus();
    }

    feedbackHooks = {
      // Files dragged over the dashboard (DashboardWebView): { n, room, video } while some of them can go, null after.
      over(o) {
        if (!o || !o.n || busy()) return (drop.hidden = true);
        drop.querySelector('b').textContent = t('cloud.feedback.drop', { count: o.n });
        drop.querySelector('span').textContent = t(o.video ? 'cloud.feedback.dropFitVideo' : 'cloud.feedback.dropFit', { count: o.room });
        drop.hidden = false;
      },
      added: took,
      progress: paintMarks,
      // The app is looking at files dropped or pasted (⌘V is the app's: AppDelegate → FeedbackFiles.pasteKey): Send and Add wait.
      taking: () => refresh(),
      leave() {
        closeQL(false);
        drop.hidden = true;
        zoneKey = '-';
        askApp('fbkZone', { on: false });
        feedbackHooks = null;
      },
    };

    box.value = feedbackDraft;
    paintTray();
    paintNotes();
    refresh();
    feedbackRepaint = (msg) => {
      paintTray();
      refresh();
      if (msg) say('bad', msg);
    };
    box.addEventListener('input', () => {
      feedbackDraft = box.value;
      update();
    });
    const submit = async () => {
      const text = box.value.trim();
      if (!text || send.disabled || busy()) return;
      feedbackSending = true;
      const files = feedbackFiles.length;
      feedbackUp = files ? {} : null;
      closeQL(false);
      send.disabled = true;
      refresh();
      // Text only goes as it always did; with files the app sends the feedback, uploads each file and finishes it.
      let r;
      try {
        r = files ? await askApp('fbkSend', { body: text, refs: feedbackFiles.map((f) => f.ref) }) : await Social.feedback(text);
      } finally {
        feedbackSending = false;
        feedbackUp = null;
      }
      if (!r || r.error) {
        if (r && r.error === 'feedback_banned') loadSanctions();
        const msg = r ? (files ? fbkErr(r) : errorText(r.error, r.until)) : errorText();
        // Said in the feedback window that's open now (this one, or one opened again while it was sending).
        if (modal === 'feedback' && feedbackRepaint) feedbackRepaint(msg);
        return;
      }
      feedbackDraft = '';
      feedbackFiles = [];
      if (modal === 'feedback') close();
      toast(t(r.failed ? 'cloud.feedback.sentSome' : 'cloud.feedback.sent'));
    };
    send.onclick = submit;
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        submit();
      }
    });
    $('.l-close').onclick = close;
    root.onmousedown = (e) => {
      if (e.target === root) close();
    };
    setTimeout(() => box.focus(), 60);
  }
  // The app's side of the feedback window (FeedbackFiles.swift): the drop overlay, files dropped on it, each file's upload.
  if (window.__radar) {
    window.__radar.fbkOver = (o) => modal === 'feedback' && feedbackHooks && feedbackHooks.over(o);
    window.__radar.fbkTaking = (on) => {
      fbkTaking = !!on;
      if (modal === 'feedback' && feedbackHooks) feedbackHooks.taking();
    };
    window.__radar.fbkAdded = (r) => {
      fbkTaking = false;
      if (modal === 'feedback' && feedbackHooks) return feedbackHooks.added(r);
      if (r && Array.isArray(r.files) && r.files.length) askApp('fbkDrop', { refs: r.files.map((f) => f.ref) });
    };
    window.__radar.fbkProgress = (p) => {
      if (!feedbackUp || !p || !p.ref) return;
      const st = feedbackUp[p.ref] || (feedbackUp[p.ref] = {});
      if (typeof p.done === 'boolean') st.done = p.done;
      else if (st.done === undefined) Object.assign(st, { sent: Number(p.sent) || 0, total: Number(p.total) || 0 });
      if (modal === 'feedback' && feedbackHooks) feedbackHooks.progress();
    };
  }
  // The page loaded (again, ⌘R): the app lets go of the files a page before it held and stops taking drops. Its answer says it
  // does more than pick.
  askApp('fbkReset').then((r) => (fbkApp = !!(r && r.ok)));

  // ---------- restrictions and appeals ----------
  // A shield: the restriction window's title.
  const SHIELD = '<svg viewBox="0 0 24 24"><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z"/><path d="M12 8v5"/><circle cx="12" cy="16.2" r="0.6"/></svg>';
  const sxWhat = (scope) => ({
    full: [t('cloud.sx.full.title'), t('cloud.sx.full.what', { machine: MACHINE })],
    social: [t('cloud.sx.social.title'), t('cloud.sx.social.what')],
    feedback: [t('cloud.sx.feedback.title'), t('cloud.sx.feedback.what')],
  }[scope] || [t('cloud.sx.other.title'), '']);
  const sxErr = (code) => (I18N.has(`cloud.sx.err.${code}`) ? t(`cloud.sx.err.${code}`) : errorText(code));
  const SX_MAX = 2000;
  const SX_SEEN = 'sanctionsSeen'; // the lifted ones already shown, by id
  const sxSeen = () => {
    try {
      return JSON.parse(localStorage.getItem(SX_SEEN) || '[]');
    } catch {
      return [];
    }
  };
  const sxFresh = () => sx.filter((s) => s.state === 'lifted' && !sxSeen().includes(s.id));
  const sxActive = () => sx.filter((s) => s.state === 'active');

  async function loadSanctions() {
    sxAt = Date.now();
    const r = await call('social', { method: 'GET', path: 'v1/me/sanctions' }).catch(() => null);
    if (!r || !Array.isArray(r.sanctions)) return;
    sx = r.sanctions;
    if (modal === 'sanctions') {
      renderSanctions();
      sxMarkSeen(); // an answer that comes in while the window is open is seen there
      return;
    }
    paintSanctions();
    // A suspension opens the window by itself, once a launch: nothing online works and this says why.
    if (!sxOpened && !modal && sxActive().some((s) => s.scope === 'full')) {
      sxOpened = true;
      openSanctions();
    }
  }

  // The chip after your name: red while suspended, amber while restricted, green for an accepted appeal not yet seen.
  function paintSanctions() {
    let chip = brand.querySelector('.sx-chip');
    const active = sxActive(), fresh = sxFresh();
    if (!$id('.id-me') || (!active.length && !fresh.length)) return chip?.remove();
    if (!chip) {
      brand.insertAdjacentHTML('beforeend', '<button class="sx-chip" type="button" aria-haspopup="dialog"></button>');
      chip = brand.querySelector('.sx-chip');
    }
    const full = active.some((s) => s.scope === 'full');
    const cls = full ? 'full' : active.length ? 'on' : 'ok';
    const word = full ? t('cloud.sx.chip.full') : active.length ? t('cloud.sx.chip.on') : t('cloud.sx.chip.ok');
    if (chip.dataset.k === cls) return;
    chip.dataset.k = cls;
    chip.className = `sx-chip ${cls}`;
    chip.textContent = word;
    chip.title = active.length ? t('cloud.sx.chip.titleOn') : t('cloud.sx.chip.titleOk');
  }

  function openSanctions() {
    if (modal) return;
    modal = 'sanctions';
    tellModal(true);
    root.className = 'on';
    renderSanctions(true);
    root.onmousedown = (e) => {
      if (e.target === root) close();
    };
    sxMarkSeen();
    // The answer may have come since the last load (every 15 min): ask again; it repaints the open window.
    if (Date.now() - sxAt > 60_000) loadSanctions();
  }

  // What the window shows of an accepted appeal counts as seen: the chip goes.
  function sxMarkSeen() {
    const ids = [...new Set([...sxSeen(), ...sxFresh().map((s) => s.id)])].slice(-50);
    try {
      localStorage.setItem(SX_SEEN, JSON.stringify(ids));
    } catch {}
    paintSanctions();
  }

  function renderSanctions(first) {
    // Rebuilt after an appeal or a new answer from the API: keep what's typed.
    root.querySelectorAll('.sx-in').forEach((ta) => (sxDrafts[ta.dataset.id] = ta.value));
    const list = sx.filter((s) => s.state === 'active' || s.appeal?.state === 'accepted');
    const item = (s) => {
      const [title, what] = sxWhat(s.scope);
      const a = s.appeal;
      if (s.state === 'lifted') {
        return `<section class="sx-item ok"><h3>${esc(t('cloud.sx.lifted', { title }))}</h3>
          <p class="sx-ap ok">${esc(a.decided_at ? t('cloud.sx.acceptedOn', { date: longDate(a.decided_at) }) : t('cloud.sx.accepted'))}</p>
          ${a.reply ? `<blockquote class="sx-reply">${esc(a.reply)}</blockquote>` : ''}</section>`;
      }
      const until = s.ends_at ? esc(t('cloud.sx.until', { date: longDate(s.ends_at) })) : esc(t('cloud.sx.noEnd'));
      let ap = '';
      if (a && a.state === 'open') ap = `<p class="sx-ap wait">${esc(t('cloud.sx.appealSent', { date: longDate(a.created_at) }))}</p>`;
      else if (a && a.state === 'rejected') ap = `<p class="sx-ap bad">${esc(a.decided_at ? t('cloud.sx.rejectedOn', { date: longDate(a.decided_at) }) : t('cloud.sx.rejected'))}</p>${a.reply ? `<blockquote class="sx-reply">${esc(a.reply)}</blockquote>` : ''}`;
      else if (s.appeals_left > 0) {
        ap = `<label class="hk-field fbk-field sx-field"><textarea class="sx-in" data-id="${esc(s.id)}" maxlength="${SX_MAX}" placeholder="${esc(t('cloud.sx.placeholder'))}"></textarea></label>
          <div class="sx-row"><span class="hk-status sx-say" data-id="${esc(s.id)}"></span><button class="sx-send" type="button" data-id="${esc(s.id)}" disabled>${esc(t('cloud.sx.send'))}</button></div>`;
      }
      return `<section class="sx-item ${s.scope === 'full' ? 'full' : ''}"><h3>${esc(title)}</h3>
        <p class="sx-what">${esc(what)}</p>
        <dl><dt>${esc(t('cloud.sx.ends'))}</dt><dd>${until}</dd><dt>${esc(t('cloud.sx.reasonLabel'))}</dt><dd>${esc(s.notice || t('cloud.sx.reason'))}</dd></dl>${ap}</section>`;
    };
    const body = list.length ? list.map(item).join('') : `<p class="sx-none">${esc(t('cloud.sx.none'))}</p>`;
    if (first) {
      root.innerHTML = `
        <div class="pk hk fbk sx crt-on" role="dialog" aria-modal="true" aria-label="${esc(t('cloud.sx.aria'))}">
          <div class="pk-border"></div>
          <div class="pk-title"><span class="lights"><i class="l-close" title="${esc(t('common.close'))}"></i><i class="l-min"></i><i class="l-max"></i></span>${SHIELD}<b>${esc(t('cloud.sx.title'))}</b></div>
          <div class="hk-body sx-body"></div>
          <div class="pk-foot"><span class="pk-sel hk-status"></span><button class="pk-ok sx-ok">${esc(t('common.ok'))}</button></div>
        </div>`;
      root.querySelector('.l-close').onclick = close;
      root.querySelector('.sx-ok').onclick = close;
    }
    const box = root.querySelector('.sx-body');
    if (!box) return;
    box.innerHTML = body;
    box.querySelectorAll('.sx-in').forEach((ta) => {
      const id = ta.dataset.id;
      const send = box.querySelector(`.sx-send[data-id="${id}"]`), say = box.querySelector(`.sx-say[data-id="${id}"]`);
      const update = () => {
        sxDrafts[id] = ta.value;
        send.disabled = !ta.value.trim();
        say.className = `hk-status sx-say${ta.value.length >= SX_MAX ? ' full' : ''}`;
        say.textContent = ta.value.length > SX_MAX - 300 ? `${ta.value.length} / ${SX_MAX}` : '';
      };
      ta.value = sxDrafts[id] || '';
      update();
      ta.addEventListener('input', update);
      const submit = async () => {
        const text = ta.value.trim();
        if (!text || send.disabled) return;
        send.disabled = true;
        say.className = 'hk-status sx-say wait';
        say.textContent = t('cloud.feedback.sending');
        const r = await call('social', { method: 'POST', path: 'v1/appeals', body: { sanction_id: id, text } }).catch(() => ({ error: 'offline' }));
        if (r.error) {
          send.disabled = false;
          say.className = 'hk-status sx-say bad';
          say.textContent = sxErr(r.error);
          return;
        }
        delete sxDrafts[id];
        toast(t('cloud.sx.sentToast'));
        await loadSanctions();
      };
      send.onclick = submit;
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          submit();
        }
      });
    });
    if (first) setTimeout(() => (box.querySelector('.sx-in') || root.querySelector('.sx-ok'))?.focus(), 60);
  }

  // A friend request's refusal: the line for this place when there is one, else the general one.
  const REQUEST_ERRORS = new Proxy({}, { get: (_, code) => (typeof code === 'string' && I18N.has(`cloud.request.err.${code}`) ? t(`cloud.request.err.${code}`) : undefined) });

  // Settings in front: on `pane` when it's opened for one (not remembered: the gear and the app menu keep the one used last),
  // then the field or the category settings.js picks, once nameField has had its turn (never a hidden field).
  function showTab(pane) {
    if (pane) window.Settings?.show(pane, false);
    setTimeout(() => window.Settings?.focusTarget()?.focus(), 100);
    renderSaver();
    renderNotesAI();
    renderUI();
    window.Fonts?.mount(q('.mn-settings'));
    window.ClaudeAcct?.mountSettings(q('.mn-settings'));
  }

  // ---------- archived chats ----------
  // The chats archived from the chats list (the Mac app's Sidebar.swift keeps them) are out of it, and out of Settings
  // too: as in Claude's and ChatGPT's settings, a button there opens them in a window of their own, by folder, where a
  // chat, a whole folder or all of them come back with a click. Settings itself shows nothing of them.
  const ARCHIVE = () => !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.archive);
  const archiveCall = (msg) => window.webkit.messageHandlers.archive.postMessage(msg);
  function openArchive() {
    if (!ARCHIVE()) return;
    chatsWindow(t('cloud.archive.title'));
    renderArchive();
  }
  // The window the archived chats and the deleted ones (below) open in, one at a time.
  function chatsWindow(title) {
    let layer = document.getElementById('arcmodal');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'arcmodal';
      document.body.appendChild(layer);
      addEventListener('keydown', archiveKey, true);
    }
    layer.innerHTML =
      '<div class="pk hk arc-pk crt-on"><div class="pk-border"></div>' +
      `<div class="pk-title"><img class="hk-logo" src="logo.png" alt=""><b>${esc(title)}</b></div>` +
      '<div class="hk-body"><div class="arc"></div></div>' +
      `<div class="pk-foot"><span class="pk-sel note">${esc(t('cloud.settings.escClose'))}</span><button type="button" class="pk-cancel arc-close">${esc(t('common.close'))}</button></div></div>`;
    layer.onmousedown = (e) => e.target === layer && closeArchive();
    layer.querySelector('.arc-close').onclick = closeArchive;
  }
  function closeArchive() {
    document.getElementById('arcmodal')?.remove();
    removeEventListener('keydown', archiveKey, true);
  }
  // Esc closes this window only, Settings stays under it.
  function archiveKey(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    closeArchive();
  }
  async function renderArchive(r) {
    const box = document.querySelector('#arcmodal .arc');
    if (!box) return;
    if (!r) r = await archiveCall({ type: 'list' }).catch(() => null);
    const folders = (r && r.folders) || [];
    const total = folders.reduce((n, f) => n + f.chats.length, 0);
    box.innerHTML = !total
      ? `<p class="arc-none">${esc(t('cloud.archive.none'))}</p>`
      : `<div class="arc-head"><span>${esc(t('cloud.archive.count', { count: total }))}</span><button type="button" class="arc-btn" data-act="all">${esc(t('cloud.archive.all'))}</button></div>` +
        '<div class="arc-list">' +
        folders.map((f) =>
          `<div class="arc-folder"><div class="arc-f"><span title="${esc(f.cwd)}">${esc(f.label)}<i>${f.chats.length}</i></span>` +
          `<button type="button" class="arc-btn" data-act="folder" data-cwd="${esc(f.cwd)}">${esc(t('cloud.archive.folder'))}</button></div>` +
          f.chats.map((c) => `<div class="arc-c"><span title="${esc(c.title || '')}">${esc(c.title || t('cloud.chat.untitled'))}</span>` +
            `<button type="button" class="arc-btn" data-act="chat" data-id="${esc(c.id)}">${esc(t('cloud.archive.one'))}</button></div>`).join('') +
          '</div>').join('') +
        '</div>';
    box.onclick = async (e) => {
      const b = e.target.closest('.arc-btn');
      if (!b) return;
      const act = b.dataset.act;
      const msg = act === 'all' ? { type: 'restoreAll' } : act === 'folder' ? { type: 'restoreFolder', cwd: b.dataset.cwd } : { type: 'restore', id: b.dataset.id };
      renderArchive(await archiveCall(msg).catch(() => null));
    };
  }

  // ---------- deleted chats ----------
  // A chat deleted from the chats list leaves it at once, and the Mac app (Sidebar.swift, ChatTrash.swift) keeps it 30
  // days before its files go. Until then it's here, in the same window as the archived ones: by folder, each with the
  // days it has left, to put back in the list (one or all) or to delete now (the app asks first: that can't be undone).
  const TRASH = () => !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.trash);
  const trashCall = (msg) => window.webkit.messageHandlers.trash.postMessage(msg);
  function openTrash() {
    if (!TRASH()) return;
    chatsWindow(t('cloud.trash.title'));
    renderTrash();
  }
  async function renderTrash(r) {
    const box = document.querySelector('#arcmodal .arc');
    if (!box) return;
    if (!r) r = await trashCall({ type: 'list' }).catch(() => null);
    const folders = (r && r.folders) || [];
    const keep = (r && r.days) || 30;
    const total = folders.reduce((n, f) => n + f.chats.length, 0);
    const left = (d) => (d <= 1 ? t('cloud.trash.lastDay') : t('cloud.trash.left', { count: d }));
    box.innerHTML = !total
      ? `<p class="arc-none">${esc(t('cloud.trash.none', { count: keep }))}</p>`
      : `<div class="arc-head"><span>${esc(t('cloud.trash.count', { count: total }))}</span><span class="arc-acts">` +
        `<button type="button" class="arc-btn" data-act="backAll">${esc(t('cloud.trash.backAll'))}</button>` +
        `<button type="button" class="arc-btn arc-del" data-act="eraseAll">${esc(t('cloud.trash.eraseAll'))}</button></span></div>` +
        '<div class="arc-list arc-trash">' +
        folders.map((f) =>
          `<div class="arc-folder"><div class="arc-f"><span title="${esc(f.cwd)}">${esc(f.label)}<i>${f.chats.length}</i></span></div>` +
          f.chats.map((c) => `<div class="arc-c"><span title="${esc(c.title || '')}">${esc(c.title || t('cloud.chat.untitled'))}</span>` +
            (c.tool === 'codex' || c.tool === 'antigravity' || c.tool === 'cursor' ? `<i class="arc-tool">${c.tool === 'antigravity' ? 'agy' : c.tool}</i>` : '') +
            `<i class="arc-left">${left(c.days)}</i>` +
            `<button type="button" class="arc-btn" data-act="back" data-id="${esc(c.id)}">${esc(t('cloud.trash.back'))}</button>` +
            `<button type="button" class="arc-btn arc-del" data-act="erase" data-id="${esc(c.id)}">${esc(t('cloud.trash.erase'))}</button></div>`).join('') +
          '</div>').join('') +
        '</div>';
    box.onclick = async (e) => {
      const b = e.target.closest('.arc-btn');
      if (!b) return;
      const act = b.dataset.act;
      const msg = act === 'backAll' ? { type: 'putBackAll' } : act === 'eraseAll' ? { type: 'eraseAll' }
        : { type: act === 'back' ? 'putBack' : 'erase', id: b.dataset.id };
      renderTrash(await trashCall(msg).catch(() => null));
    };
  }

  // ---------- the interface's font and text size ----------
  // Kept by the app (Themes.swift's ThemeStore on the Mac, themes.js on Windows) and set through the theme bridge: the
  // font goes on every page, the size is the dashboard's zoom.
  const UI = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.theme);
  const uiCall = (msg) => window.webkit.messageHandlers.theme.postMessage(msg);
  function showUI(ui) {
    const font = q('.ui-font'), scale = q('.ui-scale');
    if (!ui || !ui.fonts || !font || !scale) return;
    setHTML(font, ui.fonts.map((f) => `<button type="button" data-font="${esc(f.id)}" class="${f.id === ui.font ? 'on' : ''}">${esc(f.name)}</button>`).join(''));
    setHTML(scale, ui.scales.map((x) => `<button type="button" data-scale="${x}" class="${x === ui.scale ? 'on' : ''}">${I18N.fmtNumber((Math.round(x * 100)) / 100, { style: 'percent' })}</button>`).join(''));
    const ai = q('.ui-ai');
    if (ai) {
      ai.setAttribute('aria-checked', ui.aiColors === false ? 'false' : 'true');
      ai.disabled = false;
    }
  }
  async function renderUI() {
    if (!UI || !q('.ui-font')) return;
    showUI(await uiCall({ type: 'ui' }).catch(() => null));
    q('.ui-font').onclick = async (e) => {
      const b = e.target.closest('button[data-font]');
      if (b) showUI(await uiCall({ type: 'setUI', font: b.dataset.font }).catch(() => null));
    };
    q('.ui-scale').onclick = async (e) => {
      const b = e.target.closest('button[data-scale]');
      if (b) showUI(await uiCall({ type: 'setUI', scale: Number(b.dataset.scale) }).catch(() => null));
    };
    const ai = q('.ui-ai');
    if (ai) {
      ai.onclick = async () => {
        ai.disabled = true;
        showUI(await uiCall({ type: 'setUI', aiColors: ai.getAttribute('aria-checked') !== 'true' }).catch(() => null));
        ai.disabled = false;
      };
    }
  }

  // ---------- the token savers ----------
  // rtk and caveman, which the app ships and turns on for Claude Code, Codex and Antigravity (TokenSavers.swift / savers.js):
  // a switch each, and what rtk saved. One the user set up themselves switches the same way.
  const SAVERS = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.savers);
  const saversCall = (msg) => window.webkit.messageHandlers.savers.postMessage(msg);
  const compact = (n) => I18N.fmtNumber(n, { notation: 'compact', maximumFractionDigits: 1 });
  const saverOff = (which) => t(`cloud.saver.off.${which}`);
  function showSavers(all) {
    if (!all) return;
    for (const which of ['rtk', 'caveman']) {
      const st = all[which], sw = q(`.hk-sw.ts[data-which="${which}"]`), note = q(`.ts-note[data-which="${which}"]`);
      if (!st || !sw || !note) continue;
      sw.setAttribute('aria-checked', st.on ? 'true' : 'false');
      sw.disabled = !st.available;
      sw.title = t('cloud.saver.turn', { which });
      note.textContent = !st.available ? t('cloud.saver.unavailable')
        : st.saved != null ? t('cloud.saver.saved', { saved: compact(st.saved), pct: Math.round(st.pct), commands: compact(st.commands) })
        : st.on ? (which === 'caveman' ? t('cloud.saver.on.caveman') : t('cloud.saver.on.rtk')) : saverOff(which);
    }
  }
  async function renderSaver() {
    if (!SAVERS || !q('.hk-sw.ts')) return;
    showSavers(await saversCall({ type: 'state' }).catch(() => null));
    root.querySelectorAll('.hk-sw.ts').forEach((sw) => {
      sw.onclick = async () => {
        const which = sw.dataset.which, on = sw.getAttribute('aria-checked') !== 'true';
        sw.disabled = true;
        q(`.ts-note[data-which="${which}"]`).textContent = on ? t('cloud.saver.turningOn', { which }) : t('cloud.saver.turningOff', { which });
        showSavers(await saversCall({ type: 'set', which, on }).catch(() => null));
      };
    });
  }

  // ---------- AI tools and the notes ----------
  // Whether Claude Code, Codex and Antigravity in Orbiterm's terminals may read and edit the notes (NotesAI.swift). Off until the
  // user turns it on, and the app asks natively before it does.
  const NOTESAI = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.notesai);
  const notesAiCall = (msg) => window.webkit.messageHandlers.notesai.postMessage(msg);
  const NA_NOTE = {
    get off() { return t('cloud.notesai.off'); },
    get read() { return t('cloud.notesai.read'); },
    get write() { return t('cloud.notesai.write'); },
  };
  function showNotesAI(st) {
    const note = q('.na-note');
    if (!st || !note) return;
    root.querySelectorAll('.st-notesai button').forEach((b) => b.classList.toggle('on', b.dataset.mode === st.mode));
    note.textContent = NA_NOTE[st.mode];
  }
  // The same code path as the notes board's popover (Notes.setAiMode): the app asks natively before it goes up, and both follow.
  async function renderNotesAI() {
    if (!NOTESAI || !q('.st-notesai')) return;
    showNotesAI(await notesAiCall({ type: 'state' }).catch(() => null));
    root.querySelectorAll('.st-notesai button').forEach((b) => {
      b.onclick = async () => {
        const mode = b.dataset.mode;
        showNotesAI((await (window.Notes?.setAiMode ? window.Notes.setAiMode(mode) : notesAiCall({ type: 'mode', mode })).catch(() => null)) || (await notesAiCall({ type: 'state' }).catch(() => null)));
      };
    });
    root.querySelectorAll('.st-nai-open').forEach((b) => {
      b.onclick = () => window.Notes?.openAi?.();
    });
  }
  window.addEventListener('notesaichange', () => q('.st-notesai') && showNotesAI(window.Notes?.aiState?.()));

  // ---------- shortcuts ----------
  // The keys of the app's actions, as the user wants them (the Mac app's Shortcuts.swift keeps them and sets the menus):
  // click one, press the new keys. Esc cancels, Delete takes them off; ↺ brings one back to how it came.
  const KEYS = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.keys);
  const keysCall = (msg) => window.webkit.messageHandlers.keys.postMessage(msg);
  let keysMsg = null; // { id, text }: why the keys pressed for that action weren't taken
  // The shortcut wheel, as small as a settings icon: its five slices around the middle, the first one lit.
  const WHEEL_ICON = (() => {
    const C = 32, R0 = 10, R1 = 28, N = 5, GAP = 7;
    const pt = (r, deg) => `${(C + r * Math.cos((deg * Math.PI) / 180)).toFixed(2)} ${(C + r * Math.sin((deg * Math.PI) / 180)).toFixed(2)}`;
    let slices = '';
    for (let i = 0; i < N; i++) {
      const mid = -90 + (i * 360) / N, a = mid - 180 / N + GAP / 2, b = mid + 180 / N - GAP / 2;
      slices += `<path${i ? '' : ' class="on"'} d="M${pt(R0, a)} L${pt(R1, a)} A${R1} ${R1} 0 0 1 ${pt(R1, b)} L${pt(R0, b)} A${R0} ${R0} 0 0 0 ${pt(R0, a)}Z"/>`;
    }
    return `<svg class="ksw-ico" viewBox="0 0 64 64" aria-hidden="true"><circle class="ring" cx="32" cy="32" r="31"/>${slices}<circle class="dot" cx="32" cy="32" r="3"/></svg>`;
  })();
  // How the shortcut wheel opens, on top of the page, as VS Code shows a command's keys: the primary way, the trackpad's
  // four-finger click, and a secondary one you set: keys, or a mouse button with modifiers held (⌃ and the middle
  // button to begin with, as on Windows).
  const ringHelp = (n) => t(`cloud.ring.help.${[0, 3, 4].includes(n) ? n : 4}`);
  // Windows (its shortcuts.js sends ringMouse): no trackpad click to read, so the middle mouse button is the first way,
  // with Ctrl as it came, alone (a touchpad's three-finger tap can be one, in Windows' touchpad settings) or not at all;
  // the second way is keys only.
  const ringMouseHelp = (m) => t(`cloud.ring.mouse.${['ctrl', 'plain', 'off'].includes(m) ? m : 'ctrl'}`);
  function wheelCardWin(k, mouse) {
    const label = k?.label || '';
    const seg = [['ctrl', t('cloud.ring.seg.ctrl')], ['plain', t('cloud.ring.seg.middle')], ['off', t('common.off')]].map(([m, name]) =>
      `<button type="button" class="ksw-opt${m === mouse ? ' on' : ''}" data-ring-mouse="${m}" aria-pressed="${m === mouse}">${esc(name)}</button>`).join('');
    const back = esc(t('cloud.keys.back'));
    return (
      `<div class="ks-wheel">${WHEEL_ICON}<div class="ksw-txt"><b>${esc(t('menu.shortcutsWheel'))}</b><span>${esc(t('cloud.ring.lead'))}</span><span class="ksw-help">${esc(mouse === 'off' && !label ? t('cloud.ring.openFromMenu', { path: RING_PATH() }) : ringMouseHelp(mouse))}</span></div>` +
      '<div class="ksw-how">' +
      `<div><small>${esc(t('cloud.ring.middleClick'))}</small>` +
      (mouse !== 'ctrl' ? `<button type="button" class="ks-undo" data-ring-mouse="ctrl" title="${back}" aria-label="${esc(t('cloud.ring.middleBack'))}">↺</button>` : '') +
      `<span class="ksw-seg" role="group" aria-label="${esc(t('cloud.ring.middleClick'))}">${seg}</span></div>` +
      `<div><small>${esc(t('cloud.ring.keys'))}</small>` +
      (k?.changed ? `<button type="button" class="ks-undo" data-id="shortcutsWheel" title="${back}">↺</button>` : '') +
      `<button type="button" class="ks-key${label ? '' : ' none'}" data-id="shortcutsWheel" title="${esc(t('cloud.keys.clickHint'))}">${label ? esc(label) : '—'}</button></div>` +
      '</div></div>'
    );
  }
  function wheelCard(k, fingers = 4, mouse) {
    if (typeof mouse === 'string') return wheelCardWin(k, mouse);
    const label = k?.label || '';
    const seg = [[4, t('cloud.ring.seg.four')], [3, t('cloud.ring.seg.three')], [0, t('common.off')]].map(([n, name]) =>
      `<button type="button" class="ksw-opt${n === fingers ? ' on' : ''}" data-fingers="${n}" aria-pressed="${n === fingers}">${esc(name)}</button>`).join('');
    const back = esc(t('cloud.keys.back'));
    return (
      `<div class="ks-wheel">${WHEEL_ICON}<div class="ksw-txt"><b>${esc(t('menu.shortcutsWheel'))}</b><span>${esc(t('cloud.ring.lead'))}</span><span class="ksw-help">${esc(fingers === 0 && !label ? t('cloud.ring.openFromMenu', { path: RING_PATH() }) : ringHelp(fingers))}</span></div>` +
      '<div class="ksw-how">' +
      `<div><small>${esc(t('cloud.ring.trackpadClick'))}</small>` +
      (fingers !== 4 ? `<button type="button" class="ks-undo" data-fingers="4" title="${back}" aria-label="${esc(t('cloud.ring.trackpadBack'))}">↺</button>` : '') +
      `<span class="ksw-seg" role="group" aria-label="${esc(t('cloud.ring.trackpadClick'))}">${seg}</span></div>` +
      `<div><small>${esc(t('cloud.ring.keysOrMouse'))}</small>` +
      (k?.changed ? `<button type="button" class="ks-undo" data-id="shortcutsWheel" title="${back}">↺</button>` : '') +
      `<button type="button" class="ks-key${label ? '' : ' none'}" data-id="shortcutsWheel" data-mouse="1" title="${esc(t('cloud.keys.clickMouseHint'))}">${label ? esc(label) : '—'}</button></div>` +
      '</div></div>'
    );
  }
  // What a search finds a shortcut by (Settings › Shortcuts here, the list of them all in cheatsheet.js): `find`, its
  // name, group and keys as written; `keys`, the keys' parts one by one (⇧⌘t, t, shift, cmd, command). A word that names
  // a modifier (cmd, shift…) or has its sign matches the keys only, and so does a single letter typed with one: "cmd t"
  // finds ⌘T, not every row with a t in it. A single letter alone finds a name's word starting with it too.
  const MODS = { '⌘': ['cmd', 'command'], '⇧': ['shift'], '⌥': ['opt', 'option', 'alt'], '⌃': ['ctrl', 'control'] };
  const MOD_WORDS = Object.values(MODS).flat();
  const keyFind = {
    keys: (labels) =>
      labels.filter(Boolean).flatMap((l) => {
        const t = l.toLowerCase();
        // Windows writes keys out (Ctrl+Shift+N): each part counts on its own too.
        return [t, t.replace(/[⌘⇧⌥⌃]/g, '').trim(), ...[...t].flatMap((c) => MODS[c] || []), ...(window.__platform === 'win32' ? t.split('+') : [])];
      }).join(' '),
    words: (typed) => typed.trim().toLowerCase().split(/\s+/).filter(Boolean),
    match(words, find, keys) {
      const parts = keys.split(' ');
      const byKeys = words.some((w) => MOD_WORDS.includes(w) || /[⌘⇧⌥⌃]/.test(w));
      return words.every((w) =>
        MOD_WORDS.includes(w) ? parts.includes(w)
          : /[⌘⇧⌥⌃]/.test(w) ? keys.includes(w)
            : w.length === 1 ? parts.includes(w) || (!byKeys && find.split(/[^a-z0-9]+/).some((x) => x.startsWith(w)))
              : find.includes(w) || keys.includes(w));
    },
  };
  // Settings › Shortcuts (settings.js gives the page and its search, filterKeys): the shortcut wheel's card, then an
  // action per row in the groups Shortcuts.swift names, its keys on a key cap to click; why a change didn't take shows
  // under the row it was for (keysMsg), not out of sight at the top of the list.
  // Esc and the close shortcut swap places (EscClose.swift): a switch a step in under "Close the tab or pane", off until
  // turned on and confirmed (escAsk). Only where the app answers it (the Mac app's keys handler sends escClose).
  const escRow = (on, keys) => {
    const cmd = keys || t('cloud.keys.close');
    const swap = esc(t('cloud.keys.swap', { cmd }));
    return `<div class="ks-row ks-esc-row st-sub" data-find="${esc(`${t('cloud.keys.swapFind')} swap esc and close escape`)}" data-keys="esc escape">` +
      `<span class="st-l"><b>${swap}</b><small>${esc(keys ? t('cloud.keys.swapHint', { keys }) : t('cloud.keys.swapNone'))}</small></span>` +
      `<button type="button" class="hk-sw ks-esc${on ? ' on' : ''}" role="switch" aria-checked="${on}" aria-label="${swap}" title="${swap}"><i></i></button></div>`;
  };
  async function renderKeys(st) {
    const page = q('.mn-keys');
    if (!page) return;
    if (!st) st = (await keysCall({ type: 'list' }).catch(() => null)) || {};
    if (!page.isConnected) return;
    const all = st.shortcuts || [];
    const hasEsc = typeof st.escClose === 'boolean';
    const list = all.filter((k) => k.id !== 'shortcutsWheel');
    const groups = [];
    for (const k of list) (groups.find((g) => g.name === k.group) || (groups.push({ name: k.group, items: [] }), groups[groups.length - 1])).items.push(k);
    const msg = (id) => (keysMsg && keysMsg.id === id ? `<p class="ks-msg on" role="alert">${esc(keysMsg.text)}</p>` : '');
    const wheel = all.find((k) => k.id === 'shortcutsWheel');
    // The list of them all (cheatsheet.js), with the keys that open it now; Help's menu when they were taken off.
    const sheet = all.find((k) => k.id === 'keyboardShortcuts')?.label;
    page.innerHTML =
      wheelCard(wheel, st.ringFingers ?? 4, st.ringMouse) + msg('shortcutsWheel') +
      groups.map((g) => `<section class="st-group ks-group"><h3 class="st-h">${esc(g.name)}</h3><div class="st-box">` + g.items.map((k) =>
        `<div class="ks-row" data-find="${esc(`${k.title} ${g.name} ${k.label || ''}${k.id === 'closePane' && hasEsc ? ' esc escape' : ''}`.toLowerCase())}" data-keys="${esc(keyFind.keys([k.label]))}"><span>${esc(k.title)}</span>` +
        (k.changed ? `<button type="button" class="ks-undo" data-id="${esc(k.id)}" title="${esc(t('cloud.keys.back'))}" aria-label="${esc(t('cloud.keys.backAria', { title: k.title }))}">↺</button>` : '') +
        `<button type="button" class="ks-key${k.label ? '' : ' none'}" data-id="${esc(k.id)}" title="${esc(t('cloud.keys.clickHint'))}" aria-label="${esc(`${k.title}: ${k.label || t('cloud.keys.noKeys')}`)}">${k.label ? esc(k.label) : '—'}</button></div>` +
        msg(k.id) + (k.id === 'closePane' && hasEsc ? escRow(st.escClose, k.label) : '')).join('') + '</div></section>').join('') +
      '<p class="ks-none" hidden></p>' +
      '<div class="ks-foot">' +
      `<p class="st-note">${sheet ? I18N.html('cloud.keys.seeAllWith', { keys: sheet }) : esc(t('cloud.keys.seeAllMenu', { path: menuPath('menu.title.help', 'menu.keyboardShortcuts') }))}</p>` +
      (all.some((k) => k.changed) || (st.ringFingers ?? 4) !== 4 || (st.ringMouse && st.ringMouse !== 'ctrl') || st.escClose === true ? `<button type="button" class="st-btn ks-all" title="${esc(t('cloud.keys.resetAllTip'))}">${esc(t('cloud.keys.resetAll'))}</button>` : '') +
      '</div>';
    const card = page.querySelector('.ks-wheel');
    if (card) {
      card.dataset.find = `ring shortcut wheel chats ${st.ringMouse ? 'middle mouse click touchpad' : '3-finger 4-finger click trackpad'} ${wheel?.label || ''}`.toLowerCase();
      card.dataset.keys = keyFind.keys([wheel?.label]);
    }
    page.onclick = onKeysClick;
    filterKeys();
  }
  // The search over Settings › Shortcuts: the rows with every word typed (keyFind); a group left without any goes, and
  // a line says when nothing has them.
  function filterKeys() {
    const page = q('.mn-keys'), find = q('.ks-find');
    if (!page || !find) return;
    const words = keyFind.words(find.value);
    let n = 0;
    page.querySelectorAll('[data-find]').forEach((el) => {
      const on = keyFind.match(words, el.dataset.find, el.dataset.keys || '');
      el.hidden = !on;
      if (on) n++;
    });
    page.querySelectorAll('.ks-group').forEach((g) => (g.hidden = !g.querySelector('.ks-row:not([hidden])')));
    page.querySelectorAll('.ks-msg').forEach((m) => (m.hidden = !!words.length));
    const none = page.querySelector('.ks-none');
    if (none) {
      none.hidden = n > 0;
      none.textContent = n ? '' : t('cloud.keys.noMatch', { query: find.value.trim() });
    }
  }
  async function onKeysClick(e) {
    const escSw = e.target.closest('.ks-esc');
    if (escSw) return toggleEsc(escSw);
    // Windows: how the middle mouse button opens the Ring.
    const rm = e.target.closest('[data-ring-mouse]');
    if (rm) {
      keysMsg = null;
      const m = rm.dataset.ringMouse;
      await renderKeys(await keysCall({ type: 'ringMouse', mode: m }));
      q(`.ksw-opt[data-ring-mouse="${m}"]`)?.focus();
      return;
    }
    const opt = e.target.closest('.ksw-opt, .ks-undo[data-fingers]');
    if (opt) {
      keysMsg = null;
      const n = Number(opt.dataset.fingers);
      await renderKeys(await keysCall({ type: 'fingers', fingers: n }));
      q(`.ksw-opt[data-fingers="${n}"]`)?.focus(); // the page is drawn again: the keys stay where they were
      return;
    }
    const undo = e.target.closest('.ks-undo'), all = e.target.closest('.ks-all'), key = e.target.closest('.ks-key');
    if (!undo && !all && !key) return;
    keysMsg = null;
    if (undo || all) return renderKeys(await keysCall({ type: 'reset', id: undo ? undo.dataset.id : '' }));
    if (key.classList.contains('rec') || key.classList.contains('fixed')) return;
    key.classList.add('rec');
    const mouse = !!key.dataset.mouse;
    key.textContent = mouse ? t('cloud.keys.recordMouse') : t('cloud.keys.record');
    const r = await keysCall({ type: 'record', mouse }).catch(() => ({ cancel: true }));
    if (r.cancel) return renderKeys();
    const done = await keysCall({ type: 'set', id: key.dataset.id, combo: r.combo });
    if (done.error) keysMsg = { id: key.dataset.id, text: done.error };
    renderKeys(done.error ? null : done);
  }

  async function toggleEsc(sw) {
    keysMsg = null;
    const on = sw.getAttribute('aria-checked') !== 'true';
    if (on && !(await escAsk())) return sw.focus();
    await renderKeys(await keysCall({ type: 'escClose', on }));
    q('.ks-esc')?.focus();
  }
  // The question before Esc and the close shortcut swap (Atalay, 2026-11-22), in the Settings window as its other questions
  // (.mn-confirm). Cancel, Esc (cloud.js's Esc handler removes the top .mn-confirm) or a click outside: no, the switch
  // stays off. Cancel has the focus, so Return doesn't turn it on unread.
  async function escAsk() {
    const panel = q('.pk.hk.menu');
    if (!panel) return false;
    const st = await keysCall({ type: 'list' }).catch(() => null);
    const cmd = st?.shortcuts?.find((k) => k.id === 'closePane')?.label || '';
    panel.querySelector('.mn-confirm')?.remove();
    const ask = document.createElement('div');
    ask.className = 'mn-confirm';
    ask.innerHTML =
      '<div class="mn-ask esc-ask" role="alertdialog" aria-modal="true" aria-labelledby="esc-ask-t" aria-describedby="esc-ask-p">' +
      `<b id="esc-ask-t">${esc(t('cloud.keys.askTitle', { cmd: cmd || t('cloud.keys.close') }))}</b>` +
      `<p id="esc-ask-p">${esc(t('cloud.keys.askBody', { cmd: cmd || t('cloud.keys.close') }))} ` +
      esc(cmd ? t('cloud.keys.askSend', { cmd }) : t('cloud.keys.swapNone')) + '</p>' +
      `<div class="mn-ask-btns"><button type="button" class="mn-btn" data-ans="no">${esc(t('common.cancel'))}</button>` +
      `<button type="button" class="mn-btn go" data-ans="yes">${esc(t('cloud.keys.askSwap'))}</button></div></div>`;
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        obs.disconnect();
        ask.remove();
        resolve(v);
      };
      const obs = new MutationObserver(() => !ask.isConnected && finish(false));
      ask.onclick = (e) => {
        const b = e.target.closest('[data-ans]');
        if (e.target === ask || b?.dataset.ans === 'no') finish(false);
        else if (b) finish(true);
      };
      obs.observe(panel, { childList: true });
      panel.appendChild(ask);
      ask.querySelector('[data-ans="no"]').focus();
    });
  }

  async function copyHandle() {
    const text = S.hackerName ? `${S.hackerName}${tagText(S.tag)}` : '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast(t('cloud.friends.copied', { text }));
    } catch {
      toast(text);
    }
  }

  // Your status, like Discord's: online, away, do not disturb, invisible. A small menu put in `host` (the account menu's
  // status row, account.js); called again it closes. `picked`: once one was picked, before the server answers.
  function statusMenu(host, picked) {
    if (!host) return null;
    const open = host.querySelector('.mn-pick');
    if (open) return open.remove(), null;
    const me = Social.state()?.me;
    const pick = document.createElement('div');
    pick.className = 'mn-pick';
    pick.setAttribute('role', 'menu');
    pick.setAttribute('aria-label', t('cloud.status.yours'));
    pick.innerHTML = ['online', 'idle', 'dnd', 'invisible']
      .map((st) => `<button type="button" role="menuitemradio" aria-checked="${!!me && me.status === st}" data-status="${st}" class="${me && me.status === st ? 'on' : ''}">${Social.dot(st)}<span><b>${Social.PRESENCE[st].label}</b><small>${Social.PRESENCE[st].hint}</small></span></button>`)
      .join('');
    pick.onclick = async (e) => {
      const b = e.target.closest('[data-status]');
      if (!b) return;
      pick.remove();
      picked?.(b.dataset.status);
      const r = await Social.setStatus(b.dataset.status);
      if (r.error) return toast(errorText(r.error));
    };
    host.appendChild(pick);
    return pick;
  }

  const ago = (at) => I18N.fmtRelative(new Date(at));
  const tagged = (p) => `<b>${esc(p.name)}<i>#${String(p.tag).padStart(4, '0')}</i></b>`;
  const tag4 = (n) => `#${String(n).padStart(4, '0')}`;
  // Short ages (2m, 3h, 2d): a friend's newest rocket or nudge, how long a request you sent has waited.
  const ageShort = (at) => {
    const m = Math.max(1, Math.floor((Date.now() - new Date(at).getTime()) / 60000));
    return m < 60 ? t('cloud.age.m', { n: m }) : m < 1440 ? t('cloud.age.h', { n: Math.floor(m / 60) }) : t('cloud.age.d', { n: Math.floor(m / 1440) });
  };
  const dayMonth = (at) => I18N.fmtDate(new Date(at), { day: 'numeric', month: 'short' });
  // When a request came, on its card: "2h" within a day, "Yesterday", then its date.
  const reqWhen = (at) => {
    const d = new Date(at);
    if (Date.now() - d.getTime() < 864e5) return ageShort(d);
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    return Math.round((day(new Date()) - day(d)) / 864e5) === 1 ? t('common.time.yesterday') : dayMonth(d);
  };

  // What the friends search compares: lower case with Turkish I/İ/ı/i as one letter and accents dropped (Çağrı, cagri).
  const foldName = (v) => String(v || '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '');
  // Pieces of one line (a nickname, a name#tag) with what the search found marked across them. Only where folding kept the
  // length (it nearly always does), so the mark sits on the letters typed.
  const markParts = (parts, q) => {
    const all = parts.join(''), f = q ? foldName(all) : '';
    const i = q && f.length === all.length ? f.indexOf(q) : -1;
    let at = 0;
    return parts.map((p) => {
      const s = at, e = (at += p.length);
      if (i < 0 || i + q.length <= s || i >= e) return esc(p);
      const a = Math.max(i, s) - s, b = Math.min(i + q.length, e) - s;
      return `${esc(p.slice(0, a))}<mark>${esc(p.slice(a, b))}</mark>${esc(p.slice(b))}`;
    });
  };
  // A picture on the Friends screen: their own (or GitHub's), else their initial in their rank's colour, in a ring that says
  // online, offline or waiting (`pend`: a request you sent, dashed amber).
  const frPic = (p, size, ring, level, extra = '') =>
    `<span class="fr-av fr-av-${ring}" style="--s:${size}px;--rc:${Xp.rank(level || 1).color}">` +
    `${p.avatar ? `<img alt="" src="${esc(p.avatar)}">` : `<b>${esc((p.nick || p.name || '?').trim().charAt(0).toUpperCase())}</b>`}${extra}</span>`;
  const lvChip = (level) => {
    const r = Xp.rank(level);
    return `<span class="fr-lv" style="--rc:${r.color}" title="${esc(t('xp.level.title', { level, rank: r.name }))}">${esc(t('xp.level.short', { level }))}</span>`;
  };
  // Requests that came while the app was open: NEW on their card until Friends has shown them for 2 s (spec §1).
  const freshReq = new Set();
  let freshTimer = 0;
  // Friends just made here: their card comes in with a short tint.
  const joined = new Map();
  let frSeg = 'all'; // the friends' All | Online control
  let autoFill = null; // what a search with no friend in it put in "Add a friend" (name#), taken back when it finds one
  let autoFor = null; // the search it was put there for: once per search, so a sent request or an emptied field stays so
  const answering = new Set(); // requests whose answer is on its way: their card stays folded through a redraw

  // While the friends load: their header and two rows of cards as placeholders the cards' own size, so nothing jumps
  // when they come (the leaderboard's shimmer, .bd-skel).
  const friendsSkeleton = () => {
    const w = [[64, 40, 56], [52, 48, 62], [72, 36, 50], [58, 44, 66], [46, 52, 54]];
    const tile = (i) => {
      const [a, b, c] = w[i % 5];
      return `<div class="fr-sk"><i class="bd-skel fr-sk-av"></i><span class="fr-sk-tx"><i class="bd-skel" style="width:${a}%;height:.8125rem"></i>` +
        `<i class="bd-skel" style="width:${b}%;height:.6875rem"></i><i class="bd-skel" style="width:${c}%;height:1rem"></i></span></div>`;
    };
    return '<div class="fr-skh" aria-hidden="true"><i class="bd-skel" style="width:5.5rem;height:.75rem"></i><i class="bd-skel" style="width:10.5rem;height:1.875rem;border-radius:8px"></i><i class="bd-skel fr-skf"></i></div>' +
      `<div class="fr-grid" role="status" aria-busy="true" aria-label="${esc(t('common.loading'))}">${Array.from({ length: 10 }, (_, i) => tile(i)).join('')}</div>`;
  };

  // The Friends screen (Xbox's People, the PS5's Game Base): you and "Add a friend" side by side; under them the requests,
  // big, with the answer on each card (only while there are any); then every friend as a card, online first.
  function renderSocial() {
    badges();
    const s = Social.state();
    // Your status (the dot on your picture, its word) is shown on your profile.
    if (shown !== 'friends') return;
    meCard();
    const unread = Social.unread();
    // Someone's "invisible" reads as offline here, unless moderation is on (moderation.js); the counts and the cards alike.
    const seen = (f) => (window.Mod ? window.Mod.seen(f.presence) : f.presence);
    const isOn = (f) => !!seen(f) && seen(f) !== 'offline';
    const online = s ? s.friends.filter(isOn).length : 0;
    setText(fq('.cv-friends .meta'), s ? `${t('cloud.friends.meta', { count: s.friends.length, online })}${unread ? ` · ${t('cloud.friends.unread', { count: unread })}` : ''}` : '');
    const head = fq('.fr-fhead'), addc = fq('.fr-addc');
    if (!s) {
      head.hidden = true;
      setHTML(fq('.fr-shelf-host'), '');
      addc.classList.remove('focus');
      setHTML(fq('.mn-friends'), S && S.reachable ? friendsSkeleton() : `<div class="mn-empty">${esc(t('cloud.friends.offline'))}</div>`);
      return;
    }
    const keep = document.activeElement && views.friends.contains(document.activeElement) && document.activeElement.closest('[data-id]');
    const keepId = keep && !keep.matches('input') ? `${keep.classList.contains('rq-card') ? 'rq' : 'fr'}:${keep.dataset.id}` : null;
    const keepAct = keepId && document.activeElement !== keep ? document.activeElement.dataset.act : null;
    const keepAt = keepId ? [...views.friends.querySelectorAll('.rq-card, .fr-tile')].indexOf(keep) : -1;

    // ---- the requests: a shelf of cards, yours to answer first, then the ones you sent; gone when there are none ----
    const reqCard = (r) => {
      const p = r.from, fresh = freshReq.has(r.id);
      const [nm, tg] = [esc(p.name), tag4(p.tag)];
      const mu = p.mutual;
      const people = mu && Array.isArray(mu.people) ? mu.people : [];
      const mutual = !mu
        ? ''
        : mu.count
          ? `<span class="rq-mu" title="${esc(people.map((m) => Social.friend(m.id)?.nick || m.name).join(', '))}"><span class="rq-stk">${people
              .map((m) => frPic({ ...m, avatar: m.avatar || Social.friend(m.id)?.avatar }, 18, 'off', Social.friend(m.id)?.xp?.level))
              .join('')}</span>${esc(t('cloud.friends.mutual', { count: mu.count }))}</span>`
          : `<span class="rq-mu rq-mu0">${esc(t('cloud.friends.mutualNone'))}</span>`;
      const going = answering.has(r.id), off = going ? ' disabled' : '';
      return `<div class="rq-card rq-in${fresh ? ' rq-fresh' : ''}${going ? ' going' : ''}" data-id="${esc(r.id)}" data-person="${esc(p.id)}" tabindex="0" aria-label="${esc(t('cloud.friends.wantsYou', { handle: Social.handle(p) }))}">` +
        `<div class="rq-hd">${frPic(p, 48, 'off', p.level)}<div class="rq-tx" title="${esc(t('cloud.friends.clickProfile'))}"><span class="rq-l1"><b class="lb-name">${nm}</b><i class="lb-tag">${tg}</i>${Social.adminMark(p, 'row')}</span>` +
        `<span class="rq-l2">${p.level ? `${lvChip(p.level)}<span class="fr-rk">${esc(Xp.rank(p.level).name)}</span>` : ''}</span></div>` +
        `<span class="rq-tm">${fresh ? `<span class="rq-new">${esc(t('cloud.friends.new'))}</span>` : esc(reqWhen(r.at))}</span></div>${mutual}` +
        `<div class="rq-bt"><button class="fr-btn go" type="button" data-act="accept"${off}>${FR_IC.check}${esc(t('cloud.friends.accept'))}</button>` +
        `<button class="fr-btn gh" type="button" data-act="decline"${off}>${esc(t('cloud.friends.decline'))}</button></div></div>`;
    };
    const sentCard = (r) => {
      const p = r.to, going = answering.has(r.id);
      return `<div class="rq-card rq-out${freshReq.has(r.id) ? ' rq-fresh' : ''}${going ? ' going' : ''}" data-id="${esc(r.id)}" data-person="${esc(p.id)}" tabindex="0" aria-label="${esc(Social.handle(p))}">` +
        `<div class="rq-hd">${frPic(p, 44, 'pend', p.level)}<div class="rq-tx" title="${esc(t('cloud.friends.clickProfile'))}"><span class="rq-l1"><b class="lb-name">${esc(p.name)}</b><i class="lb-tag">${tag4(p.tag)}</i></span>` +
        `<span class="rq-l2">${p.level ? `${lvChip(p.level)}<span class="fr-rk">${esc(Xp.rank(p.level).name)}</span>` : ''}</span></div></div>` +
        `<span class="rq-wait">${FR_IC.clock}${esc(t('cloud.friends.waitingChip', { when: ageShort(r.at) }))}</span>` +
        `<div class="rq-bt"><button class="fr-btn gh sm" type="button" data-act="cancel"${going ? ' disabled' : ''}>${esc(t('cloud.friends.cancelRequest'))}</button></div></div>`;
    };
    const inc = s.incoming, out = s.outgoing;
    setHTML(
      fq('.fr-shelf-host'),
      inc.length || out.length
        ? '<div class="fr-shelves">' +
            (inc.length ? `<div class="fr-shc"><div class="fr-sec hot">${esc(t('cloud.friends.requestsTitle'))} <span class="n">${inc.length}</span></div><div class="fr-shelf mn-in">${inc.map(reqCard).join('')}</div></div>` : '') +
            (inc.length && out.length ? '<div class="fr-vdiv"></div>' : '') +
            (out.length ? `<div class="fr-shc"><div class="fr-sec wait">${esc(t('cloud.friends.waitingTitle'))} <span class="n">${out.length}</span></div><div class="fr-shelf mn-out">${out.map(sentCard).join('')}</div></div>` : '') +
            '</div>'
        : '',
    );
    if (freshReq.size && !freshTimer)
      freshTimer = setTimeout(() => {
        freshTimer = 0;
        if (shown !== 'friends' || document.hidden) return;
        freshReq.clear();
        renderSocial();
      }, 2000);

    // ---- the friends: a card each, as Discord's and Steam's rows were: their picture (GitHub's once they signed in with it,
    // their initial in their rank's colour until then) with their presence on its corner; their name (a nickname you gave
    // them first, their own name#tag beside it, quieter) and the badge they display; under it what they're up to (your
    // last message, a rocket, a nudge, or their presence); their level and the last message's day at the bottom; their
    // last 24 hours and the unread on the top right; the buttons on hover. Online first. ----
    const findIn = fq('.fr-find-in');
    if (!s.friends.length) findIn.value = ''; // the next friend isn't hidden under an old search
    const typed = findIn.value.trim(), query = foldName(typed);
    fq('.fr-find').classList.toggle('on', !!typed);
    fq('.fr-find-x').hidden = !typed;
    const byText = query ? s.friends.filter((f) => foldName(`${f.nick || ''} ${f.name}${tag4(f.tag)}`).includes(query)) : s.friends;
    const list = [...byText.filter(isOn), ...(frSeg === 'online' ? [] : byText.filter((f) => !isOn(f)))];
    const friendTile = (f, i) => {
      // Someone's "invisible" reads as offline here, unless moderation is on (moderation.js).
      const pres = seen(f) || 'offline';
      const x = f.xp, level = x ? x.level : 0, r = Xp.rank(level || 1);
      // Who fired at me (messages.js, attack.js): whichever is newer, the last message or the last attack between you, as in a
      // chat's own order; theirs counts as unread until you open the chat. A nudge (messages.js, nudge.ts) the same way: the
      // newest of the three says it.
      const atk = f.attack && f.attack.last;
      const atkAt = atk ? new Date(atk.at).getTime() : 0;
      const ndg = f.nudge && f.nudge.last;
      const ndgAt = ndg ? new Date(ndg.at).getTime() : 0;
      const msgAt = f.last ? new Date(f.last.at).getTime() : 0;
      const ndgNew = !!ndg && ndgAt > msgAt && ndgAt > atkAt;
      const atkNew = !ndgNew && !!atk && atkAt > msgAt;
      const unseen = (f.attack && f.attack.unseen) || 0;
      const nudges = (f.nudge && f.nudge.unread) || 0;
      const count = (f.unread || 0) + unseen + nudges;
      const hot = (ndgNew && nudges) || (atkNew && unseen) || (f.last && f.unread);
      // Last active: the newest of their last 7 days with time in it (theirs to share: hidden with their activity).
      const days = x && Array.isArray(x.days) ? x.days : [];
      let quiet = -1;
      for (let d = days.length - 1; d >= 0; d--) if (days[d] > 0) { quiet = days.length - 1 - d; break; }
      const sub = ndgNew
        ? `<span class="fr-sl fr-ndg">${FR_NDG}${esc(ndg.mine ? t('cloud.friends.nudgeMine') : t('cloud.friends.nudgeTheirs'))} · ${ageShort(ndgAt)}</span>`
        : atkNew
          ? `<span class="fr-sl fr-atk"><i aria-hidden="true">\u{1F680}</i>${esc(atk.mine ? t('cloud.friends.rocketMine') : t('cloud.friends.rocketTheirs'))} · ${ageShort(atkAt)}</span>`
          : f.last
            ? `<span class="fr-sl">${f.last.mine ? `<em>${esc(t('cloud.friends.you'))}</em>` : ''}${esc(Social.preview(f.last))}</span>`
            : pres !== 'offline'
              ? `<span class="fr-sl fr-sl-${esc(pres)}">${esc(Social.presenceLabel(pres, f.afk))}${level ? ` · ${esc(r.name)}` : ''}</span>`
              : `<span class="fr-sl fr-sl-dim">${esc(quiet === 0 ? t('cloud.friends.activeToday') : quiet === 1 ? t('cloud.friends.activeYesterday') : quiet > 1 ? t('cloud.friends.activeDays', { count: quiet }) : Social.PRESENCE.offline.label)}</span>`;
      // Their last 24 hours, not their today: that ends at their own midnight, wherever they live.
      const last24 = x && x.last24;
      const today = last24 ? `<span class="mn-today" title="${esc(t('cloud.friends.last24'))}"><b>${Xp.dur(last24)}</b><small>${esc(t('cloud.friends.h24'))}</small></span>` : '';
      // The flames, though, are a daily stat as in games: their card's flame today (fireBits).
      const fire = fireBits(fireTier(x && x.fire, i), i);
      const tag = tag4(f.tag);
      const [a, b] = f.nick ? markParts([f.nick, ' ', `${f.name}${tag}`], query).filter((_, k) => k !== 1) : markParts([f.name, tag], query);
      const name = `<b class="lb-name">${a}</b><i class="lb-tag">${b}</i>`;
      const hover = f.nick ? `${f.name}${tag} · ` : '';
      const fresh = joined.has(f.id) && Date.now() - joined.get(f.id) < 1500;
      return `<div class="mn-row fr-row fr-tile${pres !== 'offline' ? ' on' : ''}${fresh ? ' fr-joined' : ''}${fire.cls}" data-id="${esc(f.id)}" tabindex="0"${fire.tip}>` +
        `${fire.canvas}${frPic(f, 44, pres !== 'offline' ? 'on' : 'off', level, Social.dot(pres, f.afk))}` +
        `<div class="mn-main fr-tx" title="${esc(hover)}${esc(t('cloud.friends.clickProfile'))}"><span class="fr-l1">${name}${Social.adminMark(f, 'row')}` +
        `${window.Badges && f.badge ? window.Badges.small(f.badge, 18, f.id) : ''}${fire.mark}${count ? `<span class="fr-tr"><i class="cnt hot">${count}</i></span>` : ''}</span>` +
        `${hot ? sub.replace('class="fr-sl', 'class="fr-sl fr-new') : sub}` +
        `<span class="fr-l3">${level ? `${lvChip(level)}<span class="fr-rk">${esc(r.name)}</span>` : ''}<span class="fr-d">${today}${f.last ? `<span>${esc(dayMonth(f.last.at))}</span>` : ''}</span></span></div>` +
        `<span class="fr-btns">${window.Attack?.button ? window.Attack.button(f, 'row') : ''}<button class="mn-btn mn-ic" type="button" data-act="profile" aria-label="${esc(t('cloud.friends.profile'))}" title="${esc(t('cloud.friends.profile'))}">${FR_IC.person}</button>` +
        `<button class="mn-btn mn-ic" type="button" data-act="chat" aria-label="${esc(t('cloud.friends.message'))}" title="${esc(t('cloud.friends.messageTip'))}">${FR_IC.bubble}</button></span></div>`;
    };
    head.hidden = !s.friends.length;
    setHTML(fq('.fr-count'), query ? esc(t('cloud.friends.ofCount', { n: byText.length, total: s.friends.length })) : String(s.friends.length));
    for (const b of head.querySelectorAll('[data-seg]')) {
      const on = b.dataset.seg === frSeg;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    setText(fq('[data-seg=all] .c'), s.friends.length);
    setText(fq('[data-seg=online] .c'), online);
    // A search that finds no friend: their name goes to "Add a friend" with # after it, ready for their tag (Telegram
    // looks past your contacts the same way).
    const add = fq('.mn-handle-in');
    if (typed && !byText.length) {
      if (autoFor !== typed && (!add.value || add.value === autoFill)) {
        autoFor = typed;
        add.value = autoFill = /#\d{1,4}$/.test(typed) ? typed : `${typed.replace(/#.*$/, '')}#`;
        addHint();
      }
    } else {
      autoFor = null;
      if (autoFill && add.value === autoFill) {
        add.value = '';
        autoFill = null;
        addHint();
      }
    }
    addc.classList.toggle('focus', !s.friends.length || (!!typed && !byText.length));
    setHTML(
      fq('.mn-friends'),
      !s.friends.length
        ? `<div class="fr-emp"><div class="fr-ember">${FR_IC.people}</div><h3>${esc(t('cloud.friends.emptyTitle'))}</h3><p>${esc(t('cloud.friends.emptyBody'))}</p>` +
            `<span class="fr-up">${FR_IC.addp}${esc(t('cloud.friends.emptyUp'))}</span></div>`
        : list.length
          ? `<div class="fr-grid">${list.map(friendTile).join('')}</div>`
          : typed && !byText.length
            ? `<div class="fr-nf"><span class="fr-nf-ic">${FR_IC.search}</span><div><b>${esc(t('cloud.friends.noMatchTitle', { query: typed }))}</b>${add.value === autoFill ? `<span>${esc(t('cloud.friends.noMatchBody'))}</span>` : ''}</div></div>`
            : `<div class="fr-nf"><span class="fr-nf-ic">${FR_IC.people}</span><div><b>${esc(t('cloud.friends.noneOnline'))}</b></div></div>`,
    );
    lightFires(fq('.mn-friends'));
    // The keys stay where they were through a redraw (a friend coming online redraws the cards).
    if (keepId && !views.friends.contains(document.activeElement)) {
      const [kind, id] = [keepId.slice(0, 2), keepId.slice(3)];
      const el = fq(`${kind === 'rq' ? '.rq-card' : '.fr-tile'}[data-id="${CSS.escape(id)}"]`);
      const all = el ? null : views.friends.querySelectorAll('.rq-card, .fr-tile');
      const to = el ? (keepAct && el.querySelector(`[data-act="${CSS.escape(keepAct)}"]`)) || el : all[Math.min(keepAt, all.length - 1)];
      to?.focus({ preventScroll: true });
    }
  }

  // "Add a friend": a name#tag (the same rule as the server's), the line under the field and what it says.
  const ADD_RE = /^[A-Za-z0-9_.-]+( [A-Za-z0-9_.-]+)*#\d{1,4}$/;
  function addSay(cls, html) {
    const el = fq('.mn-add-status');
    el.className = `fr-note mn-add-status${cls ? ` ${cls}` : ''}`;
    setHTML(el, html);
  }
  // What's missing from what's typed (their tag), or that it's ready to send.
  function addHint() {
    const v = fq('.mn-handle-in').value.trim();
    const ok = ADD_RE.test(v), m = /^(.+)#$/.exec(v);
    fq('.mn-send').disabled = !ok;
    addSay('', ok ? `${FR_IC.check}<span>${esc(t('cloud.friends.addReady'))}</span>` : m ? `<span>${I18N.html('cloud.friends.addNeedTag', { name: m[1] })}</span>` : '');
  }

  // A click on a friend opens their profile page; a double click opens the chat (openOnDouble). A request's card opens
  // the profile of who it's from (or to); its buttons answer it.
  async function listAction(e) {
    const row = e.target.closest('.mn-row, .rq-card');
    if (!row) return;
    const id = row.dataset.id;
    const el = e.target.closest('[data-act]');
    const card = row.classList.contains('rq-card') ? row : null;
    if (!el) {
      if (card) return openProfile({ id: card.dataset.person, from: 'friends', picEl: card.querySelector('.fr-av img, .fr-av') });
      return row.closest('.mn-friends') && openProfile({ id, from: 'friends', picEl: row.querySelector('.fr-av img, .fr-av') });
    }
    switch (el.dataset.act) {
      case 'attack': // attack.js's own click handler fires it; the row must not open the profile
        return;
      case 'chat':
        return Social.openChat(id);
      case 'profile':
        return openProfile({ id, from: 'friends', picEl: row.querySelector('.fr-av img, .fr-av') });
      case 'accept':
      case 'decline':
      case 'cancel': {
        // The card folds away at once (it's answered); it comes back if the server says no.
        // The keys stay on the card (its buttons go off), so the next one gets them once it's gone.
        if (card && card.contains(document.activeElement)) card.focus({ preventScroll: true });
        const btns = card ? [...card.querySelectorAll('[data-act]')] : [el];
        btns.forEach((b) => (b.disabled = true));
        card?.classList.add('going');
        answering.add(id);
        const accept = el.dataset.act === 'accept';
        const r = await (accept ? Social.accept(id) : Social.dismiss(id));
        answering.delete(id);
        if (r.error) {
          btns.forEach((b) => (b.disabled = false));
          card?.classList.remove('going');
          return toast(errorText(r.error));
        }
        Sfx.play(accept ? 'accept' : 'decline');
        if (accept && r.friend) {
          // Their card comes in with a short tint; the list's next load brings their picture and level.
          joined.set(r.friend.id, Date.now());
          setTimeout(() => joined.delete(r.friend.id), 1600);
          Social.load();
        }
      }
    }
  }

  // Right-click on a friend: message, copy their name#tag, or remove them (after a yes).
  function friendMenu(e) {
    const row = e.target.closest('.mn-friends .mn-row');
    fq('.mn-ctx')?.remove();
    if (!row) return;
    e.preventDefault();
    const f = Social.friend(row.dataset.id);
    if (!f) return;
    const box = views.friends.getBoundingClientRect();
    const menu = document.createElement('div');
    menu.className = 'mn-ctx';
    menu.innerHTML =
      `<button type="button" data-ctx="chat">${FR_IC.bubble}${esc(t('cloud.ctx.message'))}</button><button type="button" data-ctx="profile">${FR_IC.person}${esc(t('cloud.ctx.profile'))}</button>` +
      // A spaceship at them, for fun (attack.js draws it, dimmed with its reason when they can't be fired at; its document
      // click handler does the rest, the menu only closes).
      (window.Attack?.button ? window.Attack.button(f, 'menu') : '') +
      `<button type="button" data-ctx="nick">✎ ${esc(f.nick ? t('cloud.ctx.nickChange') : t('cloud.ctx.nickAdd'))}</button>` +
      (f.nick ? `<button type="button" data-ctx="unnick">⌫ ${esc(t('cloud.ctx.nickRemove'))}</button>` : '') +
      `<button type="button" data-ctx="copy">⧉ ${esc(t('cloud.ctx.copy'))}</button><hr><button type="button" class="danger" data-ctx="remove">✕ ${esc(t('cloud.ctx.remove'))}</button>`;
    menu.style.left = `${Math.min(e.clientX - box.left, box.width - 190)}px`;
    menu.style.top = `${Math.min(e.clientY - box.top, box.height - 150)}px`;
    menu.onclick = async (ev) => {
      const b = ev.target.closest('[data-ctx]');
      if (!b) return;
      menu.remove();
      if (b.dataset.ctx === 'attack') return;
      if (b.dataset.ctx === 'chat') return Social.openChat(f.id);
      if (b.dataset.ctx === 'profile') return openProfile({ id: f.id, from: 'friends', picEl: row.querySelector('.fr-av img, .fr-av') });
      if (b.dataset.ctx === 'nick') return nickBox(f);
      if (b.dataset.ctx === 'unnick') {
        const r = await Social.setNick(f.id, '');
        return r.error ? toast(errorText(r.error)) : toast(t('cloud.nick.removed', { handle: Social.handle(f) }));
      }
      if (b.dataset.ctx === 'copy') {
        try {
          await navigator.clipboard.writeText(Social.handle(f));
          toast(t('cloud.nick.copied', { handle: Social.handle(f) }));
        } catch {}
        return;
      }
      confirmRemove(f);
    };
    views.friends.appendChild(menu);
  }

  function confirmRemove(f) {
    const ask = document.createElement('div');
    ask.className = 'mn-confirm';
    ask.innerHTML =
      `<div class="mn-ask"><b>${esc(t('cloud.remove.title', { handle: Social.handle(f) }))}</b>` +
      `<p>${esc(t('cloud.remove.body'))}</p>` +
      `<div class="mn-ask-btns"><button type="button" class="mn-btn" data-ans="no">${esc(t('common.cancel'))}</button><button type="button" class="mn-btn danger" data-ans="yes">${esc(t('common.remove'))}</button></div></div>`;
    ask.onclick = async (e) => {
      const b = e.target.closest('[data-ans]');
      if (e.target === ask || (b && b.dataset.ans === 'no')) return ask.remove();
      if (!b) return;
      b.disabled = true;
      const r = await Social.unfriend(f.id);
      ask.remove();
      if (r.error) return toast(errorText(r.error));
      Sfx.play('decline');
      toast(t('cloud.remove.done', { handle: Social.handle(f) }));
    };
    views.friends.appendChild(ask);
    ask.querySelector('[data-ans="no"]').focus();
  }

  // ---------- levels: your profile, a friend's card, sharing your active time ----------
  const stat = (label, value, note) => `<div><label>${label}</label><b>${value}</b>${note ? `<small>${note}</small>` : ''}</div>`;

  // A nickname for a friend, as on Steam: what you call them on your screens only (the friends list, the chat window),
  // on all your computers. Their own name#tag stays on their card and on hover.
  function nickBox(f) {
    fq('.mn-confirm')?.remove();
    const box = document.createElement('div');
    box.className = 'mn-confirm';
    box.innerHTML =
      `<div class="mn-ask nick-ask"><b>${withLinks(f.nick ? 'cloud.nick.changeFor' : 'cloud.nick.addFor', { who: tagged(f) })}</b>` +
      `<p>${esc(t('cloud.nick.body'))}</p>` +
      `<label class="hk-field"><span class="hk-prompt">✎</span><input class="hk-input nick-in" maxlength="32" spellcheck="false" autocomplete="off" placeholder="${esc(t('cloud.nick.placeholder'))}"><span class="hk-count nick-count"></span></label>` +
      `<div class="mn-ask-btns"><button type="button" class="mn-btn" data-ans="close">${esc(t('common.cancel'))}</button><button type="button" class="mn-btn go" data-ans="save">${esc(t('common.save'))}</button></div></div>`;
    const input = box.querySelector('.nick-in');
    input.value = f.nick || '';
    // As many as 32 characters: a full name fits ("Yunus Emre Öztürk" is 17), the list still does.
    const count = () => (box.querySelector('.nick-count').textContent = `${input.value.length}/32`);
    input.addEventListener('input', count);
    count();
    const save = async () => {
      const nick = input.value.trim();
      box.remove();
      if (nick === (f.nick || '')) return;
      const r = await Social.setNick(f.id, nick);
      if (r.error) return toast(errorText(r.error));
      toast(nick ? t('cloud.nick.set', { handle: Social.handle(f), nick }) : t('cloud.nick.removed', { handle: Social.handle(f) }));
    };
    box.onclick = (e) => {
      const b = e.target.closest('[data-ans]');
      if (e.target === box || (b && b.dataset.ans === 'close')) return box.remove();
      if (b && b.dataset.ans === 'save') save();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') save();
      if (e.key === 'Escape') box.remove();
    });
    views.friends.appendChild(box);
    input.focus();
    input.select();
  }

  // ---------- profile page: delegated to window.Profile (profile.js) ----------
  // opts.id: 'me' or a person's UUID; opts.edit: with the "Edit profile" panel open (Settings' "Edit profile…").
  function openProfile(opts) {
    const id = opts?.id || 'me';
    const from = opts?.from || (shown && shown !== 'profile' ? shown : 'dash');
    if (window.Profile?.openPerson) {
      window.Profile.openPerson(id, {
        ...opts,
        from,
        list: opts?.list || (from === 'board' ? boardAll() : undefined),
        seed: opts?.seed || (id !== 'me' ? boardUser(id) : undefined),
      });
    } else {
      window.GitView?.view('profile');
    }
    if (opts && opts.edit) window.ProfileEdit?.open();
  }

  // You at the top of your friends, as on Steam: a wide card (your picture, name, status, rank, level bar, today's time, the
  // badge you display); a click opens your profile.
  function meCard() {
    const el = fq('.me-card-host');
    setText(fq('.fr-cp-t'), S && S.hackerName ? `${S.hackerName}${tagText(S.tag)}` : '');
    if (!el || !S || !S.hackerName) return el && setHTML(el, '');
    const x = S.xp;
    const r = x ? Xp.rank(x.level) : null;
    const A = window.Account?.state();
    const me = Social.state()?.me;
    const status = me ? me.status : 'offline';
    const B = window.Badges?.mine();
    const shownBadge = B && B.featured && B.badges.find((b) => b.id === B.featured && b.tier);
    const earned = B ? B.badges.filter((b) => b.tier).length : null;
    const stat = (v, label) => `<div class="me-card-stat"><b>${v}</b><small>${esc(label)}</small></div>`;
    setHTML(el,
      `<div class="me-card" role="button" tabindex="0" data-me="open" title="${esc(t('cloud.me.cardTip'))}" style="--rc:${r ? r.color : 'var(--accent-rgb)'}">` +
      (A && A.signedIn && A.avatar
        ? `<span class="me-pic me-pic-${status === 'offline' || status === 'invisible' ? 'off' : 'on'}"><img class="me-card-pic st-${esc(status)}" alt="" src="${esc(A.avatar)}"></span>`
        : x ? Xp.headband(x.level, 'me-card-band') : '') +
      `<div class="me-card-who"><span class="mn-name"><b>${esc(S.hackerName)}</b><i class="htag">${tagText(S.tag)}</i>` +
      `${shownBadge ? window.Badges.small(shownBadge, 24) : ''}${x ? lvChip(x.level) : ''}</span>` +
      `<small>${Social.dot(status)}<span>${esc(Social.PRESENCE[status]?.label || status)}${r ? ` \u00b7 ${esc(r.name)}` : ''}</span>${window.Attack?.shieldChip ? Attack.shieldChip() : ''}</small>` +
      (x ? `<i class="me-card-xp"><i style="width:${Xp.pct(x).toFixed(1)}%"></i></i>` : '') + '</div>' +
      '<div class="me-card-stats">' +
      (x ? stat(Xp.dur(x.today), t('cloud.me.today')) + stat(Xp.hours(x.total), t('cloud.me.total')) : '') +
      (B && B.prestige && B.prestige.can ? `<span class="me-card-medal" title="${esc(t('cloud.me.medalTip'))}">\u2605 ${esc(t('cloud.me.medal'))}</span>` : '') +
      (earned !== null && B.signedIn ? stat(earned, t('cloud.me.badges')) : '') +
      `<span class="fr-btn gh me-card-go">${esc(t('cloud.friends.profile'))}${FR_IC.chev}</span></div></div>`);
  }

  // A friend's picture or name clicked in the chat window (messages.js, through Swift): opens their profile page.
  function openFriend(id) {
    if (typeof id !== 'string' || !id) return;
    openProfile({ id, from: 'friends' });
  }

  function renderActivity() {
    const pf = window.Social ? Social.prefs() : { tokensName: true, tokensDetail: true };
    for (const [cls, on] of [['act', S.xp ? S.xp.show !== false : true], ['brd', S.xp ? S.xp.board !== false : true],
      ['tkn', pf.tokensName !== false], ['tkd', pf.tokensDetail !== false]]) {
      const sw = q(`.hk-sw.${cls}`);
      if (!sw) continue;
      sw.classList.toggle('on', on);
      sw.setAttribute('aria-checked', String(on));
      sw.disabled = !S.xp;
    }
    // Sharing the token counts is kept by the app, not the API: it can be changed signed out and offline too.
    const tks = q('.hk-sw.tks');
    if (tks) {
      const on = S.shareTokens !== false;
      tks.classList.toggle('on', on);
      tks.setAttribute('aria-checked', String(on));
    }
  }

  // Settings · memory: the switch, the threshold and the idle time as the app keeps them (Cleanup.swift, window.__cleanupPrefs).
  function renderCleanup() {
    const p = window.__cleanupPrefs;
    const sw = modal === 'menu' && q('.hk-sw.cu-sug');
    if (!sw || !p) return;
    sw.classList.toggle('on', p.suggest);
    sw.setAttribute('aria-checked', String(p.suggest));
    const row = q('.cu-swaprow');
    if (row) row.hidden = !p.suggest;
    for (const [sel, v] of [['.cu-swap', p.swapGB], ['.cu-idle', p.idleHours]]) {
      q(sel)?.querySelectorAll('button[data-v]').forEach((b) => {
        const on = Number(b.dataset.v) === Number(v);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      });
    }
  }

  // Settings · POWER: power save on by itself at low battery, as the Mac app keeps it (app.js setPowerSave).
  function renderPower() {
    const sw = modal === 'menu' && q('.hk-sw.pwr-auto');
    const s = window.__powerSave;
    if (!sw || !s) return;
    sw.classList.toggle('on', s.auto);
    sw.setAttribute('aria-checked', String(s.auto));
  }

  // Settings · DISCORD: your Discord profile shows what you're doing, as the app keeps it (DiscordPresence.swift, the
  // Windows app's discord.js).
  function renderDiscord() {
    const on = modal === 'menu' && q('.hk-sw.dc-on');
    const s = window.__discord;
    if (!on || !s) return;
    const proj = q('.hk-sw.dc-proj'), act = q('.hk-sw.dc-act');
    for (const [sw, value] of [[on, s.on], [proj, s.project], [act, s.active !== false]]) {
      sw.classList.toggle('on', value);
      sw.setAttribute('aria-checked', String(value));
    }
    on.disabled = !s.available;
    proj.disabled = act.disabled = !s.available || !s.on;
    q('.dc-note').textContent = !s.available
      ? t('cloud.discord.unavailable')
      : !s.on
        ? t('cloud.discord.off')
        : s.connected
          ? t('cloud.discord.on')
          : t('cloud.discord.waiting', { machine: MACHINE });
  }

  async function toggleBoard() {
    if (!S.xp) return;
    const show = S.xp.board === false;
    const r = await Social.setBoard(show);
    if (r.error) return toast(errorText(r.error));
    S.xp = { ...S.xp, board: show };
    renderActivity();
    board = null;
    boardCache.clear();
    if (shown === 'board') loadBoard();
    toast(show ? t('leaderboard.nameOn') : t('leaderboard.nameOff'));
  }

  // Settings · the Tokens board: your name on it, and whether friends see which AI and model your tokens went to
  // (synced settings, the API's feed.ts and usage.ts).
  async function toggleTokens(key) {
    const show = Social.prefs()[key] === false;
    const r = await Social.setPref(key, show);
    if (r.error) return toast(errorText(r.error));
    renderActivity();
    board = null;
    boardCache.clear();
    if (shown === 'board') loadBoard();
    toast(key === 'tokensName'
      ? (show ? t('cloud.tokens.nameOn') : t('cloud.tokens.nameOff'))
      : (show ? t('cloud.tokens.detailOn') : t('cloud.tokens.detailOff')));
  }

  // Settings · whether this computer sends its token counts at all (Cloud.swift's setShareTokens, the Windows app's
  // cloud.js). Off: none go out, nor the past days not sent yet; on again, only the days from tomorrow on go out.
  async function toggleShareTokens() {
    const on = S.shareTokens === false;
    const s = await call('shareTokens', { on }).catch(() => null);
    if (!s) return toast(t('cloud.tokens.failed'));
    // Only this setting from the answer: the Windows app answers without its updates' state, which its push brings.
    S.shareTokens = s.shareTokens !== false;
    renderActivity();
    toast(on
      ? t('cloud.tokens.shareOn', { machine: MACHINE })
      : t('cloud.tokens.shareOff', { machine: MACHINE }));
  }

  // ---------- the leaderboard: two panes under one floating glass bar (ranking + the week day by day) ----------
  let boardBy = 'week'; // 'week' | 'all'
  let friendsPref = false; // what the Everyone/Friends control was set to
  let boardWhole = false; // "Show all" pressed, until the view opens again
  let boardWeek = null; // Monday YYYY-MM-DD for a past week, or null for this week (never remembered)
  let boardLastWeek = null; // remembered within the session when toggling to All time and back
  let boardWeekOpen = false; // one-column mode: whether the week strip is expanded
  try {
    boardBy = localStorage.getItem('lb-by') === 'all' ? 'all' : 'week';
    friendsPref = localStorage.getItem('lb-who') === 'friends';
  } catch {}
  // Their active time this week, as the board counts its XP: from their Monday (the last of their 7 days is their today).
  const weekActive = (u) => {
    if (!u.days) return null;
    if (boardWeek && !isCurrentWeek()) return u.days.reduce((a, s) => a + (s || 0), 0);
    const sinceMonday = u.daysEnd ? new Date(u.daysEnd + 'T00:00:00Z').getUTCDay() || 7 : 7;
    return u.days.slice(-sinceMonday).reduce((a, s) => a + (s || 0), 0);
  };
  let board = null; // { by, rows, around, me, working, community, circle?, weeks? }
  let boardWeeks = null; // { first, current, metric, friends, weeks }
  let boardSeq = 0;
  let boardTimer = null;
  let boardLoadTimer = null;
  let boardLoading = false;
  let boardEnter = false;
  let counted = false; // everyone's hours count up once when the board opens
  let fetched = false;
  // The live count ("N people coding right now"): the heartbeat's answer carries it (S.working), so the card is the
  // same in every view and costs no request. An older API doesn't send it: the skeleton shows for one heartbeat, then
  // the card is left out.
  let liveN = null;
  let liveGone = false;
  let liveWait = null;
  let liveShownN = null; // what the card last showed, so only a change animates
  let liveFxNow = false; // the number changed in the HTML just built: tick and ping it once it is in the page
  let liveOpenAt = 0; // when the card first showed on this visit: its three opening pulses play out before `calm` applies
  const liveTip = () => t('leaderboard.liveTip');
  const liveKey = () => {
    if ((S && S.reachable === false) || (board && board.error === 'offline')) return 'off';
    if (liveGone) return 'none';
    if (liveN === null) return 'load';
    return liveN === 0 ? 'zero' : liveN === 1 ? 'one' : 'live';
  };
  function liveHTML() {
    const k = liveKey();
    if (k === 'none') return '';
    const d = `data-s="${k}"`;
    if (k === 'load') return `<div class="bd-coding load" ${d} aria-busy="true"><span class="bd-pulse" aria-hidden="true"></span><span class="bd-coding-t"><i class="bd-skel bd-coding-sk"></i></span></div>`;
    if (k === 'off') return `<div class="bd-coding off" ${d} title="${esc(liveTip())}"><span class="bd-pulse" aria-hidden="true"></span><span class="bd-coding-t"><span class="bd-coding-w">${esc(t('leaderboard.liveOff1'))}</span><span class="bd-coding-l2">${esc(t('leaderboard.liveOff2'))}</span></span></div>`;
    if (k === 'zero') return `<div class="bd-coding zero" ${d} title="${esc(liveTip())}"><span class="bd-pulse" aria-hidden="true"></span><span class="bd-coding-t"><span class="bd-coding-w">${esc(t('leaderboard.liveZero1'))}</span><span class="bd-coding-l2">${esc(t('leaderboard.liveZero2'))}</span></span></div>`;
    const changed = liveShownN !== null && liveShownN !== liveN;
    if (liveShownN === null) liveOpenAt = Date.now();
    liveFxNow = changed;
    liveShownN = liveN;
    return `<div class="bd-coding" ${d} title="${esc(liveTip())}"><span class="bd-pulse" aria-hidden="true"></span><span class="bd-coding-t"><span class="bd-coding-l1"><b class="bd-coding-n">${I18N.fmtNumber(liveN)}</b><span class="bd-coding-w">${esc(t('leaderboard.coding', { count: liveN }))}</span></span></span></div>`;
  }
  // Motion classes go on after the HTML is set, never inside it, so a refresh that only ends the opening pulses
  // doesn't make the board rebuild (and the list jump to the top).
  function liveFx() {
    const el = views.board.querySelector('.bd-coding');
    if (!el) return;
    if (liveFxNow) {
      liveFxNow = false;
      el.classList.remove('calm');
      for (const [x, c] of [[el.querySelector('.bd-coding-n'), 'tick'], [el, 'pinged']]) {
        if (!x) continue;
        x.classList.remove(c);
        void x.offsetWidth;
        x.classList.add(c);
      }
    } else if (Date.now() - liveOpenAt > 4800) el.classList.add('calm');
  }
  // The minute's refresh: only the number's text is rewritten; the card is replaced only when its kind changes.
  function liveUpdate() {
    const el = views.board.querySelector('.bd-coding');
    const k = liveKey();
    if (!el) {
      if (k !== 'none') renderBoard();
      return;
    }
    const host = views.board.querySelector('.bd-in');
    const nEl = el.querySelector('.bd-coding-n');
    if (el.dataset.s === k && k === 'live' && nEl) {
      if (liveShownN === liveN) return;
      liveShownN = liveN;
      nEl.textContent = I18N.fmtNumber(liveN);
      el.classList.remove('calm');
      for (const [x, c] of [[nEl, 'tick'], [el, 'pinged']]) {
        x.classList.remove(c);
        void x.offsetWidth;
        x.classList.add(c);
      }
      if (host) host.__h = null;
    } else if (el.dataset.s !== k) {
      el.outerHTML = liveHTML();
      liveFx();
      if (host) host.__h = null;
    }
  }
  // Called with every state the API link pushes (each heartbeat, once a minute).
  function liveSeen(st) {
    if (Number.isInteger(st.working)) {
      clearTimeout(liveWait);
      liveWait = null;
      liveN = st.working;
      liveGone = false;
    } else if (st.reachable && st.registered) {
      if (liveN !== null) liveN = null;
      if (!liveGone && !liveWait) liveWait = setTimeout(() => {
        liveWait = null;
        liveGone = true;
        if (shown === 'board') renderBoard();
      }, 70_000);
    }
    if (shown === 'board' && views.board) liveUpdate();
  }
  const BOARD_STALE_MS = 30_000;
  const boardCache = new Map(); // viewKey -> { data, at }
  const weeksCache = new Map(); // `${metric}|${friends}` -> weeks payload, cleared per board visit
  const prefetching = new Set();
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let boardMetric = 'xp';
  try {
    boardMetric = localStorage.getItem('lb-metric') === 'tokens' ? 'tokens' : 'xp';
  } catch {}
  const tokPick = { tool: '', model: '', effort: '' };
  const tokens = () => boardMetric === 'tokens';
  // A picked model or effort: the server then shows only you and your friends (picking one by one would give away a
  // stranger's per-model numbers), so the board is the friends one whatever the control was left on. One AI picked
  // stays everyone's.
  const picked = () => tokens() && !!(tokPick.model || tokPick.effort);
  const boardFriends = () => friendsPref || picked();
  const tok = (n) => {
    n = Math.max(0, Math.floor(n || 0));
    const [d, unit] = n >= 1e9 ? [1e9, 'B'] : n >= 1e6 ? [1e6, 'M'] : n >= 1e3 ? [1e3, 'K'] : [1, ''];
    if (!unit) return String(n);
    const v = n / d;
    return `${v >= 100 ? Math.round(v) : v.toFixed(v >= 10 ? 1 : 2).replace(/\.?0+$/, '')}${unit}`;
  };
  const AI_NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', cursor: 'Cursor' };
  const AI_ORDER = ['claude', 'codex', 'antigravity', 'cursor'];
  // Month and weekday names in the app's language (2024-01-01 was a Monday).
  const MONTHS = Array.from({ length: 12 }, (_, i) => I18N.fmtDate(new Date(Date.UTC(2024, i, 1)), { month: 'short', timeZone: 'UTC' }));
  const DOW = Array.from({ length: 7 }, (_, i) => I18N.fmtDate(new Date(Date.UTC(2024, 0, 1 + i)), { weekday: 'short', timeZone: 'UTC' }));
  const WEEKDAYS = Array.from({ length: 7 }, (_, i) => I18N.fmtDate(new Date(Date.UTC(2024, 0, 1 + i)), { weekday: 'long', timeZone: 'UTC' }));
  const score = (u) => (tokens() ? u.tokens : boardBy === 'all' ? u.xp : u.week) || 0;
  const scoreText = (u) => (tokens() ? tok(u.tokens) : boardBy === 'all' ? Xp.num(u.xp) : `+${Xp.num(u.week)}`);
  const unit = () => (tokens() ? t('leaderboard.unitTokens') : 'XP');
  const gapText = (n) => (tokens() ? `${tok(n)} ${unit()}` : `${Xp.num(n)} XP`);
  const shortH = (s) => (s >= 3600 ? t('cloud.age.h', { n: (s / 3600).toFixed(s >= 36000 ? 0 : 1).replace(/\.0$/, '') }) : s ? t('cloud.age.m', { n: Math.max(1, Math.round(s / 60)) }) : '');
  const dayOf = (start, i) => new Date(Date.parse(start + 'T00:00:00Z') + i * 864e5);
  const addDays = (start, n) => dayOf(start, n).toISOString().slice(0, 10);
  const localMonday = () => {
    const d = new Date();
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.toLocaleDateString('sv');
  };
  const weekBounds = () => board?.weeks || (boardWeeks ? { first: boardWeeks.first, current: boardWeeks.current } : { first: '2026-10-26', current: localMonday() });
  const activeWeekStart = () => boardWeek || weekBounds().current;
  const isCurrentWeek = () => {
    const cur = weekBounds().current;
    return !boardWeek || boardWeek >= cur;
  };
  const isLiveWeek = () => boardBy === 'week' && isCurrentWeek();
  const rangeText = (start) => {
    const a = dayOf(start, 0), b = dayOf(start, 6);
    return a.getUTCMonth() === b.getUTCMonth()
      ? t('leaderboard.rangeSame', { from: a.getUTCDate(), to: b.getUTCDate(), month: MONTHS[b.getUTCMonth()] })
      : t('leaderboard.rangeDiff', { from: a.getUTCDate(), fromMonth: MONTHS[a.getUTCMonth()], to: b.getUTCDate(), toMonth: MONTHS[b.getUTCMonth()] });
  };
  const weekName = (start, cur) => (start === cur ? t('leaderboard.thisWeek') : start === addDays(cur, -7) ? t('leaderboard.lastWeek') : rangeText(start));
  const weekSub = (start, cur) => (start === cur || start === addDays(cur, -7) ? rangeText(start) : '');

  const boardCacheKey = (metric, friends, by, wk, pick) =>
    `${metric}|${friends ? 1 : 0}|${by}|${by === 'all' ? '' : wk || 'cur'}|${metric === 'tokens' && pick ? `${pick.tool || ''}|${pick.model || ''}|${pick.effort || ''}` : ''}`;
  const weeksCacheKey = (metric, friends) => `${metric}|${friends ? 1 : 0}`;

  // Warm the previous week's cache once the current view is on screen so stepping back feels instant.
  function schedulePrefetch() {
    if (shown !== 'board' || boardBy !== 'week') return;
    const bounds = weekBounds();
    const prevWk = addDays(activeWeekStart(), -7);
    if (bounds.first && prevWk < bounds.first) return;
    const metric = boardMetric;
    const friends = boardFriends();
    const pick = { ...tokPick };
    const key = boardCacheKey(metric, friends, 'week', prevWk, pick);
    if (boardCache.has(key) || prefetching.has(key)) return;
    const run = () => {
      if (shown !== 'board' || boardCache.has(key) || prefetching.has(key)) return;
      prefetching.add(key);
      (metric === 'tokens' ? Social.tokens('week', pick, friends, prevWk) : Social.leaderboard('week', friends, prevWk))
        .then((res) => {
          if (res && !res.error) boardCache.set(key, { data: res, at: Date.now() });
        })
        .finally(() => prefetching.delete(key));
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 1500 });
    else setTimeout(run, 200);
  }

  // `live`: the minute's refresh while this week's board shows. Keeps what's shown if it fails, and whoever moved slides.
  async function loadBoard(live, enter) {
    if (live && (shown !== 'board' || !isLiveWeek())) return;
    const seq = ++boardSeq;
    clearTimeout(boardTimer);
    clearTimeout(boardLoadTimer);
    const wk = boardBy === 'week' ? boardWeek : null;
    const key = boardCacheKey(boardMetric, boardFriends(), boardBy, wk, tokPick);
    const wKey = weeksCacheKey(boardMetric, boardFriends());
    if (weeksCache.has(wKey)) boardWeeks = weeksCache.get(wKey);

    let quiet = !!live;
    if (!live) {
      const cached = boardCache.get(key);
      if (cached) {
        boardLoading = false;
        board = cached.data;
        fetched = true;
        boardEnter = !!enter;
        renderBoard();
        boardEnter = false;
        schedulePrefetch();
        const isFinalPast = boardBy === 'week' && !isCurrentWeek();
        const fresh = isFinalPast || Date.now() - cached.at < BOARD_STALE_MS;
        if (fresh && weeksCache.has(wKey)) {
          if (shown === 'board' && isLiveWeek()) boardTimer = setTimeout(() => loadBoard(true), 60_000);
          return;
        }
        // Live week (or all-time) older than 30s: show cached view now and refresh quietly in the background.
        quiet = true;
      } else {
        board = null;
        boardLoading = true;
        boardEnter = false;
        renderBoard();
      }
    }

    const needWeeks = !weeksCache.has(wKey);
    const [r, w] = await Promise.all([
      tokens() ? Social.tokens(boardBy, tokPick, boardFriends(), wk) : Social.leaderboard(boardBy, boardFriends(), wk),
      needWeeks ? Social.weeks(boardMetric, boardFriends()) : Promise.resolve(null),
    ]);
    if (seq !== boardSeq) return;
    clearTimeout(boardLoadTimer);
    boardLoading = false;
    if (w && !w.error) {
      weeksCache.set(wKey, w);
      boardWeeks = w;
    }
    if (r && !r.error) boardCache.set(key, { data: r, at: Date.now() });
    if (!(quiet && r.error)) {
      const before = quiet ? rowTops() : null;
      board = r;
      fetched = true;
      boardEnter = !!enter && !quiet;
      renderBoard();
      boardEnter = false;
      if (!r.error && isLiveWeek()) announceMove(r.me);
      if (before) slide(before);
    } else if (w && !w.error && shown === 'board') {
      renderBoard();
    }
    if (!r.error) schedulePrefetch();
    if (shown === 'board' && isLiveWeek()) boardTimer = setTimeout(() => loadBoard(true), 60_000);
  }

  // Everyone on the board as it came: the top 100, the ones around you further down, and you.
  const boardAll = () => {
    if (!board || board.error) return [];
    const seen = new Map();
    for (const u of [...(board.rows || []), ...(board.around || []), board.me]) if (u && !seen.has(u.pos)) seen.set(u.pos, u);
    return [...seen.values()].sort((x, y) => x.pos - y.pos);
  };
  const boardUser = (id) => (id && boardAll().find((u) => u.id === id)) || null;

  // Open a person's profile from a leaderboard row or champion.
  function openPerson(id, picEl) {
    if (!id) return;
    openProfile({ id, from: 'board', list: boardAll(), seed: boardUser(id), picEl });
  }

  // Since yesterday, only on your own row during this week.
  const weeklyReset = () => boardBy !== 'all' && new Date().getDay() === 1;
  const seenPos = {};
  function announceMove(me) {
    if (!me || !me.pos) return;
    if (tokens() && (tokPick.tool || tokPick.model || tokPick.effort)) return;
    const which = `${tokens() ? 'tokens-' : ''}${boardBy}${boardFriends() ? '-friends' : ''}`;
    const where = t(`leaderboard.where.${boardFriends() ? 'friends' : 'all'}.${boardBy === 'all' ? 'ever' : 'week'}.${tokens() ? 'tokens' : 'xp'}`);
    const was = seenPos[which];
    seenPos[which] = me.pos;
    if (was && was !== me.pos) {
      const msg = me.pos < was ? t('leaderboard.climbed', { pos: me.pos, where }) : t('leaderboard.dropped', { pos: me.pos, where });
      const liveEl = views.board.querySelector('#bd-live');
      if (liveEl) liveEl.textContent = msg;
      return toast(msg);
    }
    if (was || me.prev == null || me.prev === me.pos || weeklyReset()) return;
    const key = `lb-told-${which}-${new Date().toLocaleDateString('sv')}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {}
    const d = me.prev - me.pos;
    toast(t(d > 0 ? 'leaderboard.up' : 'leaderboard.down', { count: Math.abs(d), pos: me.pos, where }));
  }

  function gapLine(u, all) {
    const above = all.find((x) => x.pos === u.pos - 1);
    if (above) {
      const g = score(above) - score(u);
      return `<b>${esc(g > 0 ? t('leaderboard.behind', { gap: gapText(g), pos: above.pos }) : t('leaderboard.level', { pos: above.pos }))}</b>`;
    }
    const below = all.find((x) => x.pos === u.pos + 1);
    return u.pos === 1 && below ? `<b>${esc(t('leaderboard.ahead', { gap: gapText(score(u) - score(below)) }))}</b>` : '';
  }

  // Staging only (fire-test.js) and real fire tiers.
  function test() {
    return window.FireTest && S && FireTest.on(S.version) && window.SocialTest?.shown() ? FireTest : null;
  }
  function fireTier(real, i) {
    return test() ? test().tier(real | 0, i) : real | 0;
  }
  function fireBits(tier) {
    if (!tier) return { cls: '', tip: '', canvas: '', mark: '', look: '' };
    const look = tier === 2 ? 'blue' : 'orange';
    return {
      look,
      cls: ` fire${tier === 2 ? ' f2' : ''}`,
      tip: ` title="${esc(tier === 2 ? t('leaderboard.fire.hottest') : t('leaderboard.fire.onFire'))}"`,
      canvas: `<canvas class="fire-card" data-look="${look}"></canvas>`,
      mark: tier === 2 ? `<i class="fire-mark" title="${esc(t('leaderboard.fire.fiveDays'))}">5🔥</i>` : '',
    };
  }

  const lit = new WeakSet();
  function lightFires(el) {
    if (!el || reduced()) return;
    el.querySelectorAll('.fire-card, canvas.bd-fire').forEach((c) => {
      if (lit.has(c)) return;
      lit.add(c);
      const reach = Number(c.dataset.reach) || 13;
      Fire.burn(c, { reach: [reach, 0, 0], scale: reach > 15 ? 8 : 7, look: c.dataset.look });
    });
  }

  const BD_I = {
    prev: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5"/></svg>',
    next: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg>',
    up: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 10 8 5.5l4.5 4.5"/></svg>',
    down: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 6 8 10.5 12.5 6"/></svg>',
    chev: '<svg class="bd-chev" viewBox="0 0 8 14" aria-hidden="true"><path d="m1.5 1.5 5 5.5-5 5.5"/></svg>',
    friend: `<svg class="bd-friend" viewBox="0 0 16 16" role="img" aria-label="${esc(t('leaderboard.friend'))}"><title>${esc(t('leaderboard.friend'))}</title><circle cx="6" cy="5.5" r="2.5"/><path d="M1.5 13.5c.4-2.6 2.2-4 4.5-4s4.1 1.4 4.5 4"/><path d="M10.5 3.4a2.3 2.3 0 0 1 0 4.4M12.2 9.9c1.3.6 2.1 1.8 2.3 3.6"/></svg>`,
    flame: '<svg viewBox="0 0 10 12" aria-hidden="true"><path d="M5 0c.4 2.2 3.8 3.6 3.8 7.2A3.8 3.8 0 0 1 1.2 7.2c0-1.6.8-2.6 1.6-3.2-.1 1.2.4 2 1.1 2.4C3.6 4.2 4.2 2 5 0z"/></svg>',
    crown: '<svg class="bd-crown" viewBox="0 0 24 18" aria-hidden="true"><path d="M2 16h20l1.2-11-5.6 4.6L12 1 6.4 9.6.8 5z"/></svg>',
    cloud: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 9.2 4.4 4.4 0 0 1 17.5 18M3 3l18 18"/></svg>',
  };
  const fireText = (n) => ['', t('leaderboard.fire.todayLong'), t('leaderboard.fire.hottestShort')][n];
  const flameMark = (tier) => (tier ? `<span class="bd-flame${tier === 2 ? ' f2' : ''}" role="img" aria-label="${esc(fireText(tier))}" title="${esc(fireText(tier))}">${BD_I.flame}${tier === 2 ? '5' : ''}</span>` : '');

  const bdAvatar = (u, cls = '') => {
    const r = Xp.rank(u.level);
    const live = isLiveWeek() && u.working && u.id;
    return `<span class="bd-av ${cls}" style="--rc:${r.color}">${u.avatar ? `<img alt="" src="${esc(u.avatar)}">` : `<b>${u.id ? esc((u.name || '?').trim().charAt(0).toUpperCase()) : '?'}</b>`}${live ? `<i class="bd-live" title="${esc(t('leaderboard.codingNow'))}"></i>` : ''}</span>`;
  };

  // Convert API's rolling 7-day array (`days`, ending on `daysEnd`) into Monday..Sunday with `null` for days to come.
  function weekDaysArray(days, daysEnd, live) {
    if (!days) return null;
    if (!live) return days.slice(0, 7);
    const sinceMonday = daysEnd ? new Date(daysEnd + 'T00:00:00Z').getUTCDay() || 7 : 7;
    const active = days.slice(-sinceMonday);
    while (active.length < 7) active.push(null);
    return active;
  }

  function boardBarHTML() {
    const bounds = weekBounds();
    const wStart = activeWeekStart();
    const isWeek = boardBy === 'week';
    const atFirst = !bounds.first || wStart <= bounds.first;
    const atLast = !boardWeek || wStart >= bounds.current;
    const wkLabel = `${weekName(wStart, bounds.current)}${weekSub(wStart, bounds.current) ? `<small>${weekSub(wStart, bounds.current)}</small>` : ''}`;
    const seg = (name, label, opts, on) =>
      `<div class="bd-seg" role="radiogroup" aria-label="${esc(label)}" style="--n:${opts.length};--i:${opts.findIndex((o) => o[0] === on)}"><i class="bd-seg-thumb"></i>` +
      opts.map(([id, text, tip]) => `<button type="button" role="radio" aria-checked="${id === on}" data-set="${name}" data-v="${id}" title="${esc(tip)}">${esc(text)}</button>`).join('') + '</div>';
    return (
      '<div class="bd-bar">' +
      seg('tab', t('leaderboard.rankBy'), [['xp', 'XP', t('leaderboard.tipXp')], ['tokens', t('leaderboard.tokens'), t('leaderboard.tipTokens')]], boardMetric) +
      `<div class="bd-bar-mid"><div class="bd-when" role="group" aria-label="${esc(t('leaderboard.when'))}">` +
      `<span class="bd-wk" data-on="${isWeek}"><button type="button" class="bd-step" data-step="-1" aria-label="${esc(t('leaderboard.prevWeek'))}"${isWeek && atFirst ? ` disabled title="${esc(t('leaderboard.firstWeek'))}"` : ` title="${esc(t('leaderboard.prevWeek'))}"`}>${BD_I.prev}</button>` +
      `<button type="button" class="bd-wklabel" data-set="when" data-v="week" aria-pressed="${isWeek}">${wkLabel}</button>` +
      `<button type="button" class="bd-step" data-step="1" aria-label="${esc(t('leaderboard.nextWeek'))}"${isWeek && atLast ? ` disabled title="${esc(t('leaderboard.newestWeek'))}"` : ` title="${esc(t('leaderboard.nextWeek'))}"`}>${BD_I.next}</button></span>` +
      `<button type="button" class="bd-all" data-set="when" data-v="all" aria-pressed="${!isWeek}" title="${esc(t('leaderboard.sinceTip'))}">${esc(t('leaderboard.allTime'))}</button></div>` +
      (isWeek && !atLast ? `<button type="button" class="bd-glassbtn bd-now" data-now>${esc(t('leaderboard.backNow'))}</button>` : '') +
      '</div>' +
      seg('who', t('leaderboard.who'), [['everyone', t('leaderboard.everyone'), picked() ? t('leaderboard.everyonePicked') : t('leaderboard.everyoneTip')], ['friends', t('leaderboard.friends'), t('leaderboard.friendsTip')]], boardFriends() ? 'friends' : 'everyone') +
      '</div>'
    );
  }

  function boardSparkHTML(u) {
    if (boardBy === 'all') return '';
    if (!u.days) return `<span class="bd-spark off" title="${esc(t('leaderboard.hoursHidden'))}">—</span>`;
    const live = isLiveWeek();
    const vals = weekDaysArray(u.days, u.daysEnd, live);
    const todayIdx = live ? (u.daysEnd ? new Date(u.daysEnd + 'T00:00:00Z').getUTCDay() || 7 : 7) - 1 : -1;
    const top = tokens() ? Math.max(1, ...vals.filter((v) => v != null)) : 28_800;
    const fmtDay = (v) => (v == null ? t('leaderboard.toCome') : tokens() ? `${tok(v)} ${unit()}` : Xp.dur(v));
    return `<span class="bd-spark" role="img" aria-label="${esc(DOW.map((d, i) => `${d} ${fmtDay(vals[i])}`).join(', '))}">` +
      vals.map((v, i) => (v === null ? '<i class="later"></i>' : `<i class="${v ? (i === todayIdx ? 'now' : '') : 'z'}" style="height:${v ? Math.max(14, Math.min(100, (100 * v) / top)).toFixed(0) : 9}%"></i>`)).join('') + '</span>';
  }

  function boardChampHTML(u, place) {
    if (!u) return '<span></span>';
    const r = Xp.rank(u.level);
    const anon = !u.id;
    const fire = isLiveWeek() && !tokens() && !anon ? fireTier(u.fire, place - 1) : 0;
    const burn = fire && !reduced() ? `<canvas class="bd-fire" data-look="${fire === 2 ? 'blue' : 'orange'}" data-reach="${Math.round((place === 1 ? 40 : place === 2 ? 30 : 22) / (fire === 2 ? 1.45 : 1))}" aria-hidden="true"></canvas>` : '';
    const who = anon ? `<b>${esc(t('leaderboard.anon'))}</b>` : `<b>${esc(u.name)}</b><i class="bd-tag">${tagText(u.tag)}</i>${Social.adminMark(u, 'only')}`;
    const badge = window.Badges && u.badge ? `<span class="bd-cbadge">${window.Badges.small(u.badge, place === 1 ? 38 : 30, u.me ? null : u.id)}</span>` : '';
    const label = esc(t('leaderboard.champAria', {
      place: t(place === 1 ? 'leaderboard.first' : place === 2 ? 'leaderboard.second' : 'leaderboard.third'),
      name: anon ? t('leaderboard.anon') : u.name,
      you: u.me ? t('leaderboard.youAria') : '',
      level: u.level, rank: r.name, score: `${scoreText(u)} ${unit()}`,
    })) + esc(`${fire ? `. ${fireText(fire)}` : ''}${anon ? '' : `. ${t('leaderboard.opens')}`}`);
    return (
      `<button type="button" class="bd-champ p${place}${u.me ? ' me' : ''}"${anon ? ' disabled' : ` data-open="${esc(u.id)}"`} style="--rc:${r.color}" aria-label="${label}">` +
      `<span class="bd-champ-top">${place === 1 ? BD_I.crown : ''}<span class="bd-cav">${bdAvatar(u)}${badge}</span>` +
      `<span class="bd-cname">${who}${u.friend ? BD_I.friend : ''}${flameMark(fire)}</span>` +
      `<span class="bd-clv">${esc(t('cloud.id.lv', { level: u.level }))} · ${esc(r.name)}${u.me ? `<em class="bd-you">${esc(t('leaderboard.you'))}</em>` : ''}</span>` +
      `<span class="bd-cscore"><span${tokens() ? ` title="${Xp.num(u.tokens)} ${unit()}"` : ''}>${scoreText(u)}</span><i>${unit().toLocaleUpperCase(I18N.locale)}</i></span></span>` +
      `<span class="bd-podstep${burn ? ' lit' : ''}" aria-hidden="true">${burn}<b class="bd-pn">${place}</b></span></button>`
    );
  }

  function boardRowHTML(u, all, k) {
    const r = Xp.rank(u.level);
    if (!u.id) {
      return `<div class="bd-row anon" style="--k:${k};--rc:${r.color}" aria-label="${esc(t('leaderboard.anonRowAria', { pos: u.pos, level: u.level, score: `${scoreText(u)} ${unit()}` }))}"><span class="bd-pos">${u.pos}</span>${bdAvatar(u)}` +
        `<span class="bd-who"><span class="bd-l1"><span class="bd-name">${esc(t('leaderboard.anon'))}</span></span><span class="bd-l2">${esc(t('cloud.id.lv', { level: u.level }))} · ${esc(r.name)} · ${esc(t('leaderboard.anonNote'))}</span></span>` +
        `<span class="bd-spark off"></span><span class="bd-score">${scoreText(u)}<i>${unit().toLocaleUpperCase(I18N.locale)}</i></span><span></span></div>`;
    }
    const live = isLiveWeek();
    const fire = live && !tokens() ? fireTier(u.fire, u.pos - 1) : 0;
    const burn = fire && !reduced() ? `<canvas class="bd-fire" data-look="${fire === 2 ? 'blue' : 'orange'}" data-reach="13" aria-hidden="true"></canvas>` : '';
    const gap = u.me ? gapLine(u, all) : '';
    const active = tokens() ? null : weekActive(u);
    const what = tokens()
      ? (u.top ? esc(t('leaderboard.mostly', { tool: AI_NAMES[u.top.tool] || u.top.tool, model: u.top.model })) : '')
      : boardBy === 'all'
        ? (u.active != null ? esc(t('leaderboard.hoursInAll', { n: Xp.num(Math.round(u.active / 3600)) })) : '')
        : (active != null ? esc(t(live ? 'leaderboard.durThisWeek' : 'leaderboard.durThatWeek', { dur: Xp.dur(active) })) : '');
    let move = '';
    if (u.me && live && u.pos > 3 && u.prev != null && !weeklyReset()) {
      const d = u.prev - u.pos;
      if (d) move = `<span class="bd-move${d < 0 ? ' down' : ''}" title="${esc(t(d > 0 ? 'leaderboard.moveUp' : 'leaderboard.moveDown', { count: Math.abs(d) }))}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}</span>`;
    }
    const badge = window.Badges && u.badge ? window.Badges.small(u.badge, 22, u.me ? null : u.id) : '';
    const label = esc(`${t('leaderboard.rowAria', { pos: u.pos, name: u.name, who: u.me ? t('leaderboard.youAria') : u.friend ? t('leaderboard.friendAria') : '', level: u.level, rank: r.name, score: `${scoreText(u)} ${unit()}` })}${live && u.working ? `, ${t('leaderboard.codingNowAria')}` : ''}${fire ? `. ${fireText(fire)}` : ''}. ${t('leaderboard.opens')}`);
    return (
      `<button type="button" class="bd-row${u.me ? ' me' : ''}${u.pos <= 10 ? ' top' : ''}${fire ? ' fire' : ''}" data-open="${esc(u.id)}" style="--k:${k};--rc:${r.color}" aria-label="${label}">` +
      `${burn}<span class="bd-pos">${u.pos}${move}</span>${bdAvatar(u)}` +
      `<span class="bd-who"><span class="bd-l1"><span class="bd-name">${esc(u.name)}</span><i class="bd-tag">${tagText(u.tag)}</i>${Social.adminMark(u, 'row')}${u.me ? `<em class="bd-you">${esc(t('leaderboard.you'))}</em>` : ''}${u.friend ? BD_I.friend : ''}${badge}${flameMark(fire)}${u.me && u.anon ? `<em class="lb-hid" title="${esc(t('leaderboard.hiddenTip'))}">${esc(t('leaderboard.hidden'))}</em>` : ''}</span>` +
      `<span class="bd-l2">${gap ? `${gap} · ` : ''}${esc(t('cloud.id.lv', { level: u.level }))} · <span class="rk">${esc(r.name)}</span>${what ? ` · ${what}` : ''}</span></span>` +
      `${boardSparkHTML(u) || '<span></span>'}<span class="bd-score"${tokens() ? ` title="${Xp.num(u.tokens)} ${unit()}"` : ''}>${scoreText(u)}<i>${unit().toLocaleUpperCase(I18N.locale)}</i></span>${BD_I.chev}</button>`
    );
  }

  function tokensPickerHTML(c) {
    const opts = board && !board.error ? board.options || [] : [];
    const tools = (c && c.tools) || {};
    const all = Object.values(tools).reduce((a, n) => a + (n || 0), 0);
    const of = (k, pred) => [...new Set(opts.filter(pred).map((o) => o[k]))];
    const models = of('model', (o) => !tokPick.tool || o.tool === tokPick.tool);
    const efforts = of('effort', (o) => (!tokPick.tool || o.tool === tokPick.tool) && (!tokPick.model || o.model === tokPick.model)).filter(Boolean);
    if (tokPick.model && !models.includes(tokPick.model)) models.unshift(tokPick.model);
    if (tokPick.effort && !efforts.includes(tokPick.effort)) efforts.unshift(tokPick.effort);
    const chip = (id, label) => {
      const used = id && all ? tools[id] || 0 : 0;
      const pct = used ? (Math.round((100 * used) / all) || '<1') : null;
      return `<button type="button" class="bd-ai" role="radio" aria-checked="${tokPick.tool === id}" data-set="ai" data-v="${id}"${id ? ` style="--c:var(--ai-${id})"` : ''}${pct ? ` title="${esc(t('leaderboard.aiShare', { ai: AI_NAMES[id], pct }))}"` : ''}>${id ? '<i></i>' : ''}${label}${pct !== null ? `<em>${I18N.fmtNumber((pct) / 100, { style: 'percent' })}</em>` : ''}</button>`;
    };
    const sel = (k, any, list) =>
      `<select class="bd-pick" data-pick="${k}" aria-label="${esc(k === 'model' ? t('leaderboard.model') : t('leaderboard.effort'))}"><option value="">${esc(any)}</option>${list.map((v) => `<option value="${esc(v)}"${tokPick[k] === v ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
    return `<div class="bd-ais" role="radiogroup" aria-label="${esc(t('leaderboard.whichAi'))}">${chip('', esc(t('leaderboard.allAis')))}${chip('claude', 'Claude')}${chip('codex', 'Codex')}${chip('antigravity', 'Antigravity')}${chip('cursor', 'Cursor')}` +
      (tokPick.tool ? sel('model', t('leaderboard.anyModel', { ai: AI_NAMES[tokPick.tool] || tokPick.tool }), models) : '') +
      (tokPick.tool && (tokPick.model || tokPick.effort) && efforts.length ? sel('effort', t('leaderboard.anyEffort'), efforts) : '') +
      (picked() ? `<span class="bd-pick-note">${esc(t('leaderboard.pickNote'))}</span>` : '') + '</div>';
  }

  function rankHTML(all, c) {
    const me = board && !board.error ? board.me : all.find((p) => p.me);
    const top = all.length > 3 ? all.slice(0, 3) : [];
    let rest = all.slice(top.length);
    const far = !!(me && me.pos > 10 && top.length);
    const fold = far && !boardWhole;
    if (fold) rest = rest.filter((p) => p.pos <= 5 || Math.abs(p.pos - me.pos) <= 2);
    let list = '', last = top.length, k = 0;
    for (const p of rest) {
      if (p.pos !== last + 1) list += `<div class="bd-gap" role="separator">${esc(t('leaderboard.more', { n: p.pos - last - 1 }))}</div>`;
      list += boardRowHTML(p, all, k++);
      last = p.pos;
    }
    const live = isLiveWeek();
    const total = (board && !board.error && board.total) || all.length;
    const span = tokens() ? (boardBy === 'all' ? t('leaderboard.tokensEver') : t('leaderboard.tokens')) : boardBy === 'all' ? t('leaderboard.xpEver') : 'XP';
    const note = tokens() ? t('leaderboard.noteTokens') : t('leaderboard.noteXp');
    const cols = `<div class="bd-cols" aria-hidden="true"><span>#</span><span></span><span>${esc(t('leaderboard.hacker'))}</span><span>${boardBy === 'all' ? '' : esc(t('leaderboard.monSun'))}</span><span>${esc(span)}</span><span></span></div>`;
    const more = fold
      ? `<div class="bd-more"><button type="button" class="bd-glassbtn" data-all="1">${esc(total > 100 ? t('leaderboard.showTop100') : t('leaderboard.showAll', { n: Xp.num(total) }))}</button></div>`
      : far ? `<div class="bd-more"><button type="button" class="bd-glassbtn" data-all="0">${esc(t('leaderboard.showTop5'))}</button></div>` : '';
    const absent = me ? '' : tokens()
      ? `<p class="bd-foot">${esc(tokPick.tool || tokPick.model || tokPick.effort ? t('leaderboard.absentTokensPick') : t('leaderboard.absentTokens'))}</p>`
      : `<p class="bd-foot">${esc(t('leaderboard.absentXp'))}</p>`;
    const foot = boardFriends() && all.length < 2
      ? `<p class="bd-foot">${esc(t('leaderboard.addFriends'))}</p>`
      : `${absent}<p class="bd-foot">${esc(`${tokens() ? t('leaderboard.tokens') : 'XP'}: ${note}${live ? ` · ${t('leaderboard.weekResets')}` : boardBy === 'week' ? ` · ${t('leaderboard.final')}` : ''}`)}</p>`;
    const aboveMe = me && me.pos > 1 ? all.find((x) => x.pos === me.pos - 1) : null;
    const dockGap = aboveMe ? ` · ${score(aboveMe) > score(me) ? t('leaderboard.behind', { gap: gapText(score(aboveMe) - score(me)), pos: aboveMe.pos }) : t('leaderboard.level', { pos: aboveMe.pos })}` : '';
    const listLabel = `${boardFriends() ? t('leaderboard.youAndFriends') : t('leaderboard.everyoneLabel')}, ${boardBy === 'all' ? t('leaderboard.allTimeLower') : weekName(activeWeekStart(), weekBounds().current)}`;
    return (
      '<div class="bd-rank"><div class="bd-scroll"><div class="bd-track">' +
      (tokens() ? tokensPickerHTML(c) : '') +
      (top.length ? `<div class="bd-stage" role="group" aria-label="${esc(t('leaderboard.firstThree'))}">${boardChampHTML(top[1], 2)}${boardChampHTML(top[0], 1)}${boardChampHTML(top[2], 3)}</div>` : '') +
      `<div class="bd-list" role="list" aria-label="${esc(listLabel)}">${cols}${list}</div>${more}${foot}` +
      '</div></div>' +
      (me ? `<div class="bd-dock" hidden><button type="button" data-tome>${bdAvatar(me)}<b>#${me.pos}</b>${esc(t('leaderboard.youDock'))}<span>${scoreText(me)} ${unit()}${dockGap}</span>${BD_I.up}</button></div>` : '') +
      '</div>'
    );
  }

  function chartHTML(vals, { fmt, cls = '', labels, today = -1, top, flames, h = '4.75rem', jump }) {
    const max = top || Math.max(1, ...vals.map((v) => v || 0));
    return `<div class="bd-chart" style="--n:${vals.length};--h:${h}">` + vals.map((v, i) => {
      const later = v === null;
      const tag = jump ? 'button type="button"' : 'div';
      return `<${tag} class="bd-d ${cls}${i === today ? ' today' : ''}${later ? ' later' : ''}"${jump ? ` data-week="${esc(jump[i])}" title="${esc(t('leaderboard.openWeek'))}"` : ''} aria-label="${esc(labels[i].long)}: ${later ? esc(t('leaderboard.toCome')) : esc(fmt(v, true))}">` +
        `<em>${flames && v >= 5 * 3600 ? `<svg class="bd-fl" viewBox="0 0 10 12" role="img" aria-label="${esc(t('leaderboard.fivePlus'))}">${BD_I.flame.replace(/<\/?svg[^>]*>/g, '')}</svg>` : ''}${later || !v ? '' : fmt(v)}</em><span class="bd-col">` +
        `${later || !v ? '' : `<i class="bd-bar-in" style="height:${Math.max(4, (100 * v) / max).toFixed(1)}%;--k:${i}"></i>`}</span>` +
        `<span><b>${esc(labels[i].a)}</b>${esc(labels[i].b)}</span></${tag.split(' ')[0]}>`;
    }).join('') + '</div>';
  }

  function stackHTML(days, toolsByDay, totals, { today = -1, labels, h = '4.75rem' }) {
    const max = Math.max(1, ...days.map((v) => v || 0));
    const order = AI_ORDER.filter((a) => (totals[a] || 0) > 0).sort((a, b) => (totals[b] || 0) - (totals[a] || 0));
    return `<div class="bd-chart" style="--n:${days.length};--h:${h}">` + days.map((v, i) => {
      const later = v === null;
      const segs = order.map((a) => {
        const amt = toolsByDay && toolsByDay[a] ? toolsByDay[a][i] || 0 : totals[a] || 0;
        return amt > 0 ? `<i style="--c:var(--ai-${a});flex:${amt}"></i>` : '';
      }).join('');
      return `<div class="bd-d${i === today ? ' today' : ''}${later ? ' later' : ''}" aria-label="${esc(labels[i].long)}: ${later ? esc(t('leaderboard.toCome')) : esc(`${tok(v)} ${unit()}`)}"><em>${later || !v ? '' : tok(v)}</em><span class="bd-col">` +
        (later || !v ? '' : `<span class="bd-stack" style="height:${Math.max(4, (100 * v) / max).toFixed(1)}%;--k:${i}">${segs || `<i style="--c:var(--accent);flex:1"></i>`}</span>`) +
        `</span><span><b>${esc(labels[i].a)}</b>${esc(labels[i].b)}</span></div>`;
    }).join('') + '</div>';
  }

  function legendHTML(totals) {
    const sum = Object.values(totals || {}).reduce((a, b) => a + (b || 0), 0);
    if (!sum) return '';
    const order = AI_ORDER.filter((a) => (totals[a] || 0) > 0).sort((a, b) => (totals[b] || 0) - (totals[a] || 0));
    return `<div class="bd-legend">${order.map((a) => `<span><i style="--c:var(--ai-${a})"></i><b>${AI_NAMES[a]}</b>${I18N.fmtNumber((Math.round(((totals[a] || 0) * 100) / sum)) / 100, { style: 'percent' })}</span>`).join('')}</div>`;
  }

  function limitsCardHTML(live) {
    if (!live) {
      return `<section class="bd-wc"><div class="bd-wc-h"><span>${esc(t('leaderboard.limitsTitle'))}</span></div>` +
        `<p class="bd-note">${esc(t('leaderboard.limitsPast'))}</p></section>`;
    }
    const list = (typeof limitsByAI === 'function' ? limitsByAI() : []).filter((a) => !a.windows || a.windows.includes('week'));
    if (!list.length) return '';
    const rows = list.map((a) => {
      const w = a.week;
      const valid = w && Number.isFinite(w.pct) && (!w.resetsAt || w.resetsAt > Date.now());
      const name = `${esc(a.tool || AI_NAMES[a.id] || a.name)}${a.group ? ` · ${esc(a.group)}` : ''}`;
      if (!valid) return `<div class="bd-lim"><b>${name}</b><span>${esc(t('leaderboard.noNumber'))}</span></div>`;
      const used = Math.round(Math.max(0, Math.min(100, w.pct)));
      const cls = used >= 80 ? 'hot' : used >= 50 ? 'warn' : '';
      const resets = w.resetsAt && typeof resetAt === 'function' ? t('leaderboard.fillsAgain', { when: resetAt(w.resetsAt, true) }) : '';
      return `<div class="bd-lim"><b>${name}</b><i class="${cls}" role="img" aria-label="${esc(t('leaderboard.used', { pct: used }))}"><i style="width:${used}%"></i></i><span>${esc(t('leaderboard.used', { pct: used }))}</span>${resets ? `<small>${esc(resets)}</small>` : ''}</div>`;
    }).join('');
    return `<section class="bd-wc"><div class="bd-wc-h"><span>${esc(t('leaderboard.limitsTitle'))}</span><small>${esc(t('leaderboard.limitsSub'))}</small></div>${rows}</section>`;
  }

  function weekPaneHTML(all, c) {
    const me = board && !board.error ? board.me : all.find((p) => p.me);
    const bounds = weekBounds();
    const wStart = activeWeekStart();
    const live = isLiveWeek();
    const totalPeople = (board && !board.error && board.total) || all.length;
    const place = me ? `<span class="bd-chip${me.pos <= 3 ? ' gold' : ''}">${esc(t('leaderboard.place', { pos: me.pos, total: Xp.num(totalPeople) }))}</span>` : '';
    const friendsCount = Math.max(0, (board?.circle?.people ?? totalPeople) - 1);
    const whoLabel = esc(boardFriends() ? t('leaderboard.youAndN', { count: friendsCount }) : t('leaderboard.everyone'));
    const wkList = (boardWeeks?.weeks || []).slice().sort((a, b) => a.week.localeCompare(b.week));

    let head = '', cards = '', strip = '';
    if (boardBy === 'all') {
      const chartWeeks = wkList.slice(-12);
      const dm = (d) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
      const labels = chartWeeks.map((w) => ({
        a: w.week === bounds.current ? t('leaderboard.thisWeek') : dm(dayOf(w.week, 0)),
        b: w.week === bounds.current ? rangeText(w.week) : t('leaderboard.toDate', { date: dm(dayOf(w.week, 6)) }),
        long: `${weekName(w.week, bounds.current)}${weekSub(w.week, bounds.current) ? `, ${weekSub(w.week, bounds.current)}` : ''}`,
      }));
      const jump = chartWeeks.map((w) => w.week);
      const todayIdx = chartWeeks.findIndex((w) => w.week === bounds.current);
      const com = chartWeeks.map((w) => w.everyone || 0);
      const mine = chartWeeks.map((w) => (tokens() ? w.score || 0 : w.seconds || 0));
      const sum = (a) => a.reduce((x, y) => x + y, 0);
      const comTotal = sum(com);
      const mineTotal = sum(mine);
      head = `<div class="bd-eyebrow"><span>${esc(t('leaderboard.allTime'))}</span><small>${esc(t('leaderboard.sinceWeeks', { count: wkList.length }))}</small></div>`;
      cards =
        `<section class="bd-wc"><div class="bd-wc-h"><span>${whoLabel}</span><small>${boardFriends() ? '' : esc(t('leaderboard.nHackers', { n: Xp.num(totalPeople) }))}</small></div>` +
        `<div class="bd-big"><b>${tokens() ? tok(comTotal) : Xp.num(Math.round(comTotal / 3600))}</b><span>${esc(tokens() ? t('leaderboard.burnedTogether') : t('leaderboard.codedTogether'))}</span></div>` +
        (chartWeeks.length ? chartHTML(com, { fmt: (v, long) => (tokens() ? `${tok(v)}${long ? ` ${unit()}` : ''}` : t('cloud.age.h', { n: Math.round(v / 3600) })), labels, today: todayIdx, jump }) : '') +
        `<p class="bd-note">${esc(t('leaderboard.barNote'))}</p></section>` +
        `<section class="bd-wc"><div class="bd-wc-h"><span>${esc(t('leaderboard.you2'))}</span></div><div class="bd-big you"><b>${tokens() ? tok(mineTotal) : Xp.hours(mineTotal)}</b>` +
        `<span>${tokens() ? esc(unit()) : `${Xp.num(me?.xp || S?.xp?.total || 0)} XP`}</span><span class="bd-chips">${place}</span></div>` +
        (chartWeeks.length ? chartHTML(mine, { fmt: (v, long) => (tokens() ? `${tok(v)}${long ? ` ${unit()}` : ''}` : long ? Xp.dur(v) : shortH(v)), cls: 'you', labels, today: todayIdx, jump, h: '3.75rem' }) : '') + '</section>';
      strip = `<b>${tokens() ? tok(comTotal) : `${Xp.num(Math.round(comTotal / 3600))} ${esc(t('leaderboard.hShort'))}`}</b><span>${esc(t(tokens() ? 'leaderboard.stripAllTokens' : 'leaderboard.stripAllHours', { mine: tokens() ? tok(mineTotal) : Xp.hours(mineTotal) }))}</span>`;
    } else {
      const refDays = c?.days || me?.days || [];
      const sinceMonday = live ? (refDays.filter((v) => v !== null).length || (me?.daysEnd ? new Date(me.daysEnd + 'T00:00:00Z').getUTCDay() || 7 : new Date().getDay() || 7)) : 7;
      const todayIdx = live ? sinceMonday - 1 : -1;
      const labels = DOW.map((d, i) => ({
        a: live && i === todayIdx ? t('leaderboard.today') : d,
        b: String(dayOf(wStart, i).getUTCDate()),
        long: `${WEEKDAYS[i]} ${dayOf(wStart, i).getUTCDate()} ${MONTHS[dayOf(wStart, i).getUTCMonth()]}`,
      }));
      const leftText = live ? (sinceMonday === 7 ? t('leaderboard.startsTonight') : t('leaderboard.daysLeft', { count: 7 - sinceMonday })) : wStart === bounds.first ? t('leaderboard.finalFirst') : t('leaderboard.final');
      head = `<div class="bd-eyebrow"><span>${weekName(wStart, bounds.current)}${weekSub(wStart, bounds.current) ? ` · ${weekSub(wStart, bounds.current)}` : ''}</span><small>${esc(leftText)}</small></div>`;
      if (tokens()) {
        const src = boardFriends() && board?.circle ? board.circle : c;
        const comDays = (src?.days || Array(7).fill(0)).slice(0, 7).map((v, i) => (live && i >= sinceMonday ? null : v));
        const comTotal = src?.tokens ?? comDays.reduce((a, b) => a + (b || 0), 0);
        const comTools = src?.tools || {};
        const myTotal = me ? me.tokens : 0;
        const myByTool = board?.mine?.tools || null;
        const myTotals = {};
        if (myByTool) for (const [k, arr] of Object.entries(myByTool)) myTotals[k] = (arr || []).reduce((a, b) => a + (b || 0), 0);
        const myDays = weekDaysArray(me?.days || Array(7).fill(0), me?.daysEnd, live);
        const comHeadRight = boardFriends() ? '' : esc(t('leaderboard.nBurned', { n: Xp.num(src?.people || 0) }));
        cards =
          `<section class="bd-wc"><div class="bd-wc-h"><span>${whoLabel}</span><small>${comHeadRight}</small></div>` +
          `<div class="bd-big"><b>${tok(comTotal)}</b><span>${esc(t('leaderboard.burnedTogether'))}</span></div>${stackHTML(comDays, src?.byTool, comTools, { today: todayIdx, labels })}${legendHTML(comTools)}</section>` +
          `<section class="bd-wc"><div class="bd-wc-h"><span>${esc(t('leaderboard.you2'))}</span></div><div class="bd-big you"><b>${tok(myTotal)}</b><span>${esc(unit())}</span><span class="bd-chips">${place}</span></div>` +
          `${stackHTML(myDays, myByTool, myTotals, { today: todayIdx, labels, h: '3.75rem' })}${legendHTML(myTotals)}</section>` +
          limitsCardHTML(live);
        strip = `<b>${tok(comTotal)}</b><span>${esc(t('leaderboard.stripWeekTokens', { mine: tok(myTotal) }))}</span>`;
      } else {
        let src = c;
        let fallbackPeople = null;
        if (boardFriends()) {
          if (board?.circle) src = board.circle;
          else {
            const sums = Array(7).fill(0);
            let shownCount = 0;
            for (const u of all) {
              const wd = weekDaysArray(u.days, u.daysEnd, live);
              if (!wd) continue;
              shownCount++;
              wd.forEach((v, i) => { if (v) sums[i] += v; });
            }
            src = { seconds: sums.reduce((a, b) => a + b, 0), days: sums.map((v, i) => (live && i >= sinceMonday ? null : v)), people: shownCount };
            fallbackPeople = esc(t('leaderboard.showedHours', { n: shownCount }));
          }
        }
        const comDays = (src?.days || Array(7).fill(0)).slice(0, 7).map((v, i) => (live && i >= sinceMonday ? null : v));
        const comTotal = src?.seconds ?? comDays.reduce((a, b) => a + (b || 0), 0);
        const goal = !boardFriends() && c?.goal ? c.goal : 0;
        const done = goal > 0 && comTotal >= goal;
        const trend = !boardFriends() && live && c?.lastWeekSoFar >= 3600 ? Math.round((100 * (comTotal - c.lastWeekSoFar)) / c.lastWeekSoFar) : null;
        const mineDays = weekDaysArray(me?.days || Array(7).fill(0), me?.daysEnd, live);
        const mineSum = mineDays.reduce((a, b) => a + (b || 0), 0);
        let best = 0;
        mineDays.forEach((v, i) => { if ((v || 0) > (mineDays[best] || 0)) best = i; });
        const active = mineDays.filter((v) => v >= 1800).length;
        const xp = me ? me.week : 0;
        const comHeadRight = boardFriends() ? (fallbackPeople || '') : esc(t('leaderboard.nWorked', { n: Xp.num(c?.people || 0) }));
        cards =
          `<section class="bd-wc"><div class="bd-wc-h"><span>${whoLabel}</span><small>${comHeadRight}</small></div>` +
          `<div class="bd-big"><b data-count="${Math.round(comTotal / 3600)}">${Xp.num(Math.round(comTotal / 3600))}</b><span>${esc(t('leaderboard.codedTogether'))}</span></div>` +
          (goal ? `<div class="bd-goal${done ? ' done' : ''}"><i role="progressbar" aria-label="${esc(t('leaderboard.goalAria'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round((100 * comTotal) / goal))}"><i style="width:${Math.min(100, (100 * comTotal) / goal).toFixed(1)}%"></i></i>` +
            `<span>${done ? esc(t('leaderboard.goalDone', { n: Xp.num(Math.round(goal / 3600)) })) : withLinks('leaderboard.goalOf', { pct: `<b>${I18N.fmtNumber((Math.round((100 * comTotal) / goal)) / 100, { style: 'percent' })}</b>` }, { n: Xp.num(Math.round(goal / 3600)) })}</span></div>` : '') +
          (trend === null ? '' : `<p class="bd-facts">${withLinks(trend >= 0 ? 'leaderboard.trendMore' : 'leaderboard.trendLess', { b: `<b>${I18N.fmtNumber((Math.abs(trend)) / 100, { style: 'percent' })}</b>` })}</p>`) +
          chartHTML(comDays, { fmt: (v, long) => (long ? t('leaderboard.hours', { count: Math.round(v / 3600) }) : t('cloud.age.h', { n: Math.round(v / 3600) })), labels, today: todayIdx }) + '</section>' +
          `<section class="bd-wc"><div class="bd-wc-h"><span>${esc(t('leaderboard.you2'))}</span>${me && window.ShareCard ? `<button type="button" class="bd-share" data-share aria-haspopup="dialog" title="${esc(t('leaderboard.shareTip'))}">${ShareCard.icon}${esc(t('leaderboard.share'))}</button>` : ''}</div><div class="bd-big you"><b>${Xp.dur(mineSum)}</b><span>+${Xp.num(xp)} XP</span><span class="bd-chips">${place}</span></div>` +
          chartHTML(mineDays, { fmt: (v, long) => (long ? Xp.dur(v) : shortH(v)), cls: 'you', labels, today: todayIdx, flames: true, h: '3.75rem', top: Math.max(8 * 3600, ...mineDays.map((v) => v || 0)) }) +
          `<p class="bd-facts">${withLinks('leaderboard.activeDays', { n: `<b>${active}</b>` }, { count: active })}${mineSum ? ` · ${withLinks('leaderboard.bestDay', { day: `<b>${esc(labels[best].long.split(' ')[0])}</b>` }, { dur: Xp.dur(mineDays[best]) })}` : ''}</p></section>`;
        strip = `<b>${Xp.num(Math.round(comTotal / 3600))} ${esc(t('leaderboard.hShort'))}</b><span>${esc(t('leaderboard.stripWeekHours', { mine: Xp.dur(mineSum) }))}</span>`;
      }
    }

    if (wkList.length) {
      const recent = wkList.slice(-8).reverse();
      cards += `<section class="bd-wc"><div class="bd-wc-h"><span>${esc(t('leaderboard.yourWeeks'))}</span><small>${boardFriends() ? esc(t('leaderboard.amongFriends')) : ''}</small></div>` +
        recent.map((wk) => {
          const sel = boardBy === 'week' && wStart === wk.week;
          const wn = weekName(wk.week, bounds.current);
          const ws = weekSub(wk.week, bounds.current);
          const val = tokens() ? tok(wk.score || 0) : `+${Xp.num(wk.score || 0)} XP`;
          return `<button type="button" class="bd-past" data-week="${esc(wk.week)}" aria-current="${sel}" aria-label="${esc(`${wn}${ws ? `, ${ws}` : ''}: ${wk.place ? t('leaderboard.numberN', { n: wk.place }) : t('leaderboard.notOnBoard')}, ${tokens() ? `${tok(wk.score || 0)} ${unit()}` : `${Xp.num(wk.score || 0)} XP`}. ${t('leaderboard.opensWeek')}`)}">` +
            `<i class="bd-medal${wk.place && wk.place <= 3 ? ` m${wk.place}` : ''}">${wk.place ? `#${wk.place}` : '—'}</i><b>${esc(wn)}${ws ? `<small>${esc(ws)}</small>` : ''}</b>` +
            `<span>${val}</span><em>${esc(wk.final ? t('leaderboard.final') : t('leaderboard.soFar'))}</em></button>`;
        }).join('') + '</section>';
    }

    return `<aside class="bd-week${boardWeekOpen ? ' open' : ''}" aria-label="${esc(t('leaderboard.weekAria'))}"><div class="bd-wscroll">` +
      `${liveHTML()}<button type="button" class="bd-strip" aria-expanded="${boardWeekOpen}" data-strip>${strip}${BD_I.down}</button><div class="bd-wfull">${head}${cards}</div></div></aside>`;
  }

  function emptyBoardHTML(mode, live = '') {
    if (mode === 'loading') {
      const pod = [
        { cls: 'p2', av: '3.75rem', r: '.9375rem', step: '2.5rem' },
        { cls: 'p1', av: '5rem', r: '1.1875rem', step: '3.5rem' },
        { cls: 'p3', av: '3.75rem', r: '.9375rem', step: '1.75rem' },
      ];
      const cols = `<div class="bd-cols" aria-hidden="true"><span>#</span><span></span><span>${esc(t('leaderboard.hacker'))}</span><span>${boardBy === 'all' ? '' : esc(t('leaderboard.monSun'))}</span><span>${tokens() ? esc(t('leaderboard.tokens')) : 'XP'}</span><span></span></div>`;
      const skRow = () =>
        '<div class="bd-skrow"><i class="bd-skel" style="width:1.5rem;justify-self:end"></i><i class="bd-skel bd-sk-av"></i>' +
        '<span class="bd-sk-who"><i class="bd-skel" style="width:48%;height:.875rem"></i><i class="bd-skel" style="width:32%;height:.6875rem"></i></span>' +
        `${boardBy === 'all' ? '<span></span>' : '<i class="bd-skel bd-sk-spark"></i>'}<i class="bd-skel" style="width:4.5rem;justify-self:end"></i><span></span></div>`;
      const skBars = (heights) =>
        `<div class="bd-sk-bars">${heights.map((h) => `<i class="bd-skel" style="height:${h}%"></i>`).join('')}</div>`;
      return (
        `<div class="bd-rank"><div class="bd-scroll"><div class="bd-track" aria-busy="true" aria-label="${esc(t('leaderboard.loading'))}">` +
        (tokens() ? tokensPickerHTML(null) : '') +
        '<div class="bd-stage">' +
        pod.map((p) => `<div class="bd-champ ${p.cls}"><span class="bd-champ-top"><i class="bd-skel" style="width:${p.av};height:${p.av};border-radius:${p.r}"></i><i class="bd-skel" style="width:6rem;height:.8125rem;margin-top:.625rem"></i><i class="bd-skel" style="width:4.25rem;height:.6875rem;margin-top:.375rem"></i><i class="bd-skel" style="width:4.75rem;height:1rem;margin-top:.375rem"></i></span><i class="bd-skel" style="width:100%;height:${p.step};border-radius:.75rem .75rem 0 0"></i></div>`).join('') +
        '</div>' +
        `<div class="bd-list">${cols}${Array.from({ length: 7 }, skRow).join('')}</div>` +
        '</div></div></div>' +
        `<aside class="bd-week" aria-label="${esc(t('leaderboard.weekAria'))}"><div class="bd-wscroll">` +
        liveHTML() +
        '<div class="bd-strip"><i class="bd-skel" style="width:4rem;height:1.125rem"></i><i class="bd-skel" style="width:10rem;height:.8125rem"></i></div>' +
        '<div class="bd-wfull">' +
        '<div class="bd-eyebrow"><i class="bd-skel" style="width:7rem;height:.75rem"></i><i class="bd-skel" style="width:5rem;height:.75rem"></i></div>' +
        `<section class="bd-wc"><i class="bd-skel" style="display:block;width:5.5rem;height:.6875rem"></i><i class="bd-skel" style="display:block;width:9rem;height:2.25rem;margin-top:.5rem"></i>${skBars([45, 72, 58, 92, 66, 38, 80])}</section>` +
        `<section class="bd-wc"><i class="bd-skel" style="display:block;width:3rem;height:.6875rem"></i><i class="bd-skel" style="display:block;width:7rem;height:1.625rem;margin-top:.5rem"></i>${skBars([35, 62, 48, 84, 52, 24, 68])}</section>` +
        '<section class="bd-wc"><i class="bd-skel" style="display:block;width:5.5rem;height:.6875rem;margin-bottom:.75rem"></i><i class="bd-skel" style="display:block;height:1.875rem;margin-bottom:.375rem"></i><i class="bd-skel" style="display:block;height:1.875rem;margin-bottom:.375rem"></i><i class="bd-skel" style="display:block;height:1.875rem"></i></section>' +
        '</div></div></aside>'
      );
    }
    if (mode === 'offline') {
      return `<div class="bd-empty">${live}<div class="bd-ghost off"><i>2</i><i>1</i><i>3</i>${BD_I.cloud}</div><h2>${esc(t('leaderboard.offline1'))}</h2><p>${esc(t('leaderboard.offline2'))}</p></div>`;
    }
    if (mode === 'error') {
      return `<div class="bd-empty">${live}<h2>${esc(t('leaderboard.loadFailed'))}</h2><p>${esc(errorText(board.error))}</p></div>`;
    }
    if (boardFriends()) {
      return `<div class="bd-empty">${live}<div class="bd-ghost"><i>2</i><i>1</i><i>3</i><span class="bd-ember"></span></div>` +
        `<h2>${esc(t('leaderboard.raceTitle'))}</h2><p>${esc(t('leaderboard.raceBody'))}</p>` +
        `<button type="button" class="bd-primary" data-empty-act="friends">${esc(t('leaderboard.addFriendsBtn'))}</button></div>`;
    }
    return `<div class="bd-empty">${live}<div class="bd-ghost"><i>2</i><i>1</i><i>3</i><span class="bd-ember"></span></div>` +
      `<h2>${esc(t('leaderboard.openTitle'))}</h2><p>${esc(t('leaderboard.openBody'))}</p>` +
      `<button type="button" class="bd-primary" data-empty-act="new">${esc(t('leaderboard.newTerminal'))}</button></div>`;
  }

  function updateDock() {
    const d = views.board.querySelector('.bd-dock');
    const sc = views.board.querySelector('.bd-scroll');
    const mine = views.board.querySelector('.bd-row.me, .bd-champ.me');
    if (!d || !sc || !mine) return;
    const a = mine.getBoundingClientRect(), b = sc.getBoundingClientRect();
    d.hidden = a.bottom > b.top + 60 && a.top < b.bottom - 8;
  }

  function fitBoard() {
    const host = views.board.querySelector('.bd-in');
    const body = views.board.querySelector('.bd-body');
    if (!host || !body || !host.offsetParent) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    body.classList.toggle('bd-one', host.clientWidth / rem < 56);
    const rank = host.querySelector('.bd-rank');
    body.classList.toggle('bd-tight', !!rank && rank.clientWidth / rem < 44);
    updateDock();
  }

  function countUp(el, to) {
    if (!el || counted) return;
    counted = true;
    if (reduced()) return;
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 700);
      el.textContent = Xp.num(Math.round(to * (1 - (1 - k) ** 3)));
      if (k < 1 && el.isConnected) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function renderBoard() {
    const body = views.board.querySelector('.bd-body');
    const host = views.board.querySelector('.bd-in');
    const meta = views.board.querySelector('.cv-board > header .meta');
    if (!body || !host) return;
    const tests = window.SocialTest && S && SocialTest.on(S.version) && SocialTest.shown();
    setHTML(views.board.querySelector('.lb-tests'), tests ? (test() ? test().strip() : '') + SocialTest.strip() : '');

    const all = boardAll();
    const raw = board && !board.error ? board.community : null;
    const c = raw && window.Community ? Community.goalView(raw) : raw;
    const emptyFriends = !!(board && !board.error && boardFriends() && (all.length === 0 || (all.length === 1 && all[0].me)) && isLiveWeek());
    const emptyAll = !!(board && !board.error && all.length === 0);

    let content = '';
    let metaText = '';
    if (!board) {
      content = boardLoading ? emptyBoardHTML('loading') : '';
      metaText = t('common.loading');
    } else if (board.error) {
      const off = board.error === 'offline' || (S && S.reachable === false);
      content = emptyBoardHTML(off ? 'offline' : 'error', off ? '' : liveHTML());
      metaText = off ? t('leaderboard.metaOffline') : t('leaderboard.metaError');
    } else if (emptyFriends || emptyAll) {
      content = emptyBoardHTML('empty', liveHTML());
      metaText = t('leaderboard.metaNone');
    } else {
      content = rankHTML(all, c) + weekPaneHTML(all, c);
      const total = board.total || all.length;
      metaText = t(boardFriends() ? 'leaderboard.metaFriends' : 'leaderboard.metaAll', { n: Xp.num(total) });
    }

    body.classList.toggle('bd-enter', boardEnter && !reduced());
    // liveUpdate() patched the card in place and dropped the cache: this rebuild is the same page, so keep the list where it was.
    const keepTop = host.__h === null ? host.querySelector('.bd-scroll')?.scrollTop : null;
    setHTML(host, boardBarHTML() + content);
    if (keepTop) { const sc = host.querySelector('.bd-scroll'); if (sc) sc.scrollTop = keepTop; }
    liveFx();
    if (meta) meta.textContent = metaText;
    fitBoard();
    lightFires(host);
    host.querySelector('.bd-scroll')?.addEventListener('scroll', updateDock, { passive: true });
    if (fetched && !tokens() && c && isLiveWeek()) {
      countUp(host.querySelector('[data-count]'), Math.round((c.seconds || 0) / 3600));
      window.Community?.goalMoment(host.querySelector('.bd-goal.done'), c);
    }
  }

  function rowTops() {
    const m = new Map();
    views.board.querySelectorAll('.bd-row[data-open]').forEach((r) => m.set(r.dataset.open, r.getBoundingClientRect().top));
    return m;
  }
  function slide(before) {
    if (reduced()) return;
    views.board.querySelectorAll('.bd-row[data-open]').forEach((r) => {
      const was = before.get(r.dataset.open);
      if (was == null) return;
      const dy = was - r.getBoundingClientRect().top;
      if (Math.abs(dy) < 2) return;
      r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
    });
  }

  async function boardAction(e) {
    if (test()?.click(e.target)) return renderBoard();
    if (window.SocialTest?.click(e.target)) return renderBoard();
    if (e.target.closest('[data-share]')) return window.ShareCard?.open({ week: activeWeekStart(), from: 'board' });
    const t = e.target.closest('[data-set], [data-step], [data-now], [data-all], [data-tome], [data-strip], [data-week], [data-open], [data-empty-act]');
    if (!t) return;
    if (t.dataset.set) {
      const key = t.dataset.set, val = t.dataset.v;
      if (key === 'tab') {
        if (val === boardMetric) return;
        boardMetric = val === 'tokens' ? 'tokens' : 'xp';
        try { localStorage.setItem('lb-metric', boardMetric); } catch {}
        Object.assign(tokPick, { tool: '', model: '', effort: '' });
        boardWhole = false;
        await loadBoard(false, true);
      } else if (key === 'when') {
        const nextBy = val === 'all' ? 'all' : 'week';
        if (nextBy === boardBy) return;
        boardBy = nextBy;
        if (boardBy === 'week') boardWeek = boardLastWeek;
        try { localStorage.setItem('lb-by', boardBy); } catch {}
        boardWhole = false;
        await loadBoard(false, true);
      } else if (key === 'who') {
        const friends = val === 'friends';
        if (picked() || friends === friendsPref) return;
        friendsPref = friends;
        try { localStorage.setItem('lb-who', friends ? 'friends' : 'everyone'); } catch {}
        boardWhole = false;
        await loadBoard(false, true);
      } else if (key === 'ai') {
        if (val === tokPick.tool) return;
        Object.assign(tokPick, { tool: val, model: '', effort: '' });
        boardWhole = false;
        await loadBoard(false, false);
      }
      views.board.querySelector(`[data-set="${key}"][data-v="${val}"]`)?.focus();
      return;
    }
    if (t.dataset.step) {
      const bounds = weekBounds();
      const step = Number(t.dataset.step) * 7;
      let next = addDays(activeWeekStart(), step);
      if (next < bounds.first) next = bounds.first;
      if (next >= bounds.current) next = null;
      boardBy = 'week';
      boardWeek = next;
      boardLastWeek = next;
      boardWhole = false;
      try { localStorage.setItem('lb-by', 'week'); } catch {}
      await loadBoard(false, true);
      const b = views.board.querySelector(`.bd-step[data-step="${t.dataset.step}"]`);
      (b && !b.disabled ? b : views.board.querySelector('.bd-wklabel'))?.focus();
      return;
    }
    if (t.hasAttribute('data-now')) {
      boardBy = 'week';
      boardWeek = null;
      boardLastWeek = null;
      boardWhole = false;
      try { localStorage.setItem('lb-by', 'week'); } catch {}
      await loadBoard(false, true);
      views.board.querySelector('.bd-wklabel')?.focus();
      return;
    }
    if (t.dataset.week) {
      const bounds = weekBounds();
      const wk = t.dataset.week;
      boardBy = 'week';
      boardWeek = wk >= bounds.current ? null : wk;
      boardLastWeek = boardWeek;
      boardWhole = false;
      try { localStorage.setItem('lb-by', 'week'); } catch {}
      await loadBoard(false, true);
      return;
    }
    if (t.hasAttribute('data-all')) {
      boardWhole = t.dataset.all === '1';
      renderBoard();
      views.board.querySelector('.bd-more button')?.focus();
      return;
    }
    if (t.hasAttribute('data-tome')) {
      views.board.querySelector('.bd-row.me, .bd-champ.me')?.scrollIntoView({ block: 'center', behavior: reduced() ? 'instant' : 'smooth' });
      return;
    }
    if (t.hasAttribute('data-strip')) {
      boardWeekOpen = !boardWeekOpen;
      views.board.querySelector('.bd-week')?.classList.toggle('open', boardWeekOpen);
      t.setAttribute('aria-expanded', String(boardWeekOpen));
      return;
    }
    if (t.dataset.emptyAct === 'new') return $('newchat')?.click();
    if (t.dataset.emptyAct === 'friends') return window.GitView?.view('friends');
    if (t.dataset.open) return openPerson(t.dataset.open, t.querySelector('.bd-av'));
  }

  async function addFromBoard(u, button) {
    if (button) button.disabled = true;
    const r = await Social.request(Social.handle(u));
    if (r.error && r.error !== 'already_requested' && r.error !== 'already_friends') {
      if (button) button.disabled = false;
      return toast(REQUEST_ERRORS[r.error] || errorText(r.error));
    }
    Sfx.play('accept');
    if (r.friend || r.error === 'already_friends') u.friend = true;
    else u.requested = true;
    boardCache.clear();
    toast(u.friend ? t('leaderboard.nowFriends', { handle: Social.handle(u) }) : t('leaderboard.requestSent', { handle: Social.handle(u) }));
    if (shown === 'board') renderBoard();
  }

  async function toggleActivity() {
    if (!S.xp) return;
    const show = S.xp.show === false;
    const r = await Social.setActivity(show);
    if (r.error) return toast(errorText(r.error));
    S.xp = { ...S.xp, show };
    renderActivity();
    toast(show ? t('cloud.activity.on') : t('cloud.activity.off'));
    window.dispatchEvent(new Event('webpriv'));
  }

  // ---------- your ORB: the chip's number and its popover ----------
  const orbReduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // The capsule follows the balance. The minute's pay (kind `earn`), a change too small to read, or a refresh with no
  // change: the number counts up quietly (0.5 s), nothing else. Any other change (a refund, a grant, an attack's cost)
  // shows in the number's place, signed, for 1.1 s (amber and a light for a gain, red for a spend), then the old balance
  // counts to the new one. `delta`: the push's signed change (units); `kind`: its ledger kind.
  let orbT1 = 0, orbT2 = 0;
  function orbCount(n, from, to) {
    cancelAnimationFrame(orbAnim);
    if (from === to || orbReduced()) return void (n.textContent = orbNum(to));
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 500);
      n.textContent = orbNum(from + (to - from) * (1 - (1 - k) ** 3));
      if (k < 1 && n.isConnected) orbAnim = requestAnimationFrame(step);
    };
    orbAnim = requestAnimationFrame(step);
  }
  function paintOrb(delta, kind) {
    const o = orbNow();
    const chip = brand.querySelector('.orb-chip');
    if (!o || !chip) {
      if (o) ensureOrb();
      return;
    }
    const n = chip.querySelector('.orb-n'), tick = chip.querySelector('.orb-tick');
    // a change still showing: the new one starts from the number shown now
    const from = orbShown == null ? o.balance : orbShown;
    chip.setAttribute('aria-label', t('cloud.orb.aria', { amount: Social.orbText(o.balance) }));
    if (orbPopEl) orbPopFill();
    // A refresh that brings no new balance (a fire's or a cancel's answer right after its push, the friends list, the
    // popover's reload): nothing to show, and a change still on screen plays to its end instead of being cut short.
    if (!delta && o.balance === from) return;
    orbShown = o.balance;
    clearTimeout(orbT1);
    clearTimeout(orbT2);
    chip.classList.remove('delta', 'gain');
    if (kind === 'earn' || !delta || Math.abs(delta) < 100) return orbCount(n, from, o.balance);
    if (live) live.textContent = t('cloud.orb.live', { delta: Social.orbText(delta, true), balance: Social.orbText(o.balance) });
    cancelAnimationFrame(orbAnim);
    n.textContent = orbNum(from);
    // In the number's own format (+42.32, +123.45K): a long full figure would run over the icon. The live region says it whole.
    tick.textContent = `${delta < 0 ? '−' : '+'}${orbNum(Math.abs(delta))}`;
    tick.classList.toggle('neg', delta < 0);
    void chip.offsetWidth;
    chip.classList.add('delta');
    if (delta > 0) chip.classList.add('gain');
    orbT1 = setTimeout(() => {
      chip.classList.remove('delta');
      orbCount(n, from, o.balance);
    }, 1100);
    orbT2 = setTimeout(() => chip.classList.remove('gain'), 1300);
  }

  function orbPopFill() {
    const o = orbNow();
    if (!orbPopEl) return;
    if (!o) return orbPopClose();
    const T = (u) => Social.orbText(u);
    const capSec = (o.dailyCapMin || 0) * 60;
    const done = o.dailyCapMin && o.earnedTodaySeconds >= capSec;
    const row = (k, v, sub) => `<div class="orb-r"><span>${esc(k)}</span><b>${esc(v)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div>`;
    orbPopEl.innerHTML =
      `<div class="orb-bal"><img src="orb.png" alt=""><b>${T(o.balance)}</b><span>ORB</span></div>` +
      row(t('cloud.orb.earning'), `${T(o.ratePerHour)} ORB/h`, done ? t('cloud.orb.limitReached') : t('cloud.orb.onlyWork')) +
      (Number.isFinite(o.earnedToday) ? row(t('cloud.orb.earnedToday'), `+${T(o.earnedToday)}`, o.dailyCapMin ? t('cloud.orb.ofCap', { a: Xp.dur(Math.min(o.earnedTodaySeconds || 0, capSec)), b: Xp.dur(capSec) }) : '') : '') +
      row(t('cloud.orb.attackPrice'), `${T(o.attackPrice)} ORB`, t('cloud.orb.attackRefund')) +
      (Number.isFinite(o.nudgePrice) && o.nudgePrice > 0 ? row(t('cloud.orb.nudgePrice'), `${T(o.nudgePrice)} ORB`, t('cloud.orb.nudgeNote')) : '') +
      (o.shieldMin ? row(t('cloud.orb.shield'), t('cloud.orb.minutes', { n: o.shieldMin }), `${t('cloud.orb.afterHit')}${o.hitsPerDayMax ? ` · ${t('cloud.orb.hitsPerDay', { count: o.hitsPerDayMax })}` : ''}`) : '');
  }
  function orbPopClose() {
    if (!orbPopEl) return;
    orbPopEl.remove();
    orbPopEl = null;
    brand.querySelector('.orb-chip')?.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', orbPopOutside, true);
    document.removeEventListener('keydown', orbPopKey, true);
  }
  const orbPopOutside = (e) => {
    if (orbPopEl && !orbPopEl.contains(e.target) && !e.target.closest('.orb-chip')) orbPopClose();
  };
  const orbPopKey = (e) => {
    if (e.key === 'Escape' && orbPopEl) {
      e.stopPropagation();
      orbPopClose();
      brand.querySelector('.orb-chip')?.focus();
    }
  };
  function orbPop() {
    if (orbPopEl) return orbPopClose();
    const chip = brand.querySelector('.orb-chip');
    if (!chip || !orbNow()) return;
    orbPopEl = document.createElement('div');
    orbPopEl.className = 'orb-pop';
    orbPopEl.setAttribute('role', 'dialog');
    orbPopEl.setAttribute('aria-label', t('cloud.orb.title'));
    document.body.appendChild(orbPopEl);
    orbPopFill();
    const r = chip.getBoundingClientRect();
    orbPopEl.style.top = `${Math.round(r.bottom + 8)}px`;
    orbPopEl.style.left = `${Math.max(8, Math.min(innerWidth - orbPopEl.offsetWidth - 8, Math.round(r.left)))}px`;
    chip.setAttribute('aria-expanded', 'true');
    Social.loadOrb();
    document.addEventListener('pointerdown', orbPopOutside, true);
    document.addEventListener('keydown', orbPopKey, true);
  }
  Social.on((ev) => {
    if (ev.type === 'orb') paintOrb(ev.delta, ev.kind);
    else if (ev.type === 'orb_settings' || ev.type === 'orb_state' || ev.type === 'snapshot') paintOrb();
  });

  // Your XP changed (the daily bonus, a new level): show it now rather than at the next heartbeat.
  Social.on((ev) => {
    if (ev.type === 'xp' && ev.xp && S) {
      // A new level goes in the bell (inbox.js keeps them: there's no history of them).
      window.Inbox?.leveled(S.xp && S.xp.level, ev.xp.level);
      render({ ...S, xp: ev.xp });
    }
  });

  let lastReq = 0; // the Friends badge's requests a moment ago (it bumps when one comes)
  function badges() {
    // The bell counts the notes of the version that came by itself too, until they're opened, and your new badges and
    // levels (inbox.js).
    const req = Social.requests(), unread = Social.unread(), notes = Social.unreadNotes() + (wnUnread ? 1 : 0) + (window.Inbox ? Inbox.unseen() : 0);
    const show = (b, k) => {
      if (!b) return;
      b.textContent = k > 99 ? '99+' : k;
      b.hidden = !k;
    };
    // Friends: the requests waiting for an answer, never added to the unread (a request isn't a message); the unread
    // messages count there while no request waits. The icon's label says which; a new request bumps the count.
    const fb = document.querySelector('#activity [data-view=friends] .vs-badge');
    show(fb, req || unread);
    if (fb) {
      fb.classList.toggle('vs-req', !!req);
      if (req > lastReq && !reduced()) {
        fb.classList.remove('bump');
        void fb.offsetWidth;
        fb.classList.add('bump');
      }
      fb.parentElement.setAttribute('aria-label', req ? t('cloud.friends.abRequests', { count: req }) : unread ? t('cloud.friends.abUnread', { count: unread }) : t('git.ab.friends'));
    }
    lastReq = req;
    show(document.querySelector('#activity [data-view=notifications] .vs-badge'), notes);
    paintStatus();
  }
  Social.on(() => renderSocial());
  window.addEventListener('modmode', () => renderSocial());

  // Settings: the version and its updates. They download by themselves and go in when you step away (or at once, with
  // the switch); "check for updates" asks now, "update now" shows what's new and restarts into it.
  function renderInfo() {
    const el = q('.hk-info');
    if (!el) return;
    const status = S.updating
      ? `<em>${esc(S.updating + pct())}</em>`
      : S.update
        ? `<em class="${S.xpPaused ? 'bad' : ''}">${esc(S.update.version)} ${esc(S.updateReady ? t('cloud.info.ready') : t('cloud.info.downloading', { pct: pct() }))}${S.xpPaused ? ` · ${esc(t('cloud.info.xpPaused'))}` : ''}</em>`
        : S.checking
          ? `<em class="dim">${esc(t('cloud.info.checking'))}</em>`
          : S.checkedAt
            ? `<em class="dim">${esc(t('cloud.info.upToDate', { when: ago(S.checkedAt) }))}</em>`
            : '';
    setHTML(
      el,
      `<div class="hk-row"><span>${esc(t('cloud.info.version'))}</span><div class="hk-val"><b>${esc(S.version || '?')}</b>${status}` +
        `${window.WhatsNew?.on ? `<button type="button" class="hk-upd hk-wn" title="${esc(t('cloud.info.whatsNewTip'))}">${esc(t('cloud.info.whatsNew'))}</button>` : ''}</div></div>` +
        `<div class="hk-row"><span>${esc(t('cloud.info.updates'))}<small>${esc(t('cloud.info.updatesHint'))}</small></span><div class="hk-val">` +
        `<button type="button" class="hk-upd hk-check"${S.checking || S.updating ? ' disabled' : ''}>${esc(t('cloud.info.check'))}</button>` +
        `${S.update && !S.updating ? `<button type="button" class="hk-upd hk-now">${esc(t('cloud.update.now'))}</button>` : ''}</div></div>` +
        `<div class="hk-row"><span>${esc(t('cloud.info.right'))}<small>${esc(t('cloud.info.rightHint'))}</small></span>` +
        `<button type="button" class="hk-sw upd${S.updateRightAway ? ' on' : ''}" role="switch" aria-checked="${!!S.updateRightAway}" title="${esc(t('cloud.info.rightTip'))}"><i></i></button></div>`,
    );
    el.querySelector('.hk-check').onclick = () => call('checkUpdate').then((s) => s && render(s)).catch(() => toast(errorText('offline')));
    const now = el.querySelector('.hk-now');
    if (now) now.onclick = openUpdate;
    const wn = el.querySelector('.hk-wn');
    if (wn) wn.onclick = () => openWhatsNew();
    el.querySelector('.hk-sw.upd').onclick = () => call('updateRightAway', { on: !S.updateRightAway }).then((s) => s && render(s));
  }


  // ---------- themes ----------
  // Swift makes and applies the colours (Themes.swift, the "theme" handler); the list comes once, with every theme's
  // colours, for the theme view's pictures and for someone's card in their theme.
  const theme = (type, payload) => window.webkit.messageHandlers.theme.postMessage(Object.assign({ type }, payload || {}));
  let themes = null;
  const themeList = async () => themes || (themes = await theme('list').catch(() => null));
  // A theme's colours on one element and what's in it: its tokens, those made from them again (style.css makes them on
  // the root, from the root's), and its text colour.
  const themeStyle = (tokens) =>
    Object.entries(tokens).map(([k, v]) => `${k}:${v}`).join(';') +
    ';--panel:rgba(var(--panel-rgb),var(--glass-a));--line:rgba(var(--accent-rgb),0.32);--line-soft:rgba(var(--accent-rgb),0.13);color:var(--txt)';
  let themeAt = -1; // the card the arrow keys are on

  // Viktoria's own switch and Mischief level, above the theme cards (any theme). Native keeps both (Mascot.swift) and sets
  // window.__mascotEnabled / __mascotMischief, then fires 'mascotchange'; Settings > Appearance shows the same two.
  const MISCHIEF_NAMES = [0, 1, 2, 3].map((i) => t(`settings.mischief.${i}`));
  // Viktoria is downloaded on demand (Mascot.swift, MascotAsset): native sets window.__mascotAsset = {state, got, total,
  // reason}, state none | downloading | failed | ready, and fires 'mascotasset'. Without it (Windows, for now) she
  // counts as ready and nothing below shows. The same states paint the Themes row and Settings > Appearance (.mas-slot).
  const MAS_MB = 34;
  let masTotalSeen = 0;
  const masAsset = () => window.__mascotAsset || { state: 'ready' };
  const masReady = () => masAsset().state === 'ready';
  const masMB = (b) => Math.round(b / 1048576);
  const masSize = () => (masTotalSeen > 0 ? masMB(masTotalSeen) : MAS_MB);
  function masProg() {
    const s = masAsset();
    const total = Number(s.total) > 0 ? Number(s.total) : 0;
    if (total) masTotalSeen = total;
    const got = Math.max(0, Number(s.got) || 0);
    const pct = total ? Math.min(100, (got / total) * 100) : 0;
    return { pct, text: `${Math.floor(got / 1048576)} / ${masSize()} MB` };
  }
  const MAS_MARKUP = {
    none: () => `<button type="button" class="mas-btn mas-go">${esc(t('cloud.mascot.get', { mb: masSize() }))}</button>`,
    downloading: () => {
      const p = masProg();
      return (
        `<span class="mas-prog"><span class="mas-bar" role="progressbar" aria-label="${esc(t('cloud.mascot.downloading'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(p.pct)}"><i style="width:${p.pct}%"></i></span>` +
        `<span class="mas-num">${p.text}</span><button type="button" class="mas-x" aria-label="${esc(t('cloud.mascot.cancel'))}">\u2715</button></span>`
      );
    },
    failed: () => `<span class="mas-fail"><span>${esc(t('cloud.mascot.failed'))}</span><button type="button" class="mas-btn mas-go">${esc(t('common.retry'))}</button></span>`,
  };
  const masStateOf = () => masAsset().state;
  const masSlotHTML = () => {
    const st = masStateOf();
    return `<span class="mas-slot" data-st="${st}">${MAS_MARKUP[st] ? MAS_MARKUP[st]() : ''}</span>`;
  };
  let masLast = null;
  function masAnnounce(st) {
    if (masLast === null || st === masLast) { masLast = st; return; }
    masLast = st;
    const text = { downloading: t('cloud.mascot.downloading'), ready: t('cloud.mascot.ready'), failed: t('cloud.mascot.failedShort') }[st];
    if (!text) return;
    const live = masLiveEl();
    if (live) live.textContent = text;
  }
  // The live region is in the page from load, empty, so a screen reader is watching it when its text changes.
  function masLiveEl() {
    let live = document.getElementById('mas-live');
    if (!live && document.body) {
      live = document.createElement('div');
      live.id = 'mas-live';
      live.className = 'sr-only';
      live.setAttribute('aria-live', 'polite');
      document.body.appendChild(live);
    }
    return live;
  }
  masLiveEl();
  document.addEventListener('DOMContentLoaded', masLiveEl);
  let masFocusRoot = null; // after Remove: the Settings group whose Get button takes the focus
  // Repaints every slot: its markup only when the state changes (so focus stays put), its numbers on every tick.
  function masPaint() {
    const st = masStateOf();
    let refocus = null;
    document.querySelectorAll('.mas-slot').forEach((slot) => {
      if (slot.dataset.st !== st) {
        const had = slot.contains(document.activeElement);
        slot.dataset.st = st;
        slot.innerHTML = MAS_MARKUP[st] ? MAS_MARKUP[st]() : '';
        if (had) refocus = slot;
      } else if (st === 'downloading') {
        const p = masProg();
        const bar = slot.querySelector('.mas-bar');
        if (bar) {
          bar.setAttribute('aria-valuenow', String(Math.round(p.pct)));
          bar.firstElementChild.style.width = `${p.pct}%`;
        }
        const num = slot.querySelector('.mas-num');
        if (num) num.textContent = p.text;
      }
    });
    document.querySelectorAll('.mas-when-ready').forEach((el) => (el.hidden = !masReady()));
    document.querySelectorAll('.mas-rm-wrap').forEach((el) => {
      el.hidden = !(window.__mascotAsset && masReady());
      const mb = el.querySelector('.mas-mb');
      if (mb) mb.textContent = String(masSize());
    });
    // Focus follows the control that stood where the pressed one was: Get/Cancel to the next button, or to the ready
    // switch once she is downloaded; after Remove, to the Get button.
    if (refocus) {
      const root = refocus.closest('.th-mascot, .st-group') || document;
      (refocus.querySelector('button') || (st === 'ready' ? root.querySelector('.th-mas-sw, .st-mascot') : null))?.focus();
    }
    if (masFocusRoot && st === 'none') {
      masFocusRoot.querySelector('.mas-go')?.focus();
      masFocusRoot = null;
    }
    masAnnounce(st);
  }
  window.MascotUI = { slot: masSlotHTML, ready: masReady, paint: masPaint };
  const mascotIsOn = () => window.__mascotEnabled === true && masReady();
  const mascotLevel = () => {
    const n = Number(window.__mascotMischief);
    return Number.isInteger(n) && n >= 0 && n <= 3 ? n : 3;
  };
  const mascotPost = (msg) => window.webkit?.messageHandlers?.radar?.postMessage(msg);
  function mascotRow() {
    const on = mascotIsOn();
    return (
      `<div class="th-mascot"><div class="th-mas-main"><span class="th-mas-l"><b>Viktoria</b><small>${esc(t('settings.mascot.hint'))}</small></span>` +
      `${masSlotHTML()}<button type="button" class="hk-sw th-mas-sw mas-when-ready${on ? ' on' : ''}" role="switch" aria-checked="${on}" title="${esc(t('settings.mascot.show'))}"${masReady() ? '' : ' hidden'}><i></i></button></div>` +
      `<div class="th-mas-more"${on ? '' : ' hidden'}><span class="th-mas-l"><b>${esc(t('settings.mascot.mischief'))}</b><small>${esc(t('settings.mascot.mischiefHint'))}</small></span>` +
      `<span class="lb-seg ui-seg th-mischief">${MISCHIEF_NAMES.map((n, i) => `<button type="button" data-level="${i}" class="${i === mascotLevel() ? 'on' : ''}">${n}</button>`).join('')}</span>` +
      `<small class="th-mas-credit">Model: Mei Sakuraniwa © ProjectCorelinjp</small></div></div>`
    );
  }
  function mascotPaint() {
    const on = mascotIsOn();
    document.querySelectorAll('.th-mas-sw').forEach((b) => {
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    document.querySelectorAll('.th-mas-more').forEach((el) => (el.hidden = !on));
    document.querySelectorAll('.th-mischief button').forEach((b) => b.classList.toggle('on', Number(b.dataset.level) === mascotLevel()));
    masPaint();
  }
  window.addEventListener('mascotchange', mascotPaint);
  window.addEventListener('mascotasset', mascotPaint);
  document.addEventListener('click', (e) => {
    // The download's buttons (here and in Settings > Appearance): native does the work and reports back; the page
    // shows the next state at once.
    const asset = (state, msg) => {
      window.__mascotAsset = { state, got: 0, total: 0 };
      window.dispatchEvent(new Event('mascotasset'));
      mascotPost({ type: msg });
    };
    if (e.target.closest?.('.mas-go')) return asset('downloading', 'mascotGet');
    if (e.target.closest?.('.mas-x')) return asset('none', 'mascotCancel');
    if (e.target.closest?.('.mas-remove')) {
      window.__mascotEnabled = false;
      masFocusRoot = e.target.closest('.st-group');
      asset('none', 'mascotRemove');
      window.dispatchEvent(new Event('mascotchange'));
      return;
    }
    if (e.target.closest?.('.th-mas-sw')) {
      const on = !mascotIsOn();
      window.__mascotEnabled = on;
      window.dispatchEvent(new Event('mascotchange'));
      mascotPost({ type: 'mascotEnabled', on });
      return;
    }
    const b = e.target.closest?.('.th-mischief button[data-level]');
    if (!b) return;
    const level = Number(b.dataset.level);
    window.__mascotMischief = level;
    window.dispatchEvent(new Event('mascotchange'));
    mascotPost({ type: 'mascotMischief', level });
  });

  function themeCard(th, kept) {
    const k = th.tokens, a = (i) => k[`--a${i}`];
    const vars = {
      '--t-bg': k['--bg'], '--t-panel': `rgb(${k['--panel-rgb']})`, '--t-acc': k['--accent'], '--t-soft': k['--accent-soft'], '--t-txt': k['--txt'],
      '--t-dim': k['--dim'], '--t-cyan': k['--cyan'], '--t-warn': k['--warn'], '--t-code': k['--code-bg'], '--t-fg': k['--code-fg'], '--t-cur': k['--code-cursor'],
    };
    const style = Object.entries(vars).map(([n, v]) => `${n}:${v}`).join(';');
    return (
      `<button type="button" class="th-card${th.id === kept ? ' on' : ''}" data-id="${esc(th.id)}" style="${esc(style)}">` +
      '<span class="th-shot"><span class="th-top"><i></i><b>ORBITERM</b><em></em></span>' +
      '<span class="th-side"><i class="busy"></i><i class="idle"></i><i class="wait"></i></span>' +
      `<span class="th-term"><span><b style="color:${a(2)}">❯</b> git status</span><span style="color:${a(1)}">  modified: app.js</span>` +
      `<span style="color:${a(2)}">  new file: themes.json</span><span><b style="color:${a(4)}">~/repo</b> <b style="color:${a(5)}">main</b> <i class="cur"></i></span></span>` +
      `<span class="th-pal">${Array.from({ length: 16 }, (_, i) => `<i style="background:${a(i)}"></i>`).join('')}</span></span>` +
      `<span class="th-name">${esc(th.name)}<em>${th.id === kept ? esc(t('cloud.themes.active')) : ''}</em></span>` +
      '</button>'
    );
  }

  // The themes view: each theme as a small picture of the app in its own colours. Pointing at one or moving to it with
  // the arrow keys only highlights it (a live preview of the whole app made it lag); a click (or ↩) applies and keeps it.
  async function openThemes() {
    const el = views.themes;
    const list = await themeList();
    if (shown !== 'themes') return;
    if (!list || !list.themes) return setHTML(el, `<section class="panel cv-themes"><header><span class="tag">${esc(t('cloud.view.themes'))}</span></header><div class="mn-empty">${esc(t('cloud.themes.failed'))}</div></section>`);
    el.innerHTML =
      `<section class="panel cv-themes"><header><span class="tag">${esc(t('cloud.view.themes'))}</span><span class="meta">${esc(t('cloud.themes.meta', { count: list.themes.length }))}${MACHINE === 'PC' ? ` · ${esc(t('cloud.themes.orbitKeeps'))}` : ''}</span></header>` +
      mascotRow() +
      `<div class="body th-grid">${list.themes.map((t) => themeCard(t, list.chosen)).join('')}</div></section>`;
    const cards = [...el.querySelectorAll('.th-card')];
    themeAt = -1;
    const mark = (i) => {
      themeAt = i;
      cards.forEach((c, j) => c.classList.toggle('hot', j === i));
    };
    const keep = (card) => {
      list.chosen = card.dataset.id;
      // Kept (themechange doesn't come for the one already showing): a theme can play its intro now.
      theme('choose', { id: list.chosen }).then(() => {
        Hooks.pulse('theme-kept', { value: card.dataset.id }, { ms: 1500 });
        Sfx.play('theme-kept');
      });
      cards.forEach((c) => {
        c.classList.toggle('on', c === card);
        c.querySelector('.th-name em').textContent = c === card ? t('cloud.themes.active') : '';
      });
    };
    cards.forEach((card, i) => {
      card.onmouseenter = () => {
        mark(i);
      };
      card.onclick = () => keep(card);
    });
    el.querySelector('.th-grid').onmouseleave = () => {
      mark(-1);
    };
    el.__keys = (e) => {
      const cols = getComputedStyle(el.querySelector('.th-grid')).gridTemplateColumns.split(' ').length;
      const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
      if (step) {
        e.preventDefault();
        const i = Math.max(0, Math.min(cards.length - 1, themeAt < 0 ? cards.findIndex((c) => c.dataset.id === list.chosen) : themeAt + step));
        mark(i);
        cards[i].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && themeAt >= 0) {
        e.preventDefault();
        keep(cards[themeAt]);
      }
    };
  }

  // ---------- the activity bar's views (git.js): the leaderboard and the themes, where the dashboard's middle is ----------
  const views = {};
  for (const v of [...(window.Notes ? ['notes'] : []), 'friends', 'profile', 'board', 'themes', 'notifications', ...(window.Roadmap ? ['roadmap'] : []), ...(window.Cleanup ? ['cleanup'] : [])]) {
    const el = document.createElement('section');
    el.id = `${v}-view`;
    el.className = 'cv';
    document.getElementById('app').appendChild(el);
    views[v] = el;
  }
  views.board.innerHTML =
    `<section class="panel cv-board"><header><span class="tag">${esc(t('cloud.view.leaderboard'))}</span><span class="meta"></span></header>` +
    '<div class="body bd-body"><div class="lb-tests"></div><div class="bd-in"></div><div id="bd-live" class="sr-only" aria-live="polite"></div></div></section>';
  {
    const bdBody = views.board.querySelector('.bd-body');
    bdBody.addEventListener('click', boardAction);
    bdBody.addEventListener('change', (e) => {
      const k = e.target.closest('[data-pick]')?.dataset.pick;
      if (!k || !(k in tokPick)) return;
      tokPick[k] = e.target.value;
      if (k === 'model') tokPick.effort = '';
      loadBoard(false, false).then(() => {
        bdBody.querySelector(`[data-pick="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
      });
    });
    bdBody.addEventListener('keydown', (e) => {
      if (e.target.closest?.('select, input, textarea')) return;
      if (e.target.closest?.('.bd-wklabel') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const b = bdBody.querySelector(`.bd-step[data-step="${e.key === 'ArrowLeft' ? -1 : 1}"]`);
        if (b && !b.disabled) {
          e.preventDefault();
          b.click();
          setTimeout(() => bdBody.querySelector('.bd-wklabel')?.focus(), 30);
        }
        return;
      }
      const radio = e.target.closest?.('[role="radio"]');
      if (radio && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const sib = [...radio.parentElement.querySelectorAll('[role="radio"]')];
        const next = sib[(sib.indexOf(radio) + (e.key === 'ArrowRight' ? 1 : sib.length - 1)) % sib.length];
        if (next) {
          e.preventDefault();
          next.click();
        }
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || ((e.key === 'Home' || e.key === 'End') && e.target.closest?.('.bd-rank'))) {
        const rows = ['.bd-champ.p1', '.bd-champ.p2', '.bd-champ.p3']
          .map((s) => bdBody.querySelector(`${s}:not(:disabled)`))
          .filter(Boolean)
          .concat([...bdBody.querySelectorAll('button.bd-row')]);
        if (!rows.length) return;
        const i = rows.indexOf(document.activeElement);
        e.preventDefault();
        const nextIdx = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)));
        rows[nextIdx].focus();
      }
    });
    if (window.ResizeObserver) new ResizeObserver(fitBoard).observe(bdBody.querySelector('.bd-in'));
    addEventListener('staging-tests', () => shown === 'board' && renderBoard());
  }
  // The Roadmap: what comes next, and the users' votes on it (roadmap.js).
  if (views.roadmap) window.Roadmap.mount(views.roadmap);
  // Every note as a small panel on a board (notes.js).
  if (views.notes) window.Notes.mountBoard(views.notes);
  const fq = (sel) => views.friends.querySelector(sel);
  const MOD_KEY = window.__platform === 'win32' ? 'Ctrl+F' : '⌘F';
  views.friends.innerHTML =
    `<section class="panel cv-friends"><header><span class="tag">${esc(t('cloud.view.friends'))}</span><span class="meta"></span></header><div class="body">` +
    // You, and "Add a friend" beside you.
    '<div class="fr-top"><div class="me-card-host"></div>' +
    `<div class="fr-addc"><div class="fr-addh">${FR_IC.addp}<span>${esc(t('cloud.friends.addTitle'))}</span>` +
    `<span class="fr-yours">${esc(t('cloud.friends.yours'))}<button class="fr-cp" type="button" data-copy-tag title="${esc(t('cloud.friends.copyTip'))}">${FR_IC.copy}<span class="fr-cp-t"></span></button></span></div>` +
    `<div class="fr-addrow"><label class="fr-field"><input class="mn-handle-in" maxlength="21" spellcheck="false" autocomplete="off" placeholder="${esc(t('cloud.friends.addPlaceholder'))}" aria-label="${esc(t('cloud.friends.addTitle'))}"></label>` +
    `<button class="fr-btn go mn-send" type="button" disabled>${esc(t('cloud.friends.sendRequest'))}</button></div>` +
    '<p class="fr-note mn-add-status" aria-live="polite"></p></div></div>' +
    // The requests' shelf (only while there are any), then your friends.
    '<div class="fr-shelf-host"></div>' +
    `<div class="fr-fhead" hidden><div class="fr-sec">${esc(t('cloud.friends.title'))} <span class="n fr-count"></span></div>` +
    `<div class="fr-seg" role="group" aria-label="${esc(t('cloud.friends.title'))}"><button type="button" data-seg="all">${esc(t('cloud.friends.segAll'))} <span class="c"></span></button>` +
    `<button type="button" data-seg="online">${esc(t('cloud.friends.segOnline'))} <span class="c"></span></button></div>` +
    `<label class="fr-field fr-find">${FR_IC.search}<input class="fr-find-in" maxlength="40" spellcheck="false" autocomplete="off" placeholder="${esc(t('cloud.friends.search'))}" aria-label="${esc(t('cloud.friends.search'))}">` +
    `<kbd class="fr-kc">${MOD_KEY}</kbd><button class="fr-find-x" type="button" hidden aria-label="${esc(t('cloud.friends.searchClear'))}" title="${esc(t('cloud.friends.searchClear'))}">${FR_IC.clear}</button></label></div>` +
    '<div class="mn-list mn-friends"></div></div></section>';
  views.friends.addEventListener('click', listAction);
  views.friends.addEventListener('click', async (e) => {
    if (e.target.closest('[data-me=open]')) return openProfile({ id: 'me', from: 'friends' });
    const seg = e.target.closest('[data-seg]');
    if (seg) {
      frSeg = seg.dataset.seg;
      return renderSocial();
    }
    if (e.target.closest('.fr-find-x')) {
      const find = fq('.fr-find-in');
      find.value = '';
      renderSocial();
      return find.focus();
    }
    if (e.target.closest('[data-copy-tag]') && S && S.hackerName) {
      const text = `${S.hackerName}${tagText(S.tag)}`;
      try {
        await navigator.clipboard.writeText(text);
        toast(t('cloud.friends.copied', { text }));
      } catch {}
    }
  });
  // The keys (spec §1): arrows move through the requests and the friends by where they sit; Return accepts a request or
  // opens a friend's chat; Cmd+Backspace declines a request (or takes back one you sent).
  views.friends.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('.me-card')) {
      e.preventDefault();
      return openProfile({ id: 'me', from: 'friends' });
    }
    const item = e.target.matches?.('.rq-card, .fr-tile') ? e.target : null;
    if (!item || e.altKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (item.classList.contains('fr-tile')) return Social.openChat(item.dataset.id);
      return item.querySelector('[data-act=accept]')?.click();
    }
    if (e.key === 'Backspace' && (window.__platform === 'win32' ? e.ctrlKey : e.metaKey) && item.classList.contains('rq-card')) {
      e.preventDefault();
      return item.querySelector('[data-act=decline], [data-act=cancel]')?.click();
    }
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!dir || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    const all = [...views.friends.querySelectorAll('.rq-card, .fr-tile')];
    const at = item.getBoundingClientRect();
    const cx = at.left + at.width / 2, cy = at.top + at.height / 2;
    let best = null, bestScore = Infinity;
    for (const el of all) {
      if (el === item) continue;
      const b = el.getBoundingClientRect();
      const x = b.left + b.width / 2 - cx, y = b.top + b.height / 2 - cy;
      // Only what lies that way; the nearest, the line it's on counting most.
      if (dir[0] ? Math.sign(x) !== dir[0] || Math.abs(x) < 4 : Math.sign(y) !== dir[1] || Math.abs(y) < 4) continue;
      const score = dir[0] ? Math.abs(x) + Math.abs(y) * 4 : Math.abs(y) * 4 + Math.abs(x);
      if (score < bestScore) (best = el), (bestScore = score);
    }
    best?.focus();
    best?.scrollIntoView({ block: 'nearest' });
  });
  // Cmd+F (Ctrl+F on Windows) on Friends, and Edit › Find… there (RadarView.swift asks chats.js, which passes it on): the
  // search over your friends.
  const findFriends = () => {
    if (shown !== 'friends' || modal || fq('.fr-fhead').hidden) return false;
    const find = fq('.fr-find-in');
    find.focus();
    find.select();
    return true;
  };
  document.addEventListener('keydown', (e) => {
    if (e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f') return;
    if (!(window.__platform === 'win32' ? e.ctrlKey && !e.metaKey : e.metaKey && !e.ctrlKey)) return;
    if (findFriends()) e.preventDefault();
  });
  // Profile page (profile.js): the page, and the "Edit profile" panel on its right while it's open (profile-edit.js).
  views.profile.innerHTML =
    `<section class="panel cv-me"><header><span class="tag">${esc(t('cloud.view.profile'))}</span><span class="meta"></span></header><div class="body me-host"></div></section>` +
    '<aside class="pe" aria-labelledby="pe-title" hidden></aside>';
  views.profile.addEventListener('click', (e) => {
    const b = e.target.closest('[data-me]');
    if (b && b.dataset.me === 'edit') window.ProfileEdit?.open();
    if (b && b.dataset.me === 'share') share({ from: 'profile' });
  });
  // Your badges came in or changed: your card on Friends shows the one you display and how many you have.
  window.Badges?.on(() => shown === 'friends' && meCard());
  // A double click on a friend (not on their buttons) opens the chat.
  views.friends.addEventListener('dblclick', (e) => {
    const row = e.target.closest('.mn-friends .mn-row');
    if (row && !e.target.closest('button')) Social.openChat(row.dataset.id);
  });
  views.friends.addEventListener('contextmenu', friendMenu);
  views.friends.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.mn-ctx')) fq('.mn-ctx')?.remove();
  });
  // Friends: add one by name#tag.
  {
    const add = fq('.mn-handle-in'), send = fq('.mn-send');
    add.addEventListener('input', () => {
      if (add.value !== autoFill) autoFill = null;
      addHint();
    });
    const request = async () => {
      const v = add.value.trim();
      if (!ADD_RE.test(v)) return;
      send.disabled = true;
      const r = await Social.request(v);
      if (r.error) {
        send.disabled = false;
        return addSay('bad', `<span>${esc(REQUEST_ERRORS[r.error] || errorText(r.error))}</span>`);
      }
      add.value = '';
      autoFill = null;
      addSay('ok', `${FR_IC.check}<span>${r.friend ? esc(t('leaderboard.nowFriends', { handle: Social.handle(r.friend) })) : I18N.html('cloud.friends.addSent', { handle: Social.handle(r.request.to) })}</span>`);
      // The waiting card comes in on the shelf with a ring.
      if (r.request) {
        freshReq.add(r.request.id);
        renderSocial();
      }
    };
    send.onclick = request;
    add.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) request();
    });
  }
  // Friends: the search box filters the list as you type; Esc with something typed empties it first (the full list is back).
  {
    const find = fq('.fr-find-in');
    let soon = 0; // one redraw once typing pauses, not one per key (a long list redraws every card)
    find.addEventListener('input', () => {
      clearTimeout(soon);
      soon = setTimeout(renderSocial, 80);
    });
    find.addEventListener('keydown', (e) => {
      // A menu or a card open over the list (right click, nickname, remove) keeps Esc for itself; so does an IME.
      if (e.key !== 'Escape' || e.isComposing || !find.value || modal || views.friends.querySelector('.mn-ctx, .mn-confirm')) return;
      clearTimeout(soon);
      e.stopPropagation();
      find.value = '';
      renderSocial();
    });
  }
  // A friend request while you're elsewhere in the app: a banner under the top bar, in the middle, that waits for an answer
  // (Accept, Decline) or for Later, which folds it into the Friends badge. Not in Do Not Disturb, not on Friends (its shelf
  // has it). The corner notice (messages.js) still comes as before; the banner stays after it has gone.
  const ban = document.createElement('div');
  ban.className = 'fr-ban';
  ban.hidden = true;
  ban.setAttribute('role', 'region');
  ban.setAttribute('aria-label', t('cloud.friends.requestsTitle'));
  document.body.appendChild(ban);
  // Said once per arrival to VoiceOver (spec §1 Accessibility).
  const frSaid = document.createElement('div');
  frSaid.className = 'sr-only';
  frSaid.setAttribute('aria-live', 'polite');
  document.body.appendChild(frSaid);
  let banId = null;
  function renderBanner() {
    const s = Social.state();
    const r = banId && s && s.incoming.find((x) => x.id === banId);
    if (!r || shown === 'friends' || Social.dnd()) {
      banId = null;
      ban.hidden = true;
      return;
    }
    const p = r.from, more = s.incoming.length - 1, mu = p.mutual;
    const bits = [
      p.level ? `${t('xp.level.short', { level: p.level })} · ${Xp.rank(p.level).name}` : '',
      mu ? (mu.count ? t('cloud.friends.mutual', { count: mu.count }) : t('cloud.friends.mutualNone')) : '',
      more > 0 ? t('cloud.friends.moreWaiting', { count: more }) : '',
    ].filter(Boolean).join(' · ');
    setHTML(ban,
      `${frPic(p, 44, 'off', p.level)}<div class="fr-ban-tx"><b>${esc(t('cloud.friends.wantsYou', { handle: Social.handle(p) }))}</b>${bits ? `<span>${esc(bits)}</span>` : ''}</div>` +
      `<div class="fr-ban-acts"><button class="fr-btn go" type="button" data-ban="accept">${FR_IC.check}${esc(t('cloud.friends.accept'))}</button>` +
      `<button class="fr-btn gh" type="button" data-ban="decline">${esc(t('cloud.friends.decline'))}</button>` +
      `<button class="fr-btn qt" type="button" data-ban="later">${esc(t('cloud.friends.later'))}</button></div>`);
    const top = document.getElementById('top')?.getBoundingClientRect().bottom || 56;
    ban.style.top = `${Math.round(top + 8)}px`;
    ban.hidden = false;
  }
  // Later: the banner shrinks into the Friends icon, where the request's count stays.
  function foldBanner() {
    banId = null;
    const icon = document.querySelector('#activity [data-view=friends]');
    if (!icon || reduced()) return void (ban.hidden = true);
    const a = ban.getBoundingClientRect(), b = icon.getBoundingClientRect();
    ban.style.setProperty('--fx', `${Math.round(b.left + b.width / 2 - (a.left + a.width / 2))}px`);
    ban.style.setProperty('--fy', `${Math.round(b.top + b.height / 2 - (a.top + a.height / 2))}px`);
    ban.classList.add('fold');
    setTimeout(() => {
      ban.classList.remove('fold');
      if (!banId) ban.hidden = true;
    }, 320);
  }
  ban.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ban]');
    if (!b || !banId) return;
    if (b.dataset.ban === 'later') return foldBanner();
    const id = banId, btns = [...ban.querySelectorAll('button')];
    btns.forEach((x) => (x.disabled = true));
    const accept = b.dataset.ban === 'accept';
    const r = await (accept ? Social.accept(id) : Social.dismiss(id));
    btns.forEach((x) => (x.disabled = false));
    if (r.error) return toast(errorText(r.error));
    Sfx.play(accept ? 'accept' : 'decline');
    if (accept && r.friend) {
      toast(t('leaderboard.nowFriends', { handle: Social.handle(r.friend) }));
      Social.load();
    }
    if (banId === id) banId = null;
    renderBanner();
  });
  Social.on((ev) => {
    if (ev && ev.type === 'request' && ev.request) {
      freshReq.add(ev.request.id);
      frSaid.textContent = t('cloud.friends.wantsYou', { handle: Social.handle(ev.request.from) });
      if (shown !== 'friends' && !Social.dnd()) banId = ev.request.id;
      if (shown === 'friends') renderSocial();
    }
    renderBanner();
  });
  // The bell: an inbox in two panes (inbox.js; its look: notifications.css). Left, the developer's notes, what's new in
  // each release you have, your new badges and levels and your friends' big moments, newest first under their day; right,
  // the one picked, in full. Opening it reads them all, as YouTube's bell does (the ones unread then keep their dot while
  // it stays open): news to read, not a to-do list, so no "mark all read". Picking the release that came by itself reads
  // it, as Help → What's New does; the bell no longer opens that window.
  views.notifications.innerHTML =
    `<section class="panel cv-notes"><header><span class="tag">${esc(t('cloud.view.notifications'))}</span><span class="meta"></span></header><div class="body nf-body"><div class="nf-in"></div></div></section>`;
  let fresh = new Set();
  // Each release you have is one too (whatsnew.js). The version that came by itself is unread until it's picked.
  let wnList = null;
  // The newest releases, and the version you're on with them even when it's older (asked for by its build).
  const loadReleases = () =>
    WhatsNew.release(S && S.version, S && S.build).then(() => WhatsNew.releases()).then((list) => {
      wnList = list || wnList;
      if (list && shown === 'notifications') renderNotes();
    });
  const inbox = window.Inbox
    ? window.Inbox.mount(views.notifications.querySelector('.nf-in'), {
      S: () => S,
      fresh: () => fresh,
      releases: () => wnList,
      current,
      wnUnread: () => wnUnread,
      readRelease() {
        wnUnread = false;
        window.webkit.messageHandlers.radar.postMessage({ type: 'whatsNewRead' });
        badges();
      },
      count: () => badges(),
      richText,
      update,
      openFeedback,
      openWhatsNew: () => openWhatsNew(),
    })
    : { open() {}, render() {} };
  function renderNotes() {
    inbox.render();
  }
  function openNotes() {
    const N = Social.notes();
    fresh = new Set(N ? N.list.filter((n) => !n.read).map((n) => n.id) : []);
    inbox.open();
    // The releases didn't load with the page (offline then), or the version you're on is older than them: once more.
    if (window.WhatsNew?.on && (!wnList || (S && S.build && !current(wnList)))) loadReleases();
    if (!N) Social.loadNotes();
    else if (N.unread) Social.readNotes();
  }
  Social.on((ev) => {
    if (ev.type === 'notification' && shown === 'notifications') {
      fresh.add(ev.notification.id);
      Social.readNotes();
    }
    if (shown === 'notifications' && (ev.type === 'notes' || ev.type === 'notification' || ev.type === 'notification_gone')) {
      // Loaded while the view was open: whatever was unread is new now.
      if (ev.type === 'notes' && !fresh.size && Social.unreadNotes()) return openNotes();
      renderNotes();
    }
  });

  let shown = null;
  // `keep`: back where you were (attack.js, after a spaceship attack took you to the dashboard for a moment).
  function showView(v, keep) {
    if (v === shown) return;
    const prev = shown;
    if (shown === 'themes') theme('revert').catch(() => {});
    if (shown === 'profile' && v !== 'profile') window.Profile?.reset?.();
    shown = v;
    document.getElementById('app').classList.toggle('cloud-mode', !!v);
    for (const [k, el] of Object.entries(views)) el.classList.toggle('on', k === v);
    if (v === 'friends') {
      renderSocial();
      renderBanner();
      // Whatever changed while you weren't looking (a missed live event, another device) shows when it opens.
      Social.load();
    }
    if (v === 'board') {
      counted = fetched = false;
      // Back from a profile (or an attack) the board stays as it was (past week, "Show all"); any other way in starts fresh.
      if (prev !== 'profile' && !keep) {
        boardWhole = false;
        boardWeek = null;
        boardLastWeek = null;
      }
      weeksCache.clear();
      liveShownN = null;
      loadBoard(false, true);
    } else {
      clearTimeout(boardTimer);
      clearTimeout(boardLoadTimer);
    }
    if (v === 'profile' && !window.Profile?.currentId?.()) window.Profile?.openPerson('me');
    if (v === 'themes') openThemes();
    if (v === 'notifications') openNotes();
    if (v === 'roadmap') window.Roadmap.show();
    else window.Roadmap?.hide();
    // Clean Up: the page in the middle that lists what slows the Mac down (cleanup.js); it tells the app when it is open.
    if (v === 'cleanup') window.Cleanup?.open();
    else if (prev === 'cleanup') window.Cleanup?.close();
    if (v === 'notes') window.Notes.showBoard();
    else window.Notes?.hideBoard();
  }

  function close() {
    if (!modal) return;
    leaveFeedback();
    modal = null;
    tellModal(false);
    root.onmousedown = null;
    const pk = q('.pk');
    if (pk) pk.classList.replace('crt-on', 'crt-off');
    setTimeout(() => {
      if (modal) return;
      root.className = '';
      root.innerHTML = '';
    }, 450);
  }

  const refresh = () => call('state').then(render).catch(() => {});

  $('update').addEventListener('click', openUpdate);
  $('settings').addEventListener('click', () => openMenu('settings'));
  // The ORB capsule is a button of its own (its popover). Your picture and name open the account menu (account.js menu:
  // status, profile, settings, sign in or out), under the card; the badge and the logo open your profile.
  brand.addEventListener('click', (e) => {
    if (e.target.closest('.orb-chip')) return orbPop();
    if (e.target.closest('.sx-chip')) return openSanctions();
    const me = e.target.closest('.id-me');
    // (from the keys, e.detail 0: the menu takes the focus, as a menu button's does)
    if (me) return window.Account?.menu ? Account.menu(me, e.detail === 0) : openProfile();
    if (e.target.closest('.id-bdg, .id-logo, .id-word')) openProfile();
  });
  addEventListener('keydown', (e) => {
    if (!modal && shown === 'themes' && e.key !== 'Escape' && !e.target.closest('input, textarea')) return views.themes.__keys?.(e);
    if (e.key !== 'Escape') return;
    // Esc on a view of the activity bar closes what's on top of it first (a card, a small menu), then goes back to the
    // dashboard; your profile goes back where it was opened from.
    if (!modal && shown) {
      const top = views[shown].querySelector('.mn-confirm, .mn-ctx') || document.querySelector('.bdg-ctx');
      if (top) return top.remove();
      // Clean Up: its summary closes first, then it goes back to the dashboard (not while it cleans).
      if (shown === 'cleanup') return window.Cleanup.escape();
      return shown === 'profile' && window.Profile?.closePerson ? window.Profile.closePerson() : window.GitView?.view('dash');
    }
    if (modal === 'update') {
      if (!S.updating) close();
      return;
    }
    if (modal === 'feedback' || modal === 'sanctions') return close();
    if (modal === 'whatsnew' || modal === 'tips') return closeWhatsNew();
    if (modal !== 'menu') return;
    // Esc closes what's on top first: the confirmation, a small menu, then the main menu.
    const top = q('.mn-confirm') || q('.mn-ctx') || q('.mn-pick');
    if (top) return top.remove();
    close();
  });
  refresh();
  Social.loadNotes();

  // What's new and tips, from the app (MainWindowController): what the page can't know (the notes of the version that
  // came by itself still unread, the shortcut wheel ever opened), and Help's two windows. The page asks once it's here.
  if (window.WhatsNew?.on && window.__radar) {
    window.__radar.whatsNew = (m) => {
      if (m && m.state) {
        wnUnread = !!m.state.unread;
        WhatsNew.state(m.state);
        badges();
        if (shown === 'notifications') renderNotes();
      }
      if (m && m.open === 'notes') openWhatsNew();
      if (m && m.open === 'tips') openTips();
    };
    window.webkit.messageHandlers.radar.postMessage({ type: 'whatsNew' });
    loadReleases();
  }

  // The app menu's Settings… (MainWindowController.openSettings): Settings on the category used last, as the gear.
  if (window.__radar) window.__radar.openSettings = () => openMenu('settings');

  // A new hacker name, from your profile's "Edit profile" (profile-edit.js): { ok } once sent, { error, text } if refused.
  // Offline the app keeps it and sends it once the API answers again.
  async function rename(name) {
    const r = await call('rename', { name }).catch(() => ({ error: 'offline' }));
    if (r.error) return { error: r.error, text: errorText(r.error) };
    if (r.queued) toast(t('cloud.name.queued', { machine: MACHINE }));
    else whenState((s) => s.hackerName === name, (s) => toast(t('cloud.name.nowYou', { name: `${s.hackerName}${tagText(s.tag)}` })));
    return { ok: true };
  }

  // Share your week as a picture (share-card.js): the leaderboard's own week from its button; from the profile, Last week | This week.
  const share = (opts) => window.ShareCard?.open(opts);

  return { toggleActivity, rename, share, nameMax: MAX, render, state: () => S, openMenu, openSettings: (pane = 'account') => {
    // Opened for a purpose (the account menu's Settings…, a badge's sign in, the shortcut list's "Change shortcuts…"):
    // that category, Account unless another is named, whatever was open last time. The gear and the app menu open the last one.
    openMenu(pane);
  }, openProfile, openPerson, openFriend, openUpdate, openFeedback, openSanctions, openWhatsNew, openTips, showView, current: () => shown, renderPower, renderCleanup, renderDiscord, close, copyHandle, statusMenu, keyFind, findFriends, paintMe: () => S && renderId(S) };
})();
