import Foundation
import IOKit

/// The app's live line to the API for friends and messages: one WebSocket the API pushes events into (a message,
/// a friend request, a friend coming online). It opens once this Mac is signed in and reopens on its own after a
/// drop, at once when the network comes back. Each event goes, as the API sent it, to the dashboard page and the
/// message panel.
@MainActor
final class Social {
    static let shared = Social()
    var onEvent: ((String) -> Void)?

    private var task: URLSessionWebSocketTask?
    /// The line's last `hello`, for a page that loaded again (⌘R): its modules load their data on it, and the line stays open.
    private(set) var lastHello: String?
    private var opening = false
    private var delay: TimeInterval = 2
    private var retry: DispatchWorkItem?
    private var pinger: Timer?
    private var signedIn = false
    private var away = false
    private var awayTimer: Timer?
    /// Set when this Mac goes to sleep, and held after it wakes until input comes after the wake: a wake at night (the
    /// network, Power Nap) is nobody at the keyboard, and the idle time may not count the sleep, so it can read a few minutes.
    private var asleep = false
    /// When it woke up for its user (didWake; a dark wake doesn't say), to tell input since then.
    private var wokeAt: Date?
    /// No input for this long reads as away from the keyboard.
    static let awayAfter: Double = 300

    /// Cloud's state changed: keep the line open while signed in and the API answers. Not before there's a name: a token
    /// from the welcome screen (Cloud.begin) reaches no friends or messages yet.
    func sync(_ s: Cloud.State) {
        signedIn = s.registered == true && s.hackerName != nil
        if signedIn, s.reachable { open() }
        if !signedIn { close() }
    }

    private func deliver(_ json: String) {
        onEvent?(json)
        // The line (re)connected: the messages sealed end to end before, opened if this Mac still has their keys.
        if ((try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any])?["type"] as? String == "hello" {
            lastHello = json
            Unseal.run()
        }
    }

    /// The network came back or the Mac woke up: a line opened before may be dead without anyone noticing (no
    /// error comes until something is sent), so start a fresh one now instead of waiting out a backoff.
    func kick() {
        MainWindowController.shared?.notesNetBack()
        EnvSync.shared.kick()
        delay = 2
        if let t = task {
            task = nil
            lastHello = nil
            pinger?.invalidate()
            pinger = nil
            t.cancel(with: .goingAway, reason: nil)
        }
        open()
    }

    private func open() {
        guard signedIn, task == nil, !opening else { return }
        opening = true
        retry?.cancel()
        Task {
            defer { opening = false }
            guard let ticket = await Cloud.shared.liveTicket() else { return later() }
            let t = URLSession.shared.webSocketTask(with: AccessKey.request(Cloud.shared.liveURL(ticket: ticket)))
            task = t
            t.resume()
            receive(t)
            ping(t)
            watchInput()
            // Measured now, not the last word: it may be from before a sleep.
            checkAway(always: true)
        }
    }

    /// This Mac is going to sleep: away at once, and until input comes after it wakes.
    func sleeping() {
        asleep = true
        wokeAt = nil
        away = true
        tellAway(Self.idleSeconds())
    }

    /// This Mac woke up for its user: a fresh line (kick), still away until input comes.
    func woke() {
        if asleep { wokeAt = Date() }
        kick()
    }

    /// A live event as the pages may have it: they run it as code (radar.push, __messages.event), so only JSON goes on,
    /// as JSONSerialization writes it, and a line that isn't JSON (broken, or not the API's) is dropped.
    static func pageJSON(_ text: String) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: Data(text.utf8), options: .fragmentsAllowed),
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.fragmentsAllowed, .withoutEscapingSlashes])
        else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func receive(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] result in
            Task { @MainActor in
                guard let self, self.task === t else { return }
                switch result {
                case let .success(.string(text)):
                    self.delay = 2
                    if let json = Self.pageJSON(text) { self.deliver(json) }
                    self.receive(t)
                case .success:
                    self.receive(t)
                case .failure:
                    self.drop(t)
                }
            }
        }
    }

    /// The API pings every 25 s; this side checks too, so a line that died silently (sleep, a network switch) is
    /// noticed within half a minute. A dead connection doesn't fail the ping, it just never answers: no pong within
    /// 10 s counts as dead. Each time it also says whether its user is away (the line's `hb=1`): the API lets the line go
    /// when that stops, even if something between answers its pings while this Mac sleeps.
    private func ping(_ t: URLSessionWebSocketTask) {
        pinger?.invalidate()
        let timer = Timer(timeInterval: 25, repeats: true) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.task === t else { return }
                self.tellAway(Self.idleSeconds())
                let answered = Answered()
                t.sendPing { error in
                    answered.flag = true
                    guard error != nil else { return }
                    Task { @MainActor in self.drop(t) }
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in
                    MainActor.assumeIsolated {
                        if !answered.flag { self?.drop(t) }
                    }
                }
            }
        }
        timer.tolerance = 5
        RunLoop.main.add(timer, forMode: .common)
        pinger = timer
    }

    // MARK: away from keyboard

    /// Like Discord's idle: no key, mouse or trackpad input anywhere on this Mac for 5 minutes, or asleep. Friends then
    /// see "AFK" and can't fire at it; any input brings it back, after a sleep within seconds.
    private func watchInput() {
        guard awayTimer == nil else { return }
        let t = Timer(timeInterval: 5, repeats: true) { _ in Task { @MainActor in Social.shared.checkAway() } }
        t.tolerance = 2
        RunLoop.main.add(t, forMode: .common)
        awayTimer = t
    }

    private func checkAway(always: Bool = false) {
        let idle = Self.idleSeconds()
        // Input since the wake: less idle than the time since it (2 s left for the wake's own stir).
        if asleep, let w = wokeAt, idle < Date().timeIntervalSince(w) - 2 { asleep = false }
        let now = asleep || idle > Self.awayAfter
        guard always || now != away else { return }
        away = now
        tellAway(idle)
    }

    /// `why` and `idle` only go to the API's log.
    private func tellAway(_ idle: Double) {
        let why = asleep ? "sleep" : away ? "idle" : "input"
        task?.send(.string(#"{"type":"afk","afk":\#(away),"why":"\#(why)","idle":\#(Int(idle))}"#)) { _ in }
    }

    /// Seconds since the last input on this Mac (IOHIDSystem's HIDIdleTime, in nanoseconds).
    static func idleSeconds() -> Double {
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOHIDSystem"))
        defer { IOObjectRelease(service) }
        guard service != 0,
              let value = IORegistryEntryCreateCFProperty(service, "HIDIdleTime" as CFString, kCFAllocatorDefault, 0)?
                  .takeRetainedValue() as? NSNumber else { return 0 }
        return value.doubleValue / 1_000_000_000
    }

    private func drop(_ t: URLSessionWebSocketTask) {
        guard task === t else { return }
        t.cancel(with: .goingAway, reason: nil)
        task = nil
        lastHello = nil
        pinger?.invalidate()
        pinger = nil
        later()
    }

    private func later() {
        guard signedIn else { return }
        retry?.cancel()
        let work = DispatchWorkItem { Task { @MainActor in Social.shared.open() } }
        retry = work
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
        delay = min(delay * 2, 60)
    }

    /// Set from the ping's completion (any thread), read on the main thread 10 s later.
    private final class Answered: @unchecked Sendable { var flag = false }

    private func close() {
        retry?.cancel()
        pinger?.invalidate()
        pinger = nil
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        lastHello = nil
    }
}
