import Darwin
import Foundation
import ShellKit

package enum PhotoIssue: Error { case invalid, small, changed, expired }

package struct LocalPhoto: Sendable {
    package let id = UUID()
    package let data: Data

    fileprivate init(data: Data) { self.data = data }
}

/// A seleção é privada da janela. A única cópia do original fica na memória durante a leitura.
package struct PhotoSelection: Sendable {
    package let id = UUID()
    package let slot: PhotoSlot
    private let image: ImagemParaRecorte

    package init(url: URL, slot: PhotoSlot) throws {
        self.slot = slot
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let initial = try CopiaDoDrive.identificar(url)
        guard (1...ImagemParaRecorte.limiteDeBytes).contains(initial.tamanho) else { throw PhotoIssue.invalid }
        let fd = Darwin.open(url.path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
        guard fd >= 0 else { throw PhotoIssue.invalid }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? file.close() }
        func check() throws {
            var info = stat()
            guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
                  CopiaDoDrive.Identidade(info) == initial else { throw PhotoIssue.invalid }
        }
        try check()
        let deadline = ContinuousClock.now + .seconds(120)
        var data = Data()
        while data.count < initial.tamanho {
            try Task.checkCancellation()
            guard ContinuousClock.now < deadline,
                  let block = try file.read(upToCount: min(256 * 1024, initial.tamanho - data.count)),
                  !block.isEmpty else { throw PhotoIssue.invalid }
            data.append(block)
        }
        try check()
        guard ContinuousClock.now < deadline else { throw PhotoIssue.invalid }
        image = try ImagemParaRecorte(dados: data)
        if slot == .panel && image.largura < 1224 { throw PhotoIssue.small }
    }

    package func preview() throws -> Data {
        try JSONSerialization.data(withJSONObject: [
            "id": id.uuidString.lowercased(), "width": image.largura, "height": image.altura,
            "thumbnail": ImagemParaRecorte.emURL(image.miniatura),
        ] as [String: Any], options: .withoutEscapingSlashes)
    }

    package func crop(_ box: PhotoCrop) throws -> LocalPhoto {
        let width = Double(image.largura) * box.width
        let height = Double(image.altura) * box.height
        let output: (Int, Int)?
        switch slot {
        case .profile:
            guard abs(width - height) <= 1 else { throw PhotoIssue.invalid }
            let side = min(1024, Int(min(width, height).rounded()))
            guard side > 0 else { throw PhotoIssue.invalid }
            output = (side, side)
        case .panel:
            guard width >= 1224 else { throw PhotoIssue.small }
            output = nil
        case .project: output = (1000, 800)
        case .book: output = (800, 1200)
        }
        let bytes = try image.recortar(x: box.x, y: box.y, largura: box.width, altura: box.height,
            saida: output, larguraMinima: slot == .panel ? 1224 : 1)
        guard bytes.count <= ImagemParaRecorte.limiteDeBytes else { throw PhotoIssue.invalid }
        return LocalPhoto(data: bytes)
    }
}
