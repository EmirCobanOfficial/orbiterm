import AppKit
import Combine
import SwiftUI

// "Ortak env'ler", the hub (araştırma/ortak-env/mock, screen 6): one window, the shares on the left in three groups (waiting for
// you, shared by you, shared with you), the chosen one on the right: its orbit, its facts and Kişiler · Geçmiş (ManageView,
// EnvPeopleView.swift, and the history view, EnvHistoryView.swift). An invite shows what it brings and Aç / Reddet (EnvInvitePane),
// Aç goes on to where its files go (LinkView, EnvInviteView.swift), and once added the share's people show under EnvAcceptedBand;
// with no share and no invite, the empty window says where sharing starts. EnvHubFeed keeps the dashboard's sidebar row ("Ortak env'ler · 3",
// chats.js) current with names and counts only. EnvHubWindow (EnvSyncView.swift) opens it.

// MARK: - Small helpers the env screens share

/// This account as a person (its name and photo come from a share it is in; else the dashboard's name).
@MainActor
func envSelf() -> EnvPerson? {
    let sync = EnvSync.shared
    guard let me = sync.accountId else { return nil }
    for s in sync.shares {
        if s.owner.id == me, s.owner.avatar != nil || sync.myAvatar == nil { return s.owner }
        if let m = s.members.first(where: { $0.id == me }), m.person.avatar != nil || sync.myAvatar == nil { return m.person }
    }
    let c = Cloud.shared.state
    return EnvPerson(id: me, name: c.hackerName ?? "?", tag: c.tag, avatar: sync.myAvatar)
}

/// A folder as the screens show it: ~/…, or the made-up one in streamer mode.
@MainActor
func envFolderText(_ path: String) -> String { Streamer.on ? Streamer.folder(path) : tildify(path) }

/// The API's ISO 8601 times (with or without fractions of a second).
func envDate(_ s: String?) -> Date? {
    guard let s else { return nil }
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let d = f.date(from: s) { return d }
    f.formatOptions = [.withInternetDateTime]
    return f.date(from: s)
}

/// "3 dakika önce", in the interface's language.
func envAgo(_ d: Date) -> String {
    let f = RelativeDateTimeFormatter()
    f.locale = I18n.locale
    f.unitsStyle = .full
    return f.localizedString(for: min(d, Date()), relativeTo: Date())
}

/// A sentence with one part of it stressed (a number, a name), as the mock's <b> and <em>.
func envStress(_ s: String, _ part: String, color: Color, weight: Font.Weight = .semibold, size: CGFloat) -> Text {
    guard !part.isEmpty, let r = s.range(of: part) else { return Text(s) }
    return Text(s[..<r.lowerBound]) + Text(part).foregroundColor(color).font(.env(size, weight)) + Text(s[r.upperBound...])
}

/// A solid colour between two of the palette's (rings cut out of a surface need a solid one).
func envMix(_ a: Color, _ b: Color, _ t: CGFloat) -> Color {
    Color(nsColor: NSColor(a).usingColorSpace(.sRGB)?.blended(withFraction: t, of: NSColor(b).usingColorSpace(.sRGB) ?? NSColor(b)) ?? NSColor(a))
}

// MARK: - Model

@MainActor
final class EnvHubModel: ObservableObject {
    enum Tab: Hashable { case people, history }

    @Published var selected: String?
    @Published var tab: Tab = .people
    /// Invites whose Reddet was pressed: their buttons rest until the list changes.
    @Published var answering = Set<String>()
    /// Why a Reddet did not work, per invite (shown under the invite until it is tried again).
    @Published var answerError: [String: String] = [:]
    /// An invite's Aç: its folder step ("Dosyalar nereye gitsin?") in the detail pane, until it is added or put off.
    @Published var linking: LinkModel?
    /// Invites added here while the window is open: their People show "Ortak env şuraya eklendi" on top.
    @Published var added: [String: LinkModel.Outcome] = [:]
    private var people: [String: ManageModel] = [:]
    private(set) var history: HistoryModel?

    /// A row chosen: an open folder step or an "added" band of another share goes.
    func select(_ id: String) {
        guard selected != id else { return }
        selected = id
        if linking?.share.id != id { linking = nil }
        added = added.filter { $0.key == id }
    }

    /// An invite's Aç: where its files would go on this Mac. Nothing is accepted before "Projeme ekle" there.
    func open(_ share: EnvShare) {
        select(share.id)
        let m = LinkModel(invite: share)
        let id = share.id
        m.close = { [weak self, weak m] in if let self, self.linking === m { self.linking = nil } }
        m.onDone = { [weak self, weak m] outcome in
            guard let self else { return }
            self.added[id] = outcome
            self.tab = .people
            if self.linking === m { self.linking = nil }
        }
        m.onOpenEnv = { root in MainWindowController.shared?.openEnv(folder: root) }
        EnvMotion.run(EnvMotion.pane) { linking = m }
    }

    /// An invite's Reddet.
    func decline(_ share: EnvShare) {
        select(share.id)
        answering.insert(share.id)
        answerError[share.id] = nil
        let id = share.id
        Task {
            let e = await EnvSync.shared.declineInvite(id)
            answering.remove(id)
            if let e { answerError[id] = e }
        }
    }

    /// The Kişiler pane's state for a share, kept while the window lives.
    func manage(_ id: String) -> ManageModel {
        if let m = people[id] { return m }
        let m = ManageModel(id: id)
        m.close = { [weak self] in
            DispatchQueue.main.async {
                guard let self else { return }
                if self.selected == id { self.selected = nil }
                self.people[id] = nil
            }
        }
        people[id] = m
        return m
    }

    /// The Geçmiş pane's model for a share (one at a time).
    func historyModel(_ id: String) -> HistoryModel {
        if let h = history, h.id == id { return h }
        history?.closed = true
        let h = HistoryModel(id: id)
        history = h
        return h
    }

    /// Streamer mode turned on or off: names and folders redraw (the history's values hide by `HistoryModel.streamerChanged`).
    func streamerChanged(_ on: Bool) {
        objectWillChange.send()
        for m in people.values { m.objectWillChange.send() }
        linking?.objectWillChange.send()
    }
}

/// The hub's three groups.
@MainActor
struct EnvHubGroups {
    var waiting: [EnvShare] = []
    var mine: [EnvShare] = []
    var withMe: [EnvShare] = []

    init(_ sync: EnvSync) {
        let byTitle: (EnvShare, EnvShare) -> Bool = { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        waiting = sync.shares.filter { $0.pending == true }.sorted { ($0.updatedAt ?? "") > ($1.updatedAt ?? "") }
        mine = sync.accepted().filter { sync.isOwner($0) }.sorted(by: byTitle)
        withMe = sync.accepted().filter { !sync.isOwner($0) }.sorted(by: byTitle)
    }

    var all: [EnvShare] { waiting + mine + withMe }
    var isEmpty: Bool { all.isEmpty }
}

/// What the list and the header say about a share on this computer.
@MainActor
struct EnvShareFacts {
    let root: String?
    let role: EnvRole
    let conflicts: Int
    let failed: String?

    init(_ s: EnvShare, _ sync: EnvSync) {
        root = sync.linkedRoots().first { $0.value == s.id }?.key
        let me = sync.accountId ?? ""
        role = sync.isOwner(s) ? .owner : sync.isAdmin(s, me) ? .admin : .member
        conflicts = root.map { r in sync.localState(s.id, root: r).values.reduce(0) { $0 + $1.values.filter { $0.conflict != nil }.count } } ?? 0
        failed = sync.errorText[s.id]
    }

    /// The list row's state: "✓ Eşit", "⚠ 1 çakışma", "bağlı değil", offline.
    func status(_ sync: EnvSync, long: Bool) -> (EnvStatusPill.Kind, String)? {
        guard root != nil else { return long ? nil : (.off, L("env.hub.status.off")) }
        if conflicts > 0 { return (.warn, L("env.hub.status.conflicts", ["count": conflicts])) }
        if failed != nil { return (.warn, L("env.hub.status.error")) }
        if !sync.online { return (.bad, L("env.hub.status.offline")) }
        if sync.syncing { return (.syncing, L("env.share.syncing")) }
        return (.ok, long ? L("env.share.synced") : L("env.hub.status.ok"))
    }
}

// MARK: - The window's view

struct EnvHubView: View {
    @ObservedObject var model: EnvHubModel
    @ObservedObject var sync = EnvSync.shared
    @Environment(\.envPalette) private var p

    var body: some View {
        let groups = EnvHubGroups(sync)
        Group {
            if groups.isEmpty {
                EnvHubEmpty()
            } else {
                let current = model.selected.flatMap { id in groups.all.first { $0.id == id } } ?? groups.all.first
                HStack(spacing: 0) {
                    EnvHubList(model: model, groups: groups, current: current?.id)
                        .frame(width: EnvKit.rem(20.5))
                        .background(p.side)
                        .overlay(alignment: .trailing) { Rectangle().fill(p.hair).frame(width: 1) }
                    Group {
                        if let s = current { detail(s) }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .envAnimation(EnvMotion.pane, value: current?.id)
                }
            }
        }
        .ignoresSafeArea(edges: .top)
        .background {
            // ⌘1 / ⌘2: Kişiler / Geçmiş.
            Group {
                Button("") { model.tab = .people }.keyboardShortcut("1", modifiers: .command)
                Button("") { model.tab = .history }.keyboardShortcut("2", modifiers: .command)
            }
            .opacity(0)
            .frame(width: 0, height: 0)
            .accessibilityHidden(true)
        }
        .onChange(of: sync.rev) { _ in model.answering = [] }
    }

    /// The right side: an invite's folder step once Aç was pressed, the invite itself, or the share. The top 3.25 rem is the bar.
    @ViewBuilder
    private func detail(_ s: EnvShare) -> some View {
        if let link = model.linking, link.share.id == s.id {
            VStack(spacing: 0) {
                Color.clear.frame(height: EnvKit.rem(3.25))
                LinkView(model: link)
            }
            .id("link-" + s.id)
            .transition(.envRise)
        } else if s.pending == true {
            VStack(spacing: 0) {
                Color.clear.frame(height: EnvKit.rem(3.25))
                EnvInvitePane(share: s, declining: model.answering.contains(s.id), onOpen: { model.open(s) }, onDecline: { model.decline(s) })
                if let e = model.answerError[s.id] {
                    Text(e).font(.env(EnvKit.rem(0.75))).foregroundColor(p.red).frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, EnvKit.rem(2.5)).padding(.top, EnvKit.rem(0.5))
                }
            }
            .id("invite-" + s.id)
            .transition(.envRise)
        } else {
            EnvShareDetail(model: model, share: s).id(s.id).transition(.envRise)
        }
    }
}

// MARK: - The list

private struct EnvHubList: View {
    @ObservedObject var model: EnvHubModel
    let groups: EnvHubGroups
    let current: String?
    @ObservedObject private var sync = EnvSync.shared
    @Environment(\.envPalette) private var p

    var body: some View {
        let counts = [groups.mine.count + groups.withMe.count > 0 ? L("env.hub.count.projects", ["count": groups.mine.count + groups.withMe.count]) : nil,
                      groups.waiting.isEmpty ? nil : L("env.hub.count.invites", ["count": groups.waiting.count])].compactMap { $0 }.joined(separator: " · ")
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .lastTextBaseline) {
                Text(L("env.hub.title")).font(.env(EnvKit.rem(1.25), .bold)).tracking(-0.02 * EnvKit.rem(1.25)).foregroundColor(p.hi).lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: EnvKit.rem(0.5))
                Text(counts).font(.env(EnvKit.rem(0.75))).monospacedDigit().foregroundColor(p.txt3).lineLimit(1)
            }
            .padding(.top, EnvKit.rem(3.25))
            .padding(.horizontal, EnvKit.rem(1.25))
            .padding(.bottom, EnvKit.rem(0.75))
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
                    group(L("env.hub.group.waiting"), groups.waiting, hot: true)
                    group(L("env.hub.group.mine"), groups.mine, hot: false)
                    group(L("env.hub.group.withMe"), groups.withMe, hot: false)
                }
                .padding(.horizontal, EnvKit.rem(0.625))
                .padding(.bottom, EnvKit.rem(1.25))
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(L("env.hub.list.aria"))
    }

    @ViewBuilder
    private func group(_ title: String, _ list: [EnvShare], hot: Bool) -> some View {
        if !list.isEmpty {
            EnvSectionHeader(title, count: list.count, hot: hot, rule: true)
                .padding(.top, EnvKit.rem(1.125))
                .padding(.horizontal, EnvKit.rem(0.625))
                .padding(.bottom, EnvKit.rem(0.5))
            ForEach(list) { s in
                EnvHubRow(model: model, share: s, selected: s.id == current)
            }
        }
    }
}

private struct EnvHubRow: View {
    @ObservedObject var model: EnvHubModel
    let share: EnvShare
    let selected: Bool
    @ObservedObject private var sync = EnvSync.shared
    @Environment(\.envPalette) private var p
    @State private var hover = false

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: EnvKit.rem(0.875), style: .continuous)
        HStack(alignment: .top, spacing: EnvKit.rem(0.75)) {
            if share.pending == true { inviteBody } else { shareBody }
        }
        .padding(.top, EnvKit.rem(0.6875))
        .padding(.trailing, EnvKit.rem(0.75))
        .padding(.bottom, EnvKit.rem(0.75))
        .padding(.leading, EnvKit.rem(0.625))
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(shape.fill(selected ? AnyShapeStyle(p.sel) : AnyShapeStyle(hover ? p.raise : Color.clear)))
        .overlay(shape.strokeBorder(selected ? p.selRing : .clear, lineWidth: 1))
        .shadow(color: selected ? p.accent.opacity(0.1) : .clear, radius: EnvKit.rem(0.75))
        .contentShape(shape)
        .onTapGesture { model.select(share.id) }
        .onHover { hover = $0 }
        .envAnimation(EnvMotion.hover, value: hover)
        .envSurface(selected ? envMix(p.winTop, p.accent, 0.3) : envMix(p.winTop, p.bg, 0.4))
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction { model.select(share.id) }
    }

    private var title: String { sync.shown(share.title) }

    @ViewBuilder
    private var shareBody: some View {
        let facts = EnvShareFacts(share, sync)
        let me = sync.accountId
        let faces = ([share.owner] + share.members.filter { $0.invited != true && $0.id != share.owner.id }.map(\.person)).filter { $0.id != me }
        EnvProjectTile(letter: EnvProjectTile.letter(for: title), variant: EnvProjectTile.variant(for: share.id), size: EnvKit.rem(2.5), mode: facts.root == nil ? .off : .normal)
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: EnvKit.rem(0.5)) {
                Text(title).font(.env(EnvKit.rem(0.875), .semibold)).foregroundColor(p.hi).lineLimit(1).truncationMode(.tail)
                Spacer(minLength: 0)
                EnvFaceStack(people: faces, max: 3, size: EnvKit.rem(1.25))
            }
            Group {
                if let root = facts.root {
                    HStack(spacing: EnvKit.rem(0.3125)) {
                        Image(systemName: "folder").font(.system(size: EnvKit.rem(0.625)))
                        Text(envFolderText(root)).font(.env(EnvKit.rem(0.6875), .medium, mono: true)).lineLimit(1).truncationMode(.middle)
                    }
                } else {
                    HStack(spacing: EnvKit.rem(0.3125)) {
                        Image(systemName: "personalhotspot.slash").font(.system(size: EnvKit.rem(0.625)))
                        Text(L("env.hub.row.notLinked")).font(.env(EnvKit.rem(0.6875))).italic().lineLimit(1)
                    }
                }
            }
            .foregroundColor(p.txt3)
            .padding(.top, EnvKit.rem(0.1875))
            HStack(spacing: EnvKit.rem(0.5)) {
                Text(facts.role.title)
                dot
                Text(L("env.share.files", ["count": share.files.count]))
                if let st = facts.status(sync, long: false) {
                    dot
                    EnvStatusPill(kind: st.0, text: st.1).help(facts.failed ?? "")
                }
            }
            .font(.env(EnvKit.rem(0.6875)))
            .foregroundColor(p.txt2)
            .lineLimit(1)
            .padding(.top, EnvKit.rem(0.4375))
        }
    }

    @ViewBuilder
    private var inviteBody: some View {
        let from = share.invitedBy ?? share.owner
        let busy = model.answering.contains(share.id)
        ZStack(alignment: .bottomTrailing) {
            EnvProjectTile(letter: EnvProjectTile.letter(for: title), variant: EnvProjectTile.variant(for: share.id), size: EnvKit.rem(2.5), mode: .waiting)
            EnvAvatar(from, size: EnvKit.rem(1.375))
                .background(Circle().fill(envMix(p.winTop, p.bg, 0.4)).padding(-2))
                .offset(x: EnvKit.rem(0.375), y: EnvKit.rem(0.375))
        }
        .frame(width: EnvKit.rem(2.5), height: EnvKit.rem(2.5), alignment: .topLeading)
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: EnvKit.rem(0.4375)) {
                Text(title).font(.env(EnvKit.rem(0.875), .semibold)).foregroundColor(p.hi).lineLimit(1).truncationMode(.tail)
                Circle().fill(p.accent).frame(width: EnvKit.rem(0.4375), height: EnvKit.rem(0.4375)).shadow(color: p.accent.opacity(0.9), radius: EnvKit.rem(0.25))
                    .accessibilityHidden(true)
                Spacer(minLength: 0)
            }
            Text(L("env.hub.row.wants", ["name": from.name])).font(.env(EnvKit.rem(0.6875))).foregroundColor(p.txt2).lineLimit(1).padding(.top, EnvKit.rem(0.1875))
            HStack(spacing: EnvKit.rem(0.5)) {
                Text(L("env.share.files", ["count": share.files.count]))
                dot
                Text(L("env.variables", ["count": share.vars]))
                if let d = envDate(share.updatedAt) {
                    dot
                    Text(envAgo(d))
                }
            }
            .font(.env(EnvKit.rem(0.6875)))
            .foregroundColor(p.txt2)
            .lineLimit(1)
            .padding(.top, EnvKit.rem(0.4375))
            HStack(spacing: EnvKit.rem(0.375)) {
                EnvButton(L("env.hub.invite.open"), kind: .primary, size: .xs) { model.open(share) }
                EnvButton(L("env.hub.invite.decline"), size: .xs) { model.decline(share) }
            }
            .disabled(busy)
            .padding(.top, EnvKit.rem(0.625))
        }
    }

    private var dot: some View { Text("·").foregroundColor(p.faint).accessibilityHidden(true) }
}

// MARK: - A share's detail

private struct EnvShareDetail: View {
    @ObservedObject var model: EnvHubModel
    let share: EnvShare
    @ObservedObject private var sync = EnvSync.shared
    @Environment(\.envPalette) private var p

    var body: some View {
        let facts = EnvShareFacts(share, sync)
        let people = model.manage(share.id)
        VStack(spacing: 0) {
            HStack(spacing: EnvKit.rem(0.5)) {
                Spacer(minLength: 0)
                if let root = facts.root {
                    EnvButton(L("env.hub.bar.openEnv"), icon: "terminal", size: .sm) { MainWindowController.shared?.openEnv(folder: root) }
                }
                EnvMoreButton(actions: barActions(facts, people), help: L("env.hub.bar.more"))
            }
            .padding(.horizontal, EnvKit.rem(1.25))
            .frame(height: EnvKit.rem(3.25))
            VStack(alignment: .leading, spacing: 0) {
                head(facts)
                tabs
                    .padding(.bottom, EnvKit.rem(1.25))
            }
            .frame(maxWidth: EnvKit.rem(42), alignment: .leading)
            .padding(.horizontal, EnvKit.rem(2.5))
            .frame(maxWidth: .infinity)
            if model.tab == .people {
                ScrollViewReader { proxy in
                    ScrollView(.vertical, showsIndicators: false) {
                        VStack(alignment: .leading, spacing: 0) {
                            // Just added from an invite: where it went, on top of its people. Inside the scroll view, so its
                            // wrapping text never sets the window's height.
                            if let o = model.added[share.id] {
                                EnvAcceptedBand(outcome: o) { MainWindowController.shared?.openEnv(folder: o.root) }
                                    .padding(.bottom, EnvKit.rem(1.5))
                                    .transition(.envRise)
                            }
                            ManageView(model: people, scrollTo: { id in withAnimation(EnvMotion.reduced ? nil : EnvMotion.confirm) { proxy.scrollTo(id, anchor: .bottom) } })
                        }
                            .frame(maxWidth: EnvKit.rem(42))
                            .padding(.horizontal, EnvKit.rem(2.5))
                            .padding(.bottom, EnvKit.rem(3))
                            .frame(maxWidth: .infinity)
                    }
                }
            } else {
                // The history has no scroll view of its own: it scrolls here, under the fixed head and tabs.
                ScrollView(.vertical, showsIndicators: false) {
                    HistoryView(model: model.historyModel(share.id), filterInline: false)
                        .frame(maxWidth: EnvKit.rem(42))
                        .padding(.horizontal, EnvKit.rem(2.5))
                        .padding(.bottom, EnvKit.rem(3))
                        .frame(maxWidth: .infinity)
                }
            }
        }
    }

    /// Kişiler · Geçmiş, and the history's filter (Hepsi · Değişkenler · Kişiler) at the right while Geçmiş is open.
    private var tabs: some View {
        HStack(spacing: EnvKit.rem(0.75)) {
            EnvSegmented(selection: $model.tab, items: [
                .init(.people, L("env.hub.tab.people"), count: inside),
                .init(.history, L("env.hub.tab.history")),
            ])
            Spacer(minLength: 0)
            if model.tab == .history {
                HistoryFilterPicker(model: model.historyModel(share.id))
            }
        }
    }

    /// Accepted people, the owner included: the Kişiler count.
    private var inside: Int { 1 + share.members.filter { $0.invited != true && $0.owner != true && $0.id != share.owner.id }.count }

    private func barActions(_ facts: EnvShareFacts, _ people: ManageModel) -> [EnvAction] {
        var a: [EnvAction] = []
        if let root = facts.root {
            a.append(EnvAction(id: "finder", title: L("env.hub.menu.finder"), icon: "folder") { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: root)]) })
        }
        a.append(EnvAction(id: "history", title: L("env.share.manage.history"), icon: "clock.arrow.circlepath") { model.tab = .history })
        a.append(.separator)
        if sync.isOwner(share) {
            a.append(EnvAction(id: "stop", title: L("env.share.manage.stop"), icon: "stop.circle", role: .destructive) { model.tab = .people; people.ask = .stop })
        } else {
            a.append(EnvAction(id: "leave", title: L("env.share.manage.leave"), icon: "rectangle.portrait.and.arrow.right", role: .destructive) { model.tab = .people; people.ask = .leave })
        }
        return a
    }

    private func head(_ facts: EnvShareFacts) -> some View {
        let me = sync.accountId
        let accepted = share.members.filter { $0.invited != true && $0.id != share.owner.id }
        let seats = [EnvOrbitHeader.Seat(share.owner)] + accepted.map { EnvOrbitHeader.Seat($0.person) }
            + share.members.filter { $0.invited == true && $0.id != share.owner.id }.map { EnvOrbitHeader.Seat($0.person, pending: true) }
        let title = sync.shown(share.title)
        let small = EnvKit.rem(0.75)
        return HStack(alignment: .center, spacing: EnvKit.rem(1.75)) {
            EnvOrbitHeader(letter: EnvProjectTile.letter(for: title), variant: EnvProjectTile.variant(for: share.id), seats: seats, width: EnvKit.rem(11),
                           ember: facts.root == nil ? .off : sync.syncing ? .syncing : .synced)
            VStack(alignment: .leading, spacing: 0) {
                Text(title).font(.env(EnvKit.rem(1.75), .heavy)).tracking(-0.025 * EnvKit.rem(1.75)).foregroundColor(p.hi).lineLimit(1).truncationMode(.tail)
                    .accessibilityAddTraits(.isHeader)
                Group {
                    if let root = facts.root {
                        HStack(spacing: EnvKit.rem(0.375)) {
                            Image(systemName: "folder").font(.system(size: EnvKit.rem(0.75)))
                            Text(envFolderText(root)).font(.env(EnvKit.rem(0.8125), .medium, mono: true)).lineLimit(1).truncationMode(.middle)
                        }
                        .foregroundColor(p.txt2)
                    } else {
                        HStack(spacing: EnvKit.rem(0.5)) {
                            Image(systemName: "personalhotspot.slash").font(.system(size: EnvKit.rem(0.75)))
                            Text(L("env.hub.row.notLinked")).font(.env(EnvKit.rem(0.8125))).lineLimit(1)
                            EnvButton(L("env.invite.folder.choose"), size: .xs) { chooseFolder() }.padding(.leading, EnvKit.rem(0.375))
                        }
                        .foregroundColor(p.txt3)
                    }
                }
                .padding(.top, EnvKit.rem(0.5))
                HStack(spacing: EnvKit.rem(0.875)) {
                    let files = L("env.share.files", ["count": share.files.count])
                    let vars = L("env.variables", ["count": share.vars])
                    let you = L("env.hub.facts.you", ["role": facts.role.title])
                    envStress(files, "\(share.files.count)", color: p.hi, size: small)
                    factDot
                    envStress(vars, "\(share.vars)", color: p.hi, size: small)
                    factDot
                    envStress(you, facts.role.title, color: p.hi, size: small)
                    if let st = facts.status(sync, long: true) {
                        factDot
                        EnvStatusPill(kind: st.0, text: st.1).help(facts.failed ?? "")
                    }
                }
                .font(.env(small))
                .foregroundColor(p.txt2)
                .lineLimit(1)
                .padding(.top, EnvKit.rem(0.875))
                .accessibilityElement(children: .combine)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.top, EnvKit.rem(0.25))
        .padding(.bottom, EnvKit.rem(1.5))
        .id(me ?? "")
    }

    private var factDot: some View { Circle().fill(p.faint).frame(width: 3, height: 3).accessibilityHidden(true) }

    /// "Klasör seç…": the folder of this project on this Mac, then the window that says what goes where (EnvInviteView.swift).
    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = false
        panel.prompt = L("env.invite.folder.choose").replacingOccurrences(of: "…", with: "")
        guard panel.runModal() == .OK, let url = panel.url else { return }
        sync.openLinkWindow(share, root: EnvSync.rootOf(url.path))
    }
}

// MARK: - Nothing shared yet

private struct EnvHubEmpty: View {
    @Environment(\.envPalette) private var p
    @State private var recent: [String] = []

    var body: some View {
        VStack(spacing: 0) {
            Text(L("env.hub.title")).font(.env(EnvKit.rem(0.8125), .semibold)).foregroundColor(p.txt2)
                .frame(height: EnvKit.rem(3.25))
                .frame(maxWidth: .infinity)
            VStack(spacing: 0) {
                EnvOrbitHeader(letter: "", width: EnvKit.rem(15), ember: .synced, empty: true)
                    .padding(.bottom, EnvKit.rem(1.25))
                Text(L("env.hub.empty.title")).font(.env(EnvKit.rem(1.375), .bold)).tracking(-0.02 * EnvKit.rem(1.375)).foregroundColor(p.hi)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                envStress(L("env.hub.empty.text", ["button": L("env.share.button")]), L("env.share.button"), color: p.hi, size: EnvKit.rem(0.875))
                    .font(.env(EnvKit.rem(0.875)))
                    .foregroundColor(p.txt2)
                    .lineSpacing(EnvKit.rem(0.875) * 0.5)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: EnvKit.rem(26))
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, EnvKit.rem(0.5))
                if let first = recent.first {
                    EnvButton(L("env.hub.empty.open", ["project": name(first)]), icon: "terminal", kind: .primary, size: .lg) { open(first) }
                        .padding(.top, EnvKit.rem(1.5))
                }
                if recent.count > 1 {
                    HStack(spacing: EnvKit.rem(0.5)) {
                        Text(L("env.hub.empty.recent")).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt3)
                        ForEach(recent.dropFirst().prefix(3), id: \.self) { path in
                            Button { open(path) } label: {
                                HStack(spacing: EnvKit.rem(0.4375)) {
                                    EnvProjectTile(letter: EnvProjectTile.letter(for: name(path)), variant: EnvProjectTile.variant(for: path), size: EnvKit.rem(1.125))
                                    Text(name(path))
                                }
                            }
                            .buttonStyle(EnvButtonStyle(.secondary, size: .sm))
                        }
                    }
                    .padding(.top, EnvKit.rem(0.75))
                }
            }
            .padding(.top, EnvKit.rem(1.5))
            .padding(.horizontal, EnvKit.rem(1))
            Spacer(minLength: 0)
        }
        .onAppear(perform: load)
    }

    private func name(_ path: String) -> String { Streamer.on ? Streamer.project(path) : (path as NSString).lastPathComponent }

    private func open(_ path: String) { MainWindowController.shared?.openEnv(folder: path) }

    /// The folders worked in last, one per project, that are still there.
    private func load() {
        guard let main = MainWindowController.shared else { return }
        main.engine.recentFolders(24) { list in
            let paths = list.map(\.path)
            DispatchQueue.global(qos: .userInitiated).async {
                var seen = Set<String>(), out: [String] = []
                for f in paths {
                    var dir: ObjCBool = false
                    guard FileManager.default.fileExists(atPath: f, isDirectory: &dir), dir.boolValue, f != NSHomeDirectory() else { continue }
                    let root = EnvSync.cachedRootOf(f)
                    guard seen.insert(root).inserted else { continue }
                    out.append(root)
                    if out.count == 4 { break }
                }
                DispatchQueue.main.async { recent = out }
            }
        }
    }
}

// MARK: - The sidebar row's feed

/// Keeps the dashboard's "Ortak env'ler · N" row (chats.js) current: how many projects and invites, and the newest invite's
/// project and sender. Names and counts only, never a value.
@MainActor
final class EnvHubFeed {
    static let shared = EnvHubFeed()
    private var sub: AnyCancellable?
    private var last = ""

    /// Sends the row's data to the dashboard (`force`: even when it didn't change, e.g. the page reloaded).
    func push(force: Bool = false) {
        if sub == nil {
            sub = EnvSync.shared.objectWillChange
                .debounce(for: .milliseconds(250), scheduler: RunLoop.main)
                .sink { [weak self] _ in MainActor.assumeIsolated { self?.push() } }
        }
        let sync = EnvSync.shared
        let groups = EnvHubGroups(sync)
        let projects = groups.mine + groups.withMe
        var d: [String: Any] = ["projects": projects.count, "invites": groups.waiting.count, "names": projects.prefix(4).map { sync.shown($0.title) }]
        if let first = groups.waiting.first {
            d["title"] = sync.shown(first.title)
            d["from"] = (first.invitedBy ?? first.owner).name
        }
        guard let data = try? JSONSerialization.data(withJSONObject: d, options: [.sortedKeys]), let json = String(data: data, encoding: .utf8) else { return }
        if !force && json == last { return }
        last = json
        MainWindowController.shared?.radar.push("envHub", json)
    }
}
