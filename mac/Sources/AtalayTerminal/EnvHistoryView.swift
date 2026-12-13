import AppKit
import SwiftUI

// A share's history (araştırma/ortak-env/mock, screen 3): who changed what, when, as a timeline grouped by day. It is the hub's
// "Geçmiş" segment, under the hub's head and inside its scroll view (no scroll view of its own). Values arrive decrypted and stay
// in memory, masked until asked for one row at a time, and never shown at all while the streamer mode is on.

// MARK: - The model

enum HistoryFilter: Hashable {
    case all, variables, people

    func keeps(_ e: EnvLogEntry) -> Bool {
        switch self {
        case .all: return true
        case .variables: return e.kind.hasPrefix("var_")
        case .people: return !e.kind.hasPrefix("var_")
        }
    }
}

@MainActor
final class HistoryModel: ObservableObject {
    let id: String
    @Published var entries: [EnvLogEntry] = []
    @Published var more = false
    @Published var loading = false
    @Published var loaded = false
    @Published var error: String?
    @Published var revealed = Set<String>()
    @Published var gone = false
    @Published var filter: HistoryFilter = .all
    /// The entry whose "Geri al" is asking to be sure.
    @Published var confirming: String?
    /// The entry just brought back: its row is washed in the accent, fading.
    @Published var restored: String?
    private var lastRefresh = Date.distantPast
    private var want = false
    private var timerOn = false
    private var backoff = 0.0
    var closed = false

    /// Every history on screen, for the streamer switch.
    private static let live = NSHashTable<HistoryModel>.weakObjects()

    init(id: String) {
        self.id = id
        Self.live.add(self)
    }

    /// Streamer mode turned on: every shown value hides at once, the open confirm closes, and the names redraw.
    static func streamerChanged(_ on: Bool) {
        for m in live.allObjects {
            if on { m.revealed = []; m.confirming = nil }
            m.objectWillChange.send()
        }
    }

    /// Ask for the newest lines. Asks that come while one runs or inside 1.5 s are not lost: one more run follows them.
    func refresh() { want = true; pump() }

    private func pump() {
        guard want, !loading, !gone, !closed else { return }
        let wait = max(1.5, backoff) - Date().timeIntervalSince(lastRefresh)
        if wait > 0 {
            if !timerOn {
                timerOn = true
                Task { try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000)); timerOn = false; pump() }
            }
            return
        }
        want = false
        lastRefresh = Date()
        loading = true
        Task {
            await load()
            loading = false
            loaded = true
            pump()
        }
    }

    /// The first page, then older pages until the line that was on top is reached (one change can add many lines).
    private func load() async {
        var r = await EnvSync.shared.log(id, before: nil)
        if r.gone { markGone(); return }
        if let e = r.error { fail(e, retry: false); return }
        error = nil
        backoff = 0
        guard let oldTop = entries.first.flatMap({ Int64($0.id) }) else { entries = r.entries; more = r.more; return }
        var fresh = r.entries.filter { (Int64($0.id) ?? 0) > oldTop }
        var pages = 1
        while r.more, let last = r.entries.last, (Int64(last.id) ?? 0) > oldTop {
            if pages >= 6 { entries = fresh; more = true; return }
            r = await EnvSync.shared.log(id, before: last.id)
            if r.gone { markGone(); return }
            if let e = r.error { fail(e, retry: true); return }
            fresh += r.entries.filter { (Int64($0.id) ?? 0) > oldTop }
            pages += 1
        }
        entries = fresh + entries
    }

    private func fail(_ e: String, retry: Bool) {
        error = e
        backoff = backoff == 0 ? 1.5 : min(backoff * 2, 30)
        if retry { want = true }
    }

    func markGone() { gone = true; entries = []; more = false; revealed = []; confirming = nil }

    func older() {
        guard !loading, let last = entries.last else { return }
        loading = true
        Task {
            let r = await EnvSync.shared.log(id, before: last.id)
            loading = false
            if r.gone { markGone(); return }
            if let e = r.error { error = e; pump(); return }
            error = nil
            let known = Set(entries.map(\.id))
            entries += r.entries.filter { !known.contains($0.id) }
            more = r.more
            pump()
        }
    }

    func toggle(_ id: String) { if revealed.contains(id) { revealed.remove(id) } else { revealed.insert(id) } }
}

// MARK: - The filter

/// Hepsi · Değişkenler · Kişiler, the small segmented control at the right of the hub's Kişiler · Geçmiş row. Nothing while the
/// history is empty or gone (there is nothing to filter).
struct HistoryFilterPicker: View {
    @ObservedObject var model: HistoryModel

    var body: some View {
        if !model.gone, !model.entries.isEmpty {
            EnvSegmented(selection: $model.filter, items: [
                .init(.all, L("env.history.filter.all")),
                .init(.variables, L("env.history.filter.variables")),
                .init(.people, L("env.history.filter.people")),
            ], small: true)
            .accessibilityLabel(L("env.history.filter.a11y"))
        }
    }
}

// MARK: - Streamer aliases

/// What the shared env's windows show while the streamer mode is on: fixed made-up names, the same every time.
@MainActor
enum EnvAlias {
    /// Short made-up words for a variable's name (pseudonyms, not interface text: the same in every language).
    private static let words = ["AMBER", "RIVER", "NORTH", "PINE", "CEDAR", "MAPLE", "BIRCH", "EMBER", "CORAL", "DELTA", "ORBIT", "SOLAR",
                                "LUNAR", "STONE", "CLOUD", "FROST", "OCEAN", "MESA", "TIDE", "ASPEN"]

    /// A variable's name, keeping its tail ("STRIPE_KEY" → "AMBER_KEY"), the same every time (FNV-1a, as Streamer.fake).
    static func name(_ n: String) -> String {
        guard Streamer.on, !n.isEmpty else { return n }
        var h: UInt32 = 0x811c9dc5
        for unit in n.utf16 { h = (h ^ UInt32(unit)) &* 0x01000193 }
        let fake = words[Int(h % UInt32(words.count))]
        let parts = n.split(separator: "_", omittingEmptySubsequences: false)
        return parts.count > 1 ? fake + "_" + parts[parts.count - 1] : fake
    }

    /// A file's path: each folder a made-up project name; the env file's own name (".env", ".env.local") stays.
    static func path(_ path: String) -> String {
        guard Streamer.on, !path.isEmpty else { return path }
        var parts = path.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        for i in parts.indices.dropLast() where !parts[i].isEmpty { parts[i] = Streamer.fake("project", parts[i]) }
        return parts.joined(separator: "/")
    }

    /// A folder inside a project ("apps/web"): each part made up.
    static func dir(_ d: String) -> String {
        guard Streamer.on, !d.isEmpty else { return d }
        return d.split(separator: "/", omittingEmptySubsequences: false).map { $0.isEmpty ? "" : Streamer.fake("project", String($0)) }.joined(separator: "/")
    }

    /// "a, b ve c" in the interface's language.
    static func list(_ xs: [String]) -> String {
        let f = ListFormatter()
        f.locale = I18n.locale
        return f.string(from: xs) ?? xs.joined(separator: ", ")
    }

    /// A folder on this Mac, as the dashboard says it (~/code/<project>), else with ~ for home.
    static func folder(_ path: String) -> String { Streamer.on ? Streamer.folder(path) : tildify(path) }
}

// MARK: - The view

private enum Mark { static let actor = "\u{1}", target = "\u{2}", name = "\u{3}", path = "\u{4}" }

struct HistoryView: View {
    @ObservedObject var model: HistoryModel
    @ObservedObject var sync = EnvSync.shared
    /// The filter at the top right of the view itself; false when the hub puts `HistoryFilterPicker` in its own tab row.
    var filterInline = true
    @Environment(\.envPalette) private var p
    @Environment(\.accessibilityReduceMotion) private var reduce

    private static func parse(_ s: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: s)
    }

    private func dayTitle(_ d: Date) -> String {
        let cal = Calendar.current
        if cal.isDateInToday(d) { return L("env.history.today") }
        if cal.isDateInYesterday(d) { return L("env.history.yesterday") }
        let f = DateFormatter()
        f.locale = I18n.locale
        f.dateStyle = .long
        f.timeStyle = .none
        return f.string(from: d)
    }

    private func clock(_ d: Date, full: Bool) -> String {
        let f = DateFormatter()
        f.locale = I18n.locale
        f.dateStyle = full ? .long : .none
        f.timeStyle = full ? .medium : .short
        return f.string(from: d)
    }

    /// The filtered entries grouped by day, newest first.
    private var days: [(id: String, title: String, items: [EnvLogEntry])] {
        var out: [(id: String, title: String, items: [EnvLogEntry])] = []
        for e in model.entries where model.filter.keeps(e) {
            let t = Self.parse(e.at).map(dayTitle) ?? ""
            if let last = out.last, last.title == t { out[out.count - 1].items.append(e) } else { out.append((e.id, t, [e])) }
        }
        return out
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if model.gone || sync.share(model.id) == nil {
                quiet(icon: "person.crop.circle.badge.xmark", L("env.history.gone"))
            } else if !model.loaded {
                HStack(spacing: EnvKit.rem(0.5)) {
                    EnvSpinner(color: p.txt3)
                    Text(L("env.history.loading")).font(.env(EnvKit.rem(0.8125))).foregroundColor(p.txt3)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, EnvKit.rem(2.5))
            } else if model.entries.isEmpty {
                if let e = model.error { failure(e) } else { empty }
            } else {
                if filterInline {
                    HStack { Spacer(); HistoryFilterPicker(model: model) }.padding(.bottom, EnvKit.rem(1))
                }
                if Streamer.on { streamerBand.padding(.bottom, EnvKit.rem(1)) }
                timeline
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onAppear { model.closed = false; model.refresh() }
        .onDisappear { model.closed = true }
        .onChange(of: sync.share(model.id) == nil) { gone in if gone { model.markGone() } }
        .onChange(of: sync.share(model.id)?.seq) { _ in model.refresh() }
        .onChange(of: sync.share(model.id)?.members) { _ in model.refresh() }
    }

    // MARK: states

    /// Nobody changed anything yet: the project's orbit with an ember circling, and what will show up here.
    private var empty: some View {
        let s = sync.share(model.id)
        let title = s.map { sync.shown($0.title) } ?? ""
        return VStack(spacing: 0) {
            EnvOrbitHeader(letter: EnvProjectTile.letter(for: title), variant: s.map { EnvProjectTile.variant(for: $0.id) } ?? 0,
                           width: EnvKit.rem(15), ember: .synced)
                .padding(.bottom, EnvKit.rem(1.25))
            Text(L("env.history.empty.title")).font(.env(EnvKit.rem(1.375), .bold)).tracking(-0.02 * EnvKit.rem(1.375)).foregroundColor(p.hi)
            Text(L("env.history.empty.text")).font(.env(EnvKit.rem(0.875))).foregroundColor(p.txt2).lineSpacing(EnvKit.rem(0.875) * 0.3)
                .multilineTextAlignment(.center).frame(maxWidth: EnvKit.rem(26)).fixedSize(horizontal: false, vertical: true)
                .padding(.top, EnvKit.rem(0.5))
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, EnvKit.rem(2.5))
        .padding(.horizontal, EnvKit.rem(1))
    }

    private func quiet(icon: String, _ text: String) -> some View {
        VStack(spacing: EnvKit.rem(0.625)) {
            Image(systemName: icon).font(.system(size: EnvKit.rem(1.5), weight: .light)).foregroundColor(p.txt3)
            Text(text).font(.env(EnvKit.rem(0.875))).foregroundColor(p.txt2).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, EnvKit.rem(2.5))
    }

    private func failure(_ e: String) -> some View {
        HStack(spacing: EnvKit.rem(0.5)) {
            Image(systemName: "exclamationmark.triangle").font(.system(size: EnvKit.rem(0.8125)))
            Text(e).font(.env(EnvKit.rem(0.8125))).fixedSize(horizontal: false, vertical: true)
            EnvButton(L("env.kit.retry"), kind: .destructive, size: .xs) { model.refresh() }.padding(.leading, EnvKit.rem(0.25))
        }
        .foregroundColor(p.redSoft)
        .frame(maxWidth: .infinity)
        .padding(.vertical, EnvKit.rem(2))
    }

    /// Streamer mode: one line saying why nothing can be shown (`.ev-stream`).
    private var streamerBand: some View {
        let shape = RoundedRectangle(cornerRadius: EnvKit.rem(0.75), style: .continuous)
        return HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.625)) {
            Image(systemName: "eye.slash").font(.system(size: EnvKit.rem(0.8125), weight: .medium))
            (Text(L("env.history.streamer.title")).fontWeight(.semibold).foregroundColor(p.hi) + Text(" " + L("env.history.streamer.text")))
                .font(.env(EnvKit.rem(0.8125)))
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .foregroundColor(p.txt2)
        .padding(.vertical, EnvKit.rem(0.625))
        .padding(.horizontal, EnvKit.rem(0.875))
        .background(shape.fill(p.deep.opacity(0.42)))
        .overlay(shape.strokeBorder(p.hair2, lineWidth: 1))
        .accessibilityElement(children: .combine)
    }

    // MARK: the timeline

    private var timeline: some View {
        let groups = days
        // Only the newest change of a variable can be brought back (and only while the API still allows it, 14 days).
        var newest: [String: String] = [:]
        for e in model.entries.reversed() where e.kind == "var_changed" || e.kind == "var_deleted" {
            if let pth = e.path, let n = e.name { newest[pth + "\u{1}" + n] = e.id }
        }
        return VStack(alignment: .leading, spacing: 0) {
            LazyVStack(alignment: .leading, spacing: 0, pinnedViews: [.sectionHeaders]) {
                ForEach(Array(groups.enumerated()), id: \.element.id) { i, day in
                    Section {
                        ForEach(Array(day.items.enumerated()), id: \.element.id) { k, e in
                            row(e, last: k == day.items.count - 1, newest: newest)
                        }
                    } header: {
                        dayHeader(day.title, first: i == 0)
                    }
                }
            }
            if groups.isEmpty {
                Text(L("env.history.filter.none")).font(.env(EnvKit.rem(0.8125))).foregroundColor(p.txt3)
                    .frame(maxWidth: .infinity).padding(.vertical, EnvKit.rem(1.5))
            }
            if let e = model.error {
                HStack(spacing: EnvKit.rem(0.375)) {
                    Image(systemName: "exclamationmark.triangle").font(.system(size: EnvKit.rem(0.75)))
                    Text(e).font(.env(EnvKit.rem(0.75))).fixedSize(horizontal: false, vertical: true)
                }
                .foregroundColor(p.redSoft)
                .frame(maxWidth: .infinity)
                .padding(.top, EnvKit.rem(1))
            }
            if model.more {
                HStack {
                    Spacer()
                    EnvProgressButton(state: model.loading ? .busy : .idle, title: L("env.history.older"), busyTitle: L("env.history.loading"),
                                      successTitle: L("env.history.older"), kind: .secondary, size: .sm) { model.older() }
                    Spacer()
                }
                .padding(.top, EnvKit.rem(1))
            }
        }
    }

    /// A day's title (`.ev-day`): tracked capitals and a hairline to the end, pinned while its rows scroll under it.
    private func dayHeader(_ title: String, first: Bool) -> some View {
        EnvSectionHeader(title, rule: true)
            .padding(.top, EnvKit.rem(first ? 0.25 : 1.25))
            .padding(.bottom, EnvKit.rem(0.625))
            .padding(.horizontal, EnvKit.rem(0.25))
            // `.ev-day`: the window's colour (40 % of its top over its bottom) to 70 %, then clear, so rows fade under it when pinned.
            .background(ZStack { p.winBot; p.winTop.opacity(0.4) }
                .mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.7), .init(color: .clear, location: 1)],
                                     startPoint: .top, endPoint: .bottom)))
    }

    private func isValueKind(_ k: String) -> Bool { ["var_added", "var_changed", "var_deleted", "var_restored"].contains(k) }

    /// What a row says, after the API's kind: a flag turned on or off, an expired invite, an admin who stepped down.
    private func key(_ e: EnvLogEntry) -> String {
        let enabledOnly = e.oldEnabled != e.newEnabled && e.newEnabled != nil && (e.old == e.new || e.old == nil || e.new == nil)
        if e.kind == "invite_cancelled", e.actor == nil { return "invite_expired" }
        if e.kind == "admin_off", e.actor != nil, e.actor?.id == e.target?.id { return "admin_off_self" }
        if e.kind == "var_changed", enabledOnly { return e.newEnabled == true ? "var_on" : "var_off" }
        return e.kind
    }

    /// The ring icon of an event that is about the share rather than a value (`.ev-ev .sico`): icon, colour, a fainter ring.
    private func system(_ k: String) -> (icon: String, color: Color, faint: Bool)? {
        switch k {
        case "joined": return ("person.badge.plus", p.accentSoft, false)
        case "created": return ("arrow.triangle.2.circlepath", p.accentSoft, false)
        case "admin_on", "admin_off", "admin_off_self": return ("checkmark.shield", p.amber, false)
        case "invite_expired": return ("hourglass", p.txt3, true)
        case "invited": return ("envelope", p.txt2, false)
        case "file_added": return ("doc.badge.plus", p.txt2, false)
        case "file_removed": return ("doc", p.txt2, false)
        default: return nil
        }
    }

    private func row(_ e: EnvLogEntry, last: Bool, newest: [String: String]) -> some View {
        let d = Self.parse(e.at)
        let k = key(e)
        let sys = isValueKind(e.kind) ? nil : system(k) ?? (e.actor == nil ? ("person.crop.circle.badge.xmark", p.txt3, true) : nil)
        let valued = isValueKind(e.kind) && k != "var_on" && k != "var_off"
        let restorable: Int? = {
            guard !Streamer.on, e.kind == "var_changed" || e.kind == "var_deleted", let pth = e.path, let n = e.name,
                  newest[pth + "\u{1}" + n] == e.id else { return nil }
            return sync.restorableVersion(shareId: model.id, path: pth, name: n)
        }()
        let washed = model.restored == e.id
        return HStack(alignment: .top, spacing: EnvKit.rem(0.875)) {
            Group {
                if let sys {
                    Image(systemName: sys.icon).font(.system(size: EnvKit.rem(0.8125), weight: .medium)).foregroundColor(sys.color)
                        .frame(width: EnvKit.rem(2), height: EnvKit.rem(2))
                        .background(Circle().fill(p.deep.opacity(0.5)))
                        .overlay(Circle().strokeBorder(sys.faint ? p.faint : p.hair2, lineWidth: 1))
                } else {
                    EnvAvatar(e.actor ?? EnvPerson(id: "gone", name: L("env.history.deleted")), size: EnvKit.rem(2))
                }
            }
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.75)) {
                    sentence(e, key: k, quiet: sys != nil)
                        .lineSpacing(EnvKit.rem(0.8125) * 0.4)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text(d.map { clock($0, full: false) } ?? "").font(.env(EnvKit.rem(0.75))).monospacedDigit().foregroundColor(p.txt3)
                        .help(d.map { clock($0, full: true) } ?? "")
                        .accessibilityLabel(d.map { clock($0, full: true) } ?? "")
                }
                .padding(.top, EnvKit.rem(0.25))
                if valued {
                    if e.old == nil && e.new == nil {
                        Text(L("env.history.notKept")).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt3).padding(.top, EnvKit.rem(0.375))
                    } else {
                        HStack(spacing: EnvKit.rem(0.5)) {
                            valueBox(e)
                            if restorable != nil {
                                EnvButton(L("env.history.restore"), icon: "arrow.uturn.backward", size: .xs) {
                                    EnvMotion.run(EnvMotion.confirm) { model.confirming = model.confirming == e.id ? nil : e.id }
                                }
                                .help(L(e.kind == "var_deleted" ? "env.history.restore.help.deleted" : "env.history.restore.help"))
                                .accessibilityHint(L(e.kind == "var_deleted" ? "env.history.restore.help.deleted" : "env.history.restore.help"))
                            }
                        }
                        .padding(.top, EnvKit.rem(0.4375))
                    }
                }
                if let base = restorable, let pth = e.path, let n = e.name {
                    EnvInlineConfirm(isPresented: Binding(get: { model.confirming == e.id }, set: { if !$0 { model.confirming = nil } }),
                                     icon: "arrow.uturn.backward",
                                     title: L(e.kind == "var_deleted" ? "env.history.restore.title.deleted" : "env.history.restore.title", ["name": EnvAlias.name(n)]),
                                     message: L(e.kind == "var_deleted" ? "env.history.restore.text.deleted" : "env.history.restore.text"),
                                     confirmTitle: L("env.history.restore"), tone: .accent) {
                        sync.restore(shareId: model.id, path: pth, name: n, base: base)
                        model.confirming = nil
                        model.restored = e.id
                        // The warm wash fades over 1.2 s (none under Reduce Motion).
                        DispatchQueue.main.async { withAnimation(reduce ? nil : EnvMotion.restored) { model.restored = nil } }
                    }
                    .padding(.top, EnvKit.rem(0.5))
                }
            }
        }
        .padding(.vertical, EnvKit.rem(0.625))
        .padding(.leading, EnvKit.rem(0.25))
        .padding(.trailing, EnvKit.rem(0.5))
        .background(RoundedRectangle(cornerRadius: EnvKit.rem(0.75), style: .continuous).fill(p.accent.opacity(washed ? 0.22 : 0)))
        .overlay(alignment: .topLeading) {
            // The timeline: from under this row's face to the next row's.
            if !last {
                LinearGradient(colors: [p.hair2, p.hair2.opacity(0)], startPoint: .top, endPoint: .bottom)
                    .frame(width: 1)
                    .padding(.top, EnvKit.rem(2.75))
                    .padding(.bottom, -EnvKit.rem(0.625))
                    .offset(x: EnvKit.rem(1.25) - 0.5)
                    .allowsHitTesting(false)
            }
        }
        .accessibilityElement(children: .contain)
    }

    /// The value of a change (`.ev-val .box`): masked until the eye is pressed, old struck through → new. Under the streamer mode
    /// the eye is a lock and nothing can be shown.
    private func valueBox(_ e: EnvLogEntry) -> some View {
        let shown = !Streamer.on && model.revealed.contains(e.id)
        let shape = RoundedRectangle(cornerRadius: EnvKit.rem(0.5), style: .continuous)
        let help = Streamer.on ? L("env.history.streamer") : L(shown ? "env.history.hide" : "env.history.show")
        return HStack(spacing: EnvKit.rem(0.5)) {
            HStack(spacing: EnvKit.rem(0.5)) {
                switch e.kind {
                case "var_added": value(e.new, shown: shown, old: false)
                case "var_deleted": value(e.old, shown: shown, old: true)
                default:
                    if e.old != nil {
                        value(e.old, shown: shown, old: true)
                        Text("→").font(.env(EnvKit.rem(0.75), .medium, mono: true)).foregroundColor(p.accentSoft).fixedSize()
                    }
                    value(e.new, shown: shown, old: false)
                }
            }
            .id(shown)
            .transition(.asymmetric(insertion: .modifier(active: HistoryUnblur(radius: 4, opacity: 0.3), identity: HistoryUnblur(radius: 0, opacity: 1)), removal: .identity))
            Button { EnvMotion.run(EnvMotion.reveal) { model.toggle(e.id) } } label: {
                Image(systemName: Streamer.on ? "lock" : shown ? "eye.slash" : "eye")
                    .font(.system(size: EnvKit.rem(0.75), weight: .medium))
                    .frame(width: EnvKit.rem(1.5), height: EnvKit.rem(1.5))
                    .contentShape(Rectangle())
            }
            .buttonStyle(HistoryEyeStyle())
            .disabled(Streamer.on)
            .help(help)
            .accessibilityLabel(help)
        }
        .padding(.leading, EnvKit.rem(0.75))
        .padding(.trailing, EnvKit.rem(0.375))
        .frame(height: EnvKit.rem(1.875))
        .frame(maxWidth: EnvKit.rem(32), alignment: .leading)
        .background(shape.fill(p.deep.opacity(0.45)))
        .overlay(shape.strokeBorder(p.hair, lineWidth: 1))
        .fixedSize(horizontal: true, vertical: false)
    }

    @ViewBuilder
    private func value(_ v: String?, shown: Bool, old: Bool) -> some View {
        if !shown {
            Text("••••••••••").font(.env(EnvKit.rem(0.625), .regular, mono: true)).tracking(0.3 * EnvKit.rem(0.625)).foregroundColor(p.txt3)
                .fixedSize()
                .accessibilityLabel(L("env.history.masked"))
        } else if let v {
            Text(v).font(.env(EnvKit.rem(0.75), .medium, mono: true))
                .foregroundColor(old ? p.txt3 : p.hi)
                .strikethrough(old, color: p.red.opacity(0.6))
                .lineLimit(1).truncationMode(.tail)
                .frame(maxWidth: EnvKit.rem(13), alignment: .leading)
                .fixedSize(horizontal: v.count < 24, vertical: false)
                .textSelection(.enabled)
        } else {
            Text(L("env.history.notKept")).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt3).fixedSize()
        }
    }

    // MARK: words

    /// The sentence of an entry: its people in bold, its file in code type, its variable as a tag.
    private func sentence(_ e: EnvLogEntry, key k: String, quiet: Bool) -> Text {
        let gone = L("env.history.deleted")
        let known: Set<String> = ["created", "invited", "joined", "declined", "invite_cancelled", "removed", "left", "admin_on", "admin_off", "admin_off_self", "invite_expired",
                                  "file_added", "file_removed", "var_added", "var_changed", "var_on", "var_off", "var_deleted", "var_restored"]
        let raw = L(known.contains(k) ? "env.history.k." + k : "env.history.k.other", [
            "actor": Mark.actor, "target": Mark.target, "name": Mark.name, "path": Mark.path, "count": e.count ?? 0,
        ])
        let size = EnvKit.rem(0.8125)
        var out = AttributedString()
        var buf = ""
        func plain(_ s: String) {
            var a = AttributedString(s)
            a.swiftUI.font = .env(size)
            a.swiftUI.foregroundColor = quiet ? p.txt2 : p.txt
            out += a
        }
        func flush() { if !buf.isEmpty { plain(buf); buf = "" } }
        func person(_ s: String) {
            var a = AttributedString(s)
            a.swiftUI.font = .env(size, .semibold)
            a.swiftUI.foregroundColor = p.hi
            out += a
        }
        for ch in raw {
            switch String(ch) {
            case Mark.actor: flush(); person(e.actor?.name ?? gone)
            case Mark.target: flush(); person(e.target?.name ?? gone)
            case Mark.path:
                flush()
                var a = AttributedString(EnvAlias.path(e.path ?? ""))
                a.swiftUI.font = .env(EnvKit.rem(0.75), .medium, mono: true)
                a.swiftUI.foregroundColor = p.txt2
                out += a
            case Mark.name:
                flush()
                // `.ev-var`: thin spaces stand in for the tag's padding.
                var a = AttributedString("\u{2009}" + EnvAlias.name(e.name ?? "") + "\u{2009}")
                a.swiftUI.font = .env(EnvKit.rem(0.75), .semibold, mono: true)
                a.swiftUI.foregroundColor = p.accentPale
                a.swiftUI.backgroundColor = p.accent.opacity(0.14)
                out += a
            default: buf.append(ch)
            }
        }
        flush()
        return Text(out)
    }
}

/// A shown value comes in from a 4 pt blur (`ev-unblur`).
private struct HistoryUnblur: ViewModifier {
    let radius: CGFloat
    let opacity: Double
    func body(content: Content) -> some View { content.blur(radius: radius).opacity(opacity) }
}

/// The eye in a value box (`.ev-val .eye`): plain, the accent's wash on hover, faint when disabled.
private struct HistoryEyeStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { HistoryEye(label: configuration.label, pressed: configuration.isPressed) }
}

private struct HistoryEye<Label: View>: View {
    let label: Label
    let pressed: Bool
    @Environment(\.envPalette) private var p
    @Environment(\.isEnabled) private var enabled
    @State private var hover = false

    var body: some View {
        label
            .foregroundColor(!enabled ? p.faint : hover ? p.hi : p.txt2)
            .background(RoundedRectangle(cornerRadius: EnvKit.rem(0.375)).fill(hover && enabled ? p.accent.opacity(0.16) : .clear))
            .scaleEffect(pressed ? 0.94 : 1)
            .onHover { hover = $0 }
    }
}
