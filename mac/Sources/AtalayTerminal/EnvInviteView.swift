import AppKit
import Combine
import SwiftUI

// An invite to a shared env and where its files go on this Mac (araştırma/ortak-env/mock, screen 4). Three parts the hub shows in
// its detail pane, and the window that shows them on their own:
//   EnvInvitePane   the invite as a card: who, which project, its files and people, Aç / Reddet (mock-04-invite-card).
//   LinkView        "Dosyalar nereye gitsin?": the folder (found / several / none), a names-only preview, and "Projeme ekle",
//                   which is what accepts an invite (mock-04-accept-found/many/none). Opened from an offer ("Buraya ekle") too.
//   EnvAcceptedBand the band once it's added (mock-04-accept-done); LinkView shows it itself when nobody takes `onDone`.
// Values reach these only as far as they are needed (a count of names that differ); they stay in memory and go nowhere but the
// link the user asked for.

// MARK: - The hand-over: a face, a dashed arc, the project's waiting tile

/// The sender, an arc to the project, the project still dashed (`.ev-hand`). Decoration: VoiceOver reads the words next to it.
struct EnvHandoff: View {
    let from: EnvPerson
    let letter: String
    var variant: Int = 0
    var size: CGFloat = EnvKit.rem(3.5)
    @Environment(\.envPalette) private var p

    var body: some View {
        HStack(spacing: -EnvKit.rem(0.25)) {
            EnvAvatar(from, size: size)
            EnvHandoffArc().stroke(p.accentSoft, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, dash: [3, 4]))
                .overlay(EnvHandoffHead().stroke(p.accentSoft, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round)))
                .frame(width: EnvKit.rem(4.5), height: EnvKit.rem(2.5))
            EnvProjectTile(letter: letter, variant: variant, size: size, mode: .waiting)
        }
        .accessibilityHidden(true)
    }
}

/// The mock's arc, `M4 30 C 20 4, 52 4, 68 30` in a 72 × 40 box.
private struct EnvHandoffArc: Shape {
    func path(in r: CGRect) -> Path {
        let sx = r.width / 72, sy = r.height / 40
        var path = Path()
        path.move(to: CGPoint(x: r.minX + 4 * sx, y: r.minY + 30 * sy))
        path.addCurve(to: CGPoint(x: r.minX + 68 * sx, y: r.minY + 30 * sy),
                      control1: CGPoint(x: r.minX + 20 * sx, y: r.minY + 4 * sy), control2: CGPoint(x: r.minX + 52 * sx, y: r.minY + 4 * sy))
        return path
    }
}

/// Its arrowhead, `M62 24 l6 6 -8 2`.
private struct EnvHandoffHead: Shape {
    func path(in r: CGRect) -> Path {
        let sx = r.width / 72, sy = r.height / 40
        var path = Path()
        path.move(to: CGPoint(x: r.minX + 62 * sx, y: r.minY + 24 * sy))
        path.addLine(to: CGPoint(x: r.minX + 68 * sx, y: r.minY + 30 * sy))
        path.addLine(to: CGPoint(x: r.minX + 60 * sx, y: r.minY + 32 * sy))
        return path
    }
}

// MARK: - Small pieces of this screen

/// A count or a state as a small capsule (`.ev-pill`): plain, `.own` in the accent, `.admin` in amber.
private struct EnvInvitePill: View {
    enum Tone { case plain, own, warn }
    let text: String
    var icon: String? = nil
    var tone: Tone = .plain
    @Environment(\.envPalette) private var p

    var body: some View {
        let (fg, fill, ring): (Color, Color, Color) = {
            switch tone {
            case .plain: return (p.txt2, .clear, p.hair2)
            case .own: return (p.accentPale, p.accent.opacity(0.16), p.accent.opacity(0.42))
            case .warn: return (p.amber, p.amber.opacity(0.1), p.amber.opacity(0.32))
            }
        }()
        HStack(spacing: EnvKit.rem(0.3125)) {
            if let icon { Image(systemName: icon).font(.system(size: EnvKit.rem(0.625), weight: .bold)) }
            Text(text).font(.env(EnvKit.rem(0.6875), .semibold))
        }
        .foregroundColor(fg)
        .lineLimit(1)
        .padding(.horizontal, EnvKit.rem(0.5625))
        .frame(height: EnvKit.rem(1.375))
        .background(Capsule().fill(fill))
        .overlay(Capsule().strokeBorder(ring, lineWidth: 1))
        .fixedSize()
    }
}

/// Theirs or mine for one name (`.ev-pair`): two segments, the chosen one molten.
private struct EnvPairPicker: View {
    let name: String
    @Binding var mine: Bool
    @Environment(\.envPalette) private var p

    var body: some View {
        HStack(spacing: 0) {
            segment(L("env.invite.preview.theirs"), on: !mine) { mine = false }
            segment(L("env.invite.preview.keepMine"), on: mine) { mine = true }
        }
        .padding(EnvKit.rem(0.125))
        .background(Capsule().fill(p.deep.opacity(0.45)))
        .overlay(Capsule().strokeBorder(p.hair2, lineWidth: 1).allowsHitTesting(false))
        .fixedSize()
        .accessibilityElement(children: .contain)
        .accessibilityLabel(name)
    }

    private func segment(_ title: String, on: Bool, _ pick: @escaping () -> Void) -> some View {
        Button { EnvMotion.run(EnvMotion.chip, pick) } label: {
            Text(title).font(.env(EnvKit.rem(0.75), .semibold)).foregroundColor(on ? p.ink : p.txt)
                .padding(.horizontal, EnvKit.rem(0.75))
                .frame(height: EnvKit.rem(1.625))
                .background(Capsule().fill(on ? AnyShapeStyle(LinearGradient(colors: [p.accentSoft, p.accent], startPoint: .top, endPoint: .bottom)) : AnyShapeStyle(Color.clear)))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A variable's name as a tag in a sentence; `danger` in red.
@MainActor
private func varTag(_ name: String, danger: Bool = false, p: EnvPalette) -> AttributedString {
    var a = AttributedString("\u{2009}" + EnvAlias.name(name) + "\u{2009}")
    a.swiftUI.font = .env(EnvKit.rem(0.75), .semibold, mono: true)
    a.swiftUI.foregroundColor = danger ? p.redSoft : p.accentPale
    a.swiftUI.backgroundColor = danger ? p.red.opacity(0.14) : p.accent.opacity(0.12)
    return a
}

/// A sentence from a localized line with `{mark}` places: each place is filled with its styled run, the rest in `font`/`color`.
@MainActor
private func spliced(_ raw: String, font: Font, color: Color, _ runs: [String: AttributedString]) -> Text {
    var out = AttributedString()
    var rest = Substring(raw)
    while !rest.isEmpty {
        let next = runs.keys.compactMap { k in rest.range(of: k).map { (k, $0) } }.min { $0.1.lowerBound < $1.1.lowerBound }
        let upTo = next?.1.lowerBound ?? rest.endIndex
        if upTo > rest.startIndex {
            var a = AttributedString(String(rest[rest.startIndex..<upTo]))
            a.swiftUI.font = font
            a.swiftUI.foregroundColor = color
            out += a
        }
        guard let (k, r) = next else { break }
        out += runs[k] ?? AttributedString()
        rest = rest[r.upperBound...]
    }
    return Text(out)
}

private enum Mark { static let a = "\u{1}", b = "\u{2}" }

// MARK: - The invite as a card (the hub's pane for a waiting invite)

/// A waiting invite, read in full (mock-04-invite-card): the hand-over, who wants to share what, its files and the people in it,
/// and the two answers. Aç goes on to "Dosyalar nereye gitsin?"; nothing is accepted before "Projeme ekle" there.
struct EnvInvitePane: View {
    let share: EnvShare
    let onOpen: () -> Void
    let onDecline: () -> Void
    var declining = false
    @ObservedObject private var sync = EnvSync.shared
    @Environment(\.envPalette) private var p

    init(share: EnvShare, declining: Bool = false, onOpen: @escaping () -> Void, onDecline: @escaping () -> Void) {
        self.share = share
        self.declining = declining
        self.onOpen = onOpen
        self.onDecline = onDecline
    }

    var body: some View {
        let from = share.invitedBy ?? share.owner
        let title = sync.shown(share.title)
        // Everyone in it but me, the owner first (the owner isn't among `members`).
        let others = ([share.owner] + share.members.filter { $0.invited != true && $0.id != share.owner.id }.map(\.person)).filter { $0.id != sync.accountId }
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                ZStack {
                    RoundedRectangle(cornerRadius: EnvKit.rem(1.25), style: .continuous).fill(p.deep.opacity(0.45))
                    Ellipse().fill(EllipticalGradient(colors: [p.accent.opacity(0.2), p.accent.opacity(0)], center: .center, startRadiusFraction: 0, endRadiusFraction: 0.5))
                        .frame(width: EnvKit.rem(30), height: EnvKit.rem(14))
                    EnvHandoff(from: from, letter: EnvProjectTile.letter(for: title), variant: EnvProjectTile.variant(for: share.id), size: EnvKit.rem(4.5))
                }
                .frame(height: EnvKit.rem(12.5))
                .clipShape(RoundedRectangle(cornerRadius: EnvKit.rem(1.25), style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: EnvKit.rem(1.25), style: .continuous).strokeBorder(p.accent.opacity(0.28), lineWidth: 1))
                .padding(.bottom, EnvKit.rem(1.75))

                let size = EnvKit.rem(1.625)
                spliced(L("env.invite.card.title", ["name": Mark.a, "title": title]), font: .env(size, .bold), color: p.hi, [Mark.a: {
                    var a = AttributedString(from.name)
                    a.swiftUI.font = .env(size, .bold)
                    a.swiftUI.foregroundColor = p.accentPale
                    return a
                }()])
                .tracking(-0.02 * size)
                .lineSpacing(size * 0.12)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)

                Text(L(others.count <= 1 ? "env.invite.card.text.two" : "env.invite.card.text.many", ["files": L("env.share.files", ["count": share.files.count]), "vars": L("env.variables", ["count": share.vars])]))
                    .font(.env(EnvKit.rem(0.9375))).foregroundColor(p.txt2).lineSpacing(EnvKit.rem(0.9375) * 0.4)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, EnvKit.rem(0.75))

                EnvInviteChips(paths: share.paths, people: others)
                    .padding(.top, EnvKit.rem(1))

                HStack(spacing: EnvKit.rem(0.625)) {
                    EnvButton(L("env.invite.card.open"), kind: .primary, size: .lg, kbd: "↩", action: onOpen)
                        .keyboardShortcut(.defaultAction)
                    EnvProgressButton(state: declining ? .busy : .idle, title: L("env.invite.card.decline"), busyTitle: L("env.invite.card.declining"),
                                      successTitle: L("env.invite.card.decline"), kind: .secondary, size: .lg, action: onDecline)
                }
                .padding(.top, EnvKit.rem(1.75))

                HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.5)) {
                    Image(systemName: "lock").font(.system(size: EnvKit.rem(0.75)))
                    Text(L("env.invite.card.safe")).font(.env(EnvKit.rem(0.75))).fixedSize(horizontal: false, vertical: true)
                }
                .foregroundColor(p.txt3)
                .padding(.top, EnvKit.rem(1.5))
            }
            .frame(maxWidth: EnvKit.rem(40), alignment: .leading)
            .padding(.horizontal, EnvKit.rem(2.5))
            .padding(.top, EnvKit.rem(1))
            .padding(.bottom, EnvKit.rem(3))
            .frame(maxWidth: .infinity)
            .transition(.envRise)
        }
    }
}

/// The invite's files and the people already in it, as solid chips.
private struct EnvInviteChips: View {
    let paths: [String]
    let people: [EnvPerson]
    @Environment(\.envPalette) private var p

    var body: some View {
        EnvWrap(spacing: EnvKit.rem(0.375)) {
            ForEach(paths, id: \.self) { path in chip { Image(systemName: "doc").font(.system(size: EnvKit.rem(0.625), weight: .semibold)).foregroundColor(p.txt3); label(EnvAlias.path(path)) } }
            if !people.isEmpty {
                chip {
                    EnvFaceStack(people: people, max: 3, size: EnvKit.rem(1.125)).envSurface(p.winTop)
                    label(EnvAlias.list(people.prefix(3).map(\.name)))
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func label(_ s: String) -> some View {
        Text(s).font(.env(EnvKit.rem(0.75), .semibold, mono: true)).tracking(-0.01 * EnvKit.rem(0.75)).foregroundColor(p.txt2).lineLimit(1)
    }

    private func chip<C: View>(@ViewBuilder _ c: () -> C) -> some View {
        HStack(spacing: EnvKit.rem(0.3125)) { c() }
            .padding(.leading, EnvKit.rem(0.5)).padding(.trailing, EnvKit.rem(0.5))
            .frame(height: EnvKit.rem(1.625))
            .background(RoundedRectangle(cornerRadius: EnvKit.rem(0.4375)).fill(p.deep.opacity(0.3)))
            .overlay(RoundedRectangle(cornerRadius: EnvKit.rem(0.4375)).strokeBorder(p.hair2, lineWidth: 1))
            .fixedSize()
    }
}

/// Chips that wrap onto the next line.
private struct EnvWrap: Layout {
    var spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let w = proposal.width ?? .infinity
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

// MARK: - Where the files go: the model

@MainActor
final class LinkModel: ObservableObject {
    struct Preview: Identifiable {
        var id: String { path }
        var path: String
        var creates = false
        var noFolder: String?
        var total = 0
        var same = 0
        var different: [String] = []
        var mine: [String] = []
        var danger: [String] = []
        /// An invite not accepted yet: the share's values aren't on this Mac, so only whether the file is here is known.
        var blind = false
    }

    /// What adding did, for the band that says so.
    struct Outcome: Equatable {
        var root: String
        var updated: [String]
        var created: [String]
        var kept: [String]
    }

    enum Phase: Equatable { case choosing, adding, done }

    private(set) var share: EnvShare
    /// The share's variables (one pull); nil for an invite until "Projeme ekle" accepts it.
    private(set) var snapshot: [String: [String: EnvRemote]]?
    /// True once this account is a member (accepted here or elsewhere), even if the pull after accepting failed.
    private(set) var joined = false
    private var streamerSub: AnyCancellable?
    let sync = EnvSync.shared
    @Published var candidates: [(known: EnvSync.Known, same: Bool)] = []
    @Published var root: String?
    @Published var previews: [Preview] = []
    @Published var keepMine = Set<String>()
    @Published var danger = Set<String>()
    @Published var linkedElsewhere = false
    @Published var searched = false
    @Published var phase: Phase = .choosing
    /// Accepted, and some names differ (or would run code): the choices are on screen, a second "Projeme ekle" adds.
    @Published var asking = false
    @Published var error: String?
    @Published var outcome: Outcome?
    /// "İstemiyorum" asking to be sure, and its call running.
    @Published var leaving = false
    @Published var leaveBusy = false
    @Published var leaveError: String?
    var close: () -> Void = {}
    /// The hub shows its own "done" (the share's People with `EnvAcceptedBand` on top); without it this view shows one.
    var onDone: ((Outcome) -> Void)?
    /// "Env'i aç" on the band (the folder): hidden without it.
    var onOpenEnv: ((String) -> Void)?
    private let preselect: String?
    /// Opened by an invite: only then may "I don't want this" leave the share (for everyone's computers of this account).
    let invite: Bool
    private var run = 0

    /// An accepted share (an invite accepted elsewhere, or an offer's "Buraya ekle"), with its variables pulled.
    init(share: EnvShare, snapshot: [String: [String: EnvRemote]], preselect: String?, invite: Bool) {
        self.share = share
        self.snapshot = snapshot
        self.joined = true
        self.preselect = preselect
        self.invite = invite
        watchStreamer()
    }

    /// A waiting invite: nothing accepted, nothing pulled.
    init(invite share: EnvShare) {
        self.share = share
        self.snapshot = nil
        self.joined = share.pending != true
        self.preselect = nil
        self.invite = true
        watchStreamer()
    }

    /// Streamer mode switched on: redraw so real paths and titles hide at once.
    private func watchStreamer() {
        streamerSub = NotificationCenter.default.publisher(for: .envStreamerChanged).sink { [weak self] _ in
            MainActor.assumeIsolated { self?.objectWillChange.send() }
        }
    }

    var accepted: Bool { snapshot != nil }

    /// The owner never leaves from here, and a share that was accepted already is only left alone on this folder.
    var canLeave: Bool { invite && share.owner.id != sync.accountId }

    func load() {
        sync.knownRoots { [self] roots in
            let m = sync.matches(share, among: roots)
            candidates = m.same.map { ($0, true) } + m.hint.map { ($0, false) }
            searched = true
            if let p = preselect { choose(p) } else if let first = m.same.first { choose(first.root) }
        }
    }

    func choose(_ path: String) {
        guard phase == .choosing else { return }
        let r = EnvSync.rootOf(path)
        if let other = sync.linkedRoots()[r], other != share.id { linkedElsewhere = true; return }
        linkedElsewhere = false
        root = r
        keepMine = []
        danger = []
        error = nil
        asking = false
        Task { await compute(r) }
    }

    func pickFolder() {
        let p = NSOpenPanel()
        p.canChooseDirectories = true
        p.canChooseFiles = false
        p.allowsMultipleSelection = false
        p.prompt = L("env.invite.folder.choose")
        guard p.runModal() == .OK, let url = p.url else { return }
        choose(url.path)
    }

    /// What adding would do to each file of the share in `root` (read off the main thread). Names and counts only.
    private func compute(_ root: String) async {
        run += 1
        let mine = run
        let paths = share.paths
        let snap = snapshot
        let out: [Preview] = await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                var out: [Preview] = []
                for path in paths {
                    var p = Preview(path: path)
                    let theirs = (snap?[path] ?? [:]).filter { !$0.value.deleted }
                    p.total = theirs.count
                    if let c = try? EnvFiles.read(path, in: root) {
                        let eff = EnvSync.effective(EnvFiles.parse(c.text))
                        if snap == nil {
                            p.blind = true
                        } else {
                            for (n, r) in theirs.sorted(by: { $0.key < $1.key }) {
                                let l = eff[n]
                                let same = l != nil && EnvSync.same(l!.value, r.value) && l!.enabled == r.enabled
                                if same { p.same += 1 } else if l != nil { p.different.append(n) }
                                if !same && EnvSync.isDangerous(n) { p.danger.append(n) }
                            }
                            p.mine = eff.keys.filter { theirs[$0] == nil }.sorted()
                        }
                    } else {
                        p.creates = true
                        let dir = (path as NSString).deletingLastPathComponent
                        if !dir.isEmpty {
                            var isDir: ObjCBool = false
                            if !(FileManager.default.fileExists(atPath: (root as NSString).appendingPathComponent(dir), isDirectory: &isDir) && isDir.boolValue) { p.noFolder = dir }
                        }
                        p.danger = theirs.keys.filter(EnvSync.isDangerous).sorted()
                    }
                    out.append(p)
                }
                done.resume(returning: out)
            }
        }
        guard mine == run, self.root == root else { return }
        previews = out
    }

    private static func key(_ path: String, _ n: String) -> String { path + "\u{1}" + n }

    func keeps(_ path: String, _ n: String) -> Bool { keepMine.contains(Self.key(path, n)) }
    func setKeep(_ path: String, _ n: String, _ on: Bool) { if on { keepMine.insert(Self.key(path, n)) } else { keepMine.remove(Self.key(path, n)) } }
    func adds(_ path: String, _ n: String) -> Bool { danger.contains(Self.key(path, n)) }
    func setAdd(_ path: String, _ n: String, _ on: Bool) { if on { danger.insert(Self.key(path, n)) } else { danger.remove(Self.key(path, n)) } }

    /// "Projeme ekle". An invite is accepted here (this is what says yes), its variables pulled once; when names differ from this
    /// folder's (or would run code) the choices are shown first and a second press adds. Then the folder is linked.
    func add() {
        guard let root, phase == .choosing else { return }
        error = nil
        if accepted { return finish(root) }
        phase = .adding
        Task {
            let r = await sync.acceptInvite(share.id)
            if let s = r.share { share = s; joined = true }
            guard let snap = r.snapshot else {
                phase = .choosing
                error = r.error ?? L("env.share.err.failed")
                return
            }
            snapshot = snap
            await compute(root)
            guard self.root == root else { phase = .choosing; return }
            if previews.contains(where: { !$0.different.isEmpty || !$0.danger.isEmpty }) {
                phase = .choosing
                asking = true
            } else {
                finish(root)
            }
        }
    }

    private func finish(_ root: String) {
        var mine = Set<String>()
        var kept: [String] = []
        for p in previews {
            for n in p.different where keepMine.contains(Self.key(p.path, n)) { mine.insert(Self.key(p.path, n)); kept.append(n) }
            kept += p.mine
        }
        sync.link(share.id, root: root, initial: EnvInitial(auto: false, link: true, mine: mine, danger: danger))
        let ok = previews.filter { $0.noFolder == nil }
        let done = Outcome(root: root, updated: ok.filter { !$0.creates }.map(\.path), created: ok.filter(\.creates).map(\.path), kept: kept.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } })
        outcome = done
        EnvMotion.run(EnvMotion.pane) { phase = .done }
        onDone?(done)
    }

    /// "İstemiyorum", once sure: a waiting invite is declined; an accepted one is left (for every computer of this account).
    func leave() {
        guard canLeave, !leaveBusy else { return }
        if !joined {
            sync.invite(share.id, "decline")
            close()
            return
        }
        leaveBusy = true
        leaveError = nil
        Task {
            if let me = sync.accountId, let e = await sync.removeMember(share.id, member: me) {
                leaveBusy = false
                leaveError = e
                return
            }
            leaveBusy = false
            close()
        }
    }

    /// "Not here": this folder only; the share stays everywhere else and the offer for this folder is not made again.
    func notHere() {
        if let root { sync.dismissOffer(share.id, root: root) }
        close()
    }
}

// MARK: - Where the files go: the view

private struct EnvLinkHeights: PreferenceKey {
    static var defaultValue: [String: CGFloat] = [:]
    static func reduce(value: inout [String: CGFloat], nextValue: () -> [String: CGFloat]) { value.merge(nextValue()) { $1 } }
}

/// "Dosyalar nereye gitsin?" (the hub's detail for an opened invite, or its own window): the folder, the preview, and the one
/// primary action. Its footer stays at the bottom while the content is taller than the pane (`.ev-foot`, sticky).
struct LinkView: View {
    @ObservedObject var model: LinkModel
    @ObservedObject var sync = EnvSync.shared
    @Environment(\.envPalette) private var p
    @State private var heights: [String: CGFloat] = [:]

    var body: some View {
        GeometryReader { g in
            let pinned = (heights["content"] ?? 0) + (heights["foot"] ?? 0) > g.size.height
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    content
                        .background(GeometryReader { c in Color.clear.preference(key: EnvLinkHeights.self, value: ["content": c.size.height]) })
                    if !pinned { foot }
                }
                .frame(maxWidth: EnvKit.rem(47) - EnvKit.rem(5), alignment: .leading)
                .padding(.horizontal, EnvKit.rem(2.5))
                .frame(maxWidth: .infinity)
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if pinned {
                    foot
                        .frame(maxWidth: EnvKit.rem(47) - EnvKit.rem(5))
                        .padding(.horizontal, EnvKit.rem(2.5))
                        .frame(maxWidth: .infinity)
                        .background(LinearGradient(stops: [.init(color: p.winBot.opacity(0), location: 0), .init(color: p.winBot, location: 0.35)],
                                                   startPoint: .top, endPoint: .bottom))
                }
            }
            .onPreferenceChange(EnvLinkHeights.self) { heights.merge($0) { $1 } }
        }
        .onAppear { if !model.searched { model.load() } }
    }

    // MARK: content

    @ViewBuilder
    private var content: some View {
        if model.phase == .done, let o = model.outcome {
            done(o)
        } else {
            VStack(alignment: .leading, spacing: 0) {
                head
                section(L("env.invite.folder"), trailing: model.candidates.count > 1 ? L("env.invite.folder.found", ["count": model.candidates.count]) : nil)
                folder
                if model.linkedElsewhere {
                    Label(L("env.invite.folder.linked"), systemImage: "exclamationmark.triangle").font(.env(EnvKit.rem(0.75))).foregroundColor(p.amber)
                        .padding(.top, EnvKit.rem(0.5)).padding(.horizontal, EnvKit.rem(0.25))
                }
                if model.root != nil, !model.previews.isEmpty {
                    section(L("env.invite.preview"), trailing: L("env.invite.preview.note"))
                    if model.asking { askBand.padding(.bottom, EnvKit.rem(0.625)) }
                    EnvCardList(model.previews, id: \.id) { preview($0) }
                        .envSurface(p.winTop)
                }
            }
            .padding(.top, EnvKit.rem(1.25))
            .transition(.envRise)
        }
    }

    private var head: some View {
        let s = model.share
        let from = s.invitedBy ?? s.owner
        let title = sync.shown(s.title)
        let size = EnvKit.rem(0.75)
        return HStack(spacing: EnvKit.rem(1.75)) {
            EnvHandoff(from: from, letter: EnvProjectTile.letter(for: title), variant: EnvProjectTile.variant(for: s.id), size: EnvKit.rem(3))
            VStack(alignment: .leading, spacing: EnvKit.rem(0.375)) {
                Text(L("env.invite.title")).font(.env(EnvKit.rem(1.375), .bold)).tracking(-0.02 * EnvKit.rem(1.375)).foregroundColor(p.hi)
                    .accessibilityAddTraits(.isHeader)
                HStack(spacing: EnvKit.rem(0.875)) {
                    spliced(L("env.invite.from", ["name": Mark.a, "title": title]), font: .env(size), color: p.txt2, [Mark.a: {
                        var a = AttributedString(from.name)
                        a.swiftUI.font = .env(size, .semibold)
                        a.swiftUI.foregroundColor = p.hi
                        return a
                    }()])
                    dot
                    fact(s.files.count, L("env.share.files", ["count": s.files.count]))
                    dot
                    fact(s.vars, L("env.variables", ["count": s.vars]))
                }
                .lineLimit(1)
            }
        }
        .padding(.top, EnvKit.rem(0.25))
        .padding(.bottom, EnvKit.rem(1.75))
    }

    private var dot: some View { Circle().fill(p.faint).frame(width: 3, height: 3) }

    /// "**2** dosya": the number in bold, the rest of the localized words as they come.
    private func fact(_ n: Int, _ words: String) -> some View {
        let num = "\(n)"
        let size = EnvKit.rem(0.75)
        guard let r = words.range(of: num) else { return Text(words).font(.env(size)).foregroundColor(p.txt2) }
        return Text(words[..<r.lowerBound]).font(.env(size)).foregroundColor(p.txt2)
            + Text(num).font(.env(size, .semibold)).foregroundColor(p.hi)
            + Text(words[r.upperBound...]).font(.env(size)).foregroundColor(p.txt2)
    }

    private func section(_ title: String, trailing: String?) -> some View {
        EnvSectionHeader(title: title) {
            if let trailing { Text(trailing).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt3).lineLimit(1) }
        }
        .padding(.horizontal, EnvKit.rem(0.25))
        .padding(.top, EnvKit.rem(1.75))
        .padding(.bottom, EnvKit.rem(0.625))
    }

    // MARK: the folder

    @ViewBuilder
    private var folder: some View {
        let picked = model.root.flatMap { r in model.candidates.contains(where: { $0.known.root == r }) ? nil : r }
        if !model.searched {
            EnvCard {
                HStack(spacing: EnvKit.rem(0.625)) {
                    EnvSpinner(color: p.txt3)
                    Text(L("env.invite.folder.searching")).font(.env(EnvKit.rem(0.8125))).foregroundColor(p.txt2)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.vertical, EnvKit.rem(1)).padding(.horizontal, EnvKit.rem(1.125))
            }
        } else if model.candidates.isEmpty && model.root == nil {
            EnvCard {
                HStack(spacing: EnvKit.rem(1)) {
                    Image(systemName: "folder").font(.system(size: EnvKit.rem(0.875))).foregroundColor(p.txt3)
                        .frame(width: EnvKit.rem(2.5), height: EnvKit.rem(2.5))
                        .background(RoundedRectangle(cornerRadius: EnvKit.rem(0.75), style: .continuous).fill(p.deep.opacity(0.5)))
                        .overlay(RoundedRectangle(cornerRadius: EnvKit.rem(0.75), style: .continuous).strokeBorder(p.faint, style: StrokeStyle(lineWidth: 1, dash: [3, 2.5])))
                    VStack(alignment: .leading, spacing: EnvKit.rem(0.1875)) {
                        Text(L("env.invite.folder.none.title")).font(.env(EnvKit.rem(0.8125), .semibold)).foregroundColor(p.hi)
                        Text(L("env.invite.folder.none.text")).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt3).lineSpacing(EnvKit.rem(0.75) * 0.3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    EnvButton(L("env.invite.folder.choose"), icon: "folder", size: .sm) { model.pickFolder() }
                }
                .padding(.vertical, EnvKit.rem(1)).padding(.leading, EnvKit.rem(1.125)).padding(.trailing, EnvKit.rem(1))
            }
        } else {
            EnvCard {
                let many = model.candidates.count > 1
                ForEach(Array(model.candidates.enumerated()), id: \.element.known.root) { i, c in
                    if i > 0 { EnvHairline() }
                    option(c.known.root, same: c.same, why: c.same ? L(worktree(c.known.root) ? "env.invite.folder.same.worktree" : many ? "env.invite.folder.same" : "env.invite.folder.same.matched")
                                                                  : L("env.invite.folder.maybe.why"))
                }
                if let picked {
                    if !model.candidates.isEmpty { EnvHairline() }
                    option(picked, same: nil, why: L("env.invite.folder.picked"))
                }
                EnvHairline()
                HStack {
                    Spacer()
                    EnvButton(L("env.invite.folder.other"), icon: "folder", size: .xs) { model.pickFolder() }
                }
                .padding(.vertical, EnvKit.rem(0.5)).padding(.horizontal, EnvKit.rem(0.75))
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(L("env.invite.folder"))
        }
    }

    /// A worktree's `.git` is a file pointing at the main repository.
    private func worktree(_ root: String) -> Bool {
        var isDir: ObjCBool = false
        return FileManager.default.fileExists(atPath: (root as NSString).appendingPathComponent(".git"), isDirectory: &isDir) && !isDir.boolValue
    }

    /// One folder to pick (`.ev-opt`): radio, folder, path and why, and whether it's the same repo.
    private func option(_ root: String, same: Bool?, why: String) -> some View {
        let on = model.root == root
        return Button { EnvMotion.run(EnvMotion.tick) { model.choose(root) } } label: {
            HStack(spacing: EnvKit.rem(0.75)) {
                EnvRadio(on: on)
                Image(systemName: "folder").font(.system(size: EnvKit.rem(0.8125))).foregroundColor(p.accentSoft).frame(width: EnvKit.rem(1.25))
                VStack(alignment: .leading, spacing: EnvKit.rem(0.1875)) {
                    Text(EnvAlias.folder(root)).font(.env(EnvKit.rem(0.8125), .semibold, mono: true)).tracking(-0.01 * EnvKit.rem(0.8125)).foregroundColor(p.hi)
                        .lineLimit(1).truncationMode(.middle)
                    Text(why).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt3).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if let same {
                    EnvInvitePill(text: L(same ? "env.invite.folder.same" : "env.invite.folder.maybe"), icon: same ? "checkmark" : nil, tone: same ? .own : .plain)
                }
            }
            .padding(.vertical, EnvKit.rem(0.5)).padding(.leading, EnvKit.rem(1)).padding(.trailing, EnvKit.rem(0.875))
            .frame(minHeight: EnvKit.rem(3))
            .background(on ? AnyShapeStyle(LinearGradient(colors: [p.accent.opacity(0.16), p.accent.opacity(0.04)], startPoint: .leading, endPoint: .trailing)) : AnyShapeStyle(Color.clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(model.phase != .choosing)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }

    // MARK: the preview

    private var askBand: some View {
        HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.5)) {
            Image(systemName: "hand.point.right").font(.system(size: EnvKit.rem(0.75), weight: .semibold))
            Text(L("env.invite.ask")).font(.env(EnvKit.rem(0.75))).fixedSize(horizontal: false, vertical: true)
        }
        .foregroundColor(p.amber)
        .padding(.horizontal, EnvKit.rem(0.25))
        .accessibilityElement(children: .combine)
    }

    private func preview(_ pv: LinkModel.Preview) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: EnvKit.rem(0.5)) {
                Image(systemName: pv.creates ? "doc.badge.plus" : "doc").font(.system(size: EnvKit.rem(0.8125))).foregroundColor(p.txt).frame(width: EnvKit.rem(1))
                EnvPath(path: EnvAlias.path(pv.path), size: EnvKit.rem(0.8125), nameColor: p.hi, dirColor: p.hi)
                    .frame(maxWidth: .infinity, alignment: .leading)
                HStack(spacing: EnvKit.rem(0.375)) {
                    if pv.noFolder != nil {
                        EnvInvitePill(text: L("env.invite.preview.skipped"), icon: "exclamationmark.triangle", tone: .warn)
                    } else if pv.creates {
                        EnvInvitePill(text: L("env.invite.preview.create"), icon: "plus", tone: .own)
                    } else if pv.blind {
                        EnvInvitePill(text: L("env.invite.preview.here"), icon: "checkmark")
                    } else {
                        EnvInvitePill(text: L("env.invite.preview.same", ["count": pv.same]))
                        if !pv.different.isEmpty { EnvInvitePill(text: L("env.invite.preview.different", ["count": pv.different.count]), tone: .warn) }
                        if !pv.mine.isEmpty { EnvInvitePill(text: L("env.invite.preview.mine", ["count": pv.mine.count])) }
                    }
                }
            }
            if let dir = pv.noFolder {
                what("exclamationmark.triangle", L("env.invite.preview.noFolder", ["dir": EnvAlias.dir(dir), "file": (pv.path as NSString).lastPathComponent]), warn: true)
            } else if pv.creates {
                what("info.circle", pv.blind || !model.accepted ? L("env.invite.preview.createdBlind", ["file": (pv.path as NSString).lastPathComponent])
                                                                 : L("env.invite.preview.created", ["file": (pv.path as NSString).lastPathComponent, "vars": L("env.variables", ["count": pv.total])]))
            } else if pv.blind {
                what("info.circle", L("env.invite.preview.compare"))
            }
            ForEach(pv.different, id: \.self) { n in
                HStack(spacing: EnvKit.rem(0.75)) {
                    Text(varTag(n, p: p)).frame(maxWidth: .infinity, alignment: .leading)
                    EnvPairPicker(name: EnvAlias.name(n), mine: Binding(get: { model.keeps(pv.path, n) }, set: { model.setKeep(pv.path, n, $0) }))
                        .disabled(model.phase != .choosing)
                }
                .padding(.top, EnvKit.rem(0.625))
                .padding(.leading, EnvKit.rem(1.5))
            }
            if pv.noFolder == nil {
                ForEach(pv.danger, id: \.self) { n in dangerRow(pv.path, n) }
            }
            if !pv.mine.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.4375)) {
                    Image(systemName: "lock").font(.system(size: EnvKit.rem(0.6875)))
                    onlyMine(pv.mine)
                }
                .foregroundColor(p.txt2)
                .padding(.top, EnvKit.rem(0.625))
                .padding(.leading, EnvKit.rem(1.5))
            }
        }
        .padding(.vertical, EnvKit.rem(0.875))
        .padding(.horizontal, EnvKit.rem(1))
    }

    private func what(_ icon: String, _ text: String, warn: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.4375)) {
            Image(systemName: icon).font(.system(size: EnvKit.rem(0.6875)))
            Text(text).font(.env(EnvKit.rem(0.75))).fixedSize(horizontal: false, vertical: true)
        }
        .foregroundColor(warn ? p.amber : p.txt2)
        .padding(.top, EnvKit.rem(0.375))
        .padding(.leading, EnvKit.rem(1.5))
    }

    /// "LOCAL_PORT sadece sende; sende kalır, gönderilmez." with at most three names, then "+N".
    private func onlyMine(_ names: [String]) -> Text {
        var tags = AttributedString()
        for (i, n) in names.prefix(3).enumerated() {
            if i > 0 {
                var c = AttributedString(" ")
                c.swiftUI.font = .env(EnvKit.rem(0.75))
                tags += c
            }
            tags += varTag(n, p: p)
        }
        if names.count > 3 {
            var more = AttributedString(" " + L("env.kit.faces.plus", ["count": names.count - 3]))
            more.swiftUI.font = .env(EnvKit.rem(0.75), .semibold)
            more.swiftUI.foregroundColor = p.txt2
            tags += more
        }
        return spliced(L("env.invite.preview.onlyMine", ["names": Mark.a, "count": names.count]), font: .env(EnvKit.rem(0.75)), color: p.txt2, [Mark.a: tags])
    }

    /// A name that can make programs run code: added only when ticked (`.ev-pv .danger`).
    private func dangerRow(_ path: String, _ n: String) -> some View {
        let on = model.adds(path, n)
        let shape = RoundedRectangle(cornerRadius: EnvKit.rem(0.625), style: .continuous)
        return HStack(spacing: EnvKit.rem(0.625)) {
            Image(systemName: "exclamationmark.shield").font(.system(size: EnvKit.rem(0.75), weight: .semibold)).foregroundColor(p.redSoft)
            spliced(L("env.invite.preview.danger", ["key": Mark.a]), font: .env(EnvKit.rem(0.75)), color: p.txt, [Mark.a: varTag(n, danger: true, p: p)])
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button { model.setAdd(path, n, !on) } label: {
                HStack(spacing: EnvKit.rem(0.375)) {
                    EnvCheckbox(on: on)
                    Text(L("env.invite.preview.dangerAdd")).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt2)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(model.phase != .choosing)
            .accessibilityLabel(L("env.invite.preview.dangerAdd") + " " + EnvAlias.name(n))
            .accessibilityAddTraits(on ? .isSelected : [])
        }
        .padding(.vertical, EnvKit.rem(0.5)).padding(.horizontal, EnvKit.rem(0.625))
        .background(shape.fill(p.red.opacity(0.08)))
        .overlay(shape.strokeBorder(p.red.opacity(0.3), lineWidth: 1))
        .padding(.top, EnvKit.rem(0.625))
        .padding(.leading, EnvKit.rem(1.5))
    }

    // MARK: the footer

    @ViewBuilder
    private var foot: some View {
        if model.phase == .done {
            HStack {
                Spacer()
                EnvButton(L("env.invite.done.close"), size: .md) { model.close() }.keyboardShortcut(.defaultAction)
            }
            .padding(.top, EnvKit.rem(1.5)).padding(.bottom, EnvKit.rem(1.5))
            .background(GeometryReader { c in Color.clear.preference(key: EnvLinkHeights.self, value: ["foot": c.size.height]) })
        } else {
            VStack(alignment: .leading, spacing: EnvKit.rem(0.625)) {
                if model.canLeave {
                    let from = model.share.invitedBy ?? model.share.owner
                    EnvInlineConfirm(isPresented: $model.leaving, icon: model.joined ? "rectangle.portrait.and.arrow.right" : "xmark",
                                     title: model.joined ? L("env.invite.leave.title", ["title": sync.shown(model.share.title)]) : L("env.invite.decline.title"),
                                     message: model.joined ? L("env.invite.leave.text") : L("env.invite.decline.text", ["name": from.name]),
                                     confirmTitle: L(model.joined ? "env.invite.leave.go" : "env.invite.decline.go"),
                                     busyTitle: L("env.invite.leave.busy"), busy: model.leaveBusy, error: model.leaveError) { model.leave() }
                        .clipShape(RoundedRectangle(cornerRadius: EnvKit.rem(0.75), style: .continuous))
                }
                if let e = model.error {
                    HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.375)) {
                        Image(systemName: "exclamationmark.triangle").font(.system(size: EnvKit.rem(0.75)))
                        Text(e).font(.env(EnvKit.rem(0.75))).fixedSize(horizontal: false, vertical: true)
                    }
                    .foregroundColor(p.redSoft)
                    .padding(.horizontal, EnvKit.rem(0.25))
                }
                HStack(spacing: EnvKit.rem(0.625)) {
                    if model.canLeave {
                        EnvButton(L("env.invite.leave"), kind: .ghostDestructive) { EnvMotion.run(EnvMotion.confirm) { model.leaving = true } }
                            .disabled(model.phase != .choosing || model.leaving)
                    } else if model.root != nil {
                        EnvButton(L("env.invite.notHere"), kind: .ghost) { model.notHere() }.help(L("env.invite.notHere.help"))
                            .disabled(model.phase != .choosing)
                    }
                    Spacer()
                    EnvButton(L("env.invite.later")) { model.close() }
                        .keyboardShortcut(.cancelAction)
                        .help(L(model.accepted ? "env.invite.later.help" : "env.invite.later.help.waiting"))
                        .disabled(model.phase == .adding)
                    EnvProgressButton(state: model.phase == .adding ? .busy : model.error != nil ? .failure : .idle, title: L("env.invite.add"), busyTitle: L("env.invite.adding"),
                                      successTitle: L("env.invite.added"), failureTitle: L("env.invite.add"), icon: "checkmark", size: .lg, isDefault: true,
                                      enabled: model.root != nil && !model.linkedElsewhere) { model.add() }
                }
            }
            .padding(.top, EnvKit.rem(1.5))
            .padding(.bottom, EnvKit.rem(1.5))
            .background(GeometryReader { c in Color.clear.preference(key: EnvLinkHeights.self, value: ["foot": c.size.height]) })
        }
    }

    // MARK: done

    /// Added (the window's own "done"; the hub shows the share's People under `EnvAcceptedBand` instead).
    private func done(_ o: LinkModel.Outcome) -> some View {
        let s = model.share
        let title = sync.shown(s.title)
        let me = s.members.first { $0.id == sync.accountId }
        let seats = s.members.filter { $0.invited != true }.map { EnvOrbitHeader.Seat($0.person) }
        return VStack(alignment: .leading, spacing: 0) {
            EnvAcceptedBand(outcome: o, onOpenEnv: model.onOpenEnv.map { open -> () -> Void in { open(o.root) } })
                .padding(.bottom, EnvKit.rem(1.25))
            HStack(spacing: EnvKit.rem(1.75)) {
                EnvOrbitHeader(letter: EnvProjectTile.letter(for: title), variant: EnvProjectTile.variant(for: s.id), seats: seats, ember: .syncing, lit: true, landing: true)
                VStack(alignment: .leading, spacing: 0) {
                    Text(title).font(.env(EnvKit.rem(1.75), .heavy)).tracking(-0.025 * EnvKit.rem(1.75)).foregroundColor(p.hi).lineLimit(1)
                    HStack(spacing: EnvKit.rem(0.375)) {
                        Image(systemName: "folder").font(.system(size: EnvKit.rem(0.75)))
                        Text(EnvAlias.folder(o.root)).font(.env(EnvKit.rem(0.8125), .medium, mono: true)).lineLimit(1).truncationMode(.middle)
                    }
                    .foregroundColor(p.txt2)
                    .padding(.top, EnvKit.rem(0.5))
                    HStack(spacing: EnvKit.rem(0.875)) {
                        fact(s.files.count, L("env.share.files", ["count": s.files.count]))
                        dot
                        fact(s.vars, L("env.variables", ["count": s.vars]))
                        if let me {
                            dot
                            (Text(L("env.invite.done.you")).foregroundColor(p.txt2) + Text((me.owner == true ? EnvRole.owner : me.admin == true ? .admin : .member).title).fontWeight(.semibold).foregroundColor(p.hi))
                                .font(.env(EnvKit.rem(0.75)))
                        }
                    }
                    .lineLimit(1)
                    .padding(.top, EnvKit.rem(0.875))
                }
            }
            .padding(.top, EnvKit.rem(0.25))
        }
        .padding(.top, EnvKit.rem(1.25))
        .transition(.envRise)
    }
}

// MARK: - The band once it's added

/// "Ortak env şuraya eklendi: ~/Repos/jujutsu-api" and what happened to each file (`.ev-okband`), with "Env'i aç" when given.
struct EnvAcceptedBand: View {
    let outcome: LinkModel.Outcome
    var onOpenEnv: (() -> Void)? = nil
    @Environment(\.envPalette) private var p

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: EnvKit.rem(0.875), style: .continuous)
        HStack(spacing: EnvKit.rem(1)) {
            Image(systemName: "checkmark").font(.system(size: EnvKit.rem(0.9375), weight: .heavy)).foregroundColor(p.ink)
                .frame(width: EnvKit.rem(2.25), height: EnvKit.rem(2.25))
                .background(Circle().fill(p.accent))
                .shadow(color: p.accent.opacity(0.6), radius: EnvKit.rem(0.625))
            VStack(alignment: .leading, spacing: EnvKit.rem(0.125)) {
                Text(L("env.invite.done.title", ["root": EnvAlias.folder(outcome.root)])).font(.env(EnvKit.rem(0.8125), .semibold)).foregroundColor(p.hi)
                    .lineLimit(1).truncationMode(.middle)
                if !summary.isEmpty {
                    Text(summary).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt2).lineSpacing(EnvKit.rem(0.75) * 0.3).fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let onOpenEnv {
                EnvButton(L("env.invite.done.open"), icon: "apple.terminal", size: .sm, action: onOpenEnv)
            }
        }
        .padding(.vertical, EnvKit.rem(0.875))
        .padding(.horizontal, EnvKit.rem(1))
        .background(shape.fill(LinearGradient(colors: [p.accent.opacity(0.2), p.accent.opacity(0.05)], startPoint: .leading, endPoint: .trailing)))
        .overlay(shape.strokeBorder(p.accent.opacity(0.4), lineWidth: 1))
        .shadow(color: p.accent.opacity(0.12), radius: EnvKit.rem(1))
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.updatesFrequently)
    }

    /// ".env güncellendi, apps/web/.env.local oluşturuldu · LOCAL_PORT ve JWT_SECRET sadece sende kaldı"
    private var summary: String {
        let list = EnvAlias.list
        var files: [String] = []
        if !outcome.updated.isEmpty { files.append(L("env.invite.done.updated", ["files": list(outcome.updated.map(EnvAlias.path)), "count": outcome.updated.count])) }
        if !outcome.created.isEmpty { files.append(L("env.invite.done.created", ["files": list(outcome.created.map(EnvAlias.path)), "count": outcome.created.count])) }
        var parts: [String] = []
        if !files.isEmpty { parts.append(files.joined(separator: ", ")) }
        if !outcome.kept.isEmpty {
            let shown = Array(outcome.kept.prefix(3).map(EnvAlias.name)) + (outcome.kept.count > 3 ? [L("env.invite.done.more", ["count": outcome.kept.count - 3])] : [])
            parts.append(L("env.invite.done.kept", ["names": list(shown), "count": outcome.kept.count]))
        }
        return parts.joined(separator: " · ")
    }
}

// MARK: - The window

/// The invite's and the offer's window, themed (EnvWindow): the folder step on its own, when the hub doesn't show it.
@MainActor
enum EnvInviteWindow {
    private static var window: EnvWindow?

    /// An accepted share (an offer's "Buraya ekle", or an invite accepted on another computer): its variables are here.
    static func show(share: EnvShare, snapshot: [String: [String: EnvRemote]], seq: Int, preselect: String?, invite: Bool = false) {
        open(LinkModel(share: share, snapshot: snapshot, preselect: preselect, invite: invite))
    }

    /// A waiting invite's "Aç": where the files would go; "Projeme ekle" there accepts it.
    static func show(invite share: EnvShare) {
        open(LinkModel(invite: share))
    }

    private static func open(_ m: LinkModel) {
        window?.close()
        let w = EnvWindow.make(title: L("env.invite.window.title"), size: CGSize(width: EnvKit.rem(50), height: EnvKit.rem(44)),
                               minSize: CGSize(width: EnvKit.rem(40), height: EnvKit.rem(30)), LinkView(model: m))
        m.close = { [weak w] in w?.close() }
        window = w
        w.present()
    }
}
