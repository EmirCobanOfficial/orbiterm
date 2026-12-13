'use strict';
// "Where should the files go?" (the Mac's EnvInviteView.swift: LinkModel and its window). The share's values live in envwindows.js's
// session; this page gets names, counts and flags and presses the buttons.
(() => {
  const { E, T, esc, ic, $, av, pathHTML, pill, varTag, btn, hand, spin, splice, confirm } = window.EV;
  const EV = window.EV;
  const app = EV.mount();
  const key = new URLSearchParams(location.search).get('session') || '';
  let L = null;
  let opt = 0;
  let leaveAsk = false;
  let busyAdd = false;

  const fileWord = (n) => T('env.share.files', { count: n });
  const varsWord = (n) => T('env.variables', { count: n });
  const ownerOf = (s) => (s && s.owner) || { id: '?', name: '?' };
  const kv = (p, n) => `${p}\u0001${n}`;

  function previewHTML() {
    if (!L.previews.length) return '';
    const rows = L.previews.map((p) => {
      const counts = [];
      if (p.creates) counts.push(pill('own', 'plus', E('invite.preview.create')));
      else if (!p.blind) {
        if (p.same) counts.push(pill('', '', E('invite.preview.same', { count: p.same })));
        if (p.different.length) counts.push(pill('adm', '', E('invite.preview.different', { count: p.different.length })));
        if (p.mine.length) counts.push(pill('', '', E('invite.preview.mine', { count: p.mine.length })));
      }
      if (p.noFolder) counts.push(pill('', '', E('invite.preview.skipped')));
      const pair = (n) => {
        const k = L.keep.includes(kv(p.path, n));
        return `<div class="ev-pair" role="radiogroup" aria-label="${esc(EV.aliasName(n))}"><button type="button" role="radio" aria-checked="${!k}" class="${k ? '' : 'pri'}" data-act="keep" data-p="${esc(p.path)}" data-n="${esc(n)}" data-v="0">${esc(E('invite.preview.theirs'))}</button><button type="button" role="radio" aria-checked="${k}" class="${k ? 'pri' : ''}" data-act="keep" data-p="${esc(p.path)}" data-n="${esc(n)}" data-v="1">${esc(E('invite.preview.keepMine'))}</button></div>`;
      };
      const diff = L.asking || L.previews.some((x) => x.different.length) ? p.different.map((n) => `<div class="line">${varTag(n)}${pair(n)}</div>`).join('') : '';
      const dang = p.noFolder ? '' : p.danger.map((n) => {
        const on = L.danger.includes(kv(p.path, n));
        return `<div class="danger"><span class="ico">${ic('danger')}</span><span>${splice(E('invite.preview.danger', { key: '{k}' }), { '{k}': varTag(n, true) })}</span><label role="checkbox" tabindex="0" aria-checked="${on}" data-act="danger" data-p="${esc(p.path)}" data-n="${esc(n)}"><span class="ev-cb">${ic('check')}</span>${esc(E('invite.preview.dangerAdd'))}</label></div>`;
      }).join('');
      const what = p.noFolder ? `<div class="what">${ic('info')}${esc(E('invite.preview.noFolder', { dir: EV.aliasDir(p.noFolder), file: EV.aliasPath(p.path).split('/').pop() }))}</div>`
        : p.creates ? `<div class="what">${ic('info')}${esc(E(p.blind || p.total === 0 ? 'invite.preview.createdBlind' : 'invite.preview.created', { file: EV.aliasPath(p.path), vars: varsWord(p.total) }))}</div>` : '';
      const mine = p.mine.length ? `<div class="what">${ic('lock')}<span>${esc(T('env.invite.preview.onlyMine_' + (p.mine.length === 1 ? 'one' : 'other'), { names: EV.list(p.mine.map(EV.aliasName)) }))}</span></div>` : '';
      return `<div class="ev-pv"><div class="h">${ic(p.creates ? 'doc-plus' : 'doc')}${pathHTML(p.path)}<span class="counts">${counts.join('')}</span></div>${diff}${dang}${mine}${what}</div>`;
    }).join('');
    return `<div class="ev-sec-h"><span class="lab">${esc(E('invite.preview'))}</span><span class="t-s" style="color:var(--txt3)">${esc(E('invite.preview.note'))}</span></div><div class="ev-group">${rows}</div>`;
  }

  function folderHTML() {
    if (!L.searched) return `<div class="ev-group"><div class="ev-om"><span class="t-s" style="color:var(--txt3)">${spin()} ${esc(E('invite.folder.searching'))}</span></div></div>`;
    const c = L.candidates;
    const picked = L.root && !c.some((x) => x.root === L.root) ? [{ root: L.root, same: false, worktree: false, mine: true }] : [];
    const list = [...c, ...picked];
    if (!list.length) {
      return `<div class="ev-group"><div style="display:grid;grid-template-columns:auto 1fr auto;gap:1rem;align-items:center;padding:1rem 1rem 1rem 1.125rem"><span class="sico" style="display:grid;place-items:center;width:2.5rem;height:2.5rem;border-radius:.75rem;background:rgba(var(--deep-rgb),.5);color:var(--txt3);border:1px dashed var(--faint)">${ic('folder')}</span>
        <div><b style="color:var(--hi);font-weight:650">${esc(E('invite.folder.none.title'))}</b><p class="t-s" style="margin:.1875rem 0 0;color:var(--txt3)">${esc(E('invite.folder.none.text'))}</p></div>${btn(E('invite.folder.choose'), { size: 'sm', icon: 'folder', act: 'pick' })}</div></div>`;
    }
    const sel = list.findIndex((x) => x.root === L.root);
    return `<div class="ev-group" role="radiogroup" aria-label="${esc(E('invite.folder'))}">${list.map((o, k) => {
      const why = o.mine ? E('invite.folder.picked') : o.same ? E(o.worktree ? 'invite.folder.same.worktree' : 'invite.folder.same.matched') : E('invite.folder.maybe.why');
      return `<button type="button" class="ev-opt" role="radio" aria-checked="${k === sel}" data-act="choose" data-root="${esc(o.root)}"><span class="ev-radio"></span><span class="fold">${ic('folder')}</span>
        <span style="min-width:0"><span class="ev-path" style="display:block">${esc(EV.folder(o.root))}</span><span class="why" style="display:block">${esc(why)}</span></span>${o.same ? pill('own', 'check', E('invite.folder.same')) : pill('', '', E('invite.folder.maybe'))}</button>`;
    }).join('')}<div style="display:flex;justify-content:flex-end;padding:.5rem .75rem;box-shadow:inset 0 1px 0 var(--ev-hair)">${btn(E('invite.folder.other'), { size: 'xs', icon: 'folder', act: 'pick' })}</div></div>${L.linkedElsewhere ? `<p class="ev-link-err">${ic('warn')}${esc(E('invite.folder.linked'))}</p>` : ''}`;
  }

  function doneHTML() {
    const o = L.outcome;
    const s = L.share || {};
    const parts = [];
    if (o.updated.length) parts.push(E('invite.done.updated', { files: EV.list(o.updated.map(EV.aliasPath)) }));
    if (o.created.length) parts.push(E('invite.done.created', { files: EV.list(o.created.map(EV.aliasPath)) }));
    if (o.kept.length) parts.push(T('env.invite.done.kept_' + (o.kept.length === 1 ? 'one' : 'other'), { names: EV.list(o.kept.slice(0, 3).map(EV.aliasName)) }) + (o.kept.length > 3 ? ' ' + E('invite.done.more', { count: o.kept.length - 3 }) : ''));
    return `<div class="ev-linkwin"><div class="ev-sec-h" style="margin-top:2.5rem"></div>
      <div class="ev-okband" role="status"><span class="ico">${ic('check')}</span><div><b>${esc(E('invite.done.title', { root: EV.folder(o.root) }))}</b><p>${esc(parts.join(' · '))}</p></div>${btn(E('invite.done.open'), { size: 'sm', icon: 'terminal', act: 'openEnv' })}</div>
      <header class="ev-head" style="grid-template-columns:auto 1fr;padding-top:1.5rem">${hand(ownerOf(s), EV.shown(s.title || ''), s.id || '', 3)}<div><h2 class="t-l" style="margin:0">${esc(EV.shown(s.title || ''))}</h2></div></header>
      <div class="grow"></div><div class="ev-foot">${btn(E('invite.done.close'), { kind: 'pri', size: 'lg', act: 'close' })}</div></div>`;
  }

  function render() {
    if (!L) return;
    if (!L.share) { app.innerHTML = '<div class="ev-linkwin"></div>'; return; }
    document.title = E('invite.window.title');
    if (L.phase === 'done' && L.outcome) { app.innerHTML = doneHTML(); return; }
    const s = L.share;
    const by = s.invitedBy || ownerOf(s);
    const adding = L.phase === 'adding' || busyAdd;
    const canAdd = !!L.root && !L.linkedElsewhere && !adding && L.previews.length > 0;
    const leaveLabel = L.canLeave ? E('invite.leave') : E('invite.notHere');
    app.innerHTML = `<div class="ev-linkwin"><header class="ev-head" style="grid-template-columns:auto 1fr;padding-bottom:1.75rem;padding-top:2rem">${hand(by, EV.shown(s.title), s.id, 3)}
      <div style="min-width:0"><h2 class="t-l" style="margin:0">${esc(E('invite.title'))}</h2><div class="facts" style="margin-top:.375rem"><span>${EV.stress(E('invite.from', { name: by.name, title: EV.shown(s.title) }), by.name)}</span><i class="dot"></i><span>${EV.stress(fileWord((s.files || []).length), String((s.files || []).length))}</span></div></div></header>
      <div class="ev-sec-h"><span class="lab">${esc(E('invite.folder'))}</span>${L.candidates.length ? `<span class="t-s" style="color:var(--txt3)">${esc(T('env.invite.folder.found_' + (L.candidates.length === 1 ? 'one' : 'other'), { count: L.candidates.length }))}</span>` : ''}</div>
      ${folderHTML()}${previewHTML()}
      <div class="grow"></div>
      ${L.asking ? `<p class="ev-ask">${ic('warn')}${esc(E('invite.ask'))}</p>` : ''}
      ${L.error ? `<p class="ev-link-err">${ic('warn')}${esc(L.error)}</p>` : ''}
      <div class="ev-foot">${btn(leaveLabel, { kind: 'ghost red', act: L.canLeave ? 'leaveAsk' : 'notHere', title: L.canLeave ? '' : E('invite.notHere.help'), disabled: adding })}<span class="sp"></span>
        ${btn(E('invite.later'), { act: 'close', title: E(L.accepted ? 'invite.later.help' : 'invite.later.help.waiting'), disabled: adding })}
        ${adding ? `<button type="button" class="ev-btn lg pri" disabled>${spin()}${esc(E('invite.adding'))}</button>` : `<button type="button" class="ev-btn lg pri" data-act="add" ${canAdd ? '' : 'aria-disabled="true"'}>${ic('check')}${esc(E('invite.add'))}</button>`}
        ${leaveAsk ? confirm({ open: true, icon: L.joined ? 'door' : 'xmark', title: L.joined ? E('invite.leave.title', { title: EV.shown(s.title) }) : E('invite.decline.title'), text: L.joined ? E('invite.leave.text') : E('invite.decline.text', { name: by.name }), ok: E(L.joined ? 'invite.leave.go' : 'invite.decline.go'), act: 'leaveGo', error: L.leaveError || '', busy: L.leaveBusy, busyText: E('invite.leave.busy') }) : ''}</div></div>`;
  }

  async function sync(r) {
    if (r && !r.error) { L = r; if (r.closed) return void EV.call('close'); }
    render();
  }
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
    const d = el.dataset;
    switch (d.act) {
      case 'choose': return sync(await EV.call('link.choose', key, d.root));
      case 'pick': return sync(await EV.call('link.pick', key));
      case 'keep': return sync(await EV.call('link.keep', key, d.p, d.n, d.v === '1'));
      case 'danger': return sync(await EV.call('link.danger', key, d.p, d.n, !L.danger.includes(kv(d.p, d.n))));
      case 'add': busyAdd = true; render(); { const r = await EV.call('link.add', key); busyAdd = false; return sync(r); }
      case 'leaveAsk': leaveAsk = true; return render();
      case 'cancel': leaveAsk = false; return render();
      case 'leaveGo': return sync(await EV.call('link.leave', key));
      case 'notHere': await EV.call('link.notHere', key); return void EV.call('close');
      case 'openEnv': await EV.call('openEnv', L.outcome.root); return void EV.call('close');
      case 'close': return void EV.call('close');
      default:
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (leaveAsk) { leaveAsk = false; render(); } else EV.call('close'); return; }
    if ((e.key === ' ' || e.key === 'Enter') && e.target.getAttribute && e.target.getAttribute('data-act') === 'danger') { e.preventDefault(); e.target.click(); return; }
    if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && L && L.phase === 'choosing') { e.preventDefault(); const b = $('[data-act="add"]'); if (b) b.click(); }
  });
  window.addEventListener('beforeunload', () => { EV.call('link.end', key); });
  window.orbEnv.onWin && window.orbEnv.onWin((m) => {
    if (!m) return;
    if (m.type === 'link' && m.key === key) { L = m.state; render(); }
    if (m.type === 'streamer') { EV.X.on = !!m.on; render(); }
  });
  (async () => {
    const init = await EV.call('init');
    if (init && init.names) EV.setup({ names: init.names, home: init.home });
    let snap = window.orbEnv.snapshot();
    if (snap && snap.then) snap = await snap;
    EV.X.on = !!(snap && snap.streamer);
    L = await EV.call('link.state', key);
    if (L && !L.error) render();
    const r = await EV.call('link.load', key);
    if (r && !r.error) { L = r; render(); }
  })();
})();
