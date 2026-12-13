import AppKit
import AVFoundation
import CryptoKit
import Foundation
import ImageIO
import UniformTypeIdentifiers
import WebKit

/// Photos and videos sent with feedback (web/cloud.js, the feedback window; windows/src/feedbackfiles.js on Windows). The page
/// asks for the file picker and gets back what each file is (name, size, type, kind) under an opaque ref: the path stays here.
/// On send the API checks the list and signs one upload per file, the bytes go straight to the storage from here (as a shared
/// note's files, Attachments.swift), and the API looks at what arrived. Reached through CloudBridge, the dashboard only.
@MainActor
enum FeedbackFiles {
    /// The API's limits (a photo, a video; files and videos per feedback), checked here first so a file that can't go is said at
    /// once, before anything is sent.
    nonisolated static let limit = ["image": 10 * 1024 * 1024, "video": 50 * 1024 * 1024]
    nonisolated static let maxFiles = 4
    nonisolated static let maxVideos = 1
    /// The only types taken, by extension; the first bytes must agree.
    nonisolated static let types = [
        "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp", "gif": "image/gif",
        "mp4": "video/mp4", "mov": "video/quicktime", "webm": "video/webm",
    ]
    nonisolated private static let head = 16

    private struct Picked { let url: URL; let name: String; let size: Int; let mime: String; let kind: String; let sha: String; let temp: Bool }
    /// The files picked for the feedback window, by ref, until it's sent or one is removed.
    private static var refs: [String: Picked] = [:]
    /// The feedback window is open and takes files dropped on the dashboard: the refs it shows (for the count). nil = it doesn't
    /// (closed); a drag over the dashboard then goes to the page as always (DashboardWebView). While a pick, a paste, a drop or
    /// a send is under way a drag is held but nothing is taken.
    static var zone: [String]?
    /// A pick, a paste or a drop is being looked at: one at a time, so the count can't be gone around.
    private static var taking = false
    /// A send is under way: the page loading again doesn't let go of its files (they're going up).
    private static var sending = false
    /// The longest side of the pictures sent to the page (a tile is 6.5rem, drawn at 2x), and the most one may weigh.
    nonisolated private static let thumbSide = 400
    nonisolated private static let thumbMax = 96 * 1024
    /// Above this many pixels a photo gets no small picture: making one could decode it whole (a 10 MB PNG can be huge).
    nonisolated private static let thumbPixels = 60_000_000

    nonisolated static func kindOf(_ mime: String) -> String { mime.hasPrefix("video/") ? "video" : "image" }

    /// Whether the first bytes are the type `mime` says.
    nonisolated static func magicOk(_ mime: String, _ d: Data) -> Bool {
        let b = [UInt8](d.prefix(16))
        func at(_ off: Int, _ s: String) -> Bool {
            let u = Array(s.utf8)
            return b.count >= off + u.count && Array(b[off..<off + u.count]) == u
        }
        switch mime {
        case "image/png": return b.count >= 8 && Array(b[0..<8]) == [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
        case "image/jpeg": return b.count >= 3 && b[0] == 0xff && b[1] == 0xd8 && b[2] == 0xff
        case "image/webp": return at(0, "RIFF") && at(8, "WEBP")
        case "image/gif": return at(0, "GIF87a") || at(0, "GIF89a")
        case "video/mp4": return at(4, "ftyp")
        // Old QuickTime files start with an atom other than ftyp.
        case "video/quicktime": return ["ftyp", "moov", "mdat", "wide", "free"].contains { at(4, $0) }
        case "video/webm": return b.count >= 4 && b[0] == 0x1a && b[1] == 0x45 && b[2] == 0xdf && b[3] == 0xa3
        default: return false
        }
    }

    /// A file as the API will take it: `{ mime, kind }`, or `{ error: bad_type | empty | too_big, kind?, limit? }`.
    nonisolated static func check(name: String, size: Int, head: Data) -> [String: Any] {
        guard let mime = types[Attachments.ext(name)] else { return ["error": "bad_type"] }
        let kind = kindOf(mime), max = limit[kind] ?? 0
        if size == 0 { return ["error": "empty"] }
        if size > max { return ["error": "too_big", "kind": kind, "limit": max] }
        if !magicOk(mime, head) { return ["error": "bad_type"] }
        return ["mime": mime, "kind": kind]
    }

    /// Whether one more file of `kind` fits beside `have` (kinds already added): ≤ 4 files, ≤ 1 video.
    nonisolated static func fits(_ have: [String], _ kind: String) -> Bool {
        have.count < maxFiles && (kind != "video" || have.filter { $0 == "video" }.count < maxVideos)
    }

    /// A file as it is now: its size and first 16 bytes, nil when it isn't a regular file or can't be read. Call it off the main actor.
    nonisolated static func facts(_ u: URL) -> (size: Int, head: Data)? {
        guard let v = try? u.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]), v.isRegularFile == true, let size = v.fileSize else { return nil }
        if size == 0 { return (0, Data()) }
        guard let h = try? FileHandle(forReadingFrom: u) else { return nil }
        defer { try? h.close() }
        // read(upToCount:) answers nil at the end of the file (a file emptied since): no bytes then, not a failed read.
        do {
            return (size, try h.read(upToCount: head) ?? Data())
        } catch { return nil }
    }

    /// `facts` checked: `{ size, mime, kind }` or `{ error, … }`.
    nonisolated static func look(name: String, _ f: (size: Int, head: Data)?) -> [String: Any] {
        guard let f else { return ["error": "read"] }
        var c = check(name: name, size: f.size, head: f.head)
        if c["error"] == nil { c["size"] = f.size }
        return c
    }

    /// The SHA-256 of a file read in 1 MB chunks, never more than `limit` bytes: `(sha, size)`, or the error (too_big, read).
    nonisolated static func hashFile(_ u: URL, limit: Int) -> (sha: String, size: Int)? {
        guard let h = try? FileHandle(forReadingFrom: u) else { return nil }
        defer { try? h.close() }
        var hasher = SHA256(), size = 0
        // read(upToCount:) answers nil (not empty Data) at the end of the file: that ends the loop; only a thrown error fails.
        do {
            while let chunk = try h.read(upToCount: 1 << 20), !chunk.isEmpty {
                size += chunk.count
                if size > limit { return nil }
                hasher.update(data: chunk)
            }
        } catch { return nil }
        return (hasher.finalize().map { String(format: "%02x", $0) }.joined(), size)
    }

    static func handle(_ body: [String: Any]) async -> [String: Any] {
        let list = { (k: String) in (body[k] as? [Any] ?? []).compactMap { $0 as? String } }
        switch body["type"] as? String {
        case "fbkPick":
            return await pick(have: list("have"))
        case "fbkReset":
            reset()
            return ["ok": true]
        case "fbkZone":
            zone = body["on"] as? Bool == true ? list("have") : nil
            return ["ok": true]
        case "fbkSend":
            return await send(body["body"] as? String, list("refs"))
        case "fbkDrop":
            for r in list("refs") { forget(r) }
            return ["ok": true]
        default:
            return ["error": "unknown request"]
        }
    }

    /// Lets go of a ref; a pasted picture (written here, not the user's file) is deleted with it.
    private static func forget(_ ref: String) {
        guard let p = refs.removeValue(forKey: ref) else { return }
        if p.temp { removeTemp(p.url) }
    }

    /// The picker (only the allowed types), then `take`. `have`: the refs already in the window, for the count.
    private static func pick(have: [String]) async -> [String: Any] {
        guard !taking else { return ["files": [], "errors": [], "busy": true] }
        taking = true
        defer { taking = false }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.allowedContentTypes = types.keys.compactMap { UTType(filenameExtension: $0) }
        panel.message = L("cloud.feedback.pick")
        panel.prompt = L("attach.pick.add")
        let urls: [URL] = await withCheckedContinuation { c in
            panel.begin { result in c.resume(returning: result == .OK ? panel.urls : []) }
        }
        let r = await take(urls, have: have)
        held(r)
        return r
    }

    /// The refs just taken count among the window's at once, until the page says its list again (a drop right after can't
    /// go around the count or the same-picture check).
    private static func held(_ r: [String: Any]) {
        let added = (r["files"] as? [[String: Any]] ?? []).compactMap { $0["ref"] as? String }
        if zone != nil { zone = (zone ?? []) + added }
    }

    /// Picked, pasted or dropped files looked at, each against the API's rules and the files already in (`have`):
    /// `{ files: [{ ref, name, size, mime, kind, w?, h?, dur?, thumb? }], errors: [{ error, name, size?, kind?, limit?, same?, sameName? }] }`.
    /// Only each file's size and first bytes are read, then its SHA-256 in chunks (the same picture already in, even under
    /// another name, as Finder's "IMG_5228 2.PNG", is said and not added) and a small picture of it (`thumb`, a JPEG data: URL
    /// of at most 96 KB; a video's first second). Nothing is held whole; the page never sees a path. `temp`: files written
    /// here (a pasted picture), deleted when they aren't taken.
    private static func take(_ urls: [URL], have: [String], temp: Set<URL> = []) async -> [String: Any] {
        var kinds = have.compactMap { refs[$0]?.kind }
        var seen: [String: String] = [:] // sha: the ref that has it
        for r in have { if let p = refs[r] { seen[p.sha] = r } }
        var files: [[String: Any]] = [], errors: [[String: Any]] = []
        // Each file's size and first bytes, read off the main actor.
        let found = await Task.detached { urls.prefix(20).map { ($0, facts($0)) } }.value
        for u in urls.dropFirst(20) where temp.contains(u) { removeTemp(u) }
        for (u, f) in found {
            let isTemp = temp.contains(u)
            let name = Attachments.cleanName(u.lastPathComponent)
            var c = look(name: name, f)
            if c["error"] == nil, let kind = c["kind"] as? String, !fits(kinds, kind) {
                c = ["error": "too_many_files", "kind": kind, "videos": kinds.filter { $0 == "video" }.count, "files": kinds.count]
            }
            guard c["error"] == nil, let mime = c["mime"] as? String, let kind = c["kind"] as? String, let size = c["size"] as? Int else {
                c["name"] = name
                // The size stays for the words ("It's 74.2 MB"); nothing else of a file that can't go.
                c["size"] = f.map { $0.size }
                errors.append(c)
                if isTemp { removeTemp(u) }
                continue
            }
            let max = limit[kind] ?? 0
            guard let (sha, _) = await Task.detached(operation: { hashFile(u, limit: max) }).value else {
                errors.append(["error": "read", "name": name])
                if isTemp { removeTemp(u) }
                continue
            }
            if let same = seen[sha] {
                errors.append(["error": "same_file", "name": name, "same": same, "sameName": refs[same]?.name ?? ""])
                if isTemp { removeTemp(u) }
                continue
            }
            let look = await media(u, kind: kind)
            let ref = UUID().uuidString.lowercased()
            refs[ref] = Picked(url: u, name: name, size: size, mime: mime, kind: kind, sha: sha, temp: isTemp)
            seen[sha] = ref
            kinds.append(kind)
            files.append(look.merging(["ref": ref, "name": name, "size": size, "mime": mime, "kind": kind]) { _, b in b })
        }
        return ["files": files, "errors": errors]
    }

    // MARK: what the page shows of a file

    /// `{ w, h, dur?, thumb? }` of a photo or a video, made off the main actor; any of it may be missing (WebM, which
    /// AVFoundation can't read, gets none: the page draws a film tile).
    nonisolated private static func media(_ u: URL, kind: String) async -> [String: Any] {
        kind == "video" ? await videoFacts(u) : await Task.detached { imageFacts(u) }.value
    }

    nonisolated private static func imageFacts(_ u: URL) -> [String: Any] {
        guard let src = CGImageSourceCreateWithURL(u as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) else { return [:] }
        var out: [String: Any] = [:]
        if let p = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
           let w = p[kCGImagePropertyPixelWidth] as? Int, let h = p[kCGImagePropertyPixelHeight] as? Int {
            // EXIF orientations 5-8 turn the picture a quarter: its width is its height.
            let turned = (5...8).contains(p[kCGImagePropertyOrientation] as? Int ?? 1)
            out["w"] = turned ? h : w
            out["h"] = turned ? w : h
            if w * h > thumbPixels { return out }
        }
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: thumbSide,
            kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceShouldCacheImmediately: true,
        ]
        if let img = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary), let s = jpegURL(img) { out["thumb"] = s }
        return out
    }

    nonisolated private static func videoFacts(_ u: URL) async -> [String: Any] {
        let asset = AVURLAsset(url: u)
        var out: [String: Any] = [:]
        var dur = 0.0
        if let d = try? await asset.load(.duration), d.isNumeric, d.seconds.isFinite, d.seconds > 0 {
            dur = d.seconds
            out["dur"] = dur
        }
        if let track = try? await asset.loadTracks(withMediaType: .video).first,
           let (size, turn) = try? await track.load(.naturalSize, .preferredTransform) {
            let r = CGRect(origin: .zero, size: size).applying(turn)
            out["w"] = Int(abs(r.width).rounded())
            out["h"] = Int(abs(r.height).rounded())
        }
        let gen = AVAssetImageGenerator(asset: asset)
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: thumbSide, height: thumbSide)
        if let (img, _) = try? await gen.image(at: CMTime(seconds: min(1, dur / 2), preferredTimescale: 600)), let s = jpegURL(img) {
            out["thumb"] = s
        }
        return out
    }

    /// A small picture as a JPEG data: URL, on the window's dark ground (a PNG's see-through parts), nil above `thumbMax`.
    nonisolated private static func jpegURL(_ img: CGImage) -> String? {
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        let opts: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: 0.8, kCGImageDestinationBackgroundColor: CGColor(red: 0.02, green: 0.012, blue: 0.008, alpha: 1)]
        CGImageDestinationAddImage(dest, img, opts as CFDictionary)
        guard CGImageDestinationFinalize(dest), data.length <= thumbMax else { return nil }
        return "data:image/jpeg;base64," + (data as Data).base64EncodedString()
    }

    // MARK: paste (⌘V in the feedback window)

    /// ⌘V in the dashboard while the feedback window takes files (AppDelegate's key monitor): files copied in Finder, or a
    /// picture (a screenshot taken with ⌃, a picture copied from a page or Photos), are read here, inside the key press (macOS
    /// lets a paste the user made read the clipboard without asking; a page can never read it by itself), and taken as dropped.
    /// false (the page pastes as always) for words, rich text with words in it (copied from a document), or nothing to take.
    static func pasteKey(_ event: NSEvent) -> Bool {
        guard event.modifierFlags.intersection([.command, .control, .option, .shift]) == .command,
              event.charactersIgnoringModifiers?.lowercased() == "v", zone != nil, !taking, !sending,
              let web = MainWindowController.shared?.radar.webView, let w = web.window, event.window === w,
              let fr = w.firstResponder as? NSView, fr === web || fr.isDescendant(of: web) else { return false }
        let pb = NSPasteboard.general
        let types = pb.types ?? []
        if types.contains(.fileURL),
           let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !urls.isEmpty {
            begin { await take(urls, have: $0) }
            return true
        }
        return takePicture(pb)
    }

    /// The pasteboard's picture types, as they're kept: PNG and JPEG as they are (a photo stays small), TIFF made PNG here.
    nonisolated private static let pictureTypes: [(NSPasteboard.PasteboardType, String)] =
        [(.png, "png"), (NSPasteboard.PasteboardType("public.jpeg"), "jpg"), (.tiff, "tiff")]

    /// Whether `pb` holds a picture to take (not words: rich text with words in it, copied from a document, is the page's).
    private static func hasPicture(_ pb: NSPasteboard) -> Bool {
        let types = pb.types ?? []
        if types.contains(where: { [.rtf, .rtfd, .html].contains($0) }),
           !(pb.string(forType: .string) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return false }
        return pictureTypes.contains { types.contains($0.0) }
    }

    /// The picture on `pb` (pasted, or dropped from a page) written to a file of its own and taken as dropped; false: none.
    private static func takePicture(_ pb: NSPasteboard) -> Bool {
        guard hasPicture(pb) else { return false }
        let types = pb.types ?? []
        guard let (raw, type) = pictureTypes.lazy
            .compactMap({ t, e in types.contains(t) ? pb.data(forType: t).map { ($0, e) } : nil }).first else { return false }
        let clock = DateFormatter()
        clock.dateFormat = "HH.mm.ss"
        let base = L("cloud.feedback.pastedName", ["time": clock.string(from: Date())])
        begin { have in
            guard let made = await Task.detached(operation: { pasted(raw, type: type, base: base) }).value else {
                return ["files": [], "errors": [["error": "read", "name": Attachments.cleanName(base + ".png")]]]
            }
            if let e = made.error { return ["files": [], "errors": [e]] }
            guard let file = made.file else { return ["files": [], "errors": []] }
            return await take([file], have: have, temp: [file])
        }
        return true
    }

    /// A pasted picture written to a file of its own: PNG and JPEG as they came; TIFF as PNG, or as JPEG when a PNG of it would
    /// be over a photo's limit (a photo copied from Photos or a page). `error`: too big even so (said with its size).
    nonisolated private static func pasted(_ raw: Data, type: String, base: String) -> (file: URL?, error: [String: Any]?)? {
        let max = limit["image"] ?? 0
        var data = raw, ext = type
        if type == "tiff" {
            guard let src = CGImageSourceCreateWithData(raw as CFData, nil) else { return nil }
            if let p = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
               let w = p[kCGImagePropertyPixelWidth] as? Int, let h = p[kCGImagePropertyPixelHeight] as? Int, w * h > thumbPixels {
                return (nil, ["error": "too_big", "kind": "image", "limit": max, "size": raw.count, "name": Attachments.cleanName(base + ".png")])
            }
            func encode(_ uti: UTType, _ opts: [CFString: Any]) -> Data? {
                let out = NSMutableData()
                guard let dest = CGImageDestinationCreateWithData(out, uti.identifier as CFString, 1, nil) else { return nil }
                CGImageDestinationAddImageFromSource(dest, src, 0, opts as CFDictionary)
                return CGImageDestinationFinalize(dest) ? out as Data : nil
            }
            guard let png = encode(.png, [:]) else { return nil }
            if png.count <= max {
                (data, ext) = (png, "png")
            } else {
                guard let jpg = encode(.jpeg, [kCGImageDestinationLossyCompressionQuality: 0.9]) else { return nil }
                (data, ext) = (jpg, "jpg")
            }
        }
        let name = Attachments.cleanName(base + "." + ext)
        let dir = pasteDir.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let file = dir.appendingPathComponent(name)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try data.write(to: file, options: .atomic)
        } catch { return nil }
        return (file, nil)
    }

    /// Pasted pictures, in a folder of this run's own (so two copies of the app never clear each other's).
    nonisolated private static let pasteDir = FileManager.default.temporaryDirectory.appendingPathComponent("orbiterm-feedback-\(getpid())", isDirectory: true)

    /// A pasted picture's file and the folder made for it.
    nonisolated private static func removeTemp(_ u: URL) {
        let dir = u.deletingLastPathComponent()
        guard dir.deletingLastPathComponent().standardizedFileURL == pasteDir.standardizedFileURL else { return }
        try? FileManager.default.removeItem(at: dir)
    }

    /// The page loaded (again, ⌘R): the files a page before it held are let go (a pasted picture's file deleted), unless a
    /// send is taking them up. Pasted pictures left by a run of the app that has ended go too.
    private static func reset() {
        zone = nil
        if !sending { for r in Array(refs.keys) { forget(r) } }
        Task.detached { clearOld() }
    }

    /// The app quits: this run's pasted pictures go (AppDelegate).
    nonisolated static func cleanUp() {
        try? FileManager.default.removeItem(at: pasteDir)
    }

    nonisolated private static func clearOld() {
        let tmp = FileManager.default.temporaryDirectory
        for name in (try? FileManager.default.contentsOfDirectory(atPath: tmp.path)) ?? [] where name.hasPrefix("orbiterm-feedback-") {
            guard let pid = Int32(name.dropFirst("orbiterm-feedback-".count)), pid != getpid(), kill(pid, 0) != 0, errno == ESRCH else { continue }
            try? FileManager.default.removeItem(at: tmp.appendingPathComponent(name, isDirectory: true))
        }
    }

    // MARK: dropping files on the dashboard while the feedback window is open (DashboardWebView)

    /// What a drag over the dashboard brings while the feedback window is open: files on disk (Finder), files the other app
    /// writes once they're dropped (file promises: Photos, Mail, a screenshot's thumbnail, a picture from a page), or a
    /// picture's bytes on the drag's pasteboard. Any of these is the feedback window's: handed to WebKit, a file the page
    /// doesn't take would be opened in place of the dashboard (RadarView allows file: navigations).
    struct Drag {
        let urls: [URL]
        let promises: [NSFilePromiseReceiver]
        let picture: Bool
        /// The extension of each file it brings, by name or by promised type ("" when unknown), for the count.
        var exts: [String] {
            if !urls.isEmpty { return urls.map { Attachments.ext($0.lastPathComponent) } }
            if !promises.isEmpty {
                return promises.flatMap { p in
                    (p.fileTypes.isEmpty ? [""] : p.fileTypes).map { UTType($0)?.preferredFilenameExtension?.lowercased() ?? "" }
                }
            }
            return picture ? ["png"] : []
        }
    }

    /// The types the dashboard has to be registered for, for drags of promised files and pictures to reach it at all.
    static let dragTypes: [NSPasteboard.PasteboardType] =
        [.fileURL] + NSFilePromiseReceiver.readableDraggedTypes.map { NSPasteboard.PasteboardType($0) } + pictureTypes.map { $0.0 }

    /// The drag, when the feedback window takes it; nil: the drag is the page's as always.
    static func dragged(_ info: NSDraggingInfo) -> Drag? {
        guard zone != nil else { return nil }
        let pb = info.draggingPasteboard
        let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
        if !urls.isEmpty { return Drag(urls: urls, promises: [], picture: false) }
        let promises = pb.readObjects(forClasses: [NSFilePromiseReceiver.self], options: nil) as? [NSFilePromiseReceiver] ?? []
        if !promises.isEmpty { return Drag(urls: [], promises: promises, picture: false) }
        return hasPicture(pb) ? Drag(urls: [], promises: [], picture: true) : nil
    }

    /// How many of the drag's files would be added (by their types, nothing read) beside the files the window has.
    static func addable(_ d: Drag) -> Int {
        guard !taking, !sending else { return 0 }
        var kinds = (zone ?? []).compactMap { refs[$0]?.kind }
        var n = 0
        for e in d.exts.prefix(20) {
            guard let mime = types[e], fits(kinds, kindOf(mime)) else { continue }
            kinds.append(kindOf(mime))
            n += 1
        }
        return n
    }

    /// The page's drop overlay: `{ n, room, video }` (files the drop adds, room left, whether a video still fits), or null.
    static func over(_ d: Drag?) {
        guard let d else { return push("fbkOver", NSNull()) }
        let kinds = (zone ?? []).compactMap { refs[$0]?.kind }
        push("fbkOver", ["n": addable(d), "room": max(0, maxFiles - kinds.count), "video": !kinds.contains("video")])
    }

    /// Dropped: looked at as picked, and handed to the page (`fbkAdded`, the shape of a pick's answer). Promised files are
    /// written first, each in a folder of its own here (let go with its ref, as a pasted picture is).
    static func dropped(_ d: Drag, from pb: NSPasteboard) {
        push("fbkOver", NSNull())
        if !d.urls.isEmpty {
            begin { await take(d.urls, have: $0) }
        } else if !d.promises.isEmpty {
            let promises = d.promises
            begin { have in
                let files = await receive(promises)
                return await take(files, have: have, temp: Set(files))
            }
        } else if d.picture {
            _ = takePicture(pb)
        }
    }

    /// The files of dropped promises, each moved to a folder of its own under the paste folder (removeTemp deletes a file's
    /// folder). What hasn't come 30 s after the drop is left out, so a drop never keeps the window busy.
    private static func receive(_ promises: [NSFilePromiseReceiver]) async -> [URL] {
        let queue = OperationQueue()
        let until = DispatchTime.now() + 30
        var out: [URL] = []
        for p in promises.prefix(20) {
            let dir = pasteDir.appendingPathComponent(UUID().uuidString, isDirectory: true)
            guard (try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)) != nil else { continue }
            let got = await withCheckedContinuation { (c: CheckedContinuation<[URL], Never>) in
                let box = PromiseBox(want: max(1, p.fileTypes.count), c)
                p.receivePromisedFiles(atDestination: dir, options: [:], operationQueue: queue) { url, error in
                    box.add(error == nil ? url : nil)
                }
                DispatchQueue.global().asyncAfter(deadline: until) { box.finish() }
            }
            for u in got {
                let own = pasteDir.appendingPathComponent(UUID().uuidString, isDirectory: true)
                let to = own.appendingPathComponent(Attachments.cleanName(u.lastPathComponent))
                do {
                    try FileManager.default.createDirectory(at: own, withIntermediateDirectories: true)
                    try FileManager.default.moveItem(at: u, to: to)
                    out.append(to)
                } catch {
                    try? FileManager.default.removeItem(at: own)
                }
            }
            try? FileManager.default.removeItem(at: dir)
        }
        return out
    }

    /// One promise's files as they come, given once: when all came, or at the time limit with those that did.
    private final class PromiseBox: @unchecked Sendable {
        private let lock = NSLock()
        private var urls: [URL] = []
        private var left: Int
        private var c: CheckedContinuation<[URL], Never>?
        init(want: Int, _ c: CheckedContinuation<[URL], Never>) { left = want; self.c = c }
        func add(_ u: URL?) {
            lock.lock()
            if let u { urls.append(u) }
            left -= 1
            let done = left <= 0
            lock.unlock()
            if done { finish() }
        }
        func finish() {
            lock.lock()
            let c = self.c, u = urls
            self.c = nil
            lock.unlock()
            c?.resume(returning: u)
        }
    }

    /// Files the app took by itself (dropped, pasted): the page is told it's busy (`fbkTaking`: Send and Add wait, no other drop),
    /// then gets the answer (`fbkAdded`). The new refs count among the window's at once, until the page says its list again.
    private static func begin(_ work: @escaping @MainActor ([String]) async -> [String: Any]) {
        guard let have = zone, !taking, !sending else { return }
        taking = true
        push("fbkTaking", true)
        Task { @MainActor in
            let r = await work(have)
            held(r)
            taking = false
            // Always an answer the page can read: without one its fbkTaking stays on, and Add and Send with it.
            push("fbkAdded", JSONSerialization.isValidJSONObject(r) ? r : ["files": [], "errors": [["error": "read"]]])
        }
    }

    /// Calls `window.__radar.<fn>(json)` on the dashboard page.
    private static func push(_ fn: String, _ value: Any) {
        // JSONSerialization raises an Objective-C exception (which `try?` doesn't catch) for anything but a valid array or
        // dictionary: `true` (fbkTaking) did, cancelling every drop and ⌘V with `taking` left on, Add and Send locked for good.
        let json: String
        switch value {
        case is NSNull:
            json = "null"
        case let b as Bool:
            json = b ? "true" : "false"
        default:
            guard JSONSerialization.isValidJSONObject(value), let d = try? JSONSerialization.data(withJSONObject: value),
                  let s = String(data: d, encoding: .utf8) else { return }
            json = s
        }
        MainWindowController.shared?.radar.push(fn, json)
    }

    // MARK: the big view: a held file's bytes, by its ref (FeedbackSchemeHandler)

    /// An upload's progress, to the page (UploadProgress).
    static func progress(_ ref: String, sent: Int, total: Int) {
        push("fbkProgress", ["ref": ref, "sent": sent, "total": total])
    }

    /// The file behind a ref the window holds and its type; nil for any other.
    static func served(_ ref: String) -> (url: URL, mime: String)? {
        refs[ref].map { ($0.url, $0.mime) }
    }

    /// The feedback with its files: POST v1/feedback with what each is, a PUT of each to the address it signed, then each one's
    /// done. `{ ok, failed }` (failed: files that didn't make it after the feedback itself was taken) or the API's `{ error, … }`.
    private static func send(_ body: String?, _ list: [String]) async -> [String: Any] {
        guard let body else { return ["error": "bad_request"] }
        // A drop or a paste still being looked at: the page waits for it (it shows as busy), so this is a page out of step.
        guard !taking, !sending else { return ["error": "busy"] }
        sending = true
        defer { sending = false }
        let picked = list.compactMap { refs[$0] }
        guard !picked.isEmpty, picked.count == list.count else { return ["error": "read"] }
        var kinds: [String] = []
        var out: [(ref: String, url: URL, name: String, size: Int, mime: String, sha: String)] = []
        for (ref, f) in zip(list, picked) {
            // Changed since it was picked: checked again as it is now, and hashed in chunks (no file is held whole here).
            let url = f.url
            var c = look(name: f.name, await Task.detached { facts(url) }.value)
            if c["error"] != nil { c["name"] = f.name; return c }
            guard let mime = c["mime"] as? String, let kind = c["kind"] as? String else { return ["error": "read", "name": f.name] }
            if !fits(kinds, kind) { return ["error": "too_many_files"] }
            let max = limit[kind] ?? 0
            guard let (sha, size) = await Task.detached(operation: { hashFile(url, limit: max) }).value else {
                // Over the limit while it was read, or unreadable: said as at pick time.
                let now = await Task.detached { facts(url) }.value
                return now.map { $0.size > max } == true ? ["error": "too_big", "kind": kind, "limit": max, "name": f.name] : ["error": "read", "name": f.name]
            }
            kinds.append(kind)
            out.append((ref, url, f.name, size, mime, sha))
        }
        let meta = out.map { ["name": $0.name, "size": $0.size, "mime": $0.mime, "sha256": $0.sha] as [String: Any] }
        let made = await Cloud.shared.social("POST", "v1/feedback", body: ["body": body, "files": meta])
        guard let m = made as? [String: Any] else { return ["error": "offline"] }
        if m["error"] is String { return m }
        // The feedback is in: from here a failed file is counted, not sent again with the text. A pasted picture's own file
        // goes once it's up.
        let temps = picked.filter(\.temp).map(\.url)
        for r in list { refs[r] = nil }
        let signed = m["files"] as? [[String: Any]] ?? []
        var failed = 0
        // Each file's progress goes to the page as it goes up (`fbkProgress`), then whether it made it.
        for (i, f) in out.enumerated() {
            let ok = await upload(i < signed.count ? signed[i] : [:], f.url, size: f.size, ref: f.ref)
            push("fbkProgress", ["ref": f.ref, "done": ok])
            if !ok { failed += 1 }
        }
        for u in temps { removeTemp(u) }
        return ["ok": true, "failed": failed]
    }

    /// One file to the storage at the address the API signed (the files come back in the order they were sent), straight from
    /// disk, then done. A file changed since it was hashed is refused by the storage (it checks the signed length and checksum).
    private static func upload(_ s: [String: Any], _ file: URL, size: Int, ref: String) async -> Bool {
        guard let id = s["id"] as? String, UUID(uuidString: id) != nil, let str = s["url"] as? String, let url = URL(string: str),
              url.scheme == "https" || url.scheme == "http", let headers = s["headers"] as? [String: String] else { return false }
        guard await Task.detached(operation: { facts(file) }).value?.size == size else { return false }
        var req = URLRequest(url: url)
        req.httpMethod = "PUT"
        for (k, v) in headers where k.lowercased() != "content-length" { req.setValue(v, forHTTPHeaderField: k) }
        do {
            let (_, response) = try await Attachments.session.upload(for: req, fromFile: file, delegate: UploadProgress(ref: ref, total: size))
            guard (200..<300).contains((response as? HTTPURLResponse)?.statusCode ?? 0) else { return false }
        } catch { return false }
        let done = await Cloud.shared.social("POST", "v1/feedback/files/\(id.lowercased())/done", body: [:])
        return (done as? [String: Any])?["error"] == nil
    }
}

/// One feedback file's upload, told to the page at most ten times a second: `fbkProgress({ ref, sent, total })`.
private final class UploadProgress: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let ref: String
    private let total: Int
    private let lock = NSLock()
    private var last: CFAbsoluteTime = 0

    init(ref: String, total: Int) {
        self.ref = ref
        self.total = total
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        let now = CFAbsoluteTimeGetCurrent()
        lock.lock()
        let due = now - last >= 0.1 || totalBytesSent >= Int64(total)
        if due { last = now }
        lock.unlock()
        guard due else { return }
        let ref = ref, total = total, sent = Int(min(totalBytesSent, Int64(total)))
        Task { @MainActor in FeedbackFiles.progress(ref, sent: sent, total: total) }
    }
}

/// `orbiterm-fbk://file/<ref>`: a file the feedback window holds, for its big view (a photo whole, a video that plays), with
/// HTTP Range (WebKit's media player asks for byte ranges). Any other address, or a ref let go, is a 404; the page learns no
/// path. Read off the main thread in 1 MB pieces, as OrbitedSchemeHandler does, so a 50 MB video is never held whole.
final class FeedbackSchemeHandler: NSObject, WKURLSchemeHandler {
    private static let piece = 1 << 20
    private let queue = DispatchQueue(label: "feedback.scheme", qos: .userInitiated, attributes: .concurrent)
    private var live = Set<ObjectIdentifier>()

    private final class Box: @unchecked Sendable { let task: WKURLSchemeTask; init(_ t: WKURLSchemeTask) { task = t } }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        let base = ["Cache-Control": "no-store", "Accept-Ranges": "bytes"]
        func reply(_ code: Int, _ extra: [String: String] = [:]) {
            guard let r = HTTPURLResponse(url: url, statusCode: code, httpVersion: "HTTP/1.1", headerFields: base.merging(extra) { _, b in b }) else {
                return task.didFailWithError(URLError(.badServerResponse))
            }
            task.didReceive(r)
            task.didFinish()
        }
        let ref = url.path.hasPrefix("/") ? String(url.path.dropFirst()) : url.path
        guard url.scheme == "orbiterm-fbk", url.host == "file", UUID(uuidString: ref) != nil,
              let (file, mime) = FeedbackFiles.served(ref),
              let size = (try? file.resourceValues(forKeys: [.fileSizeKey]))?.fileSize, size > 0,
              let h = try? FileHandle(forReadingFrom: file) else { return reply(404) }
        let total = Int64(size)
        var lo: Int64 = 0, hi = total - 1
        var partial = false
        if let range = task.request.value(forHTTPHeaderField: "Range") {
            guard let (a, b) = OrbitedSchemeHandler.parse(range, total: total) else {
                try? h.close()
                return reply(416, ["Content-Range": "bytes */\(total)"])
            }
            lo = a; hi = b; partial = true
        }
        let len = hi - lo + 1
        var head = ["Content-Type": mime, "Content-Length": String(len)]
        if partial { head["Content-Range"] = "bytes \(lo)-\(hi)/\(total)" }
        guard let r = HTTPURLResponse(url: url, statusCode: partial ? 206 : 200, httpVersion: "HTTP/1.1", headerFields: base.merging(head) { _, b in b }) else {
            try? h.close()
            return task.didFailWithError(URLError(.badServerResponse))
        }
        let id = ObjectIdentifier(task)
        live.insert(id)
        task.didReceive(r)
        let box = Box(task)
        queue.async { [weak self] in
            defer { try? h.close() }
            func onMain(_ body: @escaping (WKURLSchemeTask) -> Void) -> Bool {
                DispatchQueue.main.sync {
                    MainActor.assumeIsolated {
                        guard let self, self.live.contains(id) else { return false }
                        body(box.task)
                        return true
                    }
                }
            }
            var left = len
            do {
                try h.seek(toOffset: UInt64(lo))
                while left > 0 {
                    let n = Int(min(Int64(Self.piece), left))
                    guard let chunk = try h.read(upToCount: n), !chunk.isEmpty else { throw URLError(.cannotOpenFile) }
                    left -= Int64(chunk.count)
                    guard onMain({ $0.didReceive(chunk) }) else { return }
                }
            } catch {
                _ = onMain { task in self?.live.remove(id); task.didFailWithError(URLError(.cannotOpenFile)) }
                return
            }
            _ = onMain { task in self?.live.remove(id); task.didFinish() }
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        live.remove(ObjectIdentifier(urlSchemeTask))
    }
}
