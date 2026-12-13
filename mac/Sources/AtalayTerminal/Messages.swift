import AppKit
import WebKit

/// Messages, like instant-message windows on a HUD, in borderless panels that all show Resources/web/messages.html
/// (Swift tells the page which part it is):
/// - notices: a new message, friend request or new friend pops up at the bottom-right corner of the screen, above
///   every window, and goes away on its own; clicking one opens the chat;
/// - chat: one window for the open conversations, a tab for each as on Steam's friend chat, dragged by its tabs and made
///   larger or smaller from its edges like any other window (it opens where it was left, at the size it was left at).
/// ⌘V, ⌘C, ⌘X and ⌘A work in all of them through `editKey`. Chats sit among the terminals pinned above the dashboard,
/// so whichever window was clicked last is on top, and like them they step aside while a dashboard menu is open.
/// The notices also say when a new version of the app is out; a click on that one shows the dashboard's "what's new".
/// And when a chat needs the user (an approval) while the app is behind other windows (WaitNotifier): that notice
/// stays until the chat moves on, and a click on it opens the chat.
/// And 5 minutes before a forced update restarts the app over running chats (Cloud.maybeRestart): when, with a way to
/// restart now.
/// A level-up takes the notices panel over the whole screen, keys locked for its first moments and then any key ending
/// it, only while the app is in front (the page waits for that).
/// The page decides the size and asks for it, and asks to be moved while the header is dragged.
@MainActor
final class MessagePanel: NSObject, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate {
    enum Role: String { case notices, chat }

    static let notices = MessagePanel(.notices)
    /// The chat window (its page holds every open conversation, a tab each); none while no chat is open.
    private static var chatPanel: MessagePanel?
    private static var chats: [MessagePanel] { chatPanel.map { [$0] } ?? [] }
    /// The dashboard window the chats are pinned above, like the terminals.
    static weak var dashboard: NSWindow?
    /// Out of the way of a dashboard menu.
    private var steppedAside = false
    /// Friends whose chat is on screen: the notices don't pop up for them.
    private static var showing = Set<String>()
    /// The friend whose tab is in front in the chat window (none while it's closed): a nudge shakes the chat only from them.
    private static var front: String?
    /// The update notice was clicked (the main window shows what's new).
    static var onOpenUpdate: (() -> Void)?
    /// The "updated" note was clicked (the main window shows what's new in the version you're on).
    static var onOpenWhatsNew: (() -> Void)?
    /// The daily bonus notice was clicked (the main window shows your profile).
    static var onOpenProfile: (() -> Void)?
    /// A shared note's invite was accepted from a notice: the dashboard opens that note.
    static var onOpenShared: ((String) -> Void)?
    /// A friend's picture or name was clicked in the chat (the main window shows their card, by their id).
    static var onOpenFriend: ((String) -> Void)?
    /// A notification from the developer was clicked.
    static var onOpenNotifications: (() -> Void)?
    /// The notice of a comment on your profile was clicked (the main window shows your profile at its comments).
    static var onOpenComments: (() -> Void)?
    /// The danger alarm (a runaway process): Details, and END IT (its pid and start, as the page had them).
    static var onOpenDanger: (() -> Void)?
    static var onEndRunaway: ((Int32, Double) -> Void)?
    /// A chat's "needs you" notice was clicked: that chat, in front (its session id).
    static var onOpenWait: ((String) -> Void)?
    /// The "same file" notice was clicked: the dashboard in front.
    static var onOpenClash: (() -> Void)?
    /// "Fire back" or its Cancel, pressed on the who-fired-at-me card or in a chat (the page can't fire, only the dashboard does):
    /// the friend's id, relayed to the dashboard page's Attack.press / Attack.cancelFor (MainWindowController).
    static var onAttackFire: ((String) -> Void)?
    static var onAttackCancel: ((String) -> Void)?
    /// The notices panel holds the screen (the level-up takeover, the flames, a spaceship attack's show or DANGER's banner, the alarm in the middle): no window
    /// shakes then (a nudge's buzz waits too).
    private(set) static var noticesHoldScreen = false
    /// Until when keys do nothing (the level-up takeover; AppDelegate drops them).
    private static var keysLockedUntil: TimeInterval = 0
    static var keysLocked: Bool { ProcessInfo.processInfo.systemUptime < keysLockedUntil }
    /// The takeover is on screen: once the lock is over, a key ends it instead of reaching a window.
    private(set) static var takeoverOn = false
    /// For the app's key monitors (whichever sees a key first): true when it goes nowhere because the takeover is on;
    /// after the takeover's lock a key also ends it.
    static func holds(_ event: NSEvent) -> Bool {
        guard keysLocked || takeoverOn else { return false }
        if !keysLocked, event.type == .keyDown { notices.skipTakeover() }
        return true
    }
    /// Brings the panel back if the takeover's page never says it ended (a crashed page must not keep the screen).
    private var takeoverGuard: DispatchWorkItem?
    /// The spaceship attack's overlay: the same, for the whole screen it takes (placeNotice, "attack").
    private var attackGuard: DispatchWorkItem?

    private final class Panel: NSPanel {
        override var canBecomeKey: Bool { true }
        override var canBecomeMain: Bool { false }
    }

    /// Takes the first click even while another app is in front: without this the first click on a card's x / Reply /
    /// Fire back only woke the window and never reached the page.
    private final class FirstClickWebView: WKWebView {
        override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    }

    private let role: Role
    /// The friend a chat panel is for.
    private let friend: String?
    private let panel: Panel
    private let webView: WKWebView
    /// The frost under the box, the terminals' own (CSS can't blur what's behind a window; the box tints it to the app's
    /// one opacity, --glass-a in style.css). It sits 8 pt in from the panel's edges, the room the box's glow takes, and
    /// fades in and out with the box.
    private let glass = NSVisualEffectView()
    private var ready = false
    /// Scripts that arrived before the page finished loading.
    private var waiting: [String] = []
    private static let originKey = "chatWindowTopLeft"
    /// The chat window's size as it was left, without the 8 pt ring for its glow (the page starts at Steam's 740×650).
    private static let sizeKey = "chatWindowSize"
    private static var savedSize: String {
        guard let s = UserDefaults.standard.array(forKey: sizeKey) as? [Double], s.count == 2, s.allSatisfy({ $0 >= 1 }) else { return "null" }
        return "[\(Int(s[0])), \(Int(s[1]))]"
    }

    private init(_ role: Role, friend: String? = nil) {
        self.role = role
        self.friend = friend
        panel = Panel(contentRect: NSRect(x: 0, y: 0, width: 380, height: 140),
                      styleMask: role == .notices ? [.borderless, .nonactivatingPanel] : [.borderless],
                      backing: .buffered, defer: true)
        let config = WKWebViewConfiguration()
        // Message sounds play without a click on the page first.
        config.mediaTypesRequiringUserActionForPlayback = []
        config.lockInspector()
        let ucc = WKUserContentController()
        ucc.addUserScript(WKUserScript(source: "window.__MESSAGES_ROLE__ = '\(role.rawValue)'; window.__MESSAGES_FRIEND__ = \(Self.literal(friend)); window.__CHAT_SIZE__ = \(Self.savedSize);",
                                       injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController = ucc
        webView = FirstClickWebView(frame: NSRect(x: 0, y: 0, width: 380, height: 140), configuration: config)
        webView.lockInspector()
        super.init()
        ThemeStore.shared.attach(webView)
        ucc.add(WeakMessageHandler(self), name: "messages")
        ucc.addScriptMessageHandler(CloudBridge(), contentWorld: .page, name: "cloud")
        webView.setValue(false, forKey: "drawsBackground")
        webView.navigationDelegate = self
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        if role == .notices {
            // Above everything, on every space; clicking it doesn't take the keyboard from a terminal unless it's
            // the reply field.
            panel.level = .floating
            panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
            panel.becomesKeyOnlyIfNeeded = true
        } else {
            // A window among the others, like a chat terminal.
            panel.level = .normal
            panel.collectionBehavior = [.fullScreenAuxiliary]
            panel.delegate = self
            // The see-through ring around the box takes the mouse too: it's where the window is made larger or smaller.
            panel.ignoresMouseEvents = false
            Self.watchScreens()
            // Whether the chat is really on screen (a friend's nudge works only then; messages.js tells the API): hidden, minimized with
            // the dashboard, on another Space, covered, or the app hidden. The notices page is told with `showing`.
            NotificationCenter.default.addObserver(forName: NSWindow.didChangeOcclusionStateNotification, object: panel, queue: .main) { _ in
                MainActor.assumeIsolated { Self.tellShowing() }
            }
            // (The keyboard focus no longer decides: a chat on screen shakes without it. Telling again on a focus change is harmless.)
            for name in [NSWindow.didBecomeKeyNotification, NSWindow.didResignKeyNotification] {
                NotificationCenter.default.addObserver(forName: name, object: panel, queue: .main) { _ in
                    MainActor.assumeIsolated { Self.tellShowing() }
                }
            }
            for name in [NSApplication.didHideNotification, NSApplication.didUnhideNotification] {
                NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
                    MainActor.assumeIsolated { Self.tellShowing() }
                }
            }
        }
        let root = NSView(frame: webView.frame)
        glass.material = .hudWindow
        glass.blendingMode = .behindWindow
        glass.state = .active
        glass.maskImage = Self.roundedMask(radius: 10)
        glass.frame = root.bounds.insetBy(dx: 8, dy: 8)
        glass.autoresizingMask = [.width, .height]
        glass.alphaValue = 0
        webView.autoresizingMask = [.width, .height]
        root.addSubview(glass)
        root.addSubview(webView)
        panel.contentView = root
        let dir = RadarView.webDirectory()
        WebIntegrity.check()
        webView.loadFileURL(dir.appendingPathComponent("messages.html"), allowingReadAccessTo: dir)
        if role == .notices {
            // The level-up waits for the app to be in front.
            for name in [NSApplication.didBecomeActiveNotification, NSApplication.didResignActiveNotification] {
                NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                    MainActor.assumeIsolated { self?.tellFocus() }
                }
            }
        }
    }

    /// A rounded rectangle that stretches: the frost's corners, the box's 10 px radius.
    private static func roundedMask(radius r: CGFloat) -> NSImage {
        let image = NSImage(size: NSSize(width: r * 2 + 1, height: r * 2 + 1), flipped: false) { rect in
            NSColor.black.setFill()
            NSBezierPath(roundedRect: rect, xRadius: r, yRadius: r).fill()
            return true
        }
        image.capInsets = NSEdgeInsets(top: r, left: r, bottom: r, right: r)
        image.resizingMode = .stretch
        return image
    }

    /// The frost in under a box that shows, out with one that leaves; none under the level-up takeover.
    private func frost(_ on: Bool, duration: TimeInterval = 0.3) {
        NSAnimationContext.runAnimationGroup { ctx in
            ctx.duration = duration
            glass.animator().alphaValue = on ? 0.97 : 0
        }
    }

    private func tellFocus() {
        run("window.__messages && __messages.focus && __messages.focus(\(NSApp.isActive))")
    }

    /// A key after the takeover's lock: it ends now.
    func skipTakeover() {
        run("window.__messages && __messages.skip && __messages.skip()")
    }

    /// The bell's "Replay animation" (inbox.js): a badge's reveal again, the same takeover; nothing awarded or marked seen.
    func replayBadge(id: String, tier: Int) {
        run("window.__messages && __messages.reveal && __messages.reveal(\(Self.literal(id)), \(tier))")
    }

    /// A live event from the API (JSON text).
    func push(_ json: String) {
        run("window.__messages && __messages.event(\(json))")
    }

    /// A newer version of the app is out.
    func announce(update: Release) {
        guard let data = try? JSONSerialization.data(withJSONObject: ["version": update.version, "build": update.build]),
              let json = String(data: data, encoding: .utf8) else { return }
        run("window.__messages && __messages.update && __messages.update(\(json))")
    }

    /// The app updated itself since it last ran: a note in the corner, so a restart while the user was away isn't a mystery.
    /// It stays until closed, with the version's top changes (its build finds its notes, whatsnew.js).
    func announce(updated version: String, build: Int) {
        run("window.__messages && __messages.updated && __messages.updated(\(Self.literal(version)), \(build))")
    }

    /// Processes left burning a core where nobody sees them (Runaways): the alarm in the middle of the screen.
    func runaways(_ json: String) {
        run("window.__messages && __messages.runaways && __messages.runaways(\(json))")
    }

    /// A chat waiting for the user while the app is behind (WaitNotifier): sid, title, folder and what it waits for.
    /// It stays in the corner until `waitOver`.
    func wait(_ notice: [String: String]) {
        guard let data = try? JSONSerialization.data(withJSONObject: notice), let json = String(data: data, encoding: .utf8) else { return }
        run("window.__messages && __messages.wait && __messages.wait(\(json))")
    }

    /// That chat moved on (answered, or the app came to the front): its notice goes.
    func waitOver(_ sid: String) {
        run("window.__messages && __messages.waitOver && __messages.waitOver(\(Self.literal(sid)))")
    }

    /// Two chats writing the same file (files.heat's collision, from the dashboard page): the file, its path and the
    /// chats. It stays in the corner, as a chat that needs you, until `clashOver`.
    func clash(_ notice: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: notice), let json = String(data: data, encoding: .utf8) else { return }
        run("window.__messages && __messages.clash && __messages.clash(\(json))")
    }

    func clashOver(_ key: String) {
        run("window.__messages && __messages.clashOver && __messages.clashOver(\(Self.literal(key)))")
    }

    /// A forced update restarts the app at `at` even though chats run outside their detached sessions, which close then
    /// (Cloud.maybeRestart): the notice says when, and stays until it's put away or the restart comes. Its "restart now"
    /// installs at once, through the quit's own question about running chats.
    func restart(version: String, at: Date) {
        let notice: [String: Any] = ["version": version, "at": at.timeIntervalSince1970 * 1000]
        guard let data = try? JSONSerialization.data(withJSONObject: notice), let json = String(data: data, encoding: .utf8) else { return }
        run("window.__messages && __messages.restart && __messages.restart(\(json))")
    }

    /// That restart isn't coming any more (the build is no longer forced, or a newer one took its place): its notice goes.
    func restartOver() {
        run("window.__messages && __messages.restartOver && __messages.restartOver()")
    }

    /// A friend's spaceship attack (attack.js): the dashboard says which banner (`kind`: lock, lost, hit or danger; a lock names nobody) and, for DANGER, who fired, when it shows (ms from now)
    /// and whether it sounds the alarm. `show` starts the ship's whole show on the screen (attack-screen.js: `name` is who fired,
    /// shown at the blast); the page then asks for the whole screen (place "attack", placeNotice). It shows here, over whatever
    /// is in front, every click passing through.
    func attack(_ msg: [String: Any]) {
        let banner: [String: Any] = ["name": String((msg["name"] as? String ?? "").prefix(40)),
                                     "kind": ["lock", "lost", "hit", "show"].contains(msg["kind"] as? String ?? "") ? (msg["kind"] as? String ?? "danger") : "danger",
                                     "delay": min(max((msg["delay"] as? NSNumber)?.doubleValue ?? 0, 0), 5000),
                                     "sound": msg["sound"] as? Bool == true,
                                     // The ✕ HIT plate's picture (attack.js only uses an http(s) URL).
                                     "avatar": String((msg["avatar"] as? String ?? "").prefix(2048)),
                                     // DANGER with the ship's taunt under it (its words are attack.js's own, never sent).
                                     "taunt": msg["taunt"] as? Bool == true,
                                     // The one who fired is on the team: DANGER draws the root# plate (the API's `admin: true`).
                                     "admin": msg["admin"] as? Bool == true]
        guard let data = try? JSONSerialization.data(withJSONObject: banner), let json = String(data: data, encoding: .utf8) else { return }
        run("window.Attack && Attack.banner && Attack.banner(\(json))")
    }

    /// The dashboard's 🚀 button for a friend changed (locking on, in flight, idle): the card in the corner and every chat page
    /// draw their Fire back from it (attack.js). `msg`: id, state ("locking", "flight", "idle") and, for a flight, `until` (ms).
    static func attackBtn(_ msg: [String: Any]) {
        guard let id = msg["id"] as? String, !id.isEmpty, id.count <= 64,
              let state = msg["state"] as? String, ["locking", "flight", "idle"].contains(state) else { return }
        let body: [String: Any] = ["id": id, "state": state, "until": (msg["until"] as? NSNumber)?.doubleValue ?? 0]
        guard let data = try? JSONSerialization.data(withJSONObject: body), let json = String(data: data, encoding: .utf8) else { return }
        let js = "window.__messages && __messages.attackBtn && __messages.attackBtn(\(json))"
        notices.run(js)
        chats.forEach { $0.run(js) }
    }

    /// Your XP as the last heartbeat or live event had it: a new level plays the fanfare (once, the page keeps count).
    func xp(_ x: Cloud.XP) {
        guard let data = try? JSONEncoder().encode(x), let json = String(data: data, encoding: .utf8) else { return }
        run("window.__messages && __messages.xp && __messages.xp(\(json))")
    }

    /// ⌘W in a friend's chat: it closes the way its × does. False when no chat is in front.
    static func closeKeyChat() -> Bool {
        guard let chat = chats.first(where: { $0.panel.isKeyWindow }) else { return false }
        chat.run("window.__messages && __messages.close && __messages.close()")
        return true
    }

    /// The chat window made ahead of time, hidden, so the first chat opened doesn't wait for a web view, its page and
    /// the friends list to load.
    static func warmChat() {
        guard chatPanel == nil else { return }
        let p = MessagePanel(.chat)
        chatPanel = p
        p.run("window.__messages && __messages.warm && __messages.warm()")
    }

    /// Opens the conversation with a friend in the chat window: their tab to the front, a new tab, or the window itself.
    static func openChat(friend id: String) {
        guard !id.isEmpty else { return }
        let p = chatPanel ?? MessagePanel(.chat)
        chatPanel = p
        p.run("window.__messages && __messages.open(\(literal(id)))")
    }

    /// A live event for every open conversation.
    static func pushToChats(_ json: String) {
        for p in chats { p.push(json) }
    }

    /// ⌘V, ⌘C, ⌘X and ⌘A in a message panel (AppDelegate's key monitor): the page edits, Swift does the clipboard.
    /// These panels sit outside the menu's usual path (the notices don't even bring the app forward), so the keys did
    /// nothing in them.
    static func editKey(_ event: NSEvent) -> Bool {
        guard event.modifierFlags.intersection([.command, .control, .option, .shift]) == .command,
              let key = event.charactersIgnoringModifiers?.lowercased(), ["c", "x", "v", "a"].contains(key),
              let p = ([notices] + chats).first(where: { $0.panel === event.window }) else { return false }
        switch key {
        case "v":
            if let text = NSPasteboard.general.string(forType: .string) {
                p.run("window.__messages && __messages.paste && __messages.paste(\(literal(text)))")
            }
        case "a":
            p.run("window.__messages && __messages.selectAll && __messages.selectAll()")
        default:
            p.webView.evaluateJavaScript("window.__messages && __messages.copy ? __messages.copy(\(key == "x")) : ''") { value, _ in
                guard let text = value as? String, !text.isEmpty else { return }
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(text, forType: .string)
            }
        }
        return true
    }

    /// A chat goes among the terminals pinned above the dashboard (a child window of it, like them), so the one clicked
    /// last is on top; without a visible dashboard it's a window of its own.
    private func pin() {
        guard role == .chat, let d = Self.dashboard, d.isVisible, panel.parent !== d else { return }
        panel.setFrame(Self.whole(panel.frame), display: true)
        d.addChildWindow(panel, ordered: .above)
    }

    /// The display chats belong on: the dashboard's while it's on screen (they're pinned to it, and a full-screen
    /// dashboard's space shows nothing of a chat sitting on another display), else the one in use.
    static func home() -> NSScreen {
        if let d = dashboard, d.isVisible, let s = d.screen { return s }
        return NSScreen.main ?? NSScreen.screens[0]
    }

    /// A chat's frame moved onto that display, all of it (cut to fit only where the display is smaller).
    private static func whole(_ frame: NSRect) -> NSRect {
        let v = home().visibleFrame
        var r = frame
        r.size.width = min(r.width, v.width)
        r.size.height = min(r.height, v.height)
        r.origin.x = min(max(r.minX, v.minX), v.maxX - r.width)
        r.origin.y = min(max(r.minY, v.minY), v.maxY - r.height)
        return r
    }

    /// A display plugged in, out or moved, the dashboard onto another display or in or out of full screen: the chats
    /// on screen follow, whole.
    private static var watchingScreens = false
    private static func watchScreens() {
        guard !watchingScreens else { return }
        watchingScreens = true
        for name in [NSApplication.didChangeScreenParametersNotification, NSWindow.didChangeScreenNotification,
                     NSWindow.didEnterFullScreenNotification, NSWindow.didExitFullScreenNotification] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { note in
                let displays = note.name == NSApplication.didChangeScreenParametersNotification
                let window = note.object as? NSWindow
                MainActor.assumeIsolated {
                    guard displays || (window != nil && window === dashboard) else { return }
                    for p in chats where p.panel.isVisible { p.panel.setFrame(whole(p.panel.frame), display: true) }
                }
            }
        }
    }

    /// The dashboard came to the front: chats opened while it was away pin above it too, so a click on it doesn't bury
    /// them.
    static func pinAll() {
        for p in chats where p.panel.isVisible { p.pin() }
    }

    /// Clicked: on top of the other windows pinned above the dashboard (AppKit doesn't reorder children on a click).
    func windowDidBecomeKey(_ notification: Notification) {
        guard role == .chat, let parent = panel.parent, parent.childWindows?.last !== panel else { return }
        parent.removeChildWindow(panel)
        parent.addChildWindow(panel, ordered: .above)
    }

    /// A menu opened on the dashboard (friends, settings, an update): the chats on screen step out of its way and come
    /// back when it closes, like the terminals.
    static func stepAside(_ aside: Bool) {
        for p in chats {
            if aside, p.panel.isVisible {
                p.steppedAside = true
                WindowShake.stop(p.panel)
                p.panel.parent?.removeChildWindow(p.panel)
                p.panel.orderOut(nil)
            } else if !aside, p.steppedAside {
                p.steppedAside = false
                p.pin()
                p.panel.orderFront(nil)
            }
        }
    }

    /// The chat window closed: it's only hidden. Its page, the friends list and the conversations already loaded stay
    /// (live events keep them current), so the next open just shows it.
    private func closed() {
        guard role == .chat, Self.chatPanel === self else { return }
        WindowShake.stop(panel)
        Self.front = nil
        guard !Self.showing.isEmpty else { return }
        Self.showing = []
        Self.tellShowing()
    }

    /// Whether the chat window is really on screen: shown, any pixel of it visible (not minimized, on another Space or covered)
    /// and the app not hidden.
    private static var chatSeen: Bool {
        guard let p = chatPanel?.panel else { return false }
        return p.isVisible && p.occlusionState.contains(.visible) && !NSApp.isHidden
    }

    /// The friend whose tab is in front while the chat window is on screen (chatSeen; no keyboard focus needed), else nil.
    /// (The nudge goes by `showing` and chatSeen on the Mac: messages.js tells the API which chats are open, `nudge-chat`.)
    private static var chatFocused: String? {
        guard chatSeen else { return nil }
        return front
    }

    private static func tellShowing() {
        guard let data = try? JSONSerialization.data(withJSONObject: Array(showing)), let json = String(data: data, encoding: .utf8) else { return }
        notices.run("window.__messages && __messages.showing(\(json), \(chatSeen), \(literal(chatFocused)))")
    }

    private static func literal(_ value: String?) -> String {
        guard let value, let data = try? JSONSerialization.data(withJSONObject: [value]),
              let array = String(data: data, encoding: .utf8) else { return "null" }
        return String(array.dropFirst().dropLast())
    }

    private func run(_ js: String) {
        guard ready else {
            waiting.append(js)
            return
        }
        webView.evaluateJavaScript(js + "; true") { _, error in
            if let error { NSLog("messages page: %@", String(describing: error)) }
        }
    }

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        let number = { (key: String) in (body[key] as? NSNumber)?.doubleValue ?? 0 }
        switch type {
        case "ready":
            ready = true
            let scripts = waiting
            waiting = []
            scripts.forEach(run)
            if role == .notices {
                tellFocus()
                // Your XP as it stands, not only when it changes: a day already past five hours lights up at launch.
                if let x = Cloud.shared.state.xp { xp(x) }
            }
        case "layout":
            if role == .chat { WindowShake.stop(panel) }
            let size = CGSize(width: number("w"), height: number("h"))
            guard size.width >= 1, size.height >= 1 else {
                if role == .notices {
                    Self.noticesHoldScreen = false
                    endTakeover()
                    attackGuard?.cancel()
                    attackGuard = nil
                }
                glass.alphaValue = 0
                panel.ignoresMouseEvents = false
                panel.parent?.removeChildWindow(panel)
                panel.orderOut(nil)
                return closed()
            }
            if role == .chat, body["live"] as? Bool == true, panel.isVisible {
                // An edge being dragged: one frame change per screen refresh and nothing else (no glass fade, no
                // re-pin, no forced redraw); the left/top edges move the corner in the same call.
                let f = panel.frame
                let top = f.maxY - number("dy"), left = f.minX + number("dx")
                panel.setFrame(Self.whole(NSRect(x: left, y: top - size.height, width: size.width, height: size.height)), display: false)
                return
            }
            let place = role == .notices ? body["place"] as? String : nil
            let wide = place == "screen" || place == "fire" || place == "attack"
            frost(!wide, duration: wide ? 0 : 0.3)
            role == .notices ? placeNotice(size, place: place) : placeChat(size, focus: body["focus"] as? Bool == true)
        case "leaving":
            // The box plays its way out: the frost goes with it.
            frost(false, duration: 0.18)
        case "shake":
            // A nudge (nudge.ts, messages.js): the chat window's own frame moves for 1.4 s, the frost and the page with it. Only
            // when it is on screen and nothing holds the screen, no button is down and Reduce Motion is off; never a focus or a raise.
            // A friend's (`key`) needs no keyboard focus: the chat on screen with their tab in front is enough.
            guard role == .chat, panel.isVisible, panel.occlusionState.contains(.visible), !NSApp.isHidden, !Self.noticesHoldScreen,
                  NSEvent.pressedMouseButtons == 0, number("amp") > 0 else { return }
            WindowShake.run(panel, amp: min(number("amp"), 1))
        case "drag":
            guard role == .chat else { return }
            WindowShake.stop(panel)
            var origin = panel.frame.origin
            origin.x += number("dx")
            origin.y -= number("dy")
            panel.setFrameOrigin(origin)
        case "dragEnd":
            guard role == .chat else { return }
            WindowShake.stop(panel)
            panel.setFrame(Self.whole(panel.frame), display: true)
            UserDefaults.standard.set([panel.frame.minX, panel.frame.maxY], forKey: Self.originKey)
            // Its size too, after the page made it larger or smaller from an edge (the same message ends that).
            UserDefaults.standard.set([panel.frame.width - 16, panel.frame.height - 16], forKey: Self.sizeKey)
        case "openUpdate":
            Self.onOpenUpdate?()
        case "openWhatsNew":
            Self.onOpenWhatsNew?()
        case "openProfile":
            Self.onOpenProfile?()
        case "openShared":
            guard let id = body["id"] as? String, !id.isEmpty, id.count <= 64 else { return }
            Self.onOpenShared?(id)
        // A shared env's invite in the corner notice: the app answers the API and shows where the files go (EnvSync.invite).
        case "envInvite":
            if let id = body["id"] as? String, let act = body["act"] as? String, ["open", "decline"].contains(act) { EnvSync.shared.invite(id, act) }
        case "openNotifications":
            Self.onOpenNotifications?()
        case "openComments":
            Self.onOpenComments?()
        case "openDanger":
            Self.onOpenDanger?()
        case "endRunaway":
            Self.onEndRunaway?(Int32(number("pid")), number("started"))
        case "openWait":
            guard let sid = body["sid"] as? String, !sid.isEmpty else { return }
            Self.onOpenWait?(sid)
        case "openClash":
            Self.onOpenClash?()
        case "attackFire", "attackCancel":
            // Fire back (or its Cancel) from the who-fired-at-me card or a chat: the dashboard fires.
            guard let id = body["id"] as? String, !id.isEmpty, id.count <= 64 else { return }
            if type == "attackFire" { Self.onAttackFire?(id) } else { Self.onAttackCancel?(id) }
        case "restartNow":
            // The forced update's notice: "restart now" is "update now" (the quit still asks about running chats).
            guard role == .notices else { return }
            Cloud.shared.installUpdate()
        case "lock":
            // Never longer than 4 s, whatever the page asks.
            Self.keysLockedUntil = ProcessInfo.processInfo.systemUptime + min(max(number("ms"), 0), 4000) / 1000
        case "showing":
            // The friends whose tabs are open in the chat window (or no one anymore): no pop-ups for them.
            guard role == .chat else { return }
            // `id`: the one in front (the nudge's focus rule).
            Self.front = (body["id"] as? String).flatMap { $0.isEmpty ? nil : $0 }
            if let ids = body["ids"] as? [String] {
                Self.showing = Set(ids)
            } else if let friend {
                if body["id"] as? String == friend { Self.showing.insert(friend) } else { Self.showing.remove(friend) }
            }
            Self.tellShowing()
        case "openFriend":
            // A friend's picture or name in the chat: their card in the friends view.
            guard role == .chat, let id = body["id"] as? String, !id.isEmpty else { return }
            Self.onOpenFriend?(id)
        case "openChat":
            // Another friend's chat, from this one: a panel of its own.
            Self.openChat(friend: body["id"] as? String ?? "")
        case "copyText":
            // A code block's Copy, or Copy text on a message.
            guard let text = body["text"] as? String, !text.isEmpty else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
        case "log":
            NSLog("messages page: %@", String(describing: body["msg"] ?? ""))
        default:
            break
        }
    }

    /// Bottom-right corner of the screen the user is on, clear of the Dock and the menu bar. The level-up takeover has
    /// that whole screen instead, above the menu bar and the Dock, and takes the clicks while it plays; the flames of a
    /// day past five hours have it short of the menu bar and the Dock, letting every click through to the windows.
    private func placeNotice(_ size: CGSize, place: String?) {
        let s = NSScreen.main ?? NSScreen.screens[0]
        Self.noticesHoldScreen = place == "screen" || place == "fire" || place == "center" || place == "attack"
        panel.ignoresMouseEvents = place == "fire" || place == "attack"
        if place != "attack" { attackGuard?.cancel(); attackGuard = nil }
        if place == "screen" {
            panel.level = .screenSaver
            panel.setFrame(s.frame, display: true)
            Self.takeoverOn = true
            NSLog("Orbiterm: level-up takeover on %@", NSStringFromRect(s.frame))
            takeoverGuard?.cancel()
            let work = DispatchWorkItem { [weak self] in
                MainActor.assumeIsolated {
                    self?.endTakeover()
                    self?.panel.orderOut(nil)
                }
            }
            takeoverGuard = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 16, execute: work)
        } else if place == "attack" {
            // A friend's spaceship attack (attack-screen.js): the whole screen, the menu bar and the Dock too, above them and over
            // a full-screen app (the panel joins every Space and is a full-screen auxiliary), every click going through, never key or
            // main. A guard takes it down if the page never lets go of it.
            endTakeover()
            panel.level = .screenSaver
            panel.setFrame(s.frame, display: true)
            if attackGuard == nil {
                let work = DispatchWorkItem { [weak self] in
                    MainActor.assumeIsolated {
                        guard let self else { return }
                        self.attackGuard = nil
                        Self.noticesHoldScreen = false
                        self.endTakeover()
                        self.panel.ignoresMouseEvents = false
                        self.panel.orderOut(nil)
                    }
                }
                attackGuard = work
                DispatchQueue.main.asyncAfter(deadline: .now() + 26, execute: work)
            }
        } else if place == "fire" {
            endTakeover()
            panel.setFrame(s.visibleFrame, display: true)
        } else if place == "center" {
            // The danger alarm: the middle of the screen, clicks going to it alone.
            endTakeover()
            let v = s.visibleFrame
            panel.setFrame(NSRect(x: v.midX - size.width / 2, y: v.midY - size.height / 2, width: size.width, height: size.height), display: true)
        } else {
            endTakeover()
            let v = s.visibleFrame
            panel.setFrame(NSRect(x: v.maxX - size.width - 12, y: v.minY + 12, width: size.width, height: size.height), display: true)
        }
        if !panel.isVisible { panel.orderFrontRegardless() }
    }

    /// The panel back to a notice's: its level, keys free.
    private func endTakeover() {
        takeoverGuard?.cancel()
        takeoverGuard = nil
        panel.level = .floating
        Self.keysLockedUntil = 0
        Self.takeoverOn = false
    }

    /// Where it was left (if that's on the display it belongs on), else the middle of that display; a chat opened while
    /// others are on screen cascades from the frontmost one. Resizing keeps the top-left corner. All of it always on
    /// that display: with several displays it opened where it was left on another one, out of sight behind a
    /// full-screen dashboard, or grew past the bottom of the screen.
    private func placeChat(_ size: CGSize, focus: Bool) {
        var topLeft: NSPoint
        let others = Self.chats.filter { $0 !== self && $0.panel.isVisible }.map(\.panel)
        if panel.isVisible {
            topLeft = NSPoint(x: panel.frame.minX, y: panel.frame.maxY)
        } else if let front = NSApp.orderedWindows.first(where: { w in others.contains { $0 === w } }) {
            topLeft = NSPoint(x: front.frame.minX + 34, y: front.frame.maxY - 34)
        } else if let saved = UserDefaults.standard.array(forKey: Self.originKey) as? [Double], saved.count == 2,
                  Self.home().visibleFrame.insetBy(dx: -40, dy: -40).contains(NSPoint(x: saved[0] + 40, y: saved[1] - 20)) {
            topLeft = NSPoint(x: saved[0], y: saved[1])
        } else {
            let v = Self.home().visibleFrame
            topLeft = NSPoint(x: v.midX - size.width / 2, y: v.midY + size.height / 2)
        }
        panel.setFrame(Self.whole(NSRect(x: topLeft.x, y: topLeft.y - size.height, width: size.width, height: size.height)), display: true)
        // While the dashboard has a menu open, a chat opened from elsewhere waits for it to close.
        if Self.chats.contains(where: { $0.steppedAside }) {
            steppedAside = true
            return
        }
        pin()
        if focus {
            NSApp.activate(ignoringOtherApps: true)
            panel.makeKeyAndOrderFront(nil)
        } else if !panel.isVisible {
            panel.orderFront(nil)
        }
    }

    /// The panel stays on its own page: a link in a message opens in the browser (PagePolicy).
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(PagePolicy.decide(action))
    }

    /// The page's process died: load it again (it reports "ready" and asks for the conversations anew).
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ready = false
        if role == .notices {
            // A takeover or a spaceship attack's overlay it was playing ends with it: the panel back to a notice's.
            endTakeover()
            attackGuard?.cancel()
            attackGuard = nil
            Self.noticesHoldScreen = false
            panel.ignoresMouseEvents = false
            panel.orderOut(nil)
        }
        webView.reload()
    }
}

/// The nudge's shake of a window (nudge.ts, messages.js; the same on Windows, main.js shakeWin): one jolt, two-dimensional and dying
/// out so it reads as a buzz, not as the Mac's side-to-side "wrong password" shake. 22 legs (strong first, then settling), ease-in-out, 1400 ms (MSN), the offsets of
/// messages.css `ndg-jolt` (x right, y down), times `amp` (1 = the chat window, .5 the sender's own, the dashboard 1), rounded to
/// whole points, driven at about 120 Hz in the common run-loop modes (so it runs during menu tracking). The start origin is taken
/// once and put back exactly at the end (or on `stop`); a window being dragged, resized, full screen or zoomed, or one that went off
/// screen, ends it at once. Child windows move with their parent, as any move. The position is never saved by it. Reduce Motion
/// (the system's setting): nothing moves.
@MainActor
final class WindowShake {
    private static var running: [ObjectIdentifier: WindowShake] = [:]
    private static let stops: [(t: Double, x: Double, y: Double)] = [
        (0, 0, 0), (45, 7.7, -4.8), (92, -7.3, -3.7), (140, 7, 4.4), (191, -6.6, 2.5), (243, 6.2, -3.1), (298, -5.9, -2.2), (355, 5.5, 1.4), (414, -5.1, 1.3), (475, 4.7, -2.9), (538, -4.3, -2.1), (605, 3.8, 2.4), (673, -3.4, 1.3), (745, 3, -1.5), (819, -2.5, -1), (896, 2.1, 0.5), (977, -1.7, 0.4), (1060, 1.3, -0.8), (1147, -0.9, -0.4), (1237, 0.5, 0.3), (1330, -0.2, 0.1), (1400, 0, 0),
    ]
    private weak var window: NSWindow?
    /// Its key in `running`, kept apart from the window: a window that went away mid-shake still leaves the table.
    private let key: ObjectIdentifier
    private let start: NSPoint
    private let amp: Double
    private let began = ProcessInfo.processInfo.systemUptime
    private var timer: Timer?
    /// The frame as the shake last left it: any other change (the dashboard it rides moving, a display gone, a tile) ends it.
    private var last: NSRect?

    private init(_ window: NSWindow, amp: Double) {
        self.window = window
        key = ObjectIdentifier(window)
        start = window.frame.origin
        self.amp = amp
    }

    /// Zoomed by the user (the green button, a double-click on the title bar). AppKit's `isZoomed` is always true for a window
    /// that can't be resized (no zoom button): the chat window, borderless, never shook because of it. Only a resizable one counts.
    private static func zoomed(_ w: NSWindow) -> Bool {
        w.styleMask.contains(.resizable) && w.isZoomed
    }

    /// Starts one (none while one runs on that window, or with Reduce Motion on).
    static func run(_ window: NSWindow, amp: Double) {
        guard amp > 0, running[ObjectIdentifier(window)] == nil, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
              !window.styleMask.contains(.fullScreen), !zoomed(window), !window.inLiveResize else { return }
        let shake = WindowShake(window, amp: amp)
        running[ObjectIdentifier(window)] = shake
        let timer = Timer(timeInterval: 1.0 / 120.0, repeats: true) { [weak shake] _ in
            MainActor.assumeIsolated { shake?.step() }
        }
        RunLoop.main.add(timer, forMode: .common)
        shake.timer = timer
    }

    /// Ends the shake on that window now, the frame back where it started.
    static func stop(_ window: NSWindow) {
        running[ObjectIdentifier(window)]?.finish()
    }

    private func step() {
        guard let w = window else { return finish() }
        let t = (ProcessInfo.processInfo.systemUptime - began) * 1000
        guard t < 1400, w.isVisible, !w.isMiniaturized, !w.styleMask.contains(.fullScreen), !Self.zoomed(w), !w.inLiveResize,
              NSEvent.pressedMouseButtons == 0, !MessagePanel.noticesHoldScreen, last == nil || w.frame == last else { return finish() }
        var i = 1
        while i < Self.stops.count - 1, Self.stops[i].t < t { i += 1 }
        let a = Self.stops[i - 1], b = Self.stops[i]
        let k = (1 - cos(Double.pi * min(max((t - a.t) / (b.t - a.t), 0), 1))) / 2
        let dx = ((a.x + (b.x - a.x) * k) * amp).rounded(), dy = ((a.y + (b.y - a.y) * k) * amp).rounded()
        // AppKit's y points up.
        w.setFrameOrigin(NSPoint(x: start.x + dx, y: start.y - dy))
        last = w.frame
    }

    private func finish() {
        timer?.invalidate()
        timer = nil
        if Self.running[key] === self { Self.running[key] = nil }
        // Back to the exact start, unless it went full screen or was zoomed meanwhile: that frame is AppKit's now, never moved.
        // Moved or resized by something else meanwhile: that change stays, only the shake's own offset goes.
        guard let w = window, !w.styleMask.contains(.fullScreen), !Self.zoomed(w) else { return }
        guard let last, w.frame != last else { return w.setFrameOrigin(start) }
        w.setFrameOrigin(NSPoint(x: w.frame.minX - (last.minX - start.x), y: w.frame.minY - (last.minY - start.y)))
    }
}

extension MessagePanel {
    /// A language change: the notices panel and the chat window load their pages again, with the new language's dictionaries.
    static func reloadAll() {
        for panel in [notices] + chats {
            panel.ready = false
            panel.webView.reloadFromOrigin()
        }
    }
}
