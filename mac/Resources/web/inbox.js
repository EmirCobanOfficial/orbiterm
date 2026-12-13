'use strict';

// The bell (the activity bar's notifications view; cloud.js mounts it and hands over what only it knows): an inbox in
// two panes, as Mail and Linear's Inbox, in the app's own warm look. Left, what came, newest first, under its day, a
// glass filter floating over it (All · News · Badges · Friends); right, the one picked, in full, each kind its own sheet:
// an update's version in molten numerals and its highlights as tiles (what you voted for lit in amber), a badge's art
// with the app's flame (fire.js) rising behind it the first time it's opened, a friend's moment with a way to message
// them. Several friends' moments of one kind on one day fold into a stack that opens on a click, as the Notification
// Center's. Opening the view reads everything (YouTube's bell): the dots stay while it's open. No sound, no dismiss, no
// "mark all read": news to read, not a to-do list. The design: ~/Desktop/orbiterm-zil-tasarim/spec.md. Its look:
// notifications.css.
// A comment on your profile is Steam's comment notification (araştırma/profil-imza/steam-bildirim.md): the writer's picture,
// "X commented on your profile", their words in quotes; all of them one row (the newest, "+N" for the others still unread),
// and a click on it opens your profile at its comments.
// What has no history on the server is kept here, newest 20 each: your level-ups (nf.levels) and the friend requests
// accepted (nf.friends); and the friends' moments the feed told of (nf.feed), as the server keeps only today's flames
// and a week of badges.
window.Inbox = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // A badge's rarity, how many in a hundred have it, as a number whatever the API sent.
  const pct = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const read = (k, d) => {
    try {
      const v = JSON.parse(localStorage.getItem(k));
      return v ?? d;
    } catch {
      return d;
    }
  };
  const write = (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  };
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DAY = 864e5;
  const BADGE_DAYS = 60; // your badges earned in the last 60 days are listed
  const KEEP = 14 * DAY; // friends' moments kept here
  const STAR = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 .8l1.55 3.4 3.7.4-2.77 2.5.78 3.65L6 8.9 2.74 10.75l.78-3.65L.75 4.6l3.7-.4z"/></svg>';
  const CHECK = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.3l2.3 2.2 4.7-5"/></svg>';
  const WARM = '255, 176, 87'; // a stack, the goal, someone whose level isn't known
  const FILTERS = [['all', 'inbox.filter.all'], ['news', 'inbox.filter.news'], ['badges', 'inbox.filter.badges'], ['friends', 'inbox.filter.friends']];
  const noneText = (f) => (I18N.has(`inbox.none.${f}`) ? t(`inbox.none.${f}`) : '');

  // ---------- what's kept here ----------
  const levels = () => read('nf.levels', []);
  // Last week's card, once the API has written the week and you were on its board with an hour or more: one row a week
  // (week, place, total, seconds, at), the latest 8. nf.weeksSkip: the week looked at that you weren't eligible for.
  const weeksKept = () => read('nf.weeks', []);
  const accepted = () => read('nf.friends', []);
  // Badges, levels and friends' moments are unread when newer than this (set when the view opens). The first time, now:
  // what you earned before this version doesn't light the bell.
  let seenAt = Number(read('nf.seenAt', 0)) || 0;
  if (!seenAt) write('nf.seenAt', (seenAt = Date.now()));
  const seen = (t) => write('nf.seenAt', (seenAt = Math.max(seenAt, t)));

  const feed = new Map((read('nf.feed', []) || []).filter((l) => l && l.id).map((l) => [l.id, l]));
  // The feed's lines worth keeping: friends' badges and flames, a new #1, the goal (the count of strangers' flames isn't).
  function keepLines(lines) {
    let changed = false;
    for (const l of lines || []) {
      if (!l || !l.id || !['badge', 'top', 'goal', 'fire'].includes(l.kind) || feed.has(l.id)) continue;
      feed.set(l.id, l);
      changed = true;
    }
    if (!changed) return false;
    const now = Date.now();
    const list = [...feed.values()].filter((l) => now - +new Date(l.at) < KEEP).sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, 40);
    feed.clear();
    list.forEach((l) => feed.set(l.id, l));
    write('nf.feed', list);
    return true;
  }
  const feedOn = () => !!(window.Social && Social.prefs().feed);

  // ---------- time ----------
  const dayStart = (t) => {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const daysAgo = (t) => Math.round((dayStart(Date.now()) - dayStart(t)) / DAY);
  const section = (t) => {
    const n = daysAgo(t);
    return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 7 ? 'week' : 'earlier';
  };
  const hm = (ts) => I18N.fmtDate(new Date(ts), { hour: '2-digit', minute: '2-digit' });
  // A row's: 12m, 3h today; the clock yesterday; the weekday this week; the date before.
  function rowTime(ts) {
    if (!ts) return '';
    const n = daysAgo(ts), s = Math.max(0, (Date.now() - ts) / 1000);
    if (n <= 0) return s < 60 ? t('inbox.time.now') : s < 3600 ? t('inbox.time.m', { n: Math.floor(s / 60) }) : t('inbox.time.h', { n: Math.floor(s / 3600) });
    if (n === 1) return hm(ts);
    if (n < 7) return I18N.fmtDate(new Date(ts), { weekday: 'short' });
    return I18N.fmtDate(new Date(ts), { day: 'numeric', month: 'short' });
  }
  // A sheet's: Today, 12:08 · Wednesday 11 November, 14:02.
  const fullTime = (ts) => {
    const n = daysAgo(ts);
    return `${n <= 0 ? t('common.time.today') : n === 1 ? t('common.time.yesterday') : I18N.fmtDate(new Date(ts), { weekday: 'long', day: 'numeric', month: 'long' })}, ${hm(ts)}`;
  };
  const ago = (ts) => I18N.fmtRelative(new Date(ts));
  const agoShort = (ts) => (Date.now() - ts < 86400e3 ? I18N.fmtRelative(new Date(ts)) : fullTime(ts));

  // ---------- the pieces ----------
  const num = (n) => I18N.fmtNumber(Number(n || 0));
  const rankOf = (level) => (window.Xp ? Xp.rank(level || 1) : { name: '', color: WARM, from: 1 });
  const nextRank = (level) => (window.Xp ? Xp.RANKS.find((r) => r.from > level) : null);
  // Each rank's colour said in words (xp.js RANKS).
  // By the rank's id (xp.js), not its name: the name is in the app's language.
  const RANK_WORD = ['academy', 'genin', 'chunin', 'jonin', 'anbu', 'sannin', 'kage'];
  const rankWord = (r) => (r && RANK_WORD.includes(r.id) ? t(`inbox.rankColor.${r.id}`) : '');
  const rankChanged = (l) => rankOf(l.level).name !== rankOf(l.from || l.level - 1).name;
  const Art = () => window.BadgeArt;
  // A badge's colour is its metal (bronze, silver, gold, diamond, legend), or a one-off's own: fixed, as the art is.
  const metal = (id, tier) => (Art() ? Art().glow(id, tier)[0] : WARM);
  const art = (id, tier, size) => (Art() ? Art().svg(id, tier, size) : '');
  const badgeName = (b) => (Art() ? Art().name(b.id) : '') || b.name || t('inbox.badge.fallback');
  const tierName = (b) => (Art() ? Art().tierName(b.id, b.tier, b.tiered ?? b.tiers) : '');
  const rare = (r) => r != null && r <= 5; // stricter than Xbox's and Steam's 10%: with rarity per tier, 9% made it common
  // A release's line: its topic (before the ":") and the rest.
  function parts(text) {
    const m = /^([^:]{1,40}):\s+([\s\S]*)$/.exec(String(text || ''));
    return m ? { topic: m[1], rest: m[2] } : { topic: '', rest: String(text || '') };
  }
  const cap = (s) => (s ? s[0].toLocaleUpperCase(I18N.locale) + s.slice(1) : s);
  const shortVer = (v) => String(v || '').replace(/^v/i, '').split('.').slice(0, 2).join('.');
  const names = (list) => (list.length < 2 ? list.join('') : new Intl.ListFormat(I18N.locale, { style: 'long', type: 'conjunction' }).format(list));

  // What a tier takes comes from the API (`ladder`: only the tiers you hold): the app never lists the rest.
  const amount = (n, unit) => (I18N.has(`inbox.unit.${unit}_other`) ? t(`inbox.unit.${unit}`, { count: n, n: num(n) }) : `${num(n)} ${unit}`);

  // Who a friend's moment is about: what's known of them (their picture, level, presence), else the line's name.
  function who(w) {
    const f = w && w.id && window.Social ? Social.friend(w.id) : null;
    const lvl = f && f.xp ? f.xp.level : null;
    const r = rankOf(lvl || 1);
    return {
      id: w && w.id, friend: !!f, name: (f && f.nick) || (f && f.name) || (w && w.name) || '?',
      tag: f ? f.tag : w && w.tag, avatar: f && f.avatar, presence: f && f.presence, xp: f && f.xp,
      level: lvl, rank: lvl ? r.name : '', rc: lvl ? r.color : WARM, admin: (f && f.admin) || (w && w.admin) || false,
    };
  }
  const av = (p, sub) =>
    `<span class="nf-av" style="--rc:${p.rc}">${p.avatar ? `<img alt="" src="${esc(p.avatar)}">` : esc(p.name.trim().charAt(0).toUpperCase() || '?')}</span>` +
    (sub ? `<span class="nf-sub">${sub}</span>` : '');

  // ---------- a comment on your profile ----------
  // Who wrote it: a friend as the app knows them, anyone else by the name and picture the notification carries.
  function cmWho(n) {
    const p = (n && n.params) || {};
    const by = p.by && typeof p.by === 'object' ? p.by : { name: p.name };
    const w = who(by);
    if (!w.avatar && by.avatar) w.avatar = by.avatar;
    return w;
  }
  // Its words as the notification carries them: every [spoiler] already covered by the API (a mark stands for it, drawn as a
  // covered chip), and the bad words masked while your filter is on (the API masks them too; this follows the switch at once).
  const SPOILER_RE = /\u2588{3,}/g;
  function cmText(n) {
    const p = (n && n.params) || {};
    const s = typeof p.text === 'string' ? p.text : String((n && n.body) || '');
    return window.Comments?.prefs().filter !== false && window.Profanity ? Profanity.mask(s) : s;
  }
  const cmPlain = (n) => cmText(n).replace(SPOILER_RE, t('messages.comment.spoiler'));
  const cmQuote = (n) => {
    const s = cmText(n);
    return s ? `<q>${esc(s).replace(SPOILER_RE, `<i class="cm-spm" role="img" aria-label="${esc(t('messages.comment.spoiler'))}"></i>`)}</q>` : '';
  };
  const cmMore = (it) => (it.more > 0 ? t('messages.comment.more', { count: it.more, n: it.more }) : '');
  // A shared env's pictures, drawn as the app draws them (EnvKit): the project's tile coloured from its share id, a person's face from
  // theirs (the photo when there is one, else initials). FNV-1a over the id's UTF-8 bytes, as EnvKit.hash.
  const envHash = (s) => {
    let h = 2166136261;
    for (const b of new TextEncoder().encode(String(s || ''))) h = Math.imul(h ^ b, 16777619) >>> 0;
    return h;
  };
  const ENV_FACES = [[12, 3], [13, 5], [11, 3], [10, 2], [7, 6], [13, 9], [15, 7], [7, 12], [11, 6], [13, 14], [14, 12], [10, 3]];
  const envInitials = (name) => {
    const w = String(name || '?').trim().split(/\s+/).filter(Boolean);
    return (w.length > 1 ? w[0].charAt(0) + w[1].charAt(0) : (w[0] || '?').charAt(0)).toLocaleUpperCase(I18N.locale);
  };
  const envTile = (share, size, waiting) =>
    `<span class="env-pt v${envHash(share.id) % 5}${waiting ? ' wait' : ''}" style="--s:${size}rem">${esc((String(share.title || '').trim().charAt(0) || '?').toLocaleUpperCase(I18N.locale))}</span>`;
  const envFace = (p, raw, size) => {
    const [c1, c2] = ENV_FACES[envHash(raw && raw.id) % ENV_FACES.length];
    const pic = p.avatar || (raw && raw.avatar);
    return `<span class="env-av" style="--s:${size}rem;--c1:var(--a${c1});--c2:var(--a${c2})">${pic ? `<img alt="" src="${esc(pic)}">` : esc(envInitials(p.name))}</span>`;
  };
  const ENV_SVG = (d) => `<svg class="env-ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const ENV_ICON = {
    share: ENV_SVG('<circle cx="8.2" cy="12" r="3"/><path d="M11.2 12h8.3M16.6 12v2.6M19.5 12v3"/><path d="M4.2 7.3A9.2 9.2 0 0 1 18.6 5.4"/><path d="M18.9 2.6v3h-3"/><path d="M19.8 16.7A9.2 9.2 0 0 1 5.4 18.6"/><path d="M5.1 21.4v-3h3"/>'),
    doc: ENV_SVG('<path d="M14 3H7.5A2.5 2.5 0 0 0 5 5.5v13A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V8z"/><path d="M14 3v3.5A1.5 1.5 0 0 0 15.5 8H19"/>'),
    lock: ENV_SVG('<rect x="5" y="10.5" width="14" height="10.5" rx="2.6"/><path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7"/><path d="M12 14.6v2.4"/>'),
  };

  // ---------- the items ----------
  let C = null; // cloud.js's side: S, wnUnread, releases, richText, …
  let host = null, view = null, liveEl = null;
  const st = { filter: 'all', sel: null, open: new Set() };
  let isOpen = false, snap = 0, relFresh = false, entering = false;
  const live = new Set(); // ids that just came live (a note, a friend's moment, a level, an accepted request)
  let badgeLive = false; // a badge was just earned: the next inventory brings it
  let known = null; // the ids listed at the last render while open (a badge not among them is the one just earned)
  let waiting = 0; // arrivals while scrolled down (the "↑ 1 new" pill)
  let layout = '', segKey = '', listHTML = null, sheetId = null, sheetHTML = '', stopFire = null;
  const burned = new Set(); // badges and levels whose flame has burned
  const votes = new Map(); // version -> { at, items } (WhatsNew.voted)
  const since = () => (isOpen ? snap : seenAt);

  function friendItem(l, unreadSince) {
    const at = +new Date(l.at);
    return { id: `f:${l.id}`, kind: l.kind === 'goal' ? 'goal' : 'friend', f: 'friends', at, unread: at > unreadSince, line: l, what: l.kind };
  }

  function collect() {
    const S = (C && C.S()) || {};
    const out = [];
    const t = since();
    // News: the developer's notes, and every release you have.
    const N = window.Social ? Social.notes() : null;
    const fresh = C.fresh();
    // Comments on your profile are one row, as Steam rolls a thread's notifications up: the newest, and how many more are unread.
    const cms = [];
    if (N) {
      for (const n of N.list) {
        const it = { id: `n:${n.id}`, kind: 'dev', f: 'news', at: +new Date(n.at), unread: fresh.has(n.id) || !n.read, note: n };
        if (n.kind === 'profile_comment') cms.push(it);
        else out.push(it);
      }
    }
    if (cms.length) {
      cms.sort((a, b) => b.at - a.at);
      const news = cms.filter((k) => k.unread).length;
      out.push({ id: 'cm', kind: 'comment', f: 'friends', at: cms[0].at, unread: news > 0, note: cms[0].note, all: cms, more: Math.max(0, news - 1) });
    }
    const rels = (window.WhatsNew?.on && C.releases()) || [];
    const cur = rels.length ? C.current(rels) : null;
    for (const r of rels) {
      if (S.build && r.build > S.build) continue;
      const isCur = r === cur;
      out.push({ id: `r:${r.version}`, kind: 'release', f: 'news', at: +new Date(r.publishedAt), unread: isCur && (C.wnUnread() || relFresh), rel: r, current: isCur });
    }
    // Your badges of the last 60 days, each at its tier now.
    const B = window.Badges?.mine();
    if (B && B.badges) {
      for (const b of B.badges) {
        const at = b.earnedAt ? +new Date(b.earnedAt) : 0;
        if (!b.tier || !at || Date.now() - at > BADGE_DAYS * DAY) continue;
        out.push({ id: `b:${b.id}:${b.tier}`, kind: 'badge', f: 'badges', at, unread: at > t, b });
      }
    }
    for (const l of levels()) out.push({ id: `l:${l.level}:${l.at}`, kind: 'level', f: 'badges', at: l.at, unread: l.at > t, lv: l });
    for (const w of weeksKept()) out.push({ id: `w:${w.week}`, kind: 'week', f: 'badges', at: w.at, unread: w.at > t, w });
    // Friends' moments, while the community feed is on (Settings → Privacy). Two or more badges, or flames, on one day
    // fold into a stack.
    if (feedOn()) {
      const groups = new Map();
      for (const l of feed.values()) {
        const it = friendItem(l, t);
        if (Date.now() - it.at > KEEP) continue;
        if ((l.kind === 'badge' || l.kind === 'fire') && !l.mine) {
          const key = `s:${l.kind}:${dayStart(it.at)}`;
          if (!groups.has(key)) groups.set(key, []);
          const g = groups.get(key);
          // One flame line per person per day: a flame that went up a tier twice keeps only its highest line.
          const dup = l.kind === 'fire' ? g.findIndex((k) => k.line.who?.id === l.who?.id) : -1;
          if (dup < 0) g.push(it);
          else if ((l.tier || 0) > (g[dup].line.tier || 0)) g[dup] = it;
        } else out.push(it);
      }
      for (const [key, kids] of groups) {
        if (kids.length < 2) {
          out.push(kids[0]);
          continue;
        }
        kids.sort((a, b) => b.at - a.at);
        out.push({ id: key, kind: 'stack', f: 'friends', at: kids[0].at, unread: kids.some((k) => k.unread), kids, of: kids[0].what });
      }
      for (const a of accepted()) out.push({ id: `a:${a.id}:${a.at}`, kind: 'friend', f: 'friends', at: a.at, unread: a.at > t, line: { who: a }, what: 'accepted' });
    }
    // A shared note a friend invited you to: stays here until you answer it.
    for (const n of window.Social?.noteInvites?.() || []) out.push({ id: `ni:${n.id}`, kind: 'noteInvite', f: 'friends', at: +new Date(n.updatedAt) || Date.now(), unread: true, inv: n });
    // A shared env a friend invited you to: the same, stays until you answer it.
    for (const n of window.Social?.envInvites?.() || []) out.push({ id: `ei:${n.id}`, kind: 'envInvite', f: 'friends', at: +new Date(n.updatedAt) || Date.now(), unread: true, inv: n });
    out.sort((a, b) => b.at - a.at);
    // An update waiting to go in: pinned above them all, never filtered out.
    if (S.update && window.WhatsNew) out.unshift({ id: 'u', kind: 'update', f: 'news', at: 0, unread: false, rel: S.update, pinned: true });
    return out;
  }
  const flat = (list) => list.flatMap((it) => (it.kids ? it.kids : [it]));
  const find = (list, id) => {
    for (const it of list) {
      if (it.id === id) return it;
      for (const k of it.kids || []) if (k.id === id) return k;
    }
    return null;
  };

  // ---------- what each kind says ----------
  function arranged(r, update) {
    const v = !update && votes.get(r.version);
    return WhatsNew.arrange(r, v ? v.items : []);
  }
  function kOf(it) {
    switch (it.kind) {
      case 'release': case 'update': return 'var(--amber-rgb)';
      case 'badge': return metal(it.b.id, it.b.tier);
      case 'level': return rankOf(it.lv.level).color;
      case 'week': return 'var(--amber-rgb)';
      case 'friend': return who(it.line.who).rc;
      case 'stack': case 'goal': return WARM;
    }
    return 'var(--accent-rgb)';
  }
  function friendTitle(it) {
    const l = it.line, n = who(l.who).name;
    switch (it.what) {
      case 'badge': {
        const b = l.badge || {};
        const tn = tierName(b);
        return t('inbox.friend.badge', { name: n, badge: `${badgeName(b)}${tn ? ` · ${tn}` : ''}` });
      }
      case 'fire': return t(l.tier === 2 ? 'inbox.friend.fire.hottest' : 'inbox.friend.fire.on', { name: n });
      case 'top': return l.mine ? t('inbox.friend.top.mine') : t('inbox.friend.top', { name: n });
      case 'accepted': return t('inbox.friend.accepted', { name: n });
    }
    return '';
  }
  // What a badge's own line says about how it's earned (empty when the API gave none).
  function badgeHow(it) {
    const b = it.line.badge || {};
    const mine = window.Badges?.mine()?.badges?.find((x) => x.id === b.id);
    return (mine && mine.how) || '';
  }
  function friendPrev(it) {
    const l = it.line;
    switch (it.what) {
      case 'badge': {
        const b = l.badge || {};
        return badgeHow(it) || (b.rare != null ? t('inbox.friend.badge.pct', { pct: pct(b.rare) }) : '');
      }
      case 'fire': {
        if (l.tier === 2) return t('inbox.friend.fire.week');
        const x = who(l.who).xp, s = x && (x.today || x.last24);
        return s && window.Xp ? t(x.today ? 'inbox.friend.fire.today' : 'inbox.friend.fire.last24', { dur: Xp.dur(s) }) : t('inbox.friend.fire.among');
      }
      case 'top': return t('inbox.friend.top.prev');
      case 'accepted': return t('inbox.friend.accepted.prev');
    }
    return '';
  }
  // One entry per person in a stack; names that collide show with their tag.
  function stackPeople(it) {
    const seen = new Set(), ppl = [];
    for (const k of it.kids) {
      const w = who(k.line.who), key = k.line.who?.id ?? w.name;
      if (!seen.has(key)) { seen.add(key); ppl.push(w); }
    }
    return ppl;
  }
  function stackNames(it) {
    const ppl = stackPeople(it);
    return names(ppl.map((p) => (ppl.filter((q) => q.name === p.name).length > 1 && p.tag ? `${p.name}#${p.tag}` : p.name)));
  }
  function stackTitle(it) {
    // People are counted by id: two friends can share a name (only name + tag is unique).
    const ppl = stackPeople(it);
    if (it.of === 'badge') return ppl.length > 1 ? t('inbox.stack.badges.many', { count: ppl.length }) : t('inbox.stack.badges.one', { name: ppl[0].name, count: it.kids.length });
    return t(daysAgo(it.at) <= 0 ? 'inbox.stack.fire.today' : 'inbox.stack.fire.past', { count: ppl.length });
  }
  function titleOf(it) {
    switch (it.kind) {
      case 'release': return t('inbox.release.here', { version: it.rel.version });
      case 'update': return t('inbox.release.ready', { version: it.rel.version });
      case 'dev': return it.note.title || t('inbox.dev.from');
      case 'comment': return t('messages.comment.line', { name: cmWho(it.note).name });
      case 'badge': {
        const tn = tierName(it.b);
        return t('inbox.badge.earned', { badge: `${badgeName(it.b)}${tn ? ` · ${tn}` : ''}` });
      }
      case 'level': return rankChanged(it.lv) ? t('inbox.level.rankUp', { level: it.lv.level, rank: rankOf(it.lv.level).name }) : t('inbox.level.title', { n: it.lv.level });
      case 'week': return t('inbox.week.final');
      case 'friend': return friendTitle(it);
      case 'stack': return stackTitle(it);
      case 'goal': return t('inbox.goal.title');
      case 'noteInvite': return t('inbox.noteInvite.title', { name: who(it.inv.invitedBy || it.inv.owner).name, title: veilNote(it.inv.title) || t('inbox.noteInvite.fallback') });
      case 'envInvite': return t('inbox.envInvite.title', { name: who(it.inv.invitedBy || it.inv.owner).name, title: it.inv.title });
    }
    return '';
  }
  function prevOf(it) {
    switch (it.kind) {
      case 'release': {
        const { top } = arranged(it.rel);
        return top.map((l) => parts(l.text).topic || (window.WhatsNew ? WhatsNew.short(l.text) : l.text)).slice(0, 3).join(' · ');
      }
      case 'update': return t('inbox.release.restart');
      case 'dev': return String(it.note.body || '').split(/\n\s*\n/)[0];
      case 'comment': {
        const said = cmPlain(it.note);
        return said ? `\u201c${said}\u201d` : '';
      }
      case 'badge': return it.b.rare != null ? t(rare(it.b.rare) ? 'inbox.badge.prev.rare' : 'inbox.badge.prev', { pct: pct(it.b.rare) }) : it.b.how || '';
      case 'level': {
        const nx = nextRank(it.lv.level);
        return nx ? t('inbox.level.next', { rank: nx.name, level: nx.from }) : t('inbox.level.top', { rank: rankOf(it.lv.level).name });
      }
      case 'week': return t('inbox.week.prev', { place: num(it.w.place), total: num(it.w.total), when: wkWord(it.w.week) });
      case 'friend': return friendPrev(it);
      case 'stack': return stackNames(it);
      case 'goal': return t('inbox.goal.prev', { hours: num(it.line.hours) });
      case 'noteInvite': return guest() ? t('inbox.noteInvite.signIn.prev') : t('inbox.noteInvite.prev');
      case 'envInvite': return guest() ? t('inbox.noteInvite.signIn.prev') : t('inbox.envInvite.prev');
    }
    return '';
  }

  // ---------- the list ----------
  function icon(it, small) {
    switch (it.kind) {
      case 'release': case 'update': return `<span class="nf-ic nf-ic-ver" aria-hidden="true">${esc(shortVer(it.rel.version))}</span>`;
      case 'dev': return '<span class="nf-ic nf-ic-dev" aria-hidden="true"><img src="logo.png" alt=""></span>';
      case 'comment': return `<span class="nf-ic" aria-hidden="true">${av(cmWho(it.note), `<i class="nf-cmb">${window.Comments ? Comments.ICON.bubble : ''}</i>`)}</span>`;
      case 'badge': return `<span class="nf-ic nf-ic-badge" aria-hidden="true">${art(it.b.id, it.b.tier, 46)}</span>`;
      case 'level': return `<span class="nf-ic nf-ic-lvl" aria-hidden="true">${it.lv.level}</span>`;
      case 'week': return `<span class="nf-ic nf-ic-week${it.w.place <= 3 ? ` m${it.w.place}` : ''}" aria-hidden="true">#${it.w.place}</span>`;
      case 'goal': return '<span class="nf-ic nf-ic-goal" aria-hidden="true">🏆</span>';
      case 'noteInvite': return `<span class="nf-ic" aria-hidden="true">${av(who(it.inv.owner), '✎')}</span>`;
      case 'envInvite': {
        // The project's tile, still dashed until it's yours, with the sender's face on its corner.
        const from = it.inv.invitedBy || it.inv.owner;
        return `<span class="nf-ic" aria-hidden="true">${envTile(it.inv, 2.5)}<span class="nf-sub nf-sub-face">${envFace(who(from), from, 1.375)}</span></span>`;
      }
      case 'stack': {
        const ppl = [];
        for (const k of it.kids) if (!ppl.some((p) => p.id === k.line.who?.id)) ppl.push(who(k.line.who));
        return `<span class="nf-ic nf-ic-stack" aria-hidden="true">${ppl.slice(0, 2).map((p) => av(p)).join('')}</span>`;
      }
      case 'friend': {
        const l = it.line, b = l.badge;
        const sub = it.what === 'badge' && b ? art(b.id, b.tier, small ? 20 : 22) : it.what === 'fire' ? '🔥' : it.what === 'top' ? '🏆' : it.what === 'accepted' ? '<b class="nf-ok">✓</b>' : '';
        return `<span class="nf-ic" aria-hidden="true">${av(who(l.who), sub)}</span>`;
      }
    }
    return '';
  }
  // `enter`: the view just opened (rows rise in, staggered by `d`); `kid`: a row of an open stack.
  function rowHTML(it, { d = 0, enter = false, kid = false, extra = '' } = {}) {
    const title = titleOf(it), prev = prevOf(it);
    const voted = it.kind === 'release' && arranged(it.rel).top.some((l) => l.voted);
    const more = it.kind === 'comment' ? cmMore(it) : '';
    const label = `${it.unread ? `${t('inbox.unread')}. ` : ''}${title}. ${prev}${more ? `. ${more}` : ''}${it.at ? `. ${fullTime(it.at)}` : ''}`;
    return `<button type="button" class="nf-row${it.unread ? ' unread' : ''}${enter ? ' enter' : ''}" data-id="${esc(it.id)}" style="--nf-k:${kOf(it)};--d:${d}" aria-current="false"${extra} aria-label="${esc(label)}">` +
      `<span class="nf-dot" aria-hidden="true"></span>${icon(it, kid)}<span class="nf-main"><span class="nf-head"><span class="nf-title">${esc(title)}</span>` +
      `<time class="nf-time">${rowTime(it.at)}</time></span><span class="nf-prev">${it.kind === 'comment' ? cmQuote(it.note) : esc(prev)}</span>` +
      `${voted ? `<span class="nf-chip">${STAR}${esc(t('inbox.voted'))}</span>` : ''}${more ? `<span class="nf-chip nf-plus" title="${esc(more)}">+${it.more}</span>` : ''}</span></button>`;
  }
  // A stack: closed, one card with two plates peeking under it; open, a header line and its rows (inert while closed).
  const stackHead = (it) =>
    `<div class="nf-gh"><button type="button" class="nf-gh-t" data-id="${esc(it.id)}" aria-current="false">${esc(titleOf(it))}</button><button type="button" class="nf-less" data-less aria-expanded="true">${esc(t('inbox.stack.less'))}</button></div>`;
  const stackRow = (it, d = 0, enter = false) => rowHTML(it, { d, enter, extra: ' aria-expanded="false"' });
  function stackHTML(it, d, enter) {
    const open = st.open.has(it.id);
    return `<div class="nf-group${open ? ' open' : ''}" data-group="${esc(it.id)}">` +
      (open ? stackHead(it) : stackRow(it, d, enter)) +
      '<i class="nf-plate p1" aria-hidden="true"></i><i class="nf-plate p2" aria-hidden="true"></i>' +
      `<div class="nf-kids"${open ? '' : ' inert'}><div>${it.kids.map((k, i) => rowHTML(k, { d: i, kid: true })).join('')}</div></div></div>`;
  }

  // ---------- the sheets ----------
  const eyebrow = (it, label) =>
    `<div class="nf-eyebrow">${esc(label)}${it.at ? `<time datetime="${new Date(it.at).toISOString()}">${fullTime(it.at)}</time>` : ''}</div>`;
  const button = (cls, act, text, data = '') => `<button class="nf-btn ${cls}" type="button" data-act="${act}"${data}>${esc(text)}</button>`;

  function releaseSheet(it) {
    const r = it.rel, upd = it.kind === 'update';
    const { top, more } = arranged(r, upd);
    const n = top.length + more.length;
    const tiles = top.length ? top : [{ text: t('inbox.release.fixes') }];
    const tile = (l, i) => {
      const p = parts(l.text);
      return `<div class="nf-tile${l.voted ? ' voted' : ''}" style="--d:${i}">${l.voted ? `<span class="nf-voted">${STAR}${esc(t('inbox.votedCaps'))}</span>` : ''}` +
        `${p.topic ? `<b>${esc(p.topic)}</b>` : ''}<p>${C.richText(cap(p.rest))}</p></div>`;
    };
    const li = (l) => {
      const p = parts(l.text);
      return `<li>${p.topic ? `<b>${esc(p.topic)}:</b> ` : ''}${C.richText(p.rest)}</li>`;
    };
    const S = C.S() || {};
    const busy = upd && !!S.updating;
    return eyebrow(it, upd ? t('inbox.release.eyebrow.update') : r.build ? t('inbox.release.eyebrow.build', { build: r.build }) : t('inbox.release.eyebrow')) +
      `<div class="nf-ver-of">Orbiterm</div><h2 class="nf-ver">${esc(r.version)}</h2>` +
      `<div class="nf-ver-sub">${upd ? `<span class="nf-pill">${esc(t('inbox.release.notInstalled'))}</span><span>${esc(t('inbox.release.restart'))}</span>`
        : `<span class="nf-pill">${CHECK}${esc(t('inbox.release.installed'))}</span><span>${esc(t('inbox.release.came', { ago: ago(it.at), count: n }))}</span>`}</div>` +
      `<div class="nf-h">${esc(t('inbox.release.highlights'))}</div><div class="nf-tiles">${tiles.map(tile).join('')}</div>` +
      (more.length ? `<div class="nf-h">${esc(t('inbox.release.also', { version: r.version }))}</div><ul class="nf-rest">${more.map(li).join('')}</ul>` : '') +
      `<div class="nf-actions">${upd ? `<button class="nf-btn primary" type="button" data-act="update"${busy ? ' disabled' : ''}>${esc(busy ? t('inbox.release.updating') : t('inbox.release.updateNow'))}</button>` : ''}` +
      `${window.Roadmap ? button('glass', 'roadmap', t('inbox.release.vote')) : ''}</div>`;
  }

  function devSheet(it) {
    const x = it.note;
    return eyebrow(it, t('inbox.dev.from')) +
      `<div class="nf-from"><span class="nf-ic nf-ic-dev"><img src="logo.png" alt=""></span><span><b>Atalay</b><small>${esc(t('inbox.dev.role'))}</small></span></div>` +
      `<h2 class="nf-note-title">${C.richText(x.title || '')}</h2>${x.body ? `<div class="nf-note-text">${C.richText(x.body)}</div>` : ''}` +
      `<div class="nf-actions">${button('glass', 'feedback', t('inbox.dev.feedback'))}</div>`;
  }

  // Someone wrote on your profile (the API's `profile_comment`): who, and their words in quotes, the newest first (the ones
  // still unread lit), and the way to the comments. A click on the row goes there right away (onClick); this is what the
  // keyboard and the first opening show.
  function commentSheet(it) {
    const card = (k, i) => {
      const p = cmWho(k.note), said = cmQuote(k.note);
      return `<div class="nf-moment nf-cm${k.unread ? ' unread' : ''}" style="--d:${i};--m:${p.rc}">${av(p)}<div><p><b>${esc(p.name)}</b>${window.Social?.adminMark ? Social.adminMark(p, 'only') : ''}</p>` +
        `${said ? `<p class="nf-cm-q">${said}</p>` : ''}<small><span class="nf-when">${esc(agoShort(k.at))}</span></small></div></div>`;
    };
    const more = cmMore(it);
    return eyebrow(it, t('comments.inbox.eyebrow')) +
      `<h2 class="nf-note-title nf-top">${esc(titleOf(it))}</h2>${more ? `<div class="nf-line"><span>${esc(more)}</span></div>` : ''}` +
      `<div class="nf-moments">${(it.all || []).slice(0, 12).map(card).join('')}</div>` +
      `<div class="nf-actions">${button('glass', 'comments', t('comments.inbox.open'))}</div>`;
  }

  function badgeSheet(it) {
    const b = it.b, tn = tierName(b), key = b.id.startsWith('season-') ? 'season' : b.id;
    const tiered = b.tiered ?? b.tiers > 1;
    const top = b.top ?? b.tier >= b.tiers;
    // Only the tiers you hold (the API's `ladder`), never the next one or the whole staircase, as CS:GO's medals: Veteran and
    // Idea Maker's names are their thresholds already, so those say no more.
    const n = b.ladder ? Math.min(b.ladder.length, b.tier) : b.tier;
    const thr = (i) => {
      const v = b.ladder?.[i], u = b.unit;
      if (v == null || !u || key === 'tenure' || key === 'idea') return '';
      if (u === 'h') return amount(v / 3600, 'h');
      if (u === 'days' && v >= 86400) return amount(Math.round(v / 86400), 'day');
      return amount(v, u.replace(/s$/, ''));
    };
    const track = tiered && !b.id.startsWith('service-') && n > 0
      ? `<div class="nf-h">${esc(t('inbox.badge.tiers'))}</div><div class="nf-track" style="--n:${n}">` +
        Array.from({ length: n }, (_, i) => {
          const name = !Art() ? '' : key === 'season' ? Art().metalName(i + 1) : Art().tierName(b.id, i + 1, true);
          const need = thr(i);
          return `<div class="nf-step${i < b.tier ? ' got' : ''}${i === b.tier - 1 ? ' now' : ''}" style="--m:${metal(b.id, i + 1)}"><span class="nf-coin"></span>${esc(name)}${need ? `<small>${need}</small>` : ''}</div>`;
        }).join('') + '</div>'
      : '';
    // The next tier of a badge you hold is never shown; at the top, just that.
    let next = '';
    if (tiered && top && !b.id.startsWith('service-')) {
      next = `<div class="nf-next">${esc(t('inbox.badge.topTier'))}</div>`;
    }
    const shown = window.Badges?.mine()?.featured === b.id;
    return eyebrow(it, t('inbox.badge.eyebrow')) +
      `<div class="nf-hero"><canvas aria-hidden="true"></canvas>${art(b.id, b.tier, 160).replace('alt=""', `alt="${esc(badgeName(b))}${tn ? `, ${esc(tn)}` : ''}"`)}</div>` +
      `<h2 class="nf-big">${esc(badgeName(b))}${tn ? ` · <span>${esc(tn)}</span>` : ''}</h2>` +
      `<div class="nf-line">${rare(b.rare) ? `<span class="nf-pill">${STAR}${esc(t('inbox.badge.rare'))}</span>` : ''}<span>${b.rare != null ? `${esc(t('inbox.badge.prev', { pct: pct(b.rare) }))} · ` : ''}${esc(b.how || '')}</span></div>` +
      track + next +
      `<div class="nf-actions"><button class="nf-btn primary" type="button" data-act="feature" data-badge="${esc(b.id)}"${shown ? ' disabled' : ''}>${esc(shown ? t('inbox.badge.shown') : t('inbox.badge.show'))}</button>` +
      `${button('glass', 'inventory', t('inbox.badge.all'))}` +
      `${button('glass', 'replay', `↻ ${t('inbox.badge.replay')}`, ` data-badge="${esc(b.id)}" data-tier="${esc(b.tier)}" aria-label="${esc(t('inbox.badge.replay'))}"`)}</div>`;
  }

  function levelSheet(it) {
    const l = it.lv, r = rankOf(l.level), nx = nextRank(l.level);
    const x = (C.S() || {}).xp;
    const left = nx ? nx.from - l.level : 0;
    const line = rankChanged(l)
      ? esc(t('inbox.level.newRank', { rank: r.name, color: rankWord(r) }))
      : nx ? esc(t('inbox.level.more', { count: left, rank: nx.name })) : esc(t('inbox.level.isTop', { rank: r.name }));
    const box = x
      ? x.to
        ? `<div class="nf-next">${I18N.html('inbox.level.atXp', { level: x.level + 1, to: num(x.to), xp: num(x.xp) })}<div class="nf-bar-xp" style="--m:${rankOf(x.level).color}"><i style="width:${(window.Xp ? Xp.pct(x) : 0).toFixed(0)}%"></i></div></div>`
        : `<div class="nf-next">${I18N.html('inbox.level.topLevel', { level: x.level, xp: num(x.xp) })}</div>`
      : '';
    return eyebrow(it, t('inbox.level.eyebrow')) +
      `<div class="nf-hero"><canvas aria-hidden="true"></canvas><div class="nf-emblem" role="img" aria-label="${esc(t('inbox.level.title', { n: l.level }))}">${l.level}</div></div>` +
      `<h2 class="nf-big">${esc(t('inbox.level.title', { n: l.level }))} · <span>${esc(r.name)}</span></h2><div class="nf-line"><span>${line}</span></div>` + box +
      `<div class="nf-actions">${button('glass', 'board', t('inbox.board'))}</div>`;
  }

  // A friend's card: their picture, name#tag, and how they are now in their rank's colour.
  function personCard(p) {
    const on = p.presence && p.presence !== 'offline' && p.presence !== 'invisible';
    const word = on && window.Social ? cap(Social.PRESENCE[p.presence]?.label || '') : '';
    const lvl = p.level ? t('inbox.person.level', { level: p.level, rank: p.rank }) : '';
    return `<div class="nf-person"><span class="nf-av" style="--rc:${p.rc}">${p.avatar ? `<img alt="" src="${esc(p.avatar)}">` : esc(p.name.charAt(0).toUpperCase())}${p.presence === 'online' ? '<i class="nf-pres"></i>' : ''}</span>` +
      `<div><b>${esc(p.name)}${p.tag != null ? `<i>#${String(p.tag).padStart(4, '0')}</i>` : ''}</b>${window.Social?.adminMark ? Social.adminMark(p, 'row') : ''}${word || lvl ? `<small style="--rc:${p.rc}">${esc([word, lvl].filter(Boolean).join(' · '))}</small>` : ''}</div></div>`;
  }
  // One moment as a card (with a Message button in a stack).
  function moment(it, i, say) {
    const l = it.line, p = who(l.who);
    let pic, text, small, m = p.rc;
    if (it.what === 'badge' && l.badge) {
      const b = l.badge, tn = tierName(b);
      m = metal(b.id, b.tier);
      pic = art(b.id, b.tier, 56);
      text = `<b>${esc(p.name)}</b>${window.Social?.adminMark ? Social.adminMark(p, 'only') : ''} ${esc(t('inbox.moment.earned'))} <span>${esc(badgeName(b))}${tn ? ` · ${esc(tn)}` : ''}</span>`;
      const how = badgeHow(it);
      small = [how, b.rare != null ? t(rare(b.rare) ? 'inbox.moment.pct.rare' : 'inbox.moment.pct', { pct: pct(b.rare) }) : ''].filter(Boolean).join(' · ');
    } else {
      pic = `<span class="nf-glyph" aria-hidden="true">${it.what === 'fire' ? '🔥' : it.what === 'top' ? '🏆' : '🤝'}</span>`;
      text = `<b>${esc(titleOf(it))}</b>`;
      small = friendPrev(it);
    }
    const when = `<span class="nf-when">${esc(agoShort(it.at))}</span>`;
    return `<div class="nf-moment" style="--d:${i};--m:${m}">${pic}<div><p>${text}</p><small>${small ? `${esc(small)} · ` : ''}${when}</small></div>` +
      (say && p.friend ? `<button class="nf-btn nf-say" type="button" data-act="chat" data-who="${esc(p.id)}" aria-label="${esc(t('inbox.message.to', { name: p.name }))}">${esc(t('inbox.message'))}</button>` : '') + '</div>';
  }
  function friendSheet(it) {
    const p = who(it.line.who);
    return eyebrow(it, t('inbox.filter.friends')) + personCard(p) + `<div class="nf-moments">${moment(it, 0, false)}</div>` +
      (p.friend ? `<div class="nf-actions">${button('glass', 'chat', t('inbox.message.to', { name: p.name }), ` data-who="${esc(p.id)}"`)}</div>` : '');
  }
  function stackSheet(it) {
    return eyebrow(it, t('inbox.filter.friends')) + `<h2 class="nf-note-title nf-top">${esc(titleOf(it))}</h2>` +
      `<div class="nf-moments">${it.kids.map((k, i) => moment(k, i, true)).join('')}</div>`;
  }
  // Last week's card (share-card.js): the picture and its three buttons, side by side.
  function weekSheet(it) {
    const w = it.w;
    return eyebrow(it, t('inbox.week.eyebrow')) +
      `<div class="nf-wk"><div class="nf-wk-card wait" data-pre><img alt="" data-img></div><div>` +
      `<h2 class="nf-big">#${num(w.place)} <span>${esc(t('inbox.week.of', { total: num(w.total) }))}</span></h2>` +
      `<div class="nf-line"><span>${esc(wkWord(w.week, true))} · ${esc(weekRange(w.week))}</span></div>` +
      `<p class="nf-wk-why">${I18N.html('inbox.week.coded', { dur: window.Xp ? Xp.dur(w.seconds) : '' })}</p>` +
      `${window.ShareCard ? ShareCard.actsHTML() : ''}<p class="nf-wk-note">${esc(t('inbox.week.note'))}</p></div></div>`;
  }
  // The row stays 8 weeks: "last week" only while it is, then "the week of 9 Nov" (`cap`: capitalised).
  const wkWord = (start, cap) => {
    const age = Date.now() - Date.parse(`${start}T00:00:00Z`);
    const d = new Date(`${start}T00:00:00Z`);
    const w = age < 14 * DAY ? t('inbox.week.last') : t('inbox.week.ofDate', { date: I18N.fmtDate(d, { day: 'numeric', month: 'short', timeZone: 'UTC' }) });
    return cap ? w.charAt(0).toLocaleUpperCase(I18N.locale) + w.slice(1) : w;
  };
  const weekRange = (start) => {
    const a = new Date(`${start}T00:00:00Z`), b = new Date(a.getTime() + 6 * DAY);
    return new Intl.DateTimeFormat(I18N.locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).formatRange(a, b);
  };
  function goalSheet(it) {
    const h = num(it.line.hours);
    return eyebrow(it, t('inbox.filter.friends')) + `<h2 class="nf-note-title nf-top">${esc(titleOf(it))}</h2>` +
      `<div class="nf-next" style="margin-top:1.25rem">${I18N.html('inbox.goal.line', { h })}<div class="nf-bar-xp" style="--m:var(--accent-rgb)"><i style="width:100%"></i></div></div>` +
      `<div class="nf-actions">${button('glass', 'board', t('inbox.board'))}</div>`;
  }
  // A shared note's name shows its passwords and keys as dots, as the notes do (notes-secrets.js).
  function veilNote(title) {
    return window.notesSecrets ? window.notesSecrets.veil(title || '') : title;
  }
  // No account on this computer (only a hacker name): a shared note's invite waits, and opening it asks for the sign-in.
  const guest = () => window.Account?.state?.()?.signedIn === false;
  // A shared note's invite: who shared it, who else is in it, and the two answers.
  function noteInviteSheet(it) {
    const n = it.inv, people = (n.members || []).filter((m) => !m.owner).map((m) => (m.invited ? t('inbox.noteInvite.invited', { name: m.name }) : m.name));
    return eyebrow(it, t('inbox.noteInvite.eyebrow')) + `<h2 class="nf-note-title nf-top">${esc(veilNote(n.title) || t('inbox.noteInvite.untitled'))}</h2>` +
      `<p class="nf-note-body">${esc(t('inbox.noteInvite.wants', { name: who(n.owner).name }))} ` +
      `${people.length ? `${esc(t('inbox.noteInvite.also', { names: names(people) }))} ` : ''}${esc(t('inbox.noteInvite.accept'))}</p>` +
      `<p class="nf-note-body">${esc(t('inbox.noteInvite.stored'))}</p>` +
      `<div class="nf-actions">${guest() ? button('glass', 'noteSignIn', t('inbox.noteInvite.signIn'), ` data-note="${esc(n.id)}"`) : button('glass', 'noteAccept', t('inbox.noteInvite.acceptBtn'), ` data-note="${esc(n.id)}"`)}${button('glass', 'noteDecline', t('inbox.noteInvite.decline'), ` data-note="${esc(n.id)}"`)}</div>`;
  }
  // A shared env's invite (araştırma/ortak-env/mock, mock-04-invite-bell): the sender handing the project over, who wants to share
  // what, its files, and the two answers. Opening it is done by the app (it asks which folder the files go to; "Projeme ekle" there
  // accepts): a page never holds an env value.
  function envInviteSheet(it) {
    const n = it.inv, from = n.invitedBy || n.owner, p = who(from), files = (n.files || []).map((f) => f.path).filter(Boolean);
    const counts = { files: t('env.share.files', { count: files.length }), vars: t('env.variables', { count: n.vars || 0 }) };
    const two = (n.members || []).filter((m) => !m.invited).length <= 1;
    const data = ` data-env="${esc(n.id)}"`;
    return `<div class="nf-env">` +
      `<div class="nf-env-meta">${ENV_ICON.share}<b>${esc(t('inbox.envInvite.eyebrow'))}</b>${it.at ? `<time datetime="${new Date(it.at).toISOString()}">${fullTime(it.at)}</time>` : ''}</div>` +
      `<div class="nf-env-hero" aria-hidden="true">${envFace(p, from, 4.25)}<svg class="nf-env-arc" viewBox="0 0 72 40"><path class="dash" d="M4 30 C 20 4, 52 4, 68 30"/><path d="M62 24l6 6-8 2"/></svg>${envTile(n, 4.25, true)}</div>` +
      `<h2 class="nf-env-title">${I18N.html('inbox.envInvite.heading', { name: p.name, title: n.title })}</h2>` +
      `<p class="nf-env-text">${esc(t((two ? 'inbox.envInvite.text.two' : 'inbox.envInvite.text.many') + (window.__platform === 'win32' ? '.win' : ''), counts))}</p>` +
      (files.length ? `<div class="nf-env-files">${files.map((f) => `<span class="nf-env-chip">${ENV_ICON.doc}${esc(f)}</span>`).join('')}</div>` : '') +
      `<div class="nf-actions nf-env-btns">${guest() ? button('primary', 'envSignIn', t('inbox.envInvite.signIn'), data) : button('primary', 'envOpen', t('inbox.envInvite.open'), data)}${button('glass', 'envDecline', t('inbox.envInvite.decline'), data)}</div>` +
      `<p class="nf-env-safe">${ENV_ICON.lock}<span>${esc(t('inbox.envInvite.stored'))}</span></p></div>`;
  }
  function sheet(it) {
    switch (it.kind) {
      case 'envInvite': return envInviteSheet(it);
      case 'noteInvite': return noteInviteSheet(it);
      case 'release': case 'update': return releaseSheet(it);
      case 'dev': return devSheet(it);
      case 'comment': return commentSheet(it);
      case 'badge': return badgeSheet(it);
      case 'level': return levelSheet(it);
      case 'friend': return friendSheet(it);
      case 'stack': return stackSheet(it);
      case 'goal': return goalSheet(it);
      case 'week': return weekSheet(it);
    }
    return '';
  }

  // ---------- empty, loading, offline ----------
  const BELL = '<path class="bell" d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path class="bell" d="M10 20.5a2 2 0 0 0 4 0"/>';
  const OFF = '<path class="bell" d="M7 18.5h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.1 4.75 4.75 0 0 0 7 18.5z"/><path class="bell" d="M4 4l16 16"/>';
  function emptyHTML(offline) {
    const S = C.S() || {};
    const btn = !offline && window.WhatsNew?.on && S.version ? button('glass', 'whatsnew', t('inbox.empty.whatsnew', { version: S.version })) : '';
    return `<div class="nf-empty"><div class="nf-orbit" aria-hidden="true"><svg viewBox="0 0 160 112"><defs><radialGradient id="nf-planet" cx="40%" cy="32%" r="70%"><stop offset="0" stop-color="#ffe2b0"/><stop offset=".45" stop-color="#ffa53a"/><stop offset="1" stop-color="#b8420a"/></radialGradient></defs>` +
      '<ellipse class="ring2" cx="80" cy="56" rx="78" ry="30"/><ellipse class="ring" cx="80" cy="56" rx="72" ry="24"/><circle class="planet" cx="80" cy="56" r="22"/><path class="ring front" d="M 8 56 a 72 24 0 0 0 144 0"/>' +
      `<g transform="translate(68 44)">${offline ? OFF : BELL}</g><circle class="nf-ember" r="3.2"/></svg></div>` +
      (offline
        ? `<h3>${esc(t('inbox.offline.title'))}</h3><p>${esc(t('inbox.offline.text'))}</p>`
        : `<h3>${esc(t('inbox.empty.title'))}</h3><p>${esc(t('inbox.empty.text'))}</p>`) +
      `${btn}</div>`;
  }
  const skel = () => `<div class="nf-skel" aria-busy="true" aria-label="${esc(t('inbox.loading'))}">` +
    '<div class="nf-row" aria-hidden="true"><span class="nf-dot"></span><span class="nf-ic"></span><span class="nf-main"><i></i><i></i></span></div>'.repeat(3) + '</div>';

  // ---------- render ----------
  const narrow = () => {
    const body = host && host.parentElement;
    return !!body && body.clientWidth <= 52 * parseFloat(getComputedStyle(document.documentElement).fontSize);
  };
  const $ = (sel) => host.querySelector(sel);
  function panes() {
    if (layout === 'panes') return;
    layout = 'panes';
    segKey = '';
    listHTML = null;
    sheetId = null;
    host.__h = null;
    host.innerHTML = `<div class="nf-list"><div class="nf-bar"><div class="nf-seg" role="radiogroup" aria-label="${esc(t('inbox.show'))}"></div></div>` +
      `<button class="nf-fresh" type="button" hidden></button><div class="nf-scroll" role="list" aria-label="${esc(t('inbox.title'))}"></div></div>` +
      `<div class="nf-detail" role="region" aria-label="${esc(t('inbox.one'))}"></div>`;
    $('.nf-scroll').addEventListener('scroll', (e) => {
      if (waiting && e.target.scrollTop < 8) {
        waiting = 0;
        $('.nf-fresh').hidden = true;
      }
    }, { passive: true });
  }
  function only(html) {
    layout = 'empty';
    if (stopFire) stopFire(), (stopFire = null);
    host.classList.remove('nf-reading');
    if (host.__h !== html) host.innerHTML = html;
    host.__h = html;
  }

  function filters(all) {
    const segs = feedOn() ? FILTERS : FILTERS.slice(0, 3);
    if (!segs.some((s) => s[0] === st.filter)) st.filter = 'all';
    const seg = $('.nf-seg');
    const key = segs.map((s) => s[0]).join();
    if (segKey !== key) {
      segKey = key;
      seg.innerHTML = '<span class="nf-seg-thumb" aria-hidden="true"></span>' +
        segs.map(([k, label]) => `<button type="button" role="radio" data-f="${k}" aria-checked="false" tabindex="-1">${esc(t(label))}<i hidden aria-hidden="true"></i><span class="nf-sr" hidden>, ${esc(t('inbox.srNew'))}</span></button>`).join('');
      seg.style.setProperty('--n', segs.length);
    }
    seg.style.setProperty('--i', Math.max(0, segs.findIndex((s) => s[0] === st.filter)));
    for (const b of seg.querySelectorAll('[data-f]')) {
      const on = b.dataset.f === st.filter;
      const lit = b.dataset.f !== 'all' && all.some((it) => it.unread && it.f === b.dataset.f);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
      b.querySelector('i').hidden = b.querySelector('.nf-sr').hidden = !lit;
    }
  }

  function render() {
    if (!host || !C) return;
    const S = C.S() || {};
    const N = window.Social ? Social.notes() : null;
    const all = collect();
    const items = flat(all.filter((it) => !it.pinned));
    const k = items.filter((it) => it.unread).length;
    const meta = view.querySelector('.meta'), mt = items.length ? t(k ? 'inbox.meta.new' : 'inbox.meta.read', { k, n: items.length }) : N ? t('inbox.meta.allRead') : '';
    if (meta && meta.textContent !== mt) meta.textContent = mt;
    if (isOpen) {
      seen(Date.now());
      loadVotes();
    }
    // Arrivals while it's open (live events only, not what loads late): new at the top, springing in, or a pill when
    // scrolled down; said aloud.
    const arrived = isOpen ? items.filter((it) => live.has(it.id) || (badgeLive && known && it.kind === 'badge' && !known.has(it.id))) : [];
    live.clear();
    if (isOpen) known = new Set(items.map((it) => it.id));
    // Not loaded yet: the rows' shapes, the reading pane its glow alone; nothing anywhere, said so.
    if (!N && S.reachable !== false && !all.length) {
      panes();
      filters([]);
      listHTML = null;
      $('.nf-scroll').innerHTML = skel();
      return clearSheet();
    }
    if (!all.length) return only(emptyHTML(!N && S.reachable === false));
    panes();
    filters(all);
    const L = all.filter((it) => st.filter === 'all' || it.f === st.filter || it.pinned);
    const scroll = $('.nf-scroll');
    if (!L.length) {
      const none = `<p class="nf-none">${esc(noneText(st.filter))}</p>`;
      if (listHTML !== none) scroll.innerHTML = listHTML = none;
      return clearSheet();
    }
    if (!st.sel || !find(L, st.sel)) {
      const pick = L.find((it) => it.unread && !it.pinned) || L.find((it) => !it.pinned) || L[0];
      st.sel = pick.id;
    }
    let html = '', sec = '', d = 0;
    for (const it of L) {
      const s = it.pinned ? '' : section(it.at);
      if (s && s !== sec) {
        const n = s === 'today' ? flat(L.filter((x) => !x.pinned && section(x.at) === 'today')).filter((x) => x.unread).length : 0;
        html += `<h3 class="nf-sec">${esc(t(`inbox.sec.${s}`))}${n ? `<small>${esc(t('inbox.newCount', { n }))}</small>` : ''}</h3>`;
        sec = s;
      }
      const enter = entering && d < 10;
      html += it.kind === 'stack' ? stackHTML(it, d, enter) : rowHTML(it, { d, enter });
      d++;
    }
    if (html !== listHTML) {
      const top = scroll.scrollTop;
      const focused = host.contains(document.activeElement) && scroll.contains(document.activeElement) ? document.activeElement.dataset.id : null;
      scroll.innerHTML = listHTML = html;
      scroll.scrollTop = top;
      if (focused) scroll.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    }
    if (arrived.length) {
      // A friend's moment folded into a closed stack: the stack's card is what arrives.
      const rows = arrived.map((a) => {
        const r = scroll.querySelector(`.nf-row[data-id="${CSS.escape(a.id)}"]`);
        return r && (r.closest('.nf-group:not(.open)')?.querySelector(':scope > .nf-row') || r);
      }).filter(Boolean);
      if (rows.length && scroll.scrollTop < 8) rows.forEach((r) => r.classList.add('arrive'));
      else if (rows.length) {
        waiting += rows.length;
        const pill = $('.nf-fresh');
        pill.textContent = `↑ ${t('inbox.newCount', { n: waiting })}`;
        pill.hidden = false;
      }
      if (liveEl) liveEl.textContent = t('inbox.live', { title: titleOf(arrived[0]) });
    }
    select(st.sel, false);
  }

  function clearSheet() {
    const pane = $('.nf-detail');
    if (stopFire) stopFire(), (stopFire = null);
    sheetId = null;
    sheetHTML = '';
    if (pane) {
      pane.style.removeProperty('--nf-k');
      pane.innerHTML = '';
    }
    host.classList.remove('nf-reading');
  }

  // Picks one: the list marks it, the reading pane shows it (the same one drawn again only when it changed), the flame
  // burns behind a badge or a level the first time it's opened unread.
  function select(id, focus) {
    const all = collect();
    const it = find(all, id);
    const pane = $('.nf-detail');
    if (!it || !pane) return;
    st.sel = id;
    host.querySelectorAll('.nf-row, .nf-gh-t').forEach((r) => r.setAttribute('aria-current', String(r.dataset.id === id)));
    // The update you have now, opened: it stops counting, as Help → What's New does.
    if (it.kind === 'release' && it.current && C.wnUnread()) C.readRelease();
    const html = `<button class="nf-btn glass nf-back" type="button" data-act="back">‹ ${esc(t('inbox.title'))}</button><article class="nf-sheet" tabindex="-1">${sheet(it)}</article>`;
    if (sheetId === id && sheetHTML === html) return;
    const same = sheetId === id;
    const top = pane.scrollTop;
    if (stopFire) stopFire(), (stopFire = null);
    sheetId = id;
    sheetHTML = html;
    pane.style.setProperty('--nf-k', kOf(it));
    // Redrawn in place (new data): no entrance again.
    pane.classList.toggle('nf-still', same);
    pane.innerHTML = html;
    pane.scrollTop = same ? top : 0;
    if (it.kind === 'week' && window.ShareCard) {
      const box = pane.querySelector('.nf-wk');
      ShareCard.mount(box, { start: it.w.week }).paint(it.w.week);
    }
    const c = pane.querySelector('.nf-hero canvas');
    if (c && it.unread && !burned.has(id) && window.Fire && !reduced()) {
      burned.add(id);
      const look = it.kind === 'badge' && !(Art() && ['mac', 'windows', 'both', 'polyglot', 'founder', 'night', 'comeback'].includes(it.b.id)) && it.b.tier >= 4 ? 'blue' : 'orange';
      stopFire = Fire.burn(c, { reach: [60, 0, 0], scale: 9, life: 2600, look });
    } else if (c && !same) burned.add(id);
    if (focus) pane.querySelector('.nf-sheet')?.focus({ preventScroll: true });
  }

  function reading(on) {
    host.classList.toggle('nf-reading', on);
    if (on) $('.nf-detail .nf-back')?.focus({ preventScroll: true });
    else host.querySelector(`.nf-scroll [data-id="${CSS.escape(st.sel || '')}"]`)?.focus({ preventScroll: true });
  }

  // ---------- doing ----------
  function act(b) {
    switch (b.dataset.act) {
      case 'back': return reading(false);
      case 'noteSignIn': {
        // The sign-in starts here (GitHub or e-mail); once it's done the invite is accepted and the note opens.
        const id = b.dataset.note, box = b.closest('.nf-actions');
        if (!box || !window.Notes?.mountSignIn) return;
        box.innerHTML = '';
        box.classList.add('si-inline');
        return void window.Notes.mountSignIn(box, {
          why: 'open',
          onDone: () => Social.acceptNote(id).then((r) => {
            if (r.error) return;
            window.Notes?.openShared?.(id);
            st.sel = null;
            reading(false);
            render();
          }),
        });
      }
      case 'envSignIn': {
        const id = b.dataset.env, box = b.closest('.nf-actions');
        if (!box || !window.Notes?.mountSignIn) return;
        box.innerHTML = '';
        box.classList.add('si-inline');
        return void window.Notes.mountSignIn(box, {
          why: 'open',
          onDone: () => {
            window.webkit?.messageHandlers?.radar?.postMessage({ type: 'envInvite', act: 'open', id });
            st.sel = null;
            reading(false);
            render();
          },
        });
      }
      case 'envOpen':
      case 'envDecline': {
        // The app answers the API and, for Open, shows where the files go.
        window.webkit?.messageHandlers?.radar?.postMessage({ type: 'envInvite', act: b.dataset.act === 'envOpen' ? 'open' : 'decline', id: b.dataset.env });
        b.disabled = true;
        return;
      }
      case 'noteAccept':
      case 'noteDecline': {
        const id = b.dataset.note, me = Social.state()?.me?.id;
        b.disabled = true;
        const go = b.dataset.act === 'noteAccept' ? Social.acceptNote(id) : Social.declineNote(id, me);
        return go.then((r) => {
          if (r.error) return void (b.disabled = false);
          if (b.dataset.act === 'noteAccept') window.Notes?.openShared?.(id);
          st.sel = null;
          reading(false);
          render();
        });
      }
      case 'comments': return window.Comments?.showMine();
      case 'roadmap': return window.GitView?.view('roadmap');
      case 'board': return window.GitView?.view('board');
      case 'inventory': return window.GitView?.view('profile');
      // The badge's full-screen reveal again (messages.js, the notices panel, through Swift): only the show.
      case 'replay': return window.webkit?.messageHandlers?.radar?.postMessage({ type: 'badgeReveal', id: b.dataset.badge, tier: Number(b.dataset.tier) || 1 });
      case 'feedback': return C.openFeedback();
      case 'chat': return b.dataset.who && Social.openChat(b.dataset.who);
      case 'update':
        b.disabled = true;
        b.textContent = t('inbox.release.updating');
        return C.update();
      case 'feature':
        b.disabled = true;
        return window.Badges?.feature(b.dataset.badge).then(() => render());
      case 'whatsnew': {
        const cur = collect().find((it) => it.kind === 'release' && it.current);
        if (!cur) return C.openWhatsNew();
        st.filter = 'all';
        st.sel = cur.id;
        return render();
      }
    }
  }
  function setFilter(f, focus) {
    if (f === st.filter) return;
    st.filter = f;
    st.sel = null;
    listHTML = null;
    render();
    $('.nf-scroll').scrollTop = 0;
    if (focus) host.querySelector(`.nf-seg [data-f="${f}"]`)?.focus();
  }
  function onClick(e) {
    const f = e.target.closest('.nf-seg [data-f]');
    if (f) return setFilter(f.dataset.f);
    if (e.target.closest('.nf-fresh')) {
      waiting = 0;
      $('.nf-fresh').hidden = true;
      return $('.nf-scroll').scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
    }
    const a = e.target.closest('[data-act]');
    if (a) return act(a);
    const less = e.target.closest('[data-less]');
    if (less) {
      const g = less.closest('[data-group]');
      fold(g, false);
      if (st.sel === g.dataset.group || g.querySelector(`[data-id="${CSS.escape(st.sel || '')}"]`)) select(g.dataset.group, false);
      return g.querySelector(':scope > .nf-row')?.focus({ preventScroll: true });
    }
    const r = e.target.closest('.nf-row[data-id], .nf-gh-t');
    if (!r) return;
    const g = r.parentElement.closest('[data-group]');
    // A closed stack opens where it is (its plates go, its rows slide out); in a narrow window that's all a click does.
    if (g && r.parentElement === g && !st.open.has(g.dataset.group)) {
      fold(g, true);
      select(g.dataset.group, false);
      return g.querySelector('.nf-gh-t')?.focus({ preventScroll: true });
    }
    select(r.dataset.id, false);
    // A comment's row opens your profile at its comments, as Steam's comment notification does (showMine reads them).
    if (r.dataset.id === 'cm') return void window.Comments?.showMine();
    if (narrow()) reading(true);
  }
  // A stack opened or closed in place, so it moves (a redraw would show it already there).
  function fold(g, open) {
    const id = g.dataset.group;
    const it = find(collect(), id);
    if (!it) return;
    if (open) st.open.add(id);
    else st.open.delete(id);
    g.querySelector(':scope > .nf-row, :scope > .nf-gh')?.insertAdjacentHTML('afterend', open ? stackHead(it) : stackRow(it));
    g.querySelector(open ? ':scope > .nf-row' : ':scope > .nf-gh')?.remove();
    g.classList.toggle('open', open);
    g.querySelector('.nf-kids').inert = !open;
    // The next redraw writes the list again as it is now.
    listHTML = null;
  }
  function onKey(e) {
    const seg = e.target.closest?.('.nf-seg');
    if (seg && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const bs = [...seg.querySelectorAll('[data-f]')];
      const i = bs.findIndex((b) => b.dataset.f === st.filter);
      const n = bs[Math.max(0, Math.min(bs.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)))];
      e.preventDefault();
      if (n) setFilter(n.dataset.f, true);
      return;
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.closest?.('.nf-scroll')) {
      // Instantly, with no motion (a frequent action).
      const visible = [...host.querySelectorAll('.nf-scroll .nf-row[data-id], .nf-scroll .nf-gh-t')].filter((r) => !r.closest('[inert]'));
      const i = visible.findIndex((r) => r.dataset.id === st.sel);
      const n = visible[Math.max(0, Math.min(visible.length - 1, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (!n) return;
      e.preventDefault();
      select(n.dataset.id, false);
      n.focus();
    }
  }

  // ---------- data that comes later ----------
  let feedAsk = null;
  function loadFeed() {
    if (!feedOn() || feedAsk || !window.Social) return;
    feedAsk = Social.feed().then((r) => {
      feedAsk = null;
      if (r && !r.error && keepLines(r.lines) && isOpen) render();
    });
  }
  // What you voted for in the three newest releases you have (the Roadmap), asked once in five minutes.
  function loadVotes() {
    if (!window.WhatsNew?.on) return;
    const S = C.S() || {};
    const mine = (C.releases() || []).filter((r) => !S.build || r.build <= S.build).slice(0, 3);
    for (const r of mine) {
      const v = votes.get(r.version);
      if (v && (v.busy || Date.now() - v.at < 5 * 60e3)) continue;
      votes.set(r.version, { at: Date.now(), items: v ? v.items : [], busy: true });
      WhatsNew.voted(r.version).then((items) => {
        votes.set(r.version, { at: Date.now(), items: items || [] });
        if (isOpen && (items || []).length) render();
      }).catch(() => votes.set(r.version, { at: Date.now(), items: [] }));
    }
  }

  // ---------- open, close ----------
  function open() {
    if (isOpen) return render();
    isOpen = true;
    snap = seenAt;
    relFresh = C.wnUnread();
    seen(Date.now());
    st.filter = 'all';
    st.sel = null;
    st.open.clear();
    known = null;
    waiting = 0;
    host.classList.remove('nf-reading');
    C.count();
    entering = !reduced();
    listHTML = null;
    sheetId = null;
    live.clear();
    render();
    entering = false;
    loadFeed();
  }
  function close() {
    isOpen = false;
    known = null;
    if (stopFire) stopFire(), (stopFire = null);
    host.classList.remove('nf-reading');
    if (layout === 'panes') $('.nf-fresh').hidden = true;
  }

  // ---------- the bell's count ----------
  // Your badges and levels not seen yet (the developer's notes and the update count in cloud.js). Friends' moments
  // don't: they light the Friends filter only.
  function unseen() {
    if (isOpen) return 0;
    let n = levels().filter((l) => l.at > seenAt).length + weeksKept().filter((w) => w.at > seenAt).length + (window.Social?.noteInvites?.() || []).length + (window.Social?.envInvites?.() || []).length;
    const B = window.Badges?.mine();
    if (B && B.badges) {
      n += B.badges.filter((b) => b.tier && b.earnedAt && +new Date(b.earnedAt) > seenAt && Date.now() - +new Date(b.earnedAt) < BADGE_DAYS * DAY).length;
    }
    return n;
  }

  // Last week's card is ready once the API has written the week (Monday 15:10 in Istanbul): looked for at start and every
  // hour until it's found for this week, then not again. One quiet row and the bell's dot, never a pop-up.
  async function checkWeek() {
    const S = (C && C.S()) || {};
    if (!S.registered || !S.hackerName || !S.reachable || !window.Social || !Social.weeks) return;
    const mon = new Date();
    mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7) - 7);
    const mine = mon.toLocaleDateString('sv');
    if (weeksKept().some((w) => w.week === mine) || read('nf.weeksSkip', '') === mine) return;
    const r = await Social.weeks('xp').catch(() => null);
    if (!r || r.error || !r.current) return;
    const last = new Date(Date.parse(`${r.current}T00:00:00Z`) - 7 * DAY).toISOString().slice(0, 10);
    if (weeksKept().some((w) => w.week === last) || read('nf.weeksSkip', '') === last) return;
    const row = (r.weeks || []).find((w) => w.week === last);
    if (!row || !row.final) return;
    if (!row.place || (row.seconds || 0) < 3600) return write('nf.weeksSkip', last);
    const at = Date.now();
    write('nf.weeks', [{ week: last, place: row.place, total: row.total, seconds: row.seconds, at }, ...weeksKept()].slice(0, 8));
    live.add(`w:${last}`);
    C?.count();
    if (isOpen) render();
  }

  // A new level (cloud.js, the "xp" event): kept, with the level before it, so a new rank shows.
  function leveled(from, level) {
    if (!from || !level || level <= from) return;
    const log = levels();
    if (log[0] && log[0].level === level && Date.now() - log[0].at < 10 * 60e3) return;
    const at = Date.now();
    log.unshift({ level, at, from });
    write('nf.levels', log.slice(0, 20));
    live.add(`l:${level}:${at}`);
    C?.count();
    if (isOpen) render();
  }

  function mount(el, ctx) {
    host = el;
    C = ctx;
    view = el.closest('.cv');
    liveEl = document.createElement('div');
    liveEl.className = 'nf-live';
    liveEl.setAttribute('aria-live', 'polite');
    view.appendChild(liveEl);
    host.addEventListener('click', onClick);
    host.addEventListener('keydown', onKey);
    setTimeout(checkWeek, 30e3);
    setInterval(checkWeek, 3600e3);
    // Esc in a narrow window goes back to the list first (cloud.js takes it to the dashboard otherwise).
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !isOpen || !host.classList.contains('nf-reading') || document.getElementById('cloudui')?.classList.contains('on')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      reading(false);
    }, true);
    // Closed (another view, the dashboard): the next opening reads everything again.
    new MutationObserver(() => {
      if (isOpen && !view.classList.contains('on')) close();
    }).observe(view, { attributes: true, attributeFilter: ['class'] });
    window.Badges?.on(() => {
      C.count();
      if (isOpen) render();
      badgeLive = false;
    });
    window.Social?.on((ev) => {
      // cloud.js renders on a note itself, after this.
      if (ev.type === 'notification' && ev.notification) live.add(ev.notification.kind === 'profile_comment' ? 'cm' : `n:${ev.notification.id}`);
      if (ev.type === 'badge') badgeLive = true;
      if (ev.type === 'feed' && ev.line && keepLines([ev.line])) {
        live.add(`f:${ev.line.id}`);
        if (isOpen) render();
      }
      if (ev.type === 'friend' && ev.accepted && ev.friend) {
        const f = ev.friend, at = Date.now();
        write('nf.friends', [{ id: f.id, name: f.name, tag: f.tag, at }, ...accepted()].slice(0, 20));
        live.add(`a:${f.id}:${at}`);
        if (isOpen) render();
      }
      if (['noteInvites', 'note.invite', 'note.invite_gone', 'note.added'].includes(ev.type)) {
        C?.count();
        if (isOpen) render();
      }
      if (isOpen && ['prefs', 'settings', 'snapshot'].includes(ev.type)) render();
    });
    return { open, render };
  }

  return { mount, unseen, leveled };
})();
