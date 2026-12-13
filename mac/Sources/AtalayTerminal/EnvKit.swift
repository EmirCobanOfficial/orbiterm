import AppKit
import SwiftUI

// The shared env's look: the kit every screen of it is built from (araştırma/ortak-env/mock: spec.md, and index.html's `.ev-*`
// rules, which these follow value for value). Nothing here knows a screen; the screens only compose.
//
// - Colours are the theme's tokens (ThemeStore), never literals: read `@Environment(\.envPalette)`. Put `.envThemed()` on a
//   screen's root (EnvWindow does it for its windows) and everything under it redraws when the theme changes.
// - Sizes: the mock is in rem. `EnvKit.rem(x)` is x rem in points (16 pt, times the text size setting).
// - Motion: `EnvMotion`, at most 300 ms ease-out for the interface. Under Reduce Motion nothing moves but the spinners.
// - Words: every visible string is in i18n/<lang>/env.json (the kit's own under "kit.").
//
// What there is (mock class → type):
//   window, sheet        EnvWindow.make(title:size:minSize:_:) · .envWindowBackground(.window/.sheet) · .envThemed() · .envSurface(_:)
//   tokens, motion       EnvPalette (envPalette) · EnvKit.rem/upper/initials/tag · EnvMotion · .envAnimation(_:value:) · .envRise/.envRowGone
//   .ev-av .ev-faces     EnvAvatar(person, size:style:badge:) (photo, initials only without one) · EnvFaceStack(people:max:size:) · EnvBotGlyph
//   .ev-pt .ev-orb       EnvProjectTile(letter:variant:size:mode:icon:) · EnvOrbitHeader(letter:variant:seats:width:ember:lit:landing:stamp:empty:)
//   .ev-pill             EnvRoleChip(role:) · EnvStatusPill(kind:text:)
//   .ev-chip .ev-nc      EnvChip(text:icon:mono:dashed:onRemove:removeHelp:) · EnvNameChip(name:shared:) · EnvPath · EnvVarTag · EnvNote
//   .lab .ev-group       EnvSectionHeader(title:count:hot:rule:trailing:) · EnvCard · EnvCardList · EnvHairline · EnvFadeScroll(maxHeight:)
//   .ev-btn              EnvButton(_:icon:kind:size:kbd:action:) · EnvIconButton · EnvButtonStyle(kind, size:iconOnly:active:) · EnvKbd
//                        EnvProgressButton(state: EnvProgress, title:busyTitle:successTitle:failureTitle:…) · EnvSpinner · EnvProgressBar
//   .ev-row .ev-confirm  EnvPersonRow(person:me:pending:role:detail:busy:error:onRetry:actions:trailing:) · EnvAction · EnvMoreButton
//                        .envContextMenu(actions) · EnvInlineConfirm(isPresented:icon:title:message:confirmTitle:tone:busy:error:onConfirm:)
//   .ev-seg .ev-cb …     EnvSegmented(selection:items:small:) · EnvCheckbox · EnvRadio · EnvSearchField · EnvFriendTile · EnvFriendGrid

// MARK: - Basics

enum EnvKit {
    /// `x` rem in points: 16 pt a rem, times the interface's text size (Settings).
    static func rem(_ x: CGFloat) -> CGFloat { x * 16 * CGFloat(ThemeStore.shared.uiScale) }

    /// Orbit Bot, the staging API's test friend (orbiterm-api src/orbitbot.ts): drawn as a robot, never as initials.
    static let botId = "0b17b07b-0b17-4b07-8b17-0b17b07b0b17"
    static func isBot(_ id: String) -> Bool { id == botId }

    /// A hash that stays the same across launches (Swift's `hashValue` doesn't): a person's colours, a project's tile.
    static func hash(_ s: String) -> UInt32 {
        var h: UInt32 = 2_166_136_261
        for b in s.utf8 { h = (h ^ UInt32(b)) &* 16_777_619 }
        return h
    }

    /// "Gojo Satoru" → "GS", "Kerem" → "K"; one letter when `max` is 1.
    static func initials(_ name: String, max: Int = 2) -> String {
        let words = name.split(whereSeparator: { $0.isWhitespace })
        let s = words.prefix(max).compactMap(\.first).map(String.init).joined()
        return upper(s.isEmpty ? "?" : s)
    }

    /// Upper case in the interface's language ("Seni bekleyenler" → "SENİ BEKLEYENLER" in Turkish).
    static func upper(_ s: String) -> String { s.uppercased(with: I18n.locale) }

    /// "#0912".
    static func tag(_ n: Int?) -> String? { n.map { String(format: "#%04d", $0) } }
}

extension EnvMember {
    /// The member as a person, for the avatars, faces and rows.
    var person: EnvPerson { EnvPerson(id: id, name: name, tag: tag, avatar: avatar) }
}

/// Font weights of the mock's numeric ones: 400 regular, 500 medium, 590-690 semibold, 700-770 bold, 780+ heavy.
extension Font {
    static func env(_ size: CGFloat, _ weight: Font.Weight = .regular, mono: Bool = false) -> Font {
        .system(size: size, weight: weight, design: mono ? .monospaced : .default)
    }
}

// MARK: - Colours

/// The theme's tokens as the mock names them (index.html `.ev`), and the ones the mock makes from them. Every colour of every
/// screen comes from here. Two palettes are equal when they are the same theme.
struct EnvPalette: Equatable {
    let id: String
    // The theme's own tokens (style.css :root, made by ThemeStore.derive).
    let bg, codeBg, codeFg, deep, panel, glassTop: Color
    let accent, accentSoft, accentPale, ink: Color
    let txt, hi, txt2, txt3, dim, faint: Color
    let amber, red, redSoft, green: Color
    /// --a0 … --a15, the terminal's ANSI colours (avatars and project tiles).
    let ansi: [Color]
    /// Each ANSI colour 15% toward white: an avatar's lit side.
    let ansiLight: [Color]
    /// Each ANSI colour 30% toward --txt3: an invited person's dashed ring.
    let ansiRing: [Color]
    /// The window: the terminal's background (code-bg) sinking into the app's (bg), top to bottom.
    let winTop, winBot: Color
    let winBotNS: NSColor
    /// A project tile's gradient stops: 0 is the molten accent, 1-4 the mock's v2-v5.
    let tiles: [[Gradient.Stop]]

    static func == (a: EnvPalette, b: EnvPalette) -> Bool { a.id == b.id }

    // Made from the tokens, as `.ev` makes them.
    var side: Color { deep.opacity(0.42) }
    var hair: Color { accent.opacity(0.15) }
    var hair2: Color { accent.opacity(0.28) }
    var raise: Color { txt.opacity(0.045) }
    var raise2: Color { txt.opacity(0.08) }
    var edge: Color { hi.opacity(0.07) }
    var glass: Color { glassTop.opacity(0.6) }
    var glassHi: Color { glassTop.opacity(0.9) }
    var selRing: Color { accent.opacity(0.46) }
    var win: LinearGradient { LinearGradient(colors: [winTop, winBot], startPoint: .top, endPoint: .bottom) }
    var sel: LinearGradient { LinearGradient(colors: [accent.opacity(0.24), accent.opacity(0.11)], startPoint: .top, endPoint: .bottom) }
    /// The molten accent (155°): accent-pale → accent-soft → accent → toward ink.
    var molten: LinearGradient { tile(0) }
    func tile(_ variant: Int) -> LinearGradient {
        LinearGradient(stops: tiles[((variant % tiles.count) + tiles.count) % tiles.count], startPoint: UnitPoint(x: 0.29, y: 0.05), endPoint: UnitPoint(x: 0.71, y: 0.95))
    }

    init(_ store: ThemeStore = .shared) {
        typealias RGB = ThemeStore.RGB
        let t = store.tokens
        let rgb = { (k: String) -> RGB in ThemeStore.parse(t[k] ?? "") ?? RGB(1, 0, 1) }
        let c = { (v: RGB) -> Color in
            Color(.sRGB, red: Double(RGB.byte(v.r)) / 255, green: Double(RGB.byte(v.g)) / 255, blue: Double(RGB.byte(v.b)) / 255)
        }
        let white = RGB(1, 1, 1)
        id = store.current.id
        bg = c(rgb("--bg")); codeBg = c(rgb("--code-bg")); codeFg = c(rgb("--code-fg"))
        deep = c(rgb("--deep-rgb")); panel = c(rgb("--panel-rgb")); glassTop = c(rgb("--glass-top-rgb"))
        accent = c(rgb("--accent")); accentSoft = c(rgb("--accent-soft")); accentPale = c(rgb("--accent-pale")); ink = c(rgb("--ink"))
        txt = c(rgb("--txt")); hi = c(rgb("--hi")); txt2 = c(rgb("--txt2")); txt3 = c(rgb("--txt3")); dim = c(rgb("--dim")); faint = c(rgb("--faint"))
        amber = c(rgb("--amber")); red = c(rgb("--red")); redSoft = c(rgb("--red-soft")); green = c(rgb("--green"))
        let a = (0..<16).map { rgb("--a\($0)") }
        let txt3RGB = rgb("--txt3"), inkRGB = rgb("--ink")
        ansi = a.map(c)
        ansiLight = a.map { c($0.mix(white, 0.15)) }
        ansiRing = a.map { c($0.mix(txt3RGB, 0.3)) }
        let code = rgb("--code-bg"), app = rgb("--bg")
        winTop = c(code.mix(app, 0.2))
        let bot = code.mix(app, 0.58)
        winBot = c(bot)
        winBotNS = NSColor(srgbRed: CGFloat(RGB.byte(bot.r)) / 255, green: CGFloat(RGB.byte(bot.g)) / 255, blue: CGFloat(RGB.byte(bot.b)) / 255, alpha: 1)
        let acc = rgb("--accent")
        func pair(_ light: Int, _ base: Int, _ at: Double) -> [Gradient.Stop] {
            [.init(color: c(a[light].mix(white, 0.2)), location: 0), .init(color: c(a[base]), location: at), .init(color: c(a[base].mix(inkRGB, 0.45)), location: 1)]
        }
        tiles = [
            [.init(color: c(rgb("--accent-pale")), location: 0), .init(color: c(rgb("--accent-soft")), location: 0.3),
             .init(color: c(acc), location: 0.64), .init(color: c(acc.mix(inkRGB, 0.45)), location: 1)],
            pair(11, 3, 0.42), pair(7, 6, 0.46), pair(13, 5, 0.46), pair(10, 2, 0.46),
        ]
    }

    /// The current theme's palette (made once per theme).
    static var current: EnvPalette {
        let id = ThemeStore.shared.current.id
        if let p = cached, p.id == id { return p }
        let p = EnvPalette()
        cached = p
        return p
    }
    nonisolated(unsafe) private static var cached: EnvPalette?
}

private struct EnvPaletteKey: EnvironmentKey {
    static var defaultValue: EnvPalette { EnvPalette.current }
}

private struct EnvSurfaceKey: EnvironmentKey {
    static let defaultValue: Color? = nil
}

extension EnvironmentValues {
    /// The theme's colours for the shared env's views. Kept current by `.envThemed()` on the root.
    var envPalette: EnvPalette {
        get { self[EnvPaletteKey.self] }
        set { self[EnvPaletteKey.self] = newValue }
    }
    /// What the views sit on (the mock's `--ev-surface`): stacked faces and badges cut their ring out of it. nil: the window's top.
    var envSurface: Color? {
        get { self[EnvSurfaceKey.self] }
        set { self[EnvSurfaceKey.self] = newValue }
    }
}

/// Watches the theme and hands its palette down: every view under it that reads `envPalette` redraws on a theme change.
private struct EnvThemed: ViewModifier {
    @ObservedObject private var store = ThemeStore.shared
    func body(content: Content) -> some View {
        content
            .environment(\.envPalette, EnvPalette.current)
            .environment(\.colorScheme, .dark)
    }
}

extension View {
    /// The shared env's root: the theme's palette for everything inside, current through theme changes.
    func envThemed() -> some View { modifier(EnvThemed()) }
    /// What the views inside sit on (the mock's `--ev-surface`), for the rings of stacked faces and badges.
    func envSurface(_ color: Color) -> some View { environment(\.envSurface, color) }
}

// MARK: - Motion

/// The mock's motion (spec §4) for SwiftUI on macOS 13: its `--ev-spring` is `.smooth` (no bounce) and `--ev-pop` a spring with a
/// 3.8% overshoot. The interface stays at or under 300 ms, ease-out; the success moment may run longer. Under Reduce Motion
/// nothing moves (use `run`, `.envAnimation` or read `accessibilityReduceMotion`), and nothing waits on motion.
enum EnvMotion {
    /// `--ev-spring` (SwiftUI's `.smooth` on macOS 14).
    static func spring(_ response: Double = 0.32) -> Animation { .spring(response: response, dampingFraction: 1) }
    /// `--ev-pop`: a 3.8% overshoot.
    static func pop(_ response: Double = 0.42) -> Animation { .spring(response: response, dampingFraction: 0.82) }
    /// `--ev-ease`, cubic-bezier(.22, 1, .36, 1).
    static func ease(_ duration: Double) -> Animation { .timingCurve(0.22, 1, 0.36, 1, duration: duration) }
    /// `--ev-drawer`, cubic-bezier(.32, .72, 0, 1).
    static func drawer(_ duration: Double) -> Animation { .timingCurve(0.32, 0.72, 0, 1, duration: duration) }

    static let sheet = spring(0.32)               // the share sheet drops from the title bar 1.5 rem
    static let tick = pop(0.22)                   // a tile's check pops from 0.6
    static let chip = Animation.easeInOut(duration: 0.12) // a name chip's border and fill
    static let expand = ease(0.24)                // a file's names open; the chevron turns 180°
    static let step = ease(0.3)                   // the share's progress, one step per file
    static let land = pop(0.54)                   // shared: faces land on the orbit (from 0.6)
    static let landDelay = 0.25                   // … starting this late,
    static let landStagger = 0.07                 // … one after another
    static let pane = Animation.easeOut(duration: 0.24) // a new pane rises 0.375 rem and fades in, no exit
    static let segment = spring(0.3)              // the segmented control's thumb
    static let confirm = Animation.easeOut(duration: 0.24) // an inline confirm opens under its row
    static let menu = Animation.easeOut(duration: 0.16)
    static let rowGone = Animation.easeOut(duration: 0.22) // a removed row fades and slides 0.5 rem right
    static let reveal = Animation.easeOut(duration: 0.2)   // a value unblurs from 4 pt
    static let restored = Animation.easeOut(duration: 1.2) // a restored row's warm wash fades
    static let glow = Animation.easeOut(duration: 1.4)     // the sidebar row's glow
    static let peek = pop(0.48)                   // the invite card slides in from the right
    static let hover = Animation.easeOut(duration: 0.12)
    static let press = ease(0.1)
    /// Seconds for the ember's lap round the orbit: synced, and while syncing.
    static let emberLap = 9.0
    static let emberLapFast = 1.4
    /// The longest a button may show its success before the next thing happens.
    static let successHold = 0.8

    /// Reduce Motion, for code outside a view (in a view, read `accessibilityReduceMotion`).
    static var reduced: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

    /// `withAnimation`, or no animation under Reduce Motion.
    static func run<R>(_ animation: Animation, _ body: () throws -> R) rethrows -> R {
        try withAnimation(reduced ? nil : animation, body)
    }
}

private struct EnvAnimated<V: Equatable>: ViewModifier {
    let animation: Animation
    let value: V
    @Environment(\.accessibilityReduceMotion) private var reduce
    func body(content: Content) -> some View { content.animation(reduce ? nil : animation, value: value) }
}

extension View {
    /// `.animation(_:value:)` that stands still under Reduce Motion.
    func envAnimation<V: Equatable>(_ animation: Animation, value: V) -> some View { modifier(EnvAnimated(animation: animation, value: value)) }
}

extension AnyTransition {
    /// A new pane: rises 0.375 rem and fades in; no exit (spec §4).
    static var envRise: AnyTransition { .asymmetric(insertion: .opacity.combined(with: .offset(y: EnvKit.rem(0.375))), removal: .identity) }
    /// A removed row: fades and slides 0.5 rem right; the rows below close up.
    static var envRowGone: AnyTransition { .asymmetric(insertion: .opacity, removal: .opacity.combined(with: .offset(x: EnvKit.rem(0.5)))) }
}

// MARK: - Windows and surfaces

/// A themed window's or sheet's background: the terminal's warm background sinking into the app's, with the accent's bloom
/// from the top (`.ev-win::before`, `.ev-sheet::before`). Never a system grey or black.
struct EnvWindowBackground: View {
    enum Kind { case window, sheet }
    var kind: Kind = .window
    @Environment(\.envPalette) private var p

    var body: some View {
        ZStack {
            p.win
            GeometryReader { g in
                let sheet = kind == .sheet
                let rx = EnvKit.rem(sheet ? 40 : 60), ry = EnvKit.rem(sheet ? 16 : 22)
                EllipticalGradient(stops: [.init(color: p.accent.opacity(sheet ? 0.2 : 0.14), location: 0), .init(color: p.accent.opacity(0), location: 0.7)],
                                   center: .center, startRadiusFraction: 0, endRadiusFraction: 0.5)
                    .frame(width: rx * 2, height: ry * 2)
                    .position(x: g.size.width * (sheet ? 0.22 : 0.62), y: -EnvKit.rem(sheet ? 5 : 6))
            }
            .clipped()
        }
        .allowsHitTesting(false)
    }
}

extension View {
    /// The themed window (or sheet) background behind this view, under the title bar too.
    func envWindowBackground(_ kind: EnvWindowBackground.Kind = .window) -> some View {
        background(EnvWindowBackground(kind: kind).ignoresSafeArea())
    }
}

/// A shared env window: full-size content under a transparent title bar, the theme's colours under the traffic lights, its
/// content themed (`.envThemed()`, `.envWindowBackground()`) and kept current when the theme changes. Content starts below the
/// title bar's safe area; `.ignoresSafeArea(edges: .top)` to draw beside the traffic lights (the hub's list header does).
@MainActor
final class EnvWindow: NSWindow {
    static func make<V: View>(title: String, size: CGSize, minSize: CGSize? = nil, resizable: Bool = true, _ view: V) -> EnvWindow {
        var style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .fullSizeContentView]
        if resizable { style.insert(.resizable) }
        let w = EnvWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: style, backing: .buffered, defer: false)
        w.title = title
        w.titleVisibility = .hidden
        w.titlebarAppearsTransparent = true
        w.isMovableByWindowBackground = true
        w.isReleasedWhenClosed = false
        w.appearance = NSAppearance(named: .darkAqua)
        if let minSize { w.contentMinSize = minSize }
        w.contentView = NSHostingView(rootView: view.envWindowBackground(.window).envThemed())
        w.paint()
        // The theme is changed from the interface, on the main thread.
        NotificationCenter.default.addObserver(w, selector: #selector(themeChanged), name: ThemeStore.changed, object: nil)
        return w
    }

    @objc private func themeChanged() { paint() }

    /// The colour under the content (seen while resizing): the window gradient's bottom.
    private func paint() { backgroundColor = EnvPalette.current.winBotNS }

    /// Centred, in front, the app active.
    func present() {
        center()
        NSApp.activate(ignoringOtherApps: true)
        makeKeyAndOrderFront(nil)
    }
}

// MARK: - Avatars

/// People's photos (the API's `avatar`: its own /v1/avatars/ or GitHub's), fetched once and kept in memory. Only from the places
/// the share card may fetch from (CloudBridge.mayFetchImage), redirects included; at most 3 MB; a failure isn't asked again for
/// 5 minutes. Nothing goes to disk.
@MainActor
final class EnvAvatarCache {
    static let shared = EnvAvatarCache()
    private var running: [String: Task<Data?, Never>] = [:]
    private var failed: [String: Date] = [:]

    /// The photo if it's here already.
    nonisolated static func cached(_ url: String) -> NSImage? { envAvatarImages.object(forKey: url as NSString) }

    func image(_ url: String) async -> NSImage? {
        if let i = Self.cached(url) { return i }
        if let f = failed[url], Date().timeIntervalSince(f) < 300 { return nil }
        let task: Task<Data?, Never>
        if let t = running[url] {
            task = t
        } else {
            task = Task.detached(priority: .utility) { await Self.fetch(url) }
            running[url] = task
        }
        let data = await task.value
        running[url] = nil
        if let i = Self.cached(url) { return i }
        guard let data, let img = NSImage(data: data) else { failed[url] = Date(); return nil }
        envAvatarImages.setObject(img, forKey: url as NSString)
        return img
    }

    nonisolated private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.urlCache = nil
        c.timeoutIntervalForRequest = 6
        c.timeoutIntervalForResource = 10
        return URLSession(configuration: c, delegate: EnvAvatarGuard(), delegateQueue: nil)
    }()

    /// The picture's bytes, off the main thread.
    nonisolated private static func fetch(_ s: String) async -> Data? {
        let api = AccessKey.api
        guard let url = URL(string: s), CloudBridge.mayFetchImage(url, api: api) else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 6)
        AccessKey.add(&req)
        let cap = 3_000_000
        do {
            let (bytes, response) = try await session.bytes(for: req)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.expectedContentLength <= Int64(cap),
                  let final = http.url, CloudBridge.mayFetchImage(final, api: api) else { return nil }
            let type = (http.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased()
            guard type.hasPrefix("image/") else { return nil }
            var data = Data()
            for try await byte in bytes {
                data.append(byte)
                if data.count > cap { return nil }
            }
            return data.isEmpty ? nil : data
        } catch { return nil }
    }
}

private let envAvatarImages: NSCache<NSString, NSImage> = {
    let c = NSCache<NSString, NSImage>()
    c.countLimit = 300
    return c
}()

/// Every redirect of a photo is checked against the same list; one that leaves it is refused.
private final class EnvAvatarGuard: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(request.url.map { CloudBridge.mayFetchImage($0, api: AccessKey.api) } == true ? request : nil)
    }
}

/// Orbit Bot's face: the mock's robot (`i-bot`, 24-unit grid, 1.7 stroke).
struct EnvBotGlyph: View {
    var color: Color
    var lineWidth: CGFloat = 2

    var body: some View {
        Canvas { ctx, size in
            let k = min(size.width, size.height) / 24
            let o = CGPoint(x: (size.width - 24 * k) / 2, y: (size.height - 24 * k) / 2)
            func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: o.x + x * k, y: o.y + y * k) }
            func dot(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> CGRect { CGRect(x: o.x + (x - r) * k, y: o.y + (y - r) * k, width: 2 * r * k, height: 2 * r * k) }
            var s = Path()
            s.addRoundedRect(in: CGRect(x: o.x + 4.5 * k, y: o.y + 8 * k, width: 15 * k, height: 11.5 * k), cornerSize: CGSize(width: 3.5 * k, height: 3.5 * k))
            s.move(to: pt(12, 4.5)); s.addLine(to: pt(12, 8))
            s.move(to: pt(2.5, 12.5)); s.addLine(to: pt(2.5, 15.5))
            s.move(to: pt(21.5, 12.5)); s.addLine(to: pt(21.5, 15.5))
            ctx.stroke(s, with: .color(color), style: StrokeStyle(lineWidth: lineWidth * k, lineCap: .round, lineJoin: .round))
            var f = Path()
            f.addEllipse(in: dot(12, 3.8, 0.9))
            f.addEllipse(in: dot(9.4, 13.4, 1.25))
            f.addEllipse(in: dot(14.6, 13.4, 1.25))
            ctx.fill(f, with: .color(color))
        }
        .accessibilityHidden(true)
    }
}

/// A person's circle: their photo; without one, their initials on a warm gradient of two of the theme's ANSI colours, the same
/// two every time (Apple Contacts' monogram, `.ev-av`). Orbit Bot is a robot. `.me` rings it in the accent, `.pending` (invited)
/// draws it hollow with a dashed ring. `badge`: an SF Symbol on a small accent dot at its bottom right.
struct EnvAvatar: View {
    enum Style { case plain, me, pending }

    let person: EnvPerson
    var size: CGFloat = EnvKit.rem(2)
    var style: Style = .plain
    var badge: String? = nil

    @Environment(\.envPalette) private var p
    @Environment(\.envSurface) private var surface
    @State private var photo: NSImage?

    init(_ person: EnvPerson, size: CGFloat = EnvKit.rem(2), style: Style = .plain, badge: String? = nil) {
        self.person = person
        self.size = size
        self.style = style
        self.badge = badge
        _photo = State(initialValue: person.avatar.flatMap(EnvAvatarCache.cached))
    }

    /// The two ANSI colours (light side, dark side) of a person, from their id.
    static func colors(for id: String) -> (Int, Int) {
        if EnvKit.isBot(id) { return (14, 6) }
        let pairs = [(12, 3), (13, 5), (11, 3), (10, 2), (7, 6), (13, 9), (15, 7), (7, 12), (11, 6), (13, 14), (14, 12), (10, 3)]
        return pairs[Int(EnvKit.hash(id) % UInt32(pairs.count))]
    }

    var body: some View {
        let (c1, c2) = Self.colors(for: person.id)
        let pending = style == .pending
        ZStack {
            if let photo {
                Image(nsImage: photo).resizable().interpolation(.high).scaledToFill()
                    .frame(width: pending ? size - 6 : size, height: pending ? size - 6 : size)
                    .clipShape(Circle())
                    .opacity(pending ? 0.7 : 1)
            } else if !pending {
                Circle().fill(RadialGradient(stops: [.init(color: p.ansiLight[c1], location: 0), .init(color: p.ansi[c1], location: 0.45), .init(color: p.ansi[c2], location: 1)],
                                             center: UnitPoint(x: 0.3, y: 0.2), startRadius: 0, endRadius: size * 1.05))
            }
            if photo == nil { mark(pending ? p.txt2 : p.ink) }
            if pending {
                Circle().strokeBorder(p.ansiRing[c1].opacity(0.9), style: StrokeStyle(lineWidth: 1.5, dash: [3.5, 3]))
            } else {
                // inset 0 1px 0 white .32, inset 0 0 0 1px black .16
                Circle().strokeBorder(Color.black.opacity(0.16), lineWidth: 1)
                Circle().strokeBorder(LinearGradient(stops: [.init(color: .white.opacity(0.32), location: 0), .init(color: .white.opacity(0), location: 0.22)],
                                                     startPoint: .top, endPoint: .bottom), lineWidth: 1)
            }
        }
        .frame(width: size, height: size)
        .overlay {
            if style == .me {
                Circle().strokeBorder(p.accent, lineWidth: 1.5).frame(width: size + 10, height: size + 10).allowsHitTesting(false)
            }
        }
        .overlay(alignment: .bottomTrailing) {
            if let badge {
                let b = max(size * 0.45, 14)
                Image(systemName: badge).font(.system(size: b * 0.55, weight: .bold)).foregroundColor(p.ink)
                    .frame(width: b, height: b)
                    .background(Circle().fill(p.accent))
                    .overlay(Circle().strokeBorder(surface ?? p.winTop, lineWidth: 2).padding(-2))
                    .offset(x: 3, y: 3)
            }
        }
        .task(id: person.avatar) {
            guard let url = person.avatar, !url.isEmpty else { photo = nil; return }
            if let hit = EnvAvatarCache.cached(url) { photo = hit; return }
            photo = await EnvAvatarCache.shared.image(url)
        }
        .accessibilityElement()
        .accessibilityLabel(person.name)
        .accessibilityAddTraits(.isImage)
    }

    @ViewBuilder
    private func mark(_ color: Color) -> some View {
        if EnvKit.isBot(person.id) {
            EnvBotGlyph(color: color).frame(width: size * 0.55, height: size * 0.55)
        } else {
            Text(EnvKit.initials(person.name, max: size <= EnvKit.rem(1.5) ? 1 : 2))
                .font(.env(size * 0.38, .bold))
                .tracking(-0.02 * size * 0.38)
                .foregroundColor(color)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
        }
    }
}

/// Faces in a row, overlapping, each cut out of what they sit on; past `max`, a "+N" (`.ev-faces`).
struct EnvFaceStack: View {
    let people: [EnvPerson]
    var max: Int = 3
    var size: CGFloat = EnvKit.rem(1.375)
    @Environment(\.envPalette) private var p
    @Environment(\.envSurface) private var surface

    var body: some View {
        let ring = surface ?? p.winTop
        let shown = Array(people.prefix(max))
        let more = people.count - shown.count
        HStack(spacing: -EnvKit.rem(0.375)) {
            ForEach(shown, id: \.id) { person in
                EnvAvatar(person, size: size)
                    .background(Circle().fill(ring).padding(-2))
            }
            if more > 0 {
                Text(L("env.kit.faces.plus", ["count": more]))
                    .font(.env(EnvKit.rem(0.625), .bold)).foregroundColor(p.txt).monospacedDigit()
                    .frame(width: size, height: size)
                    .background(Circle().fill(p.glassHi))
                    .background(Circle().fill(ring).padding(-2))
                    .accessibilityLabel(L("env.kit.faces.more", ["count": more]))
            }
        }
        .padding(2)
    }
}

// MARK: - A project: its tile and its orbit

/// A project's tile (`.ev-pt`): a molten squircle with its letter. `.off`: shared but not on this Mac (faded); `.waiting`: an
/// invite (hollow, dashed). `icon` (an SF Symbol) takes the letter's place.
struct EnvProjectTile: View {
    enum Mode { case normal, off, waiting }

    let letter: String
    var variant: Int = 0
    var size: CGFloat = EnvKit.rem(2.5)
    var mode: Mode = .normal
    var icon: String? = nil
    @Environment(\.envPalette) private var p

    /// A project's colours, from its share id: 0 (the accent) to 4.
    static func variant(for id: String) -> Int { Int(EnvKit.hash(id) % 5) }
    /// The letter of a project's tile, from its name.
    static func letter(for title: String) -> String {
        let first = title.trimmingCharacters(in: .whitespaces).prefix(1)
        return first.isEmpty ? "?" : EnvKit.upper(String(first))
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.3, style: .continuous)
        ZStack {
            if mode == .waiting {
                shape.strokeBorder(p.accentSoft.opacity(0.7), style: StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
            } else {
                shape.fill(p.tile(variant))
                shape.strokeBorder(LinearGradient(stops: [.init(color: .white.opacity(mode == .off ? 0.25 : 0.42), location: 0), .init(color: .white.opacity(0), location: 0.2),
                                                          .init(color: .black.opacity(0), location: 0.8), .init(color: .black.opacity(mode == .off ? 0 : 0.22), location: 1)],
                                                  startPoint: .top, endPoint: .bottom), lineWidth: 1)
            }
            Group {
                if let icon {
                    Image(systemName: icon).font(.system(size: size * 0.42, weight: .semibold))
                } else {
                    Text(letter).font(.env(size * 0.46, .heavy)).tracking(-0.04 * size * 0.46)
                }
            }
            .foregroundColor(mode == .waiting ? p.accentSoft : p.ink)
        }
        .frame(width: size, height: size)
        .saturation(mode == .off ? 0.35 : 1)
        .colorMultiply(mode == .off ? Color(white: 0.8) : .white)
        .shadow(color: mode == .normal ? p.accent.opacity(0.26) : .clear, radius: EnvKit.rem(0.625), y: EnvKit.rem(0.375))
        .accessibilityHidden(true)
    }
}

/// A share drawn as the app draws sessions (`.ev-orb`): the project's tile is a planet, its people ride the ring (invited ones
/// dashed), the ring's near half passes in front of the planet. While it syncs an ember travels the ring: once a 9 s lap when
/// synced, fast (1.4 s) while syncing; under Reduce Motion it stays still. `landing`: the success moment, the planet and faces
/// land (from 0.6, one after another) and `stamp` puts a check on it; `lit` makes the ring and planet glow. The orbit is
/// decoration: VoiceOver skips it (say the same things in words next to it).
struct EnvOrbitHeader: View {
    struct Seat: Identifiable {
        var person: EnvPerson
        var pending = false
        var id: String { person.id }
        init(_ person: EnvPerson, pending: Bool = false) { self.person = person; self.pending = pending }
    }
    enum Ember { case off, synced, syncing }

    let letter: String
    var variant: Int = 0
    var seats: [Seat] = []
    var width: CGFloat = EnvKit.rem(11)
    var ember: Ember = .off
    var lit = false
    var landing = false
    var stamp = false
    /// Nothing shared yet (the empty states): a document on the planet instead of a letter.
    var empty = false

    @Environment(\.envPalette) private var p
    @Environment(\.envSurface) private var surface
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var landed = false

    var body: some View {
        let k = width / 176
        let height = width * 112 / 176
        let ring = StrokeStyle(lineWidth: 1)
        let ringColor = lit ? p.accentSoft.opacity(0.7) : p.accentSoft.opacity(0.34)
        let n = seats.count
        let seatSize = width * (n > 6 ? 0.15 : 0.17)
        let on = !landing || landed
        ZStack {
            // bloom, the outer dashed ring, the ring's far half
            Ellipse().fill(EllipticalGradient(colors: [p.accent.opacity(0.32), p.accent.opacity(0)], center: .center, startRadiusFraction: 0, endRadiusFraction: 0.5))
                .frame(width: 120 * k, height: 88 * k)
            Ellipse().stroke(p.accent.opacity(0.22), style: StrokeStyle(lineWidth: 1, dash: [2, 5]))
                .frame(width: 172 * k, height: 102 * k)
            Ellipse().stroke(ringColor, style: ring)
                .frame(width: 156 * k, height: 84 * k)
                .shadow(color: lit ? p.accent.opacity(0.7) : .clear, radius: 2)
            EnvProjectTile(letter: letter, variant: variant, size: width * (empty ? 0.22 : 0.25), icon: empty ? "doc" : nil)
                .opacity(empty ? 0.9 : 1)
                .shadow(color: lit ? p.accent.opacity(0.75) : .clear, radius: EnvKit.rem(1.125))
                .scaleEffect(on ? 1 : 0.6)
                .opacity(on ? 1 : 0)
                .animation(reduce || !landing ? nil : EnvMotion.land, value: landed)
            // the ring's near half, over the planet
            EnvEllipseArc(from: 0, to: .pi)
                .stroke(ringColor, style: ring)
                .frame(width: 156 * k, height: 84 * k)
                .shadow(color: lit ? p.accent.opacity(0.7) : .clear, radius: 2)
            if ember != .off {
                EnvEmber(lap: ember == .syncing ? EnvMotion.emberLapFast : EnvMotion.emberLap, still: reduce, radius: 2.6 * k,
                         rx: 78 * k, ry: 42 * k, color: NSColor(p.accentPale), glow: NSColor(p.accent))
                    .frame(width: width, height: height)
                    .allowsHitTesting(false)
            }
            ForEach(Array(seats.enumerated()), id: \.element.id) { i, seat in
                let a = (-90 + 360 / Double(Swift.max(n, 1)) * Double(i)) * .pi / 180
                EnvAvatar(seat.person, size: seatSize, style: seat.pending ? .pending : .plain)
                    .scaleEffect(on ? 1 : 0.6)
                    .opacity(on ? 1 : 0)
                    .animation(reduce || !landing ? nil : EnvMotion.land.delay(EnvMotion.landDelay + EnvMotion.landStagger * Double(i)), value: landed)
                    .position(x: width * (0.5 + 0.443 * cos(a)), y: height * (0.5 + 0.375 * sin(a)))
            }
            if stamp {
                let s = EnvKit.rem(1.375)
                Image(systemName: "checkmark").font(.system(size: s * 0.5, weight: .heavy)).foregroundColor(p.ink)
                    .frame(width: s, height: s)
                    .background(Circle().fill(p.accentPale))
                    .background(Circle().fill(surface ?? p.winTop).padding(-2))
                    .shadow(color: p.accent.opacity(0.9), radius: EnvKit.rem(0.5))
                    .scaleEffect(on ? 1 : 0.6)
                    .opacity(on ? 1 : 0)
                    .animation(reduce || !landing ? nil : EnvMotion.land.delay(0.55), value: landed)
                    .position(x: width * 0.64 - s / 2, y: height * 0.26 + s / 2)
            }
        }
        .frame(width: width, height: height)
        .onAppear { if landing { landed = true } }
        .accessibilityHidden(true)
    }
}

/// Part of an ellipse filling its frame, between two angles (radians; 0 = the right end, π/2 = the bottom).
struct EnvEllipseArc: Shape {
    var from: Double
    var to: Double

    func path(in r: CGRect) -> Path {
        var path = Path()
        let steps = 64
        for i in 0...steps {
            let t = from + (to - from) * Double(i) / Double(steps)
            let pt = CGPoint(x: r.midX + r.width / 2 * cos(t), y: r.midY + r.height / 2 * sin(t))
            if i == 0 { path.move(to: pt) } else { path.addLine(to: pt) }
        }
        return path
    }
}

/// The ember circling the orbit, as Core Animation (it runs in the render server, not as SwiftUI frames: a SwiftUI animation
/// that never ends redraws its whole window every frame). From the ring's left end, over the top, at an even pace.
private struct EnvEmber: NSViewRepresentable {
    let lap: Double
    let still: Bool
    let radius: CGFloat
    let rx: CGFloat
    let ry: CGFloat
    let color: NSColor
    let glow: NSColor

    func makeNSView(context: Context) -> EnvEmberView { EnvEmberView() }

    func updateNSView(_ view: EnvEmberView, context: Context) {
        view.set(lap: lap, still: still, radius: radius, rx: rx, ry: ry, color: color, glow: glow)
    }
}

final class EnvEmberView: NSView {
    private let dot = CAShapeLayer()
    private var lap = 9.0, still = false, radius: CGFloat = 2.6, rx: CGFloat = 78, ry: CGFloat = 42
    private var built: (CGSize, Double, Bool, CGFloat, CGFloat)?

    override init(frame: NSRect) {
        super.init(frame: frame)
        let root = CALayer()
        layer = root
        wantsLayer = true
        root.addSublayer(dot)
    }

    required init?(coder: NSCoder) { fatalError("not from a nib") }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        needsLayout = true
    }

    func set(lap: Double, still: Bool, radius: CGFloat, rx: CGFloat, ry: CGFloat, color: NSColor, glow: NSColor) {
        (self.lap, self.still, self.radius, self.rx, self.ry) = (lap, still, radius, rx, ry)
        dot.fillColor = color.cgColor
        dot.shadowColor = glow.cgColor
        dot.shadowOpacity = 1
        dot.shadowOffset = .zero
        dot.shadowRadius = 4
        needsLayout = true
    }

    override func layout() {
        super.layout()
        let key = (bounds.size, lap, still, rx, ry)
        if let b = built, b.0 == key.0, b.1 == key.1, b.2 == key.2, b.3 == key.3, b.4 == key.4, dot.animation(forKey: "lap") != nil || still { return }
        built = key
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        dot.contentsScale = window?.backingScaleFactor ?? 2
        dot.bounds = CGRect(x: 0, y: 0, width: radius * 2, height: radius * 2)
        dot.path = CGPath(ellipseIn: dot.bounds, transform: nil)
        // y up: from the left end (θ = π) over the top (θ = π/2) to the right, then under, back to the left.
        let c = CGPoint(x: bounds.midX, y: bounds.midY)
        let path = CGMutablePath()
        let steps = 120
        for i in 0...steps {
            let t = Double.pi - 2 * Double.pi * Double(i) / Double(steps)
            let pt = CGPoint(x: c.x + rx * cos(t), y: c.y + ry * sin(t))
            if i == 0 { path.move(to: pt) } else { path.addLine(to: pt) }
        }
        dot.position = CGPoint(x: c.x - rx, y: c.y)
        CATransaction.commit()
        dot.removeAnimation(forKey: "lap")
        guard !still else { return }
        let a = CAKeyframeAnimation(keyPath: "position")
        a.path = path
        a.calculationMode = .paced
        a.duration = lap
        a.repeatCount = .infinity
        a.isRemovedOnCompletion = false
        dot.add(a, forKey: "lap")
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        // An animation can be dropped while the view is out of a window: built again when it's back.
        built = nil
        needsLayout = true
    }
}

// MARK: - Words in pills and chips

/// A person's place in a share.
enum EnvRole {
    case owner, admin, member, invited

    var title: String {
        switch self {
        case .owner: return L("env.kit.role.owner")
        case .admin: return L("env.kit.role.admin")
        case .member: return L("env.kit.role.member")
        case .invited: return L("env.kit.role.invited")
        }
    }

    var icon: String {
        switch self {
        case .owner: return "crown"
        case .admin: return "checkmark.shield"
        case .member: return "person"
        case .invited: return "clock"
        }
    }
}

/// A role as a pill, icon and word (`.ev-pill`): owner in the accent, admin in amber, member plain, invited dashed.
struct EnvRoleChip: View {
    let role: EnvRole
    @Environment(\.envPalette) private var p

    var body: some View {
        let h = EnvKit.rem(1.375)
        let (fg, fill, ring): (Color, Color, Color) = {
            switch role {
            case .owner: return (p.accentPale, p.accent.opacity(0.16), p.accent.opacity(0.42))
            case .admin: return (p.amber, p.amber.opacity(0.1), p.amber.opacity(0.32))
            case .member: return (p.txt2, .clear, p.hair2)
            case .invited: return (p.txt2, .clear, p.faint)
            }
        }()
        HStack(spacing: EnvKit.rem(0.3125)) {
            Image(systemName: role.icon).font(.system(size: EnvKit.rem(0.625), weight: .semibold))
            Text(role.title).font(.env(EnvKit.rem(0.6875), .semibold))
        }
        .foregroundColor(fg)
        .lineLimit(1)
        .padding(.horizontal, EnvKit.rem(0.5625))
        .frame(height: h)
        .background(Capsule().fill(fill))
        .overlay(Capsule().strokeBorder(ring, style: StrokeStyle(lineWidth: 1, dash: role == .invited ? [3, 2.5] : [])))
        .fixedSize()
    }
}

/// A share's state in words and an icon, never colour alone (`.ev-pill.ok/.warn/.off/.bad/.syncing`): "✓ Eşit", "⚠ 1 çakışma",
/// "bağlı değil", offline. `.syncing` turns its icon.
struct EnvStatusPill: View {
    enum Kind { case ok, warn, off, bad, syncing }
    let kind: Kind
    let text: String
    @Environment(\.envPalette) private var p

    var body: some View {
        let fg: Color = {
            switch kind {
            case .ok, .syncing: return p.accentSoft
            case .warn: return p.amber
            case .off: return p.txt3
            case .bad: return p.redSoft
            }
        }()
        HStack(spacing: EnvKit.rem(0.3125)) {
            switch kind {
            case .ok: Image(systemName: "checkmark").font(.system(size: EnvKit.rem(0.625), weight: .bold))
            case .warn: Image(systemName: "exclamationmark.triangle").font(.system(size: EnvKit.rem(0.6875), weight: .semibold))
            case .off: Image(systemName: "personalhotspot.slash").font(.system(size: EnvKit.rem(0.6875), weight: .semibold))
            case .bad: Image(systemName: "wifi.slash").font(.system(size: EnvKit.rem(0.6875), weight: .semibold))
            case .syncing: EnvSpinner(size: EnvKit.rem(0.6875), lineWidth: 1.5, color: fg)
            }
            Text(text).font(.env(EnvKit.rem(0.6875), .semibold))
        }
        .foregroundColor(fg)
        .lineLimit(1)
        .fixedSize()
    }
}

/// A name or a file as a chip (`.ev-chip`): monospaced, dashed (a name kept only on this Mac, with a lock), with an × when
/// `onRemove` is given. `removeHelp` says what the × does ("Tekrar paylaş").
struct EnvChip: View {
    let text: String
    var icon: String? = "lock"
    var mono = true
    var dashed = true
    var onRemove: (() -> Void)? = nil
    var removeHelp: String? = nil
    @Environment(\.envPalette) private var p
    @State private var hover = false

    var body: some View {
        HStack(spacing: EnvKit.rem(0.3125)) {
            if let icon { Image(systemName: icon).font(.system(size: EnvKit.rem(0.625), weight: .semibold)).foregroundColor(p.txt3) }
            Text(text).font(.env(EnvKit.rem(0.75), .semibold, mono: mono)).tracking(-0.01 * EnvKit.rem(0.75)).foregroundColor(p.txt2).lineLimit(1)
            if let onRemove {
                let help = removeHelp ?? L("env.kit.chip.remove", ["name": text])
                Button(action: onRemove) {
                    Image(systemName: "xmark").font(.system(size: EnvKit.rem(0.5625), weight: .bold))
                        .foregroundColor(hover ? p.hi : p.txt3)
                        .frame(width: EnvKit.rem(1.125), height: EnvKit.rem(1.125))
                        .background(RoundedRectangle(cornerRadius: EnvKit.rem(0.25)).fill(hover ? p.accent.opacity(0.18) : .clear))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .onHover { hover = $0 }
                .padding(.leading, EnvKit.rem(0.125))
                .help(help)
                .accessibilityLabel(help)
            }
        }
        .padding(.leading, EnvKit.rem(0.5))
        .padding(.trailing, onRemove == nil ? EnvKit.rem(0.5) : EnvKit.rem(0.375))
        .frame(height: EnvKit.rem(1.625))
        .background(RoundedRectangle(cornerRadius: EnvKit.rem(0.4375)).fill(p.deep.opacity(0.3)))
        .overlay(RoundedRectangle(cornerRadius: EnvKit.rem(0.4375)).strokeBorder(p.faint, style: StrokeStyle(lineWidth: 1, dash: dashed ? [3, 2.5] : [])))
        .fixedSize()
    }
}

/// A variable's name that can be kept only on this Mac (`.ev-nc`): pressed = it goes to the share (accent), unpressed = only
/// here (dashed, with a lock). A click toggles it.
struct EnvNameChip: View {
    let name: String
    @Binding var shared: Bool
    var disabled = false
    @Environment(\.envPalette) private var p
    @State private var hover = false

    var body: some View {
        Button { EnvMotion.run(EnvMotion.chip) { shared.toggle() } } label: {
            HStack(spacing: EnvKit.rem(0.3125)) {
                if !shared { Image(systemName: "lock").font(.system(size: EnvKit.rem(0.625), weight: .semibold)).transition(.opacity) }
                Text(name).font(.env(EnvKit.rem(0.75), .semibold, mono: true)).tracking(-0.01 * EnvKit.rem(0.75)).lineLimit(1)
            }
            .foregroundColor(shared ? p.accentPale : p.txt3)
            .padding(.horizontal, EnvKit.rem(0.5625))
            .frame(height: EnvKit.rem(1.625))
            .background(RoundedRectangle(cornerRadius: EnvKit.rem(0.4375)).fill(shared ? p.accent.opacity(hover ? 0.2 : 0.12) : p.deep.opacity(0.3)))
            .overlay(RoundedRectangle(cornerRadius: EnvKit.rem(0.4375))
                .strokeBorder(shared ? p.accent.opacity(0.38) : p.faint, style: StrokeStyle(lineWidth: 1, dash: shared ? [] : [3, 2.5])))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .onHover { hover = $0 }
        .fixedSize()
        .accessibilityValue(shared ? L("env.kit.name.shared") : L("env.kit.name.onlyMe"))
        .accessibilityAddTraits(shared ? .isSelected : [])
    }
}

/// A file's path with its folder dimmed and its name stressed (`.ev-path`, `.ev-file .dir`).
struct EnvPath: View {
    let path: String
    var size: CGFloat = EnvKit.rem(0.8125)
    var nameColor: Color? = nil
    var dirColor: Color? = nil
    @Environment(\.envPalette) private var p

    var body: some View {
        let cut = path.lastIndex(of: "/").map { path.index(after: $0) } ?? path.startIndex
        (Text(path[..<cut]).font(.env(size, .medium, mono: true)).foregroundColor(dirColor ?? p.txt3)
            + Text(path[cut...]).font(.env(size, .semibold, mono: true)).foregroundColor(nameColor ?? p.hi))
            .tracking(-0.01 * size)
            .lineLimit(1)
            .truncationMode(.middle)
    }
}

/// A variable's name in a sentence's place (`.ev-var`).
struct EnvVarTag: View {
    let name: String
    @Environment(\.envPalette) private var p

    var body: some View {
        Text(name).font(.env(EnvKit.rem(0.75), .semibold, mono: true)).tracking(-0.01 * EnvKit.rem(0.75)).foregroundColor(p.accentPale).lineLimit(1)
            .padding(.horizontal, EnvKit.rem(0.375)).padding(.vertical, EnvKit.rem(0.0625))
            .background(RoundedRectangle(cornerRadius: EnvKit.rem(0.3125)).fill(p.accent.opacity(0.12)))
            .fixedSize()
    }
}

/// A quiet note under a group (`.ev-note`): an icon and a line in the third text colour.
struct EnvNote: View {
    let text: String
    var icon = "info.circle"
    @Environment(\.envPalette) private var p

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.5)) {
            Image(systemName: icon).font(.system(size: EnvKit.rem(0.75)))
            Text(text).font(.env(EnvKit.rem(0.75))).lineSpacing(EnvKit.rem(0.75) * 0.3).fixedSize(horizontal: false, vertical: true)
        }
        .foregroundColor(p.txt3)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - Section headers, cards, lists

/// A group's title (`.lab`): tracked capitals, its count beside it. `hot`: in the accent with a glowing dot (someone is waiting
/// on you); `rule`: a hairline runs to the end (the hub's list). `trailing`: a button or a note at the right.
struct EnvSectionHeader<Trailing: View>: View {
    let title: String
    var count: Int? = nil
    var hot = false
    var rule = false
    @ViewBuilder var trailing: Trailing
    @Environment(\.envPalette) private var p

    var body: some View {
        let size = EnvKit.rem(0.6875)
        HStack(spacing: EnvKit.rem(0.5)) {
            if hot {
                Circle().fill(p.accent).frame(width: EnvKit.rem(0.375), height: EnvKit.rem(0.375)).shadow(color: p.accent.opacity(0.9), radius: EnvKit.rem(0.25))
            }
            // First pick of the row's width: the rule and the trailing view take what is left (else a long title is cut).
            Text(EnvKit.upper(title)).font(.env(size, .bold)).tracking(0.1 * size).foregroundColor(hot ? p.accentSoft : p.txt3).lineLimit(1)
                .layoutPriority(1)
            if let count {
                Text("\(count)").font(.env(size, .medium)).tracking(0.02 * size).monospacedDigit().foregroundColor(p.dim)
            }
            if rule {
                Rectangle().fill(p.hair).frame(height: 1).frame(maxWidth: .infinity)
            } else {
                Spacer(minLength: 0)
            }
            trailing
        }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isHeader)
    }
}

extension EnvSectionHeader where Trailing == EmptyView {
    init(_ title: String, count: Int? = nil, hot: Bool = false, rule: Bool = false) {
        self.init(title: title, count: count, hot: hot, rule: rule) { EmptyView() }
    }
}

/// A grouped list's card (`.ev-group`, System Settings): one solid card, a whisper of the text colour, hairline edge. Its rows
/// are clipped to its corners. Put `EnvHairline()` between rows, or use `EnvCardList`.
struct EnvCard<Content: View>: View {
    @ViewBuilder var content: Content
    @Environment(\.envPalette) private var p

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: EnvKit.rem(0.875), style: .continuous)
        VStack(spacing: 0) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(shape.fill(p.raise))
            .clipShape(shape)
            .overlay(shape.strokeBorder(p.hair, lineWidth: 1))
            .overlay(shape.strokeBorder(LinearGradient(stops: [.init(color: p.edge, location: 0), .init(color: p.edge.opacity(0), location: 0.06)],
                                                       startPoint: .top, endPoint: .bottom), lineWidth: 1).allowsHitTesting(false))
    }
}

/// The line between two rows of a card.
struct EnvHairline: View {
    @Environment(\.envPalette) private var p
    var body: some View { Rectangle().fill(p.hair).frame(height: 1).frame(maxWidth: .infinity) }
}

/// A card of rows with a hairline between each two; rows keep their identity (removals animate with `.envRowGone`).
struct EnvCardList<Data: RandomAccessCollection, ID: Hashable, Row: View>: View {
    let data: Data
    let id: KeyPath<Data.Element, ID>
    @ViewBuilder let row: (Data.Element) -> Row

    init(_ data: Data, id: KeyPath<Data.Element, ID>, @ViewBuilder row: @escaping (Data.Element) -> Row) {
        self.data = data
        self.id = id
        self.row = row
    }

    var body: some View {
        let first = data.first.map { $0[keyPath: id] }
        EnvCard {
            ForEach(Array(data), id: id) { e in
                VStack(spacing: 0) {
                    if e[keyPath: id] != first { EnvHairline() }
                    row(e)
                }
            }
        }
    }
}

private struct EnvFadeMetrics: PreferenceKey {
    static var defaultValue = CGSize.zero // width: the content's bottom in the scroll view, height: the content's height
    // The scroll view's own parts send the empty default after the content: keep the content's (the tallest) value.
    static func reduce(value: inout CGSize, nextValue: () -> CGSize) { let n = nextValue(); if n.height > value.height { value = n } }
}

private struct EnvViewportHeight: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

/// A vertical scroll view whose bottom edge fades while there is more below ("more below", without a scroller). `maxHeight`:
/// as tall as its content up to that; nil: it takes the room it is given.
struct EnvFadeScroll<Content: View>: View {
    var maxHeight: CGFloat? = nil
    var fade: CGFloat = EnvKit.rem(1.75)
    var showsIndicators = false
    @ViewBuilder var content: Content
    @State private var metrics = CGSize.zero
    @State private var viewport: CGFloat = 0

    var body: some View {
        let more = metrics.width - viewport > 2
        ScrollView(.vertical, showsIndicators: showsIndicators) {
            content
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(GeometryReader { g in
                    Color.clear.preference(key: EnvFadeMetrics.self, value: CGSize(width: g.frame(in: .named("envFade")).maxY, height: g.size.height))
                })
        }
        .coordinateSpace(name: "envFade")
        .background(GeometryReader { g in Color.clear.preference(key: EnvViewportHeight.self, value: g.size.height) })
        .onPreferenceChange(EnvFadeMetrics.self) { metrics = $0 }
        .onPreferenceChange(EnvViewportHeight.self) { viewport = $0 }
        .frame(height: maxHeight.map { min(max(metrics.height, 1), $0) })
        .mask(VStack(spacing: 0) {
            Color.black
            LinearGradient(colors: [.black, .black.opacity(0)], startPoint: .top, endPoint: .bottom).frame(height: more ? fade : 0)
        })
    }
}

// MARK: - Buttons

enum EnvButtonKind {
    /// The one primary action of a surface: molten accent capsule, ink text.
    case primary
    /// Glass capsule with a hairline.
    case secondary
    /// Red text on a red wash (Paylaşımı durdur, Ayrıl, Tekrar dene).
    case destructive
    /// Solid red (the confirm of an inline confirm).
    case destructiveSolid
    /// Text only in the soft accent (Geri al on a row); `ghostDestructive` in red.
    case ghost, ghostDestructive
}

enum EnvButtonSize {
    case xs, sm, md, lg
    var height: CGFloat { EnvKit.rem(self == .xs ? 1.5 : self == .sm ? 1.75 : self == .md ? 2 : 2.25) }
    var padding: CGFloat { EnvKit.rem(self == .xs ? 0.625 : self == .sm ? 0.75 : self == .md ? 0.9375 : 1.1875) }
    var font: CGFloat { EnvKit.rem(self == .lg ? 0.875 : self == .md ? 0.8125 : 0.75) }
    var icon: CGFloat { EnvKit.rem(self == .lg ? 0.9375 : self == .md ? 0.875 : self == .sm ? 0.8125 : 0.75) }
}

/// The capsule buttons (`.ev-btn`): kind, size, icon-only (a circle). `active`: drawn pressed-in while its menu is open.
/// Disabled is 42% and desaturated; a press scales to 0.97.
struct EnvButtonStyle: ButtonStyle {
    var kind: EnvButtonKind = .secondary
    var size: EnvButtonSize = .md
    var iconOnly = false
    var active = false

    init(_ kind: EnvButtonKind = .secondary, size: EnvButtonSize = .md, iconOnly: Bool = false, active: Bool = false) {
        self.kind = kind
        self.size = size
        self.iconOnly = iconOnly
        self.active = active
    }

    func makeBody(configuration: Configuration) -> some View {
        EnvButtonBody(label: configuration.label, pressed: configuration.isPressed, kind: kind, size: size, iconOnly: iconOnly, active: active)
    }
}

private struct EnvButtonBody<Label: View>: View {
    let label: Label
    let pressed: Bool
    let kind: EnvButtonKind
    let size: EnvButtonSize
    let iconOnly: Bool
    let active: Bool
    @Environment(\.envPalette) private var p
    @Environment(\.isEnabled) private var enabled
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var hover = false

    var body: some View {
        let lit = (hover || active) && enabled
        let ghost = kind == .ghost || kind == .ghostDestructive
        label
            .font(.env(size.font, .semibold))
            .lineLimit(1)
            .fixedSize()
            .foregroundColor(foreground(lit))
            .padding(.horizontal, iconOnly ? 0 : ghost ? EnvKit.rem(0.5) : size.padding)
            .frame(width: iconOnly ? size.height : nil, height: size.height)
            .background(background(lit))
            .contentShape(Capsule())
            .scaleEffect(pressed && enabled ? 0.97 : 1)
            .opacity(enabled ? 1 : 0.42)
            .saturation(enabled ? 1 : 0.6)
            .onHover { hover = $0 }
            .animation(reduce ? nil : EnvMotion.hover, value: lit)
            .animation(reduce ? nil : EnvMotion.press, value: pressed)
    }

    private func foreground(_ lit: Bool) -> Color {
        switch kind {
        case .primary, .destructiveSolid: return p.ink
        case .secondary: return lit ? p.hi : p.txt
        case .destructive: return lit ? p.hi : p.redSoft
        case .ghost: return lit ? p.hi : p.accentSoft
        case .ghostDestructive: return lit ? p.hi : p.redSoft
        }
    }

    /// inset 0 1px 0 (top light), and for the solid ones inset 0 -1px 0 (bottom shade).
    private func edge(top: Double, bottom: Double) -> some View {
        Capsule().strokeBorder(LinearGradient(stops: [.init(color: .white.opacity(top), location: 0), .init(color: .white.opacity(0), location: 0.25),
                                                      .init(color: .black.opacity(0), location: 0.75), .init(color: .black.opacity(bottom), location: 1)],
                                              startPoint: .top, endPoint: .bottom), lineWidth: 1)
    }

    @ViewBuilder
    private func background(_ lit: Bool) -> some View {
        switch kind {
        case .primary:
            Capsule().fill(LinearGradient(colors: lit ? [p.accentPale, p.accentSoft] : [p.accentSoft, p.accent], startPoint: .top, endPoint: .bottom))
                .overlay(edge(top: 0.38, bottom: 0.12))
                .shadow(color: p.accent.opacity(enabled ? 0.32 : 0), radius: EnvKit.rem(0.625), y: EnvKit.rem(0.375))
        case .secondary:
            Capsule().fill(lit ? p.glassHi : p.glass)
                .overlay(Capsule().strokeBorder(active ? p.accent : p.hair2, lineWidth: 1))
                .overlay(edge(top: 0.11, bottom: 0))
        case .destructive:
            Capsule().fill(p.red.opacity(lit ? 0.2 : 0.1))
                .overlay(Capsule().strokeBorder(p.red.opacity(0.38), lineWidth: 1))
        case .destructiveSolid:
            Capsule().fill(p.red)
                .overlay(edge(top: 0.3, bottom: 0))
                .shadow(color: p.red.opacity(enabled ? 0.3 : 0), radius: EnvKit.rem(0.625), y: EnvKit.rem(0.375))
        case .ghost, .ghostDestructive:
            Capsule().fill(lit ? p.accent.opacity(0.12) : .clear)
        }
    }
}

/// A key hint inside a button (`.kbd`): "↩", "⌘F".
struct EnvKbd: View {
    let key: String
    @Environment(\.envPalette) private var p

    init(_ key: String) { self.key = key }

    var body: some View {
        Text(key).font(.env(EnvKit.rem(0.6875), .semibold))
            .padding(.horizontal, EnvKit.rem(0.3125)).padding(.vertical, EnvKit.rem(0.0625))
            .background(RoundedRectangle(cornerRadius: EnvKit.rem(0.25)).fill(p.ink.opacity(0.18)))
            .padding(.leading, EnvKit.rem(0.125))
            .accessibilityHidden(true)
    }
}

/// A capsule button with an optional SF Symbol and key hint.
struct EnvButton: View {
    let title: String
    var icon: String? = nil
    var kind: EnvButtonKind = .secondary
    var size: EnvButtonSize = .md
    var kbd: String? = nil
    let action: () -> Void

    init(_ title: String, icon: String? = nil, kind: EnvButtonKind = .secondary, size: EnvButtonSize = .md, kbd: String? = nil, action: @escaping () -> Void) {
        self.title = title
        self.icon = icon
        self.kind = kind
        self.size = size
        self.kbd = kbd
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: EnvKit.rem(0.4375)) {
                if let icon { Image(systemName: icon).font(.system(size: size.icon, weight: .medium)) }
                Text(title)
                if let kbd { EnvKbd(kbd) }
            }
        }
        .buttonStyle(EnvButtonStyle(kind, size: size))
    }
}

/// A round icon-only button (`.ev-btn.icon`); `help` is its tooltip and its name for VoiceOver.
struct EnvIconButton: View {
    let icon: String
    let help: String
    var kind: EnvButtonKind = .secondary
    var size: EnvButtonSize = .sm
    let action: () -> Void

    var body: some View {
        Button(action: action) { Image(systemName: icon).font(.system(size: size.icon, weight: .semibold)) }
            .buttonStyle(EnvButtonStyle(kind, size: size, iconOnly: true))
            .help(help)
            .accessibilityLabel(help)
    }
}

/// Where a button that does something slow stands.
enum EnvProgress: Equatable {
    case idle, busy, success, failure
}

/// A button that shows its work: idle → busy (a spinner and the present tense, "Paylaşılıyor…", drawn disabled) → success (a
/// check and the past tense, "Paylaşıldı"; hold it at most `EnvMotion.successHold`, then move on) → failure (the button
/// becomes "Tekrar dene" and stays pressable). Only idle and failure run `action`.
struct EnvProgressButton: View {
    let state: EnvProgress
    let title: String
    let busyTitle: String
    let successTitle: String
    var failureTitle: String? = nil
    var icon: String? = nil
    var kind: EnvButtonKind = .primary
    var size: EnvButtonSize = .md
    var kbd: String? = nil
    /// ↩ presses it (the surface's one primary action).
    var isDefault = false
    var enabled = true
    let action: () -> Void
    @Environment(\.envPalette) private var p

    var body: some View {
        let runs = state == .idle || state == .failure
        let button = Button(action: { if runs { action() } }) {
            HStack(spacing: EnvKit.rem(0.4375)) {
                switch state {
                case .idle:
                    if let icon { Image(systemName: icon).font(.system(size: size.icon, weight: .medium)) }
                    Text(title)
                    if let kbd { EnvKbd(kbd) }
                case .busy:
                    EnvSpinner(size: EnvKit.rem(0.875), color: kind == .primary || kind == .destructiveSolid ? p.ink : p.txt)
                    Text(busyTitle)
                case .success:
                    Image(systemName: "checkmark").font(.system(size: size.icon, weight: .bold))
                    Text(successTitle)
                case .failure:
                    Image(systemName: "arrow.clockwise").font(.system(size: size.icon, weight: .semibold))
                    Text(failureTitle ?? L("env.kit.retry"))
                }
            }
            .transition(.opacity)
            .id(state)
        }
        .buttonStyle(EnvButtonStyle(kind, size: size))
        .disabled(!enabled || state == .busy)
        .allowsHitTesting(runs)
        .envAnimation(.easeOut(duration: 0.15), value: state)
        .accessibilityLabel(state == .busy ? busyTitle : state == .success ? successTitle : state == .failure ? (failureTitle ?? L("env.kit.retry")) : title)
        if isDefault { button.keyboardShortcut(.defaultAction) } else { button }
    }
}

// MARK: - Spinner and progress

/// The mock's spinner (`.ev-spin`): three quarters of a ring, turning every 0.8 s. It keeps turning under Reduce Motion (it says
/// "working", spec §4). Core Animation, so it costs nothing while it turns.
struct EnvSpinner: View {
    var size: CGFloat = EnvKit.rem(0.875)
    var lineWidth: CGFloat = 2
    var color: Color? = nil
    @Environment(\.envPalette) private var p

    var body: some View {
        EnvSpinnerLayer(color: NSColor(color ?? p.txt2), lineWidth: lineWidth)
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

private struct EnvSpinnerLayer: NSViewRepresentable {
    let color: NSColor
    let lineWidth: CGFloat
    func makeNSView(context: Context) -> EnvSpinnerView { EnvSpinnerView() }
    func updateNSView(_ view: EnvSpinnerView, context: Context) { view.set(color: color, lineWidth: lineWidth) }
}

final class EnvSpinnerView: NSView {
    private let arc = CAShapeLayer()

    override init(frame: NSRect) {
        super.init(frame: frame)
        let root = CALayer()
        layer = root
        wantsLayer = true
        arc.fillColor = nil
        arc.lineCap = .butt
        root.addSublayer(arc)
    }

    required init?(coder: NSCoder) { fatalError("not from a nib") }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        needsLayout = true
    }

    func set(color: NSColor, lineWidth: CGFloat) {
        arc.strokeColor = color.cgColor
        arc.lineWidth = lineWidth
        needsLayout = true
    }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        arc.frame = bounds
        arc.contentsScale = window?.backingScaleFactor ?? 2
        let r = min(bounds.width, bounds.height) / 2 - arc.lineWidth / 2
        arc.path = r > 0 ? CGPath(ellipseIn: CGRect(x: bounds.midX - r, y: bounds.midY - r, width: 2 * r, height: 2 * r), transform: nil) : nil
        arc.strokeStart = 0
        arc.strokeEnd = 0.75
        CATransaction.commit()
        spin()
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        spin()
    }

    private func spin() {
        guard window != nil, arc.animation(forKey: "spin") == nil else { return }
        let a = CABasicAnimation(keyPath: "transform.rotation.z")
        a.fromValue = 0
        a.toValue = -2 * Double.pi
        a.duration = 0.8
        a.repeatCount = .infinity
        a.isRemovedOnCompletion = false
        arc.add(a, forKey: "spin")
    }
}

/// A determinate bar (`.ev-prog`): the molten accent fills it, one step per file of a share. `value` 0…1.
struct EnvProgressBar: View {
    let value: Double
    var label: String = ""
    @Environment(\.envPalette) private var p

    var body: some View {
        let h = EnvKit.rem(0.375)
        GeometryReader { g in
            ZStack(alignment: .leading) {
                Capsule().fill(p.deep.opacity(0.6)).overlay(Capsule().strokeBorder(p.hair, lineWidth: 1))
                Capsule().fill(p.molten)
                    .frame(width: g.size.width * min(max(value, 0), 1))
                    .shadow(color: p.accent.opacity(0.6), radius: EnvKit.rem(0.375))
                    .envAnimation(EnvMotion.step, value: value)
            }
        }
        .frame(height: h)
        .accessibilityElement()
        .accessibilityLabel(label)
        .accessibilityValue("\(Int((min(max(value, 0), 1) * 100).rounded()))%")
    }
}

// MARK: - Actions: the "…" menu and the right-click menu

/// One thing that can be done on a person (or a project): the "…" menu and the right-click menu are made from the same list,
/// so they never differ. `EnvAction.separator` draws a line. Destructive ones (Çıkar) should only open an inline confirm.
struct EnvAction: Identifiable {
    enum Role { case normal, destructive }
    let id: String
    let title: String
    var icon: String? = nil
    var role: Role = .normal
    var enabled = true
    var run: () -> Void = {}
    private(set) var isSeparator = false

    static var separator: EnvAction {
        var a = EnvAction(id: "separator-" + UUID().uuidString, title: "")
        a.isSeparator = true
        return a
    }

    init(id: String, title: String, icon: String? = nil, role: Role = .normal, enabled: Bool = true, run: @escaping () -> Void = {}) {
        self.id = id
        self.title = title
        self.icon = icon
        self.role = role
        self.enabled = enabled
        self.run = run
    }

    /// Whether a list has anything to show (separators alone don't count).
    static func any(_ actions: [EnvAction]) -> Bool { actions.contains { !$0.isSeparator } }

    /// The list as a native menu, for a button to pop up.
    @MainActor
    static func menu(_ actions: [EnvAction]) -> NSMenu {
        let m = NSMenu()
        m.autoenablesItems = false
        for a in trimmed(actions) {
            if a.isSeparator { m.addItem(.separator()); continue }
            let target = EnvMenuTarget(a.run)
            let item = NSMenuItem(title: a.title, action: #selector(EnvMenuTarget.fire), keyEquivalent: "")
            item.target = target
            item.representedObject = target
            item.isEnabled = a.enabled
            if let icon = a.icon { item.image = NSImage(systemSymbolName: icon, accessibilityDescription: nil) }
            m.addItem(item)
        }
        return m
    }

    /// No separator at either end or twice in a row (an action that doesn't apply leaves none behind).
    static func trimmed(_ actions: [EnvAction]) -> [EnvAction] {
        var out: [EnvAction] = []
        for a in actions where !(a.isSeparator && (out.isEmpty || out.last?.isSeparator == true)) { out.append(a) }
        while out.last?.isSeparator == true { out.removeLast() }
        return out
    }
}

private final class EnvMenuTarget: NSObject {
    let run: () -> Void
    init(_ run: @escaping () -> Void) { self.run = run }
    @objc func fire() { run() }
}

/// The items of an action list, for `.contextMenu` (and any SwiftUI menu).
struct EnvActionMenuItems: View {
    let actions: [EnvAction]
    init(_ actions: [EnvAction]) { self.actions = actions }

    var body: some View {
        ForEach(EnvAction.trimmed(actions)) { a in
            if a.isSeparator {
                Divider()
            } else {
                Button(role: a.role == .destructive ? .destructive : nil, action: a.run) {
                    if let icon = a.icon { Label(a.title, systemImage: icon) } else { Text(a.title) }
                }
                .disabled(!a.enabled)
            }
        }
    }
}

extension View {
    /// The right-click menu of an action list (nothing when it has none). Use the same list as the row's "…" button.
    @ViewBuilder
    func envContextMenu(_ actions: [EnvAction]) -> some View {
        if EnvAction.any(actions) { contextMenu { EnvActionMenuItems(actions) } } else { self }
    }
}

/// Where a pop-up menu hangs from: the button's own AppKit view.
final class EnvMenuAnchor {
    weak var view: NSView?
}

private struct EnvMenuAnchorView: NSViewRepresentable {
    let anchor: EnvMenuAnchor
    func makeNSView(context: Context) -> NSView {
        let v = EnvFlippedView()
        anchor.view = v
        return v
    }
    func updateNSView(_ view: NSView, context: Context) { anchor.view = view }
}

private final class EnvFlippedView: NSView {
    override var isFlipped: Bool { true }
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

/// The "…" button (`.ev-btn.icon.sm`): pops up the action list as a native menu under it, right-aligned. Drawn pressed-in while
/// its menu is open.
struct EnvMoreButton: View {
    let actions: [EnvAction]
    /// Its tooltip and its name for VoiceOver ("Kerem için işlemler").
    var help: String = L("env.kit.more")
    var size: EnvButtonSize = .sm
    @State private var anchor = EnvMenuAnchor()
    @State private var open = false

    var body: some View {
        Button(action: pop) { Image(systemName: "ellipsis").font(.system(size: size.icon, weight: .bold)) }
            .buttonStyle(EnvButtonStyle(.secondary, size: size, iconOnly: true, active: open))
            .background(EnvMenuAnchorView(anchor: anchor))
            .disabled(!EnvAction.any(actions))
            .help(help)
            .accessibilityLabel(help)
    }

    private func pop() {
        open = true
        // Next turn of the run loop, so the button is drawn open before the menu takes over.
        DispatchQueue.main.async {
            if let v = anchor.view {
                let menu = EnvAction.menu(actions)
                _ = menu.popUp(positioning: nil, at: NSPoint(x: v.bounds.width - menu.size.width, y: v.bounds.height + EnvKit.rem(0.375)), in: v)
            }
            open = false
        }
    }
}

// MARK: - Inline confirm

/// "Are you sure" under the thing it's about, never an alert over the list (`.ev-confirm`, spec §8): an icon, a question, what
/// happens, Vazgeç and the confirm. It opens under its row (0.24 s), Esc closes it. `.danger` is red (Çıkar, Paylaşımı durdur,
/// Ayrıl, Geri al an invite); `.accent` is the warm one the history's restore uses, as its own rounded card. `busy` turns the
/// confirm into a spinner while it runs; `error` shows under the text when it failed (the confirm then retries).
struct EnvInlineConfirm: View {
    enum Tone { case danger, accent }

    @Binding var isPresented: Bool
    var icon: String = "person.badge.minus"
    let title: String
    let message: String
    let confirmTitle: String
    var busyTitle: String? = nil
    var tone: Tone = .danger
    var busy = false
    var error: String? = nil
    let onConfirm: () -> Void
    @Environment(\.envPalette) private var p
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        VStack(spacing: 0) {
            if isPresented {
                panel.transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .clipped()
        .animation(reduce ? nil : EnvMotion.confirm, value: isPresented)
    }

    private var panel: some View {
        let accent = tone == .accent
        let tint = accent ? p.accent : p.red
        let shape = RoundedRectangle(cornerRadius: accent ? EnvKit.rem(0.75) : 0, style: .continuous)
        return HStack(alignment: .center, spacing: EnvKit.rem(0.75)) {
            Image(systemName: icon).font(.system(size: EnvKit.rem(0.8125), weight: .semibold))
                .foregroundColor(accent ? p.accentSoft : p.redSoft)
                .frame(width: EnvKit.rem(1.75), height: EnvKit.rem(1.75))
                .background(Circle().fill(tint.opacity(0.16)))
            VStack(alignment: .leading, spacing: EnvKit.rem(0.125)) {
                Text(title).font(.env(EnvKit.rem(0.8125), .semibold)).foregroundColor(p.hi)
                Text(message).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt2).lineSpacing(EnvKit.rem(0.75) * 0.25)
                if let error {
                    Label(error, systemImage: "exclamationmark.triangle").font(.env(EnvKit.rem(0.75))).foregroundColor(p.redSoft)
                        .padding(.top, EnvKit.rem(0.25))
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: EnvKit.rem(0.5)) {
                EnvButton(L("env.kit.cancel"), size: .sm) { isPresented = false }
                    .keyboardShortcut(.cancelAction)
                    .disabled(busy)
                EnvProgressButton(state: busy ? .busy : error != nil ? .failure : .idle, title: confirmTitle, busyTitle: busyTitle ?? confirmTitle,
                                  successTitle: confirmTitle, failureTitle: confirmTitle, kind: accent ? .primary : .destructiveSolid, size: .sm, action: onConfirm)
            }
        }
        .padding(.vertical, EnvKit.rem(0.875))
        .padding(.horizontal, EnvKit.rem(1))
        .background(shape.fill(LinearGradient(colors: accent ? [tint.opacity(0.08), tint.opacity(0.08)] : [tint.opacity(0.1), tint.opacity(0.05)],
                                               startPoint: .top, endPoint: .bottom)))
        .overlay(alignment: .top) { if !accent { Rectangle().fill(tint.opacity(0.3)).frame(height: 1) } }
        .overlay(shape.strokeBorder(accent ? tint.opacity(0.3) : .clear, lineWidth: 1))
        .onExitCommand { if !busy { isPresented = false } }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(.isModal)
    }
}

// MARK: - A person's row

/// One person in a share (`.ev-row`): their face, name, #tag and "sen", their role chip and what they did last; at the end the
/// "…" button, whose `actions` are also the row's right-click menu. `busy` ("Çıkarılıyor…") dims the row and puts a spinner in the
/// actions' place; `error` shows under it with Tekrar dene (`onRetry`). `trailing` goes before the "…" (a ghost "Geri al" on an
/// invite). Put an `EnvInlineConfirm` right after the row for its destructive actions.
struct EnvPersonRow<Trailing: View>: View {
    let person: EnvPerson
    var me = false
    var pending = false
    var role: EnvRole? = nil
    var detail: String? = nil
    var busy: String? = nil
    var error: String? = nil
    var onRetry: (() -> Void)? = nil
    var actions: [EnvAction] = []
    @ViewBuilder var trailing: Trailing
    @Environment(\.envPalette) private var p
    @Environment(\.envSurface) private var surface

    var body: some View {
        HStack(alignment: error == nil ? .center : .top, spacing: EnvKit.rem(0.75)) {
            EnvAvatar(person, size: EnvKit.rem(2.25), style: pending ? .pending : me ? .me : .plain)
                .frame(width: EnvKit.rem(2.25))
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.375)) {
                    Text(person.name).font(.env(EnvKit.rem(0.875), .semibold)).foregroundColor(pending ? p.txt : p.hi).lineLimit(1).truncationMode(.tail)
                        .layoutPriority(1)
                    if let tag = EnvKit.tag(person.tag) { Text(tag).font(.env(EnvKit.rem(0.6875), .medium, mono: true)).foregroundColor(p.txt3).lineLimit(1) }
                    if me { Text(L("env.kit.you")).font(.env(EnvKit.rem(0.6875), .semibold)).foregroundColor(p.accentSoft) }
                }
                if role != nil || detail != nil {
                    HStack(spacing: EnvKit.rem(0.375)) {
                        if let role { EnvRoleChip(role: role) }
                        if let detail { Text(detail).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt2).lineLimit(1).truncationMode(.tail) }
                    }
                    .padding(.top, EnvKit.rem(0.1875))
                }
                if let error {
                    HStack(spacing: EnvKit.rem(0.375)) {
                        Image(systemName: "exclamationmark.triangle").font(.system(size: EnvKit.rem(0.75)))
                        Text(error).font(.env(EnvKit.rem(0.75))).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                        if let onRetry {
                            EnvButton(L("env.kit.retry"), kind: .destructive, size: .xs, action: onRetry).padding(.leading, EnvKit.rem(0.25))
                        }
                    }
                    .foregroundColor(p.redSoft)
                    .padding(.top, EnvKit.rem(0.375))
                    .accessibilityElement(children: .combine)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: busy == nil ? EnvKit.rem(0.375) : EnvKit.rem(0.5)) {
                if let busy {
                    EnvSpinner(color: p.txt2)
                    Text(busy).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt2).lineLimit(1)
                } else {
                    trailing
                    if EnvAction.any(actions) {
                        EnvMoreButton(actions: actions, help: L("env.kit.actions", ["name": person.name]))
                    }
                }
            }
        }
        .padding(.vertical, EnvKit.rem(0.5))
        .padding(.leading, EnvKit.rem(1))
        .padding(.trailing, EnvKit.rem(0.875))
        .frame(minHeight: EnvKit.rem(3.5))
        .opacity(busy == nil ? 1 : 0.62)
        .contentShape(Rectangle())
        .envContextMenu(busy == nil ? actions : [])
        .envSurface(surface ?? p.winTop)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(busy == nil ? [] : .updatesFrequently)
        .modifier(EnvRowActions(actions: busy == nil ? actions : []))
    }
}

extension EnvPersonRow where Trailing == EmptyView {
    init(person: EnvPerson, me: Bool = false, pending: Bool = false, role: EnvRole? = nil, detail: String? = nil, busy: String? = nil,
         error: String? = nil, onRetry: (() -> Void)? = nil, actions: [EnvAction] = []) {
        self.init(person: person, me: me, pending: pending, role: role, detail: detail, busy: busy, error: error, onRetry: onRetry, actions: actions) { EmptyView() }
    }
}

/// A row's actions as VoiceOver actions too.
private struct EnvRowActions: ViewModifier {
    let actions: [EnvAction]
    func body(content: Content) -> some View {
        actions.filter { !$0.isSeparator && $0.enabled }.reduce(AnyView(content)) { view, a in
            AnyView(view.accessibilityAction(named: Text(a.title), a.run))
        }
    }
}

// MARK: - Choosing: segmented, checkbox, radio, search, friend tiles

/// Equal widths for every segment (the mock's `grid-auto-columns: 1fr`).
private struct EnvEqualWidths: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let sizes = subviews.map { $0.sizeThatFits(.unspecified) }
        return CGSize(width: (sizes.map(\.width).max() ?? 0) * CGFloat(subviews.count), height: sizes.map(\.height).max() ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let w = bounds.width / CGFloat(max(subviews.count, 1))
        for (i, s) in subviews.enumerated() {
            s.place(at: CGPoint(x: bounds.minX + w * CGFloat(i), y: bounds.minY), proposal: ProposedViewSize(width: w, height: bounds.height))
        }
    }
}

/// The glass segmented control (`.ev-seg`): one thumb slides under the chosen segment (0.3 s spring, still under Reduce Motion).
/// Kişiler 4 · Geçmiş; with `small`, the history's filter.
struct EnvSegmented<Value: Hashable>: View {
    struct Item: Identifiable {
        let value: Value
        let title: String
        var count: Int? = nil
        /// Something new behind it.
        var dot = false
        var id: Value { value }
        init(_ value: Value, _ title: String, count: Int? = nil, dot: Bool = false) {
            self.value = value
            self.title = title
            self.count = count
            self.dot = dot
        }
    }

    @Binding var selection: Value
    let items: [Item]
    var small = false
    @Environment(\.envPalette) private var p
    @Environment(\.accessibilityReduceMotion) private var reduce
    @Namespace private var ns

    var body: some View {
        EnvEqualWidths {
            ForEach(items) { item in segment(item) }
        }
        .padding(EnvKit.rem(0.1875))
        .background(Capsule().fill(p.glass))
        // The rim is drawing only: hit-tested, it took clicks along the control's middle line (Geçmiş did not open).
        .overlay(Capsule().strokeBorder(p.hair, lineWidth: 1).allowsHitTesting(false))
        .overlay(Capsule().strokeBorder(LinearGradient(stops: [.init(color: p.hi.opacity(0.12), location: 0), .init(color: p.hi.opacity(0), location: 0.25)],
                                                       startPoint: .top, endPoint: .bottom), lineWidth: 1).allowsHitTesting(false))
        .shadow(color: .black.opacity(0.22), radius: EnvKit.rem(0.5), y: EnvKit.rem(0.25))
        .fixedSize()
    }

    private func segment(_ item: Item) -> some View {
        let on = item.value == selection
        let size = EnvKit.rem(small ? 0.75 : 0.8125)
        return Button {
            withAnimation(reduce ? nil : EnvMotion.segment) { selection = item.value }
        } label: {
            HStack(spacing: EnvKit.rem(0.375)) {
                Text(item.title).font(.env(size, .semibold)).foregroundColor(on ? p.hi : p.txt2)
                if let n = item.count { Text("\(n)").font(.env(size, .medium)).monospacedDigit().foregroundColor(on ? p.accentPale : p.txt3) }
                if item.dot {
                    Circle().fill(p.accent).frame(width: EnvKit.rem(0.375), height: EnvKit.rem(0.375)).shadow(color: p.accent.opacity(0.9), radius: EnvKit.rem(0.1875))
                }
            }
            .lineLimit(1)
            .padding(.horizontal, EnvKit.rem(small ? 0.75 : 1.0625))
            .frame(maxWidth: .infinity)
            .frame(height: EnvKit.rem(small ? 1.5 : 1.875))
            .background {
                if on {
                    Capsule().fill(LinearGradient(colors: [p.accent.opacity(0.48), p.accent.opacity(0.28)], startPoint: .top, endPoint: .bottom))
                        .overlay(Capsule().strokeBorder(p.accent.opacity(0.62), lineWidth: 1))
                        .overlay(Capsule().strokeBorder(LinearGradient(stops: [.init(color: .white.opacity(0.2), location: 0), .init(color: .white.opacity(0), location: 0.3)],
                                                                       startPoint: .top, endPoint: .bottom), lineWidth: 1))
                        .shadow(color: p.accent.opacity(0.2), radius: EnvKit.rem(0.5))
                        .matchedGeometryEffect(id: "thumb", in: ns)
                }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(item.count.map { "\(item.title), \($0)" } ?? item.title)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A checkbox (`.ev-cb`): a rounded square, the accent when on with an ink tick that pops in. `round` for the friend tiles.
/// Drawing only: the row or tile around it is what's pressed and what VoiceOver reads.
struct EnvCheckbox: View {
    let on: Bool
    var round = false
    @Environment(\.envPalette) private var p
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        let s = EnvKit.rem(1.125)
        let shape = RoundedRectangle(cornerRadius: round ? s / 2 : EnvKit.rem(0.3125), style: .continuous)
        ZStack {
            shape.fill(on ? p.accent : p.deep.opacity(0.5))
            shape.strokeBorder(on ? Color.white.opacity(0.25) : p.dim, lineWidth: on ? 1 : 1.5)
            Image(systemName: "checkmark").font(.system(size: s * 0.55, weight: .heavy)).foregroundColor(p.ink)
                .opacity(on ? 1 : 0)
                .scaleEffect(on ? 1 : 0.6)
                .animation(reduce ? nil : EnvMotion.tick, value: on)
        }
        .frame(width: s, height: s)
        .animation(reduce ? nil : EnvMotion.chip, value: on)
        .accessibilityHidden(true)
    }
}

/// A radio (`.ev-radio`): a ring; the accent with an ink dot when on.
struct EnvRadio: View {
    let on: Bool
    @Environment(\.envPalette) private var p
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        let s = EnvKit.rem(1.125)
        ZStack {
            Circle().fill(on ? p.accent : .clear)
            Circle().strokeBorder(on ? Color.white.opacity(0.25) : p.dim, lineWidth: on ? 1 : 1.5)
            Circle().fill(p.ink).frame(width: EnvKit.rem(0.5), height: EnvKit.rem(0.5))
                .scaleEffect(on ? 1 : 0.001)
                .animation(reduce ? nil : EnvMotion.tick, value: on)
        }
        .frame(width: s, height: s)
        .accessibilityHidden(true)
    }
}

/// The search field (`.ev-field`): a deep well with a magnifier, the placeholder dim, a key hint at its end ("⌘F"). `focused`:
/// bind it to move focus here (⌘F).
struct EnvSearchField: View {
    @Binding var text: String
    let placeholder: String
    var hint: String? = nil
    var height: CGFloat = EnvKit.rem(2)
    var focused: FocusState<Bool>.Binding? = nil
    @FocusState private var own: Bool
    @Environment(\.envPalette) private var p

    var body: some View {
        let isFocused = focused?.wrappedValue ?? own
        let shape = RoundedRectangle(cornerRadius: EnvKit.rem(0.625), style: .continuous)
        HStack(spacing: EnvKit.rem(0.5)) {
            Image(systemName: "magnifyingglass").font(.system(size: EnvKit.rem(0.75), weight: .medium)).foregroundColor(p.txt3)
            ZStack(alignment: .leading) {
                if text.isEmpty {
                    Text(placeholder).font(.env(EnvKit.rem(0.8125))).foregroundColor(p.dim).lineLimit(1).allowsHitTesting(false)
                }
                field
            }
            if let hint, text.isEmpty { Text(hint).font(.env(EnvKit.rem(0.6875), .semibold)).foregroundColor(p.dim) }
        }
        .padding(.horizontal, EnvKit.rem(0.75))
        .frame(height: height)
        .background(shape.fill(p.deep.opacity(0.45)))
        .overlay(shape.strokeBorder(isFocused ? p.accent.opacity(0.6) : p.hair2, lineWidth: 1))
        .background(shape.stroke(p.accent.opacity(isFocused ? 0.18 : 0), lineWidth: 6))
    }

    @ViewBuilder
    private var field: some View {
        let f = TextField("", text: $text)
            .textFieldStyle(.plain)
            .font(.env(EnvKit.rem(0.8125)))
            .foregroundColor(p.hi)
            .accessibilityLabel(placeholder)
        if let focused { f.focused(focused) } else { f.focused($own) }
    }
}

/// A friend as a tile (`.ev-ft`, the Share sheet's and Kişi ekle's grid): face, name and #tag, a round check. The whole tile is
/// the hit area; a checked one glows. `already`: in the share already, dimmed and not pickable.
struct EnvFriendTile: View {
    let person: EnvPerson
    let checked: Bool
    var already = false
    let toggle: () -> Void
    @Environment(\.envPalette) private var p
    @State private var hover = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: EnvKit.rem(0.75), style: .continuous)
        Button(action: toggle) {
            HStack(spacing: EnvKit.rem(0.625)) {
                EnvAvatar(person, size: EnvKit.rem(2))
                VStack(alignment: .leading, spacing: EnvKit.rem(0.125)) {
                    Text(person.name).font(.env(EnvKit.rem(0.8125), .semibold)).foregroundColor(p.hi).lineLimit(1).truncationMode(.tail)
                    if let tag = EnvKit.tag(person.tag) { Text(tag).font(.env(EnvKit.rem(0.6875), .medium, mono: true)).foregroundColor(p.txt3) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                EnvCheckbox(on: checked || already, round: true)
            }
            .padding(.leading, EnvKit.rem(0.625))
            .padding(.trailing, EnvKit.rem(0.75))
            .frame(height: EnvKit.rem(3.25))
            .background(shape.fill(checked ? AnyShapeStyle(p.sel) : AnyShapeStyle(hover && !already ? p.raise2 : p.raise)))
            .overlay(shape.strokeBorder(checked ? p.selRing : hover && !already ? p.hair2 : p.hair, lineWidth: 1))
            .shadow(color: checked ? p.accent.opacity(0.14) : .clear, radius: EnvKit.rem(0.625))
            .contentShape(shape)
            .envSurface(p.winTop)
        }
        .buttonStyle(EnvPressScale())
        .help(person.name)
        .disabled(already)
        .opacity(already ? 0.5 : 1)
        .onHover { hover = $0 }
        .envAnimation(EnvMotion.hover, value: hover)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([person.name, EnvKit.tag(person.tag)].compactMap { $0 }.joined(separator: " "))
        .accessibilityAddTraits(checked || already ? [.isButton, .isSelected] : .isButton)
    }
}

/// Pressed: 0.985 (a tile).
private struct EnvPressScale: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.985 : 1)
    }
}

/// Friends four to a row (`.ev-grid`), every one visible: no scrolling box of its own.
struct EnvFriendGrid: View {
    let people: [EnvPerson]
    let checked: Set<String>
    var already: Set<String> = []
    var columns = 4
    let toggle: (EnvPerson) -> Void

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: EnvKit.rem(0.5)), count: columns), spacing: EnvKit.rem(0.5)) {
            ForEach(people, id: \.id) { person in
                EnvFriendTile(person: person, checked: checked.contains(person.id), already: already.contains(person.id)) { toggle(person) }
            }
        }
    }
}


// MARK: - Wrapping

/// Chips and tags that wrap onto the next line.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let w = proposal.width ?? 400
        var x: CGFloat = 0, y: CGFloat = 0, rowH: CGFloat = 0, maxX: CGFloat = 0
        for s in subviews {
            let sz = s.sizeThatFits(.unspecified)
            if x > 0 && x + sz.width > w { y += rowH + spacing; x = 0; rowH = 0 }
            x += sz.width + spacing
            rowH = max(rowH, sz.height)
            maxX = max(maxX, x - spacing)
        }
        return CGSize(width: maxX, height: y + rowH)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, rowH: CGFloat = 0
        for s in subviews {
            let sz = s.sizeThatFits(.unspecified)
            if x > bounds.minX && x + sz.width > bounds.maxX { y += rowH + spacing; x = bounds.minX; rowH = 0 }
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(sz))
            x += sz.width + spacing
            rowH = max(rowH, sz.height)
        }
    }
}
