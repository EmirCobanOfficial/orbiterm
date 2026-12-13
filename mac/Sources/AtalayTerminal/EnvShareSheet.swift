import AppKit
import Combine
import SwiftUI

// The Share sheet (araştırma/ortak-env/mock, screen 1): which friends get which env files of a project. Friends as a grid of
// tiles, files as a checklist whose names can each stay only on this computer, one button that says who it goes to. Sharing shows
// its progress and keeps the choices when it fails; success lands the faces on the orbit. Values stay in memory and go nowhere but
// the one API call the user asked for (EnvSync.create).

// MARK: - Model

@MainActor
final class ShareSheetModel: ObservableObject {
    struct VarRow: Identifiable {
        let id = UUID()
        var name: String
        var value: String
        var enabled: Bool
        /// The share can carry it (EnvSync.sendable); one that can't always stays here.
        var ok: Bool
        var ticked = true
        var goes: Bool { ticked && ok }
    }
    struct FileRow: Identifiable {
        var id: String { path }
        var path: String
        var ticked: Bool
        var prod: Bool
        var vars: [VarRow]
        var open = false
        var mine: Int { vars.filter { !$0.goes }.count }
    }
    enum Stage: Equatable { case picking, sharing, shared, failed }

    let folder: String
    let sync = EnvSync.shared
    @Published var files: [FileRow] = []
    @Published var loading = true
    @Published var chosen = Set<String>()
    @Published var query = ""
    @Published var stage: Stage = .picking
    @Published var error: String?
    /// 0…1 while it shares: one call to the API, so the bar creeps toward 90% and fills when the answer comes.
    @Published var progress = 0.0
    /// Who it went to (the shared screen), and what went.
    @Published var sent: [EnvPerson] = []
    @Published var receipt = (files: 0, vars: 0, mine: 0)
    @Published var title = ""
    var root = ""
    var remotes: [String] = []
    var close: () -> Void = {}

    private var streamerSub: AnyCancellable?

    init(folder: String) {
        self.folder = folder
        streamerSub = NotificationCenter.default.publisher(for: .envStreamerChanged).sink { [weak self] _ in
            MainActor.assumeIsolated { self?.objectWillChange.send() }
        }
    }

    func load() {
        let folder = folder
        DispatchQueue.global(qos: .userInitiated).async {
            let root = EnvSync.rootOf(folder)
            let found = EnvFiles.discover(in: root).files.filter { $0.kind == .env && EnvFiles.canShare($0.rel) }
            let keys = EnvSync.remoteKeys(root)
            let rows: [FileRow] = found.map { f in
                let text = (try? EnvFiles.read(f.rel, in: root).text) ?? ""
                let eff = EnvSync.effective(EnvFiles.parse(text))
                let vars = eff.sorted { $0.key < $1.key }.map {
                    VarRow(name: $0.key, value: $0.value.value, enabled: $0.value.enabled, ok: EnvSync.sendable($0.key, $0.value.value))
                }
                let prod = f.name.lowercased().contains("prod")
                return FileRow(path: f.rel, ticked: !prod, prod: prod, vars: vars)
            }
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    self.root = root
                    self.remotes = keys
                    self.title = (root as NSString).lastPathComponent
                    self.files = rows
                    self.loading = false
                }
            }
        }
    }

    var friends: [EnvPerson] {
        let q = query.trimmingCharacters(in: .whitespaces).lowercased()
        return sync.friends.filter { q.isEmpty || $0.name.lowercased().contains(q) }
    }

    /// The picked friends, in the friends' order.
    var picked: [EnvPerson] { sync.friends.filter { chosen.contains($0.id) } }

    var locked: Bool { stage == .sharing || stage == .shared }
    var canGo: Bool { !locked && !chosen.isEmpty && files.contains { $0.ticked } }

    var ticked: [FileRow] { files.filter(\.ticked) }
    var going: Int { ticked.reduce(0) { $0 + $1.vars.filter(\.goes).count } }
    var mine: Int { ticked.reduce(0) { $0 + $1.mine } }

    func go() {
        guard canGo else { return }
        var out: [(path: String, vars: [(name: String, value: String, enabled: Bool)], onlyMe: [String])] = []
        for f in files where f.ticked {
            var send: [(name: String, value: String, enabled: Bool)] = [], here: [String] = []
            for v in f.vars {
                if v.goes { send.append((v.name, v.value, v.enabled)) } else { here.append(v.name) }
            }
            out.append((f.path, send, here))
        }
        sent = picked
        receipt = (ticked.count, going, mine)
        stage = .sharing
        error = nil
        progress = 0.06
        let members = Array(chosen)
        Task {
            let creep = Task { [weak self] in
                while !Task.isCancelled {
                    try? await Task.sleep(nanoseconds: 250_000_000)
                    guard let self, self.stage == .sharing else { return }
                    self.progress += (0.9 - self.progress) * 0.12
                }
            }
            let e = await sync.create(title: title, remotes: remotes, members: members, root: root, files: out)
            creep.cancel()
            if let e {
                error = e
                progress = 0
                stage = .failed
                return
            }
            progress = 1
            try? await Task.sleep(nanoseconds: 350_000_000)
            EnvMotion.run(EnvMotion.pane) { stage = .shared }
        }
    }

    /// "Kişileri gör": the hub on the new share.
    func showPeople() {
        let id = sync.link(for: folder)?.share.id
        close()
        EnvHubWindow.show(select: id, tab: .people)
    }
}

// MARK: - The sheet

struct ShareSheetView: View {
    @ObservedObject var model: ShareSheetModel
    @ObservedObject var sync = EnvSync.shared
    @Environment(\.envPalette) private var p
    @FocusState private var searching: Bool

    var body: some View {
        Group {
            if model.stage == .shared { done } else { picking }
        }
        .frame(width: EnvKit.rem(50), height: EnvKit.rem(46.5))
        .envSurface(p.winTop)
    }

    private var me: [EnvOrbitHeader.Seat] { envSelf().map { [EnvOrbitHeader.Seat($0)] } ?? [] }
    private var letter: String { EnvProjectTile.letter(for: sync.shown(model.title)) }

    // MARK: choosing

    private var picking: some View {
        let sharing = model.stage == .sharing
        return VStack(spacing: 0) {
            head(sharing)
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
                    friendsSection
                    filesSection
                }
                .padding(.top, EnvKit.rem(0.5))
                .padding(.horizontal, EnvKit.rem(1.5))
                .padding(.bottom, EnvKit.rem(1.25))
            }
            .opacity(sharing ? 0.5 : 1)
            .allowsHitTesting(!model.locked)
            .envAnimation(.easeOut(duration: 0.2), value: sharing)
            .accessibilityElement(children: .contain)
            if model.stage == .failed, let e = model.error { errorBand(e).transition(.envRise) }
            foot(sharing)
        }
        .overlay(alignment: .top) { if sharing { EnvSheetBeam().frame(height: 2) } }
        .background {
            Button("") { searching = true }.keyboardShortcut("f", modifiers: .command).opacity(0).frame(width: 0, height: 0).accessibilityHidden(true)
        }
    }

    private func head(_ sharing: Bool) -> some View {
        let seats = me + model.picked.map { EnvOrbitHeader.Seat($0) }
        let title = sync.shown(model.title)
        return HStack(spacing: EnvKit.rem(1.25)) {
            EnvOrbitHeader(letter: letter, seats: seats, width: EnvKit.rem(8.5), ember: sharing ? .syncing : .off, lit: sharing)
            VStack(alignment: .leading, spacing: EnvKit.rem(0.375)) {
                Text(L(sharing ? "env.share.sheet.sharing" : "env.share.sheet.title")).font(.env(EnvKit.rem(1.375), .bold))
                    .tracking(-0.02 * EnvKit.rem(1.375)).foregroundColor(p.hi).lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                HStack(spacing: EnvKit.rem(0.5)) {
                    EnvProjectTile(letter: letter, size: EnvKit.rem(1.25))
                    Text(title).font(.env(EnvKit.rem(0.8125), .semibold)).foregroundColor(p.hi).lineLimit(1)
                    if !model.root.isEmpty {
                        Text(envFolderText(model.root)).font(.env(EnvKit.rem(0.8125), .medium, mono: true)).foregroundColor(p.txt3).lineLimit(1).truncationMode(.middle)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.top, EnvKit.rem(1.25))
        .padding(.leading, EnvKit.rem(1.25))
        .padding(.trailing, EnvKit.rem(1.5))
        .padding(.bottom, EnvKit.rem(0.5))
    }

    /// A section's title (`.lab`) with its note beside it ("3 seçili"), and what goes at its right.
    private func section<R: View>(_ title: String, _ note: String, @ViewBuilder right: () -> R) -> some View {
        let size = EnvKit.rem(0.6875)
        return HStack(spacing: EnvKit.rem(1)) {
            HStack(spacing: EnvKit.rem(0.5)) {
                Text(EnvKit.upper(title)).font(.env(size, .bold)).tracking(0.1 * size).foregroundColor(p.txt3)
                Text(EnvKit.upper(note)).font(.env(size, .medium)).tracking(0.1 * size).monospacedDigit().foregroundColor(p.dim)
            }
            .lineLimit(1)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            right()
        }
    }

    private var friendsSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            section(L("env.share.sheet.friends"), L("env.share.sheet.chosen", ["count": model.chosen.count])) {
                if !sync.friends.isEmpty {
                    HStack(spacing: EnvKit.rem(0.75)) {
                        Text(L("env.share.picker.count", ["count": sync.friends.count])).font(.env(EnvKit.rem(0.75))).monospacedDigit().foregroundColor(p.txt3)
                        EnvSearchField(text: $model.query, placeholder: L("env.share.sheet.search"), hint: "⌘F", height: EnvKit.rem(1.875), focused: $searching)
                            .frame(width: EnvKit.rem(13))
                    }
                }
            }
            .padding(.top, EnvKit.rem(1.125))
            .padding(.bottom, EnvKit.rem(0.625))
            if sync.friends.isEmpty {
                Text(L("env.share.sheet.noFriends")).font(.env(EnvKit.rem(0.8125))).foregroundColor(p.txt2)
            } else if model.friends.isEmpty {
                Text(L("env.share.picker.none", ["query": model.query])).font(.env(EnvKit.rem(0.8125))).foregroundColor(p.txt2)
            } else {
                EnvFriendGrid(people: model.friends, checked: model.chosen) { person in
                    if model.chosen.contains(person.id) { model.chosen.remove(person.id) } else { model.chosen.insert(person.id) }
                }
            }
        }
    }

    private var filesSection: some View {
        let going = model.going, mine = model.mine
        let right = L("env.share.sheet.going", ["count": going]) + (mine > 0 ? " · " + L("env.share.sheet.file.onlyMe", ["count": mine]) : "")
        return VStack(alignment: .leading, spacing: 0) {
            section(L("env.share.sheet.files"), "\(model.ticked.count) / \(model.files.count)") {
                if !model.files.isEmpty { Text(right).font(.env(EnvKit.rem(0.75))).monospacedDigit().foregroundColor(p.txt3).lineLimit(1) }
            }
            .padding(.top, EnvKit.rem(1.5))
            .padding(.bottom, EnvKit.rem(0.625))
            if model.loading {
                EnvSpinner().padding(.vertical, EnvKit.rem(0.5))
            } else if model.files.isEmpty {
                Text(L("env.share.sheet.noFiles")).font(.env(EnvKit.rem(0.8125))).foregroundColor(p.txt2)
            } else {
                EnvCard {
                    ForEach(Array(model.files.indices), id: \.self) { i in
                        VStack(spacing: 0) {
                            if i > 0 { EnvHairline() }
                            EnvShareFileRow(file: $model.files[i], locked: model.locked)
                        }
                    }
                }
            }
        }
    }

    private func errorBand(_ e: String) -> some View {
        let offline = !sync.online || e == L("env.share.err.offline")
        return HStack(spacing: EnvKit.rem(0.75)) {
            Image(systemName: offline ? "wifi.slash" : "exclamationmark.triangle").font(.system(size: EnvKit.rem(0.75), weight: .semibold))
                .foregroundColor(p.redSoft)
                .frame(width: EnvKit.rem(1.75), height: EnvKit.rem(1.75))
                .background(Circle().fill(p.red.opacity(0.18)))
            VStack(alignment: .leading, spacing: EnvKit.rem(0.0625)) {
                Text(offline ? L("env.share.sheet.offline.title") : e).font(.env(EnvKit.rem(0.8125), .semibold)).foregroundColor(p.hi)
                    .fixedSize(horizontal: false, vertical: true)
                Text(L(offline ? "env.share.sheet.offline.text" : "env.share.sheet.failed.text")).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt2)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, EnvKit.rem(0.625))
        .padding(.leading, EnvKit.rem(0.625))
        .padding(.trailing, EnvKit.rem(0.75))
        .background(RoundedRectangle(cornerRadius: EnvKit.rem(0.75), style: .continuous).fill(p.red.opacity(0.1)))
        .overlay(RoundedRectangle(cornerRadius: EnvKit.rem(0.75), style: .continuous).strokeBorder(p.red.opacity(0.34), lineWidth: 1))
        .padding(.horizontal, EnvKit.rem(1.5))
        .padding(.bottom, EnvKit.rem(0.25))
        .accessibilityElement(children: .combine)
    }

    private func foot(_ sharing: Bool) -> some View {
        let n = model.chosen.count
        let go = n == 0 ? L("env.share.sheet.go_none") : n == 1 ? L("env.share.sheet.go_one", ["name": model.picked.first?.name ?? ""]) : L("env.share.sheet.go_other", ["count": n])
        let state: EnvProgress = sharing ? .busy : model.stage == .failed ? .failure : .idle
        return HStack(spacing: EnvKit.rem(1)) {
            if sharing {
                VStack(alignment: .leading, spacing: EnvKit.rem(0.5)) {
                    EnvProgressBar(value: model.progress, label: L("env.share.sheet.sharing"))
                    Text(L("env.share.sheet.progress", ["count": model.sent.count, "files": L("env.share.files", ["count": model.receipt.files])]))
                        .font(.env(EnvKit.rem(0.75))).monospacedDigit().foregroundColor(p.txt3).lineLimit(1)
                }
                .accessibilityElement(children: .combine)
            } else {
                HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.5)) {
                    Image(systemName: "lock").font(.system(size: EnvKit.rem(0.75)))
                    Text(L("env.share.sheet.info")).font(.env(EnvKit.rem(0.75))).lineSpacing(EnvKit.rem(0.75) * 0.25).fixedSize(horizontal: false, vertical: true)
                }
                .foregroundColor(p.txt3)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: EnvKit.rem(0.625)) {
                EnvButton(L("env.kit.cancel")) { model.close() }
                    .keyboardShortcut(.cancelAction)
                    .disabled(sharing)
                EnvProgressButton(state: state, title: go, busyTitle: L("env.share.sheet.sharing"), successTitle: L("env.share.sheet.shared"),
                                  failureTitle: L("env.share.sheet.retry"), size: .lg, kbd: "↩", isDefault: true, enabled: model.canGo) { model.go() }
            }
            .fixedSize()
        }
        .padding(.top, EnvKit.rem(0.875))
        .padding(.bottom, EnvKit.rem(1))
        .padding(.horizontal, EnvKit.rem(1.5))
        .background(p.deep.opacity(0.22))
        .overlay(alignment: .top) { Rectangle().fill(p.hair).frame(height: 1) }
    }

    // MARK: shared

    private var done: some View {
        let names = model.sent.map(\.name)
        let f = ListFormatter()
        f.locale = I18n.locale
        let list = f.string(from: names) ?? names.joined(separator: ", ")
        return VStack(spacing: 0) {
            VStack(spacing: 0) {
                Spacer(minLength: 0)
                EnvOrbitHeader(letter: letter, seats: me + model.sent.map { EnvOrbitHeader.Seat($0) }, width: EnvKit.rem(19), lit: true, landing: true, stamp: true)
                    .padding(.top, EnvKit.rem(1))
                    .padding(.bottom, EnvKit.rem(0.75))
                Text(L("env.share.sheet.shared")).font(.env(EnvKit.rem(1.875), .heavy)).tracking(-0.025 * EnvKit.rem(1.875)).foregroundColor(p.hi)
                    .accessibilityAddTraits(.isHeader)
                Text(L("env.share.sheet.done.text", ["count": names.count, "names": list]))
                    .font(.env(EnvKit.rem(0.875))).foregroundColor(p.txt2).lineSpacing(EnvKit.rem(0.875) * 0.5)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: EnvKit.rem(30))
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, EnvKit.rem(0.625))
                HStack(spacing: EnvKit.rem(0.5)) {
                    EnvReceiptPill(icon: "doc", text: L("env.share.files", ["count": model.receipt.files]))
                    EnvReceiptPill(icon: "key", text: L("env.variables", ["count": model.receipt.vars]))
                    if model.receipt.mine > 0 { EnvReceiptPill(icon: "lock", text: L("env.share.sheet.file.onlyMe", ["count": model.receipt.mine])) }
                }
                .padding(.top, EnvKit.rem(1.25))
                EnvFadeScroll(maxHeight: EnvKit.rem(9.5)) {
                    EnvCardList(model.sent, id: \.id) { person in
                        HStack(spacing: EnvKit.rem(0.75)) {
                            EnvAvatar(person, size: EnvKit.rem(1.75))
                            HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.375)) {
                                Text(person.name).font(.env(EnvKit.rem(0.875), .semibold)).foregroundColor(p.hi).lineLimit(1)
                                if let tag = EnvKit.tag(person.tag) { Text(tag).font(.env(EnvKit.rem(0.6875), .medium, mono: true)).foregroundColor(p.txt3) }
                            }
                            Spacer(minLength: 0)
                            EnvRoleChip(role: .invited)
                        }
                        .padding(.leading, EnvKit.rem(1))
                        .padding(.trailing, EnvKit.rem(0.875))
                        .frame(minHeight: EnvKit.rem(3))
                    }
                }
                .frame(maxWidth: EnvKit.rem(28))
                .padding(.top, EnvKit.rem(1.5))
                Spacer(minLength: 0)
            }
            .padding(.horizontal, EnvKit.rem(2))
            .padding(.top, EnvKit.rem(0.5))
            .padding(.bottom, EnvKit.rem(1.5))
            HStack(spacing: EnvKit.rem(1)) {
                HStack(alignment: .firstTextBaseline, spacing: EnvKit.rem(0.5)) {
                    Image(systemName: "checkmark").font(.system(size: EnvKit.rem(0.75), weight: .semibold))
                    Text(L("env.share.sheet.done.note")).font(.env(EnvKit.rem(0.75))).fixedSize(horizontal: false, vertical: true)
                }
                .foregroundColor(p.txt3)
                .frame(maxWidth: .infinity, alignment: .leading)
                HStack(spacing: EnvKit.rem(0.625)) {
                    EnvButton(L("env.share.sheet.done.people")) { model.showPeople() }
                    EnvButton(L("env.share.sheet.done.ok"), kind: .primary, size: .lg, kbd: "↩") { model.close() }
                        .keyboardShortcut(.defaultAction)
                }
                .fixedSize()
            }
            .padding(.top, EnvKit.rem(0.875))
            .padding(.bottom, EnvKit.rem(1))
            .padding(.horizontal, EnvKit.rem(1.5))
            .background(p.deep.opacity(0.22))
            .overlay(alignment: .top) { Rectangle().fill(p.hair).frame(height: 1) }
        }
        .transition(.opacity)
    }
}

// MARK: - Parts

/// A file of the project: its tick, its path (folder dimmed), the prod warning, how many names stay here, and its names to
/// open (`.ev-file`). A click anywhere on the row ticks it.
private struct EnvShareFileRow: View {
    @Binding var file: ShareSheetModel.FileRow
    let locked: Bool
    @Environment(\.envPalette) private var p
    @Environment(\.accessibilityReduceMotion) private var reduce
    @State private var hover = false

    var body: some View {
        let sync = EnvSync.shared
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: EnvKit.rem(0.75)) {
                EnvCheckbox(on: file.ticked)
                VStack(alignment: .leading, spacing: EnvKit.rem(0.25)) {
                    EnvPath(path: sync.shown(file.path), size: EnvKit.rem(0.8125), nameColor: file.ticked ? p.hi : p.txt2)
                    if file.prod {
                        HStack(spacing: EnvKit.rem(0.3125)) {
                            Image(systemName: "exclamationmark.triangle").font(.system(size: EnvKit.rem(0.6875), weight: .semibold))
                            Text(L("env.share.sheet.file.prodHint")).font(.env(EnvKit.rem(0.75)))
                        }
                        .foregroundColor(p.amber)
                    }
                }
                Spacer(minLength: 0)
                if file.mine > 0 {
                    HStack(spacing: EnvKit.rem(0.25)) {
                        Image(systemName: "lock").font(.system(size: EnvKit.rem(0.625), weight: .semibold))
                        Text(L("env.share.sheet.file.onlyMe", ["count": file.mine]))
                    }
                    .font(.env(EnvKit.rem(0.75)))
                    .foregroundColor(p.txt3)
                }
                Button {
                    withAnimation(reduce ? nil : EnvMotion.expand) { file.open.toggle() }
                } label: {
                    HStack(spacing: EnvKit.rem(0.3125)) {
                        Text(L("env.variables", ["count": file.vars.count]))
                        Image(systemName: "chevron.down").font(.system(size: EnvKit.rem(0.625), weight: .bold))
                            .rotationEffect(.degrees(file.open ? 180 : 0))
                    }
                    .font(.env(EnvKit.rem(0.75), .semibold))
                    .foregroundColor(hover ? p.hi : p.accentSoft)
                    .padding(.leading, EnvKit.rem(0.625))
                    .padding(.trailing, EnvKit.rem(0.5))
                    .frame(height: EnvKit.rem(1.625))
                    .background(Capsule().fill(p.accent.opacity(hover ? 0.12 : 0)))
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .onHover { hover = $0 }
            }
            .padding(.vertical, EnvKit.rem(0.375))
            .padding(.leading, EnvKit.rem(1))
            .padding(.trailing, EnvKit.rem(0.75))
            .frame(minHeight: EnvKit.rem(2.875))
            .contentShape(Rectangle())
            .onTapGesture { if !locked { file.ticked.toggle() } }
            .accessibilityElement(children: .contain)
            .accessibilityAddTraits(file.ticked ? [.isButton, .isSelected] : .isButton)
            if file.open {
                VStack(alignment: .leading, spacing: EnvKit.rem(0.5)) {
                    Text(L("env.share.sheet.namesHint")).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt3)
                    FlowLayout(spacing: EnvKit.rem(0.375)) {
                        ForEach($file.vars) { $v in
                            EnvNameChip(name: v.name, shared: v.ok ? $v.ticked : .constant(false), disabled: locked || !v.ok)
                                .help(v.ok ? "" : L("env.share.err.badVar", ["key": v.name]))
                        }
                    }
                }
                .padding(.top, EnvKit.rem(0.125))
                .padding(.leading, EnvKit.rem(2.875))
                .padding(.trailing, EnvKit.rem(1))
                .padding(.bottom, EnvKit.rem(0.875))
                .transition(.opacity)
            }
        }
        .envSurface(p.winTop)
    }
}

/// A receipt's line on the shared screen (`.ev-pill` plain, 1.75 rem): "3 dosya", "18 değişken", "1 sadece bende".
private struct EnvReceiptPill: View {
    let icon: String
    let text: String
    @Environment(\.envPalette) private var p

    var body: some View {
        HStack(spacing: EnvKit.rem(0.3125)) {
            Image(systemName: icon).font(.system(size: EnvKit.rem(0.6875), weight: .semibold))
            Text(text).font(.env(EnvKit.rem(0.75), .semibold))
        }
        .foregroundColor(p.txt2)
        .padding(.horizontal, EnvKit.rem(0.75))
        .frame(height: EnvKit.rem(1.75))
        .overlay(Capsule().strokeBorder(p.hair2, lineWidth: 1))
        .fixedSize()
    }
}

/// The light that runs along the sheet's top edge while it shares (`.ev-beam`); still under Reduce Motion.
private struct EnvSheetBeam: View {
    @Environment(\.envPalette) private var p
    @Environment(\.accessibilityReduceMotion) private var reduce

    var body: some View {
        GeometryReader { g in
            TimelineView(.animation(paused: reduce)) { t in
                let k = reduce ? 0.5 : t.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.2) / 1.2
                LinearGradient(colors: [p.accentSoft.opacity(0), p.accentSoft, p.accentPale, p.accentSoft.opacity(0)], startPoint: .leading, endPoint: .trailing)
                    .frame(width: g.size.width)
                    .offset(x: g.size.width * (k * 2 - 1))
            }
        }
        .clipped()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
