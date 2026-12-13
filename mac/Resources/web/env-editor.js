// The env view's text mode (EnvTextEditor.swift, env-editor.html): the .env file in Monaco, VS Code's own editor, behaving as
// VS Code's does on a Mac (its keys, its defaults: line numbers, minimap, whitespace shown in a selection, ⌘F, ⌘D, ⌥↑/↓, ⌘/ …).
//  - Colours: the app's theme, as Source Control's file editor wears it (file-editor.js defineTheme): the page gets the theme's
//    CSS variables from ThemeStore (the same script every page has, and its `themechange` when Settings switch the theme), and
//    the editor's colours and each token's role (a0…a15, code-fg) are read from them. The page itself is see-through, so
//    the env view's own colour shows.
//  - Colouring: VS Code's built-in dotenv grammar (extensions/dotenv/syntaxes/dotenv.tmLanguage.json), its patterns ported one for
//    one into the tokenizer below. Each token takes the role the file editor's highlighter (GitHub Dark Default's roles, git-editor.js)
//    gives that kind of token: comments a8, keywords (export, =, ${ }) a1, strings a14, numbers and ${NAME} inside a string a12,
//    names and ${NAME} outside a string a3, escapes inside a string a1, plain text code-fg.
//  - Font: the terminals' (window.__terminalLook, as RadarView passes it to every page that shows code).
// Only what could change a value is off: auto-closing, autocomplete, links, drops, rich copies.
// The text goes to and from the app through the "envEditor" message handler, nothing else leaves the page.
(() => {
  'use strict';

  // No worker comes from anywhere but the editor's own text (editor/workers.js): the page may not load one from a file.
  self.MonacoEnvironment = {
    getWorker: () => new Worker(URL.createObjectURL(new Blob([window.__monacoWorkers.editor], { type: 'text/javascript' })), { name: 'editor' }),
  };

  const post = (m) => window.webkit.messageHandlers.envEditor.postMessage(m);

  // ---------- VS Code's dotenv grammar ----------
  // Every line is looked at as vscode-textmate looks at it: with its "\n" added. A token is the innermost scope's name, or
  // none where the grammar names nothing. The three top patterns are tried in order at the line's start.
  // A token's name is its kind (comment, string: Monaco must know them for brackets and quotes) and its colour role.
  const S = {
    comment: 'comment.a8', assign: 'a1', num: 'a12', value: '',
    dq: 'string.a14', sq: 'string.a14', exp: 'a1', key: 'a3',
    iBegin: 'a1', iVar: 'a3', iEnd: 'a1', esc: 'string.a1',
    // The same parts inside a double-quoted string.
    sBegin: 'string.a1', sVar: 'string.a12', sEnd: 'string.a1',
  };
  const R = {
    fullComment: /^\s?(#.*$)\n/dm,
    numeric: /^([ \t]*(?:export[ \t]+)?[\w.-]+[ \t]*)(=)[ \t]*([+-]?[0-9](?:[0-9_]*[0-9])?(?:\.[0-9](?:[0-9_]*[0-9])?)?)[ \t]*(#.*)?$/dm,
    entry: /^\s?(.*?)\s?(\=)(.*)$/dm,
    keyPart: /(export\s)?(.*)/d,
    lineComment: /#.*$/gm,
    dq: /"(.*)"/gd,
    sq: /'(.*)'/g,
    interp: /(\$\{)(.*)(\})/gd,
    esc: /\\[nrtfb"'\\]|\\u[0123456789ABCDEF]{4}/g,
  };

  // Marks [from, to) of `out` (one scope per character, '' for none).
  const paint = (out, from, to, scope) => { for (let i = from; i < to; i++) out[i] = scope; };

  // The nested patterns of a capture, as TextMate runs them: from the left, at each place the one that starts first (the
  // earlier of the list when they start together).
  function scan(text, base, out, patterns, inherit) {
    let pos = 0;
    while (pos <= text.length) {
      let best = null;
      for (const p of patterns) {
        p.re.lastIndex = pos;
        const m = p.re.exec(text);
        if (m && (best === null || m.index < best.m.index)) best = { p, m };
      }
      if (!best || best.m[0].length === 0) break;
      const { p, m } = best;
      p.apply(m, base + m.index, out, inherit);
      pos = m.index + m[0].length;
    }
  }

  const escapes = (m, at, out) => paint(out, at, at + m[0].length, S.esc);
  const P_ESC = [{ re: R.esc, apply: escapes }];
  const P_INTERP = {
    re: R.interp,
    apply(m, at, out, inherit) {
      const [b, v, e] = m.indices.slice(1);
      const inString = inherit === S.dq;
      paint(out, at + b[0] - m.index, at + b[1] - m.index, inString ? S.sBegin : S.iBegin);
      paint(out, at + v[0] - m.index, at + v[1] - m.index, inString ? S.sVar : S.iVar);
      paint(out, at + e[0] - m.index, at + e[1] - m.index, inString ? S.sEnd : S.iEnd);
    },
  };
  const P_DQ = {
    re: R.dq,
    apply(m, at, out) {
      paint(out, at, at + m[0].length, S.dq);
      const [from, to] = m.indices[1];
      // Inside the quotes: interpolation and escapes, the earlier first.
      scan(m[1], at + (from - m.index), out, [P_INTERP_IN_STRING, ...P_ESC], S.dq);
    },
  };
  // (inside a string the interpolation's parts keep their own scopes)
  const P_INTERP_IN_STRING = P_INTERP;
  const P_SQ = { re: R.sq, apply: (m, at, out) => paint(out, at, at + m[0].length, S.sq) };
  const P_COMMENT = { re: R.lineComment, apply: (m, at, out) => paint(out, at, at + m[0].length, S.comment) };
  const VALUE = [P_COMMENT, P_DQ, P_SQ, P_INTERP];

  // The key part: `(export\s)?(.*)` from the start of the capture.
  function key(text, at, out) {
    const m = R.keyPart.exec(text);
    if (!m) return;
    if (m[1]) paint(out, at + m.indices[1][0], at + m.indices[1][1], S.exp);
    if (m[2]) paint(out, at + m.indices[2][0], at + m.indices[2][1], S.key);
  }

  function tokenizeLine(line) {
    const s = line + '\n';
    const out = new Array(line.length).fill('');
    let m = R.fullComment.exec(s);
    if (m) {
      paint(out, m.indices[1][0], Math.min(m.indices[1][1], line.length), S.comment);
    } else if ((m = R.numeric.exec(s))) {
      const [k, eq, num, com] = m.indices.slice(1);
      key(s.slice(k[0], k[1]), k[0], out);
      paint(out, eq[0], eq[1], S.assign);
      paint(out, num[0], num[1], S.num);
      if (com) paint(out, com[0], Math.min(com[1], line.length), S.comment);
    } else if ((m = R.entry.exec(s))) {
      const [k, eq, val] = m.indices.slice(1);
      key(s.slice(k[0], k[1]), k[0], out);
      paint(out, eq[0], eq[1], S.assign);
      const end = Math.min(val[1], line.length);
      paint(out, val[0], end, S.value);
      scan(s.slice(val[0], end), val[0], out, VALUE, S.value);
    }
    const tokens = [];
    let last = null;
    for (let i = 0; i < out.length; i++) {
      if (out[i] !== last) { tokens.push({ startIndex: i, scopes: out[i] }); last = out[i]; }
    }
    if (!tokens.length || tokens[0].startIndex !== 0) tokens.unshift({ startIndex: 0, scopes: '' });
    return tokens;
  }

  const STATE = { clone: () => STATE, equals: (o) => o === STATE };

  // ---------- the editor ----------
  monaco.languages.register({ id: 'dotenv', extensions: ['.env'], filenames: ['.env', '.flaskenv'], aliases: ['Dotenv'] });
  // extensions/dotenv/language-configuration.json, as it is.
  monaco.languages.setLanguageConfiguration('dotenv', {
    comments: { lineComment: '#' },
    brackets: [['{', '}'], ['[', ']'], ['(', ')']],
    autoClosingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '"', close: '"' }, { open: "'", close: "'" }],
    surroundingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '"', close: '"' }, { open: "'", close: "'" }],
  });
  monaco.languages.setTokensProvider('dotenv', {
    getInitialState: () => STATE,
    tokenize: (line) => ({ tokens: tokenizeLine(line), endState: STATE }),
  });
  
  // ---------- the theme: the app's colours as Monaco's (as file-editor.js's defineTheme) ----------
  const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(`--${n}`).trim();
  function hex(c) {
    let m = /^#([0-9a-f]{3})$/i.exec(c || '');
    if (m) return m[1].replace(/./g, (x) => x + x).toLowerCase();
    if ((m = /^#([0-9a-f]{6})/i.exec(c || ''))) return m[1].toLowerCase();
    if ((m = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(c || ''))) return m.slice(1, 4).map((x) => (+x).toString(16).padStart(2, '0')).join('');
    return null;
  }
  function defineTheme() {
    const v = (n, d) => hex(cssVar(n)) || d;
    const fg = v('code-fg', 'e6edf3'), bg = v('code-bg', '0d1117'), accent = v('accent', 'f88008'), sel = v('selection', accent);
    const amber = v('amber', 'ffd23f');
    const rules = [{ token: '', foreground: fg }];
    for (const role of ['a1', 'a3', 'a8', 'a12', 'a14']) {
      const color = v(role, fg);
      for (const kind of ['', 'comment.', 'string.']) rules.push({ token: kind + role, foreground: color });
    }
    const ansi = (n) => `#${v(n, fg)}`;
    monaco.editor.defineTheme('terminal', {
      base: 'vs-dark',
      inherit: true,
      rules,
      colors: {
        'editor.background': '#00000000',
        'editor.foreground': `#${fg}`,
        'editorCursor.foreground': `#${v('code-cursor', accent)}`,
        'editor.selectionBackground': `#${sel}55`,
        'editor.inactiveSelectionBackground': `#${sel}2e`,
        'editor.selectionHighlightBackground': `#${sel}22`,
        'editor.wordHighlightBackground': `#${fg}14`,
        'editor.wordHighlightStrongBackground': `#${fg}1f`,
        'editor.findMatchBackground': `#${amber}55`,
        'editor.findMatchHighlightBackground': `#${amber}26`,
        'editor.lineHighlightBackground': `#${fg}0a`,
        'editor.lineHighlightBorder': '#00000000',
        'editorLineNumber.foreground': `#${v('a8', '6e7681')}`,
        'editorLineNumber.activeForeground': `#${fg}`,
        'editorIndentGuide.background1': `#${fg}14`,
        'editorIndentGuide.activeBackground1': `#${fg}33`,
        'editorRuler.foreground': `#${fg}1a`,
        'editorWhitespace.foreground': `#${fg}26`,
        'editorBracketMatch.background': `#${accent}22`,
        'editorBracketMatch.border': `#${accent}88`,
        'editorBracketHighlight.foreground1': ansi('a12'),
        'editorBracketHighlight.foreground2': ansi('a2'),
        'editorBracketHighlight.foreground3': ansi('a3'),
        'editorBracketHighlight.foreground4': ansi('a9'),
        'editorBracketHighlight.foreground5': ansi('a13'),
        'editorBracketHighlight.foreground6': ansi('a14'),
        'editorGutter.background': '#00000000',
        'editorWidget.background': `#${bg}`,
        'editorWidget.border': `#${accent}44`,
        'editorSuggestWidget.background': `#${bg}`,
        'editorSuggestWidget.selectedBackground': `#${accent}33`,
        'editorHoverWidget.background': `#${bg}`,
        'editorStickyScroll.background': `#${bg}`,
        'editorStickyScrollHover.background': `#${bg}`,
        'minimap.background': '#00000000',
        'minimapSlider.background': `#${fg}14`,
        'scrollbarSlider.background': `#${fg}1f`,
        'scrollbarSlider.hoverBackground': `#${fg}33`,
        'scrollbarSlider.activeBackground': `#${accent}55`,
        'scrollbar.shadow': '#00000000',
        'editorOverviewRuler.border': '#00000000',
        'editorOverviewRuler.background': '#00000000',
        focusBorder: `#${accent}88`,
        'input.background': `#${bg}`,
        'inputOption.activeBorder': `#${accent}`,
        'list.activeSelectionBackground': `#${accent}33`,
        'list.hoverBackground': `#${accent}1a`,
        'quickInput.background': `#${bg}`,
        'editorError.foreground': `#${v('red', 'ff4d4d')}`,
        'editorWarning.foreground': `#${amber}`,
      },
    });
    monaco.editor.setTheme('terminal');
  }
  defineTheme();
  // Settings switched the theme: the page has the new variables (ThemeStore's __theme), the editor takes them without reopening.
  addEventListener('themechange', defineTheme);
  const LOOK = window.__terminalLook || { font: 'Menlo', size: 13 };

  const model = monaco.editor.createModel('', 'dotenv');
  // One line end in the editor; the app puts the file's own back (a paste is made to match).
  model.setEOL(monaco.editor.EndOfLineSequence.LF);
  const editor = monaco.editor.create(document.getElementById('ed'), {
    model,
    theme: 'terminal',
    // The terminals' font and size (WebKit has no family named SF Mono; the system one is ui-monospace).
    fontFamily: (LOOK.font === 'SF Mono' ? 'ui-monospace, "SF Mono"' : `"${LOOK.font}"`) + ', Menlo, monospace',
    fontSize: LOOK.size,
    automaticLayout: true,
    fixedOverflowWidgets: true,
    // Off, because each could change a value that was never touched:
    autoClosingBrackets: 'never', autoClosingQuotes: 'never', autoClosingOvertype: 'never', autoSurround: 'never',
    autoIndent: 'keep', formatOnType: false, formatOnPaste: false,
    quickSuggestions: false, suggestOnTriggerCharacters: false, wordBasedSuggestions: 'off', acceptSuggestionOnEnter: 'off',
    acceptSuggestionOnCommitCharacter: false, tabCompletion: 'off', snippetSuggestions: 'none', parameterHints: { enabled: false },
    inlineSuggest: { enabled: false }, suggest: { showWords: false },
    // Off, because nothing may leave the page or arrive in it:
    links: false, colorDecorators: false, dropIntoEditor: { enabled: false }, pasteAs: { enabled: false },
    // A copy is plain text only (no coloured HTML of a secret on the clipboard).
    copyWithSyntaxHighlighting: false,
    // The menu and the palette are off (see below); Turkish letters aren't flagged as look-alikes, as in the file editor.
    contextmenu: false,
    unicodeHighlight: { allowedLocales: { tr: true } },
  });

  // Every change is told at once, with the editor's version number: a text the app puts in knows which version it was meant for.
  // Where the cursor is (the footer's Ln, Col).
  editor.onDidChangeCursorPosition((e) => post({ type: 'cursor', line: e.position.lineNumber, col: e.position.column }));
  post({ type: 'cursor', line: 1, col: 1 });

  // The terminals' font picked in Settings (fonts.js tells the pages it reaches).
  addEventListener('terminallook', (e) => editor.updateOptions({ fontFamily: e.detail.fontFamily }));

  let silent = false, loaded = false;
  const send = (ack) => post({ type: 'change', text: model.getValue(), version: model.getVersionId(), ack: !!ack });
  model.onDidChangeContent(() => { if (!silent) send(); });

  // Esc that nothing in the editor used (Find, a multi-cursor, a suggestion…) goes to the app, which leaves the field.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) post({ type: 'escape' });
  });
  // No command palette (its words would be English only) and no menu on a right click (Monaco's has no Turkish, the web view's
  // own is not VS Code's): Find stays, with every key.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F1' || ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'p')) { e.stopPropagation(); }
  }, true);
  document.addEventListener('contextmenu', (e) => e.preventDefault(), true);

  // Copy and cut go through the app, which puts them on the clipboard marked as a secret (so clipboard managers skip them);
  // Monaco's own paste meaning is kept: what was copied with nothing selected (whole lines) pastes above the cursor's line, and
  // one piece per cursor goes back one per cursor. Only while the editor has the keyboard (Find and Replace keep their own).
  let memo = null;
  const eolOf = (t) => t.replace(/\r\n?/g, '\n');
  function clip(cut) {
    const count = model.getLineCount();
    const sels = [...(editor.getSelections() || [])].sort((x, y) => monaco.Range.compareRangesUsingStarts(x, y));
    if (!sels.length) return;
    const full = sels.every((x) => x.isEmpty());
    let parts, edits = [];
    if (full) {
      // Whole lines; cursors on the same or touching lines make one run.
      const lines = [...new Set(sels.map((x) => x.positionLineNumber))].sort((x, y) => x - y);
      const runs = [];
      for (const ln of lines) {
        const last = runs[runs.length - 1];
        if (last && ln <= last[1] + 1) last[1] = ln; else runs.push([ln, ln]);
      }
      parts = runs.map(([x, y]) => model.getValueInRange(new monaco.Range(x, 1, y, model.getLineMaxColumn(y))));
      for (const [x, y] of runs) {
        edits.push({ range: y < count ? new monaco.Range(x, 1, y + 1, 1)
          : x > 1 ? new monaco.Range(x - 1, model.getLineMaxColumn(x - 1), y, model.getLineMaxColumn(y)) : new monaco.Range(1, 1, y, model.getLineMaxColumn(y)), text: '' });
      }
    } else {
      parts = sels.map((x) => model.getValueInRange(x));
      edits = sels.filter((x) => !x.isEmpty()).map((x) => ({ range: x, text: '' }));
    }
    const text = full ? parts.join('\n') + '\n' : parts.join('\n');
    memo = { text, fullLine: full && parts.length === 1, parts: parts.length > 1 ? parts : null };
    post({ type: 'copy', text });
    if (cut && !editor.getOption(monaco.editor.EditorOption.readOnly) && edits.length) editor.executeEdits('cut', edits);
  }
  for (const [name, cut] of [['copy', false], ['cut', true]]) {
    document.addEventListener(name, (e) => {
      if (!editor.hasTextFocus()) return;
      e.preventDefault(); e.stopPropagation(); clip(cut);
    }, true);
  }
  document.addEventListener('paste', (e) => {
    if (!editor.hasTextFocus() || !memo) return;
    const text = e.clipboardData && e.clipboardData.getData('text/plain');
    if (text == null || eolOf(text) !== eolOf(memo.text)) return;
    e.preventDefault(); e.stopPropagation();
    editor.trigger('keyboard', 'paste', { text, pasteOnNewLine: memo.fullLine, multicursorText: memo.parts });
  }, true);

  window.EnvEditor = {
    // The app puts text in (a file read again, a friend's change). Meant for the version `v` it last saw: if the editor has moved
    // on since (a letter typed), it refuses and tells its own text again. The cursor and undo stay (a full-range edit).
    setText(t, v) {
      if (v != null && v !== model.getVersionId()) { send(); post({ type: 'stale' }); return; }
      if (t === model.getValue()) { send(true); return; }
      silent = true;
      try {
        if (!loaded) model.setValue(t);
        else {
          model.pushStackElement();
          model.pushEditOperations(editor.getSelections(), [{ range: model.getFullModelRange(), text: t }], () => null);
          model.pushStackElement();
        }
      } finally { silent = false; }
      loaded = true;
      send(true);
    },
    // The text as it is now (the app asks before a save, a switch, a copy).
    flush: () => model.getValue(),
    setReadOnly: (r) => editor.updateOptions({ readOnly: !!r }),
    setLabel: (l) => editor.updateOptions({ ariaLabel: String(l) }),
    reveal: (line) => { editor.setPosition({ lineNumber: line, column: 1 }); editor.revealLineInCenter(line); editor.focus(); },
    focus: () => editor.focus(),
  };
  post({ type: 'ready' });
})();
