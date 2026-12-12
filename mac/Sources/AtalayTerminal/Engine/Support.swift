import Foundation

// MARK: - pricing (list price, $ per million tokens)
// Cache writes bill 1.25x input (5m TTL) or 2x input (1h TTL); cache reads bill `cr`.

struct Price {
    let input: Double, output: Double, cr: Double, ctx: Double
    var longAt: Int? = nil
    var longIn = 0.0, longOut = 0.0, longCr = 0.0
}

let PRICES: [(String, Price)] = [
    ("claude-fable-5-1", Price(input: 10, output: 50, cr: 0.25, ctx: 1e6)),
    ("claude-mythos-5-1", Price(input: 10, output: 50, cr: 0.25, ctx: 1e6)),
    ("claude-fable-5", Price(input: 10, output: 50, cr: 1, ctx: 1e6)),
    ("claude-mythos-5", Price(input: 10, output: 50, cr: 1, ctx: 1e6)),
    ("claude-opus-5-5", Price(input: 4, output: 20, cr: 0.2, ctx: 1e6)),
    ("claude-opus-5", Price(input: 5, output: 25, cr: 0.5, ctx: 1e6)),
    ("claude-opus-4", Price(input: 5, output: 25, cr: 0.5, ctx: 1e6)),
    ("claude-sonnet-5", Price(input: 2, output: 10, cr: 0.2, ctx: 1e6)),
    ("claude-sonnet-4", Price(input: 3, output: 15, cr: 0.3, ctx: 1e6)),
    ("claude-haiku-5-5", Price(input: 0.1, output: 0.5, cr: 0.01, ctx: 0, longAt: 100_000, longIn: 0.5, longOut: 2.5, longCr: 0.05)),
    ("claude-haiku-4-5", Price(input: 1, output: 5, cr: 0.1, ctx: 2e5)),
]

func priceFor(_ model: String?) -> Price? {
    guard let model, !model.isEmpty else { return nil }
    return PRICES.first(where: { model.hasPrefix($0.0) })?.1
}

/// The context a session really works with: its model's window, or less when Claude's auto-compact window is set
/// (/autocompact), since Claude compacts at the smaller of the two.
func contextLimit(_ model: String?, cwd: String) -> Double {
    let window = priceFor(model)?.ctx ?? 0
    guard window > 0, let set = autoCompactWindow(cwd: cwd) else { return window }
    return min(window, set)
}

/// The auto-compact window in tokens, as Claude resolves it: CLAUDE_CODE_AUTO_COMPACT_WINDOW, else the
/// `autoCompactWindow` setting from the project's local settings, the project's, then the user's ("auto" or none: nil).
/// The files are read at most every 5 s.
func autoCompactWindow(cwd: String) -> Double? {
    if let env = ProcessInfo.processInfo.environment["CLAUDE_CODE_AUTO_COMPACT_WINDOW"], let n = tokenCount(env) { return n }
    // /autocompact saves it in the user's settings, in Claude's folder (CLAUDE_CONFIG_DIR when set).
    for file in [cwd + "/.claude/settings.local.json", cwd + "/.claude/settings.json", CLAUDE_DIR + "/settings.json"] where !cwd.isEmpty || file.hasPrefix(CLAUDE_DIR) {
        if let n = compactSetting(file) { return n }
    }
    return nil
}

/// What a settings file says, read again once the cached answer is 5 s old: nil when it doesn't set the window.
private func compactSetting(_ file: String) -> Double? {
    let now = Date().timeIntervalSince1970
    if let hit = compactCache[file], now - hit.at < 5 { return hit.value }
    var value: Double?
    if let data = FileManager.default.contents(atPath: file),
       let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let v = json["autoCompactWindow"] {
        value = (v as? NSNumber).map { $0.doubleValue < 10_000 ? $0.doubleValue * 1000 : $0.doubleValue } ?? (v as? String).flatMap(tokenCount)
    }
    compactCache[file] = (value, now)
    return value
}
nonisolated(unsafe) private var compactCache: [String: (value: Double?, at: Double)] = [:]

/// "500k", "1M", "200000", or "200" as shorthand for 200k; "auto" or anything else: nil.
private func tokenCount(_ text: String) -> Double? {
    let t = text.trimmingCharacters(in: .whitespaces).lowercased()
    let unit: Double = t.hasSuffix("m") ? 1e6 : t.hasSuffix("k") ? 1e3 : 1
    guard let n = Double(unit == 1 ? t : String(t.dropLast())), n > 0 else { return nil }
    let tokens = n * unit
    return tokens < 10_000 ? tokens * 1000 : tokens
}

func costOf(_ model: String?, _ u: [String: Any]) -> Double {
    guard let p = priceFor(model) else { return 0 }
    let inp = Double(int(u["input_tokens"])), out = Double(int(u["output_tokens"]))
    let cr = Double(int(u["cache_read_input_tokens"])), cw = Double(int(u["cache_creation_input_tokens"]))
    let w1h = Double(int((u["cache_creation"] as? [String: Any])?["ephemeral_1h_input_tokens"]))
    let w5m = max(0, cw - w1h)
    var pin = p.input, pout = p.output, pcr = p.cr
    if let at = p.longAt, inp + cr + cw > Double(at) { pin = p.longIn; pout = p.longOut; pcr = p.longCr }
    let speed = (u["speed"] as? String) == "fast" ? 2.0 : 1.0
    return speed * (inp * pin + out * pout + cr * pcr + w5m * pin * 1.25 + w1h * pin * 2) / 1e6
}

func savedOf(_ model: String?, _ u: [String: Any]) -> Double {
    guard let p = priceFor(model) else { return 0 }
    return Double(int(u["cache_read_input_tokens"])) * (p.input - p.cr) / 1e6
}

func shortModel(_ m: String?) -> String {
    guard var s = m, !s.isEmpty else { return "" }
    if s.hasPrefix("claude-") { s.removeFirst(7) }
    s = s.replacingOccurrences(of: #"-\d{8}$"#, with: "", options: .regularExpression)
    s = s.replacingOccurrences(of: #"^([a-z]+)-(\d+)-(\d+)$"#, with: "$1 $2.$3", options: .regularExpression)
    s = s.replacingOccurrences(of: #"^([a-z]+)-(\d+)$"#, with: "$1 $2", options: .regularExpression)
    return s
}

// MARK: - tool categories

let CATS = ["web", "browser", "read", "search", "edit", "bash", "agent", "mcp", "plan"]
private let CAT_OF: [String: String] = [
    "WebSearch": "web", "WebFetch": "web",
    "Read": "read", "NotebookRead": "read",
    "Grep": "search", "Glob": "search", "ToolSearch": "search", "LSP": "search",
    "ListMcpResourcesTool": "search", "ReadMcpResourceTool": "search", "ReadMcpResourceDirTool": "search",
    "Edit": "edit", "Write": "edit", "MultiEdit": "edit", "NotebookEdit": "edit",
    "Bash": "bash", "BashOutput": "bash", "KillShell": "bash", "KillBash": "bash", "Monitor": "bash", "PowerShell": "bash",
    "Agent": "agent", "Task": "agent", "Workflow": "agent", "SendMessage": "agent", "TaskStop": "agent",
    "TaskOutput": "agent", "ListAgents": "agent",
]

func catOf(_ name: String) -> String {
    if let c = CAT_OF[name] { return c }
    if name.hasPrefix("mcp__claude-in-chrome__") || name.hasPrefix("mcp__computer") || name == "computer" { return "browser" }
    if name.hasPrefix("mcp__") { return "mcp" }
    return "plan"
}

/// A Bash command that invokes another AI CLI (Codex, Antigravity, Gemini) runs as Claude's subagent: a drone on the
/// orbit while it works, as a Task would. nil for anything else.
func externalAISubAgentTool(_ cmd: String) -> String? {
    for part in cmd.split(whereSeparator: { $0.isWhitespace }) {
        if part.contains("=") { continue }
        let bin = (String(part) as NSString).lastPathComponent
        switch bin {
        case "codex", "agy", "antigravity", "gemini", "cursor-agent": return bin == "antigravity" ? "agy" : bin
        default: return nil
        }
    }
    return nil
}

// MARK: - value helpers

func int(_ v: Any?) -> Int {
    if let n = v as? NSNumber { return n.intValue }
    if let i = v as? Int { return i }
    return 0
}

func str(_ v: Any?) -> String? { v as? String }

func clip(_ s: String?, _ n: Int) -> String {
    guard let s, !s.isEmpty else { return "" }
    let t = s.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ")
    return t.count > n ? String(t.prefix(n - 1)) + "…" : t
}

// The radar may end up in a screen recording, so obvious credentials never reach the page.
private let secretPatterns: [NSRegularExpression] = [
    #"sk-ant-[A-Za-z0-9_-]{10,}"#,
    #"\bsk-[A-Za-z0-9_-]{20,}"#,
    #"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}"#,
    #"\bgithub_pat_[A-Za-z0-9_]{20,}"#,
    #"\blin_(?:api|oauth)_[A-Za-z0-9]{20,}"#,
    #"\bxox[abprs]-[A-Za-z0-9-]{10,}"#,
    #"\bAKIA[0-9A-Z]{16}\b"#,
    #"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}"#,
    #"\b[A-Fa-f0-9]{32,}\b"#,
].map { try! NSRegularExpression(pattern: $0) }
private let keyValueSecret = try! NSRegularExpression(
    pattern: #"\b(pass(?:word|wd)?|secret|token|api[_-]?key|apikey|authorization|bearer)(["']?\s*[:=]\s*["']?|\s+)([^\s"'&;]{6,})"#,
    options: [.caseInsensitive])
private let longToken = try! NSRegularExpression(pattern: #"[A-Za-z0-9+=]{32,}"#)

func redact(_ s: String?) -> String {
    guard let s, !s.isEmpty else { return "" }
    var t = s
    for rx in secretPatterns {
        t = rx.stringByReplacingMatches(in: t, range: NSRange(t.startIndex..., in: t), withTemplate: "‹•••›")
    }
    var out = ""
    var last = t.startIndex
    for m in keyValueSecret.matches(in: t, range: NSRange(t.startIndex..., in: t)) {
        guard let whole = Range(m.range, in: t), let k = Range(m.range(at: 1), in: t),
              let sep = Range(m.range(at: 2), in: t), let v = Range(m.range(at: 3), in: t) else { continue }
        out += t[last..<whole.lowerBound]
        out += t[v].hasPrefix("$") ? String(t[whole]) : "\(t[k])\(t[sep])‹•••›"
        last = whole.upperBound
    }
    out += t[last...]
    t = out
    out = ""
    last = t.startIndex
    for m in longToken.matches(in: t, range: NSRange(t.startIndex..., in: t)) {
        guard let r = Range(m.range, in: t) else { continue }
        let w = t[r]
        let digits = w.filter(\.isNumber).count, upper = w.filter(\.isUppercase).count, lower = w.filter(\.isLowercase).count
        out += t[last..<r.lowerBound]
        out += digits >= 2 && upper >= 2 && lower >= 2 ? "‹•••›" : String(w)
        last = r.upperBound
    }
    out += t[last...]
    return out
}

// What leaves the Mac for Claude and the other AIs (the local MCP server, Mcp.swift) is masked further: Bearer tokens, PEM keys, addresses
// with a password in them, secrets named by a key (`db_password:`, `"client_secret": "…"`, `aws_secret_access_key = …`), .env lines
// wherever they stand on a line (after a prompt too), and more providers' keys.
private let extraPatterns: [NSRegularExpression] = [
    #"-----BEGIN [A-Z ]*(?:PRIVATE KEY|CERTIFICATE|PGP PRIVATE KEY BLOCK)-----[\s\S]*?(?:-----END [A-Z ]*-----|$)"#,
    #"\b[a-zA-Z][a-zA-Z0-9+.-]*://[^\s:/@]+:[^\s@/]+@[^\s"']+"#,
    #"\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}"#,
    #"\bwhsec_[A-Za-z0-9]{16,}"#,
    #"\brpa_[A-Za-z0-9]{16,}"#,
    #"\bAIza[0-9A-Za-z_-]{30,}"#,
    #"\bGOCSPX-[A-Za-z0-9_-]{16,}"#,
    #"\b(?:npm|pypi)_[A-Za-z0-9]{30,}"#,
    #"\bglpat-[A-Za-z0-9_-]{16,}"#,
    #"\bvercel_[A-Za-z0-9_]{20,}"#,
    #"\bsbp_[a-f0-9]{30,}"#,
].map { try! NSRegularExpression(pattern: $0) }
/// `Authorization: Bearer <token>`: the token, which the generic key-and-value mask would leave behind (it takes "Bearer" for the value).
private let bearerToken = try! NSRegularExpression(pattern: #"(\b(?:bearer|basic|token)[ \t]+)[A-Za-z0-9._~+/=-]{8,}"#, options: [.caseInsensitive])
/// A name with a secret word in it (any text around the word, `_` and `-` included: `\b` doesn't stop at `_`), then `:` or `=`, then the value.
/// At most 64 characters around the word each side: unbounded, a long run of word characters (`token_token_…`) backtracked for seconds.
private let namedSecret = try! NSRegularExpression(
    pattern: #"([A-Za-z0-9_.-]{0,64}(?:pass(?:word|wd|phrase)?|secret|token|api[_-]?key|apikey|authorization|private[_-]?key|access[_-]?key|credential|auth)[A-Za-z0-9_.-]{0,64}["']?[ \t]*[:=][ \t]*["']?)([^\s"'&;,]{4,})"#,
    options: [.caseInsensitive])
private let envLine = try! NSRegularExpression(
    pattern: #"(^|[\s❯›>$%#])((?:export[ \t]+)?[A-Z][A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|PASS|DSN|URL|URI|CREDENTIALS?|AUTH)[A-Z0-9_]*[ \t]*=[ \t]*)("[^"\n]*"|'[^'\n]*'|\S+)"#,
    options: [.anchorsMatchLines])

func redactMore(_ s: String?) -> String {
    let mask = "‹•••›"
    var t = s ?? ""
    func range(_ t: String) -> NSRange { NSRange(t.startIndex..., in: t) }
    t = bearerToken.stringByReplacingMatches(in: t, range: range(t), withTemplate: "$1" + mask)
    t = redact(t)
    for rx in extraPatterns { t = rx.stringByReplacingMatches(in: t, range: range(t), withTemplate: mask) }
    // A named secret's value, unless it is already masked or only a variable's name.
    var out = ""
    var last = t.startIndex
    for m in namedSecret.matches(in: t, range: range(t)) {
        guard let whole = Range(m.range, in: t), let head = Range(m.range(at: 1), in: t), let value = Range(m.range(at: 2), in: t) else { continue }
        out += t[last..<whole.lowerBound]
        out += t[value].hasPrefix("$") || t[value].hasPrefix("‹") ? String(t[whole]) : String(t[head]) + mask
        last = whole.upperBound
    }
    out += t[last...]
    t = out
    return envLine.stringByReplacingMatches(in: t, range: range(t), withTemplate: "$1$2" + mask)
}

let HOME = NSHomeDirectory()

/// Claude Code's folder: CLAUDE_CONFIG_DIR, else ~/.claude.
let CLAUDE_DIR = ProcessInfo.processInfo.environment["CLAUDE_CONFIG_DIR"] ?? (HOME as NSString).appendingPathComponent(".claude")

func hostPath(_ u: String?) -> String {
    guard let u, let url = URL(string: u), let host = url.host else { return clip(redact(u), 70) }
    let h = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    let p = url.path
    return clip(h + (p == "/" || p.isEmpty ? "" : p), 70)
}

func hostOf(_ u: String?) -> String {
    guard let u, let host = URL(string: u)?.host else { return "" }
    return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
}

func shortPath(_ p: String?) -> String {
    guard let p, !p.isEmpty else { return "" }
    return p.split(separator: "/").suffix(2).joined(separator: "/")
}

func tildify(_ p: String?) -> String {
    guard let p, !p.isEmpty else { return "" }
    return p.hasPrefix(HOME) ? "~" + p.dropFirst(HOME.count) : p
}

func cwdLabel(_ cwd: String?) -> String {
    let parts = tildify(cwd).split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    if parts.count <= 4 { return parts.joined(separator: "/") }
    return parts.prefix(2).joined(separator: "/") + "/…/" + parts.suffix(2).joined(separator: "/")
}

func projectLabel(_ cwd: String?) -> String {
    let parts = tildify(cwd).split(separator: "/").map(String.init)
    return parts.suffix(2).joined(separator: "/")
}

/// Shortest path suffix that tells projects apart: "05_AI" twice becomes "0019_F1Reels/…/05_AI" and "0020_SecondReels/…/05_AI".
/// At least `parts` of the path's last components.
func distinctLabels(for cwds: [String], parts least: Int = 2) -> [String: String] {
    let parts = Dictionary(cwds.map { ($0, tildify($0).split(separator: "/").map(String.init)) }, uniquingKeysWith: { a, _ in a })
    var out: [String: String] = [:]
    var pending = Set(cwds)
    var k = max(1, least)
    while !pending.isEmpty {
        var seen: [String: [String]] = [:]
        for cwd in pending {
            let p = parts[cwd] ?? []
            let tail = Array(p.suffix(k))
            let label = tail.count <= 2 ? tail.joined(separator: "/") : "\(tail[0])/…/\(tail[tail.count - 1])"
            seen[label, default: []].append(cwd)
        }
        for (label, owners) in seen where owners.count == 1 || owners.allSatisfy({ (parts[$0]?.count ?? 0) <= k }) {
            for cwd in owners { out[cwd] = owners.count == 1 ? label : tildify(cwd) }
            pending.subtract(owners)
        }
        k += 1
    }
    return out
}

func fmtBytes(_ n: Int) -> String {
    if n >= 1 << 20 { return String(format: "%.1fMB", Double(n) / Double(1 << 20)) }
    if n >= 1024 { return "\(n / 1024)KB" }
    return "\(n)B"
}

func summarize(_ name: String, _ input: Any?) -> (label: String, file: String?, cmd: String?) {
    let i = input as? [String: Any] ?? [:]
    switch name {
    case "WebSearch": return (clip(redact(str(i["query"])), 90), nil, nil)
    case "WebFetch": return (hostPath(str(i["url"])), nil, nil)
    case "Read", "NotebookRead", "Edit", "MultiEdit", "Write":
        let f = str(i["file_path"])
        return (shortPath(f), f, nil)
    case "NotebookEdit":
        let f = str(i["notebook_path"])
        return (shortPath(f), f, nil)
    case "Grep": return (clip("/\(str(i["pattern"]) ?? "")/ \(shortPath(str(i["path"]) ?? str(i["glob"])))", 70), nil, nil)
    case "Glob": return (clip(str(i["pattern"]), 70), nil, nil)
    case "Bash": return (clip(redact(str(i["description"]) ?? str(i["command"])), 90), nil, clip(redact(str(i["command"])), 180))
    case "Agent", "Task": return (clip(str(i["description"]) ?? str(i["subagent_type"]) ?? "agent", 70), nil, nil)
    case "Skill": return (clip(str(i["skill"]), 50), nil, nil)
    case "ToolSearch": return (clip(str(i["query"]), 60), nil, nil)
    case "TodoWrite": return (L("engine.label.todos", ["count": (i["todos"] as? [Any])?.count ?? 0]), nil, nil)
    case "Workflow":
        let n = str(i["name"]) ?? str(i["scriptPath"]).map { ($0 as NSString).lastPathComponent } ?? "workflow"
        return (clip(n, 60), nil, nil)
    case "SendMessage": return (clip("→ \(str(i["to"]) ?? "")", 50), nil, nil)
    case "AskUserQuestion":
        let q = ((i["questions"] as? [[String: Any]])?.first)?["question"] as? String
        return (clip(q, 70), nil, nil)
    default: break
    }
    if name.hasPrefix("mcp__") {
        let parts = name.components(separatedBy: "__")
        var server = parts.count > 1 ? parts[1] : ""
        if server.hasPrefix("claude_ai_") { server.removeFirst(10) }
        let tool = parts.count > 2 ? parts[2...].joined(separator: "__") : ""
        var extra = ""
        if let u = str(i["url"]) { extra = hostPath(u) }
        else if let a = i["actions"] as? [Any] { extra = "×\(a.count)" }
        else if let a = str(i["action"]) { extra = a }
        else if let q = str(i["query"]) { extra = clip(redact(q), 40) }
        return (clip("\(server).\(tool)\(extra.isEmpty ? "" : " " + extra)", 80), nil, nil)
    }
    return ("", nil, nil)
}

// MARK: - files a shell command changes

/// The files a shell command writes, deletes or moves, as absolute paths (a deleted one needs no longer exist): `rm`,
/// `unlink`, `git rm`, `mv` (both sides), `cp` (its target), `touch`, `tee` and `>` / `>>` / `&>` redirects. A `cd` earlier in
/// the command (only until its subshell ends) and `git -C` change the folder relative paths mean. What a command merely
/// reads, or a script writes on its own, isn't here: the repo of a file only shows up when the AI itself made the change.
/// Nothing in a scratch folder (/tmp: an AI's throwaway files) or a device (/dev/null).
func commandFiles(_ command: String, base: String) -> [String] {
    var cwd = base, out: [String] = [], outer: [String] = []
    func resolve(_ raw: String, _ dir: String) -> String? {
        var p = raw.replacingOccurrences(of: "${HOME}", with: HOME).replacingOccurrences(of: "$HOME", with: HOME)
        guard !p.isEmpty, !p.hasPrefix(shellMark), !p.contains("$"), !p.contains("`") else { return nil }
        if p == "~" || p.hasPrefix("~/") { p = HOME + p.dropFirst() }
        else if p.hasPrefix("~") { return nil } // another user's home (~bob)
        else if !p.hasPrefix("/") { guard !dir.isEmpty else { return nil }; p = dir + "/" + p }
        return URL(fileURLWithPath: p).standardizedFileURL.path
    }
    func add(_ raw: String, _ dir: String) {
        guard let p = resolve(raw, dir), p != "/", !scratchFolders.contains(where: { p == $0 || p.hasPrefix($0 + "/") }) else { return }
        out.append(p)
    }
    for segment in shellSegments(String(command.prefix(6000))) {
        // A subshell's `cd` ends with it: `(cd sub && make); rm x` removes x where the command began.
        if segment == [subshellOpen] { outer.append(cwd); continue }
        if segment == [subshellClose] { if let back = outer.popLast() { cwd = back }; continue }
        // Redirects: `> f`, `>> f`, `2> f`, `&> f` write f; `2>&1` and `>&2` go to a stream, and `< f` only reads f.
        var words: [String] = []
        var i = 0
        while i < segment.count {
            let w = segment[i]
            i += 1
            guard w.hasPrefix(shellMark) else { words.append(w); continue }
            let target = i < segment.count ? segment[i] : ""
            i += 1
            if w != readFrom, !w.hasSuffix("&") { add(target, cwd) }
        }
        // Environment assignments, the wrappers that run the real command and the shell's own words before it.
        while let w = words.first, w.hasPrefix("-") || leadWords.contains(w) || isAssignment(w) { words.removeFirst() }
        guard let first = words.first else { continue }
        let head = (first as NSString).lastPathComponent, args = Array(words.dropFirst())
        let files = args.filter { !$0.hasPrefix("-") }
        switch head {
        case "cd":
            // Somewhere it can't tell (`cd "$DIR"`, `cd -`): what comes after is relative to an unknown folder, not the old one.
            cwd = args.isEmpty ? HOME : files.first.flatMap { resolve($0, cwd) } ?? ""
        case "pushd", "popd":
            cwd = head == "pushd" ? files.first.flatMap { resolve($0, cwd) } ?? "" : ""
        case "rm", "unlink", "rmdir", "trash", "mv", "touch", "tee":
            for f in files { add(f, cwd) }
        case "cp":
            if files.count >= 2 { add(files[files.count - 1], cwd) }
        case "git":
            // `git -C dir …` and `git -c k=v …` come before the subcommand.
            var dir = cwd, k = 0
            while k < args.count, args[k].hasPrefix("-") {
                if args[k] == "-C", k + 1 < args.count { dir = resolve(args[k + 1], dir) ?? ""; k += 2 }
                else if args[k] == "-c" { k += 2 }
                else { k += 1 }
            }
            guard k < args.count, ["rm", "mv"].contains(args[k]) else { continue }
            for f in args[(k + 1)...] where !f.hasPrefix("-") { add(f, dir) }
        default:
            break
        }
        if out.count > 40 { break }
    }
    return Array(out.prefix(40))
}

/// Folders whose files are no project's: devices and scratch space.
private let scratchFolders = ["/dev", "/tmp", "/private/tmp", "/var/tmp", "/private/var/tmp", "/var/folders", "/private/var/folders"]
/// Words before a command that aren't it: wrappers that run it, and the shell's own (`if`, `then`, `do`, `{`, `!`…).
private let leadWords: Set<String> = ["sudo", "command", "builtin", "exec", "env", "time", "nohup", "nice", "xargs",
                                      "if", "elif", "then", "else", "while", "until", "do", "!", "{"]

/// `NAME=value` before a command.
private func isAssignment(_ w: String) -> Bool {
    guard let eq = w.firstIndex(of: "="), eq != w.startIndex else { return false }
    return w[..<eq].allSatisfy { $0 == "_" || $0.isLetter || $0.isNumber }
}

/// The words shellSegments gives for what the shell itself does (a quoted word never starts with the mark): a subshell
/// opening or closing (a segment of its own), a redirect's operator (`\u{1}>`, `\u{1}2>&`…) and `<` (the word after
/// either is its file).
private let shellMark = "\u{1}"
private let subshellOpen = shellMark + "(", subshellClose = shellMark + ")", readFrom = shellMark + "<"

/// A command line as words, one list per simple command (split at `;`, `&&`, `||`, `|`, `&` and line ends), quotes,
/// backslashes and comments honoured. A heredoc's body is skipped: it's text, not commands.
private func shellSegments(_ s: String) -> [[String]] {
    var segments: [[String]] = [], words: [String] = [], word = "", quote: Character?, inWord = false
    var heredocs: [(end: String, tabs: Bool)] = []
    func endWord() { if inWord { words.append(word); word = ""; inWord = false } }
    func endSegment() { endWord(); if !words.isEmpty { segments.append(words); words = [] } }
    let c = Array(s)
    var i = 0
    while i < c.count {
        let ch = c[i]
        i += 1
        if let q = quote {
            if ch == q { quote = nil } else if ch == "\\", q == "\"", i < c.count { word.append(c[i]); i += 1 } else { word.append(ch) }
            continue
        }
        switch ch {
        case "\\":
            // A backslash at a line's end continues the line; before anything else, that character as it is.
            if i < c.count { if c[i] != "\n" { word.append(c[i]); inWord = true }; i += 1 }
        case "'", "\"": quote = ch; inWord = true
        case " ", "\t": endWord()
        case "#" where !inWord:
            while i < c.count, c[i] != "\n" { i += 1 }
        case "(" where word.hasSuffix("$"):
            // `$(…)` is part of its word (one that can't be told, so no file): `rm $(ls *.tmp) x` still removes x.
            var depth = 1
            word.append(ch)
            while i < c.count, depth > 0 {
                if c[i] == "(" { depth += 1 } else if c[i] == ")" { depth -= 1 }
                word.append(c[i])
                i += 1
            }
        case "(", ")":
            endSegment()
            segments.append([ch == "(" ? subshellOpen : subshellClose])
        case ";", "|": endSegment()
        case "\n":
            endSegment()
            // The heredocs named on the line just ended: their bodies, up to each one's end word.
            for h in heredocs {
                while i < c.count {
                    var j = i
                    while j < c.count, c[j] != "\n" { j += 1 }
                    let line = String(c[i..<j])
                    i = min(j + 1, c.count)
                    if (h.tabs ? String(line.drop { $0 == "\t" }) : line) == h.end { break }
                }
            }
            heredocs.removeAll()
        case "&":
            // `&>file` sends both streams to the file; `&&` and a lone `&` end the command.
            if i < c.count, c[i] == ">" { endWord(); word = "&"; inWord = true } else { endSegment() }
        case ">":
            // An operator of its own, with its stream (`2>`, `&>`) and what follows it (`>>`, `>|`, `>&`).
            var op = inWord && (word == "&" || (word.count == 1 && word.first?.isNumber == true)) ? word : ""
            if op.isEmpty { endWord() } else { word = ""; inWord = false }
            op.append(">")
            while i < c.count, c[i] == ">" || c[i] == "|" || c[i] == "&", op.count < 4 { op.append(c[i]); i += 1 }
            words.append(shellMark + op)
        case "<":
            endWord()
            if i + 1 < c.count, c[i] == "<", c[i + 1] == "<" {
                i += 2
                words.append(readFrom)
            } else if i < c.count, c[i] == "<" {
                // A heredoc: its end word (quotes and `-` aside); the rest of the line goes on as commands.
                i += 1
                let tabs = i < c.count && c[i] == "-"
                if tabs { i += 1 }
                while i < c.count, c[i] == " " || c[i] == "\t" { i += 1 }
                var end = ""
                while i < c.count, !" \t\n;|&<>()".contains(c[i]) {
                    if c[i] != "'", c[i] != "\"", c[i] != "\\" { end.append(c[i]) }
                    i += 1
                }
                if !end.isEmpty { heredocs.append((end, tabs)) }
            } else {
                words.append(readFrom)
            }
        default: word.append(ch); inWord = true
        }
    }
    endSegment()
    return segments
}

// MARK: - time

/// Parses "2026-10-24T19:41:07.123Z" into epoch milliseconds without a DateFormatter.
func parseISO(_ s: String?) -> Double {
    guard let s else { return 0 }
    let u = Array(s.utf8)
    guard u.count >= 20 else { return 0 }
    func num(_ a: Int, _ b: Int) -> Int32 {
        var v: Int32 = 0
        for k in a..<b { v = v * 10 + Int32(u[k] &- 48) }
        return v
    }
    var t = tm()
    t.tm_year = num(0, 4) - 1900
    t.tm_mon = num(5, 7) - 1
    t.tm_mday = num(8, 10)
    t.tm_hour = num(11, 13)
    t.tm_min = num(14, 16)
    t.tm_sec = num(17, 19)
    var ms = 0.0
    if u.count > 20, u[19] == UInt8(ascii: ".") {
        var k = 20, frac = 0.0, scale = 100.0
        while k < u.count, u[k] >= 48, u[k] <= 57 {
            frac += Double(u[k] - 48) * scale
            scale /= 10
            k += 1
        }
        ms = frac
    }
    return Double(timegm(&t)) * 1000 + ms
}

func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }

func dayStart() -> Double {
    Calendar.current.startOfDay(for: Date()).timeIntervalSince1970 * 1000
}

/// JSONSerialization cannot take Optional values; nil becomes JSON null.
func orNull(_ v: Any?) -> Any { v ?? NSNull() }

// MARK: - Claude processes

extension Proc {
    /// Whether `pid` is a running Claude Code. npm and Homebrew installs run as "claude" or "claude.exe"; the native
    /// installer's binary is named after its version (~/.local/share/claude/versions/2.1.316), whatever CLAUDE_CONFIG_DIR
    /// it runs with; any other install is known by its `sessions/<pid>.json` in Claude's folder (the engine's registry).
    /// Claude's helpers (its ripgrep, its built-in MCP servers) run the native binary too: callers ask about Claude
    /// itself, the job in front or the first match below the shell.
    static func isClaude(_ pid: Int32) -> Bool {
        name(pid)?.hasPrefix("claude") == true
            || path(pid)?.contains("/claude/versions/") == true
            || FileManager.default.fileExists(atPath: (CLAUDE_DIR as NSString).appendingPathComponent("sessions/\(pid).json"))
    }

    /// AI coding tools besides Claude Code, by the command they run as (the program itself, or the script Node, Bun or
    /// Python runs for one written in them), with the name the dashboard gives them. A running one is a session there
    /// too, a planet like Claude's, without a transcript to read: its CPU tells when it works.
    static let otherAIs: [String: String] = [
        "codex": "Codex", "gemini": "Gemini", "opencode": "OpenCode", "aider": "Aider", "cursor-agent": "Cursor",
        "amp": "Amp", "qwen": "Qwen Code", "crush": "Crush", "droid": "Droid", "copilot": "Copilot", "kiro-cli": "Kiro",
        "grok": "Grok", "auggie": "Auggie", "cline": "Cline", "kimi": "Kimi", "kilocode": "Kilo Code", "plandex": "Plandex",
        "agy": "Antigravity", "cursor-agent-sea": "Cursor",
    ]
    private static let interpreters: Set<String> = ["node", "bun", "deno", "python", "python3", "Python"]

    /// The AI tool `pid` is (its name in `otherAIs`), if it's one of them.
    static func otherAI(_ pid: Int32) -> String? {
        guard let name = name(pid) else { return nil }
        var found = otherAIs[name]
        if found == nil {
            guard interpreters.contains(name) || name.hasPrefix("python"), let args = arguments(pid),
                  // The script, past the interpreter's options (`node --no-warnings …/bin/gemini`, `python -m aider`).
                  let script = args.dropFirst().first(where: { !$0.hasPrefix("-") }) else { return nil }
            found = otherAIs[((script as NSString).lastPathComponent as NSString).deletingPathExtension]
            // Cursor's CLI runs as `node …/cursor-agent/versions/<version>/index.js` (its `agent` and `cursor-agent` commands are a
            // bash launcher that execs its bundled Node): known by that folder, never by the name `agent`.
            if found == nil, script.contains("/cursor-agent/versions/"), (script as NSString).lastPathComponent == "index.js" { found = "Cursor" }
        }
        // Cursor's one-shot commands (`agent status`, `agent ls`, `agent mcp …`, its `-p` runs) are no session.
        if found == "Cursor", let args = arguments(pid) {
            let rest = Array(args.drop(while: { !$0.hasSuffix("index.js") }).dropFirst())
            if rest.contains(where: { $0 == "-p" || $0 == "--print" }) { return nil }
            if let sub = rest.first(where: { !$0.hasPrefix("-") }),
               ["status", "whoami", "about", "login", "logout", "ls", "mcp", "update", "upgrade", "install-shell-integration",
                "uninstall-shell-integration", "worker-server", "create-chat", "generate-rule", "rule", "models", "help", "agent-pool"].contains(sub) { return nil }
        }
        if found == "Antigravity", let args = arguments(pid),
           args.contains(where: { $0 == "-p" || $0 == "--prompt" || $0 == "/usage" }) {
            return nil
        }
        return found
    }
}
