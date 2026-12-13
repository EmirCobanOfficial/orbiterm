import AppKit
import SwiftUI

// The env view's shared-env bits: the bands above the editor (the mock's `.ev-band`) and the share button's faces. Built from EnvKit.

// MARK: - One band

/// `.ev-band`: a round icon, the words, and the actions on the right. warn = amber (a choice to make), danger = red, info = quiet.
enum EnvBandTone { case warn, danger, info }

struct EnvBand<Words: View, Actions: View>: View {
    typealias Tone = EnvBandTone
    let tone: EnvBandTone
    let icon: String
    let words: Words
    let actions: Actions

    init(tone: EnvBandTone = .warn, icon: String, @ViewBuilder words: () -> Words, @ViewBuilder actions: () -> Actions) {
        self.tone = tone; self.icon = icon; self.words = words(); self.actions = actions()
    }
    @Environment(\.envPalette) private var p

    var body: some View {
        let tint: Color = tone == .danger ? p.red : p.amber
        let icoColor: Color = tone == .danger ? p.redSoft : tone == .info ? p.txt3 : p.amber
        let r = EnvKit.rem(0.75)
        HStack(spacing: EnvKit.rem(0.75)) {
            Image(systemName: icon).font(.system(size: EnvKit.rem(0.8125), weight: .semibold)).foregroundColor(icoColor)
                .frame(width: EnvKit.rem(tone == .info ? 1.5 : 1.75), height: EnvKit.rem(tone == .info ? 1.5 : 1.75))
                .background(Circle().fill(tone == .info ? Color.clear : tint.opacity(0.16)))
            HStack(spacing: EnvKit.rem(0.4375)) { words }
                .font(.env(EnvKit.rem(tone == .info ? 0.75 : 0.8125)))
                .foregroundColor(tone == .info ? p.txt2 : p.txt)
                .lineLimit(2)
                .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: EnvKit.rem(0.375)) { actions }
        }
        .padding(.leading, EnvKit.rem(0.5)).padding(.trailing, EnvKit.rem(0.375)).padding(.vertical, EnvKit.rem(0.375))
        .frame(minHeight: EnvKit.rem(tone == .info ? 2.25 : 2.75))
        .background(RoundedRectangle(cornerRadius: r).fill(tone == .info ? p.deep.opacity(0.35) : tint.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: r).strokeBorder(tone == .info ? p.hair : tint.opacity(tone == .danger ? 0.34 : 0.3), lineWidth: 1))
        .envSurface(p.codeBg)
        .accessibilityElement(children: .contain)
    }
}

/// `.ev-pair`: Theirs / Mine as one capsule.
struct EnvPair: View {
    let first: String
    let second: String
    let onFirst: () -> Void
    let onSecond: () -> Void
    @Environment(\.envPalette) private var p

    var body: some View {
        HStack(spacing: 0) {
            seg(first, onFirst)
            seg(second, onSecond)
        }
        .padding(EnvKit.rem(0.125))
        .background(Capsule().fill(p.deep.opacity(0.45)))
        .overlay(Capsule().strokeBorder(p.hair2, lineWidth: 1).allowsHitTesting(false))
    }

    private func seg(_ t: String, _ a: @escaping () -> Void) -> some View {
        Button(action: a) {
            Text(t).font(.env(EnvKit.rem(0.75), .semibold)).foregroundColor(p.txt)
                .padding(.horizontal, EnvKit.rem(0.75)).frame(height: EnvKit.rem(1.625))
                .contentShape(Capsule())
        }
        .buttonStyle(EnvPairStyle())
    }
}

private struct EnvPairStyle: ButtonStyle {
    @Environment(\.envPalette) private var p
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.background(Capsule().fill(configuration.isPressed ? p.accent.opacity(0.3) : Color.clear))
    }
}

/// `.ev-peekval`: the last 4 characters of their value, the rest dots. Never the whole value.
struct EnvPeekChip: View {
    let tail: String
    @Environment(\.envPalette) private var p
    var body: some View {
        Text(L("env.band.theirs.peek", ["tail": tail]))
            .font(.env(EnvKit.rem(0.75), .medium, mono: true)).tracking(EnvKit.rem(0.075)).foregroundColor(p.txt3)
            .padding(.horizontal, EnvKit.rem(0.5)).padding(.vertical, EnvKit.rem(0.125))
            .background(RoundedRectangle(cornerRadius: EnvKit.rem(0.375)).fill(p.deep.opacity(0.5)))
            .fixedSize()
            .help(L("env.band.theirs.peek.help"))
    }
}

// MARK: - Bands in the env view

/// Under the top strip: a share offered for this folder, one that ended, one linked without asking, and the last error.
struct EnvBands: View {
    @ObservedObject var sync = EnvSync.shared
    let root: String

    var body: some View {
        VStack(spacing: EnvKit.rem(0.375)) {
            if let s = sync.offer(for: root) {
                band(L("env.share.offer", ["name": s.owner.name]), symbol: "person.2.fill") {
                    EnvButton(L("env.share.offer.go"), kind: .primary, size: .sm) { if let r = sync.shareRoot(of: root) { sync.openLinkWindow(s, root: r) } }
                    EnvButton(L("env.share.offer.dismiss"), size: .sm) { if let r = sync.shareRoot(of: root) { sync.dismissOffer(s.id, root: r) } }
                }
            }
            if let t = sync.ended {
                band(t, symbol: "person.crop.circle.badge.xmark") { EnvButton(L("common.ok"), size: .sm) { sync.ended = nil } }
            }
            if let n = sync.linkedNote, sync.shareRoot(of: root) == n.root {
                band(L("env.share.linked", ["folder": Streamer.on ? Streamer.project(n.root) : n.folder]), symbol: "checkmark.circle.fill") { EnvButton(L("common.ok"), size: .sm) { sync.linkedNote = nil } }
            }
            ForEach(sync.missingFiles(root: root), id: \.self) { p in
                band(L("env.share.err.fileMissing", ["file": (p as NSString).lastPathComponent]), symbol: "doc.badge.ellipsis") {
                    EnvButton(L("env.share.file.stopHere"), size: .sm) { sync.stopSyncingHere(folder: root, path: p) }
                }
            }
            if let l = sync.link(for: root), let e = sync.errorText[l.share.id] {
                band(e, symbol: "exclamationmark.circle", color: Theme.cRed) { EmptyView() }
            }
        }
    }

    private func band<A: View>(_ text: String, symbol: String, color: Color? = nil, @ViewBuilder actions: () -> A) -> some View {
        EnvBand(tone: color == nil ? .warn : .danger, icon: symbol, words: { Text(text) }, actions: actions)
    }
}

/// The share button's little row of pictures.
struct EnvFaces: View {
    let share: EnvShare
    var body: some View {
        EnvFaceStack(people: ([share.owner] + share.members.filter { $0.owner != true }.map(\.person)), max: 3, size: EnvKit.rem(1.375))
    }
}
