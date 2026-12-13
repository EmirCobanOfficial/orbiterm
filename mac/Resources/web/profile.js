'use strict';

// Your profile beyond the name: a picture of your own in place of GitHub's, and links to your other pages (GitHub,
// LinkedIn, X, Instagram, YouTube, a website) on your card where friends and the leaderboard see it. And anyone's picture
// big: a click on the one on a card (a friend's, the leaderboard's, your own) opens it across the view, as Steam and
// Discord do.
//
// The picture and the links live on the server (src/profile.ts) once `GET v1/account` says it takes them
// (`methods.profile`); a card shows someone's links once the API sends them (`links` on a friend in v1/social and on a
// leaderboard row). They're changed on your profile page, in its "Edit profile" panel (profile-edit.js), with what's
// here: the sites and how a page of each looks, the picture cut square, the calls. Settings › Account has a row that
// opens it. The API it expects:
//   GET    v1/account   → { …, methods: { …, profile: true }, links: { github: url, … }, avatarCustom: bool }
//   PUT    v1/me/profile  { links: { github?, linkedin?, … }, sites: [the site ids here] } → { links }
//          (only the sites in `sites` change: a site an older app doesn't know keeps its link)
//   PUT    v1/me/avatar   { image: "data:image/jpeg;base64,…" }  (512×512, ≤ 300 KB)            → { avatar }
//   DELETE v1/me/avatar   → { avatar }  (GitHub's again once signed in with it, none otherwise)
// The links go as full https addresses, the ones normalize() makes; the server checks them the same way (only these
// sites, https, no user:password@) and serves its pictures with a new address each time one changes.
window.Profile = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const say = (m) => (typeof window.toast === 'function' ? window.toast(m) : console.warn(m));
  const h = window.webkit && window.webkit.messageHandlers;
  const api = (method, path, body) =>
    h && h.cloud ? h.cloud.postMessage({ type: 'social', method, path, body }).catch(() => ({ error: 'offline' })) : Promise.resolve({ error: 'offline' });

  // ---------- links ----------
  // The sites' marks in one colour (currentColor): GitHub's, LinkedIn's, X's, Instagram's and YouTube's own (as Simple
  // Icons draws them), a globe for a website, a chain for an address that isn't one of them yet.
  const GH = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
  const fill = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const line = (body) => `<svg class="ln" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  const ICONS = {
    github: GH,
    linkedin: fill('M20.45 20.45h-3.55v-5.57c0-1.33-.03-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zm1.78 13.02H3.56V9h3.56v11.45zM22.23 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0h.01z'),
    x: fill('M18.9 1.15h3.68l-8.04 9.19L24 22.85h-7.41l-5.8-7.58-6.64 7.58H.47l8.6-9.83L0 1.15h7.59l5.24 6.93 6.07-6.93zm-1.29 19.5h2.04L6.49 3.24H4.3l13.31 17.41z'),
    instagram: line('<rect x="2.75" y="2.75" width="18.5" height="18.5" rx="5.25"/><circle cx="12" cy="12" r="4.3"/><circle class="dot" cx="17.4" cy="6.6" r="1.25"/>'),
    youtube: fill('M23.5 6.19a3.02 3.02 0 0 0-2.12-2.14C19.5 3.55 12 3.55 12 3.55s-7.5 0-9.38.5A3.02 3.02 0 0 0 .5 6.19C0 8.07 0 12 0 12s0 3.93.5 5.81a3.02 3.02 0 0 0 2.12 2.14c1.88.5 9.38.5 9.38.5s7.5 0 9.38-.5a3.02 3.02 0 0 0 2.12-2.14C24 15.93 24 12 24 12s0-3.93-.5-5.81zM9.55 15.57V8.43L15.82 12l-6.27 3.57z'),
    website: line('<circle cx="12" cy="12" r="9.25"/><path d="M2.75 12h18.5M12 2.75c2.45 2.55 3.7 5.63 3.7 9.25s-1.25 6.7-3.7 9.25c-2.45-2.55-3.7-5.63-3.7-9.25S9.55 5.3 12 2.75z"/>'),
    link: line('<path d="M10.3 13.7a4 4 0 0 0 5.65 0l3.2-3.2a4 4 0 0 0-5.65-5.65l-1.1 1.1"/><path d="M13.7 10.3a4 4 0 0 0-5.65 0l-3.2 3.2a4 4 0 0 0 5.65 5.65l1.1-1.1"/>'),
  };
  // Each site: the hosts it answers on, the page address it takes from a name (`handle`) and how a page of it looks,
  // and how to say what one looks like when an address isn't one (`what`, `fix`). Anything else isn't a link here: a
  // card never links somewhere these didn't make. In the order cards show them, GitHub first for developers.
  const SITES = [
    { id: 'github', label: 'GitHub', glyph: ICONS.github, hosts: ['github.com'], handle: /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, page: (n) => `/${n}`, path: /^\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/?$/, get what() { return t('profile.site.github.what'); }, fix: 'github.com/your-name' },
    { id: 'linkedin', label: 'LinkedIn', glyph: ICONS.linkedin, hosts: ['linkedin.com'], handle: /^[A-Za-z0-9_-]{3,100}$/, page: (n) => `/in/${n}`, path: /^\/in\/([A-Za-z0-9_-]{3,100})\/?$/, get what() { return t('profile.site.linkedin.what'); }, fix: 'linkedin.com/in/your-name' },
    { id: 'x', label: 'X', glyph: ICONS.x, hosts: ['x.com', 'twitter.com'], handle: /^[A-Za-z0-9_]{1,15}$/, page: (n) => `/${n}`, path: /^\/([A-Za-z0-9_]{1,15})\/?$/, get what() { return t('profile.site.x.what'); }, fix: 'x.com/your-name' },
    { id: 'instagram', label: 'Instagram', glyph: ICONS.instagram, hosts: ['instagram.com'], handle: /^[A-Za-z0-9._]{1,30}$/, page: (n) => `/${n}`, path: /^\/([A-Za-z0-9._]{1,30})\/?$/, get what() { return t('profile.site.instagram.what'); }, fix: 'instagram.com/your-name' },
    { id: 'youtube', label: 'YouTube', glyph: ICONS.youtube, hosts: ['youtube.com'], handle: /^@?[A-Za-z0-9._-]{3,30}$/, page: (n) => `/@${n.replace(/^@/, '')}`, path: /^\/(@[A-Za-z0-9._-]{3,30})\/?$/, get what() { return t('profile.site.youtube.what'); }, fix: 'youtube.com/@your-channel' },
    { id: 'website', label: 'Website', glyph: ICONS.website, get what() { return t('profile.site.website.what'); }, fix: 'https://your-site.com' },
  ];
  const site = (id) => SITES.find((s) => s.id === id);
  const MAX_URL = 200;
  // The site's own host, as a page of it shows it (www. and m. too, LinkedIn's country ones as tr.), x.com for
  // twitter.com.
  const canonHost = (s, host) => {
    const bare = host.toLowerCase().replace(s.id === 'linkedin' ? /^(www|m|mobile|[a-z]{2})\./ : /^(www|m|mobile)\./, '');
    return s.hosts.includes(bare) ? s.hosts[0] : null;
  };

  // What was typed (a name, @name, an address with or without https://) as the page's full https address, '' for
  // nothing, null for something that isn't a page of that site.
  function normalize(id, raw) {
    const s = site(id);
    const v = String(raw ?? '').trim();
    if (!s || !v) return s ? '' : null;
    if (v.length > MAX_URL) return null;
    if (s.id === 'website') {
      let u;
      try {
        u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
      } catch {
        return null;
      }
      if (u.protocol !== 'https:' || u.username || u.password || !/\.[a-z]{2,}$/i.test(u.hostname)) return null;
      return u.href.length <= MAX_URL ? u.href : null;
    }
    const name = v.replace(/^@(?=.)/, s.id === 'youtube' ? '@' : '');
    if (s.handle.test(name) && !name.includes('/')) return `https://${s.hosts[0]}${s.page(name)}`;
    let u;
    try {
      u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    } catch {
      return null;
    }
    if (u.username || u.password || (u.port && u.port !== '443')) return null;
    const host = canonHost(s, u.hostname);
    const m = host && u.pathname.match(s.path);
    return m ? `https://${host}${s.page(m[1])}` : null;
  }

  // What's typed into "Add a link" (profile-edit.js): its site, told from the address's host (any other https address
  // is a website), and its link, or what's wrong with it said as how to fix it. A bare name (atalay, @atalay) has no
  // site: `names` lists the sites it could be a page of. null for nothing typed.
  function detect(raw) {
    const v = String(raw ?? '').trim();
    if (!v) return null;
    if (v.length > MAX_URL) return { id: null, error: t('profile.detect.tooLong', { max: MAX_URL }) };
    if (!/[./:]/.test(v)) return { id: null, names: SITES.filter((s) => s.handle && normalize(s.id, v)).map((s) => s.id) };
    let u;
    try {
      u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
    } catch {
      return { id: null, error: t('profile.detect.notAddress', { fix: site('website').fix }) };
    }
    const s = SITES.find((x) => x.hosts && canonHost(x, u.hostname)) || site('website');
    const url = normalize(s.id, v);
    if (url) return { id: s.id, url };
    if (u.username || u.password) return { id: s.id, error: t('profile.detect.credentials') };
    if (s.id === 'website' && /^http:$/.test(u.protocol)) return { id: s.id, error: t('profile.detect.httpsOnly', { fix: `https://${u.host}${u.pathname === '/' ? '' : u.pathname}` }) };
    return { id: s.id, error: t('profile.detect.wrongSite', { what: s.what, fix: s.fix }) };
  }

  // Someone's link as the card shows it: made again by normalize(), so a card only ever links to an address of these
  // sites as this page builds it, whatever the server sent.
  const safe = (id, url) => (typeof url === 'string' && site(id) ? normalize(id, url) || null : null);
  const shortText = (id, url) => {
    const u = new URL(url);
    return id === 'website' ? u.hostname.replace(/^www\./, '') : decodeURIComponent(u.pathname.replace(/^\/(in\/)?/, '').replace(/\/$/, ''));
  };

  // The row of links on a card: a plain link each with the site's mark and a short text (the full address on hover),
  // which the app opens in the browser (RadarView on the Mac, will-navigate in Electron), never in the app.
  function links(u) {
    const L = u && u.links;
    if (!L || typeof L !== 'object') return '';
    const chips = SITES.map((s) => {
      const url = safe(s.id, L[s.id]);
      if (!url) return '';
      const text = shortText(s.id, url);
      return `<a class="pf-link pf-link-${s.id}" href="${esc(url)}" rel="noopener noreferrer" title="${esc(url)}" aria-label="${esc(`${s.label}: ${text}`)}">` +
        `<i>${s.glyph}</i><span>${esc(text)}</span></a>`;
    }).join('');
    return chips ? `<div class="pf-links">${chips}</div>` : '';
  }

  // ---------- the big picture ----------
  // GitHub's pictures come in any size (?s=); ask for one the size it shows at. The server's own come as they are.
  function bigger(src) {
    try {
      const u = new URL(src);
      if (u.hostname === 'avatars.githubusercontent.com') {
        u.searchParams.set('s', '480');
        return u.href;
      }
    } catch {}
    return src;
  }

  let zoomEl = null;
  function zoom(img) {
    closeZoom();
    const card = img.closest('[style*="--rc"]');
    const rc = card ? getComputedStyle(card).getPropertyValue('--rc').trim() : '';
    zoomEl = document.createElement('div');
    zoomEl.className = 'pic-zoom';
    zoomEl.setAttribute('role', 'dialog');
    zoomEl.setAttribute('aria-label', t('profile.picture'));
    if (rc) zoomEl.style.setProperty('--rc', rc);
    const big = document.createElement('img');
    big.alt = '';
    // The small one at once (it's in the cache), the big one over it once it's here.
    big.src = img.currentSrc || img.src;
    const want = bigger(big.src);
    if (want !== big.src) {
      const pre = new Image();
      pre.onload = () => zoomEl && (big.src = want);
      pre.src = want;
    }
    zoomEl.append(big);
    zoomEl.addEventListener('click', closeZoom);
    document.body.append(zoomEl);
    requestAnimationFrame(() => zoomEl && zoomEl.classList.add('on'));
  }
  function closeZoom() {
    if (!zoomEl) return;
    zoomEl.remove();
    zoomEl = null;
  }
  // The big pictures on cards and on your profile; the small ones in lists keep picking their row.
  const ZOOMS = 'img.pf-pic, img.me-pic';
  document.addEventListener('click', (e) => {
    const img = e.target.closest && e.target.closest(ZOOMS);
    if (!img || !img.src) return;
    e.preventDefault();
    e.stopPropagation();
    zoom(img);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (zoomEl && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeZoom();
    }
  }, true);

  // ---------- the calls, and what their failures say ----------
  const A = () => window.Account?.state();
  // Signed in to a server that keeps pictures and links.
  const takes = () => {
    const a = A();
    return !!(a && a.signedIn && a.methods && a.methods.profile);
  };
  const ERRORS = {
    bad_link: 'profile.err.badLink',
    too_large: 'profile.err.tooLarge',
    FST_ERR_CTP_BODY_TOO_LARGE: 'profile.err.upload',
    http_413: 'profile.err.upload',
    bad_type: 'profile.err.badType',
    bad_image: 'profile.err.badImage',
    rate_limited: 'profile.err.rateLimited',
    sign_in: 'profile.err.signIn',
    signed_out: 'profile.err.signedOut',
    offline: 'profile.err.offline',
  };
  // An answer with no words of its own gets the API's code in `errors.<code>` (W1a), else the generic line, so a failure always says something.
  const errText = (e) => (ERRORS[e] ? t(ERRORS[e]) : e && I18N.has(`errors.${e}`) ? t(`errors.${e}`) : t('common.error.generic'));

  // ---------- the picture: opened, then cut square ----------
  // PNG, JPEG, WebP and GIF (a GIF's first frame: a picture moving on every card is too much), and on the Mac an
  // iPhone's HEIC too (WebKit opens it), at most 15 MB. Kept square, 512×512 at most and small enough for the API to
  // take as it is; the frame it's shown in is only a look, so another look later needs no new pictures.
  const SIZE = 512;
  const MAX_FILE = 15 * 1024 * 1024;
  const TYPES = /^image\/(png|jpeg|webp|gif|heic|heif)$/;
  const isPicture = (file) => TYPES.test(file.type) || (!file.type && /\.(heic|heif)$/i.test(file.name || ''));
  /** A file as a picture to cut: { img, url (revoke it when done), w, h }; throws bad_type, too_large or bad_image. */
  async function open(file) {
    if (!file || !isPicture(file)) throw new Error('bad_type');
    if (file.size > MAX_FILE) throw new Error('too_large');
    if (!file.size) throw new Error('bad_image');
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = () => no(new Error(/heic|heif/i.test(file.type || file.name) ? 'bad_type' : 'bad_image'));
        i.src = url;
      });
      if (!img.naturalWidth || !img.naturalHeight) throw new Error('bad_image');
      return { img, url, w: img.naturalWidth, h: img.naturalHeight };
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
  }
  /** The square `box` ({ x, y, side } in the picture's pixels; the middle square without one) as the JPEG the API
   *  takes: 512×512 (smaller when the square is), the quality stepped down until it's ≤ 300 KB. */
  function cut(img, box) {
    const w = img.naturalWidth, h = img.naturalHeight;
    const side = Math.min(w, h, box ? box.side : Infinity);
    const x = box ? Math.max(0, Math.min(w - side, box.x)) : (w - side) / 2;
    const y = box ? Math.max(0, Math.min(h - side, box.y)) : (h - side) / 2;
    const c = document.createElement('canvas');
    c.width = c.height = Math.max(1, Math.min(SIZE, Math.round(side)));
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, x, y, side, side, 0, 0, c.width, c.height);
    for (const q of [0.88, 0.78, 0.65]) {
      const data = c.toDataURL('image/jpeg', q);
      if (data.length * 0.75 <= 300 * 1024) return data;
    }
    throw new Error('too_large');
  }
  /** A file cut square as the API takes it, at `box` (the middle square without one). */
  async function square(file, box) {
    const p = await open(file);
    try {
      return cut(p.img, box);
    } finally {
      URL.revokeObjectURL(p.url);
    }
  }

  // ---------- Settings › Account: the way to it ----------
  // Settings has one row for the picture and the links (settings.js): they're changed on the profile page, where they
  // show (Apple: an option sits where its task is done). The row shows once signed in to a server that keeps them.
  // cloud.js gives the row's place each time Settings opens (none: nothing to do).
  let host = null;
  function mount(el) {
    host = el || null;
    if (!host) return;
    host.addEventListener('click', (e) => {
      if (!e.target.closest('.prof-edit')) return;
      window.Cloud?.close();
      window.Cloud?.openProfile({ edit: true });
    });
    paintRow();
  }
  // Always there: the name is changed on the profile too, signed in or not (picture and links need the account).
  function paintRow() {
    if (!host || !host.isConnected) return;
    (host.closest('.st-group') || host).hidden = false;
  }
  window.addEventListener('account', paintRow);

  // ---------- unified profile page (self, friend, friend with hidden hours, stranger) ----------
  const BACK_LABELS = {
    get board() { return t('profile.back.board'); },
    get friends() { return t('profile.back.friends'); },
    get dash() { return t('profile.back.dash'); },
    get themes() { return t('profile.back.themes'); },
    get notifications() { return t('profile.back.notifications'); },
    get roadmap() { return t('profile.back.roadmap'); },
    get notes() { return t('profile.back.notes'); },
  };
  const PV_ICONS = {
    prev: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8 10 12.5"/></svg>',
    up: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l4-4 4 4"/></svg>',
    down: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>',
    pen: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.9 2.6a1.6 1.6 0 0 1 2.3 0l.2.2a1.6 1.6 0 0 1 0 2.3L6 12.5l-3.2.7.7-3.2z"/><path d="M9.6 3.9l2.5 2.5"/></svg>',
    msg: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H6.5L3.5 14v-2h-1a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z"/></svg>',
    add: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>',
    check: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-6.5"/></svg>',
    more: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.2" fill="currentColor" stroke="none"/></svg>',
    flame: '<svg viewBox="0 0 12 14" aria-hidden="true"><path d="M6.3.5c.6 2.3 4.2 4.1 4.2 7.8a4.5 4.5 0 1 1-9 0c0-1.9.9-3.1 1.9-3.8-.1 1.4.5 2.4 1.3 2.8-.4-2.4.4-4.7 1.6-6.8z"/></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  };

  // Viktoria on a profile (araştırma/viktoria-profil/SPEC.md): Off, or her Mischief level by the same four names as
  // her control in Settings and Themes; nothing when it isn't known (prof.mascot null: an app from before 0.24.x).
  const MISCHIEF = [t('profile.mischief.0'), t('profile.mischief.1'), t('profile.mischief.2'), t('profile.mischief.3')];
  // Yours, from this app (what its next heartbeat sends): -1 off (switched off or not downloaded), 0..3 on. Until the
  // app has told the page (window.__mascotEnabled not set yet), the server's copy.
  function ownMascot(fromServer) {
    if (typeof window.__mascotEnabled !== 'boolean') return fromServer ?? null;
    if (!window.__mascotEnabled || !(window.MascotUI ? window.MascotUI.ready() : true)) return -1;
    const n = Number(window.__mascotMischief);
    return Number.isInteger(n) && n >= 0 && n <= 3 ? n : (fromServer ?? null);
  }
  function viktoriaCell(level, isSelf) {
    if (!Number.isInteger(level) || level < -1 || level > 3) return '';
    if (level === -1) {
      return `<div class="pv-cell" title="${esc(t('profile.viktoria.off'))}"><label>VIKTORIA</label><span class="pv-val"><b class="off">${esc(t('common.off'))}</b></span></div>`;
    }
    const name = MISCHIEF[level];
    const dots = [0, 1, 2, 3].map((i) => `<i${i <= level ? ' class="on"' : ''}></i>`).join('');
    const same = !isSelf && ownMascot(null) === level;
    return `<div class="pv-cell" title="${esc(t('profile.viktoria.mischief', { name, n: level + 1 }))}"><label>VIKTORIA</label>` +
      `<span class="pv-val"><b>${name}</b><span class="pv-dots" aria-hidden="true">${dots}</span>` +
      `<span class="pv-sr">, ${esc(t('profile.viktoria.sr', { n: level + 1 }))}</span></span>${same ? `<em>${esc(t('profile.sameAsYou'))}</em>` : ''}</div>`;
  }

  let currentId = null; // null when closed, 'me' or UUID when open
  let currentOpts = {};
  let scrollWas = 0;
  let themesCache = null;
  const profileCache = new Map(); // id -> { at, data }
  const tokensCache = new Map(); // id -> { at, data }
  const heroFires = new WeakSet();
  const CACHE_MS = 60_000;

  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tagText = (t) => (t ? `#${String(t).padStart(4, '0')}` : '');
  const formatDate = (iso) => {
    if (!iso) return '';
    const d = new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
    if (Number.isNaN(d.getTime())) return '';
    return I18N.fmtDate(d, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  };
  const tok = (n) => {
    n = Math.max(0, Math.floor(n || 0));
    const [d, unit] = n >= 1e9 ? [1e9, 'B'] : n >= 1e6 ? [1e6, 'M'] : n >= 1e3 ? [1e3, 'K'] : [1, ''];
    if (!unit) return String(n);
    const v = n / d;
    return `${v >= 100 ? Math.round(v) : v.toFixed(v >= 10 ? 1 : 2).replace(/\.?0+$/, '')}${unit}`;
  };
  const TOOL_NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', cursor: 'Cursor' };
  const toolLabel = (t) => TOOL_NAMES[t] || (t ? t.charAt(0).toUpperCase() + t.slice(1) : '');

  const themeList = async (fresh) => {
    if (themesCache && !fresh) return themesCache;
    if (!h || !h.theme) return themesCache;
    try {
      themesCache = (await h.theme.postMessage({ type: 'list' })) || themesCache;
    } catch {
      /* keep what we had */
    }
    return themesCache;
  };
  const themeStyle = (tokens) =>
    Object.entries(tokens).map(([k, v]) => `${k}:${v}`).join(';') +
    ';--panel:rgba(var(--panel-rgb),var(--glass-a));--line:rgba(var(--accent-rgb),0.32);--line-soft:rgba(var(--accent-rgb),0.13);color:var(--txt)';

  function applyOwnerTheme(themeId, isSelf) {
    const panel = document.querySelector('#profile-view .cv-me');
    if (!panel) return;
    if (isSelf || !themeId) {
      panel.removeAttribute('style');
      return;
    }
    const expectedId = currentId;
    themeList().then((list) => {
      if (!list || !list.themes || currentId !== expectedId || !currentId || currentId === 'me') return;
      const t = list.themes.find((x) => x.id === themeId) || list.themes[0];
      if (t && t.tokens) panel.setAttribute('style', themeStyle(t.tokens));
    });
  }

  function howXPHTML(level, goal) {
    const Xp = window.Xp;
    if (!Xp) return '';
    const ranks = Xp.RANKS.map((k) => {
      const state = level > k.to ? 'done' : level >= k.from ? 'now' : 'next';
      return `<div class="pf-rk ${state}" style="--rc:${k.color}"><i></i><b>${esc(k.name)}</b><span>${esc(t('profile.how.levels', { from: k.from, to: k.to }))}</span><em>${state === 'done' ? '✓' : state === 'now' ? esc(t('profile.how.you')) : ''}</em></div>`;
    }).join('');
    return (
      `<details class="pp-how"><summary>${esc(t('profile.how.title'))}</summary><div class="pp-how-in">` +
      `<div><h3 class="pp-h">${esc(t('profile.how.ranks'))}</h3><div class="pf-ranks">${ranks}</div></div>` +
      `<div><h3 class="pp-h">XP</h3><ul class="pp-rules"><li>${esc(t('profile.how.r1'))}</li><li>${esc(t('profile.how.r2'))}</li>` +
      `<li>${esc(t('profile.how.r3'))}</li>` +
      `<li>${esc(t('profile.how.r4', { goal: goal || 3 }))}</li>` +
      `<li>${esc(t('profile.how.r5'))}</li></ul></div></div></details>`
    );
  }

  function tokensHTML(tokData, rc) {
    if (!tokData || tokData.error || tokData.hidden || !tokData.week) return '';
    const total = Math.max(1, tokData.week.tokens || 0);
    const stat = (label, value) => `<div><label>${label}</label><b>${value}</b></div>`;
    const tools = (tokData.tools || []).filter((t) => t.tokens > 0);
    const rows = tools.map((t) => {
      const tw = Math.max(1, Math.min(100, Math.round((t.tokens / total) * 100)));
      const models = (t.models || []).filter((m) => m.tokens > 0).map((m) => {
        const mw = Math.max(1, Math.min(100, Math.round((m.tokens / total) * 100)));
        const efforts = (m.efforts || []).filter((e) => e.tokens > 0 && e.effort && e.effort !== 'none');
        const effHTML = efforts.length > 1
          ? `<div class="tk-e">${efforts.map((e) => `<em>${esc(e.effort)} <b>${tok(e.tokens)}</b></em>`).join('')}</div>`
          : '';
        return `<div class="tk-m"><b>${esc(m.model)}</b><i><i style="width:${mw}%"></i></i><span>${tok(m.tokens)}</span></div>${effHTML}`;
      }).join('');
      return `<div class="tk-t"><b>${esc(toolLabel(t.tool))}</b><i><i style="width:${tw}%"></i></i><span>${tok(t.tokens)}</span></div>${models}`;
    }).join('');
    if (!tokData.week.tokens && !tokData.all?.tokens && !tools.length) return '';
    return (
      `<section class="pv-tok" style="--rc:${rc}"><h2>${esc(t('profile.tokens.title'))}<span>${esc(t('profile.tokens.sub'))}</span></h2>` +
      `<div class="pf-stats">${stat(t('profile.thisWeek'), tok(tokData.week.tokens))}${stat(t('profile.allTime'), tok(tokData.all?.tokens || 0))}${stat(t('profile.tokens.cacheReads'), tok(tokData.week.cache_read || 0))}${stat(t('profile.tokens.reasoning'), tok(tokData.week.reasoning || 0))}</div>` +
      (rows ? `<div class="tk-ai">${rows}</div>` : '') +
      '</section>'
    );
  }

  function buildPersonData(id, opts) {
    const Social = window.Social;
    const S = Social?.state();
    const isSelf = id === 'me' || (S?.me?.id && id === S.me.id);
    const cached = profileCache.get(isSelf ? 'me' : id)?.data || null;
    const statsData = window.ProfileStats?.data?.(isSelf ? 'me' : id) || null;
    const prof = (cached && !cached.error ? cached : null) || (statsData && !statsData.error ? statsData : null);
    const seed = opts?.seed || null;
    const f = !isSelf ? Social?.friend(id) : null;
    const relation = isSelf ? 'self'
      : prof?.relation || (f ? 'friend' : S?.outgoing?.some((r) => r.to?.id === id) ? 'requested' : S?.incoming?.some((r) => r.from?.id === id) ? 'asked' : 'none');
    return { isSelf, prof, seed, f, relation };
  }

  function renderPerson(animate) {
    const view = document.getElementById('profile-view');
    if (!view || !currentId) return;
    hearBadges();
    const panel = view.querySelector('.cv-me');
    const host = view.querySelector('.me-host');
    const metaEl = view.querySelector('.cv-me > header .meta');
    if (!host) return;

    const targetKey = currentId === 'me' ? 'me' : currentId;
    const cachedEntry = profileCache.get(targetKey);
    // Your own page never says "isn't available": it draws from what is local, and the hours say they can't load.
    if (cachedEntry?.data?.error && !currentOpts.seed && currentId !== 'me') {
      applyOwnerTheme(null, true);
      host.classList.add('pv-body');
      host.classList.remove('pv-visit');
      document.body.classList.remove('pv-visiting');
      const backLabel = BACK_LABELS[currentOpts.from] || t('profile.back.board');
      host.innerHTML =
        `<div class="pv-top"><button type="button" class="bd-glassbtn" data-pv-back title="${esc(t('profile.backEsc'))}">${PV_ICONS.prev}${esc(backLabel)}</button></div>` +
        `<div class="pv-avail">${esc(t('profile.unavailable'))}</div>`;
      if (metaEl) metaEl.textContent = '';
      return;
    }

    const { isSelf, prof, seed, f, relation } = buildPersonData(currentId, currentOpts);
    const Xp = window.Xp;
    const Social = window.Social;
    const A = window.Account?.state();
    const look = isSelf ? (window.ProfileEdit?.look(A) || null) : null;
    const src = prof || seed || f || {};
    const name = (isSelf ? (src.name || A?.name) : (src.name || f?.name)) || t('profile.defaultName');
    const tag = src.tag ?? f?.tag;
    const level = src.level ?? f?.xp?.level ?? 1;
    const r = Xp ? Xp.rank(level) : { name: t('profile.defaultRank'), color: '248, 128, 8' };
    const rc = r.color;
    const isFriend = relation === 'friend';
    const profLoading = !prof && !cachedEntry?.data?.error;
    const isHidden = !isSelf && (prof ? !!prof.hidden : !isFriend);
    // A friend who hides their hours still answers hidden:true, so the answer wins over the friendship once it is here.
    const showHours = isSelf || (prof ? !prof.hidden : isFriend);
    const hoursPending = !isSelf && !isFriend && profLoading;
    const avatar = isSelf ? (look ? look.avatar : (A?.signedIn ? A.avatar : src.avatar)) : (src.avatar ?? f?.avatar ?? null);
    const fire = !isSelf && isHidden ? 0 : (src.fire || 0);
    const nick = isFriend ? (prof?.nick ?? f?.nick ?? null) : null;
    // The card shows what everybody sees: a stranger has no status dot (an admin's moderation console shows the real one), and
    // someone else's "invisible" is drawn as offline.
    const presence = isSelf ? (Social?.state()?.me?.status || 'offline') : (isFriend ? (f?.presence || prof?.presence || 'offline') : null);
    const cardPresence = presence === 'invisible' && !isSelf ? 'offline' : presence;
    // Away by itself (the API's afk), not picked: "AFK". A friend's only: your own card shows the status you picked.
    const afk = isFriend && !!f?.afk;
    const themeId = prof?.theme ?? seed?.theme ?? null;

    host.classList.add('pv-body');
    host.style.setProperty('--rc', rc);
    host.classList.toggle('pv-visit', !isSelf);
    document.body.classList.toggle('pv-visiting', !isSelf);
    applyOwnerTheme(themeId, isSelf);

    if (isSelf) window.ProfileEdit?.sync({ name, tag: tagText(tag), rc });

    const backLabel = BACK_LABELS[currentOpts.from] || t('profile.back.board');
    const list = Array.isArray(currentOpts.list) ? currentOpts.list : null;
    let stepper = '';
    if (list && list.length) {
      const idx = list.findIndex((x) => x.id === (prof?.id || currentId));
      let prevIdx = -1;
      for (let i = idx - 1; i >= 0; i--) { if (!list[i].anon && list[i].id) { prevIdx = i; break; } }
      let nextIdx = -1;
      for (let i = idx + 1; i < list.length; i++) { if (!list[i].anon && list[i].id) { nextIdx = i; break; } }
      stepper =
        `<div class="bd-glassbtn pv-step" role="group" aria-label="${esc(t('profile.step.label'))}">` +
        `${idx >= 0 ? `<b>#${idx + 1}</b>&nbsp;${esc(t('profile.step.of', { total: list.length }))}` : ''}&nbsp;` +
        `<button type="button" data-pv-go="${prevIdx >= 0 ? esc(list[prevIdx].id) : ''}" aria-label="${esc(t('profile.step.prev'))}" title="${esc(t('profile.step.prev'))}"${prevIdx >= 0 ? '' : ' disabled'}>${PV_ICONS.up}</button>` +
        `<button type="button" data-pv-go="${nextIdx >= 0 ? esc(list[nextIdx].id) : ''}" aria-label="${esc(t('profile.step.next'))}" title="${esc(t('profile.step.next'))}"${nextIdx >= 0 ? '' : ' disabled'}>${PV_ICONS.down}</button></div>`;
    }

    // Admin powers live in the moderation mode (moderation.js): a switch at the top right of someone else's profile, and your own
    // shield as a switch in its own row of your card.
    // Only the API's `admin: true` (as the root# plate reads it): any other answer draws none of it.
    const meAdmin = !!window.Social?.isAdmin() && Social.state()?.me?.admin === true;
    const modSwitch = meAdmin && !isSelf && window.Mod;
    const modOn = !!modSwitch && window.Mod.on();
    const acts = isSelf
      ? '<div class="pp-acts">' + (window.ShareCard ? `<button type="button" class="pp-share" data-me="share" aria-haspopup="dialog">${window.ShareCard.icon}<span>${esc(t('profile.share'))}</span></button>` : '') +
        `<button type="button" class="pp-edit" data-me="edit" aria-expanded="${!!look}">${PV_ICONS.pen}<span>${esc(t('profile.edit'))}</span></button></div>`
      : '<div class="pv-acts">' + (isFriend
        ? `<button type="button" class="bd-primary" data-pv-act="msg">${PV_ICONS.msg}${esc(t('profile.message'))}</button>` +
          // A spaceship at them (attack.js): secondary, dimmed with its reason when they can't be fired at.
          `${window.Attack?.button && f ? window.Attack.button(f, 'pv') : ''}` +
          `<button type="button" class="bd-glassbtn pv-more" data-pv-act="more" aria-label="${esc(t('profile.more.label'))}" title="${esc(t('profile.more'))}">${PV_ICONS.more}</button>`
        : (relation === 'requested'
          ? `<span class="pv-state">${esc(t('profile.requestSent'))}</span>`
          : relation === 'asked'
            ? `<button type="button" class="bd-primary" data-pv-act="accept">${PV_ICONS.check}${esc(t('profile.accept'))}</button>`
            : `<button type="button" class="bd-primary" data-pv-act="add">${PV_ICONS.add}${esc(t('profile.addFriend'))}</button>`) +
        // Someone who isn't a friend has the menu too, for Block (comments.js).
        (!isFriend && window.Comments ? `<button type="button" class="bd-glassbtn pv-more" data-pv-act="more" aria-label="${esc(t('profile.more'))}" title="${esc(t('profile.more'))}">${PV_ICONS.more}</button>` : '')) + '</div>';

    const xpObj = prof?.xp || src.xp || null;
    const totalXp = prof?.totalXp ?? (typeof src.xp === 'number' ? src.xp : src.xp?.total) ?? 0;
    const pct = xpObj && Xp ? Xp.pct(xpObj) : 0;
    const xpLine = isSelf && xpObj
      ? `<p class="pp-xp">${xpObj.to ? `<span>${Xp.num(xpObj.xp - xpObj.from)} / ${Xp.num(xpObj.to - xpObj.from)} XP</span><b>${esc(t('profile.xp.toLevel', { xp: Xp.num(xpObj.to - xpObj.xp), level: level + 1 }))}</b>` : `<span>${Xp.num(xpObj.xp)} XP</span><b>${esc(t('profile.xp.top'))}</b>`}</p>`
      : `<p class="pp-xp"><span>${esc(t('profile.xp.pctOfLevel', { pct: Math.round(pct), level }))}</span><b>${esc(t('profile.xp.inAll', { xp: Xp ? Xp.num(totalXp) : totalXp }))}</b></p>`;

    const fireChip = fire
      ? `<span class="pv-fire${fire === 2 ? ' f2' : ''}">${PV_ICONS.flame}${esc(fire === 2 ? t('profile.fire.hottest') : t('profile.fire.today'))}</span>`
      : '';
    const flameCanvas = fire && !reduced()
      ? `<canvas class="pp-fire" data-look="${fire === 2 ? 'blue' : 'orange'}" data-reach="26" aria-hidden="true"></canvas>`
      : '';

    const board = prof?.board;
    const standTile = (label, b, fmtScore) => b
      ? `<div class="pv-tile${b.pos <= 3 ? ' gold' : ''}"><label>${label}</label><b>#${b.pos}<small>${esc(t('profile.stand.of', { total: b.total }))}</small></b><span>${fmtScore(b.score)}</span></div>`
      : `<div class="pv-tile"><label>${label}</label><b>—</b><span>${esc(t('profile.stand.notRanked'))}</span></div>`;
    const standSkel = (label) =>
      `<div class="pv-tile"><label>${label}</label><i class="bd-skel" style="width:4rem;height:1.25rem;margin:.1875rem 0"></i><i class="bd-skel" style="width:5.25rem;height:.75rem"></i></div>`;
    const standHTML = board
      ? `<div class="pv-stand">${standTile(t('profile.thisWeek'), board.week, (s) => `+${Xp.num(s)} XP`)}${standTile(t('profile.allTime'), board.all, (s) => `${Xp.num(s)} XP`)}</div>`
      : profLoading
        ? `<div class="pv-stand">${standSkel(t('profile.thisWeek'))}${standSkel(t('profile.allTime'))}</div>`
        : '';

    const picHTML = avatar
      ? `<img class="me-pic" alt="" src="${esc(avatar)}">`
      : `<span class="me-pic pp-mono" aria-hidden="true">${esc(name.trim().charAt(0).toUpperCase() || '?')}</span>`;
    const dotHTML = cardPresence ? Social?.dot?.(cardPresence, afk) ?? '' : '';
    // On the team (the API's `admin: true`, never the name): the root# plate and "Orbiterm team" under the name. The profile's
    // answer decides once it's here; until then the row or friend it was opened from (yours: the social state's `me`).
    const admin = (prof ? prof.admin : isSelf ? Social?.state()?.me?.admin : (seed || f || {}).admin) === true;
    const staffHTML = admin && Social?.adminMark ? `<span class="adm-staff">${Social.adminMark({ admin }, 'lg')}<span>${esc(t('social.team'))}</span></span>` : '';
    const nameHTML = `<h1 class="pp-name"><span>${esc(name)}</span><i class="pp-tag">${tagText(tag)}</i></h1>${staffHTML}` +
      (nick ? `<span class="pv-nick">${I18N.html('profile.nick.callThem', { nick })}</span>` : '');
    const linksHTML = isSelf
      ? (look ? links({ links: look.links }) : (A?.signedIn ? links(A) : ''))
      : links({ links: prof?.links || src.links });

    // THEME and VIKTORIA side by side, on every profile, yours too (on yours, what others see, without "you use it
    // too"). Yours come from this app, at once; theirs from their profile answer.
    let themeCell = '';
    const rowThemeId = isSelf ? (themesCache?.chosen ?? themeId) : themeId;
    if (rowThemeId && themesCache?.themes) {
      const th = themesCache.themes.find((x) => x.id === rowThemeId) || themesCache.themes[0];
      if (th) {
        themeCell = `<div class="pv-cell" title="${esc(th.name)}"><label>${esc(t('profile.theme'))}</label><span class="pv-val"><b>${esc(th.name)}</b></span>` +
          `${!isSelf && th.id === themesCache.chosen ? `<em>${esc(t('profile.theme.same'))}</em>` : ''}</div>`;
      }
    }
    let mascotCell = viktoriaCell(isSelf ? ownMascot(prof?.mascot) : prof?.mascot, isSelf);
    // Theme list not here yet: keep VIKTORIA in the right column so it does not jump when THEME arrives.
    if (!themeCell && mascotCell && (isSelf || themeId) && !themesCache?.themes) mascotCell = mascotCell.replace('class="pv-cell"', 'class="pv-cell pv-r"');
    const themeRow = themeCell || mascotCell ? `<div class="pv-theme">${themeCell}${mascotCell}</div>` : '';

    const joinedStr = formatDate(prof?.joined);
    const sinceStr = formatDate(prof?.friendsSince);
    const statusHTML = isSelf
      ? `<p class="pp-status"><span class="pp-pres">${esc(Social?.PRESENCE[cardPresence]?.label || cardPresence)}</span>${joinedStr ? `<span class="pp-joined">${esc(t('profile.joined', { date: joinedStr }))}</span>` : ''}` +
        `<span class="pp-acct">${A?.signedIn ? `${esc(t('profile.signedIn'))}${A.github ? ` · GitHub ${esc(A.github)}` : ''}` : esc(t('profile.notSignedIn'))}</span></p>`
      : isFriend
        ? `<p class="pp-status">${cardPresence ? `<span class="pp-pres">${Social?.dot?.(cardPresence, afk) ?? ''} ${esc(Social?.presenceLabel?.(cardPresence, afk) || Social?.PRESENCE?.[cardPresence]?.label || cardPresence)}</span>` : ''}${joinedStr ? `<span class="pp-joined">${esc(t('profile.joined', { date: joinedStr }))}</span>` : ''}${sinceStr ? `<span class="pp-acct">${esc(t('profile.friendsSince', { date: sinceStr }))}</span>` : ''}</p>`
        : '';

    const heroHTML =
      `<section class="pp-hero pv-hero" style="--rc:${rc}">${flameCanvas}` +
      `<div class="pp-pic">${picHTML}${dotHTML}${look ? `<span class="pe-over" aria-hidden="true">${esc(t('profile.dropPicture'))}</span>` : ''}</div>` +
      `${acts}<div class="pp-who">${nameHTML}` +
      `<p class="pp-rank"><span class="pp-dl"><span>${esc(r.name.toUpperCase())}</span><span>${esc(t('profile.levelCaps', { level }))}</span></span></p>` +
      `<div class="pf-bar pp-bar" role="progressbar" aria-label="${esc(t('profile.xp.bar'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${pct.toFixed(1)}%"></i></div>` +
      `${xpLine}${fireChip}${isSelf && window.Attack?.shieldChip ? window.Attack.shieldChip() : ''}${isSelf && meAdmin && window.Mod ? window.Mod.ownShieldHTML() : ''}</div>${standHTML}<div class="me-show"></div>` +
      (!isHidden ? (window.ProfileStats?.ai(targetKey) || '') : '') +
      (linksHTML ? `<div class="pp-links">${linksHTML}</div>` : '') +
      `${themeRow}${statusHTML}</section>`;

    const lockHTML = isFriend
      ? `<section class="pv-lock" style="--rc:${rc}"><div class="pv-lock-art">${[40, 70, 55, 90, 30, 62, 48].map((h) => `<i style="height:${h}%"></i>`).join('')}${PV_ICONS.lock}</div>` +
        `<h2>${esc(t('profile.lock.friendTitle', { name }))}</h2><p>${esc(t('profile.lock.friendBody'))}</p></section>`
      : `<section class="pv-lock" style="--rc:${rc}"><div class="pv-lock-art">${[40, 70, 55, 90, 30, 62, 48].map((h) => `<i style="height:${h}%"></i>`).join('')}${PV_ICONS.lock}</div>` +
        `<h2>${esc(t('profile.lock.title'))}</h2><p>${esc(t('profile.lock.body', { name }))}</p></section>`;

    const tokEntry = tokensCache.get(targetKey);
    const tokData = !isHidden ? tokEntry?.data : null;
    const tokSkel = !isHidden && !tokEntry
      ? `<section class="pv-tok" style="--rc:${rc}"><h2>${esc(t('profile.tokens.title'))}</h2><div class="pf-stats">${Array.from({ length: 4 }, () => '<div><i class="bd-skel" style="display:block;width:4.5rem;height:.625rem;margin-bottom:.375rem"></i><i class="bd-skel" style="display:block;width:5.5rem;height:1.25rem"></i></div>').join('')}</div><div class="tk-ai"><i class="bd-skel" style="display:block;height:1.125rem;margin-bottom:.5rem"></i><i class="bd-skel" style="display:block;width:78%;height:.875rem"></i></div></section>`
      : '';
    const tokSection = !isHidden ? (tokensHTML(tokData, rc) || tokSkel) : '';
    const howSection = isSelf ? howXPHTML(level, prof?.strip?.goal || 3) : '';

    // The mode's second sign (the first is the switch, the third the console): a plate beside the panel's own tag.
    const hdr = view.querySelector('.cv-me > header');
    if (hdr) {
      hdr.querySelector('.md-tag')?.remove();
      if (modOn) hdr.querySelector('.tag')?.insertAdjacentHTML('afterend', `<span class="md-tag"><i aria-hidden="true">#</i>${esc(t('profile.admin.tag'))}</span>`);
    }
    if (metaEl) {
      const pos = board?.week?.pos;
      metaEl.textContent = isSelf ? t('profile.meta.you') : `${isFriend ? t('profile.meta.friend') : t('profile.meta.notFriend')}${pos ? ` · ${t('profile.meta.pos', { pos })}` : ''}`;
    }

    const modCtx = { name, tag: tagText(tag) };
    const prevGrid = host.querySelector('.me-grid');
    const samePerson = prevGrid && prevGrid.dataset.pid === targetKey;
    const showMainHours = showHours || hoursPending;
    const sameLayout = samePerson && prevGrid.dataset.hidden === String(!showMainHours) && prevGrid.dataset.friend === String(isFriend);
    if (!sameLayout) {
      host.innerHTML =
        `<div class="pv-top"><button type="button" class="bd-glassbtn" data-pv-back title="${esc(t('profile.backEsc'))}">${PV_ICONS.prev}${esc(backLabel)}</button><div class="pv-top-r">${stepper}${modSwitch ? `<span class="md-sw-host" style="display:contents">${window.Mod.switchHTML()}</span>` : ''}</div></div>` +
        `<div class="me-grid${modOn ? ' md-on' : ''}${!samePerson && animate && !reduced() ? ' pv-in' : ''}" data-pid="${esc(targetKey)}" data-hidden="${!showMainHours}" data-friend="${isFriend}">` +
        `${modOn ? window.Mod.consoleHTML(prof, currentId, modCtx) : ''}<div class="me-top">${heroHTML}</div>` +
        `<div class="me-main">${showMainHours ? '<div class="me-more"></div>' : lockHTML}` +
        `${isFriend ? `<div class="pv-h2h-host" data-id="${esc(currentId)}"></div>` : ''}` +
        `<div class="pv-gh-host"></div><div class="me-inv"></div><div class="pv-tok-host">${tokSection}</div><div class="pv-cm-host"></div>` +
        `${isSelf ? `<div class="me-how">${howSection}</div>` : ''}</div></div>`;
      window.Badges?.mountShowcase(host.querySelector('.me-show'), host.querySelector('.me-inv'), targetKey, { skipFetch: true });
    } else {
      // The mode's switch and console follow the mode (and a new answer) without redrawing the rest.
      const swHost = host.querySelector('.md-sw-host');
      if (swHost && modSwitch) {
        const swHTML = window.Mod.switchHTML();
        if (swHost.__h !== swHTML) {
          const hadFocus = swHost.contains(document.activeElement);
          swHost.__h = swHTML;
          swHost.innerHTML = swHTML;
          if (hadFocus) swHost.querySelector('[data-fk="mode"]')?.focus({ preventScroll: true });
        }
      }
      host.querySelector('.me-grid')?.classList.toggle('md-on', modOn);
      if (modOn) window.Mod.paint(prevGrid, prof, currentId, modCtx);
      else prevGrid.querySelector(':scope > .md')?.remove();
      const top = host.querySelector('.me-top');
      if (top && top.__h !== heroHTML) {
        top.__h = heroHTML;
        const showSlot = top.querySelector('.me-show');
        const tmp = document.createElement('div');
        tmp.innerHTML = heroHTML;
        if (showSlot) tmp.querySelector('.me-show')?.replaceWith(showSlot);
        top.replaceChildren(...tmp.childNodes);
      }
      const tokHost = host.querySelector('.pv-tok-host');
      if (tokHost && tokHost.__h !== tokSection) {
        tokHost.__h = tokSection;
        tokHost.innerHTML = tokSection;
      }
      if (isHidden) {
        const lockEl = host.querySelector('.me-main > .pv-lock');
        if (lockEl && lockEl.__h !== lockHTML) {
          const tmp = document.createElement('div');
          tmp.innerHTML = lockHTML;
          const nextLock = tmp.firstElementChild;
          if (nextLock) {
            nextLock.__h = lockHTML;
            lockEl.replaceWith(nextLock);
          }
        }
      }
      const howHost = host.querySelector('.me-how');
      if (howHost && howHost.__h !== howSection) {
        const wasOpen = !!howHost.querySelector('details[open]');
        howHost.__h = howSection;
        howHost.innerHTML = howSection;
        if (wasOpen) howHost.querySelector('details')?.setAttribute('open', '');
      }
    }

    if (showMainHours) {
      const moreEl = host.querySelector('.me-more');
      const stripData = isSelf ? (window.Cloud?.state?.()?.xp || prof?.strip || null) : (prof?.strip || null);
      if (moreEl) window.ProfileStats?.render(moreEl, stripData, targetKey, { skipFetch: true });
    }
    // GitHub's calendar (github-calendar.js): after the hours and head to head, before the badges. `prof.github` is null
    // when this viewer sees nothing (off, not linked, shadowed, or the server has no GitHub token): then nothing is drawn.
    window.GhCal?.mount(host.querySelector('.pv-gh-host'), targetKey, prof?.github || null, isSelf);
    // The comments under the rest (comments.js): it asks the API itself and draws nothing where you can't see them.
    window.Comments?.mount(host.querySelector('.pv-cm-host'), targetKey, { isSelf, isFriend, name });
    if (isFriend) {
      const h2hEl = host.querySelector('.pv-h2h-host');
      const meObj = { name: Social?.state()?.me?.name || t('profile.you'), avatar: A?.avatar || null, level: prof?.level || 1 };
      const themObj = { id: currentId, name, nick, avatar, level };
      if (h2hEl) window.Community?.mountRivalry(h2hEl, themObj, meObj, { skipFetch: true });
    }

    const c = host.querySelector('canvas.pp-fire');
    if (c && !heroFires.has(c) && window.Fire) {
      heroFires.add(c);
      window.Fire.burn(c, { reach: [26, 0, 0], scale: 8, look: c.dataset.look });
    }
    window.WebPriv?.decorate();
  }

  const inFlight = new Set();
  function fetchPerson(id, targetKey, force) {
    const now = Date.now();
    const pCache = profileCache.get(targetKey);
    const needProf = force || !pCache || now - pCache.at >= CACHE_MS;
    const repaint = () => {
      if (currentId === id && document.querySelector('#profile-view.on')) renderPerson(false);
    };

    // One screen request brings identity, hours, badges, weekly tokens and rivalry together.
    if (needProf && !inFlight.has(targetKey)) {
      inFlight.add(targetKey);
      const req = window.Social?.profile
        ? window.Social.profile(targetKey)
        : api('GET', `v1/screens/profile/${encodeURIComponent(targetKey)}`);
      req.then((r) => {
        inFlight.delete(targetKey);
        const at = Date.now();
        // An error answer is not real data: it expires after ~5 s so the next look asks again, not after a minute.
        if (r) profileCache.set(targetKey, { at: r.error ? at - CACHE_MS + 5000 : at, data: r });
        if (!r || r.error) {
          // Nothing will arrive: the token and hours skeletons would pulse forever, so they say so instead.
          tokensCache.set(targetKey, { at, data: { error: true } });
          window.ProfileStats?.load?.(targetKey);
        }
        if (r && !r.error) {
          tokensCache.set(targetKey, { at, data: r.tokens || { hidden: true } });
          window.ProfileStats?.ingest?.(targetKey, r);
          if (targetKey !== 'me') window.Badges?.ingest?.(targetKey, r.badges);
          if (r.relation === 'friend' || r.rivalry !== undefined) window.Community?.ingestRivalry?.(targetKey, r.rivalry);
          if (r.github) window.GhCal?.load(targetKey, force);
        }
        repaint();
      });
    }
    themeList(true).then(repaint);
  }

  function openPerson(id, opts = {}) {
    const S = window.Social?.state();
    const rawId = !id || id === 'me' || (S?.me?.id && id === S.me.id) ? 'me' : String(id);
    const prevFrom = currentId ? currentOpts.from : null;
    // Another person (or the same one opened again from nothing): the moderation console's open form is dropped.
    if (currentId && currentId !== rawId) window.Mod?.leave?.();
    const from = opts.from || prevFrom || (document.querySelector('#board-view.on') ? 'board' : document.querySelector('#friends-view.on') ? 'friends' : 'dash');
    if (!currentId && from === 'board') {
      scrollWas = document.querySelector('#board-view .bd-scroll')?.scrollTop || 0;
    }
    currentId = rawId;
    currentOpts = { ...opts, from };

    const doOpen = () => {
      const view = document.getElementById('profile-view');
      if (view && !view.classList.contains('on')) window.GitView?.view('profile');
      renderPerson(!opts.instant);
      if (opts.edit && rawId === 'me') window.ProfileEdit?.open();
    };

    if (document.startViewTransition && !reduced() && !opts.instant && opts.picEl) {
      opts.picEl.style.viewTransitionName = 'pv-pic';
      const vt = document.startViewTransition(() => {
        doOpen();
        const big = document.querySelector('#profile-view .me-pic');
        if (big) big.style.viewTransitionName = 'pv-pic';
      });
      vt.finished.finally(() => {
        document.querySelectorAll('[style*="view-transition-name"]').forEach((el) => (el.style.viewTransitionName = ''));
      });
    } else {
      doOpen();
    }

    const live = document.getElementById('bd-live');
    if (live) {
      const { prof, seed, f } = buildPersonData(rawId, opts);
      const who = prof?.name || seed?.name || f?.name;
      if (who) live.textContent = t('profile.live', { name: who });
    }

    fetchPerson(rawId, rawId);
  }

  function closePerson() {
    if (!currentId && !document.querySelector('#profile-view.on')) return;
    const closedId = currentId;
    window.Mod?.leave?.();
    const from = currentOpts.from || 'dash';
    const onBack = currentOpts.onBack;
    currentId = null;
    currentOpts = {};
    applyOwnerTheme(null, true);
    document.body.classList.remove('pv-visiting');
    if (window.ProfileEdit?.isOpen?.()) window.ProfileEdit.close();

    const doClose = () => {
      if (typeof onBack === 'function') {
        onBack();
      } else {
        const dest = BACK_LABELS[from] ? from : 'dash';
        window.GitView?.view(dest);
      }
      if (from === 'board') {
        const sc = document.querySelector('#board-view .bd-scroll');
        if (sc) sc.scrollTop = scrollWas;
        const row = closedId && closedId !== 'me' && document.querySelector(`#board-view [data-open="${CSS.escape(closedId)}"]`);
        if (row) {
          const av = row.querySelector('.bd-av');
          if (av) av.style.viewTransitionName = 'pv-pic';
          row.focus({ preventScroll: true });
        }
      }
    };

    const big = document.querySelector('#profile-view .me-pic');
    if (document.startViewTransition && !reduced() && big && from === 'board') {
      big.style.viewTransitionName = 'pv-pic';
      const vt = document.startViewTransition(doClose);
      vt.finished.finally(() => {
        document.querySelectorAll('[style*="view-transition-name"]').forEach((el) => (el.style.viewTransitionName = ''));
      });
    } else {
      doClose();
    }
  }

  async function handleAction(act, btn) {
    if (!currentId || currentId === 'me') return;
    // The person this click was for: the page can step to someone else while a request is on its way.
    const id = currentId;
    const { prof, seed, f } = buildPersonData(id, currentOpts);
    const person = prof || seed || f;
    if (!person) return;
    if (act === 'msg') return window.Social?.openChat(id);
    if (act === 'add' || act === 'accept') {
      if (btn) btn.disabled = true;
      const S = window.Social?.state();
      const inc = S?.incoming?.find((r) => r.from?.id === id);
      const r = act === 'accept' && inc
        ? await window.Social.accept(inc.id)
        : await window.Social.request(window.Social.handle(person));
      if (r && r.error && r.error !== 'already_requested' && r.error !== 'already_friends') {
        if (btn) btn.disabled = false;
        return say(errText(r.error));
      }
      window.Sfx?.play('accept');
      const nowFriend = !!(r?.friend || r?.error === 'already_friends');
      const pEntry = profileCache.get(id);
      if (pEntry?.data && !pEntry.data.error) pEntry.data.relation = nowFriend ? 'friend' : 'requested';
      say(nowFriend ? t('profile.toast.friends', { name: window.Social.handle(person) }) : t('profile.toast.requested', { name: window.Social.handle(person) }));
      if (currentId === id) renderPerson(false);
      fetchPerson(id, id, nowFriend);
    }
    if (act === 'more') openMoreMenu(btn, person);
  }

  function openMoreMenu(btn, person) {
    document.querySelector('.pv-more-menu')?.remove();
    const m = document.createElement('div');
    m.className = 'mn-ctx pv-more-menu';
    m.setAttribute('role', 'menu');
    m.style.position = 'fixed';
    const r = btn.getBoundingClientRect();
    m.style.left = `${Math.max(8, Math.min(r.right - 200, innerWidth - 220))}px`;
    m.style.top = `${Math.max(8, Math.min(r.bottom + 6, innerHeight - 100))}px`;
    const curNick = window.Social?.nick(currentId) || '';
    const isFriend = !!window.Social?.friend(currentId);
    // Block / Unblock (comments.js): they can't comment on you, message you or ask you to be friends; they still see your profile.
    const blockLabel = () => esc(t(window.Comments?.isBlocked(currentId) ? 'comments.unblock' : 'comments.block', { name: person.name }));
    m.innerHTML = (isFriend
      ? `<button type="button" role="menuitem" data-pvm="nick">${esc(curNick ? t('profile.menu.changeNick') : t('profile.menu.setNick'))}</button>` +
        `<button type="button" role="menuitem" class="danger" data-pvm="remove">${esc(t('profile.menu.remove'))}</button>`
      : '') + (window.Comments ? `<button type="button" role="menuitem" class="danger" data-pvm="block">${blockLabel()}</button>` : '');
    // The list of who you blocked may not be here yet: the item says so once it is.
    window.Comments?.loadBlocks().then(() => {
      const b = m.querySelector('[data-pvm="block"]');
      if (b && m.isConnected) b.textContent = t(window.Comments.isBlocked(currentId) ? 'comments.unblock' : 'comments.block', { name: person.name });
    });
    m.onclick = async (ev) => {
      const item = ev.target.closest('[data-pvm]');
      if (!item) return;
      if (item.dataset.pvm === 'block') {
        m.remove();
        const id = currentId;
        const already = window.Comments.isBlocked(id);
        await window.Comments.setBlocked({ id, name: person.name, tag: person.tag, avatar: person.avatar }, !already);
        return;
      }
      if (item.dataset.pvm === 'nick') {
        m.innerHTML =
          `<form class="pv-nick-pop"><input type="text" maxlength="32" placeholder="${esc(t('profile.nick.placeholder', { name: person.name }))}" value="${esc(curNick)}">` +
          '<div class="pv-nick-row">' +
          (curNick ? `<button type="button" class="pe-btn" data-pvn="clear">${esc(t('profile.nick.clear'))}</button>` : '') +
          `<button type="submit" class="pe-btn pe-primary">${esc(t('common.save'))}</button></div></form>`;
        const input = m.querySelector('input');
        input.focus();
        input.select();
        m.querySelector('[data-pvn="clear"]')?.addEventListener('click', async () => {
          m.remove();
          await window.Social.setNick(currentId, '');
          renderPerson(false);
        });
        m.querySelector('form').onsubmit = async (fe) => {
          fe.preventDefault();
          const v = input.value.trim();
          m.remove();
          await window.Social.setNick(currentId, v);
          renderPerson(false);
        };
      } else if (item.dataset.pvm === 'remove') {
        m.remove();
        const id = currentId;
        const res = await window.Social.unfriend(id);
        if (res?.error) return say(t('profile.toast.removeFailed'));
        const pEntry = profileCache.get(id);
        if (pEntry?.data && !pEntry.data.error) pEntry.data.relation = 'none';
        renderPerson(false);
      }
    };
    document.body.appendChild(m);
    m.querySelector('button')?.focus();
    setTimeout(() => document.addEventListener('mousedown', function off(ev) {
      if (!m.contains(ev.target) && ev.target !== btn) {
        m.remove();
        document.removeEventListener('mousedown', off, true);
      }
    }, true));
  }

  document.addEventListener('click', (e) => {
    const view = e.target.closest?.('#profile-view');
    if (!view || !currentId) return;
    if (e.target.closest('[data-pv-back]')) {
      e.preventDefault();
      e.stopPropagation();
      return closePerson();
    }
    const goBtn = e.target.closest('[data-pv-go]');
    if (goBtn && goBtn.dataset.pvGo && !goBtn.disabled) {
      e.preventDefault();
      // The next person gets their own seed from the list, not the one the last person had: a slow or failed load
      // would otherwise show (and "Add friend" would go to) the previous person.
      const seed = (Array.isArray(currentOpts.list) && currentOpts.list.find((x) => x.id === goBtn.dataset.pvGo)) || null;
      return openPerson(goBtn.dataset.pvGo, { ...currentOpts, seed, instant: true, picEl: null });
    }
    const actBtn = e.target.closest('[data-pv-act]');
    if (actBtn) {
      e.preventDefault();
      return handleAction(actBtn.dataset.pvAct, actBtn);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!currentId || !document.querySelector('#profile-view.on')) return;
    // A menu over the profile (Settings, feedback, the shortcut list) owns Esc, and typing in a field owns Option+Left / Cmd+[.
    if (document.querySelector('#cloudui.on, #cheatsheet')) return;
    if (e.key !== 'Escape' && e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'Escape') {
      const moreMenu = document.querySelector('.pv-more-menu');
      if (moreMenu) {
        e.preventDefault();
        e.stopPropagation();
        moreMenu.remove();
        document.querySelector('#profile-view .pv-more')?.focus();
        return;
      }
      // An open moderation form closes first, then the profile.
      if (window.Mod?.escape?.()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (document.querySelector('.bdg-ctx, .pic-zoom, .pe.on, .mn-ctx')) return;
      e.preventDefault();
      e.stopPropagation();
      closePerson();
    } else if ((e.key === '[' && e.metaKey) || (e.key === 'ArrowLeft' && e.altKey)) {
      e.preventDefault();
      e.stopPropagation();
      closePerson();
    }
  });

  document.addEventListener('mouseup', (e) => {
    if (e.button === 3 && currentId && document.querySelector('#profile-view.on')) {
      e.preventDefault();
      closePerson();
    }
  });

  window.addEventListener('profilestats', () => {
    if (currentId && document.querySelector('#profile-view.on')) renderPerson(false);
  });
  // Viktoria switched, levelled, downloaded or removed in this app: your own row, and "same as you" on theirs.
  const repaintOpen = () => { if (currentId && document.querySelector('#profile-view.on')) renderPerson(false); };
  window.addEventListener('mascotchange', repaintOpen);
  // Moderation turned on or off (moderation.js): the switch, the plate in the header and the console follow.
  window.addEventListener('modmode', repaintOpen);
  // mascotasset fires several times a second while downloading: repaint only when readiness flips.
  let mascotReady = null;
  window.addEventListener('mascotasset', () => {
    const r = window.MascotUI ? window.MascotUI.ready() : true;
    if (r === mascotReady) return;
    mascotReady = r;
    repaintOpen();
  });
  // GitHub's calendar landed, or its switch changed (here, or on another computer of yours: `stale`, ask the server again).
  window.addEventListener('ghcal', (e) => {
    if (!currentId || !document.querySelector('#profile-view.on') || e.detail?.key !== currentId) return;
    if (e.detail.stale) fetchPerson(currentId, currentId, true);
    else if (!e.detail.changed) renderPerson(false);
  });
  window.addEventListener('profiledraft', () => {
    if (currentId === 'me' && document.querySelector('#profile-view.on')) renderPerson(false);
  });
  window.addEventListener('account', () => {
    if (currentId === 'me' && document.querySelector('#profile-view.on')) renderPerson(false);
  });
  // badges.js loads after this file, so the subscription waits for the first drawing.
  let badgesHeard = false;
  function hearBadges() {
    if (badgesHeard || !window.Badges?.on) return;
    badgesHeard = true;
    window.Badges.on(() => {
      if (currentId && document.querySelector('#profile-view.on')) renderPerson(false);
    });
  }
  window.Social?.on((ev) => {
    if (!currentId || !document.querySelector('#profile-view.on')) return;
    if (['friend', 'unfriended', 'request_gone', 'nickname', 'presence', 'outgoing', 'snapshot'].includes(ev.type)) {
      // The cached answer's relation would win over this event for up to a minute, so these ask again.
      if (currentId !== 'me' && ['friend', 'unfriended', 'request_gone'].includes(ev.type)) fetchPerson(currentId, currentId, true);
      renderPerson(false);
    }
  });

  function reset() {
    window.Mod?.leave?.();
    currentId = null;
    currentOpts = {};
    applyOwnerTheme(null, true);
    document.body.classList.remove('pv-visiting');
    if (window.ProfileEdit?.isOpen?.()) window.ProfileEdit.close();
  }

  return {
    mount, links, normalize, detect, safe, shortText, zoom, open, cut, square, api, say, errText, takes,
    SITES, site, ICONS, MAX_URL, SIZE,
    repaint: repaintOpen, refresh: (id) => fetchPerson(id, id, true),
    openPerson, closePerson, reset, isVisiting: () => !!(currentId && currentId !== 'me'), currentId: () => currentId,
    // How the open profile was opened (where Back goes, the list to step through): attack.js opens it again so after an attack.
    opts: () => ({ ...currentOpts }),
  };
})();
