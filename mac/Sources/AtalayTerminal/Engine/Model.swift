import Foundation

struct Pending {
    let n: String, c: String, l: String, t: Double
    var dict: [String: Any] { ["n": n, "c": c, "l": l, "t": t] }
}

/// Shared counters for a session or one of its subagents (today only).
class Track {
    var tokIn = 0, tokOut = 0, tokCr = 0, tokCw = 0
    var cost = 0.0, tools = 0, errors = 0, web = 0, prompts = 0
    var byCat: [String: Int] = [:]
    var spark: [Int: Int] = [:]
    var pending: [(id: String, p: Pending)] = []
    var last: Pending?
    var sig: [String] = []
    var model = ""
    var endTurn = false
    var firstTs = 0.0, lastTs = 0.0

    func resetCounters() {
        tokIn = 0; tokOut = 0; tokCr = 0; tokCw = 0
        cost = 0; tools = 0; errors = 0; web = 0; prompts = 0
        byCat = [:]; spark = [:]
    }

    func addTok(_ i: Int, _ o: Int, _ r: Int, _ w: Int) {
        tokIn += i; tokOut += o; tokCr += r; tokCw += w
    }

    var tokDict: [String: Any] { ["in": tokIn, "out": tokOut, "cr": tokCr, "cw": tokCw] }

    func pendingGet(_ id: String) -> Pending? { pending.first(where: { $0.id == id })?.p }
    func pendingRemove(_ id: String) { pending.removeAll(where: { $0.id == id }) }
    func pendingSet(_ id: String, _ p: Pending) {
        pendingRemove(id)
        pending.append((id, p))
    }

    var isLoop: Bool { sig.count >= 3 && sig.suffix(3).allSatisfy { $0 == sig.last } }
}

final class Session: Track {
    let id: String
    var name = "", title = "", lastPrompt = "", cwd = "", branch = "", effort = ""
    /// The title came from Claude's /rename (a custom-title record): a later AI-written one doesn't replace it.
    var titleIsCustom = false
    var live = false
    var reg: String?
    var waitingFor: String?
    var statusSince = 0.0
    var pid: Int32?, ppid: Int32?
    /// `updatedAt` of the registry entry that carries this chat. Two live processes can hold one conversation (a
    /// `--resume` that didn't fork); the one updated last carries the card.
    var regUpdated = 0.0
    var tty: String?
    var cpu = 0.0, mem = 0
    var kind = "", entry = ""
    var ctx = 0, ctxMax = 0.0, turnMs = 0.0, endedAt = 0.0
    var hostTab: String?
    /// The session this conversation continues in: Claude resumed it under a new session id.
    var supersededBy: String?
    /// The Claude account whose registry holds it (ClaudeAccounts id), and when its transcript last showed a rate-limit
    /// error that no later reply has followed (0 if none).
    var account = ""
    var limitHitAt = 0.0
    /// When the Claude process now carrying it started (its registry's startedAt): a limit error from before it (an earlier
    /// process, maybe another account's, before a switch) is not this one's.
    var procStartedAt = 0.0

    init(id: String) { self.id = id }
}

/// Another AI tool running in a terminal (Proc.otherAIs): a session on the dashboard without a transcript of Claude's.
/// Its counters (today's calls, errors, prompts, tokens) come from its own records, as a Claude session's do.
final class OtherAI: Track {
    let id: String, tool: String, pid: Int32
    var cwd = "", tty: String?, ppid: Int32 = 0
    /// The folder Codex's latest turn runs in (its log's turn_context), which a patch's relative file names are from.
    var codexCwd = ""
    var cpu = 0.0, mem = 0
    var busy = false, busyUntil = 0.0, statusSince = 0.0
    /// The status it shows (statusSince is since when: your.call's clock), its records' turn included, not only its CPU.
    var shown = ""
    var endedAt = 0.0
    var hostTab: String?
    /// A shell it runs right now (any tool, from its child processes), and since when.
    var command: String?, commandSince = 0.0
    /// When that command's shell started, and when its records last started a turn (Codex, Antigravity): a shell older
    /// than the turn is a server it keeps (an MCP server), no work of that turn.
    var commandStarted = 0.0, turnStart = 0.0
    /// What its own log tells (Codex's): the turn open or over (nil: no log), the tool call it waits on, the prompt, the
    /// context and the model.
    var log: String?, logOffset: UInt64 = 0, logChecked = 0.0
    var turnOpen: Bool?
    var call: (id: String, p: Pending)?
    /// Its own record says it waits for the user (Antigravity's step WAITING: a permission).
    var waitsForUser = false
    /// Antigravity's: the conversation id in conversation_summaries.db, the tool calls of its last reply, and whether its
    /// steps tell which of them runs (its database read).
    var convId: String?
    var plan: AgyPlan?, stepsKnown = false
    var transcriptOpen = false, userStepIdx = 0
    /// When the transcript last had a SYSTEM_MESSAGE: what a turn Antigravity wakes up for by itself (`[Sonar]`) begins with.
    var wakeAt = 0.0
    var runningBgTasks = Set<String>()
    /// When a command it started (not a helper it keeps from its start, such as an MCP server) last used the CPU: a
    /// background task still at work though it writes nothing (RadarEngine.agyPendingWork).
    var childCpuAt = 0.0
    /// When a Cursor, with everything below it, last used 8 % of the CPU or more.
    var cursorWorkAt = 0.0
    var title = ""
    /// Its subagents (Antigravity's child conversations), as Claude's are shown: the dashboard's workers, its drones. One
    /// of them waiting for the user's permission makes the session wait.
    var agents: [[String: Any]] = [], agentWaiting: Pending?
    /// What each subagent's transcript said, read again when it changes, and what the session asked of it (its role, its
    /// prompt): by conversation id.
    var agentLogs: [String: AgyLog] = [:]
    var agentRoles: [String: (role: String, prompt: String)] = [:]
    var prompt = "", effort = "", ctx = 0, ctxMax = 0.0
    /// Cursor's: its subagents by id (from its hooks' events), the title file (meta.json) as last read, and when its last
    /// reply's tokens were counted.
    var cursorSubs: [String: CursorSub] = [:]
    var cursorMetaMark = 0.0
    /// Event files of the same cursor-agent that are no conversation of it (a subagent's), and those found not to be
    /// theirs: by path.
    var cursorSubFiles: [String: Double] = [:], cursorSkip = Set<String>()
    /// Cursor's own transcript of the chat (agent-transcripts/<id>/<id>.jsonl, a subagent's under subagents/): how far it was
    /// read (bytes, and lines: a line's number names its call), and the web calls it showed that no hook told (Cursor fires
    /// none for WebSearch and WebFetch) still without an end: key to when it began and the subagent it's from.
    var cursorTrOffset: [String: UInt64] = [:], cursorTrLines: [String: Int] = [:]
    var cursorWebOpen: [String: (start: Double, aid: String?)] = [:]
    /// The file each Read call named (by call key), for the read that turns out to be the first half of an edit.
    var cursorFiles: [String: String] = [:]
    /// The MCP server each MCP call (by its id) went to, from its beforeMCPExecution event.
    var cursorMcpServer: [String: String] = [:]
    /// Codex's turns in its log so far (each turn's prompt is named by its turn), and Antigravity's cli.log as it was when
    /// its model was last read (size and mtime).
    var codexTokenTotal: [String: Int]?
    var turns = 0, modelMark = ""
    /// Its records already in its counts (calls, prompts, replies, tokens: `counted`), and its calls whose result is.
    var counted = Set<String>(), resulted = Set<String>()

    init(id: String, tool: String, pid: Int32) {
        self.id = id
        self.tool = tool
        self.pid = pid
    }

    override func resetCounters() {
        super.resetCounters()
        counted.removeAll()
        resulted.removeAll()
    }
}

/// An Antigravity conversation's last reply's tool calls: its step, the calls in order (each runs as one of the steps right
/// after it), when.
struct AgyPlan {
    var idx: Int, calls: [[String: Any]], ts: Double
}

/// A Cursor subagent: one call of its Task tool (preToolUse to postToolUse in the parent's events). Its own tool events
/// are in an event file of its own, `conv` (known for sure when the Task's result says its agentId; before that, an
/// event file of the same cursor-agent process that no conversation of it owns). Keyed by a short hash of the call's id.
struct CursorSub {
    var id: String, callId = "", conv = "", type = "", desc = "", model = ""
    var start = 0.0, last = 0.0, ended = false, background = false
    var tools = 0, errors = 0, web = 0, tokIn = 0, tokOut = 0, tokCache = 0
    var call: (id: String, p: Pending)?
    var offset: UInt64 = 0
}

/// What an Antigravity subagent's transcript says, read again when it changes; and each of its calls (the file it reads or
/// edits), their results and each reply's tokens, by name (`key`), for the day's counts.
struct AgyLog {
    var mtime = 0.0, firstTs = 0.0, lastTs = 0.0, prompt = ""
    var plan: AgyPlan?
    var tools = 0, errors = 0, web = 0, tokIn = 0, tokOut = 0, tokCache = 0
    var calls: [(key: String, p: Pending, file: String?, command: String?)] = []
    var results: [(key: String, ok: Bool, ts: Double, d: Double?)] = []
    var usage: [(key: String, ts: Double, i: Int, o: Int, r: Int)] = []
}

final class SubAgent: Track {
    let key: String, id: String, sid: String
    var desc = "", type = "", bg = false
    /// A Claude subagent's end signals (handback, task-notification, interrupted, API error, foreground result) set
    /// `endedAt`; newer work from the agent itself (`workTs`: an api-request or a real reply) lifts it again, as when a
    /// finished agent is resumed with SendMessage. `inFlight`: a model call is open (an api-request with no reply yet).
    var endedAt = 0.0, workTs = 0.0, inFlight = false
    var ended: Bool { endedAt > 0 && endedAt >= workTs }
    func end(_ ts: Double) { endedAt = max(endedAt, ts > 0 ? ts : 1); inFlight = false }

    init(sid: String, id: String) {
        self.sid = sid
        self.id = id
        self.key = "\(sid):\(id)"
    }
}

final class Cursor {
    let path: String
    var off: UInt64 = 0
    var rest = Data()
    var sid: String?
    var agentId: String?
    var started = false
    var skipLine = false
    /// Its first read is done: what comes now was just written (the first one reads the file's past, from 0 or today).
    var caughtUp = false

    init(path: String) { self.path = path }
}

final class LogEntry {
    var dict: [String: Any]
    init(_ dict: [String: Any]) { self.dict = dict }
    var t: Double { dict["t"] as? Double ?? 0 }
}

final class FileHeat {
    let p: String
    var r = 0, w = 0, last = 0.0
    var editors: [String: (t: Double, s: String, a: String?)] = [:]
    init(p: String) { self.p = p }
}

final class Minute {
    var tools = 0, tok = 0, cost = 0.0
    var cats: [String: Int] = [:]
}

final class ModelAgg {
    /// `tool`: the AI it ran in (Claude Code, Codex, Antigravity…), spend.ledger's row.
    let model: String, priced: Bool, tool: String
    var tokIn = 0, tokOut = 0, tokCr = 0, tokCw = 0, cost = 0.0, calls = 0
    init(model: String, priced: Bool, tool: String = "Claude Code") {
        self.model = model
        self.priced = priced
        self.tool = tool
    }
}

final class Globals {
    var cost = 0.0, saved = 0.0
    var tokIn = 0, tokOut = 0, tokCr = 0, tokCw = 0
    var tools = 0, errors = 0, prompts = 0, web = 0, turns = 0, turnMs = 0.0
    var byCat: [String: Int] = Dictionary(uniqueKeysWithValues: CATS.map { ($0, 0) })
    var lastByCat: [String: [String: Any]] = [:]
    var research: [[String: Any]] = []
    var shells: [[String: Any]] = []
    var ticker: [[String: Any]] = []
    var files: [String: FileHeat] = [:]
    /// Files shell commands wrote, deleted or moved today (commandFiles), with the sessions that ran them: for Source
    /// Control only, not the files panel.
    var shellFiles: [String: [String]] = [:]
    var minutes: [Int: Minute] = [:]
    var byModel: [String: ModelAgg] = [:]
    /// Today's spend by project folder and model, for the spend ledger (Ledger.swift).
    var byProject: Ledger.Day = [:]
}

/// What the native UI (chat windows, dock badge, sidebar) needs about a session.
struct SessionBrief: Equatable {
    let id: String
    let name: String
    var title: String
    let status: String
    let waitingFor: String?
    let cwd: String
    let live: Bool
    let pid: Int32?
    let host: String?
    /// Id of the in-app chat window running this session, if any.
    let tab: String?
    /// Antigravity's saved conversation id (conversation_summaries.db), when this live session is an Antigravity chat.
    var convId: String?
    var model = ""
    var effort = ""
    /// No prompt sent yet (the chat is still empty): only then can it be moved to a worktree for nothing (WorktreeNudge.swift).
    var fresh = false
    var ctx = 0
    var ctxMax = 0.0
    var cost = 0.0
    var tools = 0
    var web = 0
    var errors = 0
    var statusSince = 0.0
    var turnMs = 0.0
    var spark: [Int] = []
    var agentsRunning = 0
    /// Tool running right now: name, category, label, start (ms).
    var actionName = ""
    var actionCat = ""
    var actionLabel = ""
    var actionSince = 0.0
    /// The Claude account it runs under (ClaudeAccounts id), and whether its last reply was a rate-limit error.
    var account = ""
    var limitHit = false
}

/// Live event for the native chat windows (tool calls, results, prompts, replies).
struct NativeEvent {
    let sid: String
    let id: String?
    let kind: String
    let cat: String?
    let name: String?
    let label: String
    let ok: Bool?
    let dur: Double?
    let meta: String
}

/// One saved conversation on disk, for the sidebar.
struct ChatItem: Identifiable, Equatable {
    let id: String
    var path: String
    var cwd: String
    var mtime: Double
    var size: Int
    var title: String
    /// The chat's own title, kept when a name given in the sidebar takes its place in `title` (search still finds it).
    var origTitle = ""
    var lastPrompt: String
    /// "claude" for Claude Code transcripts, "antigravity" for Antigravity conversations. Defaults to "claude".
    var tool: String = "claude"
}
