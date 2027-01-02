import AppKit
import Darwin
import ShellKit
import UniformTypeIdentifiers

package enum StatementFile {
    enum Issue: String, Error { case invalid = "arquivo_invalido", large = "arquivo_grande", denied = "sem_permissao" }
    private static let limit = 2_000_000

    @MainActor
    package static func choose(in window: NSWindow) async -> ResultadoDoServico {
        #if PROVA_LOCAL
        if Bundle.main.bundleIdentifier?.hasSuffix(".prova") == true, CommandLine.arguments[1] == "backupUILibraryCreate" {
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("oficina.csv")
            let day = DateFormatter()
            day.locale = Locale(identifier: "en_US_POSIX")
            day.dateFormat = "dd/MM/yyyy"
            do {
                try Data("data;descricao;valor\n\(day.string(from: Date()));Papelaria;-23,10".utf8).write(to: url)
                return .dados(try read(url))
            } catch { return .falha(codigo: Issue.invalid.rawValue, mensagem: "Falha na amostra.") }
        }
        #endif
        let panel = NSOpenPanel()
        panel.message = "Escolha um extrato CSV ou OFX de até 2 MB."
        panel.allowedContentTypes = [.commaSeparatedText] + [UTType(filenameExtension: "ofx")].compactMap { $0 }
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        panel.canCreateDirectories = false
        panel.resolvesAliases = false
        guard await panel.beginSheetModal(for: window) == .OK, let file = panel.url else {
            return .dados(Data("null".utf8))
        }
        do {
            let body = try await Task.detached { try read(file) }.value
            return .dados(body)
        } catch {
            let issue = error as? Issue ?? .denied
            return .falha(codigo: issue.rawValue, mensagem: "Não foi possível ler o extrato.")
        }
    }

    // Nunca cria cópia, URL persistente ou marcador. O leitor de Finanças interpreta os bytes originais.
    static func read(_ url: URL) throws -> Data {
        guard url.isFileURL, ["csv", "ofx"].contains(url.pathExtension.lowercased()),
              !url.lastPathComponent.contains("\\") else { throw Issue.invalid }
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let fd = Darwin.open(url.path, O_RDONLY | O_CLOEXEC | O_NONBLOCK | O_NOFOLLOW)
        guard fd >= 0 else { throw errno == ELOOP ? Issue.invalid : Issue.denied }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG, info.st_size > 0 else { throw Issue.invalid }
        guard info.st_size <= limit else { throw Issue.large }
        var data = Data()
        while let block = try handle.read(upToCount: min(65_536, limit + 1 - data.count)), !block.isEmpty {
            data.append(block)
            guard data.count <= limit else { throw Issue.large }
        }
        var end = stat()
        guard fstat(fd, &end) == 0, info.st_size == data.count, end.st_size == info.st_size,
              info.st_mtimespec.tv_sec == end.st_mtimespec.tv_sec,
              info.st_mtimespec.tv_nsec == end.st_mtimespec.tv_nsec,
              !data.contains(0) else { throw Issue.invalid }
        return try JSONEncoder().encode(["name": url.lastPathComponent, "content": data.base64EncodedString()])
    }
}
