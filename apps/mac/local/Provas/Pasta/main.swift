import AppKit

let mark = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("pasta.bookmark")
let sample = Data("# Maré".utf8)
func check(_ folder: URL) throws {
    guard try Data(contentsOf: folder.appendingPathComponent("Mar.md")) == sample else { exit(11) }
    try sample.write(to: folder.appendingPathComponent("Volta.md"))
}

@MainActor
func save(_ folder: URL) {
    do {
        try check(folder)
        let data = try folder.bookmarkData(options: .withSecurityScope, includingResourceValuesForKeys: nil, relativeTo: nil)
        try data.write(to: mark, options: .atomic)
        try sample.write(to: folder.appendingPathComponent("Escolhida.md"))
        exit(0)
    } catch { exit(12) }
}

@MainActor
final class Receiver: NSObject, NSApplicationDelegate {
    func application(_ application: NSApplication, open urls: [URL]) {
        guard urls.count == 1 else { exit(13) }
        save(urls[0])
    }
}

@main
@MainActor
struct Probe {
    static func main() {
        // Executado só na máquina descartável, com identificador aleatório e uma pasta sintética.
        guard let id = Bundle.main.bundleIdentifier, id.hasPrefix("br.prova.pasta.") else { exit(64) }
        let app = NSApplication.shared
        let receiver = Receiver()
        app.delegate = receiver
        alarm(20)
        #if FIRST
        if CommandLine.arguments.count == 3 {
            let target = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
            if CommandLine.arguments[1] == "control" {
                if (try? check(target)) != nil { exit(14) }
                exit(0)
            }
            app.setActivationPolicy(.regular)
            app.finishLaunching()
            let panel = NSOpenPanel()
            panel.canChooseDirectories = true
            panel.canChooseFiles = false
            panel.directoryURL = target
            panel.begin { result in
                guard result == .OK, let selected = panel.url,
                      selected.lastPathComponent == target.lastPathComponent else { exit(15) }
                save(selected)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
                if panel.directoryURL?.lastPathComponent == target.lastPathComponent {
                    panel.ok(nil)
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 7) { exit(16) }
            app.run()
        }
        #endif
        if CommandLine.arguments.contains("read") {
            guard let data = try? Data(contentsOf: mark) else { exit(21) }
            var stale = false
            do {
                let folder = try URL(resolvingBookmarkData: data, options: [.withSecurityScope, .withoutUI, .withoutMounting],
                                     relativeTo: nil, bookmarkDataIsStale: &stale)
                guard folder.startAccessingSecurityScopedResource() else { exit(22) }
                defer { folder.stopAccessingSecurityScopedResource() }
                do { try check(folder) } catch { exit(23) }
            } catch { exit(24) }
            exit(0)
        }
        app.run()
    }
}
