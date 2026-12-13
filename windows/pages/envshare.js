'use strict';
// The Share sheet (the Mac's EnvShareSheet.swift): friends, files, names; one press shares. The values of the files never reach
// this page: envwindows.js keeps them and sends them to the engine's create (this page gets names and flags).
(() => {
  const { E, T, esc, ic, $, av, faces, tile, pathHTML, pill, btn, orbit, friendGrid, spin, splice } = window.EV;
  const EV = window.EV;
  const app = EV.mount('sheet');
  const q = new URLSearchParams(location.search);
  const folder = q.get('root') || '';

  const S = { stage: 'picking', friends: [], picked: new Set(), q: '', files: null, error: null, offline: false, progress: 0, root: folder, title: q.get('title') || '', shareId: null, invited: [] };
  let timer = null;

  const nVars = () => S.files.filter((f) => f.on).reduce((a, f) => a + f.vars.filter((v) => v.ok && !f.off.has(v.name)).length, 0);
  const nMine = (f) => f.vars.filter((v) => !v.ok || f.off.has(v.name)).length;
  const selected = () => (S.files || []).filter((f) => f.on);
  const picked = () => S.friends.filter((p) => S.picked.has(p.id));
  const fileWord = (n) => T('env.share.files', { count: n });
  const ready = () => S.picked.size > 0 && selected().some((f) => f.vars.some((v) => v.ok && !f.off.has(v.name))) && S.stage !== 'sharing';

  function goLabel() {
    const n = S.picked.size;
    if (!n) return E('share.sheet.go_none');
    if (n === 1) return E('share.sheet.go_one', { name: picked()[0].name });
    return E('share.sheet.go_other', { count: n });
  }

  function head(sending) {
    const title = EV.projectName(S.root || folder);
    return `<div class="ev-sh-head">${orbit({ title, id: S.root || folder, people: picked(), w: 8.5, ember: sending ? 'fast' : false, lit: sending })}
      <div><h2 class="t-l" id="shT" style="margin:0">${esc(E(sending ? 'share.sheet.sharing' : 'share.sheet.title'))}</h2>
        <div class="sub">${tile(title, S.root || folder, 1.25)}<b style="color:var(--hi);font-weight:650">${esc(title)}</b><span class="ev-path" style="color:var(--txt3)">${esc(EV.folder(S.root || folder))}</span></div></div><span></span></div>`;
  }

  function fileRow(f, i) {
    const mine = nMine(f);
    return `<div class="ev-file ${f.on ? '' : 'off'} ${f.open ? 'open' : ''}">
      <div class="row" role="checkbox" aria-checked="${f.on}" data-act="file" data-i="${i}" tabindex="0"><span class="ev-cb">${ic('check')}</span>
        <div style="min-width:0">${pathHTML(f.path)}${f.prod ? `<div class="hint">${ic('warn')}${esc(E('share.sheet.file.prodHint'))}</div>` : ''}</div>
        <div class="r">${mine ? `<span class="lock">${ic('lock')}${esc(T('env.share.sheet.file.onlyMe_' + (mine === 1 ? 'one' : 'other'), { count: mine }))}</span>` : ''}<button type="button" class="cnt" data-act="names" data-i="${i}" aria-expanded="${f.open}">${esc(T('env.variables', { count: f.vars.length }))} ${ic('chev-d')}</button></div></div>
      <div class="ev-names"><div><div class="in"><div class="t-s">${esc(E('share.sheet.namesHint'))}</div><div class="chips">${f.vars.map((v) => {
        const off = !v.ok || f.off.has(v.name);
        return `<button type="button" class="ev-nc" aria-pressed="${!off}" data-act="nc" data-i="${i}" data-n="${esc(v.name)}"${v.ok ? '' : ' disabled'} title="${esc(E(off ? 'kit.name.onlyMe' : 'kit.name.shared'))}">${ic('lock')}${esc(EV.aliasName(v.name))}</button>`;
      }).join('')}</div></div></div></div></div>`;
  }

  function doneHTML() {
    const names = S.invited.map((p) => p.name);
    const nV = nVars();
    const mineAll = selected().reduce((a, f) => a + nMine(f), 0);
    return `<div class="ev-sheetwin"><div class="ev-done">${orbit({ title: EV.projectName(S.root), id: S.root, people: S.invited, w: 19, lit: true, land: true, stamp: true })}
      <h2 class="t-xl ev-in-1" style="margin:0">${esc(E('share.sheet.shared'))}</h2>
      <p class="ev-in-2">${esc(T('env.share.sheet.done.text_' + (names.length === 1 ? 'one' : 'other'), { names: EV.list(names) }))}</p>
      <div class="rcpt ev-in-2">${pill('', 'doc', fileWord(selected().length))}${pill('', 'key', T('env.variables', { count: nV }))}${mineAll ? pill('', 'lock', T('env.share.sheet.file.onlyMe_' + (mineAll === 1 ? 'one' : 'other'), { count: mineAll })) : ''}</div>
      <div class="wholist ev-in-3"><div class="ev-group">${S.invited.map((p) => `<div class="ev-row" style="min-height:3rem">${av(p, 1.75)}<div><div class="who"><span class="nm">${esc(p.name)}</span><span class="tg">${esc(EV.tag(p.tag))}</span></div></div><div class="acts">${pill('wait', 'clock', E('kit.role.invited'))}</div></div>`).join('')}</div></div></div>
      <div class="ev-sh-foot"><div class="info">${ic('check')}<span>${esc(E('share.sheet.done.note'))}</span></div><div class="btns">${btn(E('share.sheet.done.people'), { act: 'people' })}${btn(E('share.sheet.done.ok'), { kind: 'pri', size: 'lg', act: 'close', kbd: '↩' })}</div></div></div>`;
  }

  function render() {
    if (!S.files) { app.innerHTML = `<div class="ev-sheetwin"><div class="ev-sh-body"><p class="ev-note">${esc(E('history.loading'))}</p></div></div>`; return; }
    if (S.stage === 'shared') { app.innerHTML = doneHTML(); return; }
    const sending = S.stage === 'sharing';
    const failed = S.stage === 'failed';
    const ql = S.q.trim().toLowerCase();
    const shown = ql ? S.friends.filter((p) => p.name.toLowerCase().includes(ql)) : S.friends;
    const fsel = selected();
    const mineAll = fsel.reduce((a, f) => a + nMine(f), 0);
    const focus = document.activeElement && document.activeElement.id === 'fq' ? { s: document.activeElement.selectionStart, e: document.activeElement.selectionEnd } : null;
    const body = !S.friends.length
      ? `<p class="ev-note">${ic('info')}${esc(E('share.sheet.noFriends'))}</p>`
      : friendGrid(shown, S.picked, { columns: 3 }) + (ql && !shown.length ? `<p class="ev-note">${esc(E('share.picker.none', { query: S.q }))}</p>` : '');
    const err = failed ? `<div class="ev-errband" role="alert"><span class="ico">${ic(S.offline ? 'wifi-off' : 'warn')}</span><div><b>${esc(S.offline ? E('share.sheet.offline.title') : S.error || E('share.err.failed'))}</b><p>${esc(E(S.offline ? 'share.sheet.offline.text' : 'share.sheet.failed.text'))}</p></div><span></span></div>` : '';
    const foot = sending
      ? `<div class="info prog" role="status"><div style="flex:1;min-width:0"><div class="ev-prog" style="--p:${Math.round(S.progress)}%"><i></i></div><span class="num">${esc(T('env.share.sheet.progress_' + (S.picked.size === 1 ? 'one' : 'other'), { files: fileWord(fsel.length), count: S.picked.size }))}</span></div></div>`
      : `<div class="info">${ic('lock')}<span>${esc(E('share.sheet.info'))}</span></div>`;
    app.innerHTML = `<div class="ev-sheetwin" role="dialog" aria-labelledby="shT">${sending ? `<div class="ev-beam" role="progressbar" aria-label="${esc(E('share.sheet.sharing'))}"></div>` : ''}
      ${head(sending)}
      <div class="ev-sh-body ${sending ? 'locked' : ''}" ${sending ? 'aria-busy="true"' : ''}>
        <div class="ev-sh-sec"><span class="lab">${esc(E('share.sheet.friends'))} <span class="n">${esc(E('share.sheet.chosen', { count: S.picked.size }))}</span></span><div class="right"><span class="num">${esc(T('env.share.picker.count_' + (S.friends.length === 1 ? 'one' : 'other'), { count: S.friends.length }))}</span><label class="ev-field">${ic('search')}<input id="fq" placeholder="${esc(E('share.sheet.search'))}" aria-label="${esc(E('share.sheet.search'))}" value="${esc(S.q)}"><kbd>Ctrl F</kbd></label></div></div>
        ${body}
        <div class="ev-sh-sec" style="margin-top:1.5rem"><span class="lab">${esc(E('share.sheet.files'))} <span class="n">${fsel.length} / ${S.files.length}</span></span><div class="right"><span class="num">${esc(T('env.share.sheet.going_' + (nVars() === 1 ? 'one' : 'other'), { count: nVars() }))}${mineAll ? ` · ${esc(T('env.share.sheet.file.onlyMe_' + (mineAll === 1 ? 'one' : 'other'), { count: mineAll }))}` : ''}</span></div></div>
        ${S.files.length ? `<div class="ev-group ev-files">${S.files.map(fileRow).join('')}</div>` : `<p class="ev-note">${ic('info')}${esc(E('share.sheet.noFiles'))}</p>`}
      </div>${err}
      <div class="ev-sh-foot">${foot}<div class="btns">${btn(E('kit.cancel'), { act: 'close', disabled: sending })}
        ${sending ? `<button type="button" class="ev-btn pri lg" disabled style="min-width:11rem">${spin()}${esc(E('share.sheet.sharing'))}</button>` : `<button type="button" class="ev-btn pri lg" data-act="go" ${ready() ? '' : 'aria-disabled="true"'} style="min-width:11rem">${failed ? ic('sync') + esc(E('share.sheet.retry')) : esc(goLabel()) + ' <span class="kbd">↩</span>'}</button>`}</div></div></div>`;
    if (focus) { const i = $('#fq'); if (i) { i.focus(); i.setSelectionRange(focus.s, focus.e); } }
  }

  async function go() {
    if (!ready()) return;
    S.stage = 'sharing'; S.progress = 6; S.error = null; S.offline = false; render();
    timer = setInterval(() => { S.progress += (90 - S.progress) * 0.04; const b = $('.ev-prog'); if (b) b.style.setProperty('--p', Math.round(S.progress) + '%'); }, 200);
    const choice = { members: [...S.picked], files: S.files.map((f) => ({ path: f.path, ticked: f.on, names: Object.fromEntries(f.vars.map((v) => [v.name, !f.off.has(v.name)])) })) };
    const r = await EV.call('share.go', choice);
    clearInterval(timer);
    if (r && r.ok) {
      S.progress = 100; S.shareId = r.shareId; S.invited = picked(); S.stage = 'shared'; render();
      return;
    }
    S.stage = 'failed'; S.error = r && r.error ? String(r.error) : null;
    S.offline = S.error === T('env.share.err.offline');
    render();
  }

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.getAttribute('aria-disabled') === 'true' || el.disabled) return;
    const d = el.dataset;
    switch (d.act) {
      case 'pick': if (S.stage === 'sharing') return; if (S.picked.has(d.id)) S.picked.delete(d.id); else S.picked.add(d.id); if (S.stage === 'failed') S.stage = 'picking'; return render();
      case 'file': if (e.target.closest('.cnt')) return; { const f = S.files[Number(d.i)]; f.on = !f.on; if (S.stage === 'failed') S.stage = 'picking'; return render(); }
      case 'names': { const f = S.files[Number(d.i)]; f.open = !f.open; return render(); }
      case 'nc': { const f = S.files[Number(d.i)]; if (f.off.has(d.n)) f.off.delete(d.n); else f.off.add(d.n); return render(); }
      case 'go': return go();
      case 'close': return void EV.call('close');
      case 'people': return void EV.call('share.people', S.shareId);
      default:
    }
  });
  document.addEventListener('input', (e) => { if (e.target.id === 'fq') { S.q = e.target.value; render(); } });
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Escape') { if (S.stage !== 'sharing') EV.call('close'); return; }
    if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); const i = $('#fq'); if (i) i.focus(); return; }
    if (S.stage === 'shared') { if (e.key === 'Enter') EV.call('close'); return; }
    const onFile = e.target.closest && e.target.closest('.ev-file .row');
    if (e.key === ' ' && onFile) { e.preventDefault(); onFile.click(); return; }
    if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && !(e.target.tagName === 'INPUT' && !mod && false)) { e.preventDefault(); go(); }
  });

  (async () => {
    const init = await EV.call('init');
    if (init && init.names) EV.setup({ names: init.names, home: init.home });
    let snap = window.orbEnv.snapshot();
    if (snap && snap.then) snap = await snap;
    EV.X.on = !!(snap && snap.streamer);
    S.friends = (snap && snap.friends) || [];
    render();
    const r = await EV.call('share.load', folder);
    if (!r || r.error) { S.files = []; S.error = r && r.error; render(); return; }
    S.root = r.root; S.title = r.title;
    S.files = r.files.map((f) => ({ path: f.path, prod: f.prod, on: !f.prod, open: false, off: new Set(), vars: f.vars }));
    render();
  })();
  window.orbEnv.onWin && window.orbEnv.onWin((m) => { if (m && m.type === 'streamer') { EV.X.on = !!m.on; render(); } });
  window.orbEnv.onChange(async () => { let s = window.orbEnv.snapshot(); if (s && s.then) s = await s; if (s) { S.friends = s.friends || S.friends; render(); } });
})();
