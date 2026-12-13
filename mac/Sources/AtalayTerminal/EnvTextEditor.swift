import AppKit
import SwiftUI
import WebKit

// The env view's text mode: VS Code's own editor engine (Monaco, Resources/web/editor) in a web view, on the page
// Resources/web/env-editor.html: the app's theme colours, VS Code's dotenv colouring, its keys (⌘F, ⌘D, ⌥↑/↓, ⌘/ …).
// The page is local and closed: its content policy allows no request out and no navigation leaves it, it has no
// persistent storage, and what the file holds goes only through this bridge (set text, changes, read-only, focus), never
// into a log. Autocomplete, auto-closing quotes and every other thing that could change a value are off in the page.

/// The editor's web view; the env view's keys look for it (Esc stays with the editor).
final class EnvEditorWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

struct EnvTextEditor: NSViewRepresentable {
    let model: EnvModel
    /// Streamer mode: the editor shows the model's masked display text instead of the file, and takes nothing from it.
    var masked: Bool
    var editable: Bool
    var label: String

    @MainActor private static var integrityChecked = false

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> EnvEditorWebView {
        let c = context.coordinator
        let config = WKWebViewConfiguration()
        config.lockInspector()
        // Nothing is kept: no cookies, caches or local storage from this page.
        config.websiteDataStore = .nonPersistent()
        let ucc = WKUserContentController()
        // The terminals' font and size, as every page that shows code has them.
        ucc.addUserScript(WKUserScript(source: RadarView.terminalLook, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        ucc.add(WeakMessageHandler(c), name: "envEditor")
        config.userContentController = ucc
        let web = EnvEditorWebView(frame: .zero, configuration: config)
        web.lockInspector()
        web.navigationDelegate = c
        // The page is see-through: the env view's own colour (the terminals') shows, and nothing flashes white while it loads.
        web.setValue(false, forKey: "drawsBackground")
        if #available(macOS 12.0, *) { web.underPageBackgroundColor = Theme.terminalBg }
        // The app's theme goes in as the CSS variables every page has, before it loads, and again at every switch in Settings
        // (ThemeStore's __theme, which fires `themechange` in the page: the editor's colours follow without reopening).
        ThemeStore.shared.attach(web)
        // Nothing paints until the page has had its first text: no flash of the wrong mode.
        web.alphaValue = 0
        c.web = web
        let dir = RadarView.webDirectory()
        // The pages' hash list is read once per run (it hashes every page file), not at each opening of the text view.
        if !Self.integrityChecked { Self.integrityChecked = true; WebIntegrity.check() }
        web.loadFileURL(dir.appendingPathComponent("env-editor.html"), allowingReadAccessTo: dir)
        return web
    }

    func updateNSView(_ web: EnvEditorWebView, context: Context) {
        let c = context.coordinator
        c.parent = self
        c.push()
    }

    static func dismantleNSView(_ web: EnvEditorWebView, coordinator: Coordinator) {
        coordinator.parent.model.flushLive = nil
        coordinator.parent.model.revealLine = nil
        coordinator.web = nil
        web.navigationDelegate = nil
        web.configuration.userContentController.removeScriptMessageHandler(forName: "envEditor")
        web.stopLoading()
    }

    @MainActor
    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        var parent: EnvTextEditor
        weak var web: EnvEditorWebView?
        private var ready = false
        /// What the page holds as far as this side knows (what it last told, or what was last put in), so a change that
        /// came from the page isn't put back into it.
        private var held: String?
        /// The editor's version number as of its last message; a text put in is meant for it.
        private var version: Int?
        private var sentEditable: Bool?
        private var sentLabel: String?

        init(_ parent: EnvTextEditor) { self.parent = parent }

        /// Puts into the page what differs from what it holds.
        func push() {
            guard ready, let web else { return }
            let shown = parent.masked ? parent.model.maskedDisplay : parent.model.draft
            if held != shown {
                held = shown
                web.callAsyncJavaScript("EnvEditor.setText(t, v)", arguments: ["t": shown, "v": version.map { $0 as Any } ?? NSNull()], in: nil, in: .page, completionHandler: nil)
            }
            let editable = parent.editable && !parent.masked
            if sentEditable != editable {
                sentEditable = editable
                web.callAsyncJavaScript("EnvEditor.setReadOnly(r)", arguments: ["r": !editable], in: nil, in: .page, completionHandler: nil)
            }
            if sentLabel != parent.label {
                sentLabel = parent.label
                web.callAsyncJavaScript("EnvEditor.setLabel(l)", arguments: ["l": parent.label], in: nil, in: .page, completionHandler: nil)
            }
        }

        func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
            switch type {
            case "ready":
                ready = true
                version = nil
                held = nil
                parent.model.flushLive = { [weak self] done in
                    // What the editor holds in streamer mode is only the masked display: never taken as the file.
                    guard let web = self?.web, self?.parent.masked == false, !Streamer.on else { done(nil); return }
                    web.callAsyncJavaScript("return EnvEditor.flush()", arguments: [:], in: nil, in: .page) { r in
                        if case .success(let v) = r { done(v as? String) } else { done(nil) }
                    }
                }
                parent.model.revealLine = { [weak self] line in
                    self?.web?.callAsyncJavaScript("EnvEditor.reveal(n)", arguments: ["n": line], in: nil, in: .page, completionHandler: nil)
                }
                sentEditable = nil
                sentLabel = nil
                push()
                // The editor takes the keyboard when the text view opens.
                if let web, let w = web.window { w.makeFirstResponder(web) }
                web?.callAsyncJavaScript("EnvEditor.focus()", arguments: [:], in: nil, in: .page, completionHandler: nil)
            case "change":
                if let v = body["version"] as? Int { version = v }
                // The echo of a text this side put in: only the version is taken from it.
                if body["ack"] as? Bool == true { if let t = body["text"] as? String { held = t }; web?.alphaValue = 1; return }
                guard let t = body["text"] as? String, t != held else { return }
                // Streamer mode: what the page holds is the masked display, never the file.
                if parent.masked || Streamer.on { held = t; return }
                // This side put in a text (a friend's or the disk's) the page hasn't had yet, and the typing was on the old
                // one: the typing is kept, and a save must not silently replace that text.
                let unseen = held != parent.model.draft
                held = t
                parent.model.typed(t)
                if unseen { parent.model.remoteRefused() }
            case "cursor":
                if let l = body["line"] as? Int, let c = body["col"] as? Int { parent.model.cursorLine = l; parent.model.cursorCol = c }
            case "stale":
                // The page had moved on when a text was put in (a friend's or the disk's): that text isn't shown, and a save
                // must not silently replace it.
                if !parent.masked && !Streamer.on { parent.model.remoteRefused() }
            case "copy":
                // Through the model, which marks it as a secret for clipboard managers.
                // Streamer mode copies nothing: what the page holds is only dots.
                if !parent.masked && !Streamer.on, let t = body["text"] as? String { parent.model.copy(t, id: nil) }
            case "escape":
                // Esc that the editor had no use for: the keyboard goes back to the env view (a second Esc leaves it).
                var v: NSView? = web?.superview
                while let s = v, !(s is EnvHostingView) { v = s.superview }
                if let host = v { web?.window?.makeFirstResponder(host) }
            default: break
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            decisionHandler(PagePolicy.decide(action))
        }

        /// The page's process died: load it again; it reports ready and gets the text again.
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            ready = false
            webView.alphaValue = 0
            let dir = RadarView.webDirectory()
            webView.loadFileURL(dir.appendingPathComponent("env-editor.html"), allowingReadAccessTo: dir)
        }
    }
}
