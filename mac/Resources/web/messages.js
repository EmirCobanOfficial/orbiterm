'use strict';

// Messages, like instant-message windows popping up on a HUD. Two parts:
//  · notices: a new message, friend request or new friend pops up at the screen's bottom-right corner for a while,
//    with a quick reply or accept/decline; clicking it opens the chat. Closed, it's gone. A friend coming online
//    shows there for a moment too, like on Steam, and so does a new version of the app (a click shows what's new).
//    Your own progress shows there as well: the daily bonus as a strip, a new level or rank as a takeover of the whole
//    screen for a few seconds, and five hours of work in a day as flames along the screen's edges. A chat that needs
//    you (an approval) while the app is behind other windows shows there too, and stays until the chat moves on. So
//    does a required update about to restart the app over running chats and terminals: 5 minutes ahead, it says when.
//  · chat: the conversation in its own window, opened mid-screen the first time and dragged anywhere by its header.
// Each part is its own panel (Swift injects __MESSAGES_ROLE__ "notices" or "chat", places and moves the panels), and
// every friend's chat has a panel of its own (__MESSAGES_FRIEND__), so several stay on screen side by side.
window.Messages = (() => {
  const ROLE = window.__MESSAGES_ROLE__;
  const FRIEND = window.__MESSAGES_FRIEND__ || null; // the one friend a chat panel is for
  const NOTICES = ROLE === 'notices', CHAT = ROLE === 'chat';
  const post = (msg) => window.webkit.messageHandlers.messages.postMessage(msg);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const time = (at) => I18N.fmtDate(new Date(at), { hour: '2-digit', minute: '2-digit' });
  // A friend's level shows next to their name (from the friends list; live events carry only the name).
  const who = (p) => {
    if (!p) return '';
    const xp = p.xp || Social.friend(p.id)?.xp;
    // A nickname you gave them shows instead of their name, as on Steam; their own name#tag on hover.
    const nick = p.id && Social.nick(p.id);
    return `${Social.dot(p.presence, p.afk)}<span${nick ? ` title="${esc(Social.handle(p))}"` : ''}>${esc(nick || Social.handle(p))}</span>${Social.adminMark({ admin: p.admin ?? Social.friend(p.id)?.admin }, 'only')}${xp ? Xp.badge(xp.level) : ''}`;
  };
  const PEEK_MS = 12_000;
  // The nudge (nudge.ts): its mark, a chat bubble with two buzz lines, and Reduce Motion (the page's CSS and the native shake
  // both follow the system's setting; nothing moves, only the sound, the line and the card come).
  const GLYPH = '<svg class="ndg-g" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.6h6a1.6 1.6 0 0 1 1.6 1.6v4.2A1.6 1.6 0 0 1 11 11H8.2L6 12.8V11H5a1.6 1.6 0 0 1-1.6-1.6V5.2A1.6 1.6 0 0 1 5 3.6z"/><path d="M1.6 5.8c-.6 1-.6 2.6 0 3.6M14.4 5.8c.6 1 .6 2.6 0 3.6"/></svg>';
  const EXPAND_SVG = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 2.75h3.75v3.75M13.25 2.75 9 7M6.5 13.25H2.75V9.5M2.75 13.25 7 9"/></svg>';
  const expandBtn = () => `<button class="mb-x mb-expand" data-act="open" aria-label="${esc(t('messages.openChat'))}" title="${esc(t('messages.openChat'))}">${EXPAND_SVG}</button>`;
  const reducedMotion = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  // A comment on your profile (comments.js): the speech bubble, and its words as the notice shows them. The API sends the
  // text with every [spoiler] already covered by this mark and, when your bad-word filter is on, the bad words masked
  // (the API's commentnotif.ts); here the mark is drawn as a covered chip.
  const BUBBLE = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M3 3h10a1.5 1.5 0 0 1 1.5 1.5v5.5A1.5 1.5 0 0 1 13 11.5H8.2L5 14v-2.5H3A1.5 1.5 0 0 1 1.5 10V4.5A1.5 1.5 0 0 1 3 3z"/></svg>';
  const SPOILER_RE = /\u2588{3,}/g;
  const quoteHTML = (text) => esc(text).replace(SPOILER_RE, `<i class="cm-spm" role="img" aria-label="${esc(t('messages.comment.spoiler'))}"></i>`);
  const quoteText = (text) => String(text ?? '').replace(SPOILER_RE, t('messages.comment.spoiler'));
  const STRIP_MS = 6000; // a strip (the daily bonus, a friend online) goes sooner
  const NOTE_MS = 30_000; // a notification from the developer stays longer: it's rare, and it's for reading
  // A friend back after less than this offline isn't news: a dropped connection, a short sleep, the app restarting for
  // an update (each of which said "is now online" again when this was a minute).
  const BACK_MS = 10 * 60_000;
  const offlineAt = new Map(); // friend id -> when they went offline

  const mount = (id) => {
    const el = document.createElement('div');
    el.id = id;
    document.body.appendChild(el);
    return el;
  };
  const inputHTML = (placeholder, label) =>
    `<div class="mb-input"><span class="pr">$</span><textarea rows="1" maxlength="2000" spellcheck="false" placeholder="${esc(placeholder)}"></textarea>` +
    `<button class="send" data-act="send" disabled>${label}</button></div>`;
  function grow(ta) {
    ta.style.height = '20px';
    ta.style.height = Math.min(CHAT && draft.code ? 220 : 84, ta.scrollHeight) + 'px';
    const btn = ta.parentElement.querySelector('.send');
    if (btn) btn.disabled = !ta.value.trim() || ta.disabled;
  }

  // Friends whose chat window is open: no pop-ups for them, their chat shows their messages.
  let showing = new Set();
  // Whether that chat window is really on screen (not minimized, on another Space, covered or the app hidden): the native side
  // says, with `showing`. A nudge counts only when it is seen (the Mac tells the API, reportChats); on Windows, without `nudge-chat`,
  // the card comes otherwise (and the dashboard may shake).
  let chatSeen = true;
  // The friend whose tab is in front while that chat window is on screen, else null (the native side says, with `showing`). Windows
  // only: just their nudge stays in the chat (its window has the keys there); any other one brings the card.
  let chatFocused = null;

  // ======================= notices =======================
  const notes = NOTICES ? mount('msgbox') : null;
  let peek = null;
  let peekTimer = 0;
  // The danger alarm (below): a runaway process, in the middle of the screen while it's up.
  const alertBox = NOTICES ? mount('dangerbox') : null;
  let alertOn = null;
  const queue = []; // notices waiting for the one on screen (an update, the daily bonus)
  const waits = new Map(); // chats that need you (below), session id -> { sid, title, folder, what }, the newest last
  const clashes = new Map(); // files two chats are writing (below), path -> { key, file, path, chats }, the newest last
  const clashShut = new Set(); // collisions put away with ×: they don't pop up again until they're over
  let restartDue = null; // a required update's restart over running chats (below), { version, at }, until it's put away
  // Who fired at me (below): the attacks on you not seen yet, as the one card in the corner shows them.
  const hits = []; // { id, fid, from: { id, name, tag }, nick, at (ms), shieldUntil }
  const firedPeek = { kind: 'fired' }; // the card; drawn from `hits`, so it comes back as it stands then
  let waitingHits = []; // landed, but the DANGER banner is still up (or yet to come): the card follows it (afterDanger)
  let hitTimer = 0;

  function sizeNotes() {
    if (ROLE !== 'notices') return;
    const box = notes.firstElementChild;
    // Layout size, not the on-screen one: the slide-in animation scales the box while it starts. The level-up takeover
    // has the whole screen (a notice can wait under it).
    if (takeover) return post({ type: 'layout', w: 1, h: 1, place: 'screen' });
    // A friend's spaceship attack on the whole screen (attack-screen.js): the menu bar and the Dock included, every click
    // passing through, over a full-screen app and on every Space.
    if (window.Attack?.screen?.()) return post({ type: 'layout', w: 1, h: 1, place: 'attack' });
    // The flames have the screen's edges, every click passing through (the notice sits in its corner meanwhile).
    if (fire) return post({ type: 'layout', w: 1, h: 1, place: 'fire' });
    // A friend's spaceship attack's DANGER banner (attack.js) the same way, for its few seconds.
    if (window.Attack?.wide()) return post({ type: 'layout', w: 1, h: 1, place: 'fire' });
    // The danger alarm has the middle of the screen (the corner's notices wait under it).
    const alarm = alertOn && alertBox.firstElementChild;
    if (alarm) return post({ type: 'layout', w: alarm.offsetWidth + 16, h: alarm.offsetHeight + 16, place: 'center' });
    post(box ? { type: 'layout', w: box.offsetWidth + 16, h: box.offsetHeight + 16, place: 'corner' } : { type: 'layout', w: 0, h: 0 });
  }

  // A reply being written in the notice: it stays, and what else comes in waits behind it.
  const replying = () => {
    const ta = notes && notes.querySelector('textarea');
    return !!ta && (ta.value.trim() !== '' || (document.hasFocus() && document.activeElement === ta));
  };
  // Goes once its time is up, unless you're writing a reply in it: then it waits for you.
  const autoHide = () => (replying() ? (peekTimer = setTimeout(autoHide, 3000)) : hidePeek());

  function showPeek(p) {
    // The who-fired-at-me card with nothing left to show (seen elsewhere meanwhile): nothing to put up, and what waited
    // behind it in the queue comes now instead of staying stuck.
    if (p.kind === 'fired' && !hits.length) return void (!peek && nextPeek());
    // A chat that needs you stays on top: the other notices wait behind it. Only a required update's restart goes over
    // it, and nothing goes over that one.
    const held = peek && ((peek.kind === 'wait' && p.kind !== 'wait' && p.kind !== 'restart') || (peek.kind === 'restart' && p.kind !== 'restart'));
    // (The card is one object: queued once.)
    if ((peek && p !== peek && replying()) || alertOn || held) return void (queue.includes(p) || queue.push(p));
    clearTimeout(peekTimer);
    const again = !!peek;
    // The "updated" note and the who-fired-at-me card stay until they're closed: whatever comes over them, they come back after.
    if (peek && (peek.kind === 'updated' || peek.kind === 'fired') && peek !== p && !queue.includes(peek)) queue.unshift(peek);
    peek = p;
    notes.innerHTML = peekHTML(p);
    if (again) notes.firstElementChild.classList.remove('in');
    sizeNotes();
    if (p.kind === 'xp' && !p.heard) {
      p.heard = true;
      Sfx.play('xp');
    }
    // A chat that needs you, or two writing the same file, has no time: it goes when that's over or it's put away; nor
    // has the "updated" note, nor the restart of a required update.
    if (!['wait', 'clash', 'updated', 'restart', 'fired'].includes(p.kind)) peekTimer = setTimeout(autoHide, ['xp', 'online', 'rare'].includes(p.kind) ? STRIP_MS : p.kind === 'fire' ? FIRE_MS + 3000 : p.kind === 'note' ? NOTE_MS : PEEK_MS);
  }

  // A comment on your profile: one card for all the unread ones, as Steam rolls them up: the newest, and "+N" for the
  // others still unread (asked from the API now: the dashboard may have read some since this page loaded them).
  async function commentCard(n) {
    const p = n.params || {};
    let more = 0;
    try {
      const r = await Social.loadNotes();
      const list = (r && !r.error && r.notifications) || Social.notes()?.list || [];
      more = list.filter((x) => x.kind === 'profile_comment' && !x.read && x.id !== n.id).length;
    } catch {}
    // Taken back meanwhile (the comment was deleted), or do-not-disturb went on.
    const N = Social.notes();
    if ((N && !N.list.some((x) => x.id === n.id)) || Social.dnd()) return;
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].kind === 'comment') queue.splice(i, 1);
    showPeek({ kind: 'comment', id: n.id, by: p.by || null, name: (p.by && p.by.name) || p.name || '', text: typeof p.text === 'string' ? p.text : n.body || '', at: n.at || Date.now(), more });
  }

  // What comes after a notice: a required update's restart first, then a chat that needs you, then two chats writing
  // the same file, then the queue.
  const nextPeek = () =>
    restartDue ? showRestart() : waits.size ? showWait() : clashes.size ? showClash() : queue.length && showPeek(queue.shift());

  function hidePeek() {
    clearTimeout(peekTimer);
    peek = null;
    const box = notes && notes.firstElementChild;
    if (!box) return sizeNotes();
    box.classList.add('out');
    post({ type: 'leaving' });
    setTimeout(() => {
      if (peek) return;
      notes.innerHTML = '';
      sizeNotes();
      if (!takeover) nextPeek();
    }, 190);
  }

  // A shared env's pictures, drawn as the app draws them (EnvKit): the project's tile coloured from its share id, a person's face
  // from theirs (the photo when there is one, else initials). FNV-1a over the id's UTF-8 bytes, as EnvKit.hash.
  const envHash = (s) => {
    let h = 2166136261;
    for (const b of new TextEncoder().encode(String(s || ''))) h = Math.imul(h ^ b, 16777619) >>> 0;
    return h;
  };
  const ENV_FACES = [[12, 3], [13, 5], [11, 3], [10, 2], [7, 6], [13, 9], [15, 7], [7, 12], [11, 6], [13, 14], [14, 12], [10, 3]];
  const ENV_SHARE_SVG = '<svg class="env-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="8.2" cy="12" r="3"/><path d="M11.2 12h8.3M16.6 12v2.6M19.5 12v3"/><path d="M4.2 7.3A9.2 9.2 0 0 1 18.6 5.4"/><path d="M18.9 2.6v3h-3"/><path d="M19.8 16.7A9.2 9.2 0 0 1 5.4 18.6"/><path d="M5.1 21.4v-3h3"/></svg>';
  function envInvitePeek(p) {
    const n = p.share, from = n.invitedBy || n.owner || {};
    const f = from.id ? Social.friend(from.id) : null;
    const pic = (f && f.avatar) || from.avatar;
    const words = String(Social.handle(from) || '?').replace(/#\d+$/, '').trim().split(/\s+/).filter(Boolean);
    const initials = (words.length > 1 ? words[0].charAt(0) + words[1].charAt(0) : (words[0] || '?').charAt(0)).toLocaleUpperCase(I18N.locale);
    const [c1, c2] = ENV_FACES[envHash(from.id) % ENV_FACES.length];
    const letter = (String(n.title || '').trim().charAt(0) || '?').toLocaleUpperCase(I18N.locale);
    const counts = t('messages.envInvite.counts', { files: t('env.share.files', { count: (n.files || []).length }), vars: t('env.variables', { count: n.vars || 0 }) });
    return (
      `<div class="mb peek env in" role="group" aria-label="${esc(t('messages.envInvite.tag'))}">` +
      `<div class="mb-env-top">${ENV_SHARE_SVG}<span>${esc(t('messages.envInvite.tag'))}</span>` +
      `<time>${p.at ? esc(ago(p.at)) : ''}</time><button class="mb-x" data-act="close" title="${esc(t('messages.close'))}" aria-label="${esc(t('messages.close'))}">×</button></div>` +
      `<div class="mb-env-body"><span class="mb-env-pic" aria-hidden="true"><span class="env-av" style="--s:2.75rem;--c1:var(--a${c1});--c2:var(--a${c2})">${pic ? `<img alt="" src="${esc(pic)}">` : esc(initials)}</span>` +
      `<span class="env-pt v${envHash(n.id) % 5}" style="--s:1.375rem">${esc(letter)}</span></span>` +
      `<div><p>${I18N.html('messages.envInvite.text', { name: Social.handle(from), title: n.title })}</p><small>${esc(counts)}</small></div></div>` +
      `<div class="mb-env-btns"><button data-act="envDecline">${esc(t('messages.envInvite.decline'))}</button><button class="go" data-act="envOpen">${esc(t('messages.envInvite.open'))}</button></div></div>`
    );
  }

  function peekHTML(p) {
    // A message's notice also opens its chat (⤢), not only through the profile: easier on a touchpad.
    const head = (tag, person, at, expand) =>
      `<div class="mb-head"><span class="mb-tag">${tag}</span><span class="mb-who">${who(person)}</span>` +
      `<span class="mb-time">${at ? time(at) : ''}</span>` +
      `${expand ? expandBtn() : ''}` +
      `<button class="mb-x" data-act="close" title="${esc(t('messages.close'))}">×</button></div>`;
    let body;
    if (p.kind === 'message') {
      body = head(t('messages.incoming'), p.from, p.at, true) + `<div class="mb-text" data-act="open" title="${esc(t('messages.openChat'))}">${esc(p.body)}</div>` + inputHTML(t('messages.reply.placeholder'), '⏎');
    } else if (p.kind === 'request') {
      body =
        head(t('messages.request.tag'), p.request.from, p.request.at) +
        `<div class="mb-text">${I18N.html('messages.request.text', { name: Social.handle(p.request.from) })}</div>` +
        `<div class="mb-actions"><button class="go" data-act="accept">${esc(t('messages.accept'))}</button><button data-act="decline">${esc(t('messages.decline'))}</button></div>`;
    } else if (p.kind === 'noteInvite') {
      // A friend shared a note with you: open it (this accepts) or decline.
      const n = p.note;
      body =
        head(t('messages.noteInvite.tag'), n.owner, p.at) +
        `<div class="mb-text">${I18N.html('messages.noteInvite.text', { name: Social.handle(n.owner), title: (window.notesSecrets ? window.notesSecrets.veil(n.title || '') : n.title) || t('messages.noteInvite.fallback') })}</div>` +
        `<div class="mb-actions"><button class="go" data-act="noteOpen">${esc(t('messages.accept'))}</button><button data-act="noteDecline">${esc(t('messages.decline'))}</button></div>`;
    } else if (p.kind === 'envInvite') {
      // A friend wants to share a project's env files with you (araştırma/ortak-env/mock, mock-04-invite-peek): Open (the app shows
      // where the files would go; "Projeme ekle" there accepts) or decline.
      return envInvitePeek(p);
    } else if (p.kind === 'nudge') {
      return nudgeHTML(p);
    } else if (p.kind === 'fired') {
      return firedHTML();
    } else if (p.kind === 'update') {
      return (
        `<div class="mb peek update in" data-act="update" title="${esc(t('messages.update.title'))}"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag">${esc(t('messages.update.tag'))}</span><span class="mb-who"><span>${esc(t('messages.update.out', { version: p.version }))}</span>` +
        `<small>${esc(t('messages.update.see'))}</small></span></div></div>`
      );
    } else if (p.kind === 'updated') {
      // The app updated itself since it last ran (maybe while you were away): what's new in it, the top changes a short
      // line each (whatsnew.js). It stays until it's closed; a click shows all of it on the dashboard.
      const news = (p.lines || []).map((l) => `<li>${esc(l)}</li>`).join('');
      return (
        `<div class="mb peek update updated in" data-act="whatsnew" title="${esc(t('messages.update.title'))}"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag">${esc(t('messages.updated.tag'))}</span><span class="mb-who"><span>${esc(t('messages.updated.on', { version: p.version }))}</span></span>` +
        `<button class="mb-x" data-act="close" title="${esc(t('messages.close'))}">×</button></div>` +
        `${news ? `<ul class="mb-news">${news}</ul>` : ''}` +
        `<div class="mb-foot"><small>${esc(t('messages.updated.foot'))}</small><span>${esc(t('messages.update.see'))}</span></div></div>`
      );
    } else if (p.kind === 'comment') {
      // Someone wrote on your profile, as Steam's comment notification (araştırma/profil-imza/steam-bildirim.md): "COMMENT"
      // (+N when more are unread), "Your profile", the writer's picture with the bubble on its corner, "X commented on your
      // profile" and their words in quotes. A click opens your profile at its comments.
      const name = p.name || t('messages.comment.someone');
      const f = p.by && p.by.id ? Social.friend(p.by.id) : null;
      const per = f ? person(p.by.id) : { name, short: name, avatar: (p.by && p.by.avatar) || null };
      const line = t('messages.comment.line', { name: (f && f.nick) || name });
      const more = p.more > 0 ? t('messages.comment.more', { count: p.more, n: p.more }) : '';
      const said = quoteText(p.text);
      return (
        `<div class="mb peek cmt in" data-act="comments" role="group" title="${esc(t('messages.comment.title'))}" aria-label="${esc([line, said, more].filter(Boolean).join('. '))}"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag">${BUBBLE}${esc(t('messages.comment.tag'))}${p.more > 0 ? `<b class="mb-plus" title="${esc(more)}">+${p.more}</b>` : ''}</span>` +
        `<span class="mb-who"><span>${esc(t('messages.comment.where'))}</span></span>` +
        `<time class="mb-time" datetime="${esc(new Date(p.at).toISOString())}">${time(p.at)}</time>` +
        `<button class="mb-x" data-act="close" title="${esc(t('messages.close'))}" aria-label="${esc(t('messages.close'))}">\u00d7</button></div>` +
        `<div class="nd-one"><span class="nd-pic">${pic(per, 'fc-pic')}<i class="nd-mark" aria-hidden="true">${BUBBLE}</i></span>` +
        `<span><b class="nd-line">${esc(line)}</b>${p.text ? `<small class="cm-quote"><q>${quoteHTML(p.text)}</q></small>` : ''}</span></div></div>`
      );
    } else if (p.kind === 'note') {
      // A notification from the developer (the admin page): a click opens the notifications on the dashboard.
      return (
        `<div class="mb peek note in" data-act="notes" title="${esc(t('messages.note.title'))}"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag">${esc(t('messages.note.tag'))}</span><span class="mb-who"><span>${esc(p.title)}</span>` +
        `<small>${p.body ? esc(p.body.length > 110 ? `${p.body.slice(0, 110)}…` : p.body) : esc(t('messages.note.from'))}</small></span></div></div>`
      );
    } else if (p.kind === 'xp') {
      return (
        `<div class="mb peek xp in" data-act="profile" title="${esc(t('messages.profile.title'))}"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag">+${p.gained} XP</span><span class="mb-who"><span>${esc(t('messages.xp.daily'))}</span>` +
        `<small>${esc(p.level ? t('messages.xp.welcomeLevel', { level: p.level }) : t('messages.xp.welcome'))}</small></span></div></div>`
      );
    } else if (p.kind === 'fire') {
      const hot = p.tier === 2;
      return (
        `<div class="mb peek fire${hot ? ' f2' : ''} in" data-act="profile" title="${esc(t('messages.profile.title'))}"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag"><i class="mb-flame"></i>${esc(t('messages.fire.tag'))}</span><span class="mb-who">` +
        (hot
          ? `<span>${esc(t('messages.fire.hot.week'))}</span><small>${esc(t('messages.fire.hot.sub'))}</small>`
          : `<span>${esc(t('messages.fire.top'))}</span><small>${esc(t('messages.fire.top.sub'))}</small>`) +
        '</span></div></div>'
      );
    } else if (p.kind === 'rare') {
      // A friend's rare badge (the community feed's line, the API's feed.ts), as thin as "is now online": a click opens
      // the chat.
      const b = p.line.badge || {};
      const name = (window.BadgeArt && BadgeArt.name(b.id)) || b.name || t('messages.rare.badge');
      const tier = window.BadgeArt ? BadgeArt.tierName(b.id, b.tier, b.tiered ?? b.tiers) : '';
      const f = Social.friend(p.line.who.id) || p.line.who;
      return (
        `<div class="mb peek rare in" data-act="open" title="${esc(t('messages.openChat'))}"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag">${esc(t('messages.rare.tag'))}</span><span class="mb-who">${who(f)}` +
        `<small>${esc(t('messages.rare.text', { badge: `${name}${tier ? ` · ${tier}` : ''}`, rare: b.rare }))}</small></span></div></div>`
      );
    } else if (p.kind === 'online') {
      // As on Steam: one thin strip, no buttons, a click opens the chat. Friends coming online together share it.
      const more = p.friends.length - 1;
      return (
        `<div class="mb peek online in" data-act="open" title="${esc(t('messages.openChat'))}"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag">${esc(t('messages.online.tag'))}</span><span class="mb-who">${who(p.friends[more])}` +
        `<small>${esc(more ? t('messages.online.more', { count: more }) : t('messages.online.one'))}</small></span></div></div>`
      );
    } else if (p.kind === 'wait') {
      // A chat that needs you: which one, where, what it asks for, how many more wait. A click opens it.
      const w = p.item;
      return (
        `<div class="mb peek wait in" data-act="wait" title="${esc(t('messages.openChat'))}"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag">${esc(t('messages.wait.tag'))}</span><span class="mb-who"><span>${esc(w.title)}</span>` +
        `<small>${esc(w.folder)}${p.more ? ` · ${esc(t('messages.wait.more', { count: p.more }))}` : ''}</small></span>` +
        `<button class="mb-x" data-act="close" title="${esc(t('messages.close'))}">×</button></div>` +
        `<div class="mb-text">${esc(w.what)}</div></div>`
      );
    } else if (p.kind === 'clash') {
      // Two chats writing the same file (files.heat's collision): which file, which chats, how many more. A click shows
      // the dashboard.
      const c = p.item;
      return (
        `<div class="mb peek wait clash in" data-act="clash" title="${esc(t('messages.clash.title'))}"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag">${esc(t('messages.clash.tag'))}</span><span class="mb-who"><span>${esc(c.file)}</span>` +
        `<small>${esc(t('messages.clash.both', { chats: listNames(c.chats || []) }))}${p.more ? ` · ${esc(t('messages.clash.more', { count: p.more }))}` : ''}</small></span>` +
        `<button class="mb-x" data-act="close" title="${esc(t('messages.close'))}">×</button></div>` +
        `<div class="mb-text">${esc(c.path)}</div></div>`
      );
    } else if (p.kind === 'restart') {
      // A required update restarts the app over running chats and terminals (below): when, and that they close then.
      // "restart now" goes in at once; × and "ok" only put the notice away, the restart still comes.
      return (
        `<div class="mb peek restart in"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag">${esc(t('messages.restart.tag'))}</span><span class="mb-who"><span>${esc(t('messages.restart.at', { time: time(p.at) }))}</span></span>` +
        `<button class="mb-x" data-act="close" title="${esc(t('messages.close'))}">×</button></div>` +
        `<div class="mb-text">${esc(t('messages.restart.text', { version: p.version }))}</div>` +
        `<div class="mb-actions"><button class="go" data-act="restart">${esc(t('messages.restart.now'))}</button><button data-act="close">${esc(t('messages.ok'))}</button></div></div>`
      );
    } else {
      body =
        head(t('messages.friend.tag'), p.friend, null) +
        `<div class="mb-text">${I18N.html('messages.friend.accepted', { name: Social.handle(p.friend) })}</div>` +
        `<div class="mb-actions"><button class="go" data-act="open">${esc(t('messages.friend.sayHi'))}</button><button data-act="close">${esc(t('messages.friend.later'))}</button></div>`;
    }
    return `<div class="mb peek in"><div class="mb-border"></div>${body}</div>`;
  }

  // A friend's nudge while their chat isn't on screen (nudge.ts), only in an app without `nudge-chat` (Windows for now; on the Mac
  // a nudge outside their chat shows nothing): the message card's frame with its own tag, the friend's picture with the mark on
  // its corner and their last words for context. A reply goes out as a message, as on INCOMING.
  // The card's second line, the same on the nudge's and the attack's: the last words between you, for context.
  function lastSaid(f) {
    const said = f && f.last && Social.preview(f.last);
    return said ? I18N.html(f.last.mine ? 'messages.last.you' : 'messages.last.them', { said, ago: ago(new Date(f.last.at).getTime()) }) : esc(t('messages.last.none'));
  }
  function nudgeHTML(p) {
    const id = p.from.id;
    const per = person(id) || { id, name: p.from.name, short: p.from.name, presence: 'online' };
    const f = Social.friend(id);
    const said = f && f.last && Social.preview(f.last);
    const meta = lastSaid(f);
    const line = t('messages.nudge.line', { name: per.short });
    return (
      `<div class="mb peek nudge in${p.quiet ? ' quiet' : ''}" role="group" aria-label="${esc(said ? t('messages.nudge.aria.last', { line, said }) : t('messages.nudge.aria', { line }))}"><div class="mb-border"></div>` +
      `<div class="mb-head"><span class="mb-tag">${GLYPH}${esc(t('messages.nudge.tag'))}</span><span class="mb-who">${who(f || p.from)}</span>` +
      `<time class="mb-time" datetime="${esc(new Date(p.at).toISOString())}" title="${esc(I18N.fmtDate(new Date(p.at), { dateStyle: 'medium', timeStyle: 'short' }))}">${time(p.at)}</time>` +
      expandBtn() +
      `<button class="mb-x" data-act="close" title="${esc(t('messages.close'))}" aria-label="${esc(t('messages.close'))}">\u00d7</button></div>` +
      `<div class="nd-one" data-act="open" title="${esc(t('messages.openChat'))}"><span class="nd-pic">${pic(per, 'fc-pic')}<i class="nd-mark" aria-hidden="true">${GLYPH}</i></span>` +
      `<span><b class="nd-line">${esc(line)}</b><small class="nd-meta">${meta}</small></span></div>` +
      `${inputHTML(t('messages.reply.placeholder'), '\u23ce')}</div>`
    );
  }

  const peekFriend = () => {
    if (!peek) return null;
    if (peek.kind === 'message') return peek.from && peek.from.id;
    if (peek.kind === 'nudge') return peek.from && peek.from.id;
    if (peek.kind === 'friend') return peek.friend.id;
    if (peek.kind === 'online') return peek.friends[peek.friends.length - 1].id;
    if (peek.kind === 'rare') return peek.line.who.id;
    return null;
  };

  if (NOTICES) {
    notes.addEventListener('click', async (e) => {
      const el = e.target.closest('[data-act]');
      if (!el || !peek) return;
      const act = el.dataset.act;
      // Who fired at me: Fire back (or its Cancel) is the dashboard's press; × sees them all; a click on the card or a row opens that chat.
      if (peek.kind === 'fired') {
        if (act === 'fire') return fireBack(el);
        if (act === 'close') return seenAll();
        if (act === 'open') {
          const fid = (el.closest('[data-fid]') || {}).dataset?.fid || firedList()[0]?.fid;
          if (!fid) return;
          seenFrom(fid);
          return Social.openChat(fid);
        }
      }
      if (act === 'close') {
        // Put away: the chats waiting now don't pop up again (another question in one of them does).
        if (peek.kind === 'wait') waits.clear();
        // The same for the collisions now: one pops up again only once it was over and began again.
        if (peek.kind === 'clash') shutClashes();
        // A required update's restart: the notice goes, the restart still comes when it said.
        if (peek.kind === 'restart') restartDue = null;
        return hidePeek();
      }
      if (act === 'restart') {
        restartDue = null;
        hidePeek();
        // Swift installs the update now (asking first about running chats, as quitting does); main.js on Windows.
        return post({ type: 'restartNow' });
      }
      if (act === 'clash') {
        shutClashes();
        hidePeek();
        // Swift brings the dashboard to the front, on its panels (files.heat names the file).
        return post({ type: 'openClash' });
      }
      if (act === 'wait') {
        const sid = peek.item.sid;
        waits.delete(sid);
        hidePeek();
        // Swift brings that chat to the front (its terminal, for one running outside the app).
        return post({ type: 'openWait', sid });
      }
      if (act === 'update') {
        hidePeek();
        // The dashboard shows what's new (Swift brings its window to the front).
        return post({ type: 'openUpdate' });
      }
      if (act === 'whatsnew') {
        hidePeek();
        // The dashboard, on what's new in the version you're on.
        return post({ type: 'openWhatsNew' });
      }
      if (act === 'profile') {
        hidePeek();
        return post({ type: 'openProfile' });
      }
      if (act === 'notes') {
        hidePeek();
        return post({ type: 'openNotifications' });
      }
      if (act === 'comments') {
        hidePeek();
        // The dashboard in front, on your profile at its comments (Swift; main.js on Windows).
        return post({ type: 'openComments' });
      }
      if (act === 'open') {
        const id = peekFriend();
        hidePeek();
        return id && Social.openChat(id);
      }
      if (act === 'send') return replyFromPeek(notes.querySelector('textarea'));
      if (act === 'envOpen' || act === 'envDecline') {
        const id = peek.share.id;
        el.disabled = true;
        Sfx.play(act === 'envOpen' ? 'accept' : 'decline');
        hidePeek();
        // The app does the rest: it answers the API and, for Open, shows where the files go (never a value in a page).
        return void post({ type: 'envInvite', act: act === 'envOpen' ? 'open' : 'decline', id });
      }
      if (act === 'noteOpen' || act === 'noteDecline') {
        const note = peek.note;
        el.disabled = true;
        const me = Social.state()?.me?.id;
        const r = act === 'noteOpen' ? await Social.acceptNote(note.id) : await Social.declineNote(note.id, me);
        if (r.error) return void (el.disabled = false);
        Sfx.play(act === 'noteOpen' ? 'accept' : 'decline');
        hidePeek();
        // The dashboard opens it in a window of its own (it has the note once its live event arrives).
        if (act === 'noteOpen') post({ type: 'openShared', id: note.id });
        return;
      }
      if (act === 'accept' || act === 'decline') {
        const id = peek.request.id;
        el.disabled = true;
        const r = act === 'accept' ? await Social.accept(id) : await Social.dismiss(id);
        if (r.error) return void (el.disabled = false);
        Sfx.play(act === 'accept' ? 'accept' : 'decline');
        hidePeek();
        if (act === 'accept') Social.openChat(r.friend.id);
      }
    });
    // Who fired at me: Esc closes the card while the panel has the keys; Return on a row of the stack opens its chat.
    notes.addEventListener('keydown', (e) => {
      if (!peek || peek.kind !== 'fired') return;
      if (e.key === 'Escape') return void seenAll();
      const row = e.key === 'Enter' && e.target.closest && e.target.closest('.fd-row');
      if (row && e.target === row) {
        e.preventDefault();
        row.click();
      }
    });
    notes.addEventListener('input', (e) => e.target.matches('textarea') && grow(e.target));
    notes.addEventListener('keydown', (e) => {
      if (!e.target.matches('textarea')) return;
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        replyFromPeek(e.target);
      }
    });
  }

  // A quick reply goes out from here and the notice goes, leaving you where you were (no chat window, the app stays
  // behind whatever you're in).
  async function replyFromPeek(ta) {
    const to = peekFriend();
    const text = ta && ta.value.trim();
    if (!to || !text) return;
    ta.value = '';
    ta.blur();
    hidePeek();
    Sfx.play('send');
    // Answering it means it was read: the unread count (the friends badge) goes with it, here and on the server.
    if (Social.unreadOf(Social.friend(to))) Social.read(to);
    const r = await Social.send(to, text);
    if (r.error) say(r.error === 'offline' ? t('messages.notSent.offline') : t('messages.notSent.notFriends'));
  }

  // A new version of the app (from Swift): after whatever is on screen, and not on do-not-disturb.
  function updateNotice(u) {
    if (!NOTICES || !u || Social.dnd()) return;
    const p = { kind: 'update', version: u.version };
    if (takeover || (peek && peek.kind !== 'update' && peek.kind !== 'updated' && peek.kind !== 'fired')) queue.push(p);
    else showPeek(p);
  }

  // The app updated itself since it last ran (from Swift, once per version): the note at once, its top changes as soon
  // as the notes come (the API; one more try a little later, the network may still be waking up).
  function updatedNotice(version, build) {
    if (!NOTICES) return;
    const p = { kind: 'updated', version, lines: null };
    if (takeover) queue.push(p);
    else showPeek(p);
    if (!window.WhatsNew?.on) return;
    // Its own build's notes, even when it's older than the newest few.
    const fill = (again) =>
      WhatsNew.releases(again).then(() => WhatsNew.release(version, build)).then((r) => {
        if (!r) return !again && setTimeout(() => fill(true), 8000);
        p.lines = WhatsNew.arrange(r, []).top.map((l) => WhatsNew.short(l.text));
        if (peek !== p) return;
        notes.innerHTML = peekHTML(p);
        notes.firstElementChild.classList.remove('in');
        sizeNotes();
      });
    fill(false);
  }

  // ======================= who fired at me =======================
  // A friend's spaceship leaves a trace that waits for you: a card in the corner (here), a line in your chat with them (the
  // chat part), and their row in Friends. The card comes after the DANGER banner has ended (afterDanger, called by attack.js;
  // on the Mac once the ship's whole show on the screen is over), or after 20 s if no DANGER showed, and has no timer: it goes when it's closed, that chat is opened, you fire back (once
  // the lock is over), another computer of yours saw it, or the setting is turned off. A message goes over it and it comes
  // back. No sound, no INCOMING pop-up, no focus: the alarm already sounded. The name never shows during LOCKED ON: the API's
  // `attack_landed` comes 10 s after the fire, once the blast has come.
  const HIT_WAIT_MS = 20_000; // no DANGER by then: the card comes anyway
  const HIT_AFTER_MS = 30_000; // a DANGER that ended this recently was this attack's
  const hitName = (h) => Social.nick(h.fid) || h.nick || (h.from && h.from.name) || t('messages.fired.friend');
  const ago = (ts) => I18N.fmtRelative(new Date(ts));
  const fullTime = (ts) => I18N.fmtDate(new Date(ts), { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
  const listNames = (list) => new Intl.ListFormat(I18N.locale, { style: 'long', type: 'conjunction' }).format(list);
  const firedList = () => [...hits].sort((a, b) => b.at - a.at);

  function firedHTML() {
    const list = firedList();
    const A = window.Attack;
    const left = A && A.shieldLeft ? A.shieldLeft() : 0;
    const shieldSay = left ? t('messages.fired.shield', { clock: A.clock(left) }) : '';
    const shield = A && A.shield ? A.shield() : '';
    const friendOf = (h) => Social.friend(h.fid);
    const fire = (h, mini) => {
      const f = friendOf(h);
      if (A && A.button && f) return A.button(f, mini);
      return `<button type="button" class="fd-fire${mini ? ' mini' : ''} atk-off" aria-disabled="true" title="${esc(t('messages.fired.notFriend', { name: hitName(h) }))}">\u{1F680}${mini ? '' : I18N.html('messages.fired.fireBack')}</button>`;
    };
    const picOf = (h) => {
      const f = friendOf(h);
      return pic({ short: hitName(h), avatar: f && f.avatar, xp: f && f.xp }, 'fc-pic');
    };
    const timeEl = (ts, cls) => `<time ${cls ? `class="${cls}" ` : ''}data-t="${ts}" datetime="${new Date(ts).toISOString()}" title="${esc(fullTime(ts))}">${ago(ts)}</time>`;
    const expand = expandBtn();
    if (list.length === 1) {
      const h = list[0];
      const f = friendOf(h) || { ...h.from, presence: 'offline' };
      const name = hitName(h);
      return `<div class="mb peek fired in" data-act="open" role="group" aria-label="${esc(t('messages.fired.aria', { name, ago: ago(h.at), shield: shieldSay }))}" title="${esc(t('messages.openChat'))}"><div class="mb-border"></div>` +
        `<div class="mb-head"><span class="mb-tag">${esc(t('messages.fired.tag'))}</span><span class="mb-who">${who(f)}</span><time class="mb-time" datetime="${new Date(h.at).toISOString()}" title="${esc(fullTime(h.at))}">${time(h.at)}</time>` +
        `${expand}<button class="mb-x" data-act="close" title="${esc(t('messages.close'))}" aria-label="${esc(t('messages.close'))}">×</button></div>` +
        `<div class="fd-one"><span class="fd-pic">${picOf(h)}<i class="fd-mark" aria-hidden="true">\u{1F680}</i></span>` +
        `<span><b class="fd-line">${esc(t('messages.fired.line', { name }))}</b><small class="fd-meta">${lastSaid(f)}</small></span></div>` +
        `<div class="fd-foot">${shield}${fire(h, false)}</div></div>`;
    }
    const names = list.map(hitName);
    const who2 = listNames(names);
    return `<div class="mb peek fired in" role="group" aria-label="${esc(`${t('messages.fired.many', { count: list.length, names: who2 })} ${shieldSay.trim()}`.trim())}"><div class="mb-border"></div>` +
      `<div class="mb-head"><span class="mb-tag">${esc(t('messages.fired.manyTag', { count: list.length }))}</span><span class="mb-who"><small>${esc(t('messages.fired.since', { clock: clock(list[list.length - 1].at) }))}</small></span>` +
      `<button class="mb-x" data-act="close" title="${esc(t('messages.close'))}" aria-label="${esc(t('messages.close'))}" style="margin-left:auto">×</button></div>` +
      '<ul class="fd-list">' + list.map((h) =>
        `<li class="fd-row" tabindex="0" data-act="open" data-fid="${esc(h.fid)}" title="${esc(t('messages.fired.openWith', { name: hitName(h) }))}" aria-label="${esc(t('messages.fired.rowAria', { name: hitName(h), ago: ago(h.at) }))}">` +
        `<span class="fd-pic">${picOf(h)}<i class="fd-mark" aria-hidden="true">\u{1F680}</i></span>` +
        `<span class="fd-line">${esc(t('messages.fired.row', { name: hitName(h) }))}</span>${timeEl(h.at)}${fire(h, true)}</li>`).join('') +
      `</ul><div class="fd-foot">${shield}</div></div>`;
  }

  // The card as it stands now: put up, drawn again in place, or taken down. Behind something that is on screen it waits its turn.
  function showFired() {
    if (!hits.length) return void (peek && peek.kind === 'fired' && hidePeek());
    if (peek === firedPeek) {
      notes.innerHTML = firedHTML();
      notes.firstElementChild.classList.remove('in');
      sizeNotes();
      return;
    }
    if (takeover || (peek && peek !== firedPeek)) {
      if (!queue.includes(firedPeek)) queue.push(firedPeek);
      return;
    }
    showPeek(firedPeek);
  }

  function addHit(h) {
    if (hits.some((x) => x.id === h.id)) return;
    hits.push(h);
    hits.sort((a, b) => b.at - a.at);
    if (hits.length > 8) hits.length = 8;
    showFired();
  }

  function attackLanded(a) {
    if (!NOTICES || !a || a.mine || !a.from) return;
    // Your own shield on the card: this attack's end, if later than the one known.
    const me = Social.state()?.me;
    if (me && a.shieldUntil && !(me.shieldUntil >= a.shieldUntil)) me.shieldUntil = a.shieldUntil;
    // Off in Settings, or do not disturb: only the line in the chat. Their chat open: that is where it shows.
    if (Social.prefs().hitCard === false || Social.dnd() || showing.has(a.with)) return;
    const h = { id: a.id, fid: a.with, from: a.from, nick: a.nick || null, at: new Date(a.at).getTime() || Date.now(), shieldUntil: a.shieldUntil || 0 };
    if (hitGone.has(h.id) || hits.some((x) => x.id === h.id) || waitingHits.some((x) => x.id === h.id)) return;
    const A = window.Attack;
    // The banner, or the ship's show on the screen (attack.js dangerUp), is up now: the card follows it (afterDanger). Its
    // banner ended a moment ago: now. None showed (DANGER already came, or an old app): after 20 s anyway. The 20 s also
    // stands behind a banner that is up: one replaced by another never calls afterDanger.
    if (A && A.dangerUp && A.dangerUp()) return waitHit(h);
    if (A && A.dangerEnd && Date.now() - A.dangerEnd() < HIT_AFTER_MS) return addHit(h);
    waitHit(h);
  }
  function waitHit(h) {
    waitingHits.push(h);
    if (!hitTimer) hitTimer = setTimeout(afterDanger, HIT_WAIT_MS);
  }

  // attack.js: a DANGER banner just ended.
  function afterDanger() {
    clearTimeout(hitTimer);
    hitTimer = 0;
    const list = waitingHits;
    waitingHits = [];
    list.forEach((h) => !(Social.prefs().hitCard === false || Social.dnd() || showing.has(h.fid)) && addHit(h));
  }

  // The friends list came with the attacks not seen yet (the last 12 hours, five at most): the card after a restart or an update.
  function restoreHits() {
    const list = (Social.state()?.me?.attacksUnseen) || [];
    if (!NOTICES || !list.length || Social.prefs().hitCard === false || Social.dnd()) return;
    for (const a of list) {
      if (!a || !a.from || hitGone.has(a.id) || showing.has(a.from.id) || hits.some((x) => x.id === a.id) || waitingHits.some((x) => x.id === a.id)) continue;
      const h = { id: a.id, fid: a.from.id, from: a.from, nick: a.nick || null, at: new Date(a.at).getTime() || Date.now(), shieldUntil: a.shieldUntil || 0 };
      if (window.Attack?.dangerUp?.()) waitHit(h);
      else addHit(h);
    }
  }

  // Seen: those attacks leave the card (and the API, so your other computers follow). Kept in `hitGone`, so a friends list
  // loaded before the API took it (its `attacksUnseen`) doesn't bring the card back.
  const hitGone = new Set();
  function seenIds(ids) {
    if (!ids.length) return;
    ids.forEach((id) => hitGone.add(id));
    Social.attacksSeen(ids);
    showFired();
  }
  // The card's × (or Esc): the ones on it. One that landed meanwhile and waits for its DANGER to end still comes after.
  function seenAll() {
    const ids = hits.map((h) => h.id);
    hits.length = 0;
    seenIds(ids);
    if (peek && peek.kind === 'fired') hidePeek();
  }
  function seenFrom(fid) {
    const ids = hits.filter((h) => h.fid === fid).map((h) => h.id);
    for (let i = hits.length - 1; i >= 0; i--) if (hits[i].fid === fid) hits.splice(i, 1);
    waitingHits = waitingHits.filter((h) => h.fid !== fid);
    if (!hits.length && peek && peek.kind === 'fired') hidePeek();
    seenIds(ids);
  }
  function attackSeen(ids) {
    if (!NOTICES || !Array.isArray(ids)) return;
    ids.forEach((id) => hitGone.add(id));
    const n = hits.length;
    for (let i = hits.length - 1; i >= 0; i--) if (ids.includes(hits[i].id)) hits.splice(i, 1);
    waitingHits = waitingHits.filter((h) => !ids.includes(h.id));
    if (hits.length !== n) showFired();
  }

  // Fire back from the card or the chat: the dashboard fires (it holds the hit feel and the ship); this only asks.
  function fireBack(btn) {
    if (btn.getAttribute('aria-disabled') === 'true' || btn.dataset.state === 'flight') return;
    post({ type: btn.dataset.state === 'locking' ? 'attackCancel' : 'attackFire', id: btn.dataset.atk });
  }

  // The dashboard's 🚀 for a friend changed state: the buttons here follow; once the lock is over and it fired, their card goes.
  function attackBtn(s) {
    if (!s || !s.id || !window.Attack || !Attack.setBtn) return;
    Attack.setBtn(s);
    if (NOTICES && s.state === 'flight') seenFrom(s.id);
  }

  // The ages on the card, once a minute.
  if (NOTICES) {
    setInterval(() => {
      if (!peek || peek.kind !== 'fired') return;
      notes.querySelectorAll('time[data-t]').forEach((el) => {
        const v = ago(Number(el.dataset.t));
        if (el.textContent !== v) el.textContent = v;
      });
    }, 20_000);
  }

  // ======================= a chat needs you =======================
  // A chat waiting for you (an approval, a question) while the app is behind other windows (Swift's WaitNotifier
  // decides when): it goes over whatever is in the corner (that comes back after it) and stays until the chat moves
  // on, the newest on top with how many more wait. Not held back on do-not-disturb: it's your own work, stuck.
  function showWait() {
    if (!waits.size || takeover || alertOn) return;
    // A required update's restart stays on top; this comes after it (nextPeek).
    if (peek && peek.kind === 'restart') return;
    if (peek && peek.kind !== 'wait') {
      // A reply being written stays; this comes right after it (hidePeek).
      if (replying()) return;
      // A collision's notice comes back from its own list (nextPeek), as it stands then.
      if (peek.kind !== 'clash') queue.unshift(peek);
    }
    const all = [...waits.values()];
    showPeek({ kind: 'wait', item: all[all.length - 1], more: all.length - 1 });
  }

  function addWait(w) {
    if (!NOTICES || !w || !w.sid) return;
    waits.delete(w.sid);
    waits.set(w.sid, w);
    Sfx.play('wait');
    showWait();
  }

  function waitOver(sid) {
    if (!NOTICES || !waits.delete(sid) || !peek || peek.kind !== 'wait') return;
    if (waits.size) showWait();
    else hidePeek();
  }

  // ======================= two chats writing the same file =======================
  // files.heat's collision (the dashboard page tells Swift, Swift tells this page): it pops up as a chat that needs you
  // does, after those, and stays until the collision is over or it's put away. Not held back on do-not-disturb either.
  function showClash() {
    if (!clashes.size || takeover || alertOn) return;
    // A chat that needs you goes first, and a required update's restart; this comes after them (nextPeek).
    if (peek && (peek.kind === 'wait' || peek.kind === 'restart')) return;
    if (peek && peek.kind !== 'clash') {
      if (replying()) return;
      queue.unshift(peek);
    }
    const all = [...clashes.values()];
    showPeek({ kind: 'clash', item: all[all.length - 1], more: all.length - 1 });
  }

  function addClash(c) {
    if (!NOTICES || !c || !c.key || clashShut.has(c.key)) return;
    clashes.delete(c.key);
    clashes.set(c.key, c);
    Hooks.set('sameFile', clashes.size);
    Hooks.pulse('clash', { value: c.file, path: c.path, chats: c.chats });
    Sfx.play('clash');
    showClash();
  }

  function clashOver(key) {
    clashShut.delete(key);
    if (!NOTICES || !clashes.delete(key)) return;
    Hooks.set('sameFile', clashes.size);
    if (!peek || peek.kind !== 'clash') return;
    if (clashes.size) showClash();
    else hidePeek();
  }

  function shutClashes() {
    for (const k of clashes.keys()) clashShut.add(k);
    clashes.clear();
    Hooks.set('sameFile', 0);
  }

  // ======================= a required update about to restart the app =======================
  // A forced update restarts the app even over chats and terminals running in it, which close then (Swift's
  // Cloud.maybeRestart, main.js's updates on Windows). They say so 5 minutes ahead, with the time; this goes over
  // whatever is in the corner (that comes back after it) and stays until it's put away or the app restarts. Not held
  // back on do-not-disturb: it stops your own work.
  function showRestart() {
    if (!restartDue || takeover || alertOn) return;
    if (peek && peek.kind !== 'restart') {
      // A reply being written stays; this comes right after it (hidePeek).
      if (replying()) return;
      // A chat that needs you, or a collision, comes back from its own list (nextPeek).
      if (peek.kind !== 'wait' && peek.kind !== 'clash') queue.unshift(peek);
    }
    showPeek({ kind: 'restart', version: restartDue.version, at: restartDue.at });
  }

  function addRestart(r) {
    if (!NOTICES || !r || !Number.isFinite(r.at)) return;
    restartDue = { version: String(r.version || ''), at: r.at };
    Sfx.play('wait');
    showRestart();
  }

  // The restart isn't coming any more (the update is no longer required, or a newer one took its place): its notice goes.
  function restartOver() {
    if (!NOTICES || !restartDue) return;
    restartDue = null;
    if (peek && peek.kind === 'restart') hidePeek();
  }

  // ======================= your progress =======================
  // Yours alone, like in an MMO: the daily bonus slides in as a strip. A new level or rank takes the whole screen over,
  // as if the app were hacked: the screen glitches, a console types the breach, LEVEL UP decrypts across it and
  // confetti rains from the top. Keys do nothing for the first moments (in the app, clicks neither); then any key or
  // click ends it, else it stays long enough to read everything on it: 3 s plus 60 ms a character, at most 10 s
  // (reading-time rules for notices, e.g. WebAIM's 3 s + 60 ms, Dynatrace's 50 ms a character). Friends aren't told;
  // they see the new level on your profile. It plays only while the app is in front and not on do not disturb: a level
  // gained while you look elsewhere waits until you're back.
  let seenLevel = 0; // the level last seen, so a level-up shows once (and never for the level you start with)
  // Your card catching fire (its flame, the API's fire.ts: 1 the orange one, 5+ hours today among the day's top fifth;
  // 2 the hottest, 5+ hours today and the fifth fire day of the week): the first time in a day, flames burn along the
  // screen's edges for a few seconds, over the windows but taking no clicks, with a notice and a sound, the hottest in
  // its blue-white; once a day (the leaderboard keeps the flame on your card while it lasts).
  const FIRE_MS = 7000;
  const localDay = () => new Date().toLocaleDateString('sv');
  let fireDay = ''; // the day the flames last burned
  let firePending = false;
  let fireOf = { tier: 1, look: 'orange' }; // the flame waiting or burning: its tier and its look (fire.js)
  let fire = null; // the flames on screen
  try {
    seenLevel = Number(localStorage.getItem('xpLevel')) || 0;
    fireDay = localStorage.getItem('fireDay') || '';
  } catch {}
  // In front: the app tells (focus).
  let focused = false;
  let pending = null; // the level-up waiting to play: the highest level, the one before, whether a rank changed
  let badgesWaiting = null; // new badges waiting for their reveal: { badges: [{ id, tier }], quiet, seen }, the highest tier each
  let takeover = null; // the one on screen

  function progress(ev) {
    if (!NOTICES) return;
    const x = ev.xp;
    if (x && x.level) {
      Hooks.set('level', x.level);
      Hooks.set('rank', Xp.rank(x.level).en); // themes match the English name (docs/theme-hooks.md)
      if (seenLevel && x.level > seenLevel) {
        const from = pending ? pending.from : seenLevel;
        pending = { level: x.level, from, rankUp: Xp.rank(x.level).name !== Xp.rank(from).name };
        play();
      }
      if (x.level !== seenLevel) {
        seenLevel = x.level;
        try {
          localStorage.setItem('xpLevel', String(seenLevel));
        } catch {}
      }
    }
    if (x && x.fire >= 1 && fireDay !== localDay()) {
      fireDay = localDay();
      try {
        localStorage.setItem('fireDay', fireDay);
      } catch {}
      fireOf = { tier: x.fire, look: x.fire === 2 ? 'blue' : 'orange' };
      firePending = true;
      ignite();
    }
    if (ev.reason === 'daily' && ev.gained > 0 && !Social.dnd()) {
      const p = { kind: 'xp', gained: ev.gained, level: x ? x.level : 0 };
      if (takeover || (peek && peek.kind !== 'online' && peek.kind !== 'updated' && peek.kind !== 'fired')) queue.push(p);
      else showPeek(p);
    }
  }

  function setFocus(on) {
    focused = !!on;
    if (focused) setTimeout(play, 350);
  }

  // The flames wait for a level-up's takeover and for do not disturb to end, and for the app to have opened (3 s).
  const bornAt = performance.now();
  function ignite() {
    if (!firePending || fire || takeover || Social.dnd()) return;
    if (performance.now() - bornAt < 3000) return setTimeout(ignite, 3000 - (performance.now() - bornAt));
    firePending = false;
    const canvas = document.createElement('canvas');
    canvas.className = 'fire-edges';
    document.body.appendChild(canvas);
    // Flames up from the bottom and along the sides (the panel grows to the screen as they start, so their reach
    // follows its size).
    fire = Fire.burn(canvas, { reach: () => [innerHeight * 0.11, innerWidth * 0.028, 0], scale: 34, life: FIRE_MS, res: 1, look: fireOf.look });
    // A message or a request on screen keeps its place; the notice comes right after it.
    const p = { kind: 'fire', tier: fireOf.tier, look: fireOf.look };
    if (peek && !['online', 'xp', 'update', 'updated', 'fired'].includes(peek.kind)) queue.unshift(p);
    else showPeek(p);
    sizeNotes();
    Sfx.play('fire');
    setTimeout(() => {
      fire();
      canvas.remove();
      fire = null;
      sizeNotes();
      setTimeout(play, 600);
    }, FIRE_MS);
  }

  // A level-up first, then the badges it may have brought.
  function play() {
    if ((!pending && !badgesWaiting) || takeover || fire || !focused || Social.dnd()) return;
    if (pending) {
      const c = pending;
      pending = null;
      // A theme may play its own (hooks.js): cancelled, the takeover stays out and the badges come next.
      if (!Hooks.pulse('levelup', { value: c.level, from: c.from, rankUp: c.rankUp }, { cancelable: true })) return play();
      takeover = showTakeover(c);
    } else {
      revealNext(false);
    }
    // Only now, with the takeover set, does the panel ask for the whole screen (in the app).
    sizeNotes();
  }

  // Keys do nothing while it plays: Swift drops them (never longer than 4 s). After the lock a key ends the takeover
  // (Swift catches it and calls skip).
  function lockKeys(ms) {
    post({ type: 'lock', ms });
  }
  function unlockKeys() {
    post({ type: 'lock', ms: 0 });
  }

  // A key or a click once the lock is over: out now instead of waiting.
  function skip() {
    if (!takeover) return;
    if (takeover.skip) return takeover.skip();
    if (takeover.free) takeover.out();
  }
  // How long keys wait at a badge's reveal (and after a key brought its burst forward) before they count again.
  const KEY_GUARD = 250;

  const GLYPHS = '!<>-_\\/[]{}=+*^?#$%&@01ABCDEFXZ';
  // The glitch and the confetti in the app's warm colours (orange, light orange, amber, red, white).
  const BAR_COLORS = ['248, 128, 8', '255, 176, 87', '255, 210, 63', '255, 77, 77', '255, 255, 255'];

  function showTakeover(c) {
    const r = Xp.rank(c.level);
    const up = (s) => String(s).toLocaleUpperCase(I18N.locale);
    const word = t(c.rankUp ? 'messages.takeover.rankUp' : 'messages.takeover.levelUp');
    const letters = [...word];
    const article = /^[AEIOU]/.test(r.name) ? 'AN' : 'A';
    const subHTML = c.rankUp ? I18N.html('messages.takeover.now', { article, rank: up(r.name) }) : I18N.html('messages.takeover.level', { level: c.level });
    const sub = subHTML.replace(/<[^>]+>/g, '');
    const lv = c.rankUp ? t('messages.takeover.lv', { level: c.level }) : up(r.name);
    const me = Social.state()?.me;
    const lines = [
      t('messages.takeover.log.intrusion'),
      t('messages.takeover.log.operator', { name: me ? Social.handle(me).toLocaleLowerCase(I18N.locale) : t('messages.takeover.log.unknown') }),
      t('messages.takeover.log.inject'),
      c.rankUp ? t('messages.takeover.log.rank', { from: up(Xp.rank(c.from).name), to: up(r.name) }) : t('messages.takeover.log.level', { from: c.from, to: c.level }),
      t('messages.takeover.log.access'),
    ];
    // Time to read it all once it's on screen: every character but the dot leaders.
    const chars = [word, sub, lv, ...lines].join('').replace(/\.{2,}/g, '').length;
    const readMs = Math.min(10_000, 3000 + 60 * chars);
    const lockMs = c.rankUp ? 3500 : 2500;
    const timers = [];
    const at = (ms, f) => timers.push(setTimeout(f, ms));
    const bars = Array.from({ length: 14 }, () => {
      const color = Math.random() < 0.4 ? r.color : BAR_COLORS[(Math.random() * BAR_COLORS.length) | 0];
      return `<i style="--l:${(Math.random() * 70 - 10).toFixed(1)}vw;--t:${(Math.random() * 100).toFixed(1)}vh;--w:${(30 + Math.random() * 80).toFixed(1)}vw;` +
        `--h:${(0.3 + Math.random() * 5).toFixed(2)}vh;--c:rgb(${color})"></i>`;
    }).join('');
    const el = document.createElement('div');
    el.id = 'takeover';
    el.className = `tk ${c.rankUp ? 'rank' : 'level'} glitch`;
    el.style.setProperty('--rc', r.color);
    el.innerHTML =
      `<div class="tk-veil"></div><div class="tk-noise"></div><canvas class="tk-confetti"></canvas><div class="tk-bars">${bars}</div>` +
      '<pre class="tk-log"></pre><div class="tk-center">' +
      (c.rankUp ? Xp.headband(c.level, 'tk-band') : '') +
      `<div class="tk-title" data-text="" style="--n:${Math.max(1, letters.length)}"><span></span></div>` +
      `<div class="tk-sub">${subHTML}</div>` +
      `<div class="tk-lv">${esc(lv)}</div></div><div class="tk-hint">${esc(t('messages.takeover.hint'))}</div><div class="tk-scan"></div>`;
    document.body.appendChild(el);
    const tk = { el, timers, free: false, stop: () => {} };
    lockKeys(lockMs);
    Sfx.play('glitch');

    // The breach, typed line by line at the top left.
    const log = el.querySelector('.tk-log');
    const shown = lines.map((l, i) => (i === 0 ? `<span class="warn">${esc(l)}</span>` : esc(l)));
    shown.forEach((_, i) => at(90 + i * 120, () => (log.innerHTML = shown.slice(0, i + 1).join('\n') + '<i></i>')));

    // Out: it glitches away, then it's gone (a key or a click after the lock brings this forward).
    let leaving = false;
    tk.out = () => {
      if (leaving) return;
      leaving = true;
      timers.forEach(clearTimeout);
      el.classList.add('out');
      at(500, () => endTakeover(tk));
    };

    // LEVEL UP decrypts from noise and lands; from then on it stays for the reading time.
    const title = el.querySelector('.tk-title');
    const span = title.firstElementChild;
    const t0 = performance.now() + 380;
    const decrypt = () => {
      const p = Math.max(0, Math.min(1, (performance.now() - t0) / 560));
      const fixed = Math.floor(p * letters.length);
      const text = letters.map((ch, i) => (i < fixed || ch === ' ' ? ch : GLYPHS[(Math.random() * GLYPHS.length) | 0])).join('');
      span.textContent = text;
      title.dataset.text = text;
      if (p < 1) return at(40, decrypt);
      title.classList.add('on');
      el.classList.remove('glitch');
      Sfx.play(c.rankUp ? 'rankup' : 'levelup');
      el.querySelector('.tk-band')?.classList.add('on');
      at(160, () => el.querySelector('.tk-sub').classList.add('on'));
      at(300, () => el.querySelector('.tk-lv').classList.add('on'));
      // An aftershock halfway through, then out once it could be read.
      at(readMs / 2, () => el.classList.add('glitch'));
      at(readMs / 2 + 130, () => el.classList.remove('glitch'));
      at(readMs, tk.out);
    };
    at(260, decrypt);
    at(900, () => (tk.stop = confetti(el.querySelector('.tk-confetti'), r.color)));
    // The lock ends: keys and clicks are back, and any of them ends it.
    at(lockMs, () => {
      tk.free = true;
      el.classList.add('free');
      unlockKeys();
    });
    el.addEventListener('mousedown', () => skip());
    return tk;
  }

  function endTakeover(t) {
    t.timers.forEach(clearTimeout);
    t.stop();
    t.el.remove();
    unlockKeys();
    takeover = null;
    sizeNotes();
    // Another level-up or badge waiting plays first; notices (a chat that needs you, the daily bonus) come after the last.
    if (!peek && !pending && !badgesWaiting) nextPeek();
    setTimeout(play, badgesWaiting ? 250 : 600);
    setTimeout(ignite, 700);
  }

  // The next badge waiting, one at a time, each with its own reveal (a key or a click after it lands brings the next),
  // the grandest last; how many are still to come ("2 more") runs across the ones that came together. `cont`: straight on from the one
  // before, the screen staying dark.
  function revealNext(cont) {
    const c = badgesWaiting;
    const order = [...c.badges].sort((a, b) => badgeScore(a) - badgeScore(b));
    const seen = (c.seen || 0) + 1;
    badgesWaiting = order.length > 1 ? { badges: order.slice(1), quiet: c.quiet, seen } : null;
    takeover = showReveal({ badge: order[0], quiet: c.quiet, n: seen, of: seen + order.length - 1, cont });
  }

  // A badge's reveal again, asked for (the bell's "Replay animation", inbox.js, through Swift): the same takeover for
  // that badge and tier, now, even on do not disturb; nothing is awarded, counted or marked seen. Not over another one.
  // Founder asks the inventory for its number first ("#4 of the first 1,000"), as its first reveal showed it.
  async function replayBadge(id, tier) {
    if (!NOTICES || !id || takeover) return;
    const badge = { id: String(id), tier: Math.max(1, Math.floor(Number(tier)) || 1) };
    if (badge.id === 'founder') {
      const r = await window.webkit.messageHandlers.cloud.postMessage({ type: 'social', method: 'GET', path: 'v1/badges' }).catch(() => null);
      const no = r && r.badges && r.badges.find((b) => b.id === 'founder')?.no;
      if (no) badge.no = no;
      if (takeover) return;
    }
    takeover = showReveal({ badge, quiet: false, n: 1, of: 1, cont: false });
    sizeNotes();
  }

  // How grand a badge is, for the order of several (the grandest revealed last): a Service Medal, then gold and up, a
  // hidden one or Founder, then the tier.
  const badgeScore = (b) => (b.id.startsWith('service-') ? 20 : 0) + (window.BadgeArt.grand(b.id, b.tier) ? 10 : 0) + b.tier;

  // A new badge, as CS:GO reveals an item: the screen darkens while the impact's sound builds, light is pulled in to the
  // middle and only the badge's shadow shows there, the screen's edges glowing in its colour and a HUD's corners closing
  // in; on the sound's burst the badge itself appears with a flash, a shockwave and a burst of sparks in its own colours,
  // under turning rays, a shine crossing it; its name and tier rise under it. A gold one and up (a medal, a hidden one)
  // gets more of everything. Several that came together (a sign-in counting what was done before) come one by one,
  // `c.n` of `c.of`: the hint says how many are left, never "2 of 3" (it would read as a badge's tiers).
  function showReveal(c) {
    const Art = window.BadgeArt;
    const main = c.badge;
    const grand = Art.grand(main.id, main.tier);
    const [rc, rs] = Art.glow(main.id, main.tier);
    // Founder tells its number ("#4 of the first 1,000"; badges.ts sends it).
    const tier = main.no ? t('messages.reveal.founder', { no: main.no }) : Art.tierName(main.id, main.tier);
    const kicker = t(main.id.startsWith('service-') ? 'messages.reveal.medal' : main.tier > 1 ? 'messages.reveal.upgraded' : 'messages.reveal.unlocked');
    const left = c.of - c.n;
    // The moment the badge shows: the impact's burst.
    const IMPACT = Sfx.hit('badge-impact');
    const readMs = IMPACT + (grand ? 6000 : 5000);
    const timers = [];
    const at = (ms, f) => timers.push(setTimeout(f, ms));
    const el = document.createElement('div');
    el.id = 'takeover';
    el.className = `tk rv${grand ? ' grand' : ''}${c.cont ? ' cont' : ''}`;
    el.style.setProperty('--rc', rc);
    el.style.setProperty('--rs', rs);
    el.style.setProperty('--build', `${IMPACT}ms`);
    el.innerHTML =
      '<div class="rv-veil"></div><div class="rv-edge"></div><div class="rv-frame"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></div>' +
      '<canvas class="rv-sparks"></canvas><div class="rv-flash"></div>' +
      '<div class="rv-center"><div class="rv-stage"><div class="rv-rays"></div><div class="rv-rays b"></div><div class="rv-glow"></div>' +
      `<div class="rv-ring"></div><div class="rv-ring b"></div><div class="rv-art">${Art.svg(main.id, main.tier, 320)}${Art.gleam(main.id, main.tier, 'rv-shine')}</div></div>` +
      `<div class="rv-kicker">${esc(kicker)}</div><div class="rv-name">${esc(Art.name(main.id))}</div>` +
      (tier ? `<div class="rv-tier">${esc(tier)}</div>` : '') +
      (c.quiet ? `<div class="rv-note">${esc(t('messages.reveal.note'))}</div>` : '') +
      `</div><div class="tk-hint">${esc(left > 0 ? t('messages.reveal.next', { left }) : t('messages.takeover.hint'))}</div>`;
    Hooks.pulse('badge-reveal', { value: main.id, tier: main.tier, n: c.n, of: c.of });
    // Straight on from the one before: under it, already dark, while it fades away on top.
    const prev = c.cont && takeover && takeover.el.isConnected ? takeover.el : null;
    if (prev) document.body.insertBefore(el, prev);
    else document.body.appendChild(el);
    const tk = { el, timers, free: false, stop: () => {} };
    // Keys only wait a moment (one pressed for the badge before can't skip this one); from then on a key or a click
    // before the burst jumps to it, and one after it brings the next.
    lockKeys(KEY_GUARD);
    // About -20 LUFS together, between a mobile game's mix (-16/-18) and a console's (-24): at the recordings' own level
    // (-11.4 LUFS) a badge out of silence startled people (2026-11-15).
    const SOUNDS = [['badge-impact', 0.4], ['badge-shine', 0.32]];
    // The sounds, each started so that its moment falls on IMPACT.
    for (const [name, vol] of SOUNDS) {
      Sfx.preload(name);
      at(Math.max(0, IMPACT - Sfx.hit(name)), () => Sfx.sample(name, vol));
    }
    const light = sparks(el.querySelector('.rv-sparks'), el.querySelector('.rv-art'), rc, rs, grand, IMPACT);
    tk.stop = light.stop;

    let leaving = false;
    tk.out = () => {
      if (leaving) return;
      leaving = true;
      timers.forEach(clearTimeout);
      el.classList.add('out');
      // Another badge waiting: it starts at once under this one, the screen never going back to the dashboard.
      if (badgesWaiting && focused && !Social.dnd()) {
        revealNext(true);
        return setTimeout(() => {
          tk.stop();
          el.remove();
        }, 450);
      }
      at(450, () => endTakeover(tk));
    };
    // The burst: the badge shows, the flash and the shake; the text after. `fast`: a key brought it forward, so the
    // sounds jump to their moments, the sparks burst now and the text is there at once.
    let landed = false;
    const land = (fast) => {
      if (landed) return;
      landed = true;
      el.classList.add('hit');
      const lines = ['.rv-kicker', '.rv-name', '.rv-tier', '.rv-note'];
      if (fast) {
        timers.forEach(clearTimeout);
        timers.length = 0;
        el.classList.add('fast');
        for (const [name, vol] of SOUNDS) Sfx.sample(name, vol, Sfx.hit(name) / 1000);
        light.hit();
        lines.forEach((q) => el.querySelector(q)?.classList.add('on'));
      } else {
        lines.forEach((q, i) => at([220, 340, 460, 700][i], () => el.querySelector(q)?.classList.add('on')));
      }
      at(readMs - IMPACT, tk.out);
      at(fast ? KEY_GUARD : 250, () => {
        tk.free = true;
        el.classList.add('free');
      });
    };
    at(IMPACT, () => land(false));
    tk.skip = () => (landed ? tk.free && tk.out() : land(true));
    el.addEventListener('mousedown', () => skip());
    return tk;
  }

  // The reveal's light: sparks pulled in from all around to the middle until `impact` ms, then a burst out from it
  // (a second one for a grand badge), then embers rising around the badge until the reveal ends (stop).
  function sparks(canvas, art, rc, rs, grand, impactAt) {
    let impact = impactAt; // brought forward by hit()
    const dpr = Math.min(2, devicePixelRatio || 1);
    const g = canvas.getContext('2d');
    const colors = [`rgb(${rc})`, `rgb(${rs})`, `rgb(${rs})`, '#ffffff'];
    const bits = [];
    const start = performance.now();
    let last = start, raf = 0, burst = 0, inward = 0, ember = 0;
    // Its middle on screen, and its radius as laid out (not as scaled while it falls).
    const centre = () => {
      const r = art.getBoundingClientRect();
      return [(r.left + r.width / 2) * dpr, (r.top + r.height / 2) * dpr, (art.offsetWidth / 2) * dpr];
    };
    const spawnBurst = (n, power) => {
      const [x, y, r] = centre();
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = (3 + Math.random() * 13) * power * dpr;
        bits.push({ x: x + Math.cos(a) * r * 0.5, y: y + Math.sin(a) * r * 0.5, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 0.94 + Math.random() * 0.03,
          grav: 0.12 * dpr, life: 0, max: 50 + Math.random() * 70, size: (1 + Math.random() * 2.4) * dpr, c: colors[(Math.random() * colors.length) | 0], streak: true });
      }
    };
    const frame = (now) => {
      if (canvas.width !== Math.round(innerWidth * dpr) || canvas.height !== Math.round(innerHeight * dpr)) {
        canvas.width = Math.round(innerWidth * dpr);
        canvas.height = Math.round(innerHeight * dpr);
      }
      const dt = Math.min(3, (now - last) / 16.7);
      last = now;
      const age = now - start;
      const [cx, cy, cr] = centre();
      // Pulled in: from a ring around the middle, faster as they near it.
      if (age < impact - 60 && age > impact * 0.15) {
        inward += dt * (grand ? 4 : 2.6) * (0.3 + 1.4 * (age / impact));
        for (; inward >= 1; inward--) {
          const a = Math.random() * Math.PI * 2;
          const d = (0.35 + Math.random() * 0.35) * Math.min(canvas.width, canvas.height);
          bits.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, tx: cx, ty: cy, pull: 0, life: 0, max: 60, size: (1 + Math.random() * 1.6) * dpr, c: colors[(Math.random() * colors.length) | 0], streak: true });
        }
      }
      if (burst === 0 && age >= impact) burst = 1, spawnBurst(grand ? 260 : 150, 1);
      if (grand && burst === 1 && age >= impact + 260) burst = 2, spawnBurst(140, 0.7);
      // Embers: slow, from around the badge, upwards, twinkling.
      if (age >= impact) {
        ember += dt * (grand ? 0.9 : 0.5);
        for (; ember >= 1; ember--) {
          const a = Math.random() * Math.PI * 2;
          const d = cr * (0.6 + Math.random() * 0.9);
          bits.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, vx: (Math.random() - 0.5) * 0.5 * dpr, vy: -(0.4 + Math.random() * 1.1) * dpr, drag: 1, grav: 0,
            life: 0, max: 90 + Math.random() * 90, size: (0.8 + Math.random() * 1.8) * dpr, c: colors[(Math.random() * colors.length) | 0], twinkle: Math.random() * 6.28 });
        }
      }
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.globalCompositeOperation = 'lighter';
      for (let i = bits.length - 1; i >= 0; i--) {
        const b = bits[i];
        b.life += dt;
        const px = b.x, py = b.y;
        if (b.tx !== undefined) {
          b.pull += 0.012 * dt;
          b.x += (b.tx - b.x) * Math.min(1, b.pull * b.pull * 3 * dt);
          b.y += (b.ty - b.y) * Math.min(1, b.pull * b.pull * 3 * dt);
          if (Math.hypot(b.tx - b.x, b.ty - b.y) < cr * 0.3 || age >= impact) {
            bits.splice(i, 1);
            continue;
          }
        } else {
          b.vx *= b.drag ** dt;
          b.vy = b.vy * b.drag ** dt + b.grav * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          if (b.life >= b.max) {
            bits.splice(i, 1);
            continue;
          }
        }
        const fade = b.tx !== undefined ? Math.min(1, b.life / 10) : 1 - b.life / b.max;
        const tw = b.twinkle !== undefined ? 0.5 + 0.5 * Math.sin(b.twinkle + b.life * 0.25) : 1;
        g.globalAlpha = Math.max(0, fade * tw);
        if (b.streak) {
          g.strokeStyle = b.c;
          g.lineWidth = b.size;
          g.lineCap = 'round';
          g.beginPath();
          g.moveTo(px, py);
          g.lineTo(b.x + (b.x - px) * 0.6, b.y + (b.y - py) * 0.6);
          g.stroke();
        } else {
          g.fillStyle = b.c;
          g.beginPath();
          g.arc(b.x, b.y, b.size, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return { stop: () => cancelAnimationFrame(raf), hit: () => (impact = Math.min(impact, performance.now() - start)) };
  }

  // Confetti raining from the top of the screen, in the rank's colour and the app's: a few waves, then it falls out
  // until the takeover ends (stop).
  function confetti(canvas, rc) {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const g = canvas.getContext('2d');
    const css = getComputedStyle(document.documentElement), t = (k) => css.getPropertyValue(k).trim();
    const colors = [`rgb(${rc})`, `rgb(${rc})`, t('--accent'), t('--accent-soft'), t('--amber'), '#ffffff', t('--red')];
    const bits = [];
    const spawn = (n) => {
      for (let i = 0; i < n; i++) {
        bits.push({
          x: Math.random() * innerWidth * dpr, y: -(10 + Math.random() * innerHeight * 0.3) * dpr,
          vx: (Math.random() - 0.5) * 2.2 * dpr, vy: (2 + Math.random() * 3) * dpr,
          w: (5 + Math.random() * 6) * dpr, h: (8 + Math.random() * 9) * dpr,
          a: Math.random() * 6.28, va: (Math.random() - 0.5) * 0.3, sway: Math.random() * 6.28,
          c: colors[(Math.random() * colors.length) | 0],
        });
      }
    };
    const waves = [[0, 8], [600, 12], [1700, 16], [3000, 22]]; // when, and one piece per this many pixels of width
    const start = performance.now();
    let last = start, wave = 0, raf = 0;
    const frame = (now) => {
      // The app's panel grows to the whole screen just as this starts: follow its size.
      if (canvas.width !== Math.round(innerWidth * dpr) || canvas.height !== Math.round(innerHeight * dpr)) {
        canvas.width = Math.round(innerWidth * dpr);
        canvas.height = Math.round(innerHeight * dpr);
      }
      const dt = Math.min(3, (now - last) / 16.7);
      last = now;
      while (wave < waves.length && now - start >= waves[wave][0]) spawn(Math.round(innerWidth / waves[wave++][1]));
      g.clearRect(0, 0, canvas.width, canvas.height);
      for (let i = bits.length - 1; i >= 0; i--) {
        const b = bits[i];
        b.vy = Math.min(b.vy + 0.05 * dpr * dt, 7 * dpr);
        b.sway += 0.08 * dt;
        b.x += (b.vx + Math.sin(b.sway) * 0.9 * dpr) * dt;
        b.y += b.vy * dt;
        b.a += b.va * dt;
        if (b.y > canvas.height + 20 * dpr) {
          bits.splice(i, 1);
          continue;
        }
        g.save();
        g.translate(b.x, b.y);
        g.rotate(b.a);
        g.fillStyle = b.c;
        g.fillRect(-b.w / 2, -b.h / 2, b.w, Math.max(1, b.h * Math.abs(Math.cos(b.a * 1.7))));
        g.restore();
      }
      if (bits.length || wave < waves.length) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }

  // ======================= a friend's rare badge =======================
  // A friend's rare badge, with the community feed on: a strip like "is now online", never over a message.
  function rareIn(line) {
    if (!NOTICES || !line || line.kind !== 'badge' || !line.who || !Social.prefs().feed || Social.dnd()) return;
    if (!line.dev && !Social.friend(line.who.id)) return;
    if (peek && !['online', 'xp', 'update', 'updated', 'rare', 'fired'].includes(peek.kind)) return;
    showPeek({ kind: 'rare', line });
  }

  function say(msg) {
    if (typeof window.toast === 'function') return window.toast(msg);
    post({ type: 'log', msg });
  }

  const screenHeld = () => !!(takeover || fire || (window.Attack && Attack.wide && Attack.wide()) || alertOn);
  // The nudge's card (an app without `nudge-chat` only: Windows for now), put up when nothing else holds the screen (a takeover, the
  // flames, DANGER's banner, the alarm): then it waits and comes quietly (no jolt, no buzz, no shake), at most 30 s later.
  function nudgeCard(p, tries = 0) {
    if (screenHeld()) {
      p.quiet = true;
      if (tries < 75) setTimeout(() => nudgeCard(p, tries + 1), 400);
      return;
    }
    if (!p.quiet) {
      Sfx.play('nudge');
      post({ type: 'nudgeShake', with: p.from.id });
    }
    showPeek(p);
  }

  // Which friends' chats are open on screen, told to the API so a friend's nudge only works while you are in their chat (`nudge-chat`,
  // the Mac only for now): the notices page knows (Swift's `showing`: the open tabs and whether the window is really on screen). A
  // little after the last change, only when it changed, and again on every connect (the API forgets it with the connection). One
  // at a time and read when it goes, so an older list can't land after a newer one; a failed one is sent again with the next change.
  let chatsSent = null; // the list the API has (joined), or null: unknown
  let chatsTimer = 0;
  let chatsLine = Promise.resolve();
  function reportChats(force) {
    if (!Social.nudgeChat) return;
    // A connect: whatever the API had is gone, so the next send goes even if the list looks the same (also when another change
    // restarts the wait before it ends).
    if (force) chatsSent = null;
    clearTimeout(chatsTimer);
    chatsTimer = setTimeout(() => {
      chatsLine = chatsLine.then(() => {
        const list = chatSeen ? [...showing].sort().slice(0, 32) : [];
        const key = list.join();
        if (key === chatsSent) return;
        chatsSent = key;
        return Social.chats(list).then((r) => { if (!r || r.error || r.connected === false) chatsSent = null; }, () => { chatsSent = null; });
      });
    }, 300);
  }

  function notice(ev) {
    switch (ev.type) {
      case 'hello':
        reportChats(true);
        return;
      case 'message':
        if (ev.message.mine || showing.has(ev.with)) return;
        Sfx.play('message');
        if (Social.dnd()) return;
        // The friend you're answering wrote again: their newest message shows above your reply, which stays.
        if (peek && peek.kind === 'message' && peek.from && peek.from.id === ev.with && replying()) {
          peek.body = Social.preview(ev.message);
          peek.at = ev.message.at;
          notes.querySelector('.mb-text').textContent = peek.body;
          notes.querySelector('.mb-time').textContent = time(ev.message.at);
          return sizeNotes();
        }
        showPeek({ kind: 'message', from: ev.from || Social.friend(ev.with), body: Social.preview(ev.message), at: ev.message.at });
        return;
      // A friend's nudge (nudge.ts): the buzz plays here, once per computer, while their chat is open on screen; the chat page shakes
      // its window itself. On the Mac (`nudge-chat`) that is the only place: the app tells the API which chats are open and it refuses
      // a nudge otherwise, and one that still arrives when it isn't (the chat closed a moment ago, or another computer of yours took
      // it) is ignored completely: no card, no buzz, no terminal or map shake. Without `nudge-chat` (Windows for now) it is as before:
      // with the keyboard in their chat only the buzz, else the card comes and every terminal on screen or else the map's centre
      // shakes (Swift/main.js "nudgeShake"). Never a focus, a raise or a window opened. A second one within a minute (`floored`,
      // social.js) and the ones under a takeover, the flames, DANGER or the alarm come without buzz.
      case 'nudge': {
        const n = ev.nudge;
        if (!n || n.mine || !n.with || n.floored || Social.dnd()) return;
        if (showing.has(n.with) && chatSeen && (Social.nudgeChat || chatFocused === n.with)) return void (screenHeld() || Sfx.play('nudge'));
        if (!Social.nudgeChat) nudgeCard({ kind: 'nudge', from: n.from || Social.friend(n.with), at: n.at, quiet: false });
        return;
      }
      case 'request':
        Sfx.play('request');
        if (!Social.dnd()) showPeek({ kind: 'request', request: ev.request });
        return;
      case 'friend':
        if (!ev.accepted) return;
        Sfx.play('friend');
        if (!Social.dnd()) showPeek({ kind: 'friend', friend: ev.friend });
        return;
      case 'notification':
        Sfx.play('request');
        if (Social.dnd()) return;
        // A comment on your profile has its own card (not the developer's "NOTICE").
        if (ev.notification.kind === 'profile_comment') return void commentCard(ev.notification);
        showPeek({ kind: 'note', title: ev.notification.title, body: ev.notification.body });
        return;
      // The comment was deleted (or the notification taken back): its card goes with it.
      case 'notification_gone':
        for (let i = queue.length - 1; i >= 0; i--) if (queue[i].kind === 'comment' && queue[i].id === ev.id) queue.splice(i, 1);
        if (peek && peek.kind === 'comment' && peek.id === ev.id) hidePeek();
        return;
      case 'request_gone':
        if (peek && peek.kind === 'request' && peek.request.id === ev.id) hidePeek();
        return;
      case 'note.invite':
        if (!Social.sharing || !ev.note || !ev.note.pending) return;
        Sfx.play('request');
        if (!Social.dnd()) showPeek({ kind: 'noteInvite', note: ev.note, at: Date.now() });
        return;
      case 'note.invite_gone':
        if (peek && peek.kind === 'noteInvite' && peek.note.id === ev.id) hidePeek();
        return;
      case 'env.invite':
        if (!Social.envSharing || !ev.share || !ev.share.pending) return;
        Sfx.play('request');
        if (!Social.dnd()) showPeek({ kind: 'envInvite', share: ev.share, at: Date.now() });
        return;
      case 'env.invite_gone':
        if (peek && peek.kind === 'envInvite' && peek.share.id === ev.id) hidePeek();
        return;
      case 'xp':
        return progress(ev);
      // Who fired at me: the blast came (10 s after the fire; a cancelled lock never sends it), or one was seen (on this or
      // another of your computers), or the friends list came with the ones not seen yet (after a restart).
      case 'attack_landed':
        return attackLanded(ev.attack);
      case 'attack_seen':
        return attackSeen(ev.ids);
      case 'snapshot':
        return restoreHits();
      case 'prefs':
      case 'settings':
        // Switched off: the card goes (the line in the chat stays).
        if (hits.length && Social.prefs().hitCard === false) hits.length = 0, waitingHits = [], showFired();
        return;
      case 'feed':
        return rareIn(ev.line);
      case 'fire_test':
        // Staging only (the dashboard's fire-test.js, through the local API's dev route; to delete with it): a flame's
        // screen edges now, the day's own moment left as it was.
        fireOf = ev.fire === 2 ? { tier: 2, look: 'blue' } : { tier: 1, look: 'orange' };
        firePending = true;
        return ignite();
      case 'badge': {
        // Its reveal waits for the app in front and do not disturb's end, as a level-up; what comes meanwhile joins it.
        if (!Array.isArray(ev.badges) || !ev.badges.length) return;
        const all = new Map((badgesWaiting ? badgesWaiting.badges : []).map((b) => [b.id, b]));
        // Ids and tiers as the reveal needs them (letters, digits and dashes; a whole number), whatever came.
        const came = ev.badges.filter((b) => b && typeof b.id === 'string' && /^[a-z0-9-]{1,64}$/.test(b.id))
          .map((b) => ({ ...b, tier: Math.max(0, Math.trunc(Number(b.tier)) || 0), tiers: Math.max(1, Math.trunc(Number(b.tiers)) || 1) }));
        if (!came.length) return;
        for (const b of came) if (!all.has(b.id) || all.get(b.id).tier < b.tier) all.set(b.id, b);
        badgesWaiting = { badges: [...all.values()], quiet: (!badgesWaiting || badgesWaiting.quiet) && !!ev.quiet, seen: badgesWaiting?.seen || 0 };
        // One the catalog doesn't know yet (a hidden one nobody had, a new one): its name and picture first.
        // Or a tier nobody held before: its picture only goes out once somebody has it, so the kept catalog is stale for the first to reach it.
        if (came.some((b) => !window.BadgeArt.known(b.id) || !window.BadgeArt.revealed(b.id, b.tier))) window.BadgeArt.refresh().then(play);
        else play();
        return;
      }
      case 'status':
        // Do not disturb ended: a level-up or the flames it held play now.
        if (ev.status !== 'dnd') play(), ignite();
        return;
      case 'presence': {
        if (ev.presence === 'offline') return void offlineAt.set(ev.id, Date.now());
        // Only offline -> online counts, not away/busy changes, after ten minutes away at least; not while their chat
        // is open, nor over a message or request on screen.
        const f = Social.friend(ev.id);
        if (!f || ev.was !== 'offline' || Date.now() - (offlineAt.get(ev.id) || 0) < BACK_MS || showing.has(ev.id)) return;
        if (peek && peek.kind !== 'online' && peek.kind !== 'updated' && peek.kind !== 'fired') return;
        if (Social.dnd()) return;
        Sfx.play('online');
        const others = peek && peek.kind === 'online' ? peek.friends.filter((x) => x.id !== f.id) : [];
        showPeek({ kind: 'online', friends: [...others, f], at: Date.now() });
        return;
      }
    }
  }

  // ======================= chat window =======================
  // As Steam's friend chat: one window with a tab on top for each conversation open in it (the open one's tab is its
  // header: their picture, status and name), the conversation in one column below, your lines on the left too, and the
  // box to write in at the bottom. Lines come in blocks: a new one when the other one speaks, after five minutes of quiet
  // or on a new day, each under its writer's picture, status, name and time. A click on a friend's picture or name (a
  // block's, or their open tab's) opens their card in the friends view; hovering them shows a small card, a right-click
  // their menu. The window starts at 740×650, is made larger or smaller (400×400 at the least) from its edges and keeps
  // its size.
  // The conversation is drawn a row at a time: each row (a line, a block's header, a day) is made once and only what
  // changes on it (sent, failed) is touched afterwards, so nothing on screen blinks or jumps when one is sent or arrives;
  // only a new message slides in. A message is known by the app's own id for it (uuid), so a message coming back from
  // the server or from another computer of yours finds its row.
  // An app that gives the panel one friend (__MESSAGES_FRIEND__, a panel per friend) gets that friend's tab alone, and
  // another friend's chat opens in a panel of its own.
  const win = CHAT ? mount('chatwin') : null;
  const q = (sel) => win.querySelector(sel);
  let current = null;
  let isOpen = false;
  let tabs = []; // the conversations open in the window (friend ids), in their tabs' order
  const convs = new Map(); // friend id -> { list, more, loaded, loading, failed, name, text, newKey }
  let meId = null; // the account the kept conversations belong to
  const conv = (id) => {
    if (!convs.has(id)) convs.set(id, { list: [], attacks: [], nudges: [], more: false, loaded: false, loading: null, name: '', text: '', newKey: null });
    return convs.get(id);
  };
  const keyOf = (m) => m.uuid || `id:${m.id}`;
  // What's being written: the message it answers, whether it's code (and in which language).
  const draft = { reply: null, code: false, lang: '' };
  const TEXT_MAX = 2000;
  const CODE_MAX = 7990; // with its ``` fence, 8000

  // The window's size, without the 8 px around it for its glow: Steam's 740×650 the first time, then as it was left
  // (Swift keeps it and gives it as __CHAT_SIZE__; the page keeps it too, for an app that doesn't). 400×400 at the least.
  const MIN_W = 400, MIN_H = 400;
  const SIZE_KEY = 'chatWindowSize';
  let want = (() => {
    let s = window.__CHAT_SIZE__;
    if (!Array.isArray(s)) {
      try {
        s = JSON.parse(localStorage.getItem(SIZE_KEY) || 'null');
      } catch {
        s = null;
      }
    }
    const ok = Array.isArray(s) && s.length === 2 && s.every((v) => Number.isFinite(v) && v > 0);
    return { w: Math.max(MIN_W, ok ? Math.round(s[0]) : 740), h: Math.max(MIN_H, ok ? Math.round(s[1]) : 650) };
  })();

  function tellShowing() {
    const id = isOpen ? current : null;
    // Every open tab's friend: no pop-ups for them (their tab lights up instead); `id`, the one in front, for an app
    // with a panel per friend.
    if (ROLE === 'chat') post({ type: 'showing', id, ids: isOpen ? [...tabs] : [] });
    else showing = new Set(id ? [id] : []);
  }

  function sizeChat(focus) {
    if (ROLE !== 'chat') return;
    const box = win.firstElementChild;
    post(box ? { type: 'layout', w: want.w + 16, h: want.h + 16, focus: !!focus } : { type: 'layout', w: 0, h: 0 });
  }

  // The box's tools, drawn (a smiley, code brackets, an arrow); their names are in the tooltips. A line's tools: reply,
  // copy.
  const ICON_EMOJI = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2"/><path d="M5.4 9.5c.7 1 1.6 1.5 2.6 1.5s1.9-.5 2.6-1.5"/><circle class="f" cx="5.9" cy="6.5" r=".9"/><circle class="f" cx="10.1" cy="6.5" r=".9"/></svg>';
  const ICON_CODE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.2 4.3 1.6 8l3.6 3.7M10.8 4.3 14.4 8l-3.6 3.7M9.2 2.8 6.8 13.2"/></svg>';
  const ICON_SEND = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.6 8h9.6M8.4 4.1 12.3 8l-3.9 3.9"/></svg>';
  const ICON_REPLY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.2 4 2.6 7.5 6.2 11M2.8 7.5h6.4c2.4 0 4.2 1.7 4.2 4.3"/></svg>';
  const ICON_COPY = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.3" y="5.3" width="8" height="8.6" rx="1.4"/><path d="M10.6 3.4V3a1.2 1.2 0 0 0-1.2-1.2H3.9A1.2 1.2 0 0 0 2.7 3v6.5a1.2 1.2 0 0 0 1.2 1.2h.4"/></svg>';
  const GRIPS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

  function frameHTML() {
    return `<div class="mb open chat fc in"><div class="mb-border"></div>` +
      `<div class="fc-tabs"><div class="fc-tablist" role="tablist"></div>` +
      `<button class="fc-more" data-act="tabmore" title="${esc(t('messages.chat.moreTitle'))}" aria-label="${esc(t('messages.chat.moreTitle'))}" hidden>▾</button><span class="fc-fill"></span>` +
      `<button class="fc-x" data-act="closeall" title="${esc(t('messages.chat.closeAllTitle'))}" aria-label="${esc(t('messages.chat.closeWindow'))}">×</button></div>` +
      `<div class="fc-strip"></div><div class="mb-switch"></div><div class="mb-list" role="log"></div>` +
      `<div class="mb-gone" hidden>${esc(t('messages.chat.notFriends'))}</div>` +
      `<div class="fc-compose">` +
      `<div class="mb-reply" hidden><span class="mb-reply-t"><b></b><small></small></span><button class="mb-x" data-act="unreply" title="${esc(t('messages.chat.unreplyTitle'))}">×</button></div>` +
      `<div class="mb-codebar" hidden><span class="mb-codebar-t">${esc(t('messages.chat.codeLabel')).replace(/&amp;/g, '&')}</span><select class="mb-lang" title="${esc(t('messages.chat.langTitle'))}"></select>` +
      `<span class="mb-codebar-k">${esc(t('messages.chat.codeKeys'))}</span><button data-act="astext" title="${esc(t('messages.chat.asTextTitle'))}">${esc(t('messages.chat.asText'))}</button></div>` +
      `<div class="mb-suggest" hidden></div><div class="mb-emoji" hidden></div>` +
      `<div class="fc-input"><div class="fc-box"><textarea rows="1" maxlength="${TEXT_MAX}" spellcheck="false"></textarea>` +
      `<button class="fc-send" data-act="send" title="${esc(t('messages.chat.sendTitle'))}" aria-label="${esc(t('messages.chat.send'))}" disabled>${ICON_SEND}</button></div>` +
      `<div class="fc-well"><button class="mb-tool" data-act="emoji" title="${esc(t('messages.chat.emojiTitle'))}" aria-label="${esc(t('messages.chat.emoji'))}">${ICON_EMOJI}</button>` +
      `<button class="mb-tool" data-act="code" title="${esc(t('messages.chat.codeTitle'))}" aria-label="${esc(t('messages.chat.code'))}">${ICON_CODE}</button>` +
      `<button type="button" class="mb-tool ndg-btn" data-act="nudge" aria-label="${esc(t('messages.chat.nudge'))}" title="${esc(t('messages.chat.nudgeTitle'))}">${GLYPH}</button></div></div></div>` +
      `<div class="mb-menu" hidden></div><div class="mb-toast" hidden></div><div class="fc-card" hidden></div><div class="fc-ask" hidden></div></div>` +
      GRIPS.map((g) => `<i class="fc-grip ${g}" data-grip="${g}"></i>`).join('');
  }

  // ---------- who: a friend, you, or someone no longer a friend ----------
  // You, for your own blocks and your card: your picture (v1/account) and your level (the app's state), asked once a
  // chat opens.
  let you = null;
  // `again`: asked afresh (the window opening again), the old picture and level kept until the answer comes.
  function loadYou(again) {
    if (you && !again) return;
    you = you || { avatar: null, xp: null };
    const cloud = window.webkit.messageHandlers.cloud;
    const ask = (body) => Promise.resolve().then(() => cloud.postMessage(body)).catch(() => null);
    Promise.all([ask({ type: 'social', method: 'GET', path: 'v1/account' }), ask({ type: 'state' })]).then(([a, s]) => {
      if (a && !a.error && a.avatar) you.avatar = a.avatar;
      if (s && s.xp) you.xp = s.xp;
      if (isOpen) paint();
    });
  }

  // Who a block, a tab or a card is about: a friend (their id), you ('me'), or someone who isn't a friend anymore (the
  // name the chat had for them).
  function person(id) {
    if (id === 'me') {
      const m = Social.state()?.me;
      if (!m) return null;
      return { id, me: true, name: m.name, tag: m.tag, short: m.name, presence: m.status || 'online', avatar: you && you.avatar, xp: you && you.xp, admin: m.admin };
    }
    const f = Social.friend(id);
    if (f) return { id, name: f.name, tag: f.tag, nick: f.nick, short: f.nick || f.name, presence: f.presence || 'offline', afk: f.afk, avatar: f.avatar, xp: f.xp, badge: f.badge, admin: f.admin };
    const name = convs.get(id)?.name || t('messages.chat.them');
    return { id, gone: true, name, short: name.replace(/#\d+$/, ''), presence: 'offline' };
  }
  const stateLabel = (p) => Social.presenceLabel(p.presence, p.afk);
  // Their picture (GitHub's, or one of their own), else their initial in their rank's colour, as on the friends list.
  const pic = (p, cls) =>
    `<span class="${cls}" style="--rc:${Xp.rank(p.xp ? p.xp.level : 1).color}">` +
    (p.avatar ? `<img alt="" src="${esc(p.avatar)}" draggable="false">` : `<b>${esc(((p.short || '?').trim().charAt(0) || '?').toUpperCase())}</b>`) +
    '</span>';

  // ---------- times, as Steam writes them ----------
  const clock = (at) => I18N.fmtDate(new Date(at), { hour: 'numeric', minute: '2-digit' });
  const daysAgo = (at) => Math.round((new Date(new Date().toDateString()) - new Date(new Date(at).toDateString())) / 864e5);
  // A block's: "3:45 PM" today, "Yesterday 3:45 PM", the weekday within five days, else the date.
  const stamp = (at) => {
    const n = daysAgo(at);
    if (n <= 0) return clock(at);
    if (n === 1) return t('messages.stamp.yesterday', { time: clock(at) });
    if (n < 5) return t('messages.stamp.at', { day: I18N.fmtDate(new Date(at), { weekday: 'long' }), time: clock(at) });
    return t('messages.stamp.at', { day: I18N.fmtDate(new Date(at), { month: 'short', day: 'numeric', year: 'numeric' }), time: clock(at) });
  };
  // A day's line: "Wednesday, November 12, 2025".
  const dayLine = (at) => I18N.fmtDate(new Date(at), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  // A line's own time, beside it on hover: the clock without AM/PM (it has the indent's 30 px).
  const gutterFmt = new Intl.DateTimeFormat(I18N.locale, { hour: 'numeric', minute: '2-digit' });
  const gutter = (at) => gutterFmt.formatToParts(new Date(at)).filter((x) => x.type !== 'dayPeriod').map((x) => x.value).join('').trim();
  const GROUP_GAP = 5 * 60_000; // a new block after this much quiet
  const QUIET_GAP = 60 * 60_000; // and a dashed line between two blocks of the same day after this much

  // ---------- opening, tabs, closing ----------
  async function open(id) {
    // A panel per friend (an app that gives the page one): another friend's chat opens in a panel of its own.
    if (FRIEND && id && id !== FRIEND) return post({ type: 'openChat', id });
    // The window first, the data after: without the friends list yet (a panel loaded just now), the frame shows at
    // once with placeholders and fills in when the list arrives.
    let waited = false;
    if (!Social.state()) {
      if (id && !isOpen) {
        win.innerHTML = frameHTML();
        win.classList.add('fc-wait');
        tabs = [id];
        current = id;
        isOpen = true;
        waited = true;
        sizeChat(true);
        paintTabs();
        paintList();
      }
      await Social.load();
      win.classList.remove('fc-wait');
      if (waited && !Social.friend(id)) return close();
    }
    const s = Social.state();
    id = id || FRIEND || current || (s && (s.friends.find((f) => Social.unreadOf(f)) || s.friends[0])?.id);
    if (!id || (!Social.friend(id) && !(isOpen && tabs.includes(id)))) return;
    if (!isOpen || !q('.mb.open')) {
      win.innerHTML = frameHTML();
      tabs = [];
      current = null;
    } else if (!waited) win.firstElementChild.classList.remove('in');
    // A new conversation is a new tab at the end, as on Steam.
    if (!tabs.includes(id)) tabs.push(id);
    isOpen = true;
    loadYou(true);
    sizeChat(true);
    await select(id);
  }

  // A conversation to the front: its tab lit, its lines, what was being written to them when it was left.
  async function select(id) {
    if (!isOpen || !tabs.includes(id)) return;
    const ta = q('.fc-input textarea');
    if (current !== id) {
      if (current) {
        const was = conv(current);
        was.text = ta.value;
        // Code mode is kept with the text: otherwise the code comes back as plain text and Enter would send it.
        was.code = draft.code;
        was.lang = draft.lang;
        was.newKey = null;
      }
      clearDraft();
      current = id;
      const back = conv(id);
      ta.value = back.text || '';
      if (back.code) {
        setCode(true, back.text || '');
        if (back.lang) {
          draft.lang = back.lang;
          q('.mb-lang').value = back.lang;
        }
      }
    }
    const unread = Social.friend(id)?.unread || 0;
    // Attacks on you not seen yet count for the marker too.
    const unseen = (Social.friend(id)?.attack?.unseen || 0) + (Social.friend(id)?.nudge?.unread || 0);
    nudged.delete(id);
    hideCard();
    paint(true);
    tellShowing();
    await load(id);
    if (!isOpen || current !== id) return;
    const c = conv(id);
    // "New messages" above the first of the ones that came while it wasn't in front.
    if (unread || unseen) c.newKey = firstUnread(c, unread, unseen);
    paintList({ stick: true });
    if (Social.unreadOf(Social.friend(id))) Social.read(id);
    if (!ta.disabled) setTimeout(() => ta.focus(), 30);
  }

  // The lines between messages (system lines, quieter than people's messages): the attacks, and the nudges (nudge.ts), by
  // time. A nudge's `k` is its row's key (the one you just sent keeps it when the API gives its real id).
  const lineKey = (a) => (a.ndg ? `ndg:${a.k}` : `atk:${a.id}`);
  const lineItems = (c) =>
    [...c.attacks, ...(c.nudges || []).map((n) => ({ ...n, ndg: true, k: n.k || n.id }))].sort((x, y) => new Date(x.at) - new Date(y.at));

  // The key of the first of the `n` newest messages and the `u` newest attacks from them (the line fired at you), the
  // "new messages" marker's place.
  const firstUnread = (c, n, u) => {
    const theirs = timeline(c).filter((x) => !x.mine);
    let left = n + u;
    for (let i = theirs.length - 1; i >= 0; i--) if (--left === 0) return theirs[i].key;
    return null;
  };
  // The conversation in time order, messages and attacks together, as paintList lays it out: { key, mine, at, m | a }.
  // Messages keep their own order; an attack goes before the first message that is later than it.
  function timeline(c) {
    const out = [];
    const atks = lineItems(c);
    let i = 0;
    const flush = (until) => {
      for (; i < atks.length && (until == null || new Date(atks[i].at).getTime() <= until); i++) {
        out.push({ key: lineKey(atks[i]), mine: !!atks[i].mine, at: atks[i].at, a: atks[i] });
      }
    };
    for (const m of c.list) {
      flush(new Date(m.at).getTime());
      out.push({ key: keyOf(m), mine: !!m.mine, at: m.at, m });
    }
    flush(null);
    return out;
  }

  // A tab's ×, ⌘W, Esc or a middle click on the tab: that conversation leaves the window; the last one closes it.
  function closeTab(id) {
    const i = tabs.indexOf(id);
    if (!isOpen || i < 0) return;
    if (tabs.length === 1) return close();
    tabs.splice(i, 1);
    if (id === current) return select(tabs[Math.min(i, tabs.length - 1)]);
    paintTabs();
    tellShowing();
  }

  // The whole window, with all its tabs (its ×, the last tab closed). What was being written stays for next time.
  function close() {
    if (!isOpen) return;
    isOpen = false;
    hideCard();
    if (current) {
      const c = conv(current);
      c.text = q('.fc-input textarea')?.value || '';
      c.code = draft.code;
      c.lang = draft.lang;
      c.newKey = null;
    }
    tellShowing();
    const box = win.firstElementChild;
    if (!box) return sizeChat();
    box.classList.add('out');
    post({ type: 'leaving' });
    setTimeout(() => {
      if (isOpen) return;
      win.innerHTML = '';
      sizeChat();
    }, 190);
  }

  // ---------- the Nudge button and the nudge itself (nudge.ts) ----------
  // Tabs whose friend nudged them while another tab was in front (their subtitle says so until selected), and whether a mouse
  // button is down in the chat (no window moving under a click).
  const nudged = new Set();
  let pointerDown = false;
  if (CHAT) {
    addEventListener('pointerdown', () => (pointerDown = true), true);
    for (const t of ['pointerup', 'pointercancel', 'blur']) addEventListener(t, () => (pointerDown = false), true);
  }
  const NDG_WHY = {
    offline: (n) => t('messages.ndg.offline', { name: n }),
    dnd: (n) => t('messages.ndg.dnd', { name: n }),
    off: (n) => t('messages.ndg.off', { name: n }),
    // Their app is too old to show a nudge (the API's `outdated`): nothing is sent or charged.
    outdated: (n) => t('messages.ndg.outdated', { name: n }),
    // Their app says your chat isn't open on their screen (the API's `away`): a nudge only works while they are in it; nothing is charged.
    away: (n) => t('messages.ndg.away', { name: n }),
    mine_off: () => t('messages.ndg.mine_off'),
    down: () => t('messages.ndg.down'),
    not_friends: () => t('messages.ndg.not_friends'),
    orb: () => { const o = nudgeOrb(); return o ? t('messages.ndg.orb', { price: Social.orbText(o.nudgePrice), balance: Social.orbText(o.balance) }) : t('messages.ndg.orb.plain'); },
  };
  // A nudge costs ORB (nudge_price, set in the admin panel); the app's copy of the economy (Social.orb) says how much, once the API has told it.
  const nudgeOrb = () => {
    const o = window.Social && Social.orb && Social.orb();
    return o && Number.isFinite(o.nudgePrice) && o.nudgePrice > 0 ? o : null;
  };
  const nudgePriceText = () => { const o = nudgeOrb(); return o ? `${Social.orbText(o.nudgePrice)} ORB` : ''; };
  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  // What the button can do now: ready, wait (the minute after a nudge; `left` seconds), streak (three with no answer: ten
  // minutes or until they write), or a reason. Times are the API's clock (Social.now).
  function ndgState(f) {
    const st = Social.state();
    if (!st) return { k: 'down' };
    if (st.me && st.me.nudges === false) return { k: 'mine_off' };
    if (!f.presence || f.presence === 'offline') return { k: 'offline' };
    if (f.presence === 'dnd') return { k: 'dnd' };
    const n = f.nudge || {};
    if (n.off) return { k: 'off' };
    if (n.outdated) return { k: 'outdated' };
    const left = Math.ceil(((n.readyAt || 0) - Social.now()) / 1000);
    if (left > 0) return { k: n.why === 'unanswered' ? 'streak' : 'wait', left };
    // After the limits, as the API decides (nudge.ts), and before the price.
    if (n.away) return { k: 'away' };
    const o = nudgeOrb();
    if (o && Number.isFinite(o.balance) && o.balance < o.nudgePrice) return { k: 'orb' };
    return { k: 'ready' };
  }
  const ndgText = (s, name) =>
    s.k === 'streak' ? t('messages.ndg.streak', { name, time: mmss(s.left) })
      : s.k === 'wait' ? t('messages.ndg.wait', { name, time: mmss(s.left) })
      : NDG_WHY[s.k] ? NDG_WHY[s.k](name) : '';
  let ndgTimer = 0;
  let ndgBusy = false; // a nudge on its way to the API
  function paintNudge() {
    clearTimeout(ndgTimer);
    const b = isOpen && q('.ndg-btn');
    if (!b) return;
    const f = Social.friend(current);
    // Not friends anymore: nothing to nudge (the box says so).
    b.hidden = !f;
    if (!f) return;
    const name = person(current).short;
    const s = ndgState(f);
    const wait = s.k === 'wait' || s.k === 'streak';
    const price = s.k === 'ready' || s.k === 'orb' ? nudgeOrb() : null;
    const html = GLYPH + (price ? `<small class="ndg-p">${esc(Social.orbText(price.nudgePrice))}</small>` : '') + (wait ? `<span class="ndg-cd" aria-hidden="true">${s.k === 'streak' ? `${Math.ceil(s.left / 60)}m` : s.left}</span>` : '');
    if (b.__html !== html) b.innerHTML = b.__html = html;
    b.classList.toggle('wait', wait);
    b.classList.toggle('priced', !!price);
    if (wait) b.style.setProperty('--left', `${Math.max(0, Math.min(100, Math.round((s.left / (s.k === 'streak' ? 600 : 60)) * 100)))}%`);
    const ready = s.k === 'ready';
    if (ready) b.removeAttribute('aria-disabled');
    else b.setAttribute('aria-disabled', 'true');
    b.setAttribute('aria-label', ready ? (nudgePriceText() ? t('messages.ndg.aria.ready.price', { name, price: nudgePriceText() }) : t('messages.ndg.aria.ready', { name }))
      : s.k === 'wait' ? t('messages.ndg.aria.wait', { name, count: s.left })
      : s.k === 'streak' ? t('messages.ndg.aria.streak', { name, count: Math.ceil(s.left / 60) })
      : t('messages.ndg.aria.other', { name, why: ndgText(s, name).replace(/\.$/, '') }));
    b.title = ready ? (nudgePriceText() ? t('messages.ndg.title.ready.price', { name, price: nudgePriceText() }) : t('messages.ndg.title.ready', { name })) : ndgText(s, name);
    if (wait) ndgTimer = setTimeout(paintNudge, 1000);
  }
  // Send one: your line at once, the send sound (nothing shakes for the sender); then the API. False when it didn't go (the reason is in
  // the chat's toast). The API's refusals answer 200 with `sent: false` and `why` (nudge.ts).
  async function nudge() {
    const id = current;
    const f = id && Social.friend(id);
    if (!isOpen || !f) return false;
    const name = person(id).short;
    const s = ndgState(f);
    if (s.k !== 'ready') {
      flash(ndgText(s, name));
      return false;
    }
    // One at a time: a double click (or Return held) sends one and sounds once.
    if (ndgBusy) return false;
    ndgBusy = true;
    const c = conv(id);
    const temp = { id: `tmp${Date.now()}`, k: `tmp${Date.now()}`, temp: true, mine: true, at: new Date().toISOString() };
    c.nudges.push(temp);
    paintList({ stick: true, fresh: new Set([`ndg:${temp.k}`]) });
    Sfx.play('nudgeOut');
    const r = await Social.nudge(id).finally(() => (ndgBusy = false));
    const undo = () => {
      c.nudges = c.nudges.filter((x) => x !== temp);
      if (isOpen && current === id) paintList();
    };
    if (r.error || r.sent === false) {
      undo();
      const fr = Social.friend(id);
      if (fr && (r.why === 'cooldown' || r.why === 'unanswered') && r.readyAt) fr.nudge = { ...(fr.nudge || {}), readyAt: r.readyAt, why: r.why };
      // Their switch, or yours, as the API has it now: the button greys out with it.
      if (fr && r.why === 'off') fr.nudge = { ...(fr.nudge || {}), off: true };
      if (fr && r.why === 'outdated') fr.nudge = { ...(fr.nudge || {}), outdated: true };
      if (fr && r.why === 'away') fr.nudge = { ...(fr.nudge || {}), away: true };
      if (r.why === 'mine_off' && Social.state()?.me) Social.state().me.nudges = false;
      if (r.why === 'orb' && Social.setOrb) Social.setOrb({ nudgePrice: r.price, balance: r.balance });
      const why = r.error ? (r.error === 'not_friends' ? 'not_friends' : 'down') : r.why;
      if (isOpen && current === id) {
        paintNudge();
        const st = fr ? ndgState(fr) : { k: why };
        flash(ndgText(st.k === 'ready' ? { k: why } : st, name) || t('messages.ndg.fail'));
      }
      return false;
    }
    if (Number.isFinite(r.balance) && r.price > 0 && Social.setOrb) Social.setOrb({ nudgePrice: r.price, balance: r.balance });
    // The live echo (the same nudge, from the API) may have come first: then it's the one kept.
    if (c.nudges.some((x) => x !== temp && x.id === r.nudge.id)) undo();
    else Object.assign(temp, { id: r.nudge.id, at: r.nudge.at, settled: true });
    const fr = Social.friend(id);
    if (fr) fr.nudge = { ...(fr.nudge || {}), readyAt: r.readyAt, why: r.why === 'unanswered' ? 'unanswered' : 'cooldown', last: { mine: true, at: r.nudge.at } };
    if (isOpen && current === id) paintNudge();
    return true;
  }

  const holder = (f) => (!f ? t('messages.holder.gone') : draft.code ? t('messages.holder.code') : t('messages.holder.message', { name: f.nick || f.name }));

  function paint(stick) {
    if (!isOpen) return;
    const f = Social.friend(current);
    for (const id of tabs) {
      const t = Social.friend(id);
      if (t) conv(id).name = Social.label(t);
    }
    paintTabs();
    // Removed from friends: the conversation stays on screen, but nothing more goes out.
    q('.mb-gone').hidden = !!f;
    const ta = q('.fc-input textarea');
    ta.disabled = !f;
    ta.placeholder = holder(f);
    growChat(ta);
    // Other friends' unread messages, one click away (their chat opens as a tab).
    const others = (Social.state()?.friends || []).filter((x) => !tabs.includes(x.id) && Social.unreadOf(x));
    const sw = others.length
      ? `<span class="mb-switch-t">${esc(t('messages.switch.label'))}</span>` +
        others.map((x) => `<button data-act="switch" data-id="${esc(x.id)}">${Social.dot(x.presence, x.afk)}${esc(x.nick || x.name)} <i class="cnt hot">${Social.unreadOf(x)}</i></button>`).join('')
      : '';
    const switcher = q('.mb-switch');
    if (switcher.__html !== sw) switcher.innerHTML = switcher.__html = sw;
    paintList({ stick });
    paintNudge();
  }

  // The tabs: as many as fit, the open one always among them; the rest behind ▾, whose arrow lights up when one of them
  // has news.
  const TAB_W = 189, MORE_W = 42;
  function tabHTML(id) {
    const p = person(id);
    const on = id === current;
    const f = Social.friend(id);
    const unread = !on && f && Social.unreadOf(f);
    const hasNudge = !on && nudged.has(id);
    const mark = p.admin ? Social.adminMark(p, 'tab') : '';
    const line = p.gone ? t('messages.tab.gone') : hasNudge ? t('messages.tab.nudged') : `${stateLabel(p)}${p.xp && !mark ? t('messages.tab.lv', { level: p.xp.level }) : ''}`;
    return `<div class="fc-tab${on ? ' on' : ''}${unread ? ' unread' : ''}${hasNudge ? ' ndg' : ''}" role="tab" aria-selected="${on}" data-st="${esc(p.presence)}" data-act="tab" data-tab="${esc(id)}" data-who="${esc(id)}">` +
      `<span class="fc-tav" data-act="who">${pic(p, 'fc-pic')}<i class="fc-bar"></i></span>` +
      `<span class="fc-tl"><b data-act="who">${esc(p.short)}</b><small>${mark}${esc(line)}</small></span>` +
      `<button class="fc-tx" data-act="tabclose" title="${esc(t('messages.tab.closeTitle'))}" aria-label="${esc(t('messages.tab.close'))}">×</button></div>`;
  }

  function paintTabs() {
    const host = win && q('.fc-tablist');
    if (!host || !isOpen) return;
    const strip = q('.fc-tabs');
    const room = strip.clientWidth - 6 - q('.fc-x').offsetWidth - 28;
    let shown = tabs;
    if (tabs.length * TAB_W > room) {
      const fit = Math.max(1, Math.floor((room - MORE_W) / TAB_W));
      shown = tabs.slice(0, fit);
      if (!shown.includes(current)) shown = [...shown.slice(0, fit - 1), current];
    }
    const html = shown.map(tabHTML).join('');
    if (host.__html !== html) host.innerHTML = host.__html = html;
    const hidden = tabs.filter((id) => !shown.includes(id));
    const more = q('.fc-more');
    more.hidden = !hidden.length;
    more.classList.toggle('unread', hidden.some((id) => Social.unreadOf(Social.friend(id))));
    more.__hidden = hidden;
  }

  function moreMenu(btn) {
    const menu = q('.mb-menu');
    const hidden = btn.__hidden || [];
    if (!hidden.length) return;
    menu.innerHTML = hidden
      .map((id) => {
        const p = person(id);
        const f = Social.friend(id);
        return `<button data-act="tabpick" data-tab="${esc(id)}">${Social.dot(p.presence, p.afk)} ${esc(p.short)}${f && Social.unreadOf(f) ? ` <i class="cnt hot">${Social.unreadOf(f)}</i>` : ''}</button>`;
      })
      .join('');
    placeMenu(menu, btn.getBoundingClientRect().left, btn.getBoundingClientRect().bottom + 2);
  }

  // ---------- a message's text: code blocks, `inline code`, quoted lines ----------
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const LANGS = ['bash', 'c', 'cpp', 'csharp', 'css', 'diff', 'go', 'java', 'javascript', 'json', 'kotlin', 'markdown', 'php', 'python', 'ruby', 'rust', 'sql', 'swift', 'typescript', 'xml', 'yaml'];
  const LANG_NAMES = { cpp: 'C++', csharp: 'C#', javascript: 'JavaScript', typescript: 'TypeScript', xml: 'HTML / XML', bash: 'Shell', json: 'JSON', sql: 'SQL', css: 'CSS', php: 'PHP', yaml: 'YAML', go: 'Go', c: 'C', diff: 'diff' };
  const langName = (l) => LANG_NAMES[l] || (l ? l[0].toUpperCase() + l.slice(1) : '');
  const hl = () => window.hljs;
  // The language of some code: telltale lines first (short snippets fool a statistical guess), then highlight.js's guess
  // when it's sure enough. Nothing rather than a wrong name.
  const TELLS = [
    ['go', /^\s*package \w+|\w+ := |^\s*func \(\w+ \*?\w+\) /m],
    ['swift', /^\s*(import (Foundation|SwiftUI|AppKit|UIKit|Combine)\b|guard let |@MainActor|@State |func \w+\(.*\)\s*(->|async|throws))/m],
    ['python', /^\s*(def \w+\(|from [\w.]+ import |import \w+$|elif |print\()/m],
    ['rust', /^\s*(fn \w+|let mut |impl |use \w+::|pub fn )/m],
    ['typescript', /^\s*(interface \w+|type \w+ = |.*: (string|number|boolean)\b[;,)=])/m],
    ['javascript', /^\s*(const |let |var |function |import .* from |export |module\.exports|.*=> )/m],
    ['java', /^\s*(public (static )?(class|void)|System\.out\.)/m],
    ['kotlin', /^\s*(fun \w+|val \w+ =)/m],
    ['php', /<\?php/],
    ['cpp', /^\s*#include\s*<\w+(\.h)?>|std::/m],
    ['sql', /^\s*(select .+ from |insert into |update \w+ set |create table |delete from )/im],
    ['xml', /^\s*<(\w+|!doctype)[^>]*>/im],
    ['bash', /^\s*(\$ |sudo |npm |npx |git |cd |ls |echo |brew |curl |docker |export \w+=)/m],
    ['yaml', /^[\w-]+:( |$)[^{]*\n[\w-]+:( |$)/m],
  ];
  const guessLang = (code) => {
    const t = code.trim();
    if (!t || t.length > 20000) return '';
    if (/^[[{]/.test(t)) {
      try {
        JSON.parse(t);
        return 'json';
      } catch {}
    }
    const tell = TELLS.find(([, re]) => re.test(t));
    if (tell) return tell[0];
    if (!hl()) return '';
    const r = hl().highlightAuto(t, LANGS);
    return r.relevance >= 6 ? r.language || '' : '';
  };
  // Pasted text that is code: most of its lines look like code, not like sentences.
  const looksLikeCode = (t) => {
    const lines = t.replace(/\s+$/, '').split('\n').filter((l) => l.trim());
    if (lines.length < 2) return false;
    const codey = lines.filter((l) => /[{}();=<>[\]]|^\s{2,}\S|^\t|^\s*(def|class|import|from|function|const|let|var|return|if|for|while|#include|public|private|fn|func|package|select|insert|update|echo|export)\b/i.test(l)).length;
    return codey / lines.length >= 0.5;
  };

  function codeBlock(code, lang) {
    const known = lang && hl() && hl().getLanguage(lang) ? lang : '';
    const shown = known || guessLang(code);
    const box = el('div', 'mb-code');
    box.__code = code;
    const head = el('div', 'mb-code-h');
    head.append(el('span', '', langName(shown) || t('messages.code')));
    const copy = el('button', 'mb-copy', t('common.copy'));
    copy.dataset.act = 'copy';
    copy.title = t('messages.copyCode');
    head.append(copy);
    const pre = el('pre');
    const codeEl = el('code', 'hljs');
    // highlight.js gives the code back escaped, in coloured spans.
    if (shown && hl()) codeEl.innerHTML = hl().highlight(code, { language: shown, ignoreIllegals: true }).value;
    else codeEl.textContent = code;
    pre.append(codeEl);
    box.append(head, pre);
    const lines = code.split('\n').length;
    if (lines > 15) {
      box.classList.add('long');
      const more = el('button', 'mb-code-more', t('messages.showAll', { lines }));
      more.dataset.act = 'expand';
      box.append(more);
    }
    return box;
  }

  function inline(parent, text) {
    const parts = text.split(/(`[^`\n]+`)/);
    for (const p of parts) {
      if (!p) continue;
      if (p.length > 2 && p[0] === '`' && p[p.length - 1] === '`') parent.append(el('code', 'mb-ic', p.slice(1, -1)));
      else parent.append(document.createTextNode(p));
    }
  }

  function textPart(parent, text) {
    const lines = text.split('\n');
    let quote = null;
    lines.forEach((line, i) => {
      if (/^> /.test(line)) {
        if (!quote) parent.append((quote = el('div', 'mb-q')));
        else quote.append(document.createTextNode('\n'));
        inline(quote, line.slice(2));
        return;
      }
      quote = null;
      inline(parent, line);
      if (i < lines.length - 1) parent.append(document.createTextNode('\n'));
    });
  }

  function renderBody(parent, text) {
    const re = /```([A-Za-z0-9_+#.-]*)[ \t]*\n?([\s\S]*?)```/g;
    let at = 0;
    let m;
    while ((m = re.exec(text))) {
      const before = text.slice(at, m.index).replace(/\n$/, '');
      if (before) textPart(parent, before);
      parent.append(codeBlock(m[2].replace(/\n$/, ''), m[1].toLowerCase()));
      at = re.lastIndex;
      if (text[at] === '\n') at++;
    }
    const rest = text.slice(at);
    if (rest) textPart(parent, rest);
  }

  // One to three emoji and nothing else: shown big, as Steam, WhatsApp and Discord do.
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const onlyEmoji = (t) => {
    const s = (t || '').replace(/\s+/g, '');
    if (!s || !seg || s.length > 40) return false;
    const g = [...seg.segment(s)].map((x) => x.segment);
    return g.length <= 3 && g.every((x) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(x));
  };

  // What a message is, in one line: for the reply strip and the quote above a reply.
  const preview = (m) => {
    const body = m.body || '';
    const code = /```([A-Za-z0-9_+#.-]*)/.exec(body);
    const text = body.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/^> .*$/gm, '').replace(/\s+/g, ' ').trim();
    if (code && !text) return `</> ${langName(code[1].toLowerCase()) || t('messages.code')}`;
    return (text || (code ? `</> ${t('messages.code')}` : '')).slice(0, 100);
  };

  // ---------- the list ----------
  const noteFor = (error) => (error === 'not_friends' ? t('messages.note.not_friends') : error === 'too_long' ? t('messages.note.too_long') : t('messages.note.retry'));
  const canRetry = (m) => m.state === 'failed' && m.error !== 'not_friends' && m.error !== 'too_long';

  // A block's header: its writer's picture with their status on its edge, their name in their status's colour, the
  // time. The picture and the name open their card (yours: your profile).
  function headRow(m, p) {
    const who = m.mine ? 'me' : current;
    const h = el('div', `fc-gh${m.mine ? ' mine' : ''}`);
    h.dataset.st = p.presence;
    h.innerHTML =
      `<span class="fc-avw" data-act="who" data-who="${esc(who)}">${pic(p, 'fc-pic')}<i class="fc-bar"></i></span>` +
      `<span class="fc-name" data-act="who" data-who="${esc(who)}">${esc(p.short)}</span>${Social.adminMark(p, 'only')}` +
      `<time class="fc-time" title="${esc(I18N.fmtDate(new Date(m.at), { dateStyle: 'medium', timeStyle: 'short' }))}">${esc(stamp(m.at))}</time>`;
    return h;
  }
  const headSig = (m, p) => `${m.mine ? 1 : 0}|${p.short}|${p.presence}|${p.avatar || ''}|${p.xp ? p.xp.level : ''}|${p.admin ? 1 : 0}|${stamp(m.at)}`;

  function dayRow(at) {
    const d = el('div', 'fc-day');
    d.append(el('i'), el('span', '', dayLine(at)), el('i'));
    return d;
  }

  // A line. Its content is made once; `stateRow` changes its classes and its note in place.
  function messageRow(m) {
    const row = el('div', `mb-msg${m.mine ? ' mine' : ''}`);
    const b = el('div', 'b');
    if (m.reply) {
      const who = m.reply.who === 'me' ? t('messages.you') : Social.friend(current)?.nick || Social.friend(current)?.name || t('messages.chat.them');
      const qb = el('button', 'mb-quote');
      qb.dataset.act = 'jump';
      qb.dataset.key = m.reply.uuid;
      qb.title = t('messages.showThat');
      qb.append(el('b', '', who), el('span', '', m.reply.text || '…'));
      b.append(qb);
    }
    if (Social.sealed(m)) {
      // Sealed end to end before that was retired, and nobody opened it on a Mac that still has its key.
      row.classList.add('locked');
      b.append(el('span', 'mb-lockmsg', t('messages.sealed')));
    } else {
      renderBody(b, m.body || '');
      if (!m.reply && onlyEmoji(m.body)) row.classList.add('jumbo');
    }
    row.append(b, el('span', 'fc-at'), el('div', 'fc-note'));
    return row;
  }

  function stateRow(row, m) {
    row.classList.toggle('sending', m.state === 'sending');
    row.classList.toggle('failed', m.state === 'failed');
    row.classList.toggle('canreply', !m.state && !Social.sealed(m));
    const b = row.firstElementChild;
    if (canRetry(m)) {
      b.dataset.act = 'retry';
      b.dataset.key = keyOf(m);
    } else {
      delete b.dataset.act;
      delete b.dataset.key;
    }
    const at = row.querySelector('.fc-at');
    const g = gutter(m.at);
    if (at.textContent !== g) at.textContent = g;
    const note = row.querySelector('.fc-note');
    const n = m.state === 'failed' ? noteFor(m.error) : '';
    if (note.textContent !== n) note.textContent = n;
  }

  // What a row shows: a different one (opened now, edited by the server's answer) means a new row.
  const contentOf = (m) => `${m.mine ? 1 : 0}|${Social.sealed(m) ? 1 : 0}|${m.body}|${m.reply ? `${m.reply.uuid}|${m.reply.who}|${m.reply.text}` : ''}`;

  // The attack's line and the nudge's line are one component (.fc-ndg, MSN's system line): an icon, "kerem fired a rocket at you" /
  // "You fired a rocket at kerem", and the time. Only the icon and the verb differ; no outcome and no price (the ORB capsule shows it).
  function sysRow(kind, a, name) {
    const mine = !!a.mine;
    const atk = kind === 'atk';
    const html = I18N.html(`messages.sys.${atk ? 'atk' : 'ndg'}${mine ? '.mine' : ''}`, { name });
    const plain = document.createElement('div');
    plain.innerHTML = html;
    const say = plain.textContent;
    const row = el('div', `fc-ndg${atk ? ' atk' : ''}${mine ? ' mine' : ''}`);
    row.setAttribute('role', 'note');
    row.setAttribute('aria-label', `${say}, ${fullTime(a.at)}`);
    row.innerHTML = `<span class="fc-ndg-i">${atk ? '<i class="rk" aria-hidden="true">\u{1F680}</i>' : GLYPH}</span><span class="fc-ndg-t">${html}</span>` +
      `<time datetime="${new Date(a.at).toISOString()}" title="${esc(I18N.fmtDate(new Date(a.at), { dateStyle: 'medium', timeStyle: 'short' }))}">${esc(clock(a.at))}</time>`;
    return row;
  }
  const atkRow = (a, name) => sysRow('atk', a, name);
  const ndgRow = (n, name) => sysRow('ndg', n, name);
  // Under the newest line fired at you: your shield and Fire back (attack.js draws both; it keeps their clock).
  function atkAct(id) {
    const row = el('div', 'fc-atk-act');
    const f = Social.friend(id);
    row.innerHTML = `${Attack.shield()}${f ? Attack.button(f, false) : ''}`;
    return row;
  }

  /**
   * Draws the conversation: rows already on screen stay, new ones go in, gone ones go out. `stick` keeps the newest in
   * view; `fresh` names the messages that just arrived (they slide in).
   */
  // Three message blocks drawn as grey shapes (picture, name, lines of different lengths) while a conversation loads.
  function skeleton() {
    const d = el('div', 'fc-skel');
    d.setAttribute('aria-hidden', 'true');
    d.innerHTML = [[92, 64, 38], [70, 52], [84, 72, 58, 30]]
      .map(([name, ...lines]) => `<div class="fc-sk"><i class="fc-sk-av"></i><div><i class="fc-sk-name" style="width:${name}px"></i>` +
        lines.map((w) => `<i class="fc-sk-line" style="width:${w}%"></i>`).join('') + '</div></div>')
      .join('');
    return d;
  }

  function paintList({ stick = false, fresh = null } = {}) {
    const list = q('.mb-list');
    if (!list) return;
    const c = conv(current);
    if (list.__for !== current) {
      list.textContent = '';
      list.__for = current;
      list.__rows = new Map();
    }
    const rows = list.__rows;
    const near = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    const items = [];
    if (c.more) items.push({ key: 'more', make: () => Object.assign(el('button', 'mb-more', t('messages.earlier')), { title: t('messages.earlierTitle') }), sig: 'more' });
    // Nothing written yet: the line says so, under any attack's line there is (it can be the first thing in the chat).
    const empty = () => {
      const name = Social.friend(current)?.name || '';
      return { key: 'empty', make: () => el('div', 'mb-empty', t('messages.empty', { name })), sig: name };
    };
    if (c.loaded && !c.list.length && !c.attacks.length && !c.nudges.length) items.push(empty());
    // Not here yet: placeholder blocks in the shape of the real ones, or a line saying why nothing came.
    if (!c.loaded && !c.list.length) {
      if (c.failed) items.push({ key: 'failed', make: () => el('div', 'mb-empty', t('messages.loadFailed')), sig: 'failed' });
      else items.push({ key: 'skel', make: skeleton, sig: 'skel' });
    }
    const them = person(current);
    const me = person('me') || { short: t('messages.me.short'), presence: 'online' };
    let day = '';
    let prev = null;
    // Fired attacks go in among the messages by time: a line of their own that ends the block (the next message starts a
    // new one with its header), the day line and the "new messages" marker as for a message.
    const atks = lineItems(c);
    let ai = 0;
    const lastIn = atks.filter((x) => !x.mine && !x.ndg).pop();
    const atkItem = (a) => {
      const ts = new Date(a.at).getTime();
      const d = new Date(a.at).toDateString();
      if (d !== day) {
        day = d;
        items.push({ key: `day:${d}`, make: () => dayRow(a.at), sig: dayLine(a.at) });
      }
      if (c.newKey && c.newKey === lineKey(a)) items.push({ key: 'new', make: () => el('div', 'fc-new', t('messages.newMessages')), sig: 'new' });
      const name = them.short;
      if (a.ndg) {
        items.push({ key: lineKey(a), make: () => ndgRow(a, name), sig: `${a.mine ? 1 : 0}|${name}|${ts}`, ndg: a });
        prev = null;
        return;
      }
      items.push({ key: `atk:${a.id}`, make: () => atkRow(a, name), sig: `${a.mine ? 1 : 0}|${name}|${ts}`, atk: a });
      // Under the newest one fired at you, while your shield runs: the shield and Fire back.
      if (lastIn === a && window.Attack && Attack.shieldLeft && Attack.shieldLeft() > 0) {
        items.push({ key: `act:${a.id}`, make: () => atkAct(current), sig: `act|${current}` });
      }
      prev = null;
    };
    const flushAtks = (until) => {
      for (; ai < atks.length && (until == null || new Date(atks[ai].at).getTime() <= until); ai++) atkItem(atks[ai]);
    };
    for (const m of c.list) {
      const at = new Date(m.at).getTime();
      flushAtks(at);
      const d = new Date(m.at).toDateString();
      let block = !prev || !!prev.mine !== !!m.mine || at - new Date(prev.at).getTime() > GROUP_GAP;
      if (d !== day) {
        day = d;
        block = true;
        items.push({ key: `day:${d}`, make: () => dayRow(m.at), sig: dayLine(m.at) });
      } else if (prev && at - new Date(prev.at).getTime() >= QUIET_GAP) {
        items.push({ key: `gap:${keyOf(m)}`, make: () => el('div', 'fc-gap'), sig: 'gap' });
      }
      if (c.newKey && keyOf(m) === c.newKey) {
        block = true;
        items.push({ key: 'new', make: () => el('div', 'fc-new', t('messages.newMessages')), sig: 'new' });
      }
      if (block) {
        const p = m.mine ? me : them;
        items.push({ key: `h:${keyOf(m)}`, make: () => headRow(m, p), sig: headSig(m, p) });
      }
      items.push({ key: keyOf(m), make: () => messageRow(m), sig: contentOf(m), m });
      prev = m;
    }
    flushAtks(null);
    if (c.loaded && !c.list.length && (c.attacks.length || c.nudges.length)) items.push(empty());
    const want2 = new Set(items.map((i) => i.key));
    for (const [k, n] of rows) {
      if (want2.has(k)) continue;
      n.remove();
      rows.delete(k);
    }
    let before = null;
    for (const it of items) {
      let n = rows.get(it.key);
      if (!n || n.__sig !== it.sig) {
        const made = it.make();
        made.__sig = it.sig;
        made.dataset.key = it.key;
        if (it.key === 'more') made.dataset.act = 'more';
        if (n) n.replaceWith(made);
        else if ((it.m || it.atk || it.ndg) && fresh && fresh.has(it.key)) {
          made.classList.add('new');
          // An attack's or a nudge's line (one component) has two: the slide, then its mark's jolt or, with Reduce Motion, its
          // ring; it keeps `new` until that is over.
          const done = (e) => {
            if ((it.atk || it.ndg) && !(it.ndg && it.mine) && e.animationName !== 'ndg-jolt' && e.animationName !== 'ndg-ring') return;
            made.classList.remove('new');
            made.removeEventListener('animationend', done);
          };
          made.addEventListener('animationend', done);
        }
        rows.set(it.key, made);
        n = made;
      }
      if (it.m) stateRow(n, it.m);
      const at = before ? before.nextSibling : list.firstChild;
      if (at !== n) list.insertBefore(n, at);
      before = n;
    }
    if (stick || near) list.scrollTop = list.scrollHeight;
  }

  async function load(id) {
    const c = conv(id);
    if (c.loaded) return;
    c.failed = false;
    c.loading = c.loading || Social.history(id);
    const r = await c.loading;
    c.loading = null;
    if (r.error) {
      c.failed = true;
      return;
    }
    const pending = c.list.filter((m) => m.state);
    c.list = [...r.messages, ...pending.filter((p) => !r.messages.some((m) => keyOf(m) === keyOf(p)))];
    c.more = r.more;
    // The fired attacks between you in this page's span (an older API sends none).
    c.attacks = Array.isArray(r.attacks) ? r.attacks : [];
    // The nudges in the same span (an older API sends none); one just sent and not in the history yet stays.
    const theirNudges = Array.isArray(r.nudges) ? r.nudges : [];
    c.nudges = [...theirNudges, ...(c.nudges || []).filter((n) => !theirNudges.some((x) => x.id === n.id))];
    c.loaded = true;
  }

  async function loadMore() {
    const c = conv(current);
    const first = c.list.find((m) => typeof m.id === 'number');
    if (!first) return false;
    const list = q('.mb-list');
    const from = list.scrollHeight - list.scrollTop;
    const r = await Social.history(current, first.id);
    if (r.error) return false;
    const have = new Set(c.list.map(keyOf));
    c.list = [...r.messages.filter((m) => !have.has(keyOf(m))), ...c.list];
    c.more = r.more;
    if (Array.isArray(r.attacks)) {
      const known = new Set(c.attacks.map((a) => a.id));
      c.attacks = [...r.attacks.filter((a) => !known.has(a.id)), ...c.attacks];
    }
    if (Array.isArray(r.nudges)) {
      const known = new Set(c.nudges.map((n) => n.id));
      c.nudges = [...r.nudges.filter((n) => !known.has(n.id)), ...c.nudges];
    }
    paintList();
    list.scrollTop = list.scrollHeight - from;
    return true;
  }

  // A quote was clicked: its message, brought into view for a moment (earlier pages loaded if it's further back).
  async function jump(key) {
    const list = q('.mb-list');
    for (let i = 0; i < 6; i++) {
      const row = list.__rows && list.__rows.get(key);
      if (row) {
        row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        row.classList.remove('flash');
        void row.offsetWidth;
        row.classList.add('flash');
        return;
      }
      if (!conv(current).more || !(await loadMore())) break;
    }
    flash(t('messages.jump.far'));
  }

  // ---------- writing ----------
  // The box grows with what's written, from 42 px to 120 (code to 220), as Steam's.
  function growChat(ta) {
    ta.style.height = '42px';
    ta.style.height = Math.min(draft.code ? 220 : 120, Math.max(42, ta.scrollHeight)) + 'px';
    const btn = q('.fc-send');
    if (btn) btn.disabled = !ta.value.trim() || ta.disabled;
  }

  function setReply(m) {
    const f = Social.friend(current);
    draft.reply = { uuid: keyOf(m), mine: !!m.mine, text: preview(m) };
    const strip = q('.mb-reply');
    strip.querySelector('b').textContent = m.mine ? t('messages.reply.self') : t('messages.reply.to', { name: f ? f.nick || f.name : t('messages.chat.them') });
    strip.querySelector('small').textContent = draft.reply.text || '…';
    strip.hidden = false;
    q('.fc-input textarea').focus();
  }

  function clearReply() {
    draft.reply = null;
    const strip = win && q('.mb-reply');
    if (strip) strip.hidden = true;
  }

  function setCode(on, text) {
    draft.code = on;
    const ta = q('.fc-input textarea');
    const bar = q('.mb-codebar');
    if (!ta || !bar) return;
    win.firstElementChild.classList.toggle('coding', on);
    ta.maxLength = on ? CODE_MAX : TEXT_MAX;
    if (text != null) ta.value = text;
    if (on) {
      const sel = q('.mb-lang');
      if (!sel.options.length) {
        sel.innerHTML = `<option value="">${esc(t('messages.lang.guess'))}</option>` + LANGS.map((l) => `<option value="${l}">${esc(langName(l))}</option>`).join('');
      }
      draft.lang = text ? guessLang(text) : draft.lang;
      sel.value = draft.lang;
    } else draft.lang = '';
    bar.hidden = !on;
    q('[data-act=code]').classList.toggle('on', on);
    ta.placeholder = holder(Social.friend(current));
    growChat(ta);
    ta.focus();
  }

  function clearDraft() {
    if (!win || !q('.fc-input')) return;
    clearReply();
    if (draft.code) setCode(false);
    hideEmoji();
    hideSuggest();
  }

  function send() {
    const ta = q('.fc-input textarea');
    if (!ta || !current || ta.disabled) return;
    let text = ta.value;
    if (!text.trim()) return;
    // `/nudge` alone in the box is the Nudge button (not in code mode); the box clears only if it went.
    if (!draft.code && /^\/nudge$/i.test(text.trim())) {
      nudge().then((went) => {
        // Cleared only if it went and the box still says just that (nothing typed meanwhile).
        if (!went || !/^\/nudge$/i.test(ta.value.trim())) return;
        ta.value = '';
        growChat(ta);
        hideSuggest();
      });
      return;
    }
    if (draft.code) {
      const code = text.replace(/\s+$/, '').replace(/^\n+/, '');
      text = '```' + (draft.lang || guessLang(code)) + '\n' + code + '\n```';
    } else text = text.trim();
    const out = draft.reply ? { ...draft.reply } : null;
    const temp = {
      uuid: Social.uuid(), mine: true, body: text, at: new Date().toISOString(), state: 'sending',
      reply: out && { uuid: out.uuid, who: out.mine ? 'me' : 'them', text: out.text }, out,
    };
    ta.value = '';
    clearReply();
    if (draft.code) setCode(false);
    hideSuggest();
    growChat(ta);
    const c = conv(current);
    // Answered: the "new messages" line has done its job.
    c.newKey = null;
    c.list.push(temp);
    paintList({ stick: true, fresh: new Set([keyOf(temp)]) });
    Sfx.play('send');
    deliver(temp, current);
  }

  async function deliver(temp, to) {
    temp.state = 'sending';
    if (isOpen && current === to) paintList();
    const r = await Social.send(to, temp.body, { uuid: temp.uuid, reply: temp.out });
    const c = conv(to);
    if (r.error) {
      temp.state = 'failed';
      temp.error = r.error;
    } else {
      // The live echo of this message may already be in the list (the same uuid): keep this one.
      c.list = c.list.filter((m) => m === temp || keyOf(m) !== keyOf(r.message));
      Object.assign(temp, r.message, { state: null, error: null });
    }
    if (isOpen && current === to) paintList();
  }

  // Messages that failed while offline go out again once that's over.
  function retryFailed() {
    for (const [id, c] of convs) for (const m of c.list) if (m.state === 'failed' && m.error === 'offline') deliver(m, id);
  }

  // ---------- emoji: the picker, and :name: while typing ----------
  const RECENT_KEY = 'msgEmojiRecent';
  const recent = () => {
    try {
      return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    } catch {
      return [];
    }
  };
  const remember = (e) => {
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...recent().filter((x) => x !== e)].slice(0, 24)));
    } catch {}
  };
  const EMO = () => (window.EMOJI ? window.EMOJI.list : []);

  function insertAtCaret(text, from, to) {
    const ta = q('.fc-input textarea');
    const s = from ?? ta.selectionStart, e = to ?? ta.selectionEnd;
    ta.setRangeText(text, s, e, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
  }

  function pickEmoji(e) {
    remember(e);
    insertAtCaret(e);
  }

  function emojiCells(list) {
    return list.map((x) => `<button class="mb-e" data-act="pick" data-e="${esc(x[1])}" title="${esc(x[2])}">${x[1]}</button>`).join('');
  }

  function showEmoji() {
    const box = q('.mb-emoji');
    if (!box || !window.EMOJI) return;
    hideSuggest();
    const groups = window.EMOJI.groups;
    const firsts = groups.map((_, i) => EMO().find((x) => x[0] === i)?.[1] || '·');
    const rec = recent();
    box.innerHTML =
      `<div class="mb-e-top"><input class="mb-e-find" type="text" spellcheck="false" placeholder="${esc(t('messages.emoji.find'))}">` +
      `<button class="mb-x" data-act="emojiclose" title="${esc(t('messages.emoji.closeTitle'))}">×</button></div>` +
      `<div class="mb-e-tabs">${rec.length ? `<button data-act="etab" data-g="r" title="${esc(t('messages.emoji.recentTitle'))}">🕘</button>` : ''}${firsts.map((f, i) => `<button data-act="etab" data-g="${i}" title="${esc(groups[i])}">${f}</button>`).join('')}</div>` +
      '<div class="mb-e-grid">' +
      (rec.length ? `<div class="mb-e-h" data-g="r">${esc(t('messages.emoji.recent'))}</div><div class="mb-e-cells">${rec.map((e) => `<button class="mb-e" data-act="pick" data-e="${esc(e)}">${e}</button>`).join('')}</div>` : '') +
      groups.map((g, i) => `<div class="mb-e-h" data-g="${i}">${esc(g)}</div><div class="mb-e-cells">${emojiCells(EMO().filter((x) => x[0] === i))}</div>`).join('') +
      '</div>';
    box.hidden = false;
    q('[data-act=emoji]').classList.add('on');
    box.querySelector('.mb-e-find').focus();
  }

  function hideEmoji() {
    const box = win && q('.mb-emoji');
    if (!box || box.hidden) return false;
    box.hidden = true;
    box.innerHTML = '';
    q('[data-act=emoji]')?.classList.remove('on');
    return true;
  }

  const matches = (x, words) => {
    const hay = `${x[2]} ${x[3]} ${x[4]}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  };

  function findEmoji(text) {
    const box = q('.mb-emoji');
    const grid = box.querySelector('.mb-e-grid');
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return showEmoji();
    const hits = EMO().filter((x) => matches(x, words)).slice(0, 160);
    grid.innerHTML = hits.length ? `<div class="mb-e-cells">${emojiCells(hits)}</div>` : `<div class="mb-e-none">${esc(t('messages.emoji.none'))}</div>`;
  }

  // `:fi` → the emoji whose short name or name starts with it, the best first.
  let suggested = [];
  let suggestAt = 0;
  function suggest() {
    const ta = q('.fc-input textarea');
    const box = q('.mb-suggest');
    if (!ta || !box || draft.code) return hideSuggest();
    const before = ta.value.slice(0, ta.selectionStart);
    const m = /(^|\s):([a-z0-9_+-]{2,})$/i.exec(before);
    if (!m) return hideSuggest();
    const w = m[2].toLowerCase();
    // An exact short name first, then names starting with it, the shortest (the closest) first.
    const score = (x) => {
      const codes = x[4].split(' ').filter(Boolean);
      const best = (words) => Math.min(...words.filter((p) => p.startsWith(w)).map((p) => p.length), 99);
      if (codes.includes(w)) return 0;
      const c = best(codes);
      if (c < 99) return 100 + c;
      const n = best(x[2].toLowerCase().split(/\s+/));
      if (n < 99) return 200 + n;
      const k = best(x[3].toLowerCase().split(/\s+/));
      return k < 99 ? 300 + k : 999;
    };
    suggested = EMO().map((x) => [score(x), x]).filter((s) => s[0] < 999).sort((a, b) => a[0] - b[0]).slice(0, 6).map((s) => s[1]);
    if (!suggested.length) return hideSuggest();
    suggestAt = Math.min(suggestAt, suggested.length - 1);
    box.__from = before.length - m[2].length - 1;
    box.innerHTML = suggested
      .map((x, i) => `<button class="${i === suggestAt ? 'on' : ''}" data-act="sugg" data-i="${i}"><span>${x[1]}</span>${esc(x[4].split(' ')[0] || x[2])}</button>`)
      .join('') + `<small>${esc(t('messages.emoji.pick'))}</small>`;
    box.hidden = false;
  }

  function hideSuggest() {
    const box = win && q('.mb-suggest');
    suggested = [];
    suggestAt = 0;
    if (!box || box.hidden) return false;
    box.hidden = true;
    return true;
  }

  function takeSuggest(i) {
    const x = suggested[i];
    const box = q('.mb-suggest');
    if (!x || !box) return;
    const ta = q('.fc-input textarea');
    remember(x[1]);
    insertAtCaret(x[1] + ' ', box.__from, ta.selectionStart);
    hideSuggest();
  }

  // ---------- menus: a message's, a friend's (their picture, name or tab), the hidden tabs' ----------
  function placeMenu(menu, x, y) {
    menu.hidden = false;
    const box = win.firstElementChild.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(x - box.left, box.width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(4, Math.min(y - box.top, box.height - menu.offsetHeight - 8))}px`;
  }

  function showMenu(x, y, row) {
    const menu = q('.mb-menu');
    const m = conv(current).list.find((v) => keyOf(v) === row.dataset.key);
    if (!menu || !m) return;
    const code = row.querySelector('.mb-code');
    menu.innerHTML =
      (row.classList.contains('canreply') ? `<button data-act="mreply">${esc(t('messages.menu.reply'))}</button>` : '') +
      (m.body && !Social.sealed(m) ? `<button data-act="mcopy">${esc(t('messages.menu.copyText'))}</button>` : '') +
      (code ? `<button data-act="mcode">${esc(t('messages.menu.copyCode'))}</button>` : '');
    if (!menu.innerHTML) return;
    menu.__key = row.dataset.key;
    placeMenu(menu, x, y);
  }

  // A friend's menu, as on their row in the friends list: message, profile, nickname, copy name#tag, remove (after a
  // yes); a tab's also closes it. Yours: your profile.
  function personMenu(x, y, id) {
    const menu = q('.mb-menu');
    const p = person(id);
    if (!menu || !p) return;
    const shut = tabs.includes(id) ? `<button data-act="tabclose" data-tab="${esc(id)}">${esc(t('messages.menu.closeChat'))}</button>` : '';
    if (p.me) menu.innerHTML = `<div class="fc-mt">${esc(p.short)}</div><button data-act="pprofile" data-who="me">${esc(t('messages.menu.viewYours'))}</button>`;
    else if (p.gone) menu.innerHTML = `<div class="fc-mt">${esc(p.short)}</div>${shut}`;
    else {
      menu.innerHTML =
        `<div class="fc-mt">${esc(p.short)}</div>` +
        `<button data-act="pchat" data-who="${esc(id)}">${esc(t('messages.menu.send'))}</button><button data-act="pprofile" data-who="${esc(id)}">${esc(t('messages.menu.view'))}</button>` +
        `<button data-act="pnick" data-who="${esc(id)}">${esc(p.nick ? t('messages.menu.nick.change') : t('messages.menu.nick.add'))}</button>` +
        (p.nick ? `<button data-act="punnick" data-who="${esc(id)}">${esc(t('messages.menu.nick.remove'))}</button>` : '') +
        `<button data-act="pcopy" data-who="${esc(id)}">${esc(t('messages.menu.copyTag'))}</button>${shut}<hr>` +
        `<button class="danger" data-act="premove" data-who="${esc(id)}">${esc(t('messages.menu.remove'))}</button>`;
    }
    menu.__key = null;
    placeMenu(menu, x, y);
  }

  function hideMenu() {
    const menu = win && q('.mb-menu');
    if (!menu || menu.hidden) return false;
    menu.hidden = true;
    return true;
  }

  // Their card in the friends view (the dashboard comes to the front); yours, your profile.
  function openProfileOf(id) {
    hideCard();
    hideMenu();
    if (id === 'me') return post({ type: 'openProfile' });
    if (Social.friend(id)) post({ type: 'openFriend', id });
  }

  // ---------- a friend's small card on hover, as Steam's ----------
  let cardTimer = 0;
  let hoverEl = null;
  function cardHTML(p) {
    const x = p.xp;
    const level = x ? x.level : 1;
    const r = Xp.rank(level);
    // Their active time unless they keep it to themselves (as their card in the friends view); yours, today and in all.
    const acts = p.me
      ? x ? [[t('messages.card.today'), Xp.dur(x.today || 0)], [t('messages.card.total'), Xp.hours(x.total || 0)]] : []
      : x && x.total != null ? [[t('messages.card.last24'), x.last24 == null ? '—' : Xp.dur(x.last24)], [t('messages.card.week'), t('messages.card.days', { n: x.week })], [t('messages.card.total'), Xp.hours(x.total)]] : null;
    const b = p.badge && p.badge.tier && window.BadgeArt ? p.badge : null;
    const tag = p.tag != null ? Social.handle(p) : '';
    return `<div class="fc-card-in" data-st="${esc(p.presence)}" style="--rc:${r.color}">` +
      `<div class="fc-card-top"><span class="fc-card-av">${pic(p, 'fc-pic')}<i class="fc-bar"></i></span>` +
      `<span class="fc-card-who"><b>${esc(p.short)}</b>${tag && (p.nick || p.me) ? `<em>${esc(tag)}</em>` : tag ? `<em>#${esc(String(p.tag).padStart(4, '0'))}</em>` : ''}` +
      `<span class="fc-card-st">${esc(stateLabel(p))}</span></span></div>` +
      `<div class="fc-card-act">${acts === null ? `<span class="fc-card-none">${esc(t('messages.card.private'))}</span>` : acts.map(([k, v]) => `<span><small>${k}</small><b>${esc(v)}</b></span>`).join('')}</div>` +
      '<div class="fc-card-foot">' +
      (b ? `<span class="fc-card-badge">${BadgeArt.svg(b.id, b.tier, 34)}</span><span class="fc-card-bt"><b>${esc(BadgeArt.name(b.id))}</b><small>${esc(BadgeArt.tierName(b.id, b.tier) || t('messages.card.displayed'))}</small></span>` : '<span class="fc-card-bt"></span>') +
      `<span class="fc-card-rank"><small>${esc(r.name)}</small><b class="fc-card-lv" title="${esc(t('messages.card.level', { level }))}">${level}</b></span></div>` +
      `<div class="fc-card-hint">${esc(p.me ? t('messages.card.hint.me') : t('messages.card.hint.them'))}</div></div>`;
  }

  function showCard(t) {
    const card = q('.fc-card');
    const p = person(t.dataset.who);
    if (!card || !p || p.gone || !t.isConnected) return;
    card.innerHTML = cardHTML(p);
    card.className = 'fc-card';
    card.hidden = false;
    const box = win.firstElementChild.getBoundingClientRect();
    const r = t.getBoundingClientRect();
    const w = card.offsetWidth, h = card.offsetHeight;
    const M = 11;
    let left, top;
    if (t.closest('.fc-tab')) {
      // Under the tab.
      left = Math.max(8, Math.min(r.left - box.left, box.width - w - 8));
      top = r.bottom - box.top + M;
      card.classList.add('up');
      card.style.setProperty('--ax', `${Math.max(14, Math.min(r.left - box.left + 22 - left, w - 22))}px`);
    } else {
      // Beside the picture or the name: on its right, else its left.
      left = r.right - box.left + M;
      card.classList.add('side');
      if (left + w > box.width - 8) {
        left = r.left - box.left - M - w;
        card.classList.replace('side', 'sideR');
      }
      if (left < 8) {
        left = Math.max(8, Math.min(r.left - box.left, box.width - w - 8));
        card.classList.remove('side', 'sideR');
      }
      top = Math.max(8, Math.min(r.top - box.top - 18, box.height - h - 8));
      card.style.setProperty('--ay', `${Math.max(12, Math.min(r.top - box.top + r.height / 2 - top, h - 12))}px`);
    }
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }

  function hideCard() {
    clearTimeout(cardTimer);
    hoverEl = null;
    const card = win && q('.fc-card');
    if (card) card.hidden = true;
  }

  // ---------- a line's tools on hover: reply, copy (and copy its code) ----------
  const tools = CHAT ? el('div', 'fc-tools') : null;
  function toolsFor(row) {
    const m = conv(current).list.find((v) => keyOf(v) === row.dataset.key);
    if (!m) return tools.remove();
    tools.innerHTML =
      (row.classList.contains('canreply') ? `<button data-act="reply" title="${esc(t('messages.tool.reply'))}" aria-label="${esc(t('messages.tool.reply'))}">${ICON_REPLY}</button>` : '') +
      (m.body && !Social.sealed(m) ? `<button data-act="lcopy" title="${esc(t('messages.tool.copy'))}" aria-label="${esc(t('messages.tool.copy'))}">${ICON_COPY}</button>` : '') +
      (row.querySelector('.mb-code') ? `<button data-act="lcode" title="${esc(t('messages.tool.copyCode'))}" aria-label="${esc(t('messages.tool.copyCode'))}">${ICON_CODE}</button>` : '');
    if (!tools.innerHTML) return tools.remove();
    row.append(tools);
  }

  // ---------- small windows over the chat: removing a friend, a nickname ----------
  function ask(html, onAnswer) {
    const box = q('.fc-ask');
    box.innerHTML = `<div class="fc-ask-in">${html}</div>`;
    box.hidden = false;
    box.__answer = onAnswer;
    (box.querySelector('input') || box.querySelector('[data-ans=no]'))?.focus();
  }
  function hideAsk() {
    const box = win && q('.fc-ask');
    if (!box || box.hidden) return false;
    box.hidden = true;
    box.innerHTML = '';
    return true;
  }

  // The same words as the friends list's.
  function askRemove(id) {
    const f = Social.friend(id);
    if (!f) return;
    ask(
      `<b>${esc(t('messages.remove.title', { name: Social.handle(f) }))}</b><p>${esc(t('messages.remove.text'))}</p>` +
        `<div class="fc-ask-btns"><button data-ans="no">${esc(t('messages.cancel'))}</button><button class="danger" data-ans="yes">${esc(t('messages.removeBtn'))}</button></div>`,
      async (ans, btn) => {
        if (ans !== 'yes') return hideAsk();
        btn.disabled = true;
        const r = await Social.unfriend(id);
        hideAsk();
        if (r.error) return flash(r.error === 'offline' ? t('messages.remove.offline') : t('messages.remove.fail'));
        Sfx.play('decline');
        flash(t('messages.remove.done', { name: Social.handle(f) }));
      },
    );
  }

  function askNick(id) {
    const f = Social.friend(id);
    if (!f) return;
    ask(
      `<b>${esc(t(f.nick ? 'messages.nick.change' : 'messages.nick.add', { name: Social.handle(f) }))}</b>` +
        `<p>${esc(t('messages.nick.text'))}</p>` +
        `<input class="fc-ask-input" maxlength="32" spellcheck="false" autocomplete="off" placeholder="${esc(t('messages.nick.placeholder'))}">` +
        `<div class="fc-ask-btns"><button data-ans="no">${esc(t('messages.cancel'))}</button><button class="go" data-ans="yes">${esc(t('messages.save'))}</button></div>`,
      async (ans) => {
        if (ans !== 'yes') return hideAsk();
        const nick = q('.fc-ask-input').value.trim();
        hideAsk();
        if (nick === (f.nick || '')) return;
        const r = await Social.setNick(id, nick);
        if (r.error) return flash(r.error === 'offline' ? t('messages.remove.offline') : t('messages.nick.fail'));
        flash(nick ? t('messages.nick.set', { name: Social.handle(f), nick }) : t('messages.nick.removed', { name: Social.handle(f) }));
      },
    );
    q('.fc-ask-input').value = f.nick || '';
    q('.fc-ask-input').select();
  }

  // A word in the chat for a moment (copied, …).
  let flashTimer = 0;
  function flash(text) {
    const t = q('.mb-toast');
    if (!t) return;
    t.textContent = text;
    t.hidden = false;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (t.hidden = true), 1600);
  }

  function copied(btn) {
    if (!btn) return;
    btn.textContent = `${t('common.copied')} ✓`;
    btn.classList.add('done');
    setTimeout(() => {
      btn.textContent = t('common.copy');
      btn.classList.remove('done');
    }, 1500);
  }

  const msgOf = (key) => conv(current).list.find((x) => keyOf(x) === key);
  function copyCode(row) {
    const codes = row ? [...row.querySelectorAll('.mb-code')].map((b) => b.__code) : [];
    if (codes.length) post({ type: 'copyText', text: codes.join('\n\n') });
    flash(t('messages.codeCopied'));
  }

  function chatEvent(ev) {
    switch (ev.type) {
      // A nickname set or taken off: the tabs and the blocks follow.
      case 'nickname':
        if (isOpen && (tabs.includes(ev.id) || ev.id === current)) paint();
        break;
      case 'message': {
        const c = convs.get(ev.with);
        const m = ev.message;
        let fresh = null;
        if (c && c.loaded) {
          const had = c.list.find((x) => keyOf(x) === keyOf(m) || (m.id && x.id === m.id));
          // Your own message on its way: its send fills it in. Otherwise the server's copy is the one.
          if (had) {
            if (!had.state) Object.assign(had, m);
          } else {
            c.list.push(m);
            fresh = new Set([keyOf(m)]);
          }
        }
        if (!isOpen) return;
        if (current === ev.with) {
          paintList({ fresh });
          if (!m.mine) {
            Sfx.play('message');
            Social.read(ev.with);
          }
        } else {
          // Another tab's friend wrote: their tab lights up (no pop-up for them), with the message's sound.
          if (!m.mine && tabs.includes(ev.with)) Sfx.play('message');
          paint();
        }
        return;
      }
      // A fired attack's line, live (the API sends it 10 s after the fire; a cancelled lock never does): it slides in, and in the
      // chat in front it is seen at once. Another tab lights up.
      case 'attack_landed': {
        const a = ev.attack;
        if (!a || !a.with) return;
        const c = convs.get(a.with);
        let fresh = null;
        if (c && c.loaded && !c.attacks.some((x) => x.id === a.id)) {
          c.attacks.push({ id: a.id, mine: !!a.mine, at: a.at, ...(a.mine && a.price != null ? { price: a.price } : {}) });
          fresh = new Set([`atk:${a.id}`]);
        }
        const me = Social.state()?.me;
        if (me && a.shieldUntil && !(me.shieldUntil >= a.shieldUntil)) me.shieldUntil = a.shieldUntil;
        if (!isOpen) return;
        if (current === a.with) {
          paintList({ fresh });
          if (!a.mine) Social.read(a.with);
        } else paint();
        return;
      }
      // A friend's nudge, live (nudge.ts), or yours from another of your computers: its line slides in (read at once in the chat
      // in front). Theirs shakes that chat window (native "shake" with `key`: only when it is on screen, keyboard focus or not on the
      // Mac, and nothing holds the screen) unless a pointer is down in it or it is a second one within a minute (`floored`); another
      // tab's friend: that tab jolts, and on the Mac (`nudge-chat`) the window shakes as well (Windows: the notices' card came).
      // The buzz is the notices page's. Reduce Motion: nothing moves, the line's mark and the tab swell a ring instead (CSS).
      case 'nudge': {
        const n = ev.nudge;
        if (!n || !n.with) return;
        const c = convs.get(n.with);
        let fresh = null;
        if (c && c.loaded && !c.nudges.some((x) => x.id === n.id)) {
          const temp = n.mine && c.nudges.find((x) => x.temp && !x.settled);
          if (temp) Object.assign(temp, { id: n.id, at: n.at, settled: true });
          else c.nudges.push({ id: n.id, mine: !!n.mine, at: n.at });
          fresh = new Set([`ndg:${temp ? temp.k : n.id}`]);
        }
        if (!isOpen) return;
        if (current === n.with) {
          paintList({ fresh, stick: true });
          paintNudge();
          if (!n.mine) {
            Social.read(n.with);
            if (!n.floored && !pointerDown && !reducedMotion() && !Social.dnd()) post({ type: 'shake', amp: 1, key: true });
          }
        } else {
          if (!n.mine && tabs.includes(n.with)) {
            nudged.add(n.with);
            paint();
            const tab = q(`.fc-tab[data-tab="${CSS.escape(n.with)}"]`);
            if (tab && !n.floored) {
              tab.classList.add('jolt');
              setTimeout(() => tab.classList.remove('jolt'), 1500);
            }
            // On the Mac (`nudge-chat`) an open tab is their chat on screen, so the whole window shakes too (the notices page buzzes);
            // without it (Windows for now) the card came instead.
            if (Social.nudgeChat && !n.floored && !pointerDown && !reducedMotion() && !Social.dnd()) post({ type: 'shake', amp: 1, key: true });
          } else paint();
        }
        return;
      }
      case 'attack_seen':
      case 'prefs':
        if (isOpen) paint();
        return;
      case 'unsealed':
        // Older encrypted messages of this conversation opened (a Mac that still had their keys): asked for again.
        if (convs.has(ev.with)) conv(ev.with).loaded = false;
        if (isOpen && current === ev.with) load(current).then(() => isOpen && current === ev.with && paintList());
        return;
      case 'hello': {
        // Signed out, or into another account, while the window waited hidden: nothing kept belongs to who's here now.
        const who = Social.state()?.me?.id || null;
        if (who !== meId) {
          if (meId) {
            if (isOpen) close();
            convs.clear();
            you = null;
          }
          meId = who;
        }
        retryFailed();
        // Back from a drop: anything missed is in a fresh copy of each conversation kept here (the window stays loaded
        // while hidden); the one in front now, the others when they're opened, shown from what's kept meanwhile.
        for (const c of convs.values()) c.loaded = false;
        if (isOpen && current && Social.friend(current)) load(current).then(() => isOpen && paintList());
        if (isOpen) paint();
        return;
      }
      case 'snapshot':
        // Whose window this is, from the first friends list it gets (a hello compares against it later).
        if (!meId) meId = Social.state()?.me?.id || null;
        if (isOpen) paint();
        return;
      default:
        if (isOpen) paint();
    }
  }

  // ---------- resizing from the edges (the page asks Swift, as when dragging) ----------
  function startResize(e, edge) {
    e.preventDefault();
    hideCard();
    hideMenu();
    const sx = e.screenX, sy = e.screenY;
    const w0 = want.w, h0 = want.h;
    const maxW = Math.max(MIN_W, (screen.availWidth || 4000) - 16), maxH = Math.max(MIN_H, (screen.availHeight || 4000) - 16);
    let movedX = 0, movedY = 0; // how far the top-left corner has moved, for the left and top edges
    win.classList.add('resizing');
    win.dataset.grip = edge;
    // The mouse reports far more often than the screen draws: keep the newest size and send it once per frame, size
    // and corner in one message, so Swift moves the window a single time.
    let tick = 0, pend = null;
    const flush = () => {
      tick = 0;
      if (!pend) return;
      const { w, h, shiftX, shiftY } = pend;
      pend = null;
      const dx = shiftX - movedX, dy = shiftY - movedY;
      movedX = shiftX;
      movedY = shiftY;
      if (w === want.w && h === want.h && !dx && !dy) return;
      want = { w, h };
      post({ type: 'layout', w: w + 16, h: h + 16, dx, dy, live: true });
    };
    const move = (ev) => {
      const dx = ev.screenX - sx, dy = ev.screenY - sy;
      let w = w0, h = h0;
      if (edge.includes('e')) w = w0 + dx;
      if (edge.includes('w')) w = w0 - dx;
      if (edge.includes('s')) h = h0 + dy;
      if (edge.includes('n')) h = h0 - dy;
      w = Math.round(Math.max(MIN_W, Math.min(maxW, w)));
      h = Math.round(Math.max(MIN_H, Math.min(maxH, h)));
      const shiftX = edge.includes('w') ? w0 - w : 0;
      const shiftY = edge.includes('n') ? h0 - h : 0;
      pend = { w, h, shiftX, shiftY };
      if (!tick) tick = requestAnimationFrame(flush);
    };
    const up = () => {
      if (tick) cancelAnimationFrame(tick);
      flush();
      removeEventListener('mousemove', move);
      removeEventListener('mouseup', up);
      win.classList.remove('resizing');
      delete win.dataset.grip;
      post({ type: 'dragEnd' });
      try {
        localStorage.setItem(SIZE_KEY, JSON.stringify([want.w, want.h]));
      } catch {}
      paintTabs();
    };
    addEventListener('mousemove', move);
    addEventListener('mouseup', up);
  }

  if (CHAT) {
    // Dragging by the tabs' strip (a tab too, once the mouse moves), like a window: Swift moves the panel.
    let dragged = false;
    win.addEventListener('mousedown', (e) => {
      if (!e.target.closest('.mb-menu')) hideMenu();
      hideCard();
      const grip = e.target.closest('[data-grip]');
      if (grip && e.button === 0) return startResize(e, grip.dataset.grip);
      const head = e.target.closest('.fc-tabs, .fc-strip');
      if (!head || e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      const x0 = e.screenX, y0 = e.screenY;
      let x = x0, y = y0;
      let moving = !e.target.closest('.fc-tab');
      if (moving) win.classList.add('dragging');
      const move = (ev) => {
        if (!moving) {
          if (Math.abs(ev.screenX - x0) + Math.abs(ev.screenY - y0) < 4) return;
          moving = true;
          win.classList.add('dragging');
        }
        const dx = ev.screenX - x, dy = ev.screenY - y;
        x = ev.screenX;
        y = ev.screenY;
        if (dx || dy) post({ type: 'drag', dx, dy });
      };
      const up = () => {
        removeEventListener('mousemove', move);
        removeEventListener('mouseup', up);
        win.classList.remove('dragging');
        if (!moving) return;
        post({ type: 'dragEnd' });
        // A tab dragged isn't a tab clicked.
        dragged = true;
        setTimeout(() => (dragged = false), 0);
      };
      addEventListener('mousemove', move);
      addEventListener('mouseup', up);
    });
    // Hovering someone (a block's picture or name, a tab) for a moment: their small card.
    win.addEventListener('mouseover', (e) => {
      const row = e.target.closest('.mb-msg');
      if (row && tools.parentElement !== row && !win.classList.contains('dragging')) toolsFor(row);
      const t = e.target.closest('[data-who]');
      if (t === hoverEl) return;
      clearTimeout(cardTimer);
      q('.fc-card') && (q('.fc-card').hidden = true);
      hoverEl = t;
      if (t && !win.classList.contains('dragging') && !win.classList.contains('resizing')) cardTimer = setTimeout(() => hoverEl === t && showCard(t), 250);
    });
    win.addEventListener('mouseout', (e) => {
      if (!e.relatedTarget || !win.contains(e.relatedTarget)) {
        hideCard();
        tools.remove();
      } else if (!e.relatedTarget.closest('.mb-msg')) tools.remove();
    });
    win.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      hideCard();
      const who = e.target.closest('[data-who]');
      if (who) return personMenu(e.clientX, e.clientY, who.dataset.who);
      const row = e.target.closest('.mb-msg');
      if (row) showMenu(e.clientX, e.clientY, row);
    });
    // A middle click on a tab closes it, as on Steam.
    win.addEventListener('auxclick', (e) => {
      const tab = e.button === 1 && e.target.closest('.fc-tab');
      if (tab) closeTab(tab.dataset.tab);
    });
    win.addEventListener('click', (e) => {
      const ans = e.target.closest('[data-ans]');
      if (ans && q('.fc-ask').__answer) return q('.fc-ask').__answer(ans.dataset.ans, ans);
      if (e.target.matches('.fc-ask')) return hideAsk();
      const el2 = e.target.closest('[data-act]');
      if (!el2 || dragged) return;
      const act = el2.dataset.act;
      const ta = q('.fc-input textarea');
      switch (act) {
        case 'close':
          return close();
        case 'closeall':
          return close();
        case 'tab':
          return select(el2.dataset.tab);
        case 'tabpick':
          hideMenu();
          return select(el2.dataset.tab);
        case 'tabclose':
          hideMenu();
          return closeTab(el2.dataset.tab || el2.closest('[data-tab]')?.dataset.tab);
        case 'tabmore':
          return moreMenu(el2);
        // Fire back, under the attack's line: the dashboard fires.
        case 'fire':
          return fireBack(el2);
        case 'who': {
          // On a tab in the back, the click only brings that conversation forward.
          const tab = el2.closest('.fc-tab');
          if (tab && tab.dataset.tab !== current) return select(tab.dataset.tab);
          return openProfileOf(el2.closest('[data-who]').dataset.who);
        }
        case 'switch':
          return open(el2.dataset.id);
        case 'more':
          return loadMore();
        case 'send':
          return send();
        case 'retry': {
          const m = msgOf(el2.dataset.key);
          if (m) deliver(m, current);
          return;
        }
        case 'reply': {
          const row = el2.closest('.mb-msg');
          const m = row && msgOf(row.dataset.key);
          return m && setReply(m);
        }
        case 'lcopy': {
          const row = el2.closest('.mb-msg');
          const m = row && msgOf(row.dataset.key);
          if (m) post({ type: 'copyText', text: m.body });
          return flash(t('common.copied'));
        }
        case 'lcode':
          return copyCode(el2.closest('.mb-msg'));
        case 'unreply':
          return clearReply();
        case 'jump':
          return jump(el2.dataset.key);
        case 'copy': {
          const box = el2.closest('.mb-code');
          if (!box) return;
          post({ type: 'copyText', text: box.__code });
          return copied(el2);
        }
        case 'expand':
          el2.closest('.mb-code')?.classList.remove('long');
          return el2.remove();
        case 'code':
          return setCode(!draft.code, draft.code ? null : ta.value.trim() ? ta.value : null);
        case 'astext':
          return setCode(false);
        case 'nudge':
          return void nudge();
        case 'emoji':
          return hideEmoji() || showEmoji();
        case 'emojiclose':
          hideEmoji();
          return ta.focus();
        case 'pick':
          return pickEmoji(el2.dataset.e);
        case 'etab': {
          const h = q(`.mb-e-h[data-g="${el2.dataset.g}"]`);
          if (!h) {
            q('.mb-e-find').value = '';
            showEmoji();
            q(`.mb-e-h[data-g="${el2.dataset.g}"]`)?.scrollIntoView({ block: 'start' });
          } else h.scrollIntoView({ block: 'start' });
          return;
        }
        case 'sugg':
          return takeSuggest(Number(el2.dataset.i));
        case 'mreply': {
          const m = msgOf(q('.mb-menu').__key);
          hideMenu();
          return m && setReply(m);
        }
        case 'mcopy': {
          const m = msgOf(q('.mb-menu').__key);
          hideMenu();
          if (m) post({ type: 'copyText', text: m.body });
          return flash(t('common.copied'));
        }
        case 'mcode': {
          const row = q(`.mb-msg[data-key="${CSS.escape(q('.mb-menu').__key)}"]`);
          hideMenu();
          return copyCode(row);
        }
        // A friend's menu.
        case 'pchat': {
          hideMenu();
          const id = el2.dataset.who;
          return tabs.includes(id) ? select(id) : open(id);
        }
        case 'pprofile':
          return openProfileOf(el2.dataset.who);
        case 'pnick':
          hideMenu();
          return askNick(el2.dataset.who);
        case 'punnick': {
          hideMenu();
          const f = Social.friend(el2.dataset.who);
          if (!f) return;
          return Social.setNick(f.id, '').then((r) => flash(r.error ? t('messages.nick.removeFail') : t('messages.nick.removed', { name: Social.handle(f) })));
        }
        case 'pcopy': {
          hideMenu();
          const f = Social.friend(el2.dataset.who);
          if (f) post({ type: 'copyText', text: Social.handle(f) });
          return f && flash(t('messages.copiedTag', { name: Social.handle(f) }));
        }
        case 'premove':
          hideMenu();
          return askRemove(el2.dataset.who);
      }
    });
    win.addEventListener('input', (e) => {
      if (e.target.matches('.mb-e-find')) return findEmoji(e.target.value);
      if (!e.target.matches('.fc-input textarea')) return;
      growChat(e.target);
      suggest();
    });
    win.addEventListener('change', (e) => {
      if (e.target.matches('.mb-lang')) draft.lang = e.target.value;
    });
    win.addEventListener('keydown', (e) => {
      if (e.target.matches('.fc-ask-input')) {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          q('.fc-ask').__answer?.('yes');
        }
        return;
      }
      if (e.target.matches('.mb-e-find')) {
        if (e.key === 'Enter') {
          const first = q('.mb-emoji .mb-e');
          if (first) pickEmoji(first.dataset.e);
          e.preventDefault();
        }
        return;
      }
      if (!e.target.matches('.fc-input textarea')) return;
      if (suggested.length) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          suggestAt = (suggestAt + (e.key === 'ArrowDown' ? 1 : suggested.length - 1)) % suggested.length;
          e.preventDefault();
          return suggest();
        }
        if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && !e.ctrlKey && !e.isComposing) {
          e.preventDefault();
          return takeSuggest(suggestAt);
        }
      }
      if (draft.code) {
        // Code: Tab indents, Enter is a new line, ⌘↩ sends.
        if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          return insertAtCaret('  ');
        }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) {
          e.preventDefault();
          return send();
        }
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        send();
      }
    });
    win.addEventListener('keyup', (e) => {
      if (e.target.matches('.fc-input textarea') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) suggest();
    });
    // The window made larger or smaller: as many tabs as fit now, and the newest line still in view if it was.
    win.addEventListener('scroll', (e) => {
      const l = e.target;
      if (l.classList && l.classList.contains('mb-list')) l.__stuck = l.scrollHeight - l.scrollTop - l.clientHeight < 60;
    }, true);
    addEventListener('resize', () => {
      if (!isOpen) return;
      const list = q('.mb-list');
      if (list && list.__stuck !== false) list.scrollTop = list.scrollHeight;
      if (win.classList.contains('resizing')) return; // the tabs are laid out once, when the edge is let go
      hideCard();
      paintTabs();
    });
  }

  // Ctrl+Tab and Ctrl+Shift+Tab (Ctrl+Page Down/Up, ⌘⇧] and ⌘⇧[ too) go through the tabs; typing anywhere writes in the box.
  const tabStep = (e) => {
    if (e.ctrlKey && e.key === 'Tab') return e.shiftKey ? -1 : 1;
    if (e.ctrlKey && (e.key === 'PageDown' || e.key === 'PageUp')) return e.key === 'PageDown' ? 1 : -1;
    if (e.metaKey && e.shiftKey && (e.key === ']' || e.key === '}' || e.key === '[' || e.key === '{')) return e.key === ']' || e.key === '}' ? 1 : -1;
    return 0;
  };

  addEventListener('keydown', (e) => {
    if (CHAT && isOpen) {
      const step = tabStep(e);
      if (step) {
        e.preventDefault();
        if (tabs.length > 1) select(tabs[(tabs.indexOf(current) + step + tabs.length) % tabs.length]);
        return;
      }
      if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const a = document.activeElement;
        const ta = q('.fc-input textarea');
        if (ta && !ta.disabled && !(a && a.matches('textarea, input, select'))) ta.focus();
      }
    }
    if (e.key !== 'Escape') return;
    if (CHAT && isOpen) {
      // The nearest thing first: a small window, a menu, the emoji, a suggestion, code mode, the reply; then the tab.
      hideCard();
      if (hideAsk() || hideMenu() || hideEmoji() || hideSuggest()) return;
      if (draft.code) return setCode(false);
      if (draft.reply) return clearReply();
      closeTab(current);
    // The who-fired-at-me card: Esc closes it as its × does (seen), wherever the focus is in the panel.
    } else if (NOTICES && peek) peek.kind === 'fired' ? seenAll() : hidePeek();
  });

  Social.on((ev) => {
    if (NOTICES) notice(ev);
    if (CHAT) chatEvent(ev);
  });

  // ======================= copy and paste =======================
  // In the app Swift catches ⌘V, ⌘C, ⌘X and ⌘A in these panels (they sit outside the menu's usual path, and the
  // notices don't even bring the app forward) and does the clipboard; the text editing happens here.
  const typing = () => {
    const el = document.activeElement;
    return el && el.tagName === 'TEXTAREA' && !el.disabled ? el : null;
  };
  function pasteText(text) {
    const ta = typing();
    if (!ta || !text) return false;
    // Code pasted into an empty chat box: it goes as code (send as text undoes it).
    if (CHAT && ta.closest('#chatwin') && !draft.code && !ta.value.trim() && looksLikeCode(text)) {
      setCode(true, text.replace(/\s+$/, ''));
      return true;
    }
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  // The selected text: in the reply box, else on the page (a message); `cut` takes it out of the reply box.
  function copyText(cut) {
    const ta = typing();
    if (ta && ta.selectionEnd > ta.selectionStart) {
      const text = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      if (cut) {
        ta.setRangeText('', ta.selectionStart, ta.selectionEnd, 'end');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return text;
    }
    return String(getSelection() || '');
  }
  function selectAll() {
    const ta = typing();
    if (ta) return ta.select();
    const list = document.querySelector('.mb-list');
    if (!list) return;
    const r = document.createRange();
    r.selectNodeContents(list);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  }

  // ======================= danger: a runaway process =======================
  // A process left burning a CPU core where nobody sees it (the app's Runaways): a big DANGER in the middle of the
  // screen, over whatever is in front, with the alarm sounding and a shake. One line says how much it burns; Details
  // opens the dashboard's card (what it is, END IT) and flies the camera to it, Ignore puts it away until another one
  // starts. It stays until one is pressed or the processes are gone; the corner's notices wait under it.
  let runaways = [];
  const alarmed = new Set(), quiet = new Set();
  const rkey = (r) => `${r.pid}:${r.started}`;
  const loud = () => runaways.filter((r) => !quiet.has(rkey(r)));

  function setRunaways(list) {
    if (!NOTICES) return;
    runaways = Array.isArray(list) ? list : [];
    const now = new Set(runaways.map(rkey));
    for (const k of [...alarmed]) if (!now.has(k)) alarmed.delete(k);
    const fresh = loud().filter((r) => !alarmed.has(rkey(r)));
    for (const r of runaways) alarmed.add(rkey(r));
    if (fresh.length) return showAlert(true);
    if (alertOn) return loud().length ? showAlert(false) : hideAlert();
  }

  function showAlert(sound) {
    const list = loud();
    alertOn = list[0];
    const top = Math.round(Math.max(...list.map((r) => r.cpu)));
    const line = list.length === 1 ? t('messages.danger.one', { top }) : t('messages.danger.many', { count: list.length, top });
    alertBox.innerHTML =
      `<div class="dg${sound ? ' in' : ''}"><b class="dg-big"><i>⚠</i> ${esc(t('messages.danger.big'))}</b><div class="dg-line">${esc(line)}</div>` +
      `<div class="dg-acts"><button data-act="dg-ignore">${esc(t('messages.danger.ignore'))}</button><button class="go" data-act="dg-show">${esc(t('messages.danger.details'))}</button></div></div>`;
    document.body.classList.add('danger-on');
    sizeNotes();
    if (sound) Sfx.play('alarm');
  }

  function hideAlert() {
    alertOn = null;
    alertBox.innerHTML = '';
    document.body.classList.remove('danger-on');
    sizeNotes();
    if (!takeover && !peek) nextPeek();
  }

  if (NOTICES) {
    alertBox.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el || !alertOn) return;
      if (el.dataset.act === 'dg-ignore') for (const r of runaways) quiet.add(rkey(r));
      else if (el.dataset.act === 'dg-show') post({ type: 'openDanger' });
      else return;
      hideAlert();
    });
  }

  // ======================= the app's panels =======================
  window.__messages = {
    event: (ev) => Social.event(ev),
    open: (id) => open(id),
    // The hidden chat window made at launch: the friends list and your picture ready before the first chat opens.
    warm: () => {
      if (!Social.state()) Social.load();
      loadYou();
    },
    // ⌘W: the tab in front (the last one closes the window).
    close: () => (isOpen ? closeTab(current) : undefined),
    showing: (ids, seen, focused) => {
      showing = new Set(ids || []);
      chatSeen = seen !== false;
      chatFocused = typeof focused === 'string' && focused ? focused : null;
      if (NOTICES) reportChats(false);
      // Their chat is open now: the attack's card has done its job. (Only while the chat is on screen: this is also called when it
      // gets covered, minimized or hidden, now that the nudge asks whether it is seen.)
      if (NOTICES && chatSeen) for (const id of showing) if (hits.some((h) => h.fid === id)) seenFrom(id);
    },
    paste: (text) => pasteText(text),
    copy: (cut) => copyText(cut),
    selectAll: () => selectAll(),
    update: (u) => updateNotice(u),
    updated: (version, build) => updatedNotice(version, build),
    xp: (x) => progress({ xp: x }),
    focus: (on) => setFocus(on),
    skip: () => skip(),
    reveal: (id, tier) => replayBadge(id, tier),
    runaways: (list) => setRunaways(list),
    wait: (w) => addWait(w),
    waitOver: (sid) => waitOver(sid),
    clash: (c) => addClash(c),
    clashOver: (key) => clashOver(key),
    restart: (r) => addRestart(r),
    restartOver: () => restartOver(),
    // The dashboard's 🚀 for a friend changed (attack.js): Fire back here follows it.
    attackBtn: (s) => attackBtn(s),
  };
  Social.load();
  post({ type: 'ready' });

  return { afterDanger: () => NOTICES && afterDanger(), open, close, canChat: CHAT, peek: () => peek, isOpen: () => isOpen, update: updateNotice, progress, focus: setFocus, layout: sizeNotes };
})();
