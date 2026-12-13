'use strict';
// The shared envs window (the Mac's EnvHubView / EnvPeopleView / EnvHistoryView). State and actions come from window.orbEnv
// (snapshot, call, onChange); the main side's own work (open env, folder dialogs, windows) through EV.call -> orbEnv.win.
(() => {
  const { E, T, esc, ic, $, $$, av, faces, tile, pathHTML, pill, rolePill, statusPill, varTag, btn, iconBtn, seg, confirm, orbit, hand, friendGrid, spin, note, splice, X } = window.EV;
  const EV = window.EV;
  const app = EV.mount();
  const q = new URLSearchParams(location.search);

  const S = {
    snap: { shares: [], friends: [], accountId: null }, linked: {}, sel: q.get('select'), tab: q.get('tab') === 'history' ? 'history' : 'people', filter: 'all',
    busy: {}, errs: {}, confirm: null, add: null, onlyMe: [], keepMenu: null, recent: [], hist: {}, shown: new Set(), restoring: null, wash: null,
    inviteConfirm: null, inviteBusy: false, inviteErr: null, danger: null, folderBusy: false,
  };
  let lastFetch = 0;

  const myId = () => S.snap.accountId;
  const shares = () => (Array.isArray(S.snap.shares) ? S.snap.shares : []);
  const byId = (id) => shares().find((s) => s.id === id);
  const rootOf = (id) => Object.keys(S.linked).find((r) => S.linked[r] === id) || null;
  const pending = (s) => s.pending === true;
  const isOwner = (s) => !!s.owner && s.owner.id === myId();
  const memberList = (s) => (Array.isArray(s.members) ? s.members : []);
  const isAdminId = (s, id) => memberList(s).some((m) => m.id === id && (m.admin || m.owner || (s.owner && s.owner.id === id)));
  const canManage = (s) => isOwner(s) || isAdminId(s, myId());
  const varCount = (s) => (typeof s.vars === 'number' ? s.vars : s.vars && typeof s.vars === 'object' ? Object.values(s.vars).reduce((a, f) => a + (f && typeof f === 'object' ? Object.keys(f).length : 0), 0) : 0);
  const files = (s) => (Array.isArray(s.files) ? s.files : []);
  const fileWord = (n) => T('env.share.files', { count: n });
  const nWord = (key, n) => T('env.' + key, { count: n });
  const roleOf = (s, m) => (m.invited ? 'invited' : m.owner || (s.owner && s.owner.id === m.id) ? 'owner' : m.admin ? 'admin' : 'member');
  const myRole = (s) => (isOwner(s) ? 'owner' : isAdminId(s, myId()) ? 'admin' : 'member');
  const fail = (r) => (r && r.error ? String(r.error) : r && typeof r.value === 'string' && r.value ? r.value : null);
  const errText = (e) => { const k = 'env.share.err.' + e; const s = T(k); return s === k ? e : s; };
  const person = (id, s) => {
    if (id && typeof id === 'object') return id;
    const m = s && memberList(s).find((x) => x.id === id);
    if (m) return m;
    if (s && s.owner && s.owner.id === id) return s.owner;
    const f = (S.snap.friends || []).find((x) => x.id === id);
    if (f) return f;
    if (id === myId()) return { id, name: T('env.kit.you'), avatar: S.snap.myAvatar };
    return id ? { id, name: '?' } : null;
  };
  const projTitle = (s) => EV.shown(s.title);

  // ---------- data ----------
  async function snapshot() {
    let s = window.orbEnv.snapshot();
    if (s && typeof s.then === 'function') s = await s;
    if (s) S.snap = s;
  }
  async function refresh() {
    await snapshot();
    const r = await EV.engine('linkedRoots');
    if (r.value && typeof r.value === 'object') S.linked = r.value;
    if (!S.sel || !byId(S.sel)) S.sel = pickDefault();
    await loadPane();
    render();
  }
  function pickDefault() {
    const g = groups();
    return (g.waiting[0] || g.mine[0] || g.withMe[0] || {}).id || null;
  }
  async function loadPane() {
    const s = S.sel && byId(S.sel);
    if (!s || pending(s)) { S.onlyMe = []; return; }
    const r = await EV.engine('onlyMeFiles', s.id);
    S.onlyMe = Array.isArray(r.value) ? r.value : [];
    if (S.tab === 'history') await loadHistory(false);
  }
  function groups() {
    const all = shares();
    return { waiting: all.filter(pending), mine: all.filter((s) => !pending(s) && isOwner(s)), withMe: all.filter((s) => !pending(s) && !isOwner(s)) };
  }

  // ---------- facts / status ----------
  function statusOf(s) {
    const root = rootOf(s.id);
    if (!root) return ['off', E('hub.status.off')];
    const fact = (S.snap.facts && S.snap.facts[s.id]) || {};
    const conflicts = Number(fact.conflicts || 0);
    if (conflicts) return ['warn', nWord('hub.status.conflicts_' + (conflicts === 1 ? 'one' : 'other'), conflicts).replace('{count}', conflicts)];
    if (fact.error || (S.snap.errorText && !S.snap.online)) return [S.snap.online === false ? 'bad' : 'warn', S.snap.online === false ? E('hub.status.offline') : E('hub.status.error')];
    if (S.snap.online === false) return ['bad', E('hub.status.offline')];
    if (S.snap.syncing) return ['syncing', E('share.syncing')];
    return ['ok', E('hub.status.ok')];
  }

  // ---------- list ----------
  function listRow(s) {
    const on = s.id === S.sel;
    if (pending(s)) {
      const by = person(s.invitedBy, s) || s.owner;
      return `<div class="ev-li unread" role="option" tabindex="0" aria-selected="${on}" aria-current="${on}" data-act="sel" data-id="${esc(s.id)}">
        <span style="position:relative;display:block;width:2.5rem;height:2.5rem">${tile(projTitle(s), s.id, 2.5, 'wait')}<span style="position:absolute;right:-.375rem;bottom:-.375rem;display:block">${av(by, 1.375)}</span></span>
        <div style="min-width:0"><div class="top"><span class="nm">${esc(projTitle(s))}</span></div><div class="where">${esc(E('hub.row.wants', { name: by ? by.name : '' }))}</div>
        <div class="meta"><span>${esc(fileWord(files(s).length))}</span><span class="sep">·</span><span>${esc(T('env.variables', { count: varCount(s) }))}</span>${s.updatedAt ? `<span class="sep">·</span><span>${esc(EV.ago(EV.parseDate(s.updatedAt) || new Date()))}</span>` : ''}</div>
        <div class="inv">${btn(E('hub.invite.open'), { size: 'xs', kind: 'pri', act: 'openInvite', data: { id: s.id } })}${btn(E('hub.invite.decline'), { size: 'xs', act: 'declineAsk', data: { id: s.id } })}</div></div></div>`;
    }
    const root = rootOf(s.id);
    const others = [s.owner, ...memberList(s).filter((m) => !m.invited)].filter((p, i, a) => p && p.id !== myId() && a.findIndex((x) => x && x.id === p.id) === i);
    const st = statusOf(s);
    return `<div class="ev-li" role="option" tabindex="0" aria-selected="${on}" aria-current="${on}" data-act="sel" data-id="${esc(s.id)}">
      ${tile(projTitle(s), s.id, 2.5, root ? '' : 'off')}
      <div style="min-width:0"><div class="top"><span class="nm">${esc(projTitle(s))}</span>${faces(others, 3, 1.25)}</div>
      <div class="where ${root ? '' : 'none'}">${root ? `${ic('folder')}<span class="ev-path">${esc(EV.folder(root))}</span>` : `${ic('link-off')}${esc(E('hub.row.notLinked'))}`}</div>
      <div class="meta"><span>${esc(EV.roleTitle(myRole(s)))}</span><span class="sep">·</span><span>${esc(fileWord(files(s).length))}</span><span class="sep">·</span>${statusPill(st[0], st[1])}</div></div></div>`;
  }
  function listHTML() {
    const g = groups();
    const body = [['waiting', 'hub.group.waiting', true], ['mine', 'hub.group.mine'], ['withMe', 'hub.group.withMe']].map(([k, key, hot]) => (g[k].length
      ? `<div class="lab ${hot ? 'hot' : ''}" role="presentation">${esc(E(key))} <span class="n">${g[k].length}</span></div>${g[k].map(listRow).join('')}` : '')).join('');
    const nInv = g.waiting.length;
    const nProj = shares().length - nInv;
    const count = [nProj ? nWord('hub.count.projects_' + (nProj === 1 ? 'one' : 'other'), nProj) : '', nInv ? nWord('hub.count.invites_' + (nInv === 1 ? 'one' : 'other'), nInv) : ''].filter(Boolean).join(' · ');
    return `<aside class="ev-side" aria-label="${esc(E('hub.list.aria'))}"><div class="ev-side-h"><h1 class="t-l" style="margin:0">${esc(E('hub.title'))}</h1><span class="t-s num" style="color:var(--txt3)">${esc(count)}</span></div>
      <div class="ev-side-scroll" role="listbox" aria-label="${esc(E('hub.list.aria'))}">${body}</div></aside>`;
  }

  // ---------- detail ----------
  function detBar(s) {
    const root = rootOf(s.id);
    return `<div class="ev-det-bar">${root ? btn(E('hub.bar.openEnv'), { size: 'sm', icon: 'terminal', act: 'openEnv', data: { root } }) : ''}${iconBtn('ellipsis', { act: 'detMenu', label: E('hub.bar.more'), data: { id: s.id } })}</div>`;
  }
  function detHead(s) {
    const root = rootOf(s.id);
    const people = memberList(s).filter((m) => !m.invited);
    const wait = memberList(s).filter((m) => m.invited);
    const st = statusOf(s);
    return `<header class="ev-head">${orbit({ title: projTitle(s), id: s.id, people, pending: wait, w: 11, ember: root ? (S.snap.syncing ? 'fast' : true) : false })}
      <div style="min-width:0"><div class="ttl"><h2 class="t-xl" style="margin:0">${esc(projTitle(s))}</h2></div>
      <div class="path">${root ? `${ic('folder')}<span class="ev-path">${esc(EV.folder(root))}</span>` : `<span style="display:flex;align-items:center;gap:.5rem;color:var(--txt3);font-size:.8125rem">${ic('link-off')}${esc(E('hub.row.notLinked'))}</span>${btn(E('invite.folder.choose'), { size: 'xs', act: 'chooseFolder', data: { id: s.id }, disabled: S.folderBusy }).replace('<button', '<button style="margin-left:.375rem"')}`}</div>
      <div class="facts"><span>${EV.stress(fileWord(files(s).length), String(files(s).length))}</span><i class="dot"></i><span>${EV.stress(T('env.variables', { count: varCount(s) }), String(varCount(s)))}</span><i class="dot"></i><span>${EV.stress(E('hub.facts.you', { role: EV.roleTitle(myRole(s)) }), EV.roleTitle(myRole(s)))}</span>${root ? `<i class="dot"></i>${statusPill(st[0], st[1])}` : ''}</div></div></header>`;
  }
  function tabsHTML(s) {
    const n = memberList(s).length;
    const right = S.tab === 'history' && S.hist[s.id] && S.hist[s.id].entries && S.hist[s.id].entries.length
      ? seg([['all', E('history.filter.all')], ['var', E('history.filter.variables')], ['people', E('history.filter.people')]], S.filter, { act: 'hfilter', sm: true, label: E('history.filter.a11y') }) : '';
    return `<div class="ev-tabs">${seg([['people', E('hub.tab.people'), n], ['history', E('hub.tab.history')]], S.tab, { act: 'tab' })}${right}</div>`;
  }

  // ---------- people ----------
  function lastAct(s, p) {
    const h = S.hist[s.id];
    const e = h && h.entries && h.entries.find((x) => (x.actor && (x.actor.id || x.actor)) === p.id);
    return e;
  }
  function whenText(d) {
    if (!d) return '';
    return EV.isToday(d) ? E('people.when.today', { time: EV.clock(d) }) : EV.isYesterday(d) ? E('people.when.yesterday', { time: EV.clock(d) }) : EV.dayShort(d);
  }
  function personDetail(s, m) {
    if (m.id === myId()) {
      const root = rootOf(s.id);
      return root ? E('people.thisMac', { path: EV.folder(root) }) : E('people.thisMac.none');
    }
    const e = lastAct(s, m);
    const d = e && EV.parseDate(e.at);
    if (e && d && ['var_added', 'var_changed', 'var_deleted', 'var_restored', 'file_added', 'file_removed'].includes(e.kind)) {
      return E('people.act.' + e.kind, { when: whenText(d), name: EV.aliasName(e.name || ''), path: EV.aliasPath(e.path || '') });
    }
    if (e && d && e.kind === 'joined') return E('people.act.joined', { when: whenText(d) });
    if (e && d && e.kind === 'created') return E('people.started', { date: whenText(d) });
    return '';
  }
  function personActions(s, m) {
    const mine = m.id === myId();
    const theirAdmin = !!m.admin && !m.owner && !mine;
    const iOwn = isOwner(s);
    const iAdmin = isAdminId(s, myId());
    const ownerRow = m.owner || (s.owner && s.owner.id === m.id);
    const out = [];
    if (iAdmin && !ownerRow && !theirAdmin && !mine) out.push({ id: 'makeAdmin', title: E('share.manage.makeAdmin'), run: () => setAdmin(s, m, true) });
    if (m.admin && !ownerRow && (iOwn || mine)) out.push({ id: 'demote', title: mine ? E('share.manage.stopAdmin') : E('share.manage.removeAdmin'), run: () => ask({ kind: 'demote', share: s.id, id: m.id }) });
    if (!mine && !ownerRow && (iOwn || (iAdmin && !theirAdmin))) { if (out.length) out.push('-'); out.push({ id: 'remove', title: E('share.manage.remove'), danger: true, run: () => ask({ kind: 'remove', share: s.id, id: m.id }) }); }
    return out;
  }
  function personRow(s, m) {
    const mine = m.id === myId();
    const role = roleOf(s, m);
    const key = `${s.id}:${m.id}`;
    const busy = S.busy[key];
    const err = S.errs[key];
    const acts = personActions(s, m);
    const c = S.confirm && S.confirm.share === s.id && S.confirm.id === m.id ? S.confirm : null;
    const sub = `${rolePill(role)}${personDetail(s, m) ? `<span>${esc(personDetail(s, m))}</span>` : ''}`;
    let right = '';
    if (busy) right = `${spin()}<span>${esc(busy)}</span>`;
    else if (m.invited && canManage(s)) right = btn(E('share.manage.takeBack'), { size: 'sm', kind: 'ghost', icon: 'undo', act: 'askCancel', data: { share: s.id, id: m.id } });
    else if (acts.length) right = iconBtn('ellipsis', { act: 'personMenu', label: E('kit.actions', { name: m.name }), data: { share: s.id, id: m.id } });
    const conf = c ? (c.kind === 'cancel'
      ? confirm({ open: true, icon: 'undo', title: E('share.cancelInvite.title', { name: m.name }), text: E('share.cancelInvite.text'), ok: E('share.manage.takeBack'), act: 'doCancel', data: { share: s.id, id: m.id }, error: c.error || '', busy: !!busy, busyText: E('people.busy.cancel') })
      : c.kind === 'demote'
        ? confirm({ open: true, icon: 'shield', title: mine ? E('share.stopAdmin.title') : E('share.removeAdmin.title', { name: m.name }), text: mine ? E('share.stopAdmin.text') : E('share.removeAdmin.text'), ok: mine ? E('share.manage.stopAdmin') : E('share.manage.removeAdmin'), act: 'doDemote', data: { share: s.id, id: m.id }, error: c.error || '', busy: !!busy, busyText: E('people.busy.admin') })
        : confirm({ open: true, icon: 'person-minus', title: E('share.remove.title', { name: m.name }), text: E('share.keepNote'), ok: E('share.manage.remove'), act: 'doRemove', data: { share: s.id, id: m.id }, error: c.error || '', busy: !!busy, busyText: E('people.busy.remove') })) : '';
    return `<div class="ev-row ${m.invited ? 'pend' : ''} ${busy ? 'busy' : ''}" tabindex="0" data-person="${esc(m.id)}" data-share="${esc(s.id)}" ${busy ? 'aria-busy="true"' : ''}>${av(m, 2.25, mine ? 'me' : m.invited ? 'pend' : '')}
      <div style="min-width:0"><div class="who"><span class="nm">${esc(m.name)}</span><span class="tg">${esc(EV.tag(m.tag))}</span>${mine ? `<span class="you">${esc(E('kit.you'))}</span>` : ''}</div><div class="sub">${sub}</div></div>
      <div class="acts">${right}</div>
      ${err ? `<div class="err" role="alert">${ic('warn')}${esc(errText(err.text))}${btn(E('kit.retry'), { size: 'xs', kind: 'dgr', act: err.retry, data: { share: s.id, id: m.id } })}</div>` : ''}</div>${conf}`;
  }
  function peopleHTML(s) {
    const all = memberList(s);
    const rank = (m) => (m.owner || (s.owner && s.owner.id === m.id) ? 0 : m.id === myId() ? 1 : m.admin ? 2 : 3);
    const joined = all.filter((m) => !m.invited).sort((a, b) => rank(a) - rank(b));
    const wait = all.filter((m) => m.invited);
    const manager = canManage(s);
    const addOpen = S.add && S.add.share === s.id;
    let addCard = '';
    if (addOpen) {
      const inShare = new Set(all.map((m) => m.id));
      const addable = (S.snap.friends || []).filter((f) => !inShare.has(f.id));
      const ql = S.add.q.trim().toLowerCase();
      const shown = ql ? addable.filter((f) => f.name.toLowerCase().includes(ql)) : addable;
      const n = S.add.picked.size;
      const inviteLabel = S.add.ok ? E('share.manage.invitedDone') : S.add.busy ? E('share.manage.inviting') : T('env.share.manage.invite_' + (n === 1 ? 'one' : 'other'), { count: n });
      addCard = `<div class="ev-group ev-add" style="margin-bottom:.75rem"><div class="bar"><label class="ev-field">${ic('search')}<input id="addq" placeholder="${esc(E('share.sheet.search'))}" aria-label="${esc(E('share.sheet.search'))}" value="${esc(S.add.q)}"></label><span class="t-s">${esc(addable.length ? T('env.people.addable_' + (addable.length === 1 ? 'one' : 'other'), { count: addable.length }) : E('people.addNone'))}</span></div>
        ${friendGrid(shown, S.add.picked, { columns: 3, act: 'addpick' })}
        ${S.add.error ? `<div class="err" role="alert" style="padding:.5rem 1rem">${ic('warn')}${esc(errText(S.add.error))}</div>` : ''}
        <div class="foot">${btn(E('kit.cancel'), { act: 'addCancel', disabled: S.add.busy })}${S.add.busy ? `<button type="button" class="ev-btn pri" disabled>${spin()}${esc(inviteLabel)}</button>` : btn(inviteLabel, { kind: 'pri', act: 'addGo', disabled: !n || S.add.ok })}</div></div>`;
    }
    const om = rootOf(s.id) ? onlyMeHTML(s) : '';
    const owner = isOwner(s);
    const stopBusy = S.busy[`${s.id}:stop`];
    const dc = S.danger && S.danger.share === s.id ? S.danger : null;
    const dz = `<div class="ev-group" style="margin-top:1.75rem"><div class="ev-danger"><div><b>${esc(owner ? E('share.manage.stop') : E('share.manage.leave'))}</b><p>${esc(owner ? E('share.stop.text') : E('share.leave.text'))}</p></div>${btn(owner ? E('share.manage.stop') : E('share.manage.leave'), { size: 'sm', kind: 'dgr', icon: owner ? 'stop' : 'door', act: 'dangerAsk', data: { share: s.id } })}</div>
      ${dc ? confirm({ open: true, icon: owner ? 'stop' : 'door', title: owner ? E('share.stop.title', { title: projTitle(s) }) : E('share.leave.title', { title: projTitle(s) }),
        text: owner ? T('env.people.stop.text_' + (all.filter((m) => m.id !== myId() && !m.invited).length === 1 ? 'one' : 'other'), { count: all.filter((m) => m.id !== myId() && !m.invited).length }) : E('share.keepNote'),
        ok: owner ? E('share.manage.stop') : E('share.manage.leave'), act: 'dangerGo', data: { share: s.id }, error: dc.error ? errText(dc.error) : '', busy: !!stopBusy, busyText: E(owner ? 'people.busy.stop' : 'people.busy.leave') }) : ''}</div>`;
    return `<div class="ev-sec-h"><span class="lab">${esc(E('hub.tab.people'))} <span class="n">${joined.length}</span></span>${manager && !addOpen ? btn(E('people.add'), { size: 'sm', kind: 'pri', icon: 'person-plus', act: 'addOpen', data: { share: s.id } }) : ''}</div>
      ${addCard}<div class="ev-group" role="list">${joined.map((m) => personRow(s, m)).join('')}</div>
      ${wait.length ? `<div class="ev-sec-h"><span class="lab">${esc(E('share.manage.waiting'))} <span class="n">${wait.length}</span></span></div><div class="ev-group">${wait.map((m) => personRow(s, m)).join('')}</div>` : ''}
      ${!manager ? note(E('people.notManager', { name: s.owner ? s.owner.name : '' })) : ''}
      ${om}${dz}`;
  }
  function onlyMeHTML(s) {
    const rows = S.onlyMe.filter((f) => (f.mine || []).length || (f.others || []).length);
    const all = S.onlyMe;
    const keepMenuFor = (f) => (S.keepMenu === f.path ? `` : '');
    void keepMenuFor;
    return `<div class="ev-sec-h"><span class="lab">${esc(E('share.manage.onlyMe.title'))}</span><span class="t-s" style="color:var(--txt3)">${esc(E('people.onlyMe.sub'))}</span></div>
      <div class="ev-group">${all.length ? all.map((f) => `<div class="ev-om"><div class="file">${ic('doc')}${pathHTML(f.path)}</div>${(f.others || []).length ? btn(E('people.onlyMe.keep'), { size: 'xs', icon: 'plus', act: 'keepMenu', data: { path: f.path } }) : ''}<div class="chips">${(f.mine || []).map((n) => `<span class="ev-chip">${ic('lock')}${esc(EV.aliasName(n))}<button type="button" data-act="shareAgain" data-path="${esc(f.path)}" data-name="${esc(n)}" aria-label="${esc(E('kit.chip.remove', { name: n }))}" title="${esc(E('share.row.shareAgain'))}">${ic('xmark')}</button></span>`).join('')}</div></div>`).join('') : `<div class="ev-om"><div class="t-s" style="color:var(--txt3)">${esc(E('people.onlyMe.none'))}</div></div>`}</div>
      ${rows.length ? note(E('people.onlyMe.note')) : ''}`;
  }

  // ---------- history ----------
  const VAR_KINDS = ['var_added', 'var_changed', 'var_deleted', 'var_restored', 'var_on', 'var_off'];
  function keyOf(e) {
    let k = e.kind;
    if (k === 'invite_cancelled' && !e.actor) return 'invite_expired';
    const aid = e.actor && (e.actor.id || e.actor);
    const tid = e.target && (e.target.id || e.target);
    if (k === 'admin_off' && aid && aid === tid) return 'admin_off_self';
    if (k === 'var_changed' && e.oldEnabled != null && e.newEnabled != null && e.old === e.new && e.oldEnabled !== e.newEnabled) return e.newEnabled ? 'var_on' : 'var_off';
    return k;
  }
  const SYS = { joined: ['join', 'person-plus'], created: ['join', 'envshare'], admin_on: ['adm', 'shield'], admin_off: ['adm', 'shield'], admin_off_self: ['adm', 'shield'], invite_expired: ['exp', 'hourglass'], invited: ['', 'mail'],
    file_added: ['', 'doc-plus'], file_removed: ['', 'doc'], declined: ['exp', 'xmark'], invite_cancelled: ['exp', 'hourglass'], removed: ['exp', 'person-minus'], left: ['exp', 'door'] };
  async function loadHistory(more) {
    const s = byId(S.sel);
    if (!s || pending(s)) return;
    const h = S.hist[s.id] || (S.hist[s.id] = { entries: null, more: false, loading: false });
    if (h.loading) return;
    const now = Date.now();
    if (!more && h.at && now - h.at < (h.wait || 1500)) return;
    h.loading = true;
    render();
    const before = more && h.entries && h.entries.length ? h.entries[h.entries.length - 1].id : null;
    // The engine's own answer (not EV.engine, which folds every error into one): a share that is gone says so (history.gone).
    let v = null;
    try {
      v = await window.orbEnv.call('log', s.id, before, 50);
    } catch {}
    h.loading = false;
    h.at = Date.now();
    if (!v || typeof v !== 'object' || Array.isArray(v) || (v.error && !v.gone)) { h.failed = true; h.wait = Math.min((h.wait || 1500) * 2, 30000); }
    else {
      h.failed = false; h.wait = 1500; h.gone = !!v.gone; h.more = !!v.more;
      h.entries = more && h.entries ? h.entries.concat(v.entries || []) : v.entries || [];
      h.restorable = h.restorable || {};
      const seen = new Set();
      for (const e of h.entries) {
        if (!['var_changed', 'var_deleted'].includes(e.kind)) continue;
        const k = `${e.path}\u0001${e.name}`;
        if (seen.has(k)) continue;
        seen.add(k);
        EV.engine('restorableVersion', s.id, e.path, e.name).then((x) => { if (typeof x.value === 'number') { h.restorable[k] = x.value; render(); } });
      }
    }
    render();
  }
  function histRow(s, e, h, last) {
    const key = keyOf(e);
    const actor = e.actor ? person(e.actor, s) : null;
    const target = e.target ? person(e.target, s) : null;
    const nm = (p) => `<b>${esc(p ? p.name : E('history.deleted'))}</b>`;
    const raw = T('env.history.k.' + key, { count: e.count || 0, actor: '{actor}', target: '{target}', path: '{path}', name: '{name}' });
    const text = splice(raw === 'env.history.k.' + key ? T('env.history.k.other', { actor: '{actor}' }) : raw,
      { '{actor}': nm(actor), '{target}': nm(target), '{path}': e.path ? pathHTML(e.path) : '', '{name}': e.name ? varTag(e.name) : '' });
    const isVar = VAR_KINDS.includes(key);
    const sys = SYS[key];
    const pic = isVar || !sys ? av(actor || { id: '?', name: '?' }, 2) : `<span class="sico ${sys[0]}">${ic(sys[1])}</span>`;
    let val = '';
    if (['var_added', 'var_changed', 'var_deleted', 'var_restored'].includes(key)) {
      const stream = X.on;
      const shown = !stream && S.shown.has(e.id);
      const m = '<span class="mask">••••••••••</span>';
      const have = (v) => v != null;
      const inner = key === 'var_changed'
        ? (shown ? (have(e.old) ? `<span class="old">${esc(e.old)}</span><span class="arr">→</span>` : '') + `<span class="new">${esc(e.new ?? '')}</span>` : `${have(e.old) ? m + '<span class="arr">→</span>' : ''}${m}`)
        : key === 'var_deleted' ? (shown ? `<span class="old">${esc(e.old ?? '')}</span>` : m) : (shown ? `<span class="new">${esc(e.new ?? '')}</span>` : m);
      const rk = `${e.path}\u0001${e.name}`;
      const newest = h.entries.find((x) => ['var_changed', 'var_deleted'].includes(x.kind) && x.path === e.path && x.name === e.name);
      const canRestore = !stream && ['var_changed', 'var_deleted'].includes(e.kind) && newest === e && h.restorable && h.restorable[rk] != null;
      val = `<div class="ev-val"><div class="box ${shown ? 'shown' : ''}">${inner}<button type="button" class="eye" data-act="eye" data-id="${esc(e.id)}" ${stream ? `disabled title="${esc(E('history.streamer'))}"` : `title="${esc(E(shown ? 'history.hide' : 'history.show'))}"`} aria-label="${esc(E(shown ? 'history.hide' : 'history.show'))}">${ic(stream ? 'lock' : shown ? 'eye-off' : 'eye')}</button></div>
        ${canRestore ? btn(E('history.restore'), { size: 'xs', icon: 'undo', act: 'restoreAsk', data: { id: e.id }, title: E(e.kind === 'var_deleted' ? 'history.restore.help.deleted' : 'history.restore.help') }) : ''}</div>`;
    }
    const rc = S.restoring && S.restoring.id === e.id ? S.restoring : null;
    const conf = rc ? confirm({ open: true, icon: 'undo', tone: 'accent', title: E(e.kind === 'var_deleted' ? 'history.restore.title.deleted' : 'history.restore.title', { name: EV.aliasName(e.name) }), text: E(e.kind === 'var_deleted' ? 'history.restore.text.deleted' : 'history.restore.text'), ok: E('history.restore'), act: 'restoreGo', data: { id: e.id }, busy: rc.busy, busyText: E('people.busy.admin'), error: rc.error ? errText(rc.error) : '' }) : '';
    const d = EV.parseDate(e.at);
    return `<div class="ev-ev ${isVar ? '' : 'sys'} ${last ? 'last' : ''} ${S.wash === e.id ? 'wash' : ''}" role="listitem">${pic}<div style="min-width:0"><div class="s">${text}</div>${val}</div><time class="tm" ${d ? `title="${esc(EV.clockFull(d))}" datetime="${esc(d.toISOString())}"` : ''}>${d ? esc(EV.clock(d)) : ''}</time>${conf}</div>`;
  }
  function historyHTML(s) {
    const h = S.hist[s.id];
    if (!h || (h.loading && !h.entries)) return `<div class="ev-empty"><p>${esc(E('history.loading'))}</p></div>`;
    if (h.gone) return `<div class="ev-empty"><p>${esc(E('history.gone'))}</p></div>`;
    if (h.failed && !h.entries) return `<div class="ev-empty"><p>${esc(E('share.err.failed'))}</p><div class="acts">${btn(E('kit.retry'), { act: 'histRetry' })}</div></div>`;
    if (!h.entries || !h.entries.length) return `<div class="ev-empty">${orbit({ title: projTitle(s), id: s.id, people: [], w: 15, ember: true })}<h3 class="t-l" style="margin:0">${esc(E('history.empty.title'))}</h3><p>${esc(E('history.empty.text'))}</p></div>`;
    const f = S.filter;
    const list = h.entries.filter((e) => { const k = keyOf(e); return f === 'all' || (f === 'var' ? VAR_KINDS.includes(k) : !VAR_KINDS.includes(k)); });
    const days = [];
    for (const e of list) {
      const d = EV.parseDate(e.at) || new Date();
      const label = EV.isToday(d) ? E('history.today') : EV.isYesterday(d) ? E('history.yesterday') : EV.dayLong(d);
      const last = days[days.length - 1];
      if (last && last.label === label) last.items.push(e); else days.push({ label, items: [e] });
    }
    return (X.on ? `<div class="ev-stream">${ic('eye-off')}<span><b>${esc(E('history.streamer.title'))}</b> ${esc(E('history.streamer.text'))}</span></div>` : '')
      + (days.length ? `<div class="ev-tl" role="list">${days.map((d) => `<div class="ev-day lab" role="presentation">${esc(d.label)}</div>${d.items.map((e, k) => histRow(s, e, h, k === d.items.length - 1)).join('')}`).join('')}</div>` : `<div class="ev-empty"><p>${esc(E('history.filter.none'))}</p></div>`)
      + (h.more ? `<div class="ev-more">${h.loading ? spin() : btn(E('history.older'), { size: 'sm', act: 'histMore' })}</div>` : '');
  }

  // ---------- invite pane ----------
  function inviteHTML(s) {
    const by = person(s.invitedBy, s) || s.owner || { id: '?', name: '?' };
    const others = memberList(s).filter((m) => m.id !== myId() && m.id !== by.id && !m.invited);
    const names = [by.name, ...others.map((m) => m.name)];
    const two = others.length === 0;
    const fl = files(s);
    const dc = S.inviteConfirm === s.id;
    return `<div class="ev-det-bar"></div><div class="ev-det-scroll"><div class="ev-det-in ev-pane-in" style="max-width:40rem;padding-top:1rem">
      <div class="nf-env" style="padding:0;max-width:none"><div class="hero" style="margin-top:0">${hand(by, projTitle(s), s.id, 4.5)}</div>
        <h2>${splice(E('invite.card.title', { name: '{n}', title: '{t}' }), { '{n}': `<em>${esc(by.name)}</em>`, '{t}': `<em>${esc(projTitle(s))}</em>` })}</h2>
        <p>${esc(E(two ? 'invite.card.text.two' : 'invite.card.text.many', { files: fileWord(fl.length), vars: T('env.variables', { count: varCount(s) }) }))}</p>
        <div class="files">${fl.map((f) => `<span class="ev-chip">${ic('doc')}${esc(EV.aliasPath(f.path))}</span>`).join('')}<span class="ev-chip" style="border-style:solid">${faces([by, ...others], 3, 1.125)}&nbsp;${esc(EV.list(names.slice(0, 2)))}</span></div>
        <div class="btns">${btn(E('invite.card.open'), { size: 'lg', kind: 'pri', act: 'openInvite', data: { id: s.id }, kbd: '↩' })}${btn(E('invite.card.decline'), { size: 'lg', act: 'declineAsk', data: { id: s.id }, disabled: S.inviteBusy })}</div>
        ${dc ? confirm({ open: true, icon: 'person-x', title: E('invite.decline.title'), text: E('invite.decline.text', { name: by.name }), ok: E('invite.decline.go'), act: 'declineGo', data: { id: s.id }, busy: S.inviteBusy, busyText: E('invite.card.declining'), error: S.inviteErr ? errText(S.inviteErr) : '' }) : ''}
        <div class="safe">${ic('lock')}<span>${esc(E('invite.card.safe'))}</span></div></div></div></div>`;
  }

  function detailHTML() {
    const s = S.sel && byId(S.sel);
    if (!s) return '';
    if (pending(s)) return inviteHTML(s);
    return `${detBar(s)}<div class="ev-det-scroll"><div class="ev-det-in ev-pane-in">${detHead(s)}${tabsHTML(s)}${S.tab === 'people' ? peopleHTML(s) : historyHTML(s)}</div></div>`;
  }

  function emptyHTML() {
    const first = S.recent[0];
    return `<div class="ev-empty-win"><div class="bar">${esc(E('hub.title'))}</div><div class="ev-empty ev-pane-in">${orbit({ id: '', w: 15, ember: true, empty: true })}
      <h2 class="t-l" style="margin:0">${esc(E('hub.empty.title'))}</h2><p>${splice(E('hub.empty.text', { button: '{b}' }), { '{b}': `<b style="color:var(--hi)">${esc(E('share.button'))}</b>` })}</p>
      ${first ? `<div class="acts">${btn(E('hub.empty.open', { project: EV.projectName(first) }), { size: 'lg', kind: 'pri', icon: 'terminal', act: 'openEnv', data: { root: first } })}</div>
      <div class="acts" style="margin-top:.75rem"><span class="t-s" style="color:var(--txt3);align-self:center">${esc(E('hub.empty.recent'))}</span>${S.recent.map((r) => `<button type="button" class="ev-btn sm" data-act="openEnv" data-root="${esc(r)}">${tile(EV.projectName(r), r, 1.125)}${esc(EV.projectName(r))}</button>`).join('')}</div>` : ''}</div></div>`;
  }

  // ---------- render ----------
  function render() {
    const keep = document.activeElement && document.activeElement.id === 'addq' ? { id: 'addq', s: document.activeElement.selectionStart, e: document.activeElement.selectionEnd } : null;
    const focusSel = document.activeElement && document.activeElement.dataset ? { act: document.activeElement.dataset.act, id: document.activeElement.dataset.id } : null;
    const sc = $('.ev-det-scroll');
    const top = sc ? sc.scrollTop : 0;
    const lsc = $('.ev-side-scroll');
    const ltop = lsc ? lsc.scrollTop : 0;
    if (!shares().length) { app.innerHTML = emptyHTML(); document.title = E('hub.title'); return; }
    app.innerHTML = `<div class="ev-hub">${listHTML()}<section class="ev-det" aria-label="${esc(E('hub.title'))}">${detailHTML()}</section></div>`;
    const sc2 = $('.ev-det-scroll');
    if (sc2) sc2.scrollTop = top;
    const lsc2 = $('.ev-side-scroll');
    if (lsc2) lsc2.scrollTop = ltop;
    if (keep) { const i = $('#addq'); if (i) { i.focus(); i.setSelectionRange(keep.s, keep.e); } }
    else if (focusSel && focusSel.act === 'sel') { const el = $(`[data-act="sel"][data-id="${CSS.escape(focusSel.id)}"]`); if (el) el.focus(); }
  }

  // ---------- actions ----------
  function ask(c) { S.confirm = { ...c }; S.errs = {}; render(); }
  async function mutate(share, id, kind, busyText, call, errKey) {
    const key = `${share}:${id}`;
    S.busy[key] = busyText;
    delete S.errs[key];
    render();
    const r = await call();
    delete S.busy[key];
    const e = fail(r);
    if (e) {
      if (S.confirm && S.confirm.id === id) S.confirm.error = errText(e); else S.errs[key] = { text: e, retry: errKey };
      render();
      return false;
    }
    S.confirm = null;
    await refresh();
    return true;
  }
  const setAdmin = (s, m, on) => mutate(s.id, m.id, 'admin', E('people.busy.admin'), () => EV.engine('setAdmin', s.id, m.id, on), on ? 'retryAdmin' : 'retryDemote');

  async function dispatch(act, el, ev) {
    const d = el.dataset;
    switch (act) {
      case 'sel': if (S.sel !== d.id) { S.sel = d.id; S.confirm = null; S.add = null; S.danger = null; S.inviteConfirm = null; S.restoring = null; await loadPane(); } return render();
      case 'tab': S.tab = d.v; S.confirm = null; if (d.v === 'history') await loadHistory(false); return render();
      case 'hfilter': S.filter = d.v; return render();
      case 'openEnv': if (d.root) EV.call('openEnv', d.root); return;
      case 'detMenu': return detMenu(byId(d.id), el);
      case 'personMenu': { const s = byId(d.share); const m = memberList(s).find((x) => x.id === d.id); return EV.popMenu(personActions(s, m), el); }
      case 'askCancel': return ask({ kind: 'cancel', share: d.share, id: d.id });
      case 'doCancel': return mutate(d.share, d.id, 'cancel', E('people.busy.cancel'), () => EV.engine('removeMember', d.share, d.id), 'askCancel');
      case 'doRemove': return mutate(d.share, d.id, 'remove', E('people.busy.remove'), () => EV.engine('removeMember', d.share, d.id), 'retryRemove');
      case 'doDemote': return mutate(d.share, d.id, 'admin', E('people.busy.admin'), () => EV.engine('setAdmin', d.share, d.id, false), 'retryDemote');
      case 'retryRemove': return ask({ kind: 'remove', share: d.share, id: d.id });
      case 'retryDemote': return ask({ kind: 'demote', share: d.share, id: d.id });
      case 'retryAdmin': return setAdmin(byId(d.share), memberList(byId(d.share)).find((x) => x.id === d.id), true);
      case 'cancel': S.confirm = null; S.danger = null; S.restoring = null; S.inviteConfirm = null; S.errs = {}; return render();
      case 'addOpen': S.add = { share: d.share, picked: new Set(), q: '', busy: false, ok: false, error: '' }; return render();
      case 'addCancel': S.add = null; return render();
      case 'addpick': if (S.add && !S.add.busy) { if (S.add.picked.has(d.id)) S.add.picked.delete(d.id); else S.add.picked.add(d.id); } return render();
      case 'addGo': return addGo();
      case 'keepMenu': {
        const f = S.onlyMe.find((x) => x.path === d.path);
        if (!f) return;
        return EV.popMenu((f.others || []).map((n) => ({ id: n, title: EV.aliasName(n), run: async () => { await EV.engine('setLocalShare', byId(S.sel).id, f.path, n, true); await loadPane(); render(); } })), el);
      }
      case 'shareAgain': await EV.engine('setLocalShare', S.sel, d.path, d.name, false); await loadPane(); return render();
      case 'dangerAsk': S.danger = { share: d.share, error: '' }; return render();
      case 'dangerGo': return dangerGo(byId(d.share));
      case 'chooseFolder': return chooseFolder(byId(d.id));
      case 'openInvite': EV.call('invite.open', d.id); return;
      case 'declineAsk': S.sel = d.id; S.inviteConfirm = d.id; S.inviteErr = null; return render();
      case 'declineGo': S.inviteBusy = true; render(); { const r = await EV.engine('declineInvite', d.id); S.inviteBusy = false; const e = fail(r); if (e) { S.inviteErr = e; return render(); } S.inviteConfirm = null; S.sel = null; return refresh(); }
      case 'eye': if (S.shown.has(d.id)) S.shown.delete(d.id); else S.shown.add(d.id); return render();
      case 'histMore': return loadHistory(true);
      case 'histRetry': S.hist[S.sel].at = 0; return loadHistory(false);
      case 'restoreAsk': S.restoring = { id: d.id, busy: false, error: '' }; return render();
      case 'restoreGo': return restoreGo(d.id);
      default: return undefined;
    }
  }
  function detMenu(s, anchor) {
    const root = rootOf(s.id);
    EV.popMenu([
      root ? { id: 'finder', title: E('hub.menu.finder'), run: () => EV.call('reveal', root) } : null,
      { id: 'history', title: E('share.manage.history'), run: async () => { S.tab = 'history'; await loadHistory(false); render(); } },
      '-',
      isOwner(s) ? { id: 'stop', title: E('share.manage.stop'), danger: true, run: () => { S.tab = 'people'; S.danger = { share: s.id, error: '' }; render(); } }
        : { id: 'leave', title: E('share.manage.leave'), danger: true, run: () => { S.tab = 'people'; S.danger = { share: s.id, error: '' }; render(); } },
    ], anchor);
  }
  async function addGo() {
    const a = S.add;
    if (!a || a.busy || !a.picked.size) return;
    a.busy = true; a.error = ''; render();
    let bad = null;
    for (const id of [...a.picked]) {
      const r = await EV.engine('addMember', a.share, id);
      bad = fail(r);
      if (bad) break;
    }
    a.busy = false;
    if (bad) { a.error = bad; return render(); }
    a.ok = true; render();
    setTimeout(async () => { if (S.add === a) { S.add = null; await refresh(); } }, 800);
  }
  async function dangerGo(s) {
    const key = `${s.id}:stop`;
    S.busy[key] = true; S.danger.error = ''; render();
    const r = isOwner(s) ? await EV.engine('stopSharing', s.id) : await EV.engine('removeMember', s.id, myId());
    delete S.busy[key];
    const e = fail(r);
    if (e) { S.danger.error = e; return render(); }
    S.danger = null; S.sel = null; await refresh();
  }
  async function restoreGo(id) {
    const s = byId(S.sel);
    const h = S.hist[s.id];
    const e = h.entries.find((x) => x.id === id);
    if (!e) return;
    S.restoring.busy = true; render();
    const base = h.restorable[`${e.path}\u0001${e.name}`];
    const r = await EV.engine('restoreShare', s.id, e.path, e.name, base);
    const err = fail(r);
    if (err) { S.restoring.busy = false; S.restoring.error = err; return render(); }
    S.restoring = null; S.wash = id; h.at = 0;
    await loadHistory(false);
    setTimeout(() => { S.wash = null; render(); }, 1200);
  }
  async function chooseFolder(s) {
    S.folderBusy = true; render();
    const f = await EV.call('chooseFolder');
    S.folderBusy = false;
    if (typeof f === 'string' && f) await EV.call('openLinkWindow', s.id, f);
    render();
  }

  // ---------- events ----------
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    // A confirm's primary button is `data-act` too; the generic ones map to dispatch.
    dispatch(el.dataset.act, el, e);
  });
  document.addEventListener('input', (e) => { if (e.target.id === 'addq' && S.add) { S.add.q = e.target.value; render(); } });
  document.addEventListener('contextmenu', (e) => {
    const row = e.target.closest('[data-person]');
    if (row) {
      const s = byId(row.dataset.share);
      const m = s && memberList(s).find((x) => x.id === row.dataset.person);
      const acts = s && m ? personActions(s, m) : [];
      if (acts.length) { e.preventDefault(); EV.popMenu(acts, { x: e.clientX, y: e.clientY }); }
      return;
    }
    if (e.target.closest('.ev-det-bar, .ev-head')) {
      const s = S.sel && byId(S.sel);
      if (s && !pending(s)) { e.preventDefault(); detMenu(s, { x: e.clientX, y: e.clientY }); }
    }
  });
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const typing = e.target && e.target.tagName === 'INPUT';
    if (e.key === 'Escape') {
      if (document.querySelector('.ev-menu')) return; // the menu's own handler
      if (S.confirm || S.danger || S.restoring || S.inviteConfirm) { S.confirm = null; S.danger = null; S.restoring = null; S.inviteConfirm = null; return render(); }
      if (S.add) { S.add = null; return render(); }
      return void EV.call('close');
    }
    if (mod && (e.key === '1' || e.key === '2')) { e.preventDefault(); dispatch('tab', { dataset: { v: e.key === '1' ? 'people' : 'history' } }); return; }
    if (typing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const all = [...groups().waiting, ...groups().mine, ...groups().withMe];
      const i = all.findIndex((s) => s.id === S.sel);
      const n = all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (n && n.id !== S.sel) { e.preventDefault(); dispatch('sel', { dataset: { id: n.id } }); }
      return;
    }
    const s = S.sel && byId(S.sel);
    if (e.key === 'Enter' && s && pending(s) && !e.target.closest('button')) { e.preventDefault(); EV.call('invite.open', s.id); return; }
    if (mod && e.key === 'Backspace') {
      const row = e.target.closest && e.target.closest('[data-person]');
      if (row) {
        const sh = byId(row.dataset.share);
        const m = sh && memberList(sh).find((x) => x.id === row.dataset.person);
        if (m && personActions(sh, m).some((a) => a.id === 'remove')) { e.preventDefault(); ask({ kind: 'remove', share: sh.id, id: m.id }); }
      }
    }
  });

  // ---------- main ----------
  window.orbEnv.onChange(() => { refresh(); });
  window.orbEnv.onWin && window.orbEnv.onWin((msg) => {
    if (!msg) return;
    if (msg.type === 'streamer') { X.on = !!msg.on; render(); }
    if (msg.type === 'goto') {
      if (msg.select) S.sel = msg.select;
      S.tab = msg.tab === 'history' ? 'history' : 'people';
      refresh();
    }
  });
  (async () => {
    const init = await EV.call('init');
    if (init && init.names) EV.setup({ names: init.names, home: init.home });
    await snapshot();
    X.on = !!S.snap.streamer;
    S.recent = (await EV.call('recent')) || [];
    if (!Array.isArray(S.recent)) S.recent = [];
    await refresh();
  })();
})();
