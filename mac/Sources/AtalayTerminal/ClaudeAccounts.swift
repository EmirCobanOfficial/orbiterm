import Foundation
import CryptoKit

/// One Claude subscription Orbiterm can start Claude Code with. The default one is Claude Code's own folder (CLAUDE_DIR, no
/// CLAUDE_CONFIG_DIR set); the others live in `~/.claude-accounts/<id>`, each with its own sign-in, which Claude Code keeps
/// itself: Orbiterm never reads, copies or stores a token, and sets nothing but `CLAUDE_CONFIG_DIR`.
struct ClaudeAccount: Equatable {
    var id: String
    /// nil: the default account.
    var dir: String?
    var email = "", orgId = "", orgName = "", plan = ""
    var label: String
    var initial: String
    /// "r, g, b", from the warm set (ClaudeAccounts.hues).
    var hue: String
    var isDefault: Bool { dir == nil }
    /// What Claude Code calls this folder for its environment: nothing for the default one.
    var envDir: String? { dir }

    var json: [String: Any] {
        ["id": id, "label": label, "initial": initial, "hue": hue, "email": email, "orgId": orgId, "orgName": orgName,
         "plan": plan, "isDefault": isDefault]
    }
}

/// The accounts file (`claude-accounts.json` in the app's data folder): `{accounts: [...], projects: {<repo top>: id}}`.
/// No file means one default account and nothing visible anywhere (PLAN step 10). Readable from any thread.
/// `projects` is what earlier builds kept (the account last used per repo). It is carried through as it is; this build
/// reads it once, into its own picks (`repoPicks`), and keeps those in its defaults (`forNewTerminal`).
enum ClaudeAccounts {
    static let root = HOME + "/.claude-accounts"
    static let hues = ["255, 176, 87", "224, 132, 156", "255, 122, 69", "233, 196, 106"]
    static let defaultId = "default"

    private static let fileURL: URL = {
        let base = (FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: HOME + "/Library/Application Support")).appendingPathComponent("atalay-terminal")
        return base.appendingPathComponent("claude-accounts.json")
    }()
    static var path: String { fileURL.path }

    private static let lock = NSLock()
    /// Reading, changing and writing the file happens one at a time (Claude's status comes back on another thread).
    private static let io = NSRecursiveLock()
    nonisolated(unsafe) private static var cache: (mtime: Double, list: [ClaudeAccount], projects: [String: String])?

    private static func mtime() -> Double {
        var st = stat()
        guard stat(fileURL.path, &st) == 0 else { return -1 }
        return Double(st.st_mtimespec.tv_sec) * 1000 + Double(st.st_mtimespec.tv_nsec) / 1e6
    }

    /// "r, g, b" with three numbers up to 255, nothing else.
    static func validHue(_ s: String) -> Bool {
        let p = s.split(separator: ",", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
        return p.count == 3 && p.allSatisfy { !$0.isEmpty && $0.count <= 3 && $0.allSatisfy(\.isASCII) && Int($0).map { (0...255).contains($0) } == true }
    }

    private static func placeholder() -> ClaudeAccount {
        ClaudeAccount(id: defaultId, dir: nil, label: "Claude", initial: "C", hue: hues[0])
    }

    private static func read() -> (list: [ClaudeAccount], projects: [String: String]) {
        let m = mtime()
        if let c = lock.withLock({ cache }), c.mtime == m { return (c.list, c.projects) }
        var list: [ClaudeAccount] = []
        var projects: [String: String] = [:]
        if m >= 0, let data = try? Data(contentsOf: fileURL), let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            for a in j["accounts"] as? [[String: Any]] ?? [] {
                guard let id = a["id"] as? String, !id.isEmpty else { continue }
                let dir = a["dir"] as? String
                // The colour goes into the pages' styles: only "r, g, b" is taken from the file.
                let hue = (a["hue"] as? String).flatMap { validHue($0) ? $0 : nil } ?? hues[0]
                list.append(ClaudeAccount(id: id, dir: (dir?.isEmpty ?? true) ? nil : dir, email: a["email"] as? String ?? "",
                                          orgId: a["orgId"] as? String ?? "", orgName: a["orgName"] as? String ?? "",
                                          plan: a["plan"] as? String ?? "", label: a["label"] as? String ?? id,
                                          initial: a["initial"] as? String ?? String((a["label"] as? String ?? id).prefix(1)).uppercased(),
                                          hue: hue))
            }
            projects = j["projects"] as? [String: String] ?? [:]
        }
        if !list.contains(where: \.isDefault) { list.insert(placeholder(), at: 0) }
        lock.withLock { cache = (m, list, projects) }
        return (list, projects)
    }

    private static func write(_ list: [ClaudeAccount], _ projects: [String: String]) {
        let accounts: [[String: Any]] = list.map { a in
            var d = a.json
            d.removeValue(forKey: "isDefault")
            d["dir"] = a.dir ?? NSNull()
            return d
        }
        guard let data = try? JSONSerialization.data(withJSONObject: ["accounts": accounts, "projects": projects] as [String: Any],
                                                     options: [.prettyPrinted, .sortedKeys]) else { return }
        try? FileManager.default.createDirectory(at: fileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? data.write(to: fileURL, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: fileURL.path)
        lock.withLock { cache = nil }
    }

    // MARK: reading

    static var all: [ClaudeAccount] { read().list }
    static var multiple: Bool { all.count > 1 }
    static func account(_ id: String?) -> ClaudeAccount? { all.first { $0.id == id } }
    static var defaultAccount: ClaudeAccount { all.first(where: \.isDefault) ?? placeholder() }

    /// The folder Claude Code keeps this account's files in.
    static func dir(of id: String?) -> String { account(id)?.dir ?? CLAUDE_DIR }

    /// The account a folder (a registry's parent) belongs to.
    static func id(ofDir dir: String) -> String {
        let real = URL(fileURLWithPath: dir).resolvingSymlinksInPath().path
        for a in all {
            let d = a.dir ?? CLAUDE_DIR
            if d == dir || URL(fileURLWithPath: d).resolvingSymlinksInPath().path == real { return a.id }
        }
        return defaultId
    }

    /// Every account's folder, the default's first: where the engine looks for live sessions.
    static var dirs: [(id: String, dir: String)] { all.map { ($0.id, $0.dir ?? CLAUDE_DIR) } }

    // MARK: the account new terminals start with

    /// Where the picks are kept: the app's own defaults, on this Mac only. Not the accounts file (a build from before this
    /// rewrites that file without the keys it doesn't know, and the installed app and the staging build share it), and
    /// never the Keychain. `pickedKey`: the account picked last anywhere; `repoKey`: `[repo or folder: id]`, the account
    /// picked last in each.
    private static let pickedKey = "claudeAccountsLastPicked"
    private static let repoKey = "claudeAccountsRepoPicks"

    /// What a folder's own pick is kept under: its repo's main folder (a worktree goes with its repo), else the folder.
    private static func memoryKey(_ dir: String) -> String? {
        guard dir.hasPrefix("/") else { return nil }
        return Worktrees.info(of: dir)?.main ?? URL(fileURLWithPath: dir).resolvingSymlinksInPath().path
    }

    /// The picks per repo or folder. The first time, what earlier builds kept per repo (`projects` in the accounts file)
    /// comes along, except the default account: they wrote down whatever the picker showed, so there it meant "nothing
    /// picked here", and kept it would hold those repos on the default over the last pick.
    private static func repoPicks() -> [String: String] {
        let d = UserDefaults.standard
        if let m = d.dictionary(forKey: repoKey) as? [String: String] { return m }
        let (list, projects) = read()
        let old = projects.filter { p in list.contains { $0.id == p.value && !$0.isDefault } }
        d.set(old, forKey: repoKey)
        return old
    }

    /// The user picked this account for a terminal in `dir`: in the new-terminal picker, in the worktree sheet, or by
    /// switching a terminal to it (its title menu, a note's "Continue with…"). New terminals in that repo or folder start
    /// with it from now on, and so do new terminals anywhere without a pick of their own.
    static func picked(_ id: String, in dir: String?) {
        guard multiple, account(id) != nil else { return }
        let d = UserDefaults.standard
        if d.string(forKey: pickedKey) != id { d.set(id, forKey: pickedKey) }
        if let key = dir.flatMap(memoryKey) {
            io.lock(); defer { io.unlock() }
            var m = repoPicks()
            if m[key] != id {
                m[key] = id
                d.set(m, forKey: repoKey)
            }
        }
        // Picked on purpose: what Claude Code said about its sign-in before is asked again.
        lock.withLock { signedOut.remove(id); askedAt[id] = nil }
    }

    /// A removed account is no longer anyone's pick: an account added later under the same name must not inherit it.
    private static func forgetPicks(of id: String) {
        io.lock(); defer { io.unlock() }
        let d = UserDefaults.standard
        if d.string(forKey: pickedKey) == id { d.removeObject(forKey: pickedKey) }
        let m = repoPicks()
        if m.values.contains(id) { d.set(m.filter { $0.value != id }, forKey: repoKey) }
        lock.withLock { signedOut.remove(id); askedAt[id] = nil }
    }

    /// The account a new terminal, tab or split in `dir` starts with: the one picked last in its repo or folder, else the
    /// one picked last anywhere, else the default one. A pick that can't be used any more (removed, signed out, its folder
    /// gone) is passed over without a word. `dir` nil: the rule for a folder without a pick (Settings' "default" tag).
    static func forNewTerminal(in dir: String?) -> ClaudeAccount {
        let list = all
        let fallback = list.first(where: \.isDefault) ?? placeholder()
        guard list.count > 1 else { return fallback }
        for id in picks(in: dir) {
            if let a = list.first(where: { $0.id == id }), usable(a) { return a }
        }
        return fallback
    }

    /// The folder's own pick, then the last pick anywhere.
    private static func picks(in dir: String?) -> [String] {
        [dir.flatMap(memoryKey).flatMap { repoPicks()[$0] }, UserDefaults.standard.string(forKey: pickedKey)].compactMap { $0 }
    }

    /// The default account always; another while it is signed in, as far as is known without asking Claude Code.
    private static func usable(_ a: ClaudeAccount) -> Bool {
        if a.isDefault { return true }
        guard !a.email.isEmpty, let dir = a.dir, FileManager.default.fileExists(atPath: dir),
              !lock.withLock({ signedOut.contains(a.id) }) else { return false }
        // A sign-out (`claude auth logout`, /logout) takes `oauthAccount` out of the folder's .claude.json: a file read,
        // so the very next terminal already knows, before the check below has run. No token is read, no Keychain.
        guard let data = FileManager.default.contents(atPath: dir + "/.claude.json") else { return true }
        return data.range(of: Data("\"oauthAccount\"".utf8)) != nil
    }

    /// What a new shell in `dir` is started with (a session keeps it as PtySession.account): nil for the default account.
    /// Each use also asks, in the background, whether the remembered accounts are still signed in, for the next terminals.
    static func newTerminalAccount(in dir: String?) -> String? {
        let a = forNewTerminal(in: dir)
        for id in Set(picks(in: dir)) { check(id) }
        return a.isDefault ? nil : a.id
    }

    /// Accounts Claude Code itself said are signed out, in this run only (written nowhere), and when each was last asked.
    nonisolated(unsafe) private static var signedOut: Set<String> = []
    nonisolated(unsafe) private static var askedAt: [String: Double] = [:]

    /// At launch: the account picked last, still signed in?
    static func checkPicked() {
        if let id = UserDefaults.standard.string(forKey: pickedKey) { check(id) }
    }

    /// Asks Claude Code whether an account is still signed in (`claude auth status`, a local command, off the main thread,
    /// given up after 25 s): at most once a minute per account. A sign-in that is gone sends new terminals past it until
    /// it is back; no answer changes nothing. The default account is never asked about.
    private static func check(_ id: String) {
        guard let dir = account(id)?.dir else { return }
        let now = Date().timeIntervalSince1970
        let due = lock.withLock { () -> Bool in
            guard now - (askedAt[id] ?? 0) > 60 else { return false }
            askedAt[id] = now
            return true
        }
        guard due else { return }
        runClaude("auth status --json", dir: dir) { _, text in
            // The shell may print its own lines first: the JSON starts at the first brace.
            guard let start = text.firstIndex(of: "{"), let data = String(text[start...]).data(using: .utf8),
                  let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let on = j["loggedIn"] as? Bool else { return }
            lock.withLock { if on { signedOut.remove(id) } else { signedOut.insert(id) } }
        }
    }

    // MARK: the limits files (the status line script writes one per account)

    /// First 8 hex digits of the sha256 of the folder's path, as the status line script computes them.
    static func sha8(_ dir: String) -> String {
        SHA256.hash(data: Data(dir.utf8)).prefix(4).map { String(format: "%02x", $0) }.joined()
    }

    static func limitsPath(of a: ClaudeAccount) -> String {
        guard let dir = a.dir else { return Limits.path }
        return (Limits.path as NSString).deletingLastPathComponent + "/limits-claude-" + sha8(dir) + ".json"
    }

    /// The last parse of each limits file, by path: the chat windows ask on every brief change, the file changes far less.
    nonisolated(unsafe) private static var limitsCache: [String: (mtime: Double, json: [String: Any]?)] = [:]

    /// `{fiveHour, week, at}` as Limits.parse gives them, for one account.
    static func limits(of a: ClaudeAccount) -> [String: Any]? {
        let path = limitsPath(of: a)
        var st = stat()
        guard stat(path, &st) == 0 else { return nil }
        let m = Double(st.st_mtimespec.tv_sec) * 1000 + Double(st.st_mtimespec.tv_nsec) / 1e6
        if let c = lock.withLock({ limitsCache[path] }), c.mtime == m { return c.json }
        let json = Limits.parse(path: path, mtime: m)
        lock.withLock { limitsCache[path] = (m, json) }
        return json
    }

    // MARK: adding, naming, removing

    private static let shared = ["projects", "settings.json", "CLAUDE.md", "skills", "agents", "plugins"]

    /// A new account: its folder under ~/.claude-accounts (the path is never changed afterwards: Claude Code keys its
    /// sign-in to it), with the files that should be the same everywhere linked to the default's. Sign-in is a normal
    /// terminal (`claude auth login`), started by the caller.
    static func create(label: String, hue: String?) -> ClaudeAccount? {
        io.lock(); defer { io.unlock() }
        let (list, projects) = read()
        let name = label.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return nil }
        // ASCII only: the folder's path is what Claude Code keys the sign-in to and what the status line script hashes, so
        // no letter that Unicode can write two ways goes into it.
        var slug = String(name.lowercased().map { $0.isASCII && ($0.isLetter || $0.isNumber) ? $0 : "-" })
        slug = slug.split(separator: "-").joined(separator: "-")
        if slug.isEmpty || slug == defaultId { slug = "account" }
        var id = slug, n = 2
        while list.contains(where: { $0.id == id }) { id = "\(slug)-\(n)"; n += 1 }
        let dir = root + "/" + id
        let fm = FileManager.default
        do {
            try fm.createDirectory(atPath: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            try fm.createDirectory(atPath: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        } catch { return nil }
        // The shared chat history: one projects folder, so a chat can go on with another account.
        try? fm.createDirectory(atPath: CLAUDE_DIR + "/projects", withIntermediateDirectories: true)
        for item in shared where fm.fileExists(atPath: CLAUDE_DIR + "/" + item) {
            let link = dir + "/" + item
            if (try? fm.destinationOfSymbolicLink(atPath: link)) == nil, !fm.fileExists(atPath: link) {
                try? fm.createSymbolicLink(atPath: link, withDestinationPath: CLAUDE_DIR + "/" + item)
            }
        }
        let taken = Set(list.map(\.initial))
        var initial = String(name.prefix(1)).uppercased()
        if taken.contains(initial) {
            initial = name.uppercased().first { $0.isLetter && !taken.contains(String($0)) }.map { String($0) } ?? initial
        }
        let chosen = hue ?? hues[list.count % hues.count]
        let account = ClaudeAccount(id: id, dir: dir, label: name, initial: initial, hue: chosen)
        var all = list
        // The first time there is a file at all: the default account is written down too.
        all.append(account)
        write(all, projects)
        Limits.installScript()
        syncMcp()
        return account
    }

    static func update(_ id: String, _ change: (inout ClaudeAccount) -> Void) {
        io.lock(); defer { io.unlock() }
        let (current, projects) = read()
        var list = current
        guard let i = list.firstIndex(where: { $0.id == id }) else { return }
        change(&list[i])
        write(list, projects)
    }

    static func rename(_ id: String, to label: String) {
        let name = label.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        update(id) { $0.label = name }
    }

    /// Takes an account out: its sign-out, its links and its folder. Never through a link: a link is unlinked, never followed.
    /// The default account stays. Returns an error line, or nil when done.
    static func remove(_ id: String) -> String? {
        io.lock(); defer { io.unlock() }
        let (current, saved) = read()
        guard let a = current.first(where: { $0.id == id }), let dir = a.dir else { return L("claudeAccounts.err.default") }
        guard ownFolder(dir) else { return L("claudeAccounts.err.folder") }
        // Out of the list first (nothing polls, hooks or syncs it any more); its folder goes once Claude Code has signed it
        // out, so the sign-out finds it and a later account with the same name can't start signed in to this one.
        write(current.filter { $0.id != id }, saved.filter { $0.value != id })
        forgetPicks(of: id)
        let limits = limitsPath(of: a)
        runClaude("auth logout", dir: dir) { _, _ in
            deleteFolder(dir)
            try? FileManager.default.removeItem(atPath: limits)
        }
        return nil
    }

    /// An account folder Orbiterm made: `~/.claude-accounts/<one name>`, a real folder (not a link), and not the default's
    /// folder, the home folder or anything in them by another way.
    private static func ownFolder(_ dir: String) -> Bool {
        guard dir.hasPrefix(root + "/") else { return false }
        let name = String(dir.dropFirst(root.count + 1))
        guard !name.isEmpty, !name.contains("/"), name != ".", name != ".." else { return false }
        // attributesOfItem doesn't follow a link at the end of the path.
        guard let type = (try? FileManager.default.attributesOfItem(atPath: dir))?[.type] as? FileAttributeType,
              type == .typeDirectory else { return false }
        let real = URL(fileURLWithPath: dir).resolvingSymlinksInPath().path
        let claude = URL(fileURLWithPath: CLAUDE_DIR).resolvingSymlinksInPath().path
        let home = URL(fileURLWithPath: HOME).resolvingSymlinksInPath().path
        return real != home && real != claude && !real.hasPrefix(claude + "/") && !claude.hasPrefix(real + "/")
    }

    /// Deletes an account folder: each entry in it is removed by FileManager, which unlinks a link (the shared history,
    /// settings, skills…) and never follows one; then the folder. Checked again right before.
    private static func deleteFolder(_ dir: String) {
        io.lock(); defer { io.unlock() }
        // An account added again under the same name while the sign-out ran owns the folder now.
        guard ownFolder(dir), !all.contains(where: { $0.dir == dir }) else { return }
        let fm = FileManager.default
        for name in (try? fm.contentsOfDirectory(atPath: dir)) ?? [] {
            try? fm.removeItem(atPath: dir + "/" + name)
        }
        try? fm.removeItem(atPath: dir)
    }

    // MARK: Claude Code's own commands, run with the account's folder

    /// The environment for one of Claude Code's commands under an account: ours, plus its folder.
    nonisolated static func commandEnvironment(dir: String?) -> [String: String] {
        var env = TerminalFactory.childEnvironmentDict()
        if let dir { env["CLAUDE_CONFIG_DIR"] = dir }
        env.removeValue(forKey: "ANTHROPIC_API_KEY")
        env.removeValue(forKey: "ANTHROPIC_AUTH_TOKEN")
        return env
    }

    /// Runs `claude <args>` through the user's login shell (where `claude` is on the PATH), off the main thread. Another
    /// account's folder is also set on the command itself, as in its terminals: the shell's rc files run after our
    /// environment and may set their own, and a sign-out or a status must reach this account and no other.
    nonisolated static func runClaude(_ args: String, dir: String?, timeout: TimeInterval = 25,
                                      done: @escaping @Sendable (Int32, String) -> Void) {
        DispatchQueue.global(qos: .utility).async {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: TerminalFactory.userShell())
            let prefix = dir.map { "env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN CLAUDE_CONFIG_DIR=" + TerminalFactory.shellQuote($0) + " " } ?? ""
            p.arguments = ["-ilc", prefix + "claude " + args]
            p.environment = commandEnvironment(dir: dir)
            let out = Pipe()
            p.standardOutput = out
            p.standardError = FileHandle.nullDevice
            p.standardInput = FileHandle.nullDevice
            do { try p.run() } catch { return done(-1, "") }
            let killer = DispatchWorkItem { if p.isRunning { p.terminate() } }
            DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: killer)
            let data = out.fileHandleForReading.readDataToEndOfFile()
            p.waitUntilExit()
            killer.cancel()
            done(p.terminationStatus, String(decoding: data, as: UTF8.self))
        }
    }

    /// After a sign-in: `claude auth status --json` gives the email, the plan and the organization for the row and the column.
    static func refreshStatus(_ id: String, done: (@Sendable () -> Void)? = nil) {
        guard let a = account(id) else { return }
        runClaude("auth status --json", dir: a.dir) { _, text in
            // The shell may print its own lines first: the JSON starts at the first brace.
            guard let start = text.firstIndex(of: "{"), let data = String(text[start...]).data(using: .utf8),
                  let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            guard j["loggedIn"] as? Bool != false else { return }
            lock.withLock { _ = signedOut.remove(id) }
            let first = account(id)?.email.isEmpty == true
            update(id) { a in
                if let e = j["email"] as? String { a.email = e }
                if let o = j["orgId"] as? String { a.orgId = o }
                if let o = j["orgName"] as? String { a.orgName = o }
                if let p = j["subscriptionType"] as? String { a.plan = p }
            }
            if first, let a = account(id), !a.email.isEmpty {
                copyUserServers(to: a)
                syncMcp()
            }
            done?()
        }
    }

    // MARK: Claude Code's user-level MCP servers (each account's own .claude.json)

    /// Where Claude Code keeps an account's user-level MCP servers: `<CLAUDE_CONFIG_DIR>/.claude.json`; the default account's is
    /// `~/.claude.json` (or inside CLAUDE_CONFIG_DIR when the app itself was started with it set).
    static func configFile(of a: ClaudeAccount) -> String {
        if let dir = a.dir { return dir + "/.claude.json" }
        return ProcessInfo.processInfo.environment["CLAUDE_CONFIG_DIR"] != nil ? CLAUDE_DIR + "/.claude.json" : HOME + "/.claude.json"
    }

    private static func servers(inFile file: String) -> [String: Any] {
        guard let data = FileManager.default.contents(atPath: file),
              let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return j["mcpServers"] as? [String: Any] ?? [:]
    }

    /// Changes `mcpServers` in an account's config, every other key as it is (a link is written through). A file that is not
    /// JSON is left alone. Contents are never logged.
    /// Claude Code (running under that account) writes the same file often. The change is made on a fresh read, the file is
    /// read once more right before it is replaced and, if Claude changed it meanwhile, the change is made again on that; the
    /// new file is written beside it (0600 from the start) and renamed over it, so nothing ever sees half a file.
    private static func editServers(_ file: String, _ change: (inout [String: Any]) -> Void) {
        let real = URL(fileURLWithPath: file).resolvingSymlinksInPath().path
        // A link to the default account's own config: that one is only ever read.
        if let def = all.first(where: \.isDefault),
           real == URL(fileURLWithPath: configFile(of: def)).resolvingSymlinksInPath().path { return }
        let fm = FileManager.default
        for _ in 0..<3 {
            let data = fm.contents(atPath: real)
            var root: [String: Any] = [:]
            if let data {
                guard let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
                root = j
            }
            var s = root["mcpServers"] as? [String: Any] ?? [:]
            let before = s as NSDictionary
            change(&s)
            guard !(s as NSDictionary).isEqual(before) else { return }
            root["mcpServers"] = s
            guard let out = try? JSONSerialization.data(withJSONObject: root, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]) else { return }
            // Changed while this was made: once more, on what is there now.
            guard fm.contents(atPath: real) == data else { continue }
            let tmp = (real as NSString).deletingLastPathComponent + "/.claude.json.orbiterm-\(getpid())-\(UUID().uuidString.prefix(8))"
            let fd = open(tmp, O_WRONLY | O_CREAT | O_EXCL, 0o600)
            guard fd >= 0 else { return }
            let h = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            let wrote = (try? h.write(contentsOf: out)) != nil
            try? h.close()
            if !wrote || Darwin.rename(tmp, real) != 0 { unlink(tmp) }
            return
        }
    }

    /// Orbiterm's two MCP servers (the Claude access and the notes) follow the default account's config into every other
    /// account's: registered there, they are registered everywhere; taken out there, taken out everywhere (the default's own
    /// entries are only read). At launch, when an account is added, and when the app (un)registers them.
    static func syncMcp() {
        let list = all
        guard list.count > 1, let def = list.first(where: \.isDefault) else { return }
        // The names are the main actor's (one per build); asked before the lock is taken.
        let names: [String] = Thread.isMainThread
            ? MainActor.assumeIsolated { [McpConnect.serverName, NotesAI.serverName] }
            : DispatchQueue.main.sync { MainActor.assumeIsolated { [McpConnect.serverName, NotesAI.serverName] } }
        io.lock(); defer { io.unlock() }
        let mine = servers(inFile: configFile(of: def))
        for a in list where !a.isDefault {
            guard FileManager.default.fileExists(atPath: a.dir ?? "") else { continue }
            editServers(configFile(of: a)) { s in
                for n in names {
                    if let v = mine[n] { s[n] = v } else if (s[n] as? [String: Any])?["command"] != nil { s[n] = nil }
                }
            }
        }
    }

    /// After a new account's first sign-in: the user's own servers of the default account are added to it (those it doesn't
    /// have yet), as `claude mcp add --scope user` would. Their settings are copied as they are and never shown.
    static func copyUserServers(to a: ClaudeAccount) {
        guard !a.isDefault, let def = all.first(where: \.isDefault) else { return }
        io.lock(); defer { io.unlock() }
        let mine = servers(inFile: configFile(of: def))
        guard !mine.isEmpty else { return }
        editServers(configFile(of: a)) { s in
            for (k, v) in mine where s[k] == nil { s[k] = v }
        }
    }

    // MARK: for the pages

    /// The accounts with what they have left, for Settings and the popover: `{accounts: [...], multiple}`.
    static func webJSON() -> [String: Any] {
        let list = all
        let next = forNewTerminal(in: nil).id
        return ["multiple": list.count > 1, "accounts": list.map { a -> [String: Any] in
            var d = a.json
            d["limits"] = limits(of: a) ?? NSNull()
            // Signed in once `claude auth status` has told an email (the default one is Claude Code's own, as it was).
            d["signedIn"] = a.isDefault || !a.email.isEmpty
            // The one new terminals start with where nothing else was picked (the pages put their "default" tag on it):
            // always exactly one.
            d["forNew"] = a.id == next
            return d
        }]
    }
}
