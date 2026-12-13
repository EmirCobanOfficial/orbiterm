import AppKit
import SwiftUI

// Who is in a share: the hub's Kişiler pane (EnvHubView.swift draws its header and tabs above it). The owner, admins and members
// with what each did last, the invites still waiting, what this account may do on each (the "…" menu and the right-click menu are
// the same list; removing asks inline under the row), adding friends, the names kept only on this computer, and stopping or
// leaving the share. What a person did last comes from the share's history, names only, never a value.

// MARK: - Model

@MainActor
final class ManageModel: ObservableObject {
    /// An inline confirm that is open: under a person's row, or the danger card's.
    enum Ask: Equatable {
        case remove(String), cancel(String), demote(String), stop, leave
        var row: String? {
            switch self {
            case .remove(let id), .cancel(let id), .demote(let id): return id
            case .stop, .leave: return nil
            }
        }
    }

    let id: String
    @Published var query = ""
    @Published var pick = Set<String>()
    @Published var adding = false
    @Published var addState: EnvProgress = .idle
    @Published var addError: String?
    /// Rows at work (member id → what is happening, "Çıkarılıyor…") and rows whose action failed.
    @Published var rowBusy: [String: String] = [:]
    @Published var rowError: [String: String] = [:]
    var retry: [String: () -> Void] = [:]
    @Published var ask: Ask?
    @Published var askBusy = false
    @Published var askError: String?
    /// What each person did last ("Bugün 13:05 · SENTRY_DSN ekledi") and who invited each waiting one, from the history.
    @Published var acts: [String: String] = [:]
    @Published var invitedBy: [String: String] = [:]
    var close: () -> Void = {}
    private var loadedSeq: Int?

    init(id: String) { self.id = id }

    /// Reads the newest page of the history again when the share changed.
    func loadActs() {
        let sync = EnvSync.shared
        guard let s = sync.share(id), loadedSeq != s.seq else { return }
        loadedSeq = s.seq
        Task {
            let r = await sync.log(id, before: nil, limit: 60)
            guard r.error == nil else { loadedSeq = nil; return }
            let me = sync.accountId
            var acts: [String: String] = [:], by: [String: String] = [:]
            for e in r.entries {
                if e.kind == "invited", let t = e.target?.id, by[t] == nil, let d = envDate(e.at) {
                    by[t] = e.actor?.id == me ? L("env.people.invitedByYou", ["when": Self.when(d)])
                        : L("env.people.invitedBy", ["name": e.actor?.name ?? L("env.history.deleted"), "when": Self.when(d)])
                }
                guard let a = e.actor?.id, acts[a] == nil, let line = Self.line(e) else { continue }
                acts[a] = line
            }
            self.acts = acts
            invitedBy = by
        }
    }

    /// A history line as the last thing someone did; nil for kinds that don't say it (an invite, a role change).
    static func line(_ e: EnvLogEntry) -> String? {
        guard let d = envDate(e.at) else { return nil }
        let w = when(d)
        let name = EnvAlias.name(e.name ?? ""), path = e.path.map { EnvSync.shared.shown($0) } ?? ""
        switch e.kind {
        case "created":
            let f = DateFormatter()
            f.locale = I18n.locale
            f.setLocalizedDateFormatFromTemplate("dMMMM")
            return L("env.people.started", ["date": f.string(from: d)])
        case "joined": return L("env.people.act.joined", ["when": w])
        case "var_added": return L("env.people.act.var_added", ["when": w, "name": name])
        case "var_deleted": return L("env.people.act.var_deleted", ["when": w, "name": name])
        case "var_restored": return L("env.people.act.var_restored", ["when": w, "name": name])
        case "var_changed", "var_on", "var_off": return L("env.people.act.var_changed", ["when": w, "name": name])
        case "file_added": return L("env.people.act.file_added", ["when": w, "path": path])
        case "file_removed": return L("env.people.act.file_removed", ["when": w, "path": path])
        default: return nil
        }
    }

    /// "Bugün 13:05", "Dün 22:40", "3 gün önce".
    static func when(_ d: Date) -> String {
        let cal = Calendar.current
        let t = DateFormatter()
        t.locale = I18n.locale
        t.dateStyle = .none
        t.timeStyle = .short
        if cal.isDateInToday(d) { return L("env.people.when.today", ["time": t.string(from: d)]) }
        if cal.isDateInYesterday(d) { return L("env.people.when.yesterday", ["time": t.string(from: d)]) }
        return envAgo(d)
    }
}

// MARK: - The pane

struct ManageView: View {
    @ObservedObject var model: ManageModel
    /// Scrolls the hub's pane to an anchor ("danger"), so a confirm opened from the toolbar's menu is seen.
    var scrollTo: (String) -> Void = { _ in }
    @ObservedObject var sync = EnvSync.shared
    @Environment(\.envPalette) private var p

    /// A person of the share with their role.
    private struct Who: Identifiable {
        let person: EnvPerson
        let role: EnvRole
        let member: EnvMember?
        var id: String { person.id }
    }

    var body: some View {
        if let s = sync.share(model.id) {
            content(s)
                .task(id: s.seq) { model.loadActs() }
                .onChange(of: model.ask) { ask in
                    if ask == .stop || ask == .leave { scrollTo("danger") }
                }
        } else {
            Color.clear.frame(height: 1).onAppear { model.close() }
        }
    }

    private func content(_ s: EnvShare) -> some View {
        let manager = sync.canManage(s)
        let inside = people(s)
        let waiting = s.members.filter { $0.invited == true && $0.owner != true && $0.id != s.owner.id }
        return VStack(alignment: .leading, spacing: 0) {
            EnvSectionHeader(title: L("env.share.manage.people"), count: inside.count) {
                if manager && !model.adding {
                    EnvButton(L("env.people.add"), icon: "person.badge.plus", kind: .primary, size: .sm) {
                        EnvMotion.run(EnvMotion.pane) { model.adding = true }
                        model.addError = nil
                        model.addState = .idle
                    }
                }
            }
            .frame(minHeight: EnvKit.rem(1.75))
            .padding(.horizontal, EnvKit.rem(0.25))
            .padding(.bottom, EnvKit.rem(0.625))
            if model.adding && manager {
                addCard(s).padding(.bottom, EnvKit.rem(0.75)).transition(.envRise)
            }
            EnvCard {
                ForEach(Array(inside.enumerated()), id: \.element.id) { i, who in
                    VStack(spacing: 0) {
                        if i > 0 { EnvHairline() }
                        row(who, s)
                        confirm(for: who.person, s)
                    }
                    .transition(.envRowGone)
                }
            }
            .envAnimation(EnvMotion.rowGone, value: inside.map(\.id))
            if !waiting.isEmpty {
                EnvSectionHeader(L("env.share.manage.waiting"), count: waiting.count)
                    .padding(.horizontal, EnvKit.rem(0.25))
                    .padding(.top, EnvKit.rem(1.75))
                    .padding(.bottom, EnvKit.rem(0.625))
                EnvCard {
                    ForEach(Array(waiting.enumerated()), id: \.element.id) { i, m in
                        VStack(spacing: 0) {
                            if i > 0 { EnvHairline() }
                            pendingRow(m, manager: manager)
                            confirm(for: m.person, s)
                        }
                        .transition(.envRowGone)
                    }
                }
                .envAnimation(EnvMotion.rowGone, value: waiting.map(\.id))
            }
            if !manager {
                EnvNote(text: L("env.people.notManager", ["name": s.owner.name]))
                    .padding(.horizontal, EnvKit.rem(0.25))
                    .padding(.top, EnvKit.rem(0.625))
            }
            onlyMe(s)
            danger(s)
                .padding(.top, EnvKit.rem(1.75))
                .id("danger")
        }
        .envSurface(envMix(p.winTop, p.txt, 0.045))
    }

    /// The owner first, then this account, then admins, then members.
    private func people(_ s: EnvShare) -> [Who] {
        let me = sync.accountId
        let rank = { (m: EnvMember) -> Int in m.id == me ? 0 : m.admin == true ? 1 : 2 }
        let accepted = s.members.filter { $0.invited != true && $0.owner != true && $0.id != s.owner.id }
            .enumerated().sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map(\.element)
        return [Who(person: s.owner, role: .owner, member: nil)] + accepted.map { Who(person: $0.person, role: $0.admin == true ? .admin : .member, member: $0) }
    }

    // MARK: rows

    private func row(_ who: Who, _ s: EnvShare) -> some View {
        let me = who.id == sync.accountId
        let detail: String? = {
            guard me else { return model.acts[who.id] }
            if let root = sync.linkedRoots().first(where: { $0.value == s.id })?.key { return L("env.people.thisMac", ["path": envFolderText(root)]) }
            return L("env.people.thisMac.none")
        }()
        return EnvPersonRow(person: who.person, me: me, role: who.role, detail: detail, busy: model.rowBusy[who.id], error: model.rowError[who.id],
                            onRetry: model.retry[who.id], actions: actions(who, s))
    }

    private func pendingRow(_ m: EnvMember, manager: Bool) -> some View {
        let takeBack = EnvAction(id: "cancel", title: L("env.share.manage.cancelInvite"), role: .destructive) { model.ask = .cancel(m.id) }
        return EnvPersonRow(person: m.person, pending: true, role: .invited, detail: model.invitedBy[m.id], busy: model.rowBusy[m.id],
                            error: model.rowError[m.id], onRetry: model.retry[m.id], actions: []) {
            if manager {
                EnvButton(L("env.share.manage.takeBack"), icon: "arrow.uturn.backward", kind: .ghost, size: .sm) { model.ask = .cancel(m.id) }
            }
        }
        .envContextMenu(manager && model.rowBusy[m.id] == nil ? [takeBack] : [])
    }

    /// What this account may do on a person (API rules: yoneticiler-gecmis.md, Yetkiler), for the "…" and the right-click menu.
    private func actions(_ who: Who, _ s: EnvShare) -> [EnvAction] {
        let id = who.id
        let ownerRow = id == s.owner.id
        let theirAdmin = !ownerRow && who.member?.admin == true
        let iOwn = sync.isOwner(s)
        let iAdmin = sync.canManage(s)
        let mine = id == sync.accountId
        var a: [EnvAction] = []
        if iAdmin && !ownerRow && !theirAdmin {
            a.append(EnvAction(id: "admin", title: L("env.share.manage.makeAdmin")) { setAdmin(id, true) })
        }
        if !ownerRow && theirAdmin && (iOwn || mine) {
            a.append(EnvAction(id: "demote", title: L(mine ? "env.share.manage.stopAdmin" : "env.share.manage.removeAdmin")) { model.ask = .demote(id) })
        }
        if !ownerRow && !mine && (iOwn || (iAdmin && !theirAdmin)) {
            a.append(.separator)
            a.append(EnvAction(id: "remove", title: L("env.share.manage.remove"), role: .destructive) { model.ask = .remove(id) })
        }
        return a
    }

    /// The inline confirm under a person's row, when one is open there.
    private func confirm(for person: EnvPerson, _ s: EnvShare) -> some View {
        let ask = model.ask?.row == person.id ? model.ask : nil
        let mine = person.id == sync.accountId
        let text: (icon: String, title: String, message: String, button: String) = {
            switch ask {
            case .cancel:
                return ("arrow.uturn.backward", L("env.share.cancelInvite.title", ["name": person.name]), L("env.share.cancelInvite.text"), L("env.share.manage.cancelInvite"))
            case .demote:
                return ("shield.slash", L(mine ? "env.share.stopAdmin.title" : "env.share.removeAdmin.title", ["name": person.name]),
                        L(mine ? "env.share.stopAdmin.text" : "env.share.removeAdmin.text"), L(mine ? "env.share.manage.stopAdmin" : "env.share.manage.removeAdmin"))
            default:
                return ("person.badge.minus", L("env.share.remove.title", ["name": person.name]), L("env.share.keepNote"), L("env.share.manage.remove"))
            }
        }()
        let open = Binding(get: { model.ask?.row == person.id }, set: { if !$0 { model.ask = nil } })
        return EnvInlineConfirm(isPresented: open, icon: text.icon, title: text.title, message: text.message, confirmTitle: text.button) {
            guard let ask else { return }
            model.ask = nil
            switch ask {
            case .remove(let id): run(id, L("env.people.busy.remove")) { await sync.removeMember(model.id, member: id) }
            case .cancel(let id): run(id, L("env.people.busy.cancel")) { await sync.removeMember(model.id, member: id) }
            case .demote(let id): run(id, L("env.people.busy.admin")) { await sync.setAdmin(model.id, member: id, admin: false) }
            case .stop, .leave: break
            }
        }
    }

    /// One row action: the row dims with a spinner and the words while it runs; if it fails, the error shows under the row with
    /// Tekrar dene.
    private func run(_ row: String, _ busy: String, _ op: @escaping () async -> String?) {
        let model = self.model
        model.rowBusy[row] = busy
        model.rowError[row] = nil
        model.retry[row] = { run(row, busy, op) }
        Task {
            let e = await op()
            model.rowBusy[row] = nil
            model.rowError[row] = e
            if e == nil { model.retry[row] = nil }
        }
    }

    private func setAdmin(_ member: String, _ on: Bool) {
        run(member, L("env.people.busy.admin")) { await sync.setAdmin(model.id, member: member, admin: on) }
    }

    // MARK: adding people

    private func addable(_ s: EnvShare) -> [EnvPerson] {
        let inside = Set(s.members.map(\.id) + [s.owner.id])
        return sync.friends.filter { !inside.contains($0.id) }
    }

    private func addCard(_ s: EnvShare) -> some View {
        let pool = addable(s)
        let q = model.query.trimmingCharacters(in: .whitespaces).lowercased()
        let shown = pool.filter { q.isEmpty || $0.name.lowercased().contains(q) }
        let working = model.addState == .busy || model.addState == .success
        let n = model.pick.count
        return EnvCard {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: EnvKit.rem(0.625)) {
                    EnvSearchField(text: $model.query, placeholder: L("env.share.sheet.search"))
                    Text(L("env.people.addable", ["count": pool.count])).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt2).lineLimit(1).fixedSize()
                }
                .padding(.bottom, EnvKit.rem(0.75))
                if pool.isEmpty {
                    Text(L(sync.friends.isEmpty ? "env.share.sheet.noFriends" : "env.people.addNone")).font(.env(EnvKit.rem(0.8125))).foregroundColor(p.txt2)
                } else if shown.isEmpty {
                    Text(L("env.share.picker.none", ["query": model.query])).font(.env(EnvKit.rem(0.8125))).foregroundColor(p.txt2)
                } else {
                    EnvFriendGrid(people: shown, checked: model.pick, columns: 3) { person in
                        if model.pick.contains(person.id) { model.pick.remove(person.id) } else { model.pick.insert(person.id) }
                    }
                    .disabled(working)
                }
                if let e = model.addError {
                    Label(e, systemImage: "exclamationmark.triangle").font(.env(EnvKit.rem(0.75))).foregroundColor(p.redSoft).padding(.top, EnvKit.rem(0.625))
                }
                HStack(spacing: EnvKit.rem(0.5)) {
                    Spacer(minLength: 0)
                    EnvButton(L("env.kit.cancel")) {
                        EnvMotion.run(EnvMotion.pane) { model.adding = false }
                        model.pick = []
                        model.query = ""
                        model.addError = nil
                        model.addState = .idle
                    }
                    .keyboardShortcut(.cancelAction)
                    .disabled(working)
                    EnvProgressButton(state: model.addState, title: n > 1 ? L("env.share.manage.invite_other", ["count": n]) : L("env.share.manage.invite_one"),
                                      busyTitle: L("env.share.manage.inviting"), successTitle: L("env.share.manage.invitedDone"), enabled: n > 0) { add(s) }
                }
                .padding(.top, EnvKit.rem(0.875))
            }
            .padding(EnvKit.rem(1))
        }
    }

    private func add(_ s: EnvShare) {
        let model = self.model
        let ids = sync.friends.map(\.id).filter { model.pick.contains($0) }
        guard !ids.isEmpty else { return }
        model.addState = .busy
        model.addError = nil
        Task {
            for f in ids {
                if let e = await sync.addMember(s.id, friend: f) { model.addError = e; break }
                model.pick.remove(f)
            }
            guard model.addError == nil else { model.addState = .failure; return }
            model.addState = .success
            try? await Task.sleep(nanoseconds: UInt64(EnvMotion.successHold * 1_000_000_000))
            EnvMotion.run(EnvMotion.pane) { model.adding = false }
            model.addState = .idle
            model.pick = []
            model.query = ""
        }
    }

    // MARK: names kept only here

    /// The names of each file of the share kept only on this computer: never sent, never changed by a friend. One more can be
    /// kept from the file's other names; the × shares one again.
    @ViewBuilder
    private func onlyMe(_ s: EnvShare) -> some View {
        let files = sync.onlyMeFiles(shareId: s.id)
        if !files.isEmpty {
            EnvSectionHeader(title: L("env.share.manage.onlyMe.title")) {
                Text(L("env.people.onlyMe.sub")).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt3).lineLimit(1)
            }
            .padding(.horizontal, EnvKit.rem(0.25))
            .padding(.top, EnvKit.rem(1.75))
            .padding(.bottom, EnvKit.rem(0.625))
            EnvCard {
                ForEach(Array(files.enumerated()), id: \.element.id) { i, f in
                    VStack(spacing: 0) {
                        if i > 0 { EnvHairline() }
                        onlyMeFile(f, s)
                    }
                }
            }
            EnvNote(text: L("env.people.onlyMe.note"))
                .padding(.horizontal, EnvKit.rem(0.25))
                .padding(.top, EnvKit.rem(0.625))
        }
    }

    private func onlyMeFile(_ f: EnvSync.OnlyMeFile, _ s: EnvShare) -> some View {
        VStack(alignment: .leading, spacing: EnvKit.rem(0.625)) {
            HStack(spacing: EnvKit.rem(0.75)) {
                HStack(spacing: EnvKit.rem(0.4375)) {
                    Image(systemName: "doc").font(.system(size: EnvKit.rem(0.75))).foregroundColor(p.txt2)
                    EnvPath(path: sync.shown(f.path), nameColor: p.txt, dirColor: p.txt)
                }
                Spacer(minLength: 0)
                if !f.others.isEmpty {
                    EnvButton(L("env.people.onlyMe.keep"), icon: "plus", size: .xs) {
                        popUp(f.others.map { n in EnvAction(id: n, title: EnvAlias.name(n)) { sync.setLocal(shareId: s.id, path: f.path, name: n, local: true) } })
                    }
                }
            }
            if f.mine.isEmpty {
                Text(L("env.people.onlyMe.none")).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt3)
            } else {
                FlowLayout(spacing: EnvKit.rem(0.375)) {
                    ForEach(f.mine, id: \.self) { n in
                        EnvChip(text: EnvAlias.name(n), onRemove: { sync.setLocal(shareId: s.id, path: f.path, name: n, local: false) }, removeHelp: L("env.share.manage.onlyMe.remove"))
                    }
                }
            }
        }
        .padding(.vertical, EnvKit.rem(0.875))
        .padding(.horizontal, EnvKit.rem(1))
    }

    /// A list of names as a menu under the pointer.
    private func popUp(_ actions: [EnvAction]) {
        guard let e = NSApp.currentEvent, let v = e.window?.contentView else { return }
        let menu = EnvAction.menu(actions)
        menu.popUp(positioning: nil, at: v.convert(e.locationInWindow, from: nil), in: v)
    }

    // MARK: stopping and leaving

    private func danger(_ s: EnvShare) -> some View {
        let iOwn = sync.isOwner(s)
        let icon = iOwn ? "stop.circle" : "rectangle.portrait.and.arrow.right"
        let title = sync.shown(s.title)
        let others = s.members.filter { $0.id != sync.accountId && $0.id != s.owner.id }.count + (iOwn ? 0 : 1)
        let open = Binding(get: { model.ask == (iOwn ? .stop : .leave) }, set: { if !$0 { model.ask = nil; model.askError = nil } })
        return EnvCard {
            HStack(spacing: EnvKit.rem(1)) {
                VStack(alignment: .leading, spacing: EnvKit.rem(0.1875)) {
                    Text(L(iOwn ? "env.share.manage.stop" : "env.share.manage.leave")).font(.env(EnvKit.rem(0.875), .semibold)).foregroundColor(p.hi)
                    Text(L(iOwn ? "env.share.stop.text" : "env.share.leave.text")).font(.env(EnvKit.rem(0.75))).foregroundColor(p.txt3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                EnvButton(L(iOwn ? "env.share.manage.stop" : "env.share.manage.leave"), icon: icon, kind: .destructive, size: .sm) {
                    model.askError = nil
                    model.ask = iOwn ? .stop : .leave
                }
            }
            .padding(.vertical, EnvKit.rem(0.875))
            .padding(.horizontal, EnvKit.rem(1))
            EnvInlineConfirm(isPresented: open, icon: icon,
                             title: L(iOwn ? "env.share.stop.title" : "env.share.leave.title", ["title": title]),
                             message: iOwn ? L("env.people.stop.text", ["count": others]) : L("env.share.leave.text"),
                             confirmTitle: L(iOwn ? "env.share.manage.stop" : "env.share.manage.leave"),
                             busyTitle: L(iOwn ? "env.people.busy.stop" : "env.people.busy.leave"),
                             busy: model.askBusy, error: model.askError) { end(s, owner: iOwn) }
        }
    }

    private func end(_ s: EnvShare, owner: Bool) {
        let model = self.model
        model.askBusy = true
        model.askError = nil
        Task {
            var e: String?
            if owner { e = await sync.stopSharing(s.id) } else if let me = sync.accountId { e = await sync.removeMember(s.id, member: me) }
            model.askBusy = false
            model.askError = e
            if e == nil {
                model.ask = nil
                model.close()
            }
        }
    }
}
