import AppKit
import SwiftUI

// The shared env's windows (EnvSync.swift): how each screen is opened. The screens live in their own files: EnvHubView.swift ("Ortak
// env'ler": the shares, an invite, a share's people and history), EnvShareSheet.swift (the Share sheet), EnvPeopleView.swift (who is
// in a share, the hub's Kişiler pane), EnvHistoryView.swift (its history, the hub's Geçmiş pane), EnvInviteView.swift (an invite, "where
// do the files go" and its own window, EnvInviteWindow), EnvBandsView.swift (the bands and faces of the env view), EnvKit.swift (the shared look).
// Values reach these only as far as they are needed (what the user ticks to send, a count of names that differ); they stay in memory
// and go nowhere but the API call the user asked for.

/// "Ortak env'ler": one window, opened again where it was. 75 × 50 rem (56 × 36 at least); the empty one opens smaller.
@MainActor
enum EnvHubWindow {
    private static var window: EnvWindow?
    private static var model: EnvHubModel?

    /// The hub, with a share (or an invite) chosen and a tab, when given.
    static func show(select id: String? = nil, tab: EnvHubModel.Tab? = nil) {
        let m = model ?? EnvHubModel()
        model = m
        if let id { m.selected = id }
        if let tab { m.tab = tab }
        if let w = window {
            if !w.isVisible { w.center() }
            NSApp.activate(ignoringOtherApps: true)
            w.makeKeyAndOrderFront(nil)
            return
        }
        let empty = EnvSync.shared.shares.isEmpty
        let size = empty ? CGSize(width: EnvKit.rem(56.25), height: EnvKit.rem(38.75)) : CGSize(width: EnvKit.rem(75), height: EnvKit.rem(50))
        let w = EnvWindow.make(title: L("env.hub.title"), size: size, minSize: CGSize(width: EnvKit.rem(56), height: EnvKit.rem(36)), EnvHubView(model: m))
        window = w
        w.present()
    }

    /// From a page (the bell, the corner card, the sidebar row): the invite's id is checked before it is used.
    static func show(invite raw: String?) {
        let id = raw?.lowercased()
        show(select: id.flatMap { EnvSync.isUUID($0) ? $0 : nil }, tab: .people)
    }

    static func streamerChanged(_ on: Bool) { model?.streamerChanged(on) }
}

extension Notification.Name {
    /// Posted when streamer mode is switched: the env screens that show real paths and titles redraw at once.
    static let envStreamerChanged = Notification.Name("envStreamerChanged")
}

@MainActor
enum EnvHistoryWindow {
    /// Streamer mode turned on or off: the hub's shown values hide at once and names redraw; the sidebar row too.
    static func streamerChanged(_ on: Bool) {
        EnvHubWindow.streamerChanged(on)
        NotificationCenter.default.post(name: .envStreamerChanged, object: nil)
        EnvHubFeed.shared.push(force: true)
    }

    /// A share's history: the hub's Geçmiş.
    static func show(shareId: String) { EnvHubWindow.show(select: shareId, tab: .history) }
}

@MainActor
enum EnvShareWindow {
    private static var window: NSWindow?

    /// The Share sheet for a folder (`manage` nil), attached to the terminal window in front; a share the folder is in already
    /// opens in the hub.
    static func show(manage: EnvShare?, folder: String) {
        if let manage { return EnvHubWindow.show(select: manage.id, tab: .people) }
        if let w = window {
            if let parent = w.sheetParent { parent.endSheet(w) } else { w.close() }
        }
        let m = ShareSheetModel(folder: folder)
        let size = CGSize(width: EnvKit.rem(50), height: EnvKit.rem(46.5))
        if let parent = NSApp.keyWindow ?? NSApp.mainWindow, parent.delegate is ChatWindowController, parent.attachedSheet == nil {
            let w = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)
            w.titlebarAppearsTransparent = true
            w.titleVisibility = .hidden
            w.isReleasedWhenClosed = false
            w.appearance = NSAppearance(named: .darkAqua)
            w.backgroundColor = EnvPalette.current.winBotNS
            w.contentView = NSHostingView(rootView: ShareSheetView(model: m).envWindowBackground(.sheet).envThemed())
            m.close = { [weak parent, weak w] in
                guard let w else { return }
                if let parent { parent.endSheet(w) } else { w.close() }
            }
            window = w
            parent.beginSheet(w)
        } else {
            let w = EnvWindow.make(title: L("env.share.sheet.title"), size: size, resizable: false, ShareSheetView(model: m))
            m.close = { [weak w] in w?.close() }
            window = w
            w.present()
        }
        m.load()
    }
}
