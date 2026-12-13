import AppKit
import SwiftUI

// The env button's view (the header's "env", ChatWindowController.toggleEnv): the env files under the terminal's folder, as a
// tab-like view over the terminal, inside the same window. One file opens at once; several first show a list. Values are
// masked until the user opens them, and always in streamer and party mode. What a file holds stays in this model: it is
// never logged, put in a note or given to the AI tools, and the model goes away when the view is left. A file is sent only when
// the user shares it with friends (the Share button, EnvSync.swift): then its variables go to the API, which keeps them encrypted.

@MainActor
final class EnvModel: ObservableObject {
    enum Phase { case scanning, empty, picker, editor }
    enum Notice: Equatable { case saved, reloaded, changedOnDisk, copiedAll(Int), error(String) }

    let root: String
    @Published var phase = Phase.scanning
    @Published var files: [EnvFiles.Found] = []
    @Published var truncated = false
    @Published var query = ""
    @Published var selection = 0
    @Published var openRel: String?
    @Published var lines: [EnvFiles.Line] = []
    @Published var dirty = false
    @Published var notice: Notice?
    @Published var revealed = Set<UUID>()
    @Published var revealAll = false
    @Published var copied: UUID?
    /// More than one file was found: the editor has a way back to the list.
    @Published var hasList = false
    /// The file is hard-linked (shared with another name): shown and copied, not changed.
    @Published var locked = false
    /// The text view: the file as .env text, edited as it is; back in the rows (or at a save) it is parsed again.
    @Published var textMode = false
    @Published var draft = ""
    private var draftBase = ""
    /// Each physical line of `draftBase` and its own line end, so a line nobody touched keeps it.
    private var baseLines: [String] = []
    private var baseEols: [String] = []
    /// The file has a lone CR (a line end by itself, inside a value): the text view would break a line there, so it only shows.
    @Published var textLoneCR = false
    /// The names the draft holds (for the share bands in the text view), kept a moment behind the typing.
    @Published var textKeys: [String] = []
    /// The editor's cursor (the footer's "Ln 3, Col 7").
    @Published var cursorLine = 1
    @Published var cursorCol = 1
    private var keysWork: DispatchWorkItem?
    /// Set by the text view: the editor's live text (asked before a save, a switch, a copy), and a way to put the cursor on a line.
    var flushLive: ((@escaping (String?) -> Void) -> Void)?
    var revealLine: ((Int) -> Void)?
    private var crlf = false, finalNewline = true, bom = false
    private var base: Double = 0
    private var loadToken = 0
    private var noticeWork: DispatchWorkItem?
    private var copiedWork: DispatchWorkItem?
    var onLeave: () -> Void = {}
    var onTitle: () -> Void = {}
    /// The "Files" button: the window asks about unsaved changes first.
    var onBack: () -> Void = {}

    init(root: String) {
        self.root = root
        EnvSync.shared.register(self)
        EnvSync.shared.viewOpened(folder: root)
    }

    /// The shared env wrote this file (a friend's change): shown again, unless something here isn't saved.
    func syncWritten(root shareRoot: String, path: String) {
        guard !dirty, let rel = openRel, let l = EnvSync.shared.link(for: root), l.root == shareRoot, EnvSync.shared.sharePath(l, rel) == path else { return }
        reload()
    }

    // MARK: files

    func scan(refresh: Bool = false) {
        if !refresh { phase = .scanning }
        let root = root
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let found = EnvFiles.discover(in: root)
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard let self else { return }
                    self.files = found.files
                    self.truncated = found.truncated
                    self.selection = 0
                    switch found.files.count {
                    case 0: if self.openRel == nil { self.phase = .empty }
                    case 1:
                        self.hasList = false
                        if self.openRel != found.files[0].rel || self.phase != .editor { self.open(found.files[0]) }
                    default:
                        self.hasList = true
                        // Still in a file after a refresh (the view was shown again): it stays.
                        if self.openRel == nil || !found.files.contains(where: { $0.rel == self.openRel }) { self.openRel = nil; self.phase = .picker }
                    }
                }
            }
        }
    }

    var shown: [EnvFiles.Found] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return q.isEmpty ? files : files.filter { ($0.folder + "/" + $0.name).lowercased().contains(q) }
    }

    func moveSelection(_ step: Int) {
        let n = shown.count
        guard n > 0 else { return }
        selection = min(n - 1, max(0, selection + step))
    }

    func openSelected() {
        let list = shown
        if list.indices.contains(selection) { open(list[selection]) }
    }

    /// Reads and parses off the main thread (a big or odd file must not stall the app); the newest ask wins.
    private func fetch(_ rel: String, then: @escaping (EnvFiles.Content, [EnvFiles.Line]) -> Void, failed: @escaping (Error) -> Void) {
        loadToken += 1
        let token = loadToken, root = root
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let result = Result { () -> (EnvFiles.Content, [EnvFiles.Line]) in
                let c = try EnvFiles.read(rel, in: root)
                return (c, EnvFiles.parse(c.text))
            }
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard let self, self.loadToken == token else { return }
                    switch result {
                    case .success(let r): then(r.0, r.1)
                    case .failure(let e): failed(e)
                    }
                }
            }
        }
    }

    func open(_ f: EnvFiles.Found) {
        phase = .scanning
        fetch(f.rel, then: { [weak self] c, lines in self?.load(c, lines, rel: f.rel) }, failed: { [weak self] e in
            guard let self else { return }
            // A file that wouldn't open leaves no text view behind for the next one.
            self.textMode = false
            self.draft = ""
            self.draftBase = ""
            self.textLoneCR = false
            self.textKeys = []
            self.openRel = nil
            self.phase = self.hasList ? .picker : .empty
            self.say(.error(Self.words(e)))
        })
    }

    private func load(_ c: EnvFiles.Content, _ parsed: [EnvFiles.Line], rel: String) {
        openRel = rel
        lines = parsed
        crlf = parsed.first?.eol == "\r\n"
        finalNewline = c.text.isEmpty || c.text.utf8.last == 0x0A
        bom = c.bom
        base = c.mtime
        locked = files.first(where: { $0.rel == rel })?.hardLinked ?? false
        dirty = false
        revealed = []
        revealAll = false
        notice = nil
        // The file opens straight in the editor, as in VS Code.
        textMode = true
        fillDraft()
        phase = .editor
        onTitle()
        EnvSync.shared.editorSettled(folder: root)
    }

    /// Back to the list (the caller has asked about unsaved changes).
    func backToList() {
        forgetFile()
        phase = .picker
        onTitle()
    }

    func forgetFile() {
        textMode = false
        draft = ""
        draftBase = ""
        textLoneCR = false
        textKeys = []
        openRel = nil
        lines = []
        dirty = false
        revealed = []
        revealAll = false
        notice = nil
        EnvSync.shared.editorSettled(folder: root)
    }

    /// The text as it would be saved now.
    var text: String { EnvFiles.text(of: cleaned, crlf: crlf, finalNewline: finalNewline) }

    // MARK: the text view

    /// Runs `then` with the editor's live text taken in first: what was typed a moment ago may not have been told yet.
    private func withLive(_ then: @escaping () -> Void) {
        guard textMode, let flush = flushLive else { then(); return }
        flush { [weak self] t in
            MainActor.assumeIsolated {
                if let self, let t { self.typed(t) }
                then()
            }
        }
    }

    /// What the editor holds now (it tells at every change).
    func typed(_ s: String) {
        // Never the masked display text of streamer mode: that is only drawn, it is not the file.
        guard textMode, openRel != nil, !locked, !textLoneCR, !Streamer.on, s != draft else { return }
        // Belt and braces: a text that is the masked display, or has a value that is only the mask, is never the file.
        if s == maskedDisplay || EnvFiles.parse(s.replacingOccurrences(of: "\r\n", with: "\n")).contains(where: { $0.kind == .pair && $0.value == "•••••••••" }) { return }
        draft = s
        dirty = true
        if notice == .saved { notice = nil }
        scheduleKeys()
    }

    /// The editor refused a text put in (it had been typed in meanwhile): the disk or a friend changed the file, so a save must ask first.
    func remoteRefused() {
        base = 0
        notice = .changedOnDisk
    }

    /// Saves with the editor's live text taken in first, and answers whether it saved: for the window's questions, which need the
    /// answer at once (the run loop turns for a moment, at most a second, while the editor answers).
    func saveFlushed() -> Bool {
        if textMode, let flush = flushLive {
            var answered = false
            flush { [weak self] t in
                MainActor.assumeIsolated { if let self, let t { self.typed(t) }; answered = true }
            }
            let end = Date().addingTimeInterval(1)
            while !answered, Date() < end { RunLoop.current.run(mode: .default, before: Date().addingTimeInterval(0.01)) }
        }
        return save()
    }

    /// Saves what the editor holds now (the buttons and ⌘S; the window's own questions use `save`).
    func saveLive(force: Bool = false) {
        withLive { [weak self] in self?.save(force: force) }
    }

    // The text view holds \n only; each line's own end is put back when it is parsed.
    private func fillDraft() {
        let ls = cleaned
        draft = text.replacingOccurrences(of: "\r\n", with: "\n")
        draftBase = draft
        textLoneCR = text.range(of: "\r(?!\n)", options: .regularExpression) != nil
        baseLines = draft.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        baseEols = eols(of: ls)
        updateKeys()
    }

    /// What was typed becomes the lines (the same parser the rows use), each written back as typed: comments, quotes,
    /// `export`, multi-line values. A line nobody touched keeps its own line end; a new or changed one takes the file's.
    /// Nothing typed: the lines stay as they are.
    private func applyDraft(force: Bool = false) -> Bool {
        guard textMode || force, draft != draftBase else { return true }
        let now = draft.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        let old = baseLines
        let known = baseEols.count == max(0, old.count - 1) || baseEols.count == old.count
        var pre = 0
        while pre < old.count, pre < now.count, old[pre] == now[pre] { pre += 1 }
        var suf = 0
        while suf < old.count - pre, suf < now.count - pre, old[old.count - 1 - suf] == now[now.count - 1 - suf] { suf += 1 }
        let main = crlf ? "\r\n" : "\n"
        var t = ""
        for (i, line) in now.enumerated() {
            if i == now.count - 1 { t += line; break }
            var eol = main
            if known {
                if i < pre, i < baseEols.count { eol = baseEols[i] }
                else if i >= now.count - suf { let j = old.count - (now.count - i); if baseEols.indices.contains(j) { eol = baseEols[j] } }
            }
            t += line + eol
        }
        guard t.utf8.count + (bom ? 3 : 0) <= EnvFiles.maxSize else { say(.error(L("env.err.tooBig"))); return false }
        lines = EnvFiles.parse(t)
        finalNewline = t.isEmpty || t.utf8.last == 0x0A
        draftBase = draft
        baseLines = now
        baseEols = eols(of: cleaned)
        dirty = true
        return true
    }

    /// The line end of each physical line these lines are written as (a multi-line value takes its first line's).
    private func eols(of ls: [EnvFiles.Line]) -> [String] {
        var out: [String] = []
        for l in ls {
            // The last line of a file with no final newline has no line end of its own: the file's main one.
            let eol = l.eol.isEmpty || (!finalNewline && l.id == ls.last?.id) ? (crlf ? "\r\n" : "\n") : l.eol
            out += Array(repeating: eol, count: EnvFiles.serialize(l).filter { $0 == "\n" }.count + 1)
        }
        return out
    }

    /// The names in the draft, a moment after the last key (the share bands look at them).
    private func scheduleKeys() {
        keysWork?.cancel()
        guard EnvSync.shared.link(for: root) != nil else { return }
        let work = DispatchWorkItem { [weak self] in MainActor.assumeIsolated { self?.updateKeys() } }
        keysWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3, execute: work)
    }

    private func updateKeys() {
        guard textMode, EnvSync.shared.link(for: root) != nil else { if !textKeys.isEmpty { textKeys = [] }; return }
        var seen = Set<String>(), out: [String] = []
        for l in EnvFiles.parse(draft.replacingOccurrences(of: "\r\n", with: "\n")) where l.kind == .pair && !l.key.isEmpty {
            if seen.insert(l.key).inserted { out.append(l.key) }
        }
        textKeys = out
    }

    /// A line that is written like NAME=value but whose NAME can't be one (`1KEY=x`, `=secret`): the first, with its line number.
    private func badAssignment(_ ls: [EnvFiles.Line]) -> String? {
        var n = 1
        for l in ls {
            defer { n += l.raw.filter { $0 == "\n" }.count + 1 }
            guard l.kind == .other else { continue }
            let t = l.raw.trimmingCharacters(in: .whitespaces)
            guard !t.hasPrefix("#"), let eq = t.firstIndex(of: "=") else { continue }
            var name = t[t.startIndex..<eq].trimmingCharacters(in: .whitespaces)
            if name.hasPrefix("export ") { name = String(name.dropFirst(7)).trimmingCharacters(in: .whitespaces) }
            if name.contains(where: { $0 == " " || $0 == "\t" }) || EnvFiles.validKey(name) { continue }
            revealLine?(n)
            return L("env.err.line", ["line": n, "message": name.isEmpty ? L("env.err.noName") : L("env.err.badName", ["key": name])])
        }
        return nil
    }

    private var cleaned: [EnvFiles.Line] {
        lines.filter { !($0.kind == .pair && $0.key.isEmpty && $0.value.isEmpty && $0.raw.isEmpty) }
    }

    @discardableResult
    func save(force: Bool = false) -> Bool {
        guard let rel = openRel else { return false }
        if locked { say(.error(L("env.err.hardLinked"))); return false }
        guard applyDraft() else { return false }
        if textMode, let message = badAssignment(lines) { say(.error(message)); return false }
        if let bad = cleaned.first(where: { $0.kind == .pair && !EnvFiles.validKey($0.key) }) {
            say(.error(bad.key.isEmpty ? L("env.err.noName") : L("env.err.badName", ["key": bad.key])))
            return false
        }
        do {
            base = try EnvFiles.write(text, bom: bom, rel: rel, in: root, base: force ? nil : base)
            lines = cleaned
            dirty = false
            say(.saved)
            EnvSync.shared.editorSettled(folder: root)
            return true
        } catch EnvFiles.Failure.conflict {
            notice = .changedOnDisk
            return false
        } catch {
            say(.error(Self.words(error)))
            return false
        }
    }

    /// Reads the file again, whatever the buffer holds.
    func reload(force: Bool = false) {
        guard let rel = openRel else { return }
        fetch(rel, then: { [weak self] c, lines in
            // Something was typed while the file was being read: it isn't thrown away; the user picks (unless they asked to load).
            if let self, self.dirty, !force { self.notice = .changedOnDisk; return }
            self?.load(c, lines, rel: rel)
            self?.say(.reloaded)
        }, failed: { [weak self] _ in self?.say(.error(L("env.err.unreadable"))) })
    }

    /// Looks at the file's date: a change on disk (Claude, an editor) reloads at once when nothing here is changed, else asks.
    func poll() {
        guard phase == .editor, let rel = openRel else { return }
        guard let now = EnvFiles.modified(rel, in: root) else {
            if notice != .error(L("env.err.gone")) { say(.error(L("env.err.gone"))) }
            return
        }
        guard abs(now - base) > 0.0005 else { return }
        if dirty { notice = .changedOnDisk } else { reload() }
    }

    func say(_ n: Notice) {
        notice = n
        noticeWork?.cancel()
        switch n { case .saved, .reloaded, .copiedAll: break; default: return }
        let work = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated { if self?.notice == n { self?.notice = nil } }
        }
        noticeWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5, execute: work)
    }

    private static func words(_ e: Error) -> String {
        switch e as? EnvFiles.Failure {
        case .notAllowed: return L("env.err.notAllowed")
        case .notText: return L("env.err.notText")
        case .tooBig: return L("env.err.tooBig")
        case .readOnly: return L("env.err.readOnly")
        case .hardLinked: return L("env.err.hardLinked")
        case .conflict: return L("env.err.conflict")
        default: return L("env.err.failed")
        }
    }

    // MARK: copying

    /// Plain text to the clipboard, marked as a secret so clipboard managers skip it.
    func copy(_ s: String, id: UUID?) {
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(s, forType: .string)
        pb.setData(Data(), forType: NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType"))
        copied = id
        copiedWork?.cancel()
        let work = DispatchWorkItem { [weak self] in MainActor.assumeIsolated { self?.copied = nil } }
        copiedWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: work)
        if let w = NSApp.keyWindow {
            NSAccessibility.post(element: w, notification: .announcementRequested, userInfo: [.announcement: L("common.copied"), .priority: NSAccessibilityPriorityLevel.low.rawValue])
        }
    }

    /// Masks again: the view was left, or hidden (the sync sheet's own names; the editor shows what VS Code would).
    func mask() {
        revealed = []
        revealAll = false
    }

    // MARK: streamer mode

    /// Streamer and party mode: the file as it is drawn, every value hidden (names and comments stay). Only for the editor to
    /// show: it is never the draft, never saved, never synced. Kept for the draft it was made from.
    private var maskedMemo: (String, String)?
    var maskedDisplay: String {
        if let m = maskedMemo, m.0 == draft { return m.1 }
        let dots = "•••••••••"
        // Only names, `=`, `export` and blank lines show; a value, a comment, a trailing comment and any other line are dots.
        let out = EnvFiles.parse(draft.replacingOccurrences(of: "\r\n", with: "\n")).map { l -> String in
            switch l.kind {
            case .blank: return l.raw
            case .pair:
                let body = (l.export ? "export " : "") + l.key + l.sep + dots
                return l.enabled ? body : "# " + body
            case .comment, .other: return dots
            }
        }.joined(separator: "\n") + (draft.hasSuffix("\n") ? "\n" : "")
        maskedMemo = (draft, out)
        return out
    }
}

// MARK: - the view

struct EnvPanel: View {
    @ObservedObject var model: EnvModel
    @ObservedObject var hud: ChatHUD
    @ObservedObject var theme = ThemeStore.shared
    @ObservedObject var sync = EnvSync.shared
    @Environment(\.envPalette) private var pal
    @State private var showDeleted = false

    var body: some View {
        let hex = ThemeStore.shared.hex("--amber")
        VStack(spacing: 0) {
            strip(hex: hex)
            Rectangle().fill(pal.hair).frame(height: 1)
            EnvBands(sync: sync, root: model.root).padding(.horizontal, EnvKit.rem(0.75)).padding(.top, EnvKit.rem(0.375))
            switch model.phase {
            case .scanning: centered(L("env.scanning"), symbol: "magnifyingglass")
            case .empty: empty
            case .picker: picker
            case .editor: editor
            }
            if model.phase == .editor { status }
        }
        .background(pal.codeBg)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .overlay(RoundedRectangle(cornerRadius: 6).stroke(pal.hair, lineWidth: 1))
        .font(.mono(11.5))
        .envThemed()
        .onReceive(Timer.publish(every: 1.5, on: .main, in: .common).autoconnect()) { _ in
            if hud.visible { model.poll() }
        }
    }

    // MARK: the top strip: the way back, the file, the actions

    private func strip(hex: UInt32) -> some View {
        let linked = model.openRel != nil || model.phase == .picker ? sync.link(for: model.root) : nil
        return HStack(spacing: EnvKit.rem(0.625)) {
            EnvButton(L("env.strip.terminal"), icon: "chevron.left", size: .sm) { model.onLeave() }
                .help(L("env.strip.back.help"))
            if model.phase == .editor, model.hasList {
                EnvButton(L("env.strip.files"), icon: "list.bullet", size: .sm) { model.onBack() }
                    .help(L("env.strip.files.help"))
            }
            HStack(spacing: EnvKit.rem(0.5)) {
                Text(L("env.editor.strip.env")).font(.env(EnvKit.rem(0.8125), .medium, mono: true)).foregroundColor(pal.txt3)
                Text("·").foregroundColor(pal.txt3)
                Text(titlePath).font(.env(EnvKit.rem(0.8125), .semibold, mono: true)).foregroundColor(pal.hi).lineLimit(1).truncationMode(.middle)
                if model.dirty { Circle().fill(pal.amber).frame(width: EnvKit.rem(0.4375), height: EnvKit.rem(0.4375)).help(L("env.unsaved")) }
            }
            Spacer(minLength: 6)
            if hud.streamer {
                Label(L("env.hidden"), systemImage: "eye.slash").font(.env(EnvKit.rem(0.75))).foregroundColor(pal.txt3)
                    .help(L("env.hidden.help"))
            }
            if linked != nil, model.phase == .editor { syncWord }
            if model.phase == .editor || model.phase == .picker { shareButton }
        }
        .padding(.leading, EnvKit.rem(0.625)).padding(.trailing, EnvKit.rem(0.75))
        .frame(height: EnvKit.rem(2.75))
        .envSurface(pal.codeBg)
    }

    /// `.ev-sync`: how the share is doing, next to the Share button (amber when offline).
    private var syncWord: some View {
        let off = !sync.online
        return HStack(spacing: EnvKit.rem(0.375)) {
            Image(systemName: off ? "wifi.slash" : sync.syncing ? "arrow.triangle.2.circlepath" : "checkmark")
                .font(.system(size: EnvKit.rem(0.75), weight: .semibold)).foregroundColor(off ? pal.amber : pal.accentSoft)
            Text(L(off ? "env.editor.sync.offline" : sync.syncing ? "env.share.syncing" : "env.share.synced"))
        }
        .font(.env(EnvKit.rem(0.75))).foregroundColor(off ? pal.amber : pal.txt3).lineLimit(1).fixedSize()
    }

    /// `.ev-share`: Share, with the pictures of who it is shared with once it is (a molten capsule while it is not). Guests are told to sign in (EnvSync.openShare).
    private var shareButton: some View {
        let linked = sync.link(for: model.root)
        let names = linked.map { l in
            ([(l.share.owner.id, l.share.owner.name)] + l.share.members.filter { $0.owner != true }.map { ($0.id, $0.name) }).filter { $0.0 != sync.accountId }.map(\.1)
        } ?? []
        return Button(action: { sync.openShare(folder: model.root) }) {
            HStack(spacing: EnvKit.rem(0.5)) {
                if let l = linked {
                    EnvFaces(share: l.share).envSurface(pal.codeBg)
                    Text(L("env.share.button")).padding(.trailing, EnvKit.rem(0.375))
                } else {
                    Image(systemName: "person.badge.plus").font(.system(size: EnvKit.rem(1), weight: .semibold))
                    Text(L("env.share.button"))
                }
            }
            .font(.env(EnvKit.rem(0.8125), .semibold))
        }
        .buttonStyle(EnvShareStyle(shared: linked != nil))
        .help(linked == nil ? L("env.share.button.help") : L("env.share.button.shared.help", ["names": names.joined(separator: ", ")]))
        .accessibilityLabel(L("env.share.button"))
    }

    private var titlePath: String {
        switch model.phase {
        case .editor:
            guard let rel = model.openRel else { return "" }
            return path(rel)
        default: return hud.streamer ? Streamer.folder(model.root) : tildify(model.root)
        }
    }

    private var title: String {
        let folder = hud.streamer ? Streamer.folder(model.root) : tildify(model.root)
        switch model.phase {
        case .editor:
            guard let rel = model.openRel else { return "env" }
            return L("env.title", ["path": path(rel)])
        default: return L("env.title", ["path": folder])
        }
    }

    /// A file's path below the folder; in streamer and party mode its folders carry made-up names.
    private func path(_ rel: String) -> String {
        guard hud.streamer else { return rel }
        let parts = rel.split(separator: "/").map(String.init)
        return (parts.dropLast().map { Streamer.fake("project", $0) } + [parts.last ?? ""]).joined(separator: "/")
    }

    // MARK: states without a file

    private func centered(_ text: String, symbol: String, detail: String? = nil) -> some View {
        VStack(spacing: 8) {
            Image(systemName: symbol).font(.system(size: 22, weight: .light)).foregroundColor(Theme.cDim)
            Text(text).foregroundColor(Theme.cText)
            if let detail { Text(detail).foregroundColor(Theme.cDim).font(.mono(10.5)).multilineTextAlignment(.center) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(24)
    }

    private var empty: some View {
        centered(L("env.empty.title"), symbol: "doc.badge.gearshape",
                 detail: L("env.empty.detail"))
    }

    // MARK: the list, for more than one file

    private var picker: some View {
        let list = model.shown
        return VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundColor(Theme.cDim)
                Text(model.query.isEmpty ? L("env.filter.placeholder", ["count": model.files.count]) : model.query)
                    .foregroundColor(model.query.isEmpty ? Theme.cDim2 : Theme.cHi)
                Spacer()
                Text(L("env.picker.hint")).foregroundColor(Theme.cDim2).font(.mono(10))
            }
            .padding(.horizontal, 14)
            .frame(height: 34)
            Divider().overlay(Theme.cLineSoft)
            if list.isEmpty {
                centered(L("env.noMatch", ["query": model.query]), symbol: "magnifyingglass")
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            ForEach(Array(list.enumerated()), id: \.element.rel) { i, f in
                                if i == 0 || list[i - 1].folder != f.folder {
                                    groupHeader(f.folder, count: list.filter { $0.folder == f.folder }.count)
                                }
                                pickerRow(f, selected: i == model.selection).id(i)
                            }
                            if model.truncated {
                                Text(L("env.truncated", ["max": EnvFiles.maxFiles]))
                                    .foregroundColor(Theme.cDim2).font(.mono(10)).padding(14)
                            }
                        }
                        .padding(.vertical, 6)
                    }
                    .onChange(of: model.selection) { i in proxy.scrollTo(i) }
                }
            }
        }
    }

    private func groupHeader(_ folder: String, count: Int) -> some View {
        let name = folder.isEmpty ? (hud.streamer ? Streamer.folder(model.root) : (model.root as NSString).lastPathComponent) : path(folder + "/x").dropLast(2).description
        return HStack(spacing: 6) {
            Image(systemName: "folder").foregroundColor(Theme.cAmber)
            Text(folder.isEmpty ? L("env.group.thisFolder", ["name": name]) : name).foregroundColor(Theme.cAmber).fontWeight(.semibold)
            Text("\(count)").foregroundColor(Theme.cDim2)
        }
        .font(.mono(10.5))
        .padding(.horizontal, 14).padding(.top, 10).padding(.bottom, 4)
        .accessibilityAddTraits(.isHeader)
    }

    private func pickerRow(_ f: EnvFiles.Found, selected: Bool) -> some View {
        let linked = sync.link(for: model.root)
        let ignored = linked != nil && sync.isIgnored(folder: model.root, rel: f.rel)
        let shared = linked != nil && sync.isShared(folder: model.root, rel: f.rel)
        let canShareToo = linked != nil && !shared && !ignored && f.kind == .env && EnvFiles.canShare(sync.sharePath(linked!, f.rel))
        return HStack(spacing: 0) {
        Button(action: { model.open(f) }) {
            HStack(spacing: 10) {
                Image(systemName: f.kind == .template ? "doc.badge.ellipsis" : f.kind == .envrc ? "terminal" : "doc.text")
                    .foregroundColor(f.kind == .template ? Theme.cDim : Theme.cAccent).frame(width: 16)
                Text(f.name).foregroundColor(f.kind == .template ? Theme.cDim : Theme.cHi).fontWeight(.semibold)
                if f.kind == .template { badge(L("env.badge.template")) } else if f.kind == .envrc { badge("direnv") }
                if f.hardLinked { badge(L("env.badge.hardLink")) }
                if ignored { badge(L("env.share.file.notHere")) } else if shared { badge(L("env.share.file.shared")) } else if canShareToo { badge(L("env.share.file.notShared")) }
                Spacer()
                Text(L("env.variables", ["count": f.keys])).foregroundColor(Theme.cDim)
                Text(Self.ago(f.mtime)).foregroundColor(Theme.cDim2).frame(width: 74, alignment: .trailing)
            }
            .padding(.horizontal, 14)
            .frame(height: 30)
            .background(selected ? Theme.cAccent.opacity(0.16) : Color.clear)
            .overlay(alignment: .leading) { if selected { Rectangle().fill(Theme.cAccent).frame(width: 2) } }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L(f.kind == .template ? "env.file.a11y.template" : "env.file.a11y", ["name": f.name, "count": f.keys]))
        if ignored {
            EnvButton(L("env.share.file.syncAgain"), kind: .primary, size: .xs) { sync.syncHereAgain(folder: model.root, rel: f.rel) }
                .padding(.horizontal, 10)
        }
        if canShareToo {
            EnvButton(L("env.share.file.shareToo"), kind: .primary, size: .xs) { sync.shareFile(folder: model.root, rel: f.rel) }
                .padding(.horizontal, 10)
        }
        }
        .contextMenu {
            if shared, sync.canUnshareFile(folder: model.root, rel: f.rel) { Button(L("env.share.file.unshare")) { sync.unshareFile(folder: model.root, rel: f.rel) } }
        }
    }

    private func badge(_ s: String) -> some View {
        Text(s).font(.mono(9.5)).foregroundColor(Theme.cDim)
            .padding(.horizontal, 5).padding(.vertical, 1)
            .overlay(RoundedRectangle(cornerRadius: 3).stroke(Theme.cDim2, lineWidth: 1))
    }

    static func ago(_ t: Double) -> String {
        let f = RelativeDateTimeFormatter()
        f.unitsStyle = .abbreviated
        f.locale = I18n.locale
        return f.localizedString(for: Date(timeIntervalSince1970: t), relativeTo: Date())
    }

    // MARK: the editor

    private var editor: some View {
        VStack(spacing: 0) {
            if model.locked { lockedBanner }
            if let n = model.notice, case .changedOnDisk = n { changedBanner }
            if let rel = model.openRel {
                let held = sync.hasHeld(folder: model.root, rel: rel)
                if held > 0 { heldBand(held) }
                if sync.isLocked(folder: model.root, rel: rel) { infoBand(L("env.share.err.fileLocked", ["file": (rel as NSString).lastPathComponent]), symbol: "lock.fill") }
                // A dangerous name a friend set that is not in the file yet is not in the text: its band stands here.
                let inFile = Set(model.lines.filter { $0.kind == .pair }.map(\.key))
                ForEach(sync.heldDangers(folder: model.root, rel: rel, inFile: inFile), id: \.name) { d in
                    if let info = sync.row(folder: model.root, rel: rel, name: d.name) { conflictBand(name: d.name, info) }
                }
            }
            if model.textLoneCR { infoBand(L("env.text.loneCR"), symbol: "exclamationmark.triangle.fill") }
            textBands
            deletedList
            // The file as a .env file open in VS Code: only the editor (Monaco, in the app's theme), values visible. In streamer
            // and party mode the same editor shows a masked copy, read only (never the draft).
            EnvTextEditor(model: model, masked: hud.streamer || Streamer.on, editable: !model.locked && !model.textLoneCR,
                          label: L("env.text.a11y"))
                // Each mode has its own page: the masked text never sits in the real page's undo history (⌘Z could bring it back).
                .id(hud.streamer || Streamer.on)
        }
    }

    /// The share bands for the names the text holds now: a name a friend changed too (Theirs / Mine), one that can make
    /// programs run code, one that can't be written; and the names that stay only here.
    @ViewBuilder
    private var textBands: some View {
        if let rel = model.openRel, sync.link(for: model.root) != nil {
            let infos = model.textKeys.compactMap { k in sync.row(folder: model.root, rel: rel, name: k).map { (k, $0) } }
            ForEach(infos.filter { $0.1.conflict }, id: \.0) { k, info in conflictBand(name: k, info) }
            let mine = infos.filter { $0.1.local }.map(\.0)
            if !mine.isEmpty { infoBand(L("env.text.onlyMe", ["names": mine.joined(separator: ", ")]), symbol: "lock.fill") }
        }
    }

    private var lockedBanner: some View {
        EnvBand(tone: .warn, icon: "link", words: { Text(L("env.locked.banner")) }, actions: { EmptyView() })
            .padding(.horizontal, EnvKit.rem(0.75)).padding(.top, EnvKit.rem(0.375))
    }

    private var changedBanner: some View {
        EnvBand(tone: .warn, icon: "exclamationmark.triangle.fill", words: { Text(L("env.changed.banner")) }, actions: {
            EnvButton(L("env.loadDisk"), size: .sm) { model.reload(force: true) }
            EnvButton(L("env.keepMine"), kind: .primary, size: .sm) { model.saveLive(force: true) }
        })
        .padding(.horizontal, EnvKit.rem(0.75)).padding(.top, EnvKit.rem(0.375))
    }

    // MARK: the bottom line

    /// The bottom line when nothing was just saved or copied: what a friend changed (with Undo for 8 s), how the share is doing, or the hint.
    @ViewBuilder
    private var statusTail: some View {
        if let rel = model.openRel, let line = sync.statusLine(folder: model.root, rel: rel) {
            HStack(spacing: EnvKit.rem(0.5)) {
                Text(line).foregroundColor(pal.accentPale)
                EnvButton(L("env.share.undo"), size: .xs) { sync.undoApplied() }
            }
        } else if model.openRel != nil, sync.link(for: model.root) != nil, !sync.online || sync.syncing {
            Text(L(!sync.online ? "env.share.offline" : "env.share.syncing")).foregroundColor(sync.online ? pal.txt3 : pal.amber)
        } else {
            Text(L("env.status.hint")).foregroundColor(pal.txt3)
        }
    }

    private func infoBand(_ text: String, symbol: String) -> some View {
        EnvBand(tone: .info, icon: symbol, words: { Text(text) }, actions: { EmptyView() })
            .padding(.horizontal, EnvKit.rem(0.75)).padding(.top, EnvKit.rem(0.375))
    }

    /// Changes from friends held until the file is saved: their faces, the words, and Save.
    private func heldBand(_ count: Int) -> some View {
        let people = sync.link(for: model.root).map { l in
            ([l.share.owner] + l.share.members.filter { $0.owner != true }.map(\.person)).filter { $0.id != sync.accountId }
        } ?? []
        return EnvBand(tone: .info, icon: "clock", words: {
            if !people.isEmpty { EnvFaceStack(people: people, max: 2, size: EnvKit.rem(1.25)) }
            Text(L("env.share.held", ["count": count]))
        }, actions: {
            EnvButton(L("env.band.held.save"), size: .sm, kbd: "⌘S") { model.saveLive() }
        })
        .padding(.horizontal, EnvKit.rem(0.75)).padding(.top, EnvKit.rem(0.375))
    }

    /// A name a friend changed too (Theirs / Mine), one that can make programs run code (Apply / Don't apply), or one that can't be written.
    private func conflictBand(name: String, _ info: EnvRowInfo) -> some View {
        let rel = model.openRel ?? ""
        let tail = sync.theirTail(folder: model.root, rel: rel, name: name)
        let tone: EnvBandTone = info.danger || info.unwritable ? .danger : .warn
        return EnvBand(tone: tone, icon: "exclamationmark.triangle.fill", words: {
            EnvVarTag(name: name)
            Text(info.unwritable ? L("env.share.unwritable", ["by": info.by, "key": name])
                 : info.danger ? L("env.share.danger", ["name": info.by, "key": name])
                 : L(info.conflictDeleted ? "env.share.conflict.deleted" : "env.share.conflict", ["name": info.by]))
            if !info.danger, !info.unwritable, let tail { EnvPeekChip(tail: tail) }
        }, actions: {
            if info.unwritable {
                EnvButton(L("env.share.danger.skip"), kind: .primary, size: .sm) { sync.skipDanger(folder: model.root, rel: rel, name: name) }
            } else if info.danger {
                EnvButton(L("env.share.danger.skip"), size: .sm) { sync.skipDanger(folder: model.root, rel: rel, name: name) }
                EnvButton(L("env.share.danger.apply"), kind: .primary, size: .sm) { sync.resolve(folder: model.root, rel: rel, name: name, theirs: true) }
            } else {
                EnvPair(first: L("env.share.conflict.theirs"), second: L("env.share.conflict.mine"),
                        onFirst: { sync.resolve(folder: model.root, rel: rel, name: name, theirs: true) },
                        onSecond: { sync.resolve(folder: model.root, rel: rel, name: name, theirs: false) })
            }
        })
        .padding(.horizontal, EnvKit.rem(0.75)).padding(.top, EnvKit.rem(0.375))
    }

    /// Under "Add variable": what was deleted in the last 14 days, with Restore.
    @ViewBuilder
    private var deletedList: some View {
        if let rel = model.openRel {
            let list = sync.deleted(folder: model.root, rel: rel)
            if !list.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 8) {
                        Text(L("env.share.deleted.summary", ["count": list.count])).foregroundColor(Theme.cDim)
                        Button(showDeleted ? L("common.close") : L("env.share.deleted.show")) { showDeleted.toggle() }.buttonStyle(StripButton())
                    }
                    if showDeleted {
                        ForEach(list) { d in
                            HStack(spacing: 8) {
                                Text(d.name).foregroundColor(Theme.cText).fontWeight(.semibold)
                                Text(d.by + (d.at.map { " · " + Self.ago($0.timeIntervalSince1970) } ?? "")).foregroundColor(Theme.cDim2)
                                Spacer()
                                Button(L("env.share.deleted.restore")) { sync.restore(folder: model.root, rel: rel, name: d.name, base: d.version) }.buttonStyle(StripButton())
                            }
                        }
                    }
                }
                .padding(.horizontal, 14).padding(.bottom, 10)
            }
        }
    }

    private var status: some View {
        HStack(spacing: EnvKit.rem(0.75)) {
            // Like VS Code's status bar: where the cursor is.
            Text(L("env.status.cursor", ["line": model.cursorLine, "col": model.cursorCol])).foregroundColor(pal.txt3)
            Spacer()
            switch model.notice {
            case .saved?: Label(L("env.status.saved"), systemImage: "checkmark").foregroundColor(pal.green)
            case .reloaded?: Label(L("env.status.reloaded"), systemImage: "arrow.clockwise").foregroundColor(pal.accentPale)
            case .error(let m)?: Label(m, systemImage: "exclamationmark.circle").foregroundColor(pal.red)
            default: statusTail
            }
        }
        .font(.env(EnvKit.rem(0.75)))
        .padding(.horizontal, EnvKit.rem(0.75))
        .frame(height: EnvKit.rem(2))
        .overlay(alignment: .top) { Rectangle().fill(pal.hair).frame(height: 1) }
    }
}

/// `.ev-share`: a glass capsule with the faces in it; the molten primary one while nothing is shared yet.
private struct EnvShareStyle: ButtonStyle {
    var shared: Bool
    @Environment(\.envPalette) private var p
    func makeBody(configuration: Configuration) -> some View {
        let pressed = configuration.isPressed
        return configuration.label
            .foregroundColor(shared ? p.accentPale : p.ink)
            .padding(.leading, shared ? EnvKit.rem(0.375) : EnvKit.rem(0.75)).padding(.trailing, shared ? EnvKit.rem(0.375) : EnvKit.rem(0.875))
            .frame(height: EnvKit.rem(2))
            .background(Capsule().fill(shared ? AnyShapeStyle(p.accent.opacity(pressed ? 0.22 : 0.12)) : AnyShapeStyle(p.molten)))
            .overlay(Capsule().strokeBorder(shared ? p.accent.opacity(0.4) : Color.white.opacity(0.0), lineWidth: 1))
            .scaleEffect(pressed ? 0.97 : 1)
    }
}

private struct StripButton: ButtonStyle {
    var square = false
    var active = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundColor(active ? Theme.cInk : Theme.cText)
            .padding(.horizontal, square ? 0 : 8)
            .frame(width: square ? 26 : nil, height: 22)
            .background(active ? Theme.cAmber : Color.white.opacity(configuration.isPressed ? 0.16 : 0.07))
            .clipShape(RoundedRectangle(cornerRadius: 4))
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

// MARK: - the keys

/// Hosts the panel and owns its keys: Esc steps out of a field, then leaves; ⌘S saves; in the list, arrows, Return and typing
/// choose and filter.
final class EnvHostingView: NSHostingView<EnvPanel> {
    weak var model: EnvModel?
    override var acceptsFirstResponder: Bool { true }

    private var editingText: Bool { (window?.firstResponder as? NSText).map { $0.isDescendant(of: self) } ?? false }
    /// The text view's editor has the keyboard: it keeps Esc (closing Find, ending a multi-cursor); what it doesn't use comes back to leave the field.
    private var inEditor: Bool { (window?.firstResponder as? EnvEditorWebView).map { $0.isDescendant(of: self) } ?? false }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        guard let model, window?.isKeyWindow == true else { return false }
        let mods = event.modifierFlags.intersection([.command, .shift, .option, .control])
        if event.keyCode == 53, mods.isEmpty {
            if inEditor { return false }
            if editingText { window?.makeFirstResponder(self) } else { model.onLeave() }
            return true
        }
        if mods == .command, event.charactersIgnoringModifiers == "s", model.phase == .editor {
            model.saveLive()
            return true
        }
        // The editor has the keyboard: every other key equivalent goes to it (⌘D, ⌘F, ⌘K, ⌥⌘↑, ⌘Z…), not to the app's menu.
        if inEditor, let web = window?.firstResponder as? EnvEditorWebView { return web.performKeyEquivalent(with: event) }
        guard !editingText, window?.firstResponder === self, model.phase == .picker, mods.isEmpty else { return false }
        switch event.keyCode {
        case 125: model.moveSelection(1)
        case 126: model.moveSelection(-1)
        case 36, 76: model.openSelected()
        case 51:
            model.query = String(model.query.dropLast())
            model.selection = 0
        default:
            guard let s = event.characters, s.count == 1, let c = s.unicodeScalars.first, c.value >= 32, c.value != 127 else { return false }
            model.query += s
            model.selection = 0
        }
        return true
    }
}
