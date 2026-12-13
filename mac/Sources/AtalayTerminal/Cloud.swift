import CryptoKit
import Foundation
import IOKit
import Network
import WebKit

/// A published build, as the API offers it.
struct Release: Codable, Equatable {
    let build: Int
    let version: String
    let url: String
    let sha256: String
    let signature: String
    let notes: String
    let force: Bool?
}

/// Which Mac an account belongs to: SHA-256 of its hardware UUID (IOPlatformUUID) with an app-specific salt, so it
/// reveals nothing about the hardware. It signs nobody in (other software can read the UUID); the token does.
enum DeviceID {
    static let hash: String = {
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOPlatformExpertDevice"))
        defer { IOObjectRelease(service) }
        var uuid = IORegistryEntryCreateCFProperty(service, kIOPlatformUUIDKey as CFString, kCFAllocatorDefault, 0)?
            .takeRetainedValue() as? String ?? ""
        if uuid.isEmpty {
            // No hardware UUID (never seen on a real Mac): a random one kept by the app, so Macs never share a hash.
            uuid = UserDefaults.standard.string(forKey: "fallbackDeviceID") ?? UUID().uuidString
            UserDefaults.standard.set(uuid, forKey: "fallbackDeviceID")
        }
        return SHA256.hash(data: Data(("atalay-terminal/device/v1:" + uuid).utf8)).map { String(format: "%02x", $0) }.joined()
    }()
}

/// The app's link to the Orbiterm API: the user's hacker name and tag, how many are online, and newer builds.
/// A heartbeat every minute keeps this Mac online and asks for updates.
@MainActor
final class Cloud {
    static let shared = Cloud()

    /// Your ORB as the heartbeat answers it (api/src/orb.ts orbState, CONTRACT v3): money in units of 1/10000 ORB.
    struct Orb: Codable, Equatable {
        let balance: Int?, ratePerHour: Int?, dailyCapMin: Int?, earnedTodaySeconds: Int?, earnedToday: Int?
        let attackPrice: Int?, shieldMin: Int?, cooldownMin: Int?, cancelCooldownMin: Int?, hitsPerDayMax: Int?
    }
    /// Your level and active time as the API counts them (api/src/xp.ts); the pages show them as they are.
    struct XP: Codable, Equatable {
        let level: Int
        let rank: String
        /// Total XP, where this level started and where the next one starts (nil at the last level).
        let xp: Int
        let from: Int
        let to: Int?
        /// Active seconds today, and how many more of them count double.
        let today: Int
        let rested: Int
        /// Days this week with 30+ active minutes, the goal, full weeks in a row before this one, the XP bonus (%).
        let week: Int
        let goal: Int
        let streak: Int
        let bonus: Int
        /// Active seconds ever; whether friends see the active time.
        let total: Int
        let show: Bool
        /// Active seconds on each of the last 7 days, today last.
        let days: [Int]?
        /// Listed on the leaderboard.
        let board: Bool?
        /// A ceiling reached: "day" (16 hours today) or "week" (70 in the last 7 days); nil before the API had them.
        let full: String?
        /// The flame on your card today (api/src/fire.ts): 0 none, 1 the orange one, 2 the hottest; nil before the API had it.
        let fire: Int?
    }

    struct State: Equatable {
        var reachable = false
        /// Nil until the API answered; false means the user still has to pick a way in (the welcome screen, cloud.js).
        var registered: Bool?
        /// Nil while registered too: the welcome screen got a token to sign in with (`begin`) and no account or name is
        /// on it yet. The page keeps the welcome screen up until there's a name.
        var hackerName: String?
        /// Names repeat; name + tag (1–9999, shown as #0427) is unique, like Discord.
        var tag: Int?
        var online = 0
        /// How many are coding right now (the heartbeat carries it); nil until an API that sends it answers.
        var working: Int?
        var update: Release?
        /// The build on offer is downloaded, checked and waiting next to the app (`Updater.prepare`).
        var updateReady = false
        /// Install updates as soon as they're ready, without waiting for the user to step away (Settings).
        var updateRightAway = UserDefaults.standard.bool(forKey: "updateRightAway")
        /// Settings → "check for updates": asking now, and when it last asked.
        var checking = false
        var checkedAt: Date?
        /// This build is a day or more behind a newer release: the API credits no XP until the app updates.
        var xpPaused = false
        /// Progress while an update installs.
        var updating: String?
        /// How much of the update's download has come (0...1), while it comes.
        var updateProgress: Double?
        /// Why the last install attempt failed ("not_writable", "failed"), for the page to show once.
        var updateError: String?
        /// Why the API refused a name picked offline ("name_full", …), for the page to show once.
        var nameError: String?
        /// The account is suspended (the heartbeat answered 403 account_suspended): the page shows why and until when
        /// (cloud.js, from v1/me/sanctions, which a suspended account can still reach).
        var suspended = false
        var xp: XP?
        /// Your ORB (CONTRACT v3), as the heartbeat answers it: units of 1/10000 ORB.
        var orb: Orb?
        /// Settings → Privacy, "share my token counts": off, this Mac sends the API no token counts at all (sendUsage).
        var shareTokens = UserDefaults.standard.object(forKey: "shareTokens") as? Bool ?? true
    }

    /// What became of a name the user picked.
    enum Outcome { case done, queued, failed(String) }

    /// Starts with the last known name and tag (or a name picked offline), so an offline launch still shows them.
    private(set) var state: State = {
        var s = State()
        s.hackerName = UserDefaults.standard.string(forKey: "pendingHackerName") ?? UserDefaults.standard.string(forKey: "hackerName")
        s.tag = UserDefaults.standard.object(forKey: "hackerTag") as? Int
        s.xp = UserDefaults.standard.data(forKey: "xp").flatMap { try? JSONDecoder().decode(XP.self, from: $0) }
        return s
    }() {
        didSet {
            guard state != oldValue else { return }
            if state.hackerName != oldValue.hackerName { UserDefaults.standard.set(state.hackerName, forKey: "hackerName") }
            if state.tag != oldValue.tag { UserDefaults.standard.set(state.tag, forKey: "hackerTag") }
            // Your XP: kept for an offline launch, and the notices panel plays the fanfare when the level went up.
            if state.xp != oldValue.xp, let x = state.xp {
                UserDefaults.standard.set(try? JSONEncoder().encode(x), forKey: "xp")
                MessagePanel.notices.xp(x)
            }
            onChange?(state)
            Social.shared.sync(state)
            // A build newer than the one on offer before (or the first one this launch): the "update available" notice.
            if let u = state.update, u.build != oldValue.update?.build { MessagePanel.notices.announce(update: u) }
        }
    }
    var onChange: ((State) -> Void)?
    /// `--update`: install a newer build as soon as one is offered.
    var installUpdatesRightAway = false
    /// Whether the app can restart now without stopping anything (MainWindowController: no chat runs outside its
    /// detached session).
    var canRestart: () -> Bool = { true }
    private var staged: Updater.Staged?
    private var preparing = false
    private var applying = false
    /// True when the 60-min force deadline triggered this restart: skips the quit confirmation modal.
    private(set) var overdueForcedUpdate = false
    /// The build whose download or check failed: not tried again on every heartbeat ("update now" tries again).
    private var failedBuild: Int?
    /// "Update now" was clicked while the build was still downloading in the background.
    private var restartWhenReady = false
    /// When a forced build was first seen (to install anyway after 60 min if `canRestart()` keeps refusing).
    private var forcedSince: (build: Int, at: Date)?
    private var forceTimer: Timer?

    let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "dev"
    /// 0 when run unbundled (swift run), which never asks for updates.
    let build = Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0
    /// The API: Info.plist's AtalayAPIURL (AccessKey.api).
    private let base = AccessKey.api
    var apiBaseURL: URL { base }
    /// The API's calls go through a session that keeps nothing on disk: URLSession.shared's cache kept their requests,
    /// token and signature included, in the app's Caches folder.
    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.urlCache = nil
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: c)
    }()
    /// Which API this is (host and port), for what's kept per API: the token, the old message keys (Unseal.swift).
    var apiName: String { (base.host ?? "api") + (base.port.map { "-\($0)" } ?? "") }
    private var client: [String: Any] {
        ["appVersion": version, "build": build, "osVersion": ProcessInfo.processInfo.operatingSystemVersionString]
    }

    /// The device token, kept next to the app's other files and readable by this user only. One per API (production,
    /// a local one while developing), so the two never sign each other out.
    private lazy var tokenURL = (FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        ?? URL(fileURLWithPath: HOME + "/Library/Application Support"))
        .appendingPathComponent("atalay-terminal/device-token-" + (base.host ?? "api") + (base.port.map { "-\($0)" } ?? ""))
    private var token: String? {
        get { try? String(contentsOf: tokenURL, encoding: .utf8) }
        set {
            guard let newValue else { try? FileManager.default.removeItem(at: tokenURL); return }
            try? FileManager.default.createDirectory(at: tokenURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            FileManager.default.createFile(atPath: tokenURL.path, contents: Data(newValue.utf8), attributes: [.posixPermissions: 0o600])
        }
    }

    /// A name picked while the API was out of reach (first launch or a rename). It shows at once, stays on this Mac
    /// across restarts and goes to the API with the first heartbeat that gets through.
    private var pendingName: String? {
        get { UserDefaults.standard.string(forKey: "pendingHackerName") }
        set { UserDefaults.standard.set(newValue, forKey: "pendingHackerName") }
    }

    private let path = NWPathMonitor()
    private var pathUp: Bool?
    private var beating = false

    /// Nothing here waits on the network: the dashboard and the terminals work offline, the API catches up later.
    func start() {
        // Tokens burned, read from the AI tools' own records (TokenLedger); they go out with the heartbeat.
        TokenLedger.shared.start()
        Task { await beat() }
        let t = Timer(timeInterval: 60, repeats: true) { _ in Task { @MainActor in await Cloud.shared.beat() } }
        t.tolerance = 10
        RunLoop.main.add(t, forMode: .common)
        // The network coming back syncs at once instead of at the next heartbeat; losing it shows at once.
        path.pathUpdateHandler = { p in
            let up = p.status == .satisfied
            Task { @MainActor in Cloud.shared.pathChanged(up: up) }
        }
        path.start(queue: DispatchQueue(label: "atalay-terminal.network"))
    }

    private func pathChanged(up: Bool) {
        defer { pathUp = up }
        guard let was = pathUp, was != up else { return }
        if up {
            Task { await beat() }
            Social.shared.kick()
        } else {
            state.reachable = false
        }
    }

    /// Every minute, at launch and when the network returns. Signed in: a heartbeat. Without a token (first launch, a
    /// lost token, launched offline): ask the API, which no longer recognises a Mac by its hash, so the user picks a name.
    func beat() async {
        guard !beating else { return }
        beating = true
        defer { beating = false }
        if let token { await heartbeat(token) } else { await identify() }
    }

    /// Keeps this Mac online, says whether its user is working (XP), picks up updates and sends a name picked offline.
    private func heartbeat(_ token: String) async {
        // No name (nor tag) yet: a token from `begin`, before signing in or picking one.
        struct Answer: Decodable { let hackerName: String?; let tag: Int?; let online: Int; let working: Int?; let update: Release?; let xp: XP?; let xpPaused: Bool?; let orb: Orb? }
        // The theme too: the leaderboard shows someone's card in their theme, and anyone can take it.
        let work: [String: Any] = ["active": Activity.active, "tz": TimeZone.current.secondsFromGMT() / 60, "theme": ThemeStore.shared.chosenId,
                                   // Viktoria: -1 when she is off, else her Mischief level (0..3); a profile shows it.
                                   "mascot": Mascot.isEnabled ? Mascot.shared.mischief : -1,
                                   "tools": Activity.tools]
        do {
            let a: Answer = try await call("POST", "v1/heartbeat", body: client.merging(work) { $1 }, token: token)
            var name = a.hackerName, tag = a.tag
            if let wanted = pendingName {
                switch await send(name: wanted, token: token) {
                case let .saved(n, t):
                    if pendingName == wanted { pendingName = nil }
                    name = n
                    tag = t
                case let .refused(code):
                    if pendingName == wanted { pendingName = nil }
                    state.nameError = code
                case .later:
                    name = wanted
                    tag = state.tag ?? a.tag
                }
            }
            var s = state
            s.reachable = true
            s.registered = true
            s.hackerName = name
            s.tag = tag
            s.online = a.online
            s.working = a.working
            s.update = build > 0 ? a.update : nil
            s.updateReady = s.update != nil && staged?.build == s.update?.build
            if s.update?.force == true, !preparing, !applying, s.updating != nil {
                s.updating = nil
                restartWhenReady = false
            }
            s.xp = a.xp ?? s.xp
            s.xpPaused = a.xpPaused ?? false
            s.orb = a.orb ?? s.orb
            s.suspended = false
            state = s
            noteForce(s.update)
            if let u = state.update { prepareUpdate(u) }
            maybeRestart()
            // Without a name the API takes none yet (routes.ts UNNAMED_OK): they wait here for the account it signs in to.
            // Not awaited: the first read of every transcript and the POSTs can take minutes, and the beat must stay free meanwhile.
            if a.hackerName != nil { Task { await sendUsage(token) } }
        } catch Failure.status(401, _) {
            // The token isn't valid anymore: start over.
            self.token = nil
            await identify()
        } catch Failure.status(403, "account_suspended") {
            state.reachable = true
            state.suspended = true
        } catch {
            state.reachable = false
        }
    }

    /// Tokens burned (TokenLedger): the days that changed since they last went out, at most every five minutes, a few
    /// hundred rows a call, each already as the API takes it (TokenLedger.makeBatch). The API keeps the larger of each
    /// number, so a call that fails is simply made again. It takes each row on its own and names any it can't (`rejected`),
    /// so one bad row never costs the others; a call it refuses whole as malformed isn't made again (it never would take it).
    private var usageAt = Date.distantPast
    private var sendingUsage = false
    private func sendUsage(_ token: String) async {
        // Settings → Privacy, "share my token counts" off: none go out, nor the past days the first read found. Turned
        // back on, only the days after that day go out (shareTokensFrom, setShareTokens).
        guard state.shareTokens, !sendingUsage, Date().timeIntervalSince(usageAt) >= 290 else { return }
        sendingUsage = true
        defer { sendingUsage = false }
        usageAt = Date()
        struct Answer: Decodable { let stored: Int; let rejected: [Int]? }
        for _ in 0..<8 {
            let from = shareTokensFrom
            guard let batch = await TokenLedger.shared.batch(from: from) else { return }
            // Asked again right before each call: making a batch can take minutes the first time, and the switch may
            // have been turned off meanwhile (or off and on again, which moves the first day that may go out).
            guard state.shareTokens, shareTokensFrom == from else { return }
            do {
                let a: Answer = try await call("POST", "v1/usage", body: ["source": batch.source, "days": batch.rows], token: token)
                if let r = a.rejected, !r.isEmpty { NSLog("Orbiterm: the API left out %d token rows of %d", r.count, batch.rows.count) }
                TokenLedger.shared.sent(batch)
            } catch Failure.status(400, _) {
                TokenLedger.shared.sent(batch)
            } catch {
                return
            }
        }
    }

    /// The first day whose token counts may go out (TokenLedger.batch), nil when "share my token counts" was never turned
    /// back on after being off.
    private var shareTokensFrom: String? { UserDefaults.standard.string(forKey: "shareTokensFrom") }

    /// Settings → Privacy, "share my token counts" (the "cloud" handler's shareTokens), kept on this Mac.
    func setShareTokens(_ on: Bool) {
        // Back on after being off: only the days after today go out from now on. Today, the days it was off and any day
        // not sent before it was turned off stay on this Mac, since it was off on all or part of them.
        if on, !state.shareTokens {
            let from = TokenLedger.dayAfterToday()
            if from > (shareTokensFrom ?? "") { UserDefaults.standard.set(from, forKey: "shareTokensFrom") }
        }
        UserDefaults.standard.set(on, forKey: "shareTokens")
        state.shareTokens = on
    }

    private func identify() async {
        struct Answer: Decodable { let known: Bool; let hackerName: String?; let tag: Int?; let token: String? }
        do {
            let a: Answer = try await call("POST", "v1/devices/identify", body: client.merging(["deviceHash": DeviceID.hash]) { $1 })
            if a.known, let t = a.token {
                token = t
                await heartbeat(t)
            } else if let name = pendingName {
                // Named offline before this Mac was registered: register with that name now.
                pendingName = nil
                if case let .failed(code) = await register(name) {
                    var s = state
                    s.reachable = true
                    s.registered = false
                    s.hackerName = nil
                    s.tag = nil
                    s.nameError = code
                    state = s
                }
            } else {
                var s = state
                s.reachable = true
                s.registered = false
                s.hackerName = nil
                s.tag = nil
                state = s
            }
        } catch {
            state.reachable = false
        }
    }

    /// Settings → Account (account.js): this Mac leaves the account and goes on as a guest, under the same name with a
    /// new tag; the account stays on the server, to sign in to again. The new token comes straight here, never to the
    /// page. Nil when done, else why not.
    func signOut() async -> String? {
        guard let token else { return "signed_out" }
        struct Answer: Decodable { let token: String; let hackerName: String; let tag: Int }
        do {
            let a: Answer = try await call("POST", "v1/account/signout", body: [:], token: token)
            self.token = a.token
            var s = state
            s.hackerName = a.hackerName
            s.tag = a.tag
            state = s
            await heartbeat(a.token)
            Social.shared.kick()
            return nil
        } catch let Failure.status(_, code) {
            return code.isEmpty ? "failed" : code
        } catch {
            return "offline"
        }
    }

    /// Settings → Account: the account is deleted on the server (hidden at once, signed out on all its computers, erased
    /// after the days the API keeps it); this Mac starts over as on its first launch (the welcome screen again).
    /// `reason` and `text`: why they're leaving, if they said (account.js deleteData), kept with the deleted account.
    func deleteAccount(reason: String? = nil, text: String? = nil) async -> String? {
        guard let token else { return "signed_out" }
        struct Answer: Decodable { let deleted: Bool }
        var why: [String: Any] = [:]
        if let reason, !reason.isEmpty { why["reason"] = String(reason.prefix(40)) }
        if let text, !text.isEmpty { why["text"] = String(text.prefix(1000)) }
        do {
            let _: Answer = try await call("DELETE", "v1/account", body: why.isEmpty ? nil : why, token: token)
        } catch let Failure.status(_, code) {
            return code.isEmpty ? "failed" : code
        } catch {
            return "offline"
        }
        self.token = nil
        pendingName = nil
        UserDefaults.standard.removeObject(forKey: "xp")
        var s = state
        s.registered = false
        s.hackerName = nil
        s.tag = nil
        s.xp = nil
        s.orb = nil
        state = s
        await identify()
        return nil
    }

    func register(_ name: String) async -> Outcome {
        await registerOnce(name)
    }

    /// The welcome screen's sign-in (cloud.js): signing in needs a token, so this Mac gets one without a name. Signing in
    /// to an account then brings that account's name, XP and friends; a new account picks its name after (`register`).
    /// The API keeps a Mac without a name out of sight meanwhile. Already has a token: nothing to do.
    func begin() async -> Outcome {
        await registerOnce(nil)
    }

    /// The one registration under way (`begin`, or `register` before there's a token): a second click, or a guest name
    /// typed while a sign-in's `begin` is still on its way, waits for it and then goes on its token, instead of making
    /// another device (which would take this Mac's hash from the first and leave a name behind).
    private var registering: Task<Outcome, Never>?

    private func registerOnce(_ name: String?) async -> Outcome {
        // A waiter clears the finished task too: awaiting a finished task returns at once without yielding, so leaving it
        // set would spin here forever and the first caller would never get to clear it.
        while let r = registering {
            _ = await r.value
            if registering == r { registering = nil }
        }
        // A token already (from `begin`: a sign-in started on the welcome screen, or a new account just signed in to):
        // the name goes on it.
        if token != nil {
            guard let name else { return .done }
            return await rename(name)
        }
        let t = Task { await self.create(name) }
        registering = t
        let outcome = await t.value
        if registering == t { registering = nil }
        // Online with its name at once. Not inside the task: a heartbeat that hears 401 registers again, and would wait
        // on itself.
        if case .done = outcome, name != nil, let token { await heartbeat(token) }
        return outcome
    }

    /// POST /v1/devices, with a name or without one (`begin`). A token that came meanwhile is never replaced.
    private func create(_ name: String?) async -> Outcome {
        struct Answer: Decodable { let hackerName: String?; let tag: Int?; let token: String }
        var body = client.merging(["deviceHash": DeviceID.hash]) { $1 }
        if let name { body["hackerName"] = name }
        for attempt in 0..<2 {
            do {
                let a: Answer = try await call("POST", "v1/devices", body: body)
                guard token == nil else {
                    if let name { return await rename(name) }
                    return .done
                }
                token = a.token
                if let name, pendingName == name { pendingName = nil }
                var s = state
                s.reachable = true
                s.registered = true
                s.hackerName = a.hackerName
                s.tag = a.tag
                s.nameError = nil
                state = s
                return .done
            } catch Failure.status(409, "device_exists") where attempt == 0 {
                // Another copy of the app registering this Mac at the same moment: once more (the API frees the hash).
                continue
            } catch let Failure.status(_, code) {
                return .failed(code.isEmpty ? "failed" : code)
            } catch {
                state.reachable = false
                if let name { return keep(name) }
                return .failed("offline")
            }
        }
        // Still taken: a name waits here and goes with the next heartbeat (identify registers it).
        if let name { return keep(name) }
        return .failed("device_exists")
    }

    func rename(_ name: String) async -> Outcome {
        guard let token, state.reachable else { return keep(name) }
        switch await send(name: name, token: token) {
        case let .saved(n, t):
            pendingName = nil
            var s = state
            s.hackerName = n
            s.tag = t
            s.nameError = nil
            state = s
            return .done
        case let .refused(code):
            return .failed(code)
        case .later:
            // Offline or signed out: the next heartbeat sends it (signing in again first).
            return keep(name)
        }
    }

    private enum Sent { case saved(String, Int), refused(String), later }

    private func send(name: String, token: String) async -> Sent {
        struct Answer: Decodable { let hackerName: String; let tag: Int }
        do {
            let a: Answer = try await call("PATCH", "v1/me", body: ["hackerName": name], token: token)
            return .saved(a.hackerName, a.tag)
        } catch let Failure.status(code, error) where code < 500 && code != 401 {
            return .refused(error.isEmpty ? "failed" : error)
        } catch {
            return .later
        }
    }

    /// Keeps a name picked while the API is out of reach: it shows at once and goes out with the next heartbeat.
    private func keep(_ name: String) -> Outcome {
        pendingName = name
        var s = state
        s.hackerName = name
        s.nameError = nil
        state = s
        return .queued
    }

    // MARK: updates
    // A newer build on offer is fetched, checked and unpacked in the background at once (nothing changes yet). It goes in
    // when the user has stepped away for 10 minutes, at once with "install updates right away" or "update now", or when
    // the app quits; chats keep running in their detached sessions across the restart.

    private var rightAway: Bool { installUpdatesRightAway || state.updateRightAway }

    private func prepareUpdate(_ u: Release) {
        guard !preparing, !applying, staged?.build != u.build, failedBuild != u.build else { return }
        preparing = true
        Task {
            defer { preparing = false }
            do {
                let s = try await Updater.prepare(u, progress: { _ in }, fraction: { [weak self] f in
                    // A step of a percent at a time: each one reaches the page.
                    guard let self, f >= 1 || Int(f * 100) != Int((self.state.updateProgress ?? -1) * 100) else { return }
                    self.state.updateProgress = f
                })
                state.updateProgress = nil
                staged = s
                state.updateReady = state.update?.build == s.build
                if restartWhenReady { return restart(into: s) }
                maybeRestart()
            } catch {
                NSLog("Orbiterm: update download failed: %@", String(describing: error))
                state.updateProgress = nil
                failedBuild = u.build
                if restartWhenReady { state.updating = nil }
                restartWhenReady = false
                state.updateError = (error as? Updater.Failure)?.code ?? "failed"
            }
        }
    }

    private func noteForce(_ u: Release?) {
        if let u, u.force == true {
            if forcedSince?.build != u.build {
                forcedSince = (u.build, Date())
                unwarnForce()
            }
            if forceTimer == nil {
                let t = Timer(timeInterval: 60, repeats: true) { _ in
                    Task { @MainActor in Cloud.shared.maybeRestart() }
                }
                t.tolerance = 10
                RunLoop.main.add(t, forMode: .common)
                forceTimer = t
            }
        } else {
            forcedSince = nil
            unwarnForce()
            forceTimer?.invalidate()
            forceTimer = nil
        }
    }

    /// Offers a release discovered outside the heartbeat (UpdateWatch); dedupes and reuses `prepareUpdate`.
    func offerUpdate(_ u: Release, allowRetryIfForced: Bool = false) {
        guard build > 0, u.build > build else { return }
        if let cur = state.update, cur.build > u.build { return }
        if allowRetryIfForced, u.force == true, failedBuild == u.build { failedBuild = nil }
        var s = state
        if u.force == true, !preparing, !applying, s.updating != nil {
            s.updating = nil
            restartWhenReady = false
        }
        s.update = u
        s.updateReady = staged?.build == u.build
        state = s
        noteForce(u)
        prepareUpdate(u)
        maybeRestart()
    }

    /// When the user was told that a forced build restarts the app over running chats (the notices' UPDATE), and for which
    /// build: the restart comes 5 min after that at the soonest, however long the build had waited by then (the Mac
    /// asleep, a slow download).
    private var forceWarned: (build: Int, at: Date)?

    /// A staged build goes in when it interrupts nothing: the user has been away 10 minutes (or wants updates right away)
    /// and no chat runs outside its detached session, which quitting would stop. Forced builds skip the idle wait and
    /// install after 60 min even if `canRestart()` keeps refusing: the notices say when 5 min before, and the restart
    /// never comes sooner than 5 min after they did.
    /// A quit is waiting for a worktree job (AppDelegate): no restart of any kind starts meanwhile, a second quit from code would
    /// skip the quit's own steps.
    var quitPending = false

    func maybeRestart() {
        guard !quitPending, let staged, staged.build == state.update?.build, !applying, !preparing else { return }
        if state.update?.force == true {
            // At once only when that ends no terminal the user may be in: a restart ends every session the app runs itself
            // (they come back resumed, but a half-typed prompt or a shell's state goes), so with any open it waits for the
            // user to be away like any update, else the notice and the hour below.
            if canRestart(), Sessions.live.isEmpty || rightAway || Social.idleSeconds() >= 600 { return restart(into: staged) }
            guard let since = forcedSince else { return }
            let now = Date()
            let waited = now.timeIntervalSince(since.at)
            // 5 min before the hour is up, with chats running that the restart stops: when it comes, in the corner.
            if forceWarned?.build != staged.build, waited >= 3600 - 300 {
                forceWarned = (staged.build, now)
                MessagePanel.notices.restart(version: staged.version, at: max(since.at.addingTimeInterval(3600), now.addingTimeInterval(300)))
            }
            guard let warned = forceWarned, warned.build == staged.build, waited >= 3600, now.timeIntervalSince(warned.at) >= 300 else { return }
            return restart(into: staged, overdueForce: true)
        }
        guard canRestart(), rightAway || Social.idleSeconds() >= 600 else { return }
        restart(into: staged)
    }

    /// The forced restart the user was told about isn't coming (the build is no longer forced, or a newer one came): the
    /// notice goes.
    private func unwarnForce() {
        guard forceWarned != nil else { return }
        forceWarned = nil
        MessagePanel.notices.restartOver()
    }

    private func restart(into staged: Updater.Staged, overdueForce: Bool = false) {
        restartWhenReady = false
        applying = true
        overdueForcedUpdate = overdueForce
        state.updating = L("window.update.restarting", ["version": staged.version])
        do {
            try Updater.apply(staged, relaunch: true)
        } catch {
            // Quitting was cancelled: keep this build, the staged one goes in later.
            applying = false
            overdueForcedUpdate = false
            state.updating = nil
        }
    }

    /// "Update now" (the top bar, Settings, the what's-new screen): at once, downloading first if it isn't ready yet.
    func installUpdate() {
        guard let update = state.update, !applying, !(preparing && restartWhenReady) else { return }
        state.updateError = nil
        if let staged, staged.build == update.build { return restart(into: staged) }
        state.updating = "downloading \(update.version)…"
        restartWhenReady = true
        failedBuild = nil
        prepareUpdate(update)
    }

    /// Settings → "check for updates": a heartbeat now, plus the open release endpoint in case heartbeat is blocked.
    func checkForUpdates() async {
        guard !state.checking else { return }
        state.checking = true
        await beat()
        await UpdateWatch.shared.check()
        state.checking = false
        state.checkedAt = Date()
    }

    func setUpdateRightAway(_ on: Bool) {
        UserDefaults.standard.set(on, forKey: "updateRightAway")
        state.updateRightAway = on
        maybeRestart()
    }

    /// The app is quitting with a build staged: it's in place for the next launch.
    func installOnQuit() {
        guard let staged, !applying else { return }
        applying = true
        try? Updater.apply(staged, relaunch: false)
    }

    /// A live event with your XP (the daily bonus, a new level): the same state a heartbeat brings, now.
    func apply(xpEvent json: String) {
        struct Event: Decodable { let type: String; let xp: XP? }
        guard let e = try? JSONDecoder().decode(Event.self, from: Data(json.utf8)), e.type == "xp", let x = e.xp else { return }
        state.xp = x
    }

    // MARK: friends and messages

    /// A one-use ticket for the live socket (it can't carry the token in a header from every client).
    func liveTicket() async -> String? {
        guard let token else { return nil }
        struct Answer: Decodable { let ticket: String }
        let a: Answer? = try? await call("POST", "v1/live/ticket", body: [:], token: token)
        return a?.ticket
    }

    /// A shared note's socket: a ticket (one use, 30 s) and the address to open it at, `{ url }`; `{ gone }` when this account isn't
    /// in the note any more, `{ error }` when the API can't be reached. The page opens the socket; staging or production is
    /// decided here, as for the live line.
    func notesTicket(id: String) async -> [String: Any] {
        let id = id.lowercased()
        guard UUID(uuidString: id) != nil else { return ["error": "bad_id"] }
        let r = await social("POST", "v1/notes/\(id)/ticket", body: [:])
        guard let d = r as? [String: Any] else { return ["error": "offline"] }
        if let t = d["ticket"] as? String {
            var c = URLComponents(url: base.appendingPathComponent("v1/notes/\(id)/sync"), resolvingAgainstBaseURL: false)!
            c.scheme = base.scheme == "https" ? "wss" : "ws"
            c.queryItems = [URLQueryItem(name: "ticket", value: t)]
            // The page opens this socket and can't add a header: the staging API's gate takes this proof instead.
            if let proof = AccessKey.proof(ticket: t) { c.queryItems?.append(URLQueryItem(name: "ak", value: proof)) }
            return ["url": c.url!.absoluteString]
        }
        if d["error"] as? String == "not_found" { return ["gone": true] }
        return ["error": d["error"] as? String ?? "offline"]
    }

    func liveURL(ticket: String) -> URL {
        var c = URLComponents(url: base.appendingPathComponent("v1/live"), resolvingAgainstBaseURL: false)!
        c.scheme = base.scheme == "https" ? "wss" : "ws"
        // `hb`: this app says whether its user is away at once and again every 25 s (Social.ping), so the API takes it as
        // away until it has and lets the line go when it falls quiet.
        c.queryItems = [URLQueryItem(name: "ticket", value: ticket), URLQueryItem(name: "hb", value: "1")]
        return c.url!
    }

    /// The friends and messages endpoints for the pages: JSON in, the API's JSON out, or `{error}` with its code
    /// ("offline" when it can't be reached, "signed_out" before a hacker name is picked).
    func social(_ method: String, _ path: String, body: Any?) async -> Any {
        guard let token else { return ["error": "signed_out"] }
        guard let url = URL(string: path, relativeTo: base) else { return ["error": "bad_path"] }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.httpMethod = method
        req.setValue("Bearer " + token, forHTTPHeaderField: "authorization")
        if let body, method != "GET", JSONSerialization.isValidJSONObject(body) {
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
            req.setValue("application/json", forHTTPHeaderField: "content-type")
        }
        AccessKey.add(&req)
        ClientKey.sign(&req)
        do {
            let (data, response) = try await Cloud.session.data(for: req)
            ClientKey.learn(from: response)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let json = (try? JSONSerialization.jsonObject(with: data)) ?? [String: Any]()
            if (200..<300).contains(status) { return json }
            // Signed out (another install of this Mac took the token): the heartbeat signs in again.
            if status == 401 { Task { await self.beat() } }
            if status == 426 { UpdateWatch.shared.checkNow() }
            var failure: [String: Any] = ["error": (json as? [String: Any])?["error"] as? String ?? "http_\(status)"]
            // A timed ban (403 feedback_banned) says until when; the page words it.
            if let until = (json as? [String: Any])?["until"] as? String { failure["until"] = until }
            // A wait in seconds (429 too_frequent on a profile comment); the page counts it down.
            if let wait = (json as? [String: Any])?["retryAfter"] as? NSNumber { failure["retryAfter"] = wait.doubleValue }
            // A file too big for its kind (413 too_big) says which kind and its limit; the feedback window words it.
            if let kind = (json as? [String: Any])?["kind"] as? String { failure["kind"] = kind }
            if let limit = (json as? [String: Any])?["limit"] as? Int { failure["limit"] = limit }
            return failure
        } catch {
            return ["error": "offline"]
        }
    }

    // MARK: HTTP

    /// A signed GET of a file's bytes (a shared note's file, streamed by the API): the data and the reply's headers (names in lower
    /// case), or the API's error code ("offline", "signed_out", "http_<status>").
    func fileData(_ path: String) async -> (data: Data?, headers: [String: String], error: String?) {
        guard let token else { return (nil, [:], "signed_out") }
        guard let url = URL(string: path, relativeTo: base) else { return (nil, [:], "bad_path") }
        var req = URLRequest(url: url, timeoutInterval: 120)
        req.httpMethod = "GET"
        req.setValue("Bearer " + token, forHTTPHeaderField: "authorization")
        AccessKey.add(&req)
        ClientKey.sign(&req)
        do {
            let (data, response) = try await Cloud.session.data(for: req)
            ClientKey.learn(from: response)
            let http = response as? HTTPURLResponse
            let status = http?.statusCode ?? 0
            var h: [String: String] = [:]
            for (k, v) in http?.allHeaderFields ?? [:] { if let k = k as? String, let v = v as? String { h[k.lowercased()] = v } }
            if (200..<300).contains(status) { return (data, h, nil) }
            if status == 401 { Task { await self.beat() } }
            if status == 426 { UpdateWatch.shared.checkNow() }
            let code = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            return (nil, h, code ?? "http_\(status)")
        } catch {
            return (nil, [:], "offline")
        }
    }

    /// A client-signed GET with no Authorization header (works before a device is registered): for the app's own public
    /// reads, such as Viktoria's download address. The JSON object, or nil.
    func publicGet(_ path: String) async -> [String: Any]? {
        guard let url = URL(string: path, relativeTo: base) else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.httpMethod = "GET"
        AccessKey.add(&req)
        ClientKey.sign(&req)
        guard let (data, response) = try? await Cloud.session.data(for: req) else { return nil }
        ClientKey.learn(from: response)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 426 { UpdateWatch.shared.checkNow() }
        guard (200..<300).contains(status) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    private enum Failure: Error { case status(Int, String) }
    /// A suspended account's heartbeat answer: 403 account_suspended, still with the update offer.
    private struct Suspended: Decodable { let update: Release? }

    private func call<T: Decodable>(_ method: String, _ path: String, body: [String: Any]? = nil, token: String? = nil) async throws -> T {
        var req = URLRequest(url: base.appendingPathComponent(path), timeoutInterval: 15)
        req.httpMethod = method
        if let body {
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
            req.setValue("application/json", forHTTPHeaderField: "content-type")
        }
        if let token { req.setValue("Bearer " + token, forHTTPHeaderField: "authorization") }
        AccessKey.add(&req)
        ClientKey.sign(&req)
        let (data, response) = try await Cloud.session.data(for: req)
        ClientKey.learn(from: response)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            if status == 426 { UpdateWatch.shared.checkNow() }
            let code = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String ?? ""
            // Suspended, the app still takes its updates (routes.ts device()).
            if status == 403, code == "account_suspended", let u = (try? JSONDecoder().decode(Suspended.self, from: data))?.update { offerUpdate(u) }
            throw Failure.status(status, code)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}

extension Cloud {
    /// What the dashboard page shows: the hacker name and tag, online count, version and any update.
    var json: [String: Any] {
        let s = state
        return [
            "reachable": s.reachable, "registered": s.registered.map { $0 as Any } ?? NSNull(),
            "hackerName": s.hackerName ?? NSNull(), "tag": s.tag.map { $0 as Any } ?? NSNull(),
            "online": s.online, "working": s.working.map { $0 as Any } ?? NSNull(), "version": version, "build": build,
            "update": s.update.map { ["version": $0.version, "build": $0.build, "notes": $0.notes] as [String: Any] } ?? NSNull(),
            "updating": s.updating ?? NSNull(), "updateProgress": s.updateProgress ?? NSNull(), "updateError": s.updateError ?? NSNull(), "nameError": s.nameError ?? NSNull(),
            "updateReady": s.updateReady, "updateRightAway": s.updateRightAway, "checking": s.checking,
            "checkedAt": s.checkedAt.map { $0.timeIntervalSince1970 * 1000 } ?? NSNull(), "xpPaused": s.xpPaused,
            "xp": s.xp.flatMap { try? JSONSerialization.jsonObject(with: JSONEncoder().encode($0)) } ?? NSNull(),
            "shareTokens": s.shareTokens, "suspended": s.suspended,
            "orb": s.orb.flatMap { try? JSONSerialization.jsonObject(with: JSONEncoder().encode($0)) } ?? NSNull(),
        ]
    }
}

/// The dashboard page's hacker name, settings and update screens reach Cloud through this ("cloud" handler, with replies).
@MainActor
final class CloudBridge: NSObject, WKScriptMessageHandlerWithReply {
    /// The endpoints the page may reach with the token. Never signing out, whose answer carries this Mac's new token
    /// (only Cloud.signOut calls it, so the token stays here), as Windows keeps it from its pages (cloud.js, isPrivate);
    /// checked on the path as the API reads it (decoded, any case, slashes squeezed), with no "." or ".." segment to
    /// walk it elsewhere, and a path that doesn't decode refused.
    static func pageMayCall(_ path: String) -> Bool {
        // A fragment or a ';' parameter isn't sent as part of the path, so what's checked below wouldn't be what goes
        // out ("v1/account/signout#" reached sign-out).
        guard !path.contains("#"), !path.contains(";") else { return false }
        // v1/orb/me: your ORB and its last moves (the API's orb.ts; social.js loadOrb). v1/wrapped: the season's Wrapped,
        // read only, and POST v1/wrapped/watched (the story was started; the API's wrapped.ts; wrapped.js).
        // v1/me/sanctions and v1/appeals: the restriction screen and its appeal (cloud.js).
        let routes = ["v1/me/status", "v1/me/activity", "v1/me/leaderboard", "v1/me/profile", "v1/me/avatar", "v1/feedback", "v1/orb/me", "v1/wrapped", "v1/wrapped/watched", "v1/me/sanctions",
                      // The shared env's list, for the invites (social.js loadEnvInvites): this exact route and nothing under it, so no
                      // env value can reach a page (EnvSync.swift makes every other v1/env call itself).
                      "v1/env/shares"]
        let trees = ["v1/social", "v1/friends", "v1/messages", "v1/leaderboard", "v1/notifications", "v1/roadmap", "v1/account", "v1/auth",
                     // The Roadmap's Build board (the API's build.ts; roadmap.js loadBuild).
                     "v1/build",
                     "v1/settings", "v1/badges", "v1/releases", "v1/notes", "v1/appeals",
                     // A whole screen in one answer (the API's screens.ts: a person's profile page).
                     "v1/screens"]
        guard routes.contains(path) || trees.contains(where: { path == $0 || path.hasPrefix($0 + "/") || path.hasPrefix($0 + "?") }),
              let read = path.removingPercentEncoding?.lowercased().replacingOccurrences(of: "\\", with: "/")
                  .replacingOccurrences(of: "/+", with: "/", options: .regularExpression) else { return false }
        let segments = (read.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? "").split(separator: "/")
        return !read.contains("..") && !segments.contains(".")
            && !(read == "v1/account/signout" || read.hasPrefix("v1/account/signout/") || read.hasPrefix("v1/account/signout?"))
    }

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        // Only the app's own pages, in their main frame: nothing loaded into a frame of theirs gets the token's reach.
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.isFileURL == true else {
            return replyHandler(nil, "refused")
        }
        let body = message.body as? [String: Any] ?? [:]
        let name = body["name"] as? String ?? ""
        let cloud = Cloud.shared
        // Orbited's video (download, save to Downloads) is the dashboard's alone, as on Windows; the message panels share this bridge.
        let fromDashboard = message.webView != nil && message.webView === MainWindowController.shared?.radar.webView
        Task {
            switch body["type"] as? String {
            case "state":
                replyHandler(cloud.json, nil)
            case "register":
                replyHandler(Self.answer(await cloud.register(name)), nil)
            // The welcome screen, before signing in: a token without a name.
            case "begin":
                replyHandler(Self.answer(await cloud.begin()), nil)
            case "rename":
                replyHandler(Self.answer(await cloud.rename(name)), nil)
            case "update":
                cloud.installUpdate()
                replyHandler(true, nil)
            case "checkUpdate":
                await cloud.checkForUpdates()
                replyHandler(cloud.json, nil)
            case "updateRightAway":
                cloud.setUpdateRightAway(body["on"] as? Bool ?? false)
                replyHandler(cloud.json, nil)
            case "social":
                // Only the friends, messages, notifications, feedback, Roadmap, account, sign-in and settings-sync
                // endpoints, and the profile's links and picture (profile.js); the page never reaches anything else
                // with the token.
                let path = body["path"] as? String ?? ""
                // The shared env's list can be read by a page, never written.
                let method = (body["method"] as? String ?? "GET").uppercased()
                guard Self.pageMayCall(path), !(path.lowercased().hasPrefix("v1/env") && method != "GET") else {
                    replyHandler(["error": "bad_path"], nil)
                    return
                }
                replyHandler(await cloud.social(body["method"] as? String ?? "GET", path, body: body["body"]), nil)
            case "openChat":
                MessagePanel.openChat(friend: body["id"] as? String ?? "")
                replyHandler(true, nil)
            // Signing in with GitHub happens in the browser (Settings → Account); only GitHub's sign-in page opens.
            case "openSignIn":
                guard let s = body["url"] as? String, s.hasPrefix("https://github.com/login/oauth/authorize?"), let url = URL(string: s) else {
                    return replyHandler(false, nil)
                }
                NSWorkspace.shared.open(url)
                replyHandler(true, nil)
            // The account changed (signed in, merged): its name and XP now, not at the next minute's heartbeat.
            case "refresh":
                await cloud.beat()
                replyHandler(cloud.json, nil)
            // Signing out on this Mac, and deleting the account: the token changes here, the page gets the new state.
            case "signOut":
                let error = await cloud.signOut()
                replyHandler(["error": error.map { $0 as Any } ?? NSNull(), "state": cloud.json], nil)
            case "deleteAccount":
                let error = await cloud.deleteAccount(reason: body["reason"] as? String, text: body["text"] as? String)
                replyHandler(["error": error.map { $0 as Any } ?? NSNull(), "state": cloud.json], nil)
            // Settings → Privacy, "share my token counts": kept on this Mac, asked before every call that sends them.
            case "shareTokens":
                cloud.setShareTokens(body["on"] as? Bool ?? false)
                replyHandler(cloud.json, nil)
            // The terminals' text size, for Settings sync: read it, or set one from another computer.
            case "terminalFont":
                guard let main = MainWindowController.shared else { return replyHandler(nil, nil) }
                if let size = (body["size"] as? NSNumber)?.doubleValue { main.setFont(CGFloat(size)) }
                // And their font (TerminalFont), "" back to the usual one: Settings (fonts.js) and Settings sync.
                if let family = body["family"] as? String { main.setFontFamily(family) }
                let font = main.terminalFont
                replyHandler(["size": Double(font.size), "chosen": font.chosen, "family": TerminalFont.picked,
                              "current": TerminalFont.current, "usual": TerminalFont.usual, "iterm": ITermLook.current?.fontName != nil], nil)
            // The speed reader's pace (SpeedReader.swift), for Settings sync: none while never set here, so the default
            // isn't pushed as a change; a value from another computer goes to an open reader too.
            case "readerWpm":
                let d = UserDefaults.standard
                if let n = body["wpm"] as? NSNumber {
                    let v = n.intValue
                    guard (25...2000).contains(v) else { return replyHandler(["ok": false], nil) }
                    d.set(v, forKey: SpeedReaderModel.wpmKey)
                    NotificationCenter.default.post(name: SpeedReaderModel.wpmChanged, object: nil)
                    return replyHandler(["ok": true], nil)
                }
                let v = d.integer(forKey: SpeedReaderModel.wpmKey)
                replyHandler(v == 0 ? [:] : ["wpm": v], nil)
            // The Mac's monospaced fonts, for Settings' list.
            case "terminalFonts":
                replyHandler(["families": TerminalFont.families], nil)
            // The share card (web/share-card.js): its picture to the pasteboard or to ~/Downloads, shown in Finder, and the
            // few images it draws (badges, avatars) fetched here, as data: addresses, so the picture never depends on the
            // image servers' CORS headers (a canvas drawn with a cross-origin image can't be exported).
            case "shareImage":
                replyHandler(Self.shareImage(action: body["action"] as? String ?? "", base64: body["png"] as? String ?? "", name: body["name"] as? String ?? ""), nil)
            // Orbited as a video (OrbitedVideo.swift, araştırma/orbited/VIDEO-CONTRACT.md): sync = download in the background
            // and say where it stands; save / savePoster = the cached MP4 / the share image to ~/Downloads.
            case "orbited":
                guard fromDashboard else { return replyHandler(nil, "not this page") }
                switch body["op"] as? String {
                case "sync":
                    replyHandler(await OrbitedVideo.shared.sync(season: body["season"] as? String ?? "", video: body["video"] as? [String: Any]), nil)
                case "save":
                    replyHandler(await OrbitedVideo.shared.save(), nil)
                case "savePoster":
                    replyHandler(await OrbitedVideo.shared.savePoster(), nil)
                default:
                    replyHandler(nil, "unknown op")
                }
            // Photos and videos sent with feedback (FeedbackFiles.swift): the dashboard's feedback window only.
            case "fbkPick", "fbkReset", "fbkZone", "fbkSend", "fbkDrop":
                guard fromDashboard else { return replyHandler(nil, "not this page") }
                replyHandler(await FeedbackFiles.handle(body), nil)
            case "revealFile":
                replyHandler(Self.reveal(path: body["path"] as? String ?? ""), nil)
            case "fetchImage":
                replyHandler(await Self.fetchImage(body["url"] as? String ?? "", api: cloud.apiBaseURL), nil)
            default:
                replyHandler(nil, "unknown message")
            }
        }
    }

    // MARK: the share card

    private static let pngMagic: [UInt8] = [0x89, 0x50, 0x4E, 0x47]
    private static var downloads: URL { FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: NSHomeDirectory() + "/Downloads") }

    /// `copy`: the picture on the general pasteboard (as PNG, and as TIFF for the apps that only read that); `save`: a new
    /// file in Downloads, " (2)" and on if the name is taken. { ok, path? }.
    private static func shareImage(action: String, base64: String, name: String) -> [String: Any] {
        guard base64.count < 12_000_000, let data = Data(base64Encoded: base64), data.count > 8, [UInt8](data.prefix(4)) == pngMagic else { return ["ok": false] }
        switch action {
        case "copy":
            let pb = NSPasteboard.general
            pb.clearContents()
            var ok = pb.setData(data, forType: .png)
            if let tiff = NSImage(data: data)?.tiffRepresentation { ok = pb.setData(tiff, forType: .tiff) || ok }
            return ["ok": ok]
        case "save":
            let base = (name as NSString).lastPathComponent
            guard base.range(of: "^[A-Za-z0-9._ -]{1,80}\\.png$", options: .regularExpression) != nil else { return ["ok": false] }
            let stem = (base as NSString).deletingPathExtension
            var url = downloads.appendingPathComponent(base)
            var n = 2
            while FileManager.default.fileExists(atPath: url.path), n < 1000 {
                url = downloads.appendingPathComponent("\(stem) (\(n)).png")
                n += 1
            }
            do {
                try data.write(to: url, options: .withoutOverwriting)
                return ["ok": true, "path": url.path]
            } catch { return ["ok": false] }
        default: return ["ok": false]
        }
    }

    /// Shows a file the card was saved as, in Finder: only one inside Downloads.
    private static func reveal(path: String) -> Bool {
        let url = URL(fileURLWithPath: path).standardizedFileURL
        guard url.path.hasPrefix(downloads.standardizedFileURL.path + "/"), FileManager.default.fileExists(atPath: url.path) else { return false }
        NSWorkspace.shared.activateFileViewerSelecting([url])
        return true
    }

    /// Whether the share card may fetch `url`: https only (no user, no port) for the files bucket's `/public/`, GitHub's avatars
    /// and `*.orbiterm.dev`'s `/v1/avatars/`; and exactly the app's own configured API origin (a staging API: the shared one over https, or
    /// plain http on 127.0.0.1) under `/v1/avatars/`. No "." or ".." segment (the path is read decoded, so %2e%2e counts), no backslash.
    nonisolated static func mayFetchImage(_ url: URL, api: URL) -> Bool {
        guard url.user == nil, url.password == nil, let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased() else { return false }
        let path = url.path
        let segments = path.split(separator: "/", omittingEmptySubsequences: true)
        guard !path.contains("\\"), !segments.contains(".."), !segments.contains(".") else { return false }
        let port = url.port ?? (scheme == "https" ? 443 : 80)
        let apiPort = api.port ?? (api.scheme?.lowercased() == "https" ? 443 : 80)
        if scheme == api.scheme?.lowercased(), host == api.host?.lowercased(), port == apiPort { return path.hasPrefix("/v1/avatars/") }
        guard scheme == "https", port == 443 else { return false }
        return (host == "orbiterm-files.s3.eu-central-1.amazonaws.com" && path.hasPrefix("/public/"))
            || host == "avatars.githubusercontent.com"
            || (host.hasSuffix(".orbiterm.dev") && path.hasPrefix("/v1/avatars/"))
    }

    /// Every redirect is checked against the same list; one that leaves it is refused.
    private final class ImageGuard: NSObject, URLSessionTaskDelegate {
        let api: URL
        init(api: URL) { self.api = api }
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(request.url.map { CloudBridge.mayFetchImage($0, api: api) } == true ? request : nil)
        }
    }

    /// A badge's picture (the files bucket), an avatar (the API's, or GitHub's) as a data: address, or nil. At most 3 MB,
    /// counted as it arrives, and 10 s in all. Not on the main actor: the byte loop runs off it, and the reply is sent from main once.
    nonisolated private static func fetchImage(_ s: String, api: URL) async -> Any {
        guard let url = URL(string: s), mayFetchImage(url, api: api) else { return NSNull() }
        let cap = 3_000_000
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 6
        config.timeoutIntervalForResource = 10
        let session = URLSession(configuration: config, delegate: ImageGuard(api: api), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        var req = URLRequest(url: url, timeoutInterval: 6)
        req.httpMethod = "GET"
        AccessKey.add(&req)
        do {
            let (bytes, response) = try await session.bytes(for: req)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.expectedContentLength <= Int64(cap),
                  let final = http.url, mayFetchImage(final, api: api) else { return NSNull() }
            let type = (http.value(forHTTPHeaderField: "Content-Type") ?? "").split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
            guard ["image/png", "image/jpeg", "image/webp", "image/gif"].contains(type) else { return NSNull() }
            var data = Data()
            for try await byte in bytes {
                data.append(byte)
                if data.count > cap { return NSNull() }
            }
            guard !data.isEmpty else { return NSNull() }
            return "data:\(type);base64,\(data.base64EncodedString())"
        } catch { return NSNull() }
    }

    /// `queued`: kept on this Mac (offline) and sent when the API answers again.
    private static func answer(_ outcome: Cloud.Outcome) -> [String: Any] {
        switch outcome {
        case .done: return ["error": NSNull()]
        case .queued: return ["error": NSNull(), "queued": true]
        case let .failed(code): return ["error": code]
        }
    }
}
