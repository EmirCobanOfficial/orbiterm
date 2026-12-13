import AppKit
import CryptoKit
import Foundation

// Shared env (araştırma/ortak-env/sozlesme.md §4): the env files of a project, shared with friends and kept the same on every
// computer. Everything goes through the API natively (`Cloud.shared.social`); a web page can only list the shares (for the
// invites), never reach one's variables. What a variable holds lives in the user's own env file and in this process's memory only:
// it is never logged, never written to this app's state files (only a salted hash, to tell "changed since the last sync"), and
// never handed to a page, a note or an AI tool. No Keychain: the salt is a file through `KeyFile`.

// MARK: - what the API sends and what this Mac remembers

struct EnvPerson: Codable, Equatable {
    var id: String
    var name: String
    var tag: Int?
    var avatar: String?
}

extension EnvPerson {
    /// A share's owner whose account was deleted comes with a null name, tag and picture: that must never fail a whole share.
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? "?"
        tag = try? c.decodeIfPresent(Int.self, forKey: .tag)
        avatar = try? c.decodeIfPresent(String.self, forKey: .avatar)
    }
    private enum Keys: String, CodingKey { case id, name, tag, avatar }
}

/// A file of a share and who added it (null: the account is gone).
struct EnvFile: Codable, Equatable {
    var path: String
    var addedBy: String?
}

struct EnvMember: Codable, Equatable {
    var id: String
    var name: String
    var tag: Int?
    var owner: Bool?
    var invited: Bool?
    var avatar: String?
    /// Optional: an API without admins leaves it out (then nobody but the owner manages).
    var admin: Bool?
}

/// One line of a share's history (GET v1/env/shares/:id/log). Values arrive decrypted and live in memory only, for the history window.
struct EnvLogEntry: Decodable, Identifiable, Equatable {
    var id: String
    var at: String
    var kind: String
    var actor: EnvPerson?
    var target: EnvPerson?
    var path: String?
    var name: String?
    var old: String?
    var new: String?
    var oldEnabled: Bool?
    var newEnabled: Bool?
    var count: Int?
}

/// The API's ShareView: counts and names of files only, never a value or a variable's name.
struct EnvShare: Codable, Equatable, Identifiable {
    var id: String
    var title: String
    var remotes: [String]?
    var owner: EnvPerson
    var members: [EnvMember]
    var files: [EnvFile]
    var vars: Int
    var seq: Int
    var updatedAt: String?
    var pending: Bool?
    /// Who sent the invite (pending shares only; optional: older APIs leave it out).
    var invitedBy: EnvPerson?

    var paths: [String] { files.map(\.path) }
}

/// One variable's state on this computer, never its value. `h`: salted hash of the value last synced.
struct EnvVarState: Codable, Equatable {
    struct Conflict: Codable, Equatable { var v: Int }
    var v: Int
    var h: String
    var e: Bool
    var local: Bool
    var conflict: Conflict?
    /// The server's value can't be written into this file as it is (quotes and line breaks it has no style for): a band, never a rewrite.
    var bad: Bool? = nil
}

struct EnvLink: Codable, Equatable {
    var root: String
    var files: [String: [String: EnvVarState]]
    /// Files of the share this folder had and lost (deleted here): paused, never recreated or emptied for the others. Paths only.
    var missing: [String]? = nil
    /// Files of the share this folder was told to stop syncing ("Stop syncing this file here"): never created, read or pushed here.
    var ignored: [String]? = nil
    /// The inode each linked file had when it was last synced: another one means the file was replaced (made again, copied over).
    var inodes: [String: String]? = nil
}

struct EnvShareState: Codable, Equatable {
    var cursor = 0
    var seen = 0
    var notHere: [String] = []
    var links: [EnvLink] = []
    /// Accepted on this computer and not tied to a folder yet ("Later", or the window still open): never linked without asking.
    var later: Bool? = nil
}

struct EnvStore: Codable, Equatable {
    var v = 1
    var shares: [String: EnvShareState] = [:]
}

/// A variable on the server, as a pull or a conflict answer tells it. In memory only.
struct EnvRemote {
    var value: String?
    var enabled: Bool
    var version: Int
    var seq: Int
    var deleted: Bool
    var by: String?
    var at: String?
    var undo: Bool
}

/// What a link window or a first link decides about names that differ, and the dangerous ones. Keys are `path\u{1}name`.
struct EnvInitial {
    var auto = true
    /// A first link of a root (the files may be created, names only here stay here); false for one name's "Theirs".
    var link = true
    var mine = Set<String>()
    var danger = Set<String>()
}

/// What the last remote changes did to a file, for the editor's status line and its Undo.
struct EnvApplied: Equatable {
    enum Kind { case added, changed, removed }
    struct Item: Equatable { var name: String; var kind: Kind; var version: Int }
    var root: String
    var path: String
    var who: String
    var items: [Item]
    var shown: Date
}

/// What the editor draws on a row of a shared file.
struct EnvRowInfo {
    var version: Int
    var local: Bool
    var conflict: Bool
    var conflictDeleted: Bool
    var danger: Bool
    var by: String
    var undo: Bool
    var unwritable = false
}

struct EnvDeleted: Identifiable {
    var id: String { name }
    var name: String
    var by: String
    var at: Date?
    var version: Int
}

@MainActor
final class EnvSync: ObservableObject {
    static let shared = EnvSync()

    // MARK: published state

    /// Bumped whenever anything the views draw changed.
    @Published private(set) var rev = 0
    @Published private(set) var shares: [EnvShare] = []
    @Published private(set) var online = true
    @Published private(set) var syncing = false
    @Published private(set) var applied: EnvApplied?
    /// A message for the env view of a share that ended (removed, stopped), shown once.
    @Published var ended: String?
    /// A folder that was linked without asking (a new computer): its env view says so once.
    @Published var linkedNote: (root: String, folder: String)?
    /// The last error a sync met (a limit, a bad name) for the share it concerns.
    @Published private(set) var errorText: [String: String] = [:] { didSet { noteErrors(oldValue) } }
    @Published private(set) var signedIn: Bool?

    private(set) var accountId: String?
    private(set) var friends: [EnvPerson] = []
    /// This account's own photo (the API's `v1/social/profile/me`), for its face before it is in any share.
    private(set) var myAvatar: String?
    private var myAvatarFor: String?
    private var store = EnvStore()
    private var storeLoaded = ""
    /// The server's variables, by share, path, name. Only in memory; complete once a pull from 0 came.
    private var remote: [String: [String: [String: EnvRemote]]] = [:]
    private var complete = Set<String>()
    private var busy = Set<String>()
    private var again = Set<String>()
    private var fullNext = Set<String>()
    private var lastFull: [String: Date] = [:]
    private var actions: [String: [() async -> Void]] = [:]
    private var waiting = Set<String>()
    private var held: [String: Int] = [:]
    private var lockedFiles = Set<String>()
    /// New files (or ones that came back) held back because the editor has unsaved edits of them: nothing is written or pushed until it is clean.
    private var editingNew = Set<String>()
    /// Shares this account is ending itself (leave, stop sharing): the live event that comes before the HTTP answer ends them silently.
    private var endingByMe = Set<String>()
    /// When each share's error text was set: a message goes away after a while and after the next clean pass, not only after a push.
    private var errorAt: [String: Date] = [:]
    private var pendingInitial: [String: EnvInitial] = [:]
    private var rootCache: [String: String] = [:]
    private var resolving = Set<String>()
    private var known: (at: Date, roots: [Known])?
    private var knownLoading = false
    private var sigs: [String: (sig: String, at: Date, pending: Bool)] = [:]
    private var watchTimer: Timer?
    private var pullTimer: Timer?
    private var loading = false
    private var offerKeys: [String: [String]] = [:]
    private var openedWaiting = Set<String>()
    private var appliedWork: DispatchWorkItem?
    private let models = NSHashTable<EnvModel>.weakObjects()
    private let host: String = {
        let u = AccessKey.api
        let h = (u.host ?? "api") + (u.port.map { "-\($0)" } ?? "")
        return String(h.map { $0.isLetter || $0.isNumber || $0 == "." || $0 == "-" ? $0 : "_" })
    }()

    struct Known: Equatable {
        var root: String
        var keys: Set<String>
        var name: String
    }

    // MARK: start

    /// The app started (or the line said hello): the list, then a pull and a reconcile for every link.
    func start() {
        guard watchTimer == nil else { return }
        let w = Timer(timeInterval: 2, repeats: true) { _ in Task { @MainActor in EnvSync.shared.watch() } }
        w.tolerance = 0.5
        RunLoop.main.add(w, forMode: .common)
        watchTimer = w
        let p = Timer(timeInterval: 300, repeats: true) { _ in Task { @MainActor in EnvSync.shared.kick() } }
        p.tolerance = 30
        RunLoop.main.add(p, forMode: .common)
        pullTimer = p
        refreshAll()
    }

    /// The network came back, the Mac woke, or five minutes passed: pull everything.
    func kick() {
        refreshAll()
    }

    private func bump() { rev &+= 1 }

    private func noteErrors(_ old: [String: String]) {
        var fresh = false
        for (id, t) in errorText where old[id] != t { errorAt[id] = Date(); fresh = true }
        errorAt = errorAt.filter { errorText[$0.key] != nil }
        if fresh {
            DispatchQueue.main.asyncAfter(deadline: .now() + 12) { MainActor.assumeIsolated { EnvSync.shared.expireErrors() } }
        }
    }

    private func expireErrors() {
        for (id, t) in errorAt where Date().timeIntervalSince(t) >= 10 { errorText[id] = nil }
    }

    /// A path with its links resolved, remembered (the editor asks for every row of every redraw).
    private var realCache: [String: String] = [:]
    func real(_ p: String) -> String {
        if let r = realCache[p] { return r }
        if realCache.count > 400 { realCache.removeAll() }
        let r = EnvFiles.real(p)
        realCache[p] = r
        return r
    }

    // MARK: identity and the list

    /// Who this account is (its id names the state file) and its friends; whether it is signed in with GitHub or e-mail.
    private func identify() async -> Bool {
        let r = await Cloud.shared.social("GET", "v1/social", body: nil)
        guard let d = r as? [String: Any], d["error"] == nil, let me = (d["me"] as? [String: Any])?["id"] as? String else {
            if (r as? [String: Any])?["error"] as? String == "offline" { setOnline(false) }
            return false
        }
        setOnline(true)
        friends = (d["friends"] as? [[String: Any]] ?? []).compactMap { f in
            guard let id = f["id"] as? String, let name = (f["nick"] as? String).flatMap({ $0.isEmpty ? nil : $0 }) ?? f["name"] as? String else { return nil }
            return EnvPerson(id: id, name: name, tag: f["tag"] as? Int, avatar: f["avatar"] as? String)
        }
        if let a = await Cloud.shared.social("GET", "v1/account", body: nil) as? [String: Any], a["error"] == nil {
            signedIn = a["signedIn"] as? Bool
        }
        if accountId != me {
            accountId = me
            loadStore(me)
        }
        if myAvatarFor != me {
            myAvatarFor = me
            myAvatar = nil
            Task { await loadMyAvatar(me) }
        }
        return true
    }

    /// Once per account; a failed fetch is tried again on the next identify.
    private func loadMyAvatar(_ me: String) async {
        guard let d = await Cloud.shared.social("GET", "v1/social/profile/me", body: nil) as? [String: Any], d["error"] == nil else {
            if myAvatarFor == me { myAvatarFor = nil }
            return
        }
        guard accountId == me else { return }
        myAvatar = (d["avatar"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        bump()
    }

    private func setOnline(_ v: Bool) {
        if online != v { online = v; bump() }
    }

    func refreshAll() {
        guard !loading else { return }
        loading = true
        waiting = []
        Task {
            defer { loading = false }
            guard await identify() else { return }
            await loadShares()
            autoLinkAll()
            for id in store.shares.keys { sync(id) }
        }
    }

    private func loadShares() async {
        let r = await Cloud.shared.social("GET", "v1/env/shares", body: nil)
        guard let d = r as? [String: Any], let list = d["shares"] as? [[String: Any]] else {
            if (r as? [String: Any])?["error"] as? String == "offline" { setOnline(false) }
            return
        }
        setOnline(true)
        let previous = shares
        // A share that fails to decode keeps what this Mac knew of it (if anything): only the server's list says a share is over.
        let now: [EnvShare] = list.compactMap { raw in
            if let s = Self.decode(EnvShare.self, raw) { return s }
            return (raw["id"] as? String).flatMap { id in previous.first { $0.id == id } }
        }
        shares = now
        // A share this account is no longer in (removed or stopped while this computer was off): its state goes.
        let ids = Set(list.compactMap { $0["id"] as? String })
        for id in store.shares.keys where !ids.contains(id) {
            let title = previous.first { $0.id == id }?.title ?? ""
            endShare(id, text: title.isEmpty || endingByMe.contains(id) ? nil : L("env.share.ended.removed", ["title": shown(title)]))
        }
        bump()
    }

    static func decode<T: Decodable>(_ type: T.Type, _ json: Any) -> T? {
        guard JSONSerialization.isValidJSONObject(json), let data = try? JSONSerialization.data(withJSONObject: json) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    /// Project names in native texts go through the streamer's made-up names.
    func shown(_ title: String) -> String { Streamer.on ? Streamer.fake("project", title) : title }

    func accepted() -> [EnvShare] { shares.filter { $0.pending != true } }
    func share(_ id: String) -> EnvShare? { shares.first { $0.id == id } }

    private func upsert(_ s: EnvShare) {
        if let i = shares.firstIndex(where: { $0.id == s.id }) { shares[i] = s } else { shares.insert(s, at: 0) }
        bump()
    }

    // MARK: live events

    /// A live event from the API's line (Social). None of them carries a value or a variable's name.
    func handle(_ json: String) {
        guard let o = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any], let type = o["type"] as? String else { return }
        switch type {
        case "hello":
            refreshAll()
        case "env.changed":
            guard let id = o["id"] as? String, let seq = (o["seq"] as? NSNumber)?.intValue, let st = store.shares[id], seq > st.cursor else { return }
            sync(id)
        case "env.members":
            guard let id = o["id"] as? String, let i = shares.firstIndex(where: { $0.id == id }),
                  let m = (o["members"] as? [Any]).flatMap({ Self.decode([EnvMember].self, $0) }) else { return }
            shares[i].members = m
            bump()
        case "env.invite", "env.added":
            if let s = o["share"].flatMap({ Self.decode(EnvShare.self, $0) }) { upsert(s) }
            if type == "env.added" { Task { autoLinkAll() } }
        case "env.invite_gone":
            if let id = o["id"] as? String { shares.removeAll { $0.id == id }; bump() }
        case "env.removed":
            // After this Mac's own leave or removal the share is already gone here: nothing to say.
            guard let id = o["id"] as? String, store.shares[id] != nil || share(id) != nil else { return }
            if endingByMe.contains(id) { endShare(id, text: nil); return }
            let title = share(id)?.title ?? ""
            endShare(id, text: L("env.share.ended.removed", ["title": shown(title)]))
        case "env.unshared":
            guard let id = o["id"] as? String, store.shares[id] != nil || share(id) != nil else { return }
            if endingByMe.contains(id) { endShare(id, text: nil); return }
            let s = share(id)
            endShare(id, text: L("env.share.ended.unshared", ["name": s?.owner.name ?? "", "title": shown(s?.title ?? "")]))
        default: break
        }
    }

    /// The share is over for this account: its state and links are dropped, watching stops, no file is touched.
    private func endShare(_ id: String, text: String?) {
        let had = store.shares[id] != nil || (share(id).map { $0.pending != true } ?? false)
        let roots = store.shares[id]?.links.map(\.root) ?? []
        store.shares[id] = nil
        remote[id] = nil
        complete.remove(id)
        shares.removeAll { $0.id == id }
        // Everything this Mac kept about the share and its folders goes with it.
        let mine = id + "\u{1}"
        pendingInitial = pendingInitial.filter { !$0.key.hasPrefix(mine) }
        held = held.filter { !$0.key.hasPrefix(mine) }
        waiting = waiting.filter { !$0.hasPrefix(mine) }
        lockedFiles = lockedFiles.filter { !$0.hasPrefix(mine) }
        editingNew = editingNew.filter { !$0.hasPrefix(mine) }
        endingByMe.remove(id)
        for r in roots {
            sigs = sigs.filter { !$0.key.hasPrefix(r + "\u{1}") }
            offerKeys[r] = nil
        }
        errorText[id] = nil
        fullNext.remove(id)
        again.remove(id)
        actions[id] = nil
        lastFull[id] = nil
        known = nil
        persist()
        if had, let text { ended = text }
        bump()
    }

    // MARK: the state file

    private var stateURL: URL? {
        guard let a = accountId else { return nil }
        let base = (FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory() + "/Library/Application Support"))
            .appendingPathComponent("atalay-terminal/EnvSync/\(host)")
        let safe = String(a.map { $0.isLetter || $0.isNumber || $0 == "-" ? $0 : "_" })
        return base.appendingPathComponent("\(safe).json")
    }

    private func loadStore(_ account: String) {
        if storeLoaded == account { return }
        storeLoaded = account
        remote = [:]
        complete = []
        shares = []
        store = EnvStore()
        if let url = stateURL, let d = try? Data(contentsOf: url), let s = try? JSONDecoder().decode(EnvStore.self, from: d), s.v == 1 { store = s }
        bump()
    }

    private func persist() {
        guard let url = stateURL, let data = try? JSONEncoder().encode(store) else { return }
        let fm = FileManager.default
        let dir = url.deletingLastPathComponent()
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let part = dir.appendingPathComponent(".\(url.lastPathComponent).\(getpid()).part")
        guard fm.createFile(atPath: part.path, contents: data, attributes: [.posixPermissions: 0o600]) else { return }
        if rename(part.path, url.path) != 0 { unlink(part.path) }
    }

    // MARK: hashing (no Keychain: a salt in a file of the app's own)

    private lazy var salt: SymmetricKey = {
        let name = "env-sync-salt-\(host)"
        if let d = KeyFile.load(name), d.count == 32 { return SymmetricKey(data: d) }
        let k = SymmetricKey(size: .bits256)
        KeyFile.save(name, k.withUnsafeBytes { Data($0) }, fresh: true)
        if let d = KeyFile.load(name), d.count == 32 { return SymmetricKey(data: d) }
        return k
    }()

    private func hash(_ value: String) -> String {
        let digits = Array("0123456789abcdef".utf8)
        var out = [UInt8]()
        out.reserveCapacity(64)
        for b in HMAC<SHA256>.authenticationCode(for: Data(value.utf8), using: salt) { out.append(digits[Int(b >> 4)]); out.append(digits[Int(b & 15)]) }
        return String(decoding: out, as: UTF8.self)
    }

    // MARK: names

    nonisolated static let dangerous: Set<String> = [
        "PATH", "NODE_OPTIONS", "NODE_PATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH",
        "PYTHONPATH", "PYTHONSTARTUP", "RUBYOPT", "PERL5OPT", "BASH_ENV", "ENV", "PROMPT_COMMAND", "SHELL", "GIT_SSH",
        "GIT_SSH_COMMAND", "GIT_ASKPASS", "SSH_ASKPASS", "JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS",
        "BROWSER", "EDITOR", "VISUAL", "PAGER", "GIT_PAGER", "GIT_EXTERNAL_DIFF", "ELECTRON_RUN_AS_NODE", "NODE_EXTRA_CA_CERTS",
        "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "SSL_CERT_FILE", "CURL_CA_BUNDLE", "REQUESTS_CA_BUNDLE",
    ]

    nonisolated static let dangerousPrefixes = ["NPM_CONFIG_", "DYLD_", "LD_", "GIT_", "PYTHON", "PERL", "RUBY", "NODE_"]

    /// Names that can make a program run code or send traffic elsewhere: trimmed, an `export ` in front dropped, compared in upper case.
    nonisolated static func isDangerous(_ name: String) -> Bool {
        var u = name.trimmingCharacters(in: .whitespaces)
        if u.hasPrefix("export ") { u = String(u.dropFirst(7)).trimmingCharacters(in: .whitespaces) }
        u = u.uppercased()
        return dangerous.contains(u) || dangerousPrefixes.contains { u.hasPrefix($0) }
    }

    /// Values compared as bytes, the way the hash and the API compare them (Swift's `==` takes NFC and NFD for the same text).
    nonisolated static func same(_ a: String?, _ b: String?) -> Bool {
        switch (a, b) {
        case let (x?, y?): return x.utf8.elementsEqual(y.utf8)
        case (nil, nil): return true
        default: return false
        }
    }

    /// Whether a value may go to the API (65 536 bytes, no NUL) and the name is a variable's name.
    nonisolated static func sendable(_ name: String, _ value: String) -> Bool {
        EnvFiles.validKey(name) && name.count <= 128 && value.utf8.count <= 65_536 && !value.contains("\0")
    }

    typealias Eff = [String: (value: String, enabled: Bool, index: Int, ambiguous: Bool)]

    /// A name's state in a file: its last enabled line, else a disabled one. With `synced` (name to the hash of the value last synced)
    /// and a `hasher`, the disabled line is the one whose value is the synced one; when none is, the name is `ambiguous` (switched
    /// off, with its synced value unknown here) and no other commented line's value is ever taken for it.
    nonisolated static func effective(_ lines: [EnvFiles.Line], synced: [String: String]? = nil, hasher: ((String) -> String)? = nil) -> Eff {
        var on: [String: Int] = [:], off: [String: [Int]] = [:]
        for (i, l) in lines.enumerated() where l.kind == .pair && EnvFiles.validKey(l.key) {
            if l.enabled { on[l.key] = i } else { off[l.key, default: []].append(i) }
        }
        var out: Eff = [:]
        // The canonical value (what a program reads), not the raw text between the quotes.
        for (k, idxs) in off {
            var pick = idxs[idxs.count - 1], ambiguous = false
            if on[k] == nil, let synced, let hasher, let h = synced[k], !h.isEmpty {
                if let m = idxs.last(where: { hasher(EnvFiles.canonical(lines[$0])) == h }) { pick = m } else { ambiguous = true }
            }
            out[k] = (EnvFiles.canonical(lines[pick]), false, pick, ambiguous)
        }
        for (k, i) in on { out[k] = (EnvFiles.canonical(lines[i]), true, i, false) }
        return out
    }

    typealias EffItem = (value: String, enabled: Bool, index: Int, ambiguous: Bool)

    /// `effective` for one name only (what a change to that name needs, without hashing every other commented line again).
    nonisolated static func effectiveOne(_ lines: [EnvFiles.Line], _ name: String, synced h: String?, hasher: (String) -> String) -> EffItem? {
        var on: Int?, off: [Int] = []
        for (i, l) in lines.enumerated() where l.kind == .pair && l.key == name {
            if l.enabled { on = i } else { off.append(i) }
        }
        if let i = on { return (EnvFiles.canonical(lines[i]), true, i, false) }
        guard var pick = off.last else { return nil }
        var ambiguous = false
        if let h, !h.isEmpty {
            if let m = off.last(where: { hasher(EnvFiles.canonical(lines[$0])) == h }) { pick = m } else { ambiguous = true }
        }
        return (EnvFiles.canonical(lines[pick]), false, pick, ambiguous)
    }

    /// Reads and parses files off the main thread (what a reconcile is about to look at).
    nonisolated static func prefetch(_ paths: [String], _ root: String) async -> [String: (c: EnvFiles.Content, lines: [EnvFiles.Line])] {
        await Task.detached(priority: .userInitiated) {
            var out: [String: (c: EnvFiles.Content, lines: [EnvFiles.Line])] = [:]
            for p in paths { if let c = try? EnvFiles.read(p, in: root) { out[p] = (c, EnvFiles.parse(c.text)) } }
            return out
        }.value
    }

    // MARK: roots (the git top level of a folder)

    /// The share root of a folder: the git top level, or the folder itself when it is no repo. Cached; the first ask works it
    /// out off the main thread and the views redraw when it is known.
    func shareRoot(of folder: String) -> String? {
        let key = real(folder)
        if let r = rootCache[key] { return r }
        prepare(folder)
        return nil
    }

    func prepare(_ folder: String) {
        let key = real(folder)
        guard rootCache[key] == nil, !resolving.contains(key) else { return }
        resolving.insert(key)
        DispatchQueue.global(qos: .userInitiated).async {
            let r = Self.rootOf(key)
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    let s = EnvSync.shared
                    s.resolving.remove(key)
                    s.rootCache[key] = r
                    if s.openedWaiting.remove(key) != nil { s.viewOpened(folder: key) }
                    s.bump()
                }
            }
        }
    }

    private nonisolated static let rootLock = NSLock()
    private nonisolated(unsafe) static var rootCache: [String: (root: String, at: Date)] = [:]

    /// `rootOf` with a one-minute memory per folder; for background queues (it runs `git`, so never on the main thread).
    nonisolated static func cachedRootOf(_ folder: String) -> String {
        rootLock.lock()
        if let c = rootCache[folder], Date().timeIntervalSince(c.at) < 60 { rootLock.unlock(); return c.root }
        rootLock.unlock()
        let r = rootOf(folder)
        rootLock.lock()
        rootCache[folder] = (r, Date())
        rootLock.unlock()
        return r
    }

    nonisolated static func rootOf(_ folder: String) -> String {
        let key = EnvFiles.real(folder)
        if let top = Git.read(key, ["rev-parse", "--show-toplevel"])?.trimmingCharacters(in: .whitespacesAndNewlines), !top.isEmpty {
            return EnvFiles.real(top)
        }
        return key
    }

    /// The remote keys of the repo at `root` (at most 10 remotes, origin first): `host/owner/repo`, lower case.
    nonisolated static func remoteKeys(_ root: String) -> [String] {
        guard var names = Git.read(root, ["remote"])?.split(separator: "\n").map({ String($0).trimmingCharacters(in: .whitespaces) }).filter({ !$0.isEmpty }) else { return [] }
        if let i = names.firstIndex(of: "origin") { names.remove(at: i); names.insert("origin", at: 0) }
        var out: [String] = []
        for n in names.prefix(10) {
            guard let url = Git.read(root, ["remote", "get-url", n])?.trimmingCharacters(in: .whitespacesAndNewlines), !url.isEmpty else { continue }
            let r = Git.parseRemote(name: n, url: url)
            guard !r.host.isEmpty else { continue }
            let key = "\(r.host)/\(r.owner)/\(r.repo)".lowercased()
            // The API's own rule for a remote (it drops others without a word): the same here, so both sides compare the same keys.
            guard key.count <= 300, key.range(of: remoteRule, options: .regularExpression) != nil else { continue }
            if !out.contains(key) { out.append(key) }
            if out.count == 5 { break }
        }
        return out
    }

    nonisolated private static let remoteRule = #"^[a-z0-9][a-z0-9.-]*(/[^\s/\\]+)+$"#

    private func prefix(of folder: String, in root: String) -> String {
        let f = real(folder), r = real(root)
        return f == r ? "" : f.hasPrefix(r + "/") ? String(f.dropFirst(r.count + 1)) : ""
    }

    // MARK: known folders

    /// Every open terminal's folder, the recent ones and the linked roots, each as its share root, with its remote keys. Cached
    /// for a minute; worked out off the main thread.
    func knownRoots(_ done: @escaping @MainActor ([Known]) -> Void) {
        if let k = known, Date().timeIntervalSince(k.at) < 60 { return done(k.roots) }
        guard let main = MainWindowController.shared else { return done([]) }
        let folders = main.openFolders() + store.shares.values.flatMap { $0.links.map(\.root) }
        main.engine.recentFolders(200) { [weak self] recents in
            let list = folders + recents.map(\.path)
            DispatchQueue.global(qos: .userInitiated).async {
                var seen = Set<String>(), out: [Known] = []
                for f in list {
                    var isDir: ObjCBool = false
                    guard FileManager.default.fileExists(atPath: f, isDirectory: &isDir), isDir.boolValue else { continue }
                    let root = Self.rootOf(f)
                    guard !Git.broad(root), seen.insert(root).inserted else { continue }
                    out.append(Known(root: root, keys: Set(Self.remoteKeys(root)), name: (root as NSString).lastPathComponent))
                }
                DispatchQueue.main.async {
                    MainActor.assumeIsolated {
                        self?.known = (Date(), out)
                        done(out)
                    }
                }
            }
        }
    }

    func linkedRoots() -> [String: String] {
        var m: [String: String] = [:]
        for (id, st) in store.shares { for l in st.links { m[l.root] = id } }
        return m
    }

    /// Roots that match a share: the same repo (a remote in common), and ones that only share its name.
    func matches(_ s: EnvShare, among roots: [Known]) -> (same: [Known], hint: [Known]) {
        let linked = linkedRoots()
        let keys = Set(s.remotes ?? [])
        let free = roots.filter { linked[$0.root] == nil || linked[$0.root] == s.id }
        let same = free.filter { !$0.keys.isDisjoint(with: keys) }
        let hint = free.filter { r in r.keys.isDisjoint(with: keys) && r.name.lowercased() == s.title.lowercased() }
        return (same, hint)
    }

    /// A new computer or a sign-in: a share accepted on ANOTHER computer (this one has no state for it at all: a share accepted
    /// here, and one answered "Later", always has some) with exactly one matching known root is linked without asking.
    func autoLinkAll() {
        let open = accepted().filter { s in store.shares[s.id] == nil }
        guard !open.isEmpty else { return }
        knownRoots { [weak self] roots in
            guard let self else { return }
            for s in open where self.store.shares[s.id] == nil {
                let m = self.matches(s, among: roots).same
                guard m.count == 1 else { continue }
                self.link(s.id, root: m[0].root, initial: EnvInitial(auto: true), announce: true)
            }
        }
    }

    // MARK: links

    func link(for folder: String) -> (share: EnvShare, root: String, prefix: String)? {
        guard let root = shareRoot(of: folder) else { return nil }
        for (id, st) in store.shares where st.links.contains(where: { $0.root == root }) {
            if let s = share(id) { return (s, root, prefix(of: folder, in: root)) }
        }
        return nil
    }

    /// An accepted share that matches the folder's root (same repo), has no link here, and was not turned down for this root.
    func offer(for folder: String) -> EnvShare? {
        guard let root = shareRoot(of: folder), linkedRoots()[root] == nil else { return nil }
        let keys = Set(offerKeys[root] ?? [])
        if offerKeys[root] == nil { loadKeys(root) }
        guard !keys.isEmpty else { return nil }
        return accepted().first { s in
            !keys.isDisjoint(with: Set(s.remotes ?? [])) && !(store.shares[s.id]?.notHere.contains(root) ?? false)
        }
    }

    private func loadKeys(_ root: String) {
        offerKeys[root] = []
        DispatchQueue.global(qos: .userInitiated).async {
            let k = Self.remoteKeys(root)
            DispatchQueue.main.async { MainActor.assumeIsolated { EnvSync.shared.offerKeys[root] = k; EnvSync.shared.bump() } }
        }
    }

    func dismissOffer(_ id: String, root: String) {
        store.shares[id, default: EnvShareState()].notHere.append(root)
        persist()
        bump()
    }

    /// Ties a root to a share and starts syncing it. A share's first state on this computer comes from one pull from 0.
    func link(_ id: String, root: String, initial: EnvInitial, announce: Bool = false) {
        guard linkedRoots()[root] == nil || linkedRoots()[root] == id, share(id) != nil else { return }
        var st = store.shares[id] ?? EnvShareState()
        if !st.links.contains(where: { $0.root == root }) { st.links.append(EnvLink(root: root, files: [:])) }
        st.notHere.removeAll { $0 == root }
        st.later = nil
        store.shares[id] = st
        persist()
        pendingInitial[id + "\u{1}" + root] = initial
        if announce { linkedNote = (root, (root as NSString).lastPathComponent) }
        fullNext.insert(id)
        sync(id)
        bump()
    }

    // MARK: running a share (one at a time)

    func sync(_ id: String) {
        if busy.contains(id) { again.insert(id); return }
        busy.insert(id)
        syncing = true
        Task {
            repeat {
                again.remove(id)
                while var queue = actions[id], !queue.isEmpty {
                    let next = queue.removeFirst()
                    actions[id] = queue
                    await next()
                }
                await runShare(id)
            } while again.contains(id) || !(actions[id] ?? []).isEmpty
            busy.remove(id)
            syncing = !busy.isEmpty
            bump()
        }
    }

    private func enqueue(_ id: String, _ work: @escaping () async -> Void) {
        actions[id, default: []].append(work)
        sync(id)
    }

    private func call(_ method: String, _ path: String, _ body: Any? = nil) async -> (json: [String: Any], error: String?) {
        let r = await Cloud.shared.social(method, path, body: body)
        guard let d = r as? [String: Any] else { setOnline(false); return ([:], "offline") }
        if let e = d["error"] as? String {
            setOnline(e != "offline")
            return (d, e == "http_429" || e == "Too Many Requests" ? "rate_limited" : e)
        }
        setOnline(true)
        return (d, nil)
    }

    private func memberName(_ share: EnvShare?, _ id: String?) -> String {
        guard let id else { return "?" }
        if let s = share {
            if s.owner.id == id { return s.owner.name }
            if let m = s.members.first(where: { $0.id == id }) { return m.name }
        }
        return friends.first { $0.id == id }?.name ?? "?"
    }

    private static func parseRemote(_ d: [String: Any]) -> (path: String, name: String, r: EnvRemote)? {
        guard let path = d["path"] as? String, let name = d["name"] as? String else { return nil }
        let r = EnvRemote(value: d["value"] as? String, enabled: d["enabled"] as? Bool ?? true, version: (d["version"] as? NSNumber)?.intValue ?? 0,
                          seq: (d["seq"] as? NSNumber)?.intValue ?? 0, deleted: d["deleted"] as? Bool ?? false, by: d["by"] as? String,
                          at: d["at"] as? String, undo: d["undo"] as? Bool ?? false)
        return (path, name, r)
    }

    private func runShare(_ id: String) async {
        guard accountId != nil, let sh0 = share(id), sh0.pending != true, let st0 = store.shares[id], !st0.links.isEmpty else { return }
        // Files of the share a link has no state for yet are new on this computer (created, or merged by the safe rules).
        func freshPaths(_ link: EnvLink, _ files: [String]) -> Set<String> {
            Set(files).subtracting(link.files.keys).subtracting(link.ignored ?? []).subtracting(waiting.filter { $0.hasPrefix(id + "\u{1}" + link.root + "\u{1}") }.map { String($0.split(separator: "\u{1}", omittingEmptySubsequences: false).last ?? "") })
        }
        // A file that is back after it was missing is compared with the whole share (its batch is the server's full copy), so the pull is a whole one.
        // A file that is still missing holds nothing: the cursor moves on, and the whole copy is read when it comes back.
        func reappearing(_ link: EnvLink) -> [String] { (link.missing ?? []).filter { Self.signature(link.root, $0) != nil } }
        let needFull = fullNext.remove(id) != nil || st0.links.contains { !freshPaths($0, sh0.paths).isEmpty || !reappearing($0).isEmpty } || st0.cursor == 0 || !complete.contains(id)
        let since = needFull ? 0 : st0.cursor
        let r = await call("GET", "v1/env/shares/\(id)/changes?since=\(since)")
        if let e = r.error {
            if e == "not_found" { endShare(id, text: L("env.share.ended.removed", ["title": shown(sh0.title)])) }
            return
        }
        guard let seq = (r.json["seq"] as? NSNumber)?.intValue, let rawFiles = r.json["files"] as? [[String: Any]] else { return }
        let files = rawFiles.compactMap { f in (f["path"] as? String).map { EnvFile(path: $0, addedBy: f["addedBy"] as? String) } }
        let paths = files.map(\.path)
        // The API says so when it purged deletions this computer missed. A whole pull after an earlier one (this Mac was off, or
        // the app restarted, for longer than the server keeps a deletion) is the same: what the whole answer lacks was deleted.
        let apiReset = r.json["reset"] as? Bool ?? false
        let absentIsGone = apiReset || (since == 0 && st0.cursor > 0)
        let vars = (r.json["vars"] as? [[String: Any]] ?? []).compactMap(Self.parseRemote)
        // The memory copy of the server's variables.
        if since == 0 { remote[id] = [:]; complete.insert(id) }
        for v in vars { remote[id, default: [:]][v.path, default: [:]][v.name] = v.r }
        if needFull { lastFull[id] = Date() }
        if var s = share(id), s.files != files || s.seq != seq {
            s.files = files
            s.seq = max(s.seq, seq)
            upsert(s)
        }
        // A file that left the share: its state is dropped and it is no longer watched; the local file stays.
        var links = store.shares[id]?.links ?? []
        for i in links.indices {
            for p in links[i].files.keys where !paths.contains(p) { links[i].files[p] = nil }
            links[i].missing = links[i].missing?.filter { paths.contains($0) }
            if let ig = links[i].ignored?.filter({ paths.contains($0) }) { links[i].ignored = ig.isEmpty ? nil : ig }
        }
        store.shares[id]?.links = links
        guard let share = share(id), let st = store.shares[id] else { return }
        let cursor = st.cursor
        var heldAny = false
        for link in st.links {
            var batch: [String: [(String, EnvRemote)]] = [:]
            // What changed since this computer last dealt with the share (the whole share after a reset).
            for v in vars where apiReset || v.r.seq > cursor { batch[v.path, default: []].append((v.name, v.r)) }
            // A name the whole answer lacks was deleted for good while this computer was away (one only this computer has stays).
            if absentIsGone {
                for (p, names) in link.files {
                    for (n, s) in names where !s.local && s.v > 0 && remote[id]?[p]?[n] == nil && !(batch[p]?.contains { $0.0 == n } ?? false) {
                        batch[p, default: []].append((n, EnvRemote(value: nil, enabled: true, version: s.v + 1, seq: seq, deleted: true, by: nil, at: nil, undo: false)))
                    }
                }
            }
            let fresh = freshPaths(link, paths)
            for p in fresh {
                batch[p] = (remote[id]?[p] ?? [:]).filter { !$0.value.deleted }.sorted { $0.value.seq < $1.value.seq }.map { ($0.key, $0.value) }
            }
            // A file that came back: its batch is the server's whole copy (like a new file), not what changed since the cursor.
            for p in reappearing(link) where paths.contains(p) && !fresh.contains(p) {
                batch[p] = (remote[id]?[p] ?? [:]).filter { !$0.value.deleted }.sorted { $0.value.seq < $1.value.seq }.map { ($0.key, $0.value) }
            }
            let ikey = id + "\u{1}" + link.root
            let initial = pendingInitial[ikey] ?? EnvInitial(auto: true)
            if await reconcile(id, share: share, root: link.root, batch: batch, fresh: fresh, initial: initial, allowDanger: []) { heldAny = true }
            // The link window's choices are kept until every new file of the link has been dealt with (one may wait for its folder).
            if !waiting.contains(where: { $0.hasPrefix(ikey + "\u{1}") }) && !editingNew.contains(where: { $0.hasPrefix(ikey + "\u{1}") }) { pendingInitial[ikey] = nil }
        }
        if !heldAny, var s = store.shares[id] {
            let news = vars.filter { $0.r.seq > cursor }
            let own = !news.isEmpty && news.allSatisfy { $0.r.by == accountId }
            s.cursor = max(s.cursor, seq)
            if own || since == 0 && cursor == 0 { s.seen = max(s.seen, s.cursor) }
            store.shares[id] = s
        }
        persist()
        bump()
    }

    // MARK: reconciling one link

    private struct Push {
        var path: String
        var name: String
        var op: String
        var value: String?
        var enabled: Bool
        var base: Int
    }

    private struct FilePass {
        var held = 0
        var skipped = false
        var missing = false
        var wrote = false
        /// A new file (or one that came back) the editor has unsaved edits of: left alone, untouched, until the editor is clean.
        var editing = false
        var pushes: [Push] = []
        var items: [EnvApplied.Item] = []
        var notes: [String] = []
        var who = ""
        /// The file's inode after this pass (0: not known).
        var ino: UInt64 = 0
    }

    private func isHeld(root: String, path: String) -> Bool {
        let r = real(root)
        for m in models.allObjects where m.dirty {
            guard let rel = m.openRel, let top = rootCache[real(m.root)], real(top) == r else { continue }
            let p = prefix(of: m.root, in: top)
            if (p.isEmpty ? rel : p + "/" + rel) == path { return true }
        }
        return false
    }

    private func setInodes(_ id: String, _ root: String, _ inodes: [String: String]) {
        guard var st = store.shares[id], let i = st.links.firstIndex(where: { $0.root == root }) else { return }
        let list = inodes.isEmpty ? nil : inodes
        guard st.links[i].inodes != list else { return }
        st.links[i].inodes = list
        store.shares[id] = st
        persist()
    }

    private func setMissing(_ id: String, _ root: String, _ missing: Set<String>) {
        guard var st = store.shares[id], let i = st.links.firstIndex(where: { $0.root == root }) else { return }
        let list = missing.isEmpty ? nil : missing.sorted()
        guard st.links[i].missing != list else { return }
        st.links[i].missing = list
        store.shares[id] = st
        persist()
    }

    /// Remote changes into the link's files, then local changes out. Returns true when something was held back (an editor with
    /// unsaved edits, or a file that can't be written or is missing): the cursor then stays, so the changes come again.
    /// `initial` is for the files that are new to this link; `allowDanger` the dangerous names (path, name) the user said Apply to.
    private func reconcile(_ id: String, share: EnvShare, root: String, batch: [String: [(String, EnvRemote)]], fresh: Set<String>, initial: EnvInitial?, allowDanger: Set<String>) async -> Bool {
        guard let link0 = store.shares[id]?.links.first(where: { $0.root == root }) else { return false }
        // The files are read and parsed off the main thread, once, before anything of the link is looked at (no await after the snapshot below).
        let pre = await Self.prefetch(Set(link0.files.keys).union(fresh).intersection(share.paths).subtracting(link0.ignored ?? []).sorted(), root)
        guard let link1 = store.shares[id]?.links.first(where: { $0.root == root }) else { return false }
        var files = link1.files
        var inodes = link1.inodes ?? [:]
        let missingBefore = Set(store.shares[id]?.links.first(where: { $0.root == root })?.missing ?? [])
        var missing = missingBefore
        var pushes: [Push] = []
        var anyHeld = false
        var appliedBy: [String: EnvApplied] = [:]
        var notes: [String] = []
        let ignored = Set(store.shares[id]?.links.first(where: { $0.root == root })?.ignored ?? [])
        let paths = Set(files.keys).union(fresh).intersection(share.paths).subtracting(ignored)
        for path in paths.sorted() {
            let isNew = fresh.contains(path) && files[path] == nil
            var state = files[path] ?? [:]
            let changes = (batch[path] ?? []).sorted { $0.1.seq < $1.1.seq }
            let wkey = id + "\u{1}" + root + "\u{1}" + path
            let pass = processFile(id, share: share, root: root, path: path, changes: changes, isNew: isNew, initial: isNew ? initial : nil,
                                   allowDanger: allowDanger, reappeared: missingBefore.contains(path), knownIno: inodes[path].flatMap { UInt64($0) },
                                   prefetched: pre[path], state: &state)
            if pass.editing { anyHeld = true; held[wkey] = pass.held; editingNew.insert(wkey); continue }
            editingNew.remove(wkey)
            if pass.held > 0 { anyHeld = true; held[wkey] = pass.held } else { held[wkey] = nil }
            if pass.missing { missing.insert(path) }
            if pass.skipped {
                // A file that is not there holds nothing back: the cursor goes on, and the server's whole copy comes when it is back.
                if pass.missing { continue }
                if isNew { waiting.insert(wkey) } else { anyHeld = true }
                continue
            }
            missing.remove(path)
            waiting.remove(wkey)
            lockedFiles.remove(wkey)
            files[path] = state
            if pass.ino != 0 { inodes[path] = String(pass.ino) }
            pushes += pass.pushes
            notes += pass.notes
            if !pass.items.isEmpty && !isNew {
                var a = appliedBy[path] ?? EnvApplied(root: root, path: path, who: pass.who, items: [], shown: Date())
                a.items += pass.items
                a.who = pass.who
                appliedBy[path] = a
            }
            if pass.wrote { for m in models.allObjects { m.syncWritten(root: root, path: path) } }
        }
        setFiles(id, root, files)
        setInodes(id, root, inodes)
        setMissing(id, root, missing)
        for (_, a) in appliedBy { show(a) }
        if let n = notes.first { errorText[id] = L("env.share.err.badVar", ["key": n]); bump() }
        // Local changes out, 200 at a time.
        var failed = false
        var index = 0
        while index < pushes.count {
            let chunk = Array(pushes[index ..< min(index + 200, pushes.count)])
            index += 200
            let body: [String: Any] = ["changes": chunk.map { c -> [String: Any] in
                var d: [String: Any] = ["path": c.path, "name": c.name, "op": c.op, "base": c.base]
                if c.op == "set" { d["value"] = c.value ?? ""; d["enabled"] = c.enabled }
                return d
            }]
            let r = await call("POST", "v1/env/shares/\(id)/changes", body)
            if let e = r.error {
                if e == "not_found" { endShare(id, text: L("env.share.ended.removed", ["title": shown(share.title)])) }
                else if e != "offline" { fail(id, e) }
                failed = true
                break
            }
            if notes.isEmpty { errorText[id] = nil }
            let results = r.json["results"] as? [[String: Any]] ?? []
            applyResults(id, root: root, chunk: chunk, results: results, share: share)
        }
        // A clean pass takes an old message away (a "save first" or an undo note must not stay for ever).
        if !failed, notes.isEmpty, let t = errorAt[id], Date().timeIntervalSince(t) > 5 { errorText[id] = nil }
        return anyHeld
    }

    private static let knownErrors: Set<String> = [
        "offline", "not_friends", "too_many_members", "too_many_files", "too_many_vars", "too_big", "too_many_shares", "file_exists",
        "already_member", "owner_cannot_leave", "not_owner", "not_shared_file", "bad_change", "self", "members_required", "rate_limited",
        "bad_name", "bad_path", "duplicate", "not_allowed", "not_member", "owner",
    ]

    /// An API error code as words (the code never reaches the screen).
    private func errorMessage(_ e: String) -> String {
        if e == "sign_in" { return L("env.share.signIn") }
        return Self.knownErrors.contains(e) ? L("env.share.err." + e) : L("env.share.err.failed")
    }

    private func fail(_ id: String, _ code: String) {
        errorText[id] = errorMessage(code)
        bump()
    }

    private func setFiles(_ id: String, _ root: String, _ files: [String: [String: EnvVarState]]) {
        guard var st = store.shares[id], let i = st.links.firstIndex(where: { $0.root == root }) else { return }
        st.links[i].files = files
        store.shares[id] = st
        persist()
    }

    private func mutate(_ id: String, _ root: String, _ change: (inout [String: [String: EnvVarState]]) -> Void) {
        guard var st = store.shares[id], let i = st.links.firstIndex(where: { $0.root == root }) else { return }
        change(&st.links[i].files)
        store.shares[id] = st
        persist()
    }

    private func applyResults(_ id: String, root: String, chunk: [Push], results: [[String: Any]], share: EnvShare) {
        mutate(id, root) { files in
            for (i, c) in chunk.enumerated() where i < results.count {
                let r = results[i]
                let version = (r["version"] as? NSNumber)?.intValue ?? 0
                switch r["status"] as? String {
                case "applied", "same":
                    if c.op == "delete" { files[c.path]?[c.name] = nil } else {
                        files[c.path, default: [:]][c.name] = EnvVarState(v: version, h: hash(c.value ?? ""), e: c.enabled, local: false, conflict: nil)
                    }
                case "conflict":
                    let cur = r["current"] as? [String: Any] ?? [:]
                    let deleted = cur["deleted"] as? Bool ?? false
                    let value = cur["value"] as? String
                    let enabled = cur["enabled"] as? Bool ?? true
                    if c.op == "set", !deleted, Self.same(value, c.value), enabled == c.enabled {
                        files[c.path, default: [:]][c.name] = EnvVarState(v: version, h: hash(c.value ?? ""), e: c.enabled, local: false, conflict: nil)
                    } else {
                        var s = files[c.path]?[c.name] ?? EnvVarState(v: 0, h: "", e: true, local: false, conflict: nil)
                        s.conflict = .init(v: version)
                        files[c.path, default: [:]][c.name] = s
                        remote[id, default: [:]][c.path, default: [:]][c.name] = EnvRemote(value: value, enabled: enabled, version: version, seq: 0, deleted: deleted,
                                                                                    by: cur["by"] as? String, at: cur["at"] as? String, undo: false)
                    }
                default: break
                }
            }
        }
        bump()
    }

    /// One file: the remote changes first (rules 1 to 4 of the contract), then what changed here. Written once.
    /// A file that is not there is created only when it is new to this link; one this link synced before is paused (never
    /// recreated and never taken for "every name deleted"). A file that came back (`reappeared`) is compared with the server first:
    /// names it lacks come back from the server's copy, and values that differ from the last sync are conflicts, not pushes.
    /// A file replaced while the app was away (another inode, or most of the synced names changed or gone at once: a template
    /// copied over it) is treated the same way.
    private func processFile(_ id: String, share: EnvShare, root: String, path: String, changes: [(String, EnvRemote)], isNew: Bool, initial: EnvInitial?,
                             allowDanger: Set<String>, reappeared reappearedIn: Bool, knownIno: UInt64?,
                             prefetched: (c: EnvFiles.Content, lines: [EnvFiles.Line])?, state: inout [String: EnvVarState]) -> FilePass {
        let original = state
        let wkey = id + "\u{1}" + root + "\u{1}" + path
        let serverFile = remote[id]?[path] ?? [:]
        var pass = FilePass()
        // The editor has unsaved edits of this file and the sync would write the file (a first link, or the file is back): wait for it.
        if isNew || reappearedIn, isHeld(root: root, path: path) {
            pass.editing = true
            pass.held = max(changes.count, 1)
            return pass
        }
        for attempt in 0 ..< 3 {
            state = original
            pass = FilePass()
            var reappeared = reappearedIn
            var text = "", bom = false, mtime = 0.0, ino: UInt64 = 0, ours = false
            var created = false
            var parsed: [EnvFiles.Line]?
            do {
                let c: EnvFiles.Content
                if attempt == 0, let pre = prefetched { c = pre.c; parsed = pre.lines } else { c = try EnvFiles.read(path, in: root) }
                text = c.text; bom = c.bom; mtime = c.mtime; ino = c.ino; ours = c.ours
            } catch EnvFiles.Failure.notAllowed {
                var st = stat()
                let there = lstat((real(root) as NSString).appendingPathComponent(path), &st) == 0
                if there { pass.skipped = true; state = original; return pass }
                // Not there. A file this link synced before is paused: recreating it would push "every other name deleted".
                if !isNew { pass.skipped = true; pass.missing = true; state = original; return pass }
                let wants = initial?.link == true || changes.contains { !$0.1.deleted }
                guard wants, (try? EnvFiles.create(path, in: root)) != nil, let c = try? EnvFiles.read(path, in: root) else {
                    pass.skipped = true; state = original; return pass
                }
                text = c.text; mtime = c.mtime; ino = c.ino
                created = true
            } catch {
                lockedFiles.insert(wkey)
                pass.skipped = true; state = original; bump(); return pass
            }
            pass.ino = ino
            // Another file under the same name (rm and made again, a copy, but also an editor's or an AI tool's safe save, which
            // writes a new file and renames it over): on its own that is an ordinary save, so it only makes the check below stricter.
            let inoChanged = !isNew && !created && knownIno != nil && ino != 0 && ino != knownIno && !ours
            var lines = parsed ?? EnvFiles.parse(text)
            let crlf = lines.first?.eol == "\r\n"
            let finalNewline = text.isEmpty || text.utf8.last == 0x0A
            // One hash per value in this pass (a value is hashed the first time it is asked about).
            var memo: [String: String] = [:]
            func H(_ v: String) -> String {
                if let h = memo[v] { return h }
                let h = hash(v)
                memo[v] = h
                return h
            }
            func compute() -> Eff {
                Self.effective(lines, synced: state.compactMapValues { $0.h.isEmpty ? nil : $0.h }, hasher: H)
            }
            var eff = compute()
            // Most of the synced names changed or gone at once (`cp .env.example .env` while the app was closed): the file was replaced.
            // With another inode a third is enough.
            if !reappeared, !isNew, !created, initial?.link != true {
                let synced = original.filter { $0.value.v > 0 && !$0.value.local && $0.value.conflict == nil }
                if synced.count >= 3 {
                    var diff = 0
                    for (name, s) in synced {
                        guard let e = eff[name] else { diff += 1; continue }
                        if !e.ambiguous, s.h != H(e.value) || s.e != e.enabled { diff += 1 }
                    }
                    if diff >= 3, diff * (inoChanged ? 3 : 2) > synced.count { reappeared = true }
                }
            }
            var edited = false
            var unwritable = false
            /// Names whose lines go when the pass ends (taking them out at once would move the index of every line after them).
            var removed = Set<String>()
            func flushRemoved() {
                guard !removed.isEmpty else { return }
                lines.removeAll { $0.kind == .pair && removed.contains($0.key) }
                removed = []
                eff = compute()
            }
            /// Sets a line to the server's value, then looks at the file again: it must be that line that stands for the name now
            /// (a switched-off line with another enabled one before it would hand the name that other value). A line that is
            /// commented out is never rewritten into a live one: the comment stays and a new line follows.
            func apply(_ idx: Int, _ value: String, _ enabled: Bool, _ name: String) -> Bool {
                unwritable = false
                var target = idx
                var added = false
                let backup = lines[idx]
                if enabled && !lines[idx].enabled {
                    var l = EnvFiles.Line(kind: .pair, raw: "")
                    l.key = name
                    guard EnvFiles.setValue(&l, canonical: value, enabled: true) else { unwritable = true; return false }
                    lines.append(l)
                    target = lines.count - 1
                    added = true
                } else if !EnvFiles.setValue(&lines[idx], canonical: value, enabled: enabled) {
                    unwritable = true
                    return false
                }
                if let x = Self.effectiveOne(lines, name, synced: H(value), hasher: H), x.index == target, !x.ambiguous, Self.same(x.value, value), x.enabled == enabled {
                    eff[name] = x
                    edited = true
                    return true
                }
                if added { lines.removeLast() } else { lines[idx] = backup }
                return false
            }
            var remoteChanges = changes
            if !remoteChanges.isEmpty, initial?.link != true, isHeld(root: root, path: path) {
                pass.held = remoteChanges.count
                remoteChanges = []
            }
            if reappeared {
                // The file is back (made again, maybe from a template): names of the last sync it lacks come back as the server has them.
                for (name, s) in original.sorted(by: { $0.key < $1.key }) where s.v > 0 && !s.local && eff[name] == nil {
                    if let r = serverFile[name], !r.deleted, let value = r.value {
                        var l = EnvFiles.Line(kind: .pair, raw: "")
                        l.key = name
                        if EnvFiles.setValue(&l, canonical: value, enabled: r.enabled) {
                            lines.append(l)
                            edited = true
                            state[name] = EnvVarState(v: r.version, h: H(value), e: r.enabled, local: false, conflict: nil)
                        } else {
                            state[name] = EnvVarState(v: r.version, h: "", e: r.enabled, local: false, conflict: .init(v: r.version), bad: true)
                        }
                    } else { state[name] = nil }
                }
                eff = compute()
            }
            for (name, c) in remoteChanges {
                guard EnvFiles.validKey(name) else { continue }
                let key = path + "\u{1}" + name
                let cur = eff[name]
                let s = state[name]
                pass.who = memberName(share, c.by)
                func conflict(bad: Bool = false) {
                    var v = s ?? EnvVarState(v: 0, h: "", e: true, local: false, conflict: nil)
                    v.conflict = .init(v: c.version)
                    v.bad = bad ? true : nil
                    state[name] = v
                }
                if s?.local == true { state[name]?.v = c.version; continue }
                let sameAsCur = cur != nil && Self.same(cur!.value, c.value) && cur!.enabled == c.enabled
                let dangerous = !c.deleted && Self.isDangerous(name) && !sameAsCur
                if let initial, !initial.auto {
                    // The link window: the user's own choices.
                    if dangerous, !initial.danger.contains(key), !allowDanger.contains(key) {
                        state[name] = EnvVarState(v: c.version, h: "", e: true, local: true, conflict: nil)
                        continue
                    }
                    if cur != nil, !c.deleted, !sameAsCur, initial.mine.contains(key) {
                        state[name] = EnvVarState(v: c.version, h: "", e: true, local: true, conflict: nil)
                        continue
                    }
                } else if dangerous, !allowDanger.contains(key) {
                    conflict()
                    continue
                }
                // Switched off here with no line holding the synced value: nothing of the server's is written over some other commented line.
                if cur?.ambiguous == true { conflict(); continue }
                if c.deleted {
                    guard let cur else { state[name] = nil; continue }
                    if let s, s.h == H(cur.value), s.e == cur.enabled {
                        removed.insert(name)
                        eff[name] = nil
                        edited = true
                        state[name] = nil
                        pass.items.append(.init(name: name, kind: .removed, version: c.version))
                    } else { conflict() }
                    continue
                }
                guard let value = c.value else { continue }
                if let s, s.conflict == nil, c.version <= s.v, s.v > 0, initial?.link != true { continue }
                guard let cur else {
                    if removed.contains(name) { flushRemoved() }
                    var l = EnvFiles.Line(kind: .pair, raw: "")
                    l.key = name
                    guard EnvFiles.setValue(&l, canonical: value, enabled: c.enabled) else { conflict(bad: true); continue }
                    lines.append(l)
                    eff[name] = (EnvFiles.canonical(l), c.enabled, lines.count - 1, false)
                    edited = true
                    state[name] = EnvVarState(v: c.version, h: H(value), e: c.enabled, local: false, conflict: nil)
                    pass.items.append(.init(name: name, kind: .added, version: c.version))
                    continue
                }
                if Self.same(cur.value, value) && cur.enabled == c.enabled {
                    state[name] = EnvVarState(v: c.version, h: H(value), e: c.enabled, local: false, conflict: nil)
                } else if let initial, !initial.auto, !initial.mine.contains(key) {
                    // "Use theirs" in the link window.
                    if apply(cur.index, value, c.enabled, name) {
                        state[name] = EnvVarState(v: c.version, h: H(value), e: c.enabled, local: false, conflict: nil)
                    } else { conflict(bad: unwritable) }
                } else if let s, s.conflict == nil, s.h == H(cur.value), s.e == cur.enabled {
                    if apply(cur.index, value, c.enabled, name) {
                        state[name] = EnvVarState(v: c.version, h: H(value), e: c.enabled, local: false, conflict: nil)
                        pass.items.append(.init(name: name, kind: .changed, version: c.version))
                    } else { conflict(bad: unwritable) }
                } else { conflict() }
            }
            // A first link: names only this computer has stay here.
            if initial?.link == true {
                for (name, _) in eff where state[name] == nil { state[name] = EnvVarState(v: 0, h: "", e: true, local: true, conflict: nil) }
            }
            // What changed here, to go out.
            for (name, cur) in eff.sorted(by: { $0.key < $1.key }) {
                let s = state[name]
                if s?.local == true || s?.conflict != nil { continue }
                if cur.ambiguous {
                    // Switched off here: the server's own value goes out as switched off, never another commented line's.
                    if let s, s.v > 0, s.e, let t = serverFile[name], !t.deleted, t.version == s.v, let tv = t.value, Self.sendable(name, tv), H(tv) == s.h {
                        pass.pushes.append(Push(path: path, name: name, op: "set", value: tv, enabled: false, base: s.v))
                    }
                    continue
                }
                guard Self.sendable(name, cur.value) else {
                    // A name or value the API would refuse stays on this computer (one bad variable never blocks the others).
                    state[name] = EnvVarState(v: s?.v ?? 0, h: s?.h ?? "", e: s?.e ?? true, local: true, conflict: nil)
                    pass.notes.append(name)
                    continue
                }
                if let s, s.v > 0 {
                    if s.h != H(cur.value) || s.e != cur.enabled {
                        if reappeared {
                            // Not a decision: the file came back (from a template, say). The user picks, nothing silently overwrites the shared value.
                            var v = s
                            v.conflict = .init(v: serverFile[name]?.version ?? s.v)
                            state[name] = v
                        } else {
                            pass.pushes.append(Push(path: path, name: name, op: "set", value: cur.value, enabled: cur.enabled, base: s.v))
                        }
                    }
                } else if s == nil || s?.v == 0 {
                    if reappeared, let t = serverFile[name], t.deleted {
                        // A name someone deleted, back in a file that came back: the user decides, it is not pushed over the deletion.
                        state[name] = EnvVarState(v: t.version, h: "", e: cur.enabled, local: false, conflict: .init(v: t.version))
                    } else if reappeared, s == nil {
                        // Not part of the last sync (a template's placeholders, say): stays here until the user shares it.
                        state[name] = EnvVarState(v: 0, h: "", e: true, local: true, conflict: nil)
                    } else {
                        pass.pushes.append(Push(path: path, name: name, op: "set", value: cur.value, enabled: cur.enabled, base: 0))
                    }
                }
            }
            if !created && !reappeared && initial?.link != true {
                for (name, s) in state where s.v > 0 && eff[name] == nil && !s.local && s.conflict == nil {
                    pass.pushes.append(Push(path: path, name: name, op: "delete", value: nil, enabled: true, base: s.v))
                }
            }
            guard edited else { return pass }
            flushRemoved()
            let out = EnvFiles.text(of: lines, crlf: crlf, finalNewline: finalNewline)
            // A received value never makes a second entry (or loses one): what was written is read again and must hold the very names and values.
            let want = lines.filter { $0.kind == .pair }
            let got = EnvFiles.parse(out).filter { $0.kind == .pair }
            let same = want.count == got.count && zip(want, got).allSatisfy {
                $0.key == $1.key && $0.enabled == $1.enabled && EnvFiles.canonical($0).utf8.elementsEqual(EnvFiles.canonical($1).utf8)
            }
            guard same else {
                errorText[id] = L("env.share.err.verify", ["file": (path as NSString).lastPathComponent])
                bump()
                state = original
                return FilePass(skipped: true)
            }
            do {
                let newMtime = try EnvFiles.write(out, bom: bom, rel: path, in: root, base: mtime)
                pass.wrote = true
                if let n = EnvFiles.inode(path, in: root) { pass.ino = n }
                remember(root, path, mtime: newMtime)
                return pass
            } catch EnvFiles.Failure.conflict {
                continue
            } catch {
                lockedFiles.insert(wkey)
                state = original
                return FilePass(skipped: true)
            }
        }
        state = original
        return FilePass(skipped: true)
    }

    /// The file's signature after this app wrote it, so the watcher doesn't take that for a change made elsewhere.
    private func remember(_ root: String, _ path: String, mtime: Double) {
        if let sig = signature(root, path) { sigs[root + "\u{1}" + path] = (sig, Date(), false) }
    }

    private func signature(_ root: String, _ path: String) -> String? { Self.signature(root, path) }

    nonisolated private static func signature(_ root: String, _ path: String) -> String? {
        guard let info = EnvFiles.check(path, in: root) else { return nil }
        var st = stat()
        guard stat(info.real, &st) == 0 else { return nil }
        return "\(st.st_mtimespec.tv_sec).\(st.st_mtimespec.tv_nsec)-\(st.st_size)-\(st.st_ino)"
    }

    // MARK: watching the linked files

    private var watchBusy = false

    /// Every 2 s: a linked file that changed and then stayed the same for a while (this tick against the last) is reconciled. A file
    /// that vanished, or one that was missing and is back, is reconciled at once. The `stat`s run off the main thread.
    private func watch() {
        guard accountId != nil, !watchBusy else { return }
        var items: [(id: String, root: String, path: String, missing: Bool)] = []
        for (id, st) in store.shares where share(id)?.pending != true {
            for l in st.links {
                for path in l.files.keys { items.append((id, l.root, path, false)) }
                for path in l.missing ?? [] where l.files[path] != nil { items.append((id, l.root, path, true)) }
            }
        }
        guard !items.isEmpty else { return }
        watchBusy = true
        DispatchQueue.global(qos: .utility).async {
            let found = items.map { Self.signature($0.root, $0.path) }
            DispatchQueue.main.async {
                MainActor.assumeIsolated { EnvSync.shared.applySignatures(items, found) }
            }
        }
    }

    private func applySignatures(_ items: [(id: String, root: String, path: String, missing: Bool)], _ found: [String?]) {
        watchBusy = false
        let now = Date()
        var due = Set<String>()
        for (n, it) in items.enumerated() {
            let key = it.root + "\u{1}" + it.path
            guard store.shares[it.id] != nil else { continue }
            guard let sig = found[n] else {
                if sigs[key] != nil { sigs[key] = nil; due.insert(it.id) }
                continue
            }
            guard let old = sigs[key] else { sigs[key] = (sig, now, false); if it.missing { due.insert(it.id) }; continue }
            if old.sig != sig { sigs[key] = (sig, now, true) }
            else if old.pending, now.timeIntervalSince(old.at) >= 0.8 { sigs[key] = (sig, old.at, false); due.insert(it.id) }
        }
        for id in due { sync(id) }
    }

    // MARK: models (the editor)

    func register(_ m: EnvModel) { models.add(m) }

    /// The editor saved or dropped its changes: what was held back applies now, and what was saved goes out.
    func editorSettled(folder: String) {
        guard let l = link(for: folder) else { return }
        sync(l.share.id)
    }

    func hasHeld(folder: String, rel: String) -> Int {
        guard let l = link(for: folder) else { return 0 }
        let p = l.prefix.isEmpty ? rel : l.prefix + "/" + rel
        return held[l.share.id + "\u{1}" + l.root + "\u{1}" + p] ?? 0
    }

    func isLocked(folder: String, rel: String) -> Bool {
        guard let l = link(for: folder) else { return false }
        let p = l.prefix.isEmpty ? rel : l.prefix + "/" + rel
        return lockedFiles.contains(l.share.id + "\u{1}" + l.root + "\u{1}" + p)
    }

    /// The env view of a folder opened: this share's cursor is seen, and the server's copy is looked at again (what can be undone).
    func viewOpened(folder: String) {
        prepare(folder)
        guard let l = link(for: folder) else { openedWaiting.insert(real(folder)); return }
        if let c = store.shares[l.share.id]?.cursor { store.shares[l.share.id]?.seen = c }
        persist()
        if Date().timeIntervalSince(lastFull[l.share.id] ?? .distantPast) > 30 { fullNext.insert(l.share.id) }
        sync(l.share.id)
        bump()
    }

    func hasUnseen(folder: String) -> Bool {
        guard let l = link(for: folder), let st = store.shares[l.share.id] else { return false }
        return st.cursor > st.seen
    }

    // MARK: what the editor shows

    func sharePath(_ l: (share: EnvShare, root: String, prefix: String), _ rel: String) -> String { l.prefix.isEmpty ? rel : l.prefix + "/" + rel }

    /// A file of the share this folder was told to stop syncing: it is in the share but never read, written or pushed here.
    func isIgnored(folder: String, rel: String) -> Bool {
        guard let l = link(for: folder) else { return false }
        let p = sharePath(l, rel)
        return l.share.paths.contains(p) && store.shares[l.share.id]?.links.first { $0.root == l.root }?.ignored?.contains(p) == true
    }

    /// "Sync here again" on a file that was left out: it counts as new here again and is merged by the safe rules.
    func syncHereAgain(folder: String, rel: String) {
        guard let l = link(for: folder), var st = store.shares[l.share.id], let i = st.links.firstIndex(where: { $0.root == l.root }) else { return }
        let p = sharePath(l, rel)
        let ig = (st.links[i].ignored ?? []).filter { $0 != p }
        st.links[i].ignored = ig.isEmpty ? nil : ig
        store.shares[l.share.id] = st
        persist()
        fullNext.insert(l.share.id)
        sync(l.share.id)
        bump()
    }

    func isShared(folder: String, rel: String) -> Bool {
        guard let l = link(for: folder) else { return false }
        return l.share.paths.contains(sharePath(l, rel)) && !isIgnored(folder: folder, rel: rel)
    }

    func row(folder: String, rel: String, name: String) -> EnvRowInfo? {
        guard let l = link(for: folder), l.share.paths.contains(sharePath(l, rel)), !isIgnored(folder: folder, rel: rel) else { return nil }
        let p = sharePath(l, rel)
        let s = store.shares[l.share.id]?.links.first { $0.root == l.root }?.files[p]?[name]
        let r = remote[l.share.id]?[p]?[name]
        let conflict = s?.conflict != nil
        return EnvRowInfo(version: r?.version ?? s?.v ?? 0, local: s?.local == true, conflict: conflict, conflictDeleted: conflict && (r?.deleted ?? false),
                          danger: conflict && s?.bad != true && Self.isDangerous(name) && !(r?.deleted ?? false), by: memberName(l.share, r?.by), undo: r?.undo ?? false,
                          unwritable: conflict && s?.bad == true)
    }

    /// The last 4 characters of the value a friend set (what the conflict band shows); nil when there is none or the streamer hides values.
    func theirTail(folder: String, rel: String, name: String) -> String? {
        guard !Streamer.on, let l = link(for: folder), let v = remote[l.share.id]?[sharePath(l, rel)]?[name], !v.deleted, let val = v.value, val.count >= 12 else { return nil }
        return String(val.suffix(4))
    }

    /// Dangerous names a friend set that are held and not in the file yet (so no row shows them): name and who.
    func heldDangers(folder: String, rel: String, inFile names: Set<String>) -> [(name: String, by: String)] {
        guard let l = link(for: folder) else { return [] }
        let p = sharePath(l, rel)
        guard let state = store.shares[l.share.id]?.links.first(where: { $0.root == l.root })?.files[p] else { return [] }
        return state.filter { n, v in v.conflict != nil && !names.contains(n) && (v.bad == true || Self.isDangerous(n)) && remote[l.share.id]?[p]?[n]?.deleted == false }
            .keys.sorted().map { ($0, memberName(l.share, remote[l.share.id]?[p]?[$0]?.by)) }
    }

    /// Files of the share this folder lost (deleted here): paused until they are back.
    func missingFiles(root: String) -> [String] {
        guard let r = shareRoot(of: root) else { return [] }
        for st in store.shares.values { if let l = st.links.first(where: { $0.root == r }) { return l.missing ?? [] } }
        return []
    }

    /// A variable the share does not know yet, or one the file only has here: "Only me" can be set before it ever goes.
    func deleted(folder: String, rel: String) -> [EnvDeleted] {
        guard let l = link(for: folder) else { return [] }
        let p = sharePath(l, rel)
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let g = ISO8601DateFormatter()
        return (remote[l.share.id]?[p] ?? [:]).filter { $0.value.deleted && $0.value.undo }.map { n, r in
            EnvDeleted(name: n, by: memberName(l.share, r.by), at: r.at.flatMap { f.date(from: $0) ?? g.date(from: $0) }, version: r.version)
        }.sorted { ($0.at ?? .distantPast) > ($1.at ?? .distantPast) }
    }

    func statusLine(folder: String, rel: String) -> String? {
        guard let a = applied, let l = link(for: folder), a.root == l.root, a.path == sharePath(l, rel) else { return nil }
        return Self.words(a)
    }

    static func words(_ a: EnvApplied) -> String {
        if a.items.count == 1, let i = a.items.first {
            return L(i.kind == .added ? "env.share.status.added" : i.kind == .removed ? "env.share.status.removed" : "env.share.status.changed", ["name": a.who, "key": i.name])
        }
        return L("env.share.status.many", ["name": a.who, "count": a.items.count])
    }

    private func show(_ a: EnvApplied) {
        applied = a
        appliedWork?.cancel()
        let w = DispatchWorkItem { MainActor.assumeIsolated { EnvSync.shared.applied = nil } }
        appliedWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 8, execute: w)
    }

    /// Undo of what the status line says: an added name is deleted, a changed or deleted one is brought back.
    func undoApplied() {
        guard let a = applied, let sid = linkedRoots()[a.root] else { return }
        applied = nil
        appliedWork?.cancel()
        enqueue(sid) { [weak self] in
            guard let self else { return }
            for i in a.items {
                switch i.kind {
                case .added:
                    let r = await self.call("POST", "v1/env/shares/\(sid)/changes", ["changes": [["path": a.path, "name": i.name, "op": "delete", "base": i.version]]])
                    // Only an accepted delete takes the line away: a conflict (the name changed again) or an error leaves everything as it is.
                    let status = (r.json["results"] as? [[String: Any]])?.first?["status"] as? String
                    guard r.error == nil, status == "applied" || status == "same" else {
                        if let e = r.error { if e != "offline" { self.fail(sid, e) } } else { self.errorText[sid] = L("env.share.err.undoConflict"); self.bump() }
                        continue
                    }
                    self.mutate(sid, a.root) { $0[a.path]?[i.name] = nil }
                    // The line goes with it.
                    self.removeLine(root: a.root, path: a.path, name: i.name)
                case .changed, .removed:
                    await self.restoreNow(sid, root: a.root, path: a.path, name: i.name, base: i.version)
                }
            }
        }
    }

    private func removeLine(root: String, path: String, name: String) {
        guard let c = try? EnvFiles.read(path, in: root) else { return }
        var lines = EnvFiles.parse(c.text)
        lines.removeAll { $0.kind == .pair && $0.key == name }
        let crlf = lines.first?.eol == "\r\n"
        if let m = try? EnvFiles.write(EnvFiles.text(of: lines, crlf: crlf, finalNewline: c.text.isEmpty || c.text.utf8.last == 0x0A), bom: c.bom, rel: path, in: root, base: c.mtime) {
            remember(root, path, mtime: m)
            for model in models.allObjects { model.syncWritten(root: root, path: path) }
        }
    }

    // MARK: editor actions

    private func context(_ folder: String, _ rel: String) -> (id: String, root: String, path: String)? {
        guard let l = link(for: folder) else { return nil }
        return (l.share.id, l.root, sharePath(l, rel))
    }

    /// "Only me" and "Share again" on a row.
    func setLocal(folder: String, rel: String, name: String, local: Bool) {
        guard let c = context(folder, rel) else { return }
        mutate(c.id, c.root) { files in
            var s = files[c.path]?[name] ?? EnvVarState(v: 0, h: "", e: true, local: false, conflict: nil)
            s.local = local
            files[c.path, default: [:]][name] = s
        }
        bump()
        if !local { sync(c.id) }
    }

    /// The files of a share on this computer, with the names kept only here and the others the share knows (for the manage window).
    struct OnlyMeFile: Identifiable {
        var id: String { path }
        var path: String
        var mine: [String]
        var others: [String]
    }

    func onlyMeFiles(shareId id: String) -> [OnlyMeFile] {
        guard let st = store.shares[id], let s = share(id) else { return [] }
        return s.paths.compactMap { path in
            guard let states = st.links.compactMap({ $0.files[path] }).first else { return nil }
            let known = Set(states.keys).union((remote[id]?[path] ?? [:]).filter { !$0.value.deleted }.keys)
            let mine = states.filter { $0.value.local }.keys.sorted()
            return OnlyMeFile(path: path, mine: mine, others: known.subtracting(mine).sorted())
        }
    }

    /// "Only me" / "Share again" for a name of a file of the share, from the manage window.
    func setLocal(shareId id: String, path: String, name: String, local: Bool) {
        guard let root = store.shares[id]?.links.first(where: { $0.files[path] != nil })?.root else { return }
        mutate(id, root) { files in
            var s = files[path]?[name] ?? EnvVarState(v: 0, h: "", e: true, local: false, conflict: nil)
            s.local = local
            files[path, default: [:]][name] = s
        }
        bump()
        if !local { sync(id) }
    }

    /// The version a variable can still be brought back from (the API says so for 14 days), nil when it can't.
    func restorableVersion(shareId id: String, path: String, name: String) -> Int? {
        guard store.shares[id]?.links.contains(where: { $0.files[path] != nil }) == true, let r = remote[id]?[path]?[name], r.undo else { return nil }
        return r.version
    }

    func restore(shareId id: String, path: String, name: String, base: Int) {
        guard let root = store.shares[id]?.links.first(where: { $0.files[path] != nil })?.root else { return }
        enqueue(id) { [weak self] in await self?.restoreNow(id, root: root, path: path, name: name, base: base) }
    }

    /// Conflict band: Theirs writes the server's value (or deletes), Mine pushes the local one. `apply` false: "Don't apply" on a
    /// danger band, the name stays on this computer.
    func resolve(folder: String, rel: String, name: String, theirs: Bool, apply: Bool = true) {
        guard let c = context(folder, rel) else { return }
        enqueue(c.id) { [weak self] in
            guard let self else { return }
            if !theirs {
                self.mutate(c.id, c.root) { files in
                    guard var s = files[c.path]?[name] else { return }
                    if apply {
                        // Mine: the version the server has now is the base; a changed hash makes the push below send it.
                        // An empty hash differs from every value (a name with only commented lines stays unambiguous, and goes out).
                        s.v = s.conflict?.v ?? s.v
                        s.h = ""
                    } else {
                        s.local = true
                    }
                    s.conflict = nil
                    s.bad = nil
                    files[c.path]?[name] = s
                }
                self.bump()
                return
            }
            // The editor has unsaved edits of this file: nothing changes (the band stays) until they are saved or dropped.
            if self.isHeld(root: c.root, path: c.path) { self.errorText[c.id] = L("env.share.err.saveFirst"); self.bump(); return }
            var server = self.remote[c.id]?[c.path]?[name]
            if server == nil || !self.complete.contains(c.id) {
                let r = await self.call("GET", "v1/env/shares/\(c.id)/changes?since=0")
                if r.error == nil {
                    self.remote[c.id] = [:]
                    self.complete.insert(c.id)
                    for v in (r.json["vars"] as? [[String: Any]] ?? []).compactMap(Self.parseRemote) { self.remote[c.id, default: [:]][v.path, default: [:]][v.name] = v.r }
                    server = self.remote[c.id]?[c.path]?[name]
                }
            }
            guard let server else {
                // The deletion is gone from the server (purged): nothing to bring back, so the state and the line go.
                if self.complete.contains(c.id) {
                    self.mutate(c.id, c.root) { $0[c.path]?[name] = nil }
                    self.removeLine(root: c.root, path: c.path, name: name)
                    self.bump()
                }
                return
            }
            // The server's copy wins: the name is made "unchanged since sync" first, so the ordinary rules write it.
            let cur = (try? EnvFiles.read(c.path, in: c.root)).flatMap { Self.effective(EnvFiles.parse($0.text))[name] }
            self.mutate(c.id, c.root) { files in
                var s = files[c.path]?[name] ?? EnvVarState(v: 0, h: "", e: true, local: false, conflict: nil)
                s.conflict = nil
                s.bad = nil
                s.local = false
                s.v = max(0, server.version - 1)
                if let cur { s.h = self.hash(cur.value); s.e = cur.enabled }
                files[c.path, default: [:]][name] = s
            }
            let key = c.path + "\u{1}" + name
            if let sh = self.share(c.id) {
                _ = await self.reconcile(c.id, share: sh, root: c.root, batch: [c.path: [(name, server)]], fresh: [], initial: nil, allowDanger: [key])
            }
            self.bump()
        }
    }

    /// "Don't apply" on a danger band.
    func skipDanger(folder: String, rel: String, name: String) { resolve(folder: folder, rel: rel, name: name, theirs: false, apply: false) }

    /// "Bring back the previous value" on a row, and "Restore" on a deleted one.
    func restore(folder: String, rel: String, name: String, base: Int) {
        guard let c = context(folder, rel) else { return }
        enqueue(c.id) { [weak self] in await self?.restoreNow(c.id, root: c.root, path: c.path, name: name, base: base) }
    }

    private func restoreNow(_ id: String, root: String, path: String, name: String, base: Int) async {
        let r = await call("POST", "v1/env/shares/\(id)/restore", ["path": path, "name": name, "base": base])
        guard r.error == nil, let result = r.json["result"] as? [String: Any] else { if let e = r.error, e != "offline" { fail(id, e) }; return }
        guard result["status"] as? String == "applied", let value = result["value"] as? String,
              let version = (result["version"] as? NSNumber)?.intValue else {
            if result["status"] as? String == "gone" { errorText[id] = L("env.share.undo.gone"); bump() }
            if result["status"] as? String == "conflict" { errorText[id] = L("env.share.err.undoConflict"); bump() }
            return
        }
        let c = EnvRemote(value: value, enabled: result["enabled"] as? Bool ?? true, version: version, seq: (r.json["seq"] as? NSNumber)?.intValue ?? 0,
                          deleted: false, by: accountId, at: nil, undo: true)
        remote[id, default: [:]][path, default: [:]][name] = c
        // Written like any remote change; a name this computer changed meanwhile becomes a conflict instead.
        if let sh = share(id) { _ = await reconcile(id, share: sh, root: root, batch: [path: [(name, c)]], fresh: [], initial: nil, allowDanger: []) }
        fullNext.insert(id)
        bump()
    }

    /// Under the file list: "Not shared" · "Share too" (call 9).
    func shareFile(folder: String, rel: String) {
        guard let c = context(folder, rel) else { return }
        enqueue(c.id) { [weak self] in
            guard let self, let text = try? EnvFiles.read(c.path, in: c.root).text else { return }
            let eff = Self.effective(EnvFiles.parse(text))
            let vars = eff.sorted { $0.key < $1.key }.filter { Self.sendable($0.key, $0.value.value) }
                .map { ["name": $0.key, "value": $0.value.value, "enabled": $0.value.enabled] as [String: Any] }
            let r = await self.call("POST", "v1/env/shares/\(c.id)/files", ["path": c.path, "vars": vars])
            if let e = r.error { if e != "offline" { self.fail(c.id, e) }; return }
            var s = self.share(c.id)
            if s?.paths.contains(c.path) == false { s?.files.append(EnvFile(path: c.path, addedBy: self.accountId)); if let s { self.upsert(s) } }
            self.mutate(c.id, c.root) { files in
                var m: [String: EnvVarState] = [:]
                for (n, v) in eff where Self.sendable(n, v.value) { m[n] = EnvVarState(v: 1, h: self.hash(v.value), e: v.enabled, local: false, conflict: nil) }
                files[c.path] = m
            }
            if var st = self.store.shares[c.id], let i = st.links.firstIndex(where: { $0.root == c.root }), st.links[i].ignored?.contains(c.path) == true {
                let ig = (st.links[i].ignored ?? []).filter { $0 != c.path }
                st.links[i].ignored = ig.isEmpty ? nil : ig
                self.store.shares[c.id] = st
                self.persist()
            }
            self.fullNext.insert(c.id)
        }
    }

    func unshareFile(folder: String, rel: String) {
        guard let c = context(folder, rel) else { return }
        enqueue(c.id) { [weak self] in
            guard let self else { return }
            let r = await self.call("POST", "v1/env/shares/\(c.id)/files/remove", ["path": c.path])
            if let e = r.error { if e != "offline" { self.fail(c.id, e) }; return }
            self.mutate(c.id, c.root) { $0[c.path] = nil }
            if var s = self.share(c.id) { s.files.removeAll { $0.path == c.path }; self.upsert(s) }
        }
    }

    /// The file-missing band's "Stop syncing this file here": this folder only, the file stays in the share for everyone else.
    func stopSyncingHere(folder: String, path: String) {
        guard let r = shareRoot(of: folder) else { return }
        for (id, st) in store.shares {
            guard let i = st.links.firstIndex(where: { $0.root == r }) else { continue }
            var next = st
            next.links[i].files[path] = nil
            let m = (next.links[i].missing ?? []).filter { $0 != path }
            next.links[i].missing = m.isEmpty ? nil : m
            var ig = next.links[i].ignored ?? []
            if !ig.contains(path) { ig.append(path) }
            next.links[i].ignored = ig
            store.shares[id] = next
            let key = id + "\u{1}" + r + "\u{1}" + path
            held[key] = nil
            waiting.remove(key)
            editingNew.remove(key)
            lockedFiles.remove(key)
            sigs[r + "\u{1}" + path] = nil
            persist()
            bump()
            return
        }
    }

    func isOwner(_ s: EnvShare) -> Bool { s.owner.id == accountId }
    func isAdmin(_ s: EnvShare, _ id: String) -> Bool { s.owner.id == id || s.members.contains { $0.id == id && $0.admin == true && $0.invited != true } }
    /// Owner or admin: may invite and remove people.
    func canManage(_ s: EnvShare) -> Bool { accountId.map { isAdmin(s, $0) } ?? false }

    /// May this account remove a file from the share: the owner, or whoever added the file (the API decides; this only offers it to them).
    func canUnshareFile(folder: String, rel: String) -> Bool {
        guard let l = link(for: folder), let me = accountId, let f = l.share.files.first(where: { $0.path == sharePath(l, rel) }) else { return false }
        return l.share.owner.id == me || f.addedBy == me
    }

    // MARK: sharing, managing, answering invites

    private func message(_ e: String) -> String { errorMessage(e) }

    /// Creates a share (call 1) and ties this root to it, with every sent variable at version 1. `vars` are in memory only here.
    func create(title: String, remotes: [String], members: [String], root: String, files: [(path: String, vars: [(name: String, value: String, enabled: Bool)], onlyMe: [String])]) async -> String? {
        var body: [String: Any] = [
            "title": title, "members": members,
            "files": files.map { f in ["path": f.path, "vars": f.vars.map { ["name": $0.name, "value": $0.value, "enabled": $0.enabled] as [String: Any] }] as [String: Any] },
        ]
        if !remotes.isEmpty { body["remotes"] = Array(remotes.prefix(5)) }
        let r = await call("POST", "v1/env/shares", body)
        if let e = r.error { return message(e) }
        guard let s = (r.json["share"]).flatMap({ Self.decode(EnvShare.self, $0) }) else { return L("env.share.err.failed") }
        var fileStates: [String: [String: EnvVarState]] = [:]
        for f in files {
            var m: [String: EnvVarState] = [:]
            for v in f.vars { m[v.name] = EnvVarState(v: 1, h: hash(v.value), e: v.enabled, local: false, conflict: nil) }
            for n in f.onlyMe { m[n] = EnvVarState(v: 0, h: "", e: true, local: true, conflict: nil) }
            fileStates[f.path] = m
        }
        upsert(s)
        store.shares[s.id] = EnvShareState(cursor: s.seq, seen: s.seq, notHere: [], links: [EnvLink(root: root, files: fileStates)])
        complete.remove(s.id)
        fullNext.insert(s.id)
        persist()
        bump()
        return nil
    }

    func addMember(_ id: String, friend: String) async -> String? {
        let r = await call("POST", "v1/env/shares/\(id)/members", ["id": friend])
        if let e = r.error { return message(e) }
        await loadShares()
        return nil
    }

    func removeMember(_ id: String, member: String) async -> String? {
        let mine = member == accountId
        if mine { endingByMe.insert(id) }
        let r = await call("DELETE", "v1/env/shares/\(id)/members/\(member)")
        if let e = r.error { if mine { endingByMe.remove(id) }; return message(e) }
        if mine { endShare(id, text: nil) } else { await loadShares() }
        return nil
    }

    func setAdmin(_ id: String, member: String, admin: Bool) async -> String? {
        let r = await call("POST", "v1/env/shares/\(id)/admins/\(member)", ["admin": admin])
        if let e = r.error { return message(e) }
        await loadShares()
        return nil
    }

    /// A page of the share's history, newest first. `before`: the id of the oldest line already shown.
    func log(_ id: String, before: String?, limit: Int = 40) async -> (entries: [EnvLogEntry], more: Bool, error: String?, gone: Bool) {
        guard Self.isUUID(id) else { return ([], false, L("env.share.err.failed"), false) }
        var path = "v1/env/shares/\(id)/log?limit=\(limit)"
        if let b = before, !b.isEmpty, b.allSatisfy(\.isNumber) { path += "&before=\(b)" }
        let r = await call("GET", path)
        if let e = r.error { return ([], false, message(e), e == "not_found") }
        let list = r.json["entries"] as? [Any] ?? []
        let entries = list.compactMap { Self.decode(EnvLogEntry.self, $0) }
        return (entries, r.json["more"] as? Bool ?? false, nil, false)
    }

    func stopSharing(_ id: String) async -> String? {
        endingByMe.insert(id)
        let r = await call("DELETE", "v1/env/shares/\(id)")
        if let e = r.error { endingByMe.remove(id); return message(e) }
        endShare(id, text: nil)
        return nil
    }

    private func isWaitingInvite(_ id: String) -> Bool { shares.contains { $0.id == id && $0.pending == true } }

    /// A share id as the API writes it: nothing else may go into a path.
    nonisolated static func isUUID(_ s: String) -> Bool {
        s.range(of: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", options: .regularExpression) != nil
    }

    /// The invite's buttons (the pages post `envInvite`): Open shows where the files would go (the invite is accepted only by
    /// "Projeme ekle" there, `acceptInvite`), decline says no. The id comes from a page, so it must be a UUID of an invite this
    /// account really has waiting.
    func invite(_ rawId: String, _ act: String) {
        let id = rawId.lowercased()
        guard Self.isUUID(id), act == "open" || act == "decline" else { return }
        Task {
            if accountId == nil { _ = await identify() }
            guard accountId != nil else { return }
            if !isWaitingInvite(id) { await loadShares() }
            guard isWaitingInvite(id), let s = share(id) else { return }
            if act == "decline" { _ = await declineInvite(id); return }
            EnvInviteWindow.show(invite: s)
        }
    }

    /// Says no to a waiting invite; the error text when it did not work, nil when it is gone.
    func declineInvite(_ rawId: String) async -> String? {
        let id = rawId.lowercased()
        guard Self.isUUID(id) else { return L("env.share.err.failed") }
        if accountId == nil { _ = await identify() }
        guard let me = accountId else { return L("env.share.err.failed") }
        let r = await call("DELETE", "v1/env/shares/\(id)/members/\(me)")
        if let e = r.error { return e }
        shares.removeAll { $0.id == id }
        bump()
        return nil
    }

    /// "Projeme ekle" on an invite: accepted here, then the whole share pulled once (in memory) for the window's preview. This
    /// computer holds a state for the share from the accept on (made before the call, so the live event that follows it can't link
    /// a folder on its own), and only the link window or an offer ever ties a folder to it. Asked again after a failed pull, an
    /// invite already accepted only pulls.
    func acceptInvite(_ rawId: String) async -> (share: EnvShare?, snapshot: [String: [String: EnvRemote]]?, error: String?) {
        let id = rawId.lowercased()
        guard Self.isUUID(id) else { return (nil, nil, L("env.share.err.failed")) }
        if accountId == nil { _ = await identify() }
        if share(id) == nil { await loadShares() }
        if isWaitingInvite(id) {
            let fresh = store.shares[id] == nil
            if fresh { store.shares[id] = EnvShareState(later: true); persist() }
            let a = await call("POST", "v1/env/shares/\(id)/accept", [:])
            if let e = a.error {
                if fresh { store.shares[id] = nil; persist() }
                return (nil, nil, message(e))
            }
            guard let s = a.json["share"].flatMap({ Self.decode(EnvShare.self, $0) }) else { return (nil, nil, L("env.share.err.failed")) }
            upsert(s)
        }
        guard let s = share(id) else { return (nil, nil, L("env.share.err.failed")) }
        let c = await call("GET", "v1/env/shares/\(id)/changes?since=0")
        if let e = c.error { return (s, nil, message(e)) }
        var snapshot: [String: [String: EnvRemote]] = [:]
        for v in (c.json["vars"] as? [[String: Any]] ?? []).compactMap(Self.parseRemote) { snapshot[v.path, default: [:]][v.name] = v.r }
        remote[id] = snapshot
        complete.insert(id)
        return (s, snapshot, nil)
    }

    /// "Add here" on the offer band: the link window with that folder selected.
    func openLinkWindow(_ s: EnvShare, root: String) {
        Task {
            let c = await call("GET", "v1/env/shares/\(s.id)/changes?since=0")
            if let e = c.error { return alert(message(e)) }
            var snapshot: [String: [String: EnvRemote]] = [:]
            for v in (c.json["vars"] as? [[String: Any]] ?? []).compactMap(Self.parseRemote) { snapshot[v.path, default: [:]][v.name] = v.r }
            remote[s.id] = snapshot
            complete.insert(s.id)
            EnvInviteWindow.show(share: s, snapshot: snapshot, seq: (c.json["seq"] as? NSNumber)?.intValue ?? s.seq, preselect: root)
        }
    }

    private func alert(_ text: String) {
        let a = NSAlert()
        a.messageText = text
        a.addButton(withTitle: L("common.ok"))
        a.runModal()
    }

    /// The Share button: the sheet, or the manage view, or "sign in".
    func openShare(folder: String) {
        Task {
            if signedIn == nil || accountId == nil { _ = await identify() }
            if signedIn != true { return alert(L("env.share.signIn")) }
            prepare(folder)
            if let l = link(for: folder) { EnvShareWindow.show(manage: l.share, folder: folder) } else { EnvShareWindow.show(manage: nil, folder: folder) }
        }
    }

    // MARK: data for windows

    func remoteSnapshot(_ id: String) -> [String: [String: EnvRemote]] { remote[id] ?? [:] }
    func localState(_ id: String, root: String) -> [String: [String: EnvVarState]] { store.shares[id]?.links.first { $0.root == root }?.files ?? [:] }
    func hashOf(_ value: String) -> String { hash(value) }
}
