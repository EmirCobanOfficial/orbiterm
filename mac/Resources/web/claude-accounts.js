// Several Claude accounts (the Mac app's ClaudeAccounts.swift / ClaudeAccountsBridge.swift; the plan and spec are in
// araştırma/claude-coklu-hesap/). Three places in the dashboard:
//  - the top bar's Claude columns: one per quota (accounts of one organization share it), the name cell a button;
//  - a plain click on one opens the limits popover (placed and closed like the ORB popover), where one-account users find
//    "Add another Claude account…";
//  - Settings > Claude's first group: the accounts, adding one (Claude's own sign-in in a terminal), renaming, removing.
// Rules it keeps: nothing here switches an account by itself; no usage endpoint is asked; no token is read.
(() => {
  const H = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.claudeAccounts;
  const call = (msg) => (H ? H.postMessage(msg) : Promise.reject(new Error('no bridge')));
  const E = (s) => (typeof esc === 'function' ? esc(s) : String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]));
  const HUES = ['255, 176, 87', '224, 132, 156', '255, 122, 69', '233, 196, 106'];

  let ACC = null; // the bridge's last answer: { multiple, accounts, signingIn }
  let popEl = null;
  let ringEl = null;
  let pendingAdd = false; // "Add Claude Account…" from the popover: Settings opens with the form
  let formOpen = false;
  let formError = '';
  let renaming = null;
  let menuFor = null;
  let watch = null;
  let busy = false; // an add or a sign-in asked for and not answered yet: a second click doesn't ask again

  const claudePools = () => (typeof limitsByAI === 'function' ? limitsByAI() : []).filter((a) => a.tool === 'Claude Code');
  const left = (w) => (typeof limitLeft === 'function' ? limitLeft(w) : null);
  const cls = (l) => (typeof limitClass === 'function' ? limitClass(l) : 'na');
  const when = (at, full) => (typeof resetAt === 'function' ? resetAt(at, full) : '');
  const hhmm = (ms) => I18N.fmtDate(new Date(ms), { hour: '2-digit', minute: '2-digit' });
  // The "default" tag sits on the account new terminals open with. The Mac app says which one that is (`forNew`: the
  // account picked last; a project with a pick of its own still opens with that one); an app that doesn't say it yet
  // keeps the tag on Claude Code's own account, as before.
  const remembers = () => !!(ACC && ACC.accounts && ACC.accounts.some((a) => a.forNew));
  const tagged = (a) => (remembers() ? !!a.forNew : !!a.isDefault);

  async function load() {
    try {
      ACC = await call({ type: 'state' });
    } catch {
      ACC = ACC || null;
    }
    return ACC;
  }

  // ---------- the top bar's columns ----------
  // The name cell of a Claude column. One account: "claude", as before. Two or more: its initials and labels too.
  function nameCell(a, title, gap) {
    const accs = a.accounts && a.accounts.length ? a.accounts : null;
    const inner = accs
      ? `<span class="ai">claude</span>${accs.map((x) => `<i class="ac" style="--ah:${E(x.hue)}">${E(x.initial)}</i>`).join('')}<em>${E(accs.map((x) => String(x.label).toLowerCase()).join(' · '))}</em>`
      : 'claude';
    const tip = accs ? `${title}\n${accs.map((x) => [x.label, x.email, x.plan && t('accounts.plan', { plan: x.plan })].filter(Boolean).join(' · ')).join('\n')}` : title;
    // The accessible name says whose column it is (the initials alone read as letters).
    const name = accs ? t('accounts.limits.ariaNamed', { names: accs.map((x) => x.label).join(', ') }) : t('accounts.limits.aria');
    return `<button type="button" class="lim-n lim-claude${accs ? ' acct' : ''}${gap ? ' gap-after' : ''}" title="${E(tip)}" aria-haspopup="dialog" aria-expanded="${popEl ? 'true' : 'false'}" aria-label="${E(name)}">${inner}</button>`;
  }

  function wire() {
    const box = document.getElementById('limits');
    if (!box || box.dataset.ca) return;
    box.dataset.ca = '1';
    box.addEventListener('click', (e) => {
      // detail 0: Return or Space on the column's button; the popover then takes the focus (its first action).
      if (e.target.closest('.lim-claude')) pop(e.detail === 0);
    });
  }

  // Called at the end of every renderLimits: the open state, the ring, a popover that is open follows the data.
  function after() {
    wire();
    const open = !!popEl;
    document.querySelectorAll('#limits button.lim-claude').forEach((b) => b.setAttribute('aria-expanded', open ? 'true' : 'false'));
    if (open) {
      fill();
      ring();
    }
  }

  function ring() {
    const cells = [...document.querySelectorAll('#limits .lim-claude')];
    if (!popEl || !cells.length) return ringEl && ringEl.remove(), (ringEl = null);
    const rs = cells.map((c) => c.getBoundingClientRect());
    const l = Math.min(...rs.map((r) => r.left)) - 5, r = Math.max(...rs.map((x) => x.right)) + 5;
    const t = Math.min(...rs.map((x) => x.top)) - 3, b = Math.max(...rs.map((x) => x.bottom)) + 3;
    if (!ringEl) {
      ringEl = document.createElement('div');
      ringEl.className = 'lim-ring';
      document.body.appendChild(ringEl);
    }
    Object.assign(ringEl.style, { left: `${l}px`, top: `${t}px`, width: `${r - l}px`, height: `${b - t}px` });
  }

  // ---------- the limits popover ----------
  const windowRow = (label, w, aria) => {
    const l = left(w);
    if (!w) return '';
    const word = l === null ? '' : l === 0 ? t('accounts.fillsAgain', { when: when(w.resetsAt, true) }) : t('accounts.resets', { when: when(w.resetsAt, true) });
    return `<div class="lp-w ${cls(l)}" aria-label="${E(aria)}"><span class="k">${label}</span><span class="bar">${l === null ? '' : `<i style="width:${l}%"></i>`}</span><b>${l === null ? '—' : I18N.fmtNumber((Math.round(l)) / 100, { style: 'percent' })}</b><small>${E(word)}</small></div>`;
  };

  function popHTML() {
    const pools = claudePools();
    const accounts = (ACC && ACC.accounts) || [];
    const byId = Object.fromEntries(accounts.map((a) => [a.id, a]));
    const at = Math.max(0, ...pools.map((p) => p.at || 0));
    let html = `<div class="lp-h">${E(t('accounts.limits.title'))}${at ? `<small>${E(t('accounts.asOf', { time: hhmm(at) }))}</small>` : ''}</div>`;
    const multi = pools.some((p) => p.accounts);
    const blocks = [];
    if (!multi) {
      const a = accounts[0] || { label: 'Claude', initial: 'C', hue: HUES[0] };
      blocks.push({ accs: [a], pool: pools[0] });
    } else {
      for (const p of pools) blocks.push({ accs: (p.accounts || []).map((x) => ({ ...byId[x.id], ...x })), pool: p });
    }
    for (const { accs, pool } of blocks) {
      accs.forEach((a, i) => {
        const sub = [a.email, a.plan && t('accounts.plan', { plan: a.plan }), a.orgName].filter(Boolean).join(' · ');
        html += `<div class="lp-acct"><div class="lp-top"><i class="ac" style="--ah:${E(a.hue)}">${E(a.initial)}</i><b>${E(a.label)}</b>${multi && tagged(a) ? `<em class="st-tag">${E(t('accounts.default'))}</em>` : ''}</div>${sub ? `<div class="lp-sub">${E(sub)}</div>` : ''}`;
        if (i === accs.length - 1) {
          const five = pool && windowRow(E(t('accounts.w.5h')), pool.fiveHour, t('accounts.w.5h.aria')), week = pool && windowRow(E(t('accounts.w.week')), pool.week, t('accounts.w.week.aria'));
          html += five || week ? five + week : `<div class="lp-sub">${E(t('accounts.noLimits'))}</div>`;
          if (accs.length > 1) html += `<div class="lp-sub">${E(t('accounts.sharedLimit'))}</div>`;
        }
        html += '</div>';
      });
    }
    const plus = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>';
    const gear = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><circle cx="8" cy="8" r="4.8"/></svg>';
    if (H) html += '<div class="lp-foot">' +
      (multi
        ? `<button type="button" class="lp-act" data-act="add">${plus}<span>${E(t('accounts.add.more'))}</span></button>`
        : `<button type="button" class="lp-act" data-act="add">${plus}<span>${E(t('accounts.add.another'))}<small>${E(t('accounts.add.another.sub'))}</small></span></button>`) +
      `<button type="button" class="lp-act" data-act="manage">${gear}<span>${E(t('accounts.manage'))}</span></button></div>`;
    return html;
  }

  function fill() {
    if (!popEl) return;
    // The page redraws the top bar on every state: the popover only when what it says changed, and a focused action keeps
    // the focus.
    const html = popHTML();
    if (html === popEl.__html) return;
    popEl.__html = html;
    const had = popEl.contains(document.activeElement) ? document.activeElement.dataset.act : null;
    popEl.innerHTML = html;
    if (had) popEl.querySelector(`.lp-act[data-act="${had}"]`)?.focus();
    popEl.querySelectorAll('.lp-act').forEach((b) => {
      b.onclick = () => {
        const add = b.dataset.act === 'add';
        close();
        openSettings(add);
      };
    });
  }

  function close(focus) {
    if (!popEl) return;
    popEl.remove();
    popEl = null;
    ringEl && ringEl.remove();
    ringEl = null;
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', key, true);
    document.querySelectorAll('#limits button.lim-claude').forEach((b) => b.setAttribute('aria-expanded', 'false'));
    if (focus) document.querySelector('#limits button.lim-claude')?.focus();
  }
  const outside = (e) => {
    if (popEl && !popEl.contains(e.target) && !e.target.closest('.lim-claude')) close();
  };
  const key = (e) => {
    if (e.key === 'Escape' && popEl) {
      e.stopPropagation();
      close(true);
    }
  };

  async function pop(kb) {
    if (popEl) return close(kb);
    const first = document.querySelector('#limits .lim-claude');
    if (!first) return;
    popEl = document.createElement('div');
    popEl.className = 'lim-pop';
    popEl.setAttribute('role', 'dialog');
    popEl.setAttribute('aria-label', t('accounts.limits.aria'));
    document.body.appendChild(popEl);
    fill();
    const place = () => {
      const box = document.getElementById('limits').getBoundingClientRect();
      const r = first.getBoundingClientRect();
      popEl.style.top = `${Math.round(box.bottom + 8)}px`;
      popEl.style.left = `${Math.max(8, Math.min(innerWidth - popEl.offsetWidth - 8, Math.round(r.left)))}px`;
    };
    place();
    ring();
    document.querySelectorAll('#limits button.lim-claude').forEach((b) => b.setAttribute('aria-expanded', 'true'));
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key, true);
    if (kb) popEl.querySelector('.lp-act')?.focus();
    await load();
    if (popEl) {
      fill();
      place();
    }
  }

  function openSettings(add) {
    pendingAdd = !!add;
    const c = window.Cloud;
    if (c && c.openSettings) c.openSettings('claude');
    else if (window.__radar && window.__radar.openSettings) window.__radar.openSettings();
    // Settings was already open on this category: nothing re-mounts it, so the form is opened here.
    if (add) setTimeout(() => document.querySelector('.st-accts') && mountSettings(document.querySelector('.mn-settings')), 250);
  }

  // ---------- Settings > Claude ----------
  const mount = () => document.querySelector('.mn-settings .ca-mount, .mn-settings .st-accts');
  const lim = (p) => {
    const f = p && p.fiveHour ? left(p.fiveHour) : null, w = p && p.week ? left(p.week) : null;
    const part = (k, v) => (v === null ? `${k} <i>—</i>` : `${k} <i class="${v < 20 ? 'hot' : ''}">${I18N.fmtNumber((Math.round(v)) / 100, { style: 'percent' })}</i>`);
    return `${part(E(t('accounts.lim.5h')), f)} · ${part(E(t('accounts.lim.week')), w)}`;
  };
  const poolOf = (a) => claudePools().find((p) => (p.accounts || []).some((x) => x.id === a.id)) || (claudePools().length === 1 && !claudePools()[0].accounts ? claudePools()[0] : null);

  function groupHTML() {
    const accounts = (ACC && ACC.accounts) || [];
    const signing = new Set((ACC && ACC.signingIn) || []);
    const multi = accounts.length > 1;
    let body = '';
    for (const a of accounts) {
      if (renaming === a.id) {
        body += `<div class="hk-row st-row ac-row"><i class="ac lg" style="--ah:${E(a.hue)}">${E(a.initial)}</i><span class="st-l"><b><input class="ac-rn" value="${E(a.label)}" maxlength="24" aria-label="${E(t('accounts.rename.aria'))}" spellcheck="false"></b></span><button type="button" class="st-btn ac-rn-ok">${E(t('accounts.save'))}</button><button type="button" class="st-btn ac-rn-no">${E(t('accounts.cancel'))}</button></div>`;
        continue;
      }
      if (signing.has(a.id)) {
        body += `<div class="hk-row st-row ac-row"><i class="ac lg" style="--ah:${E(a.hue)}">${E(a.initial)}</i><span class="st-l"><b>${E(a.label)}</b><span class="ac-wait"><i></i>${E(t('accounts.signingIn'))}</span></span><button type="button" class="st-btn ac-cancel" data-id="${E(a.id)}">${E(t('accounts.cancel'))}</button></div>`;
        continue;
      }
      const sub = [a.email, a.plan, a.orgName].filter(Boolean).join(' · ') || (a.isDefault ? t('accounts.own') : t('accounts.notSignedIn'));
      // `note`: something the user should know about this account (Windows: its settings are a copy, no Developer Mode).
      body += `<div class="hk-row st-row ac-row" data-id="${E(a.id)}"><i class="ac lg" style="--ah:${E(a.hue)}">${E(a.initial)}</i><span class="st-l"><b>${E(a.label)}${tagged(a) && multi ? `<em class="st-tag">${E(t('accounts.default'))}</em>` : ''}</b><small>${E(sub)}</small>${a.note ? `<small class="ac-note">${E(a.note)}</small>` : ''}</span>` +
        (a.signedIn ? `<span class="ac-lim">${lim(poolOf(a))}</span>` : `<button type="button" class="st-btn ac-again" data-id="${E(a.id)}">${E(t('accounts.signIn'))}</button>`) +
        `<button type="button" class="st-btn ac-more" data-id="${E(a.id)}" aria-label="${E(t('accounts.more.aria', { name: a.label }))}" aria-haspopup="menu">•••</button></div>`;
    }
    if (formOpen) {
      const taken = new Set(accounts.map((a) => a.hue));
      const hues = HUES.filter((h) => !taken.has(h)).concat(HUES.filter((h) => taken.has(h)));
      body += `<div class="ac-new"><h4>${E(t('accounts.new.title'))}</h4><p>${E(t('accounts.new.text'))}</p>` +
        `<label>${E(t('accounts.new.name'))} <input class="ac-name" value="${E(accounts.some((a) => ['work', t('accounts.new.workName').toLowerCase()].includes(a.label.toLowerCase())) ? t('accounts.new.defaultName') : '')}" maxlength="24" aria-label="${E(t('accounts.rename.aria'))}" spellcheck="false" autocomplete="off"><span class="sw" role="group" aria-label="${E(t('accounts.colour'))}">${hues.map((h, i) => `<i class="${i ? '' : 'on'}" data-h="${E(h)}" style="--ah:${E(h)}" role="button" tabindex="0" aria-pressed="${i ? 'false' : 'true'}" aria-label="${E(t('accounts.colour.n', { n: HUES.indexOf(h) + 1 }))}"></i>`).join('')}</span></label>` +
        `<div class="btns"><button type="button" class="st-btn primary ac-go">${E(t('accounts.new.go'))}</button><button type="button" class="st-btn ac-no">${E(t('accounts.cancel'))}</button></div>${formError ? `<p class="ac-err" role="alert">${E(formError)}</p>` : ''}</div>`;
    } else {
      body += `<button type="button" class="hk-row st-row ac-add ac-open"><span class="st-l"><b>+ ${E(t(multi ? 'accounts.add.btn.many' : 'accounts.add.btn.one'))}</b><small>${E(t('accounts.add.btn.sub'))}</small></span></button>`;
    }
    // An add or a sign-in that failed after the form closed (or without it): under the box, which keeps its padding.
    const err = !formOpen && formError ? `<p class="ac-err" role="alert">${E(formError)}</p>` : '';
    return `<section class="st-group st-accts"><h3 class="st-h">${E(t('accounts.group.title'))}</h3><div class="st-box">${body}</div>${err}` +
      `<p class="st-note">${E(t(remembers() ? 'accounts.group.note.last' : 'accounts.group.note'))}</p></section>`;
  }

  function bind(el) {
    const q = (s) => el.querySelector(s);
    // Whether it went through. The answer can come after a repaint (the sign-in poll, Cancel): paint finds the group again.
    const act = async (msg) => {
      let ok = true;
      try {
        ACC = await call(msg);
        formError = '';
      } catch (e) {
        formError = (e && e.message) || t('accounts.err.generic');
        ok = false;
      }
      paint(el);
      return ok;
    };
    // An add or a sign-in: one at a time. On success the page asks for the sign-in's progress; on an error the focus goes
    // back to the button that asked (`back`), and nothing repaints over the message.
    const ask = async (msg, back) => {
      if (busy) return;
      busy = true;
      try {
        if (await act(msg)) poll();
        else document.querySelector(`.mn-settings .st-accts ${back}`)?.focus();
      } finally {
        busy = false;
      }
    };
    el.querySelectorAll('.ac-open').forEach((b) => (b.onclick = () => ((formOpen = true), (formError = ''), paint(el), document.querySelector('.mn-settings .ac-name')?.focus())));
    q('.ac-no') && (q('.ac-no').onclick = () => ((formOpen = false), (formError = ''), paint(el)));
    q('.ac-go') && (q('.ac-go').onclick = async () => {
      const label = q('.ac-name').value.trim();
      const hue = q('.sw i.on')?.dataset.h;
      if (!label) return ((formError = t('accounts.err.noName')), paint(el), el.querySelector('.ac-name')?.focus());
      if (busy) return;
      formOpen = false;
      await ask({ type: 'add', label, hue }, '.ac-open');
    });
    q('.ac-name') && (q('.ac-name').onkeydown = (e) => {
      // A block body: an on* handler that returns false cancels the key, and that would be every letter.
      if (e.key === 'Enter') q('.ac-go').click();
    });
    el.querySelectorAll('.sw i').forEach((i) => {
      const pick = () => {
        el.querySelectorAll('.sw i').forEach((x) => {
          x.classList.toggle('on', x === i);
          x.setAttribute('aria-pressed', String(x === i));
        });
      };
      i.onclick = pick;
      i.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), pick());
      };
    });
    el.querySelectorAll('.ac-cancel').forEach((b) => (b.onclick = () => act({ type: 'cancelSignIn', id: b.dataset.id })));
    el.querySelectorAll('.ac-again').forEach((b) => (b.onclick = () => ask({ type: 'signIn', id: b.dataset.id }, `.ac-again[data-id="${CSS.escape(b.dataset.id)}"]`)));
    el.querySelectorAll('.ac-more').forEach((b) => (b.onclick = (e) => (e.stopPropagation(), moreMenu(el, b, act))));
    if (q('.ac-rn')) {
      q('.ac-rn').focus();
      q('.ac-rn').select();
      q('.ac-rn').onkeydown = (e) => {
        if (e.key === 'Enter') q('.ac-rn-ok').click();
        else if (e.key === 'Escape') q('.ac-rn-no').click();
      };
      q('.ac-rn-ok').onclick = async () => {
        const id = renaming;
        renaming = null;
        await act({ type: 'rename', id, label: q('.ac-rn').value });
      };
      q('.ac-rn-no').onclick = () => ((renaming = null), paint(el));
    }
  }

  // `act` is bind's: the menu sends the colour and the removal through it.
  function moreMenu(el, btn, act) {
    el.querySelector('.ac-menu')?.remove();
    const id = btn.dataset.id;
    const a = ACC.accounts.find((x) => x.id === id);
    if (!a) return;
    const m = document.createElement('div');
    m.className = 'ac-menu';
    m.setAttribute('role', 'menu');
    const items = [['rename', t('accounts.menu.rename')], ...HUES.map((h, i) => ['hue:' + h, `${t('accounts.colour.n', { n: i + 1 })}${a.hue === h ? ' ✓' : ''}`])];
    if (!a.isDefault) items.push(['remove', t('accounts.menu.remove')]);
    m.innerHTML = items.map(([k, lbl]) => `<button type="button" role="menuitem" data-k="${E(k)}"${k === 'remove' ? ' class="bad"' : ''}>${k.startsWith('hue:') ? `<i class="ac" style="--ah:${E(k.slice(4))};margin-right:6px">${E(a.initial)}</i>` : ''}${E(lbl)}</button>`).join('');
    const row = btn.closest('.ac-row');
    row.appendChild(m);
    m.style.right = '0';
    m.style.top = `${btn.offsetTop + btn.offsetHeight + 2}px`;
    const away = (e) => {
      if (!m.contains(e.target)) (m.remove(), document.removeEventListener('pointerdown', away, true));
    };
    setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
    // A menu's keys: up and down move, Esc closes it and gives the focus back to •••.
    m.addEventListener('keydown', (e) => {
      const items = [...m.querySelectorAll('button')];
      const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        m.remove();
        document.removeEventListener('pointerdown', away, true);
        btn.focus();
      }
    });
    m.querySelectorAll('button').forEach((b) => {
      b.onclick = async () => {
        const k = b.dataset.k;
        m.remove();
        document.removeEventListener('pointerdown', away, true);
        if (k === 'rename') return ((renaming = id), paint(el));
        if (k.startsWith('hue:')) return act({ type: 'hue', id, hue: k.slice(4) });
        if (k === 'remove') {
          const ok = typeof askBox === 'function' ? await askBox({ title: t('accounts.remove.title', { name: a.label }), text: t(window.__platform === 'win32' ? 'accounts.remove.text.win' : 'accounts.remove.text.mac'), ok: t('accounts.remove.ok') }) : true;
          if (ok) act({ type: 'remove', id });
        }
      };
    });
    m.querySelector('button')?.focus();
  }

  function paint(el) {
    if (!el.isConnected) el = mount();
    if (!el) return;
    el.outerHTML = groupHTML();
    const fresh = document.querySelector('.mn-settings .st-accts');
    if (fresh) bind(fresh);
  }

  // While a sign-in runs, the page asks the app for its state every few seconds (a local answer; the app asks Claude Code
  // for the email, never a usage endpoint).
  function poll() {
    clearInterval(watch);
    watch = setInterval(async () => {
      const el = document.querySelector('.mn-settings .st-accts');
      if (!el) return clearInterval(watch);
      await load();
      if (!(ACC && ACC.signingIn && ACC.signingIn.length)) clearInterval(watch);
      if (!el.querySelector('.ac-rn, .ac-name')) paint(el);
    }, 3000);
  }

  async function mountSettings(root) {
    const slot = (root || document).querySelector('.ca-mount, .st-accts');
    if (!slot || !H) return;
    formError = ''; // an earlier visit's error doesn't come back
    await load();
    if (pendingAdd) {
      formOpen = true;
      pendingAdd = false;
    }
    slot.outerHTML = groupHTML();
    const el = document.querySelector('.mn-settings .st-accts');
    if (el) {
      bind(el);
      if (formOpen) el.querySelector('.ac-name')?.focus();
      if (ACC && ACC.signingIn && ACC.signingIn.length) poll(el);
    }
  }

  window.ClaudeAcct = { on: !!H, nameCell, after, mountSettings, openSettings, pop, close, state: () => ACC, reload: load };
  if (H) {
    window.addEventListener('DOMContentLoaded', wire);
    wire();
  }
})();
