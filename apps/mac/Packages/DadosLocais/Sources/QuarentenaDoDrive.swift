import CoreServices
import Darwin
import Foundation

enum QuarentenaDoDrive {
    enum Recusa: Error {
        case destino
        case quarentena
        case gravacao
        case disco
        case volumeIncompativel
        case restauracao
    }

    private static let agente = Bundle.main.bundleIdentifier ?? "Drive"
    private static let atributo = "com.apple.quarantine"

    private static func marcar(_ endereco: URL) throws {
        var propriedades = URLResourceValues()
        propriedades.quarantineProperties = [
            kLSQuarantineTypeKey as String: kLSQuarantineTypeOtherDownload as String,
            kLSQuarantineAgentNameKey as String: agente,
            kLSQuarantineTimeStampKey as String: Date(),
        ]
        var arquivo = endereco
        do {
            try arquivo.setResourceValues(propriedades)
            // Foundation grava a marca. A sua leitura pode consultar o diário que o sandbox
            // protege, por isso conferimos os bytes do atributo do próprio arquivo.
            guard lerMarca(arquivo) != nil else { throw Recusa.quarentena }
        } catch {
            throw Recusa.quarentena
        }
    }

    static func marcado(_ endereco: URL) throws -> Bool { lerMarca(endereco) != nil }

    private static func lerMarca(_ endereco: URL) -> Data? {
        let tamanho = getxattr(endereco.path, atributo, nil, 0, 0, XATTR_NOFOLLOW)
        guard (1...1024).contains(tamanho) else { return nil }
        var dados = Data(count: tamanho)
        let lido = dados.withUnsafeMutableBytes { bytes in
            getxattr(endereco.path, atributo, bytes.baseAddress, bytes.count, 0, XATTR_NOFOLLOW)
        }
        return lido == tamanho ? dados : nil
    }

    private static func pastaDeSubstituicao(para destino: URL) throws -> URL {
        if let pasta = try? FileManager.default.url(for: .itemReplacementDirectory, in: .userDomainMask,
            appropriateFor: destino, create: true)
        {
            return pasta
        }
        let pasta = destino.deletingLastPathComponent()
            .appendingPathComponent(".drive-" + UUID().uuidString, isDirectory: true)
        guard mkdir(pasta.path, 0o700) == 0 else { throw recusaErrno(errno) }
        return pasta
    }

    struct DestinoEscolhido: @unchecked Sendable {
        fileprivate let url: URL
        fileprivate let original: stat?
        var existe: Bool { original != nil }
    }

    static func guardarDestino(_ url: URL) throws -> DestinoEscolhido {
        guard url.isFileURL else { throw Recusa.destino }
        let original = try inspecionar(url)
        if let original, original.st_mode & S_IFMT != S_IFREG { throw Recusa.destino }
        return DestinoEscolhido(url: url, original: original)
    }

    static func salvarForaDaLinhaPrincipal(_ gravar: @escaping @Sendable () throws -> Void) async throws {
        let tarefa = Task.detached(priority: .utility) {
            try Task.checkCancellation()
            try gravar()
        }
        try await withTaskCancellationHandler {
            try await tarefa.value
        } onCancel: {
            tarefa.cancel()
        }
    }

    static func salvar(
        _ conferido: URL, em destino: URL, substituir: Bool, escolha: DestinoEscolhido? = nil
    ) throws {
        guard conferido.isFileURL, destino.isFileURL else { throw Recusa.destino }
        let arquivos = FileManager.default
        let pasta = try pastaDeSubstituicao(para: destino)
        let novo = pasta.appendingPathComponent("novo.pdf")
        var preservarCopia = false
        defer { if !preservarCopia { try? arquivos.removeItem(at: pasta) } }

        do { try arquivos.copyItem(at: conferido, to: novo) }
        catch { throw recusa(error) }
        do { try marcar(novo) }
        catch { throw Recusa.volumeIncompativel }
        guard let gravado = try inspecionar(novo) else { throw Recusa.gravacao }

        let original = try inspecionar(destino)
        if let escolha {
            guard escolha.url == destino else { throw Recusa.destino }
            if let anterior = escolha.original {
                guard iguais(anterior, original), anterior.st_size == original?.st_size,
                    anterior.st_ctimespec.tv_sec == original?.st_ctimespec.tv_sec,
                    anterior.st_ctimespec.tv_nsec == original?.st_ctimespec.tv_nsec
                else { throw Recusa.destino }
            } else if original != nil {
                throw Recusa.destino
            }
        }
        if let original {
            guard substituir, original.st_mode & S_IFMT == S_IFREG else { throw Recusa.destino }
            guard chmod(novo.path, original.st_mode & 0o7777) == 0 else { throw recusaErrno(errno) }
            if renamex_np(novo.path, destino.path, UInt32(RENAME_SWAP)) == 0 {
                let trocado = try? inspecionar(novo)
                guard iguais(original, trocado), iguais(gravado, try? inspecionar(destino)), lerMarca(destino) != nil else {
                    if renamex_np(novo.path, destino.path, UInt32(RENAME_SWAP)) != 0 {
                        preservarCopia = true
                        throw Recusa.restauracao
                    }
                    throw iguais(original, trocado) ? Recusa.quarentena : Recusa.destino
                }
                return
            }
            guard semOperacaoEspecial(errno) else { throw Recusa.gravacao }
            do {
                try substituirComCopia(novo, em: destino, anterior: original, pasta: pasta)
            } catch Recusa.restauracao {
                preservarCopia = true
                throw Recusa.restauracao
            }
        } else {
            if renamex_np(novo.path, destino.path, UInt32(RENAME_EXCL)) == 0 {
                // A troca pode acrescentar flags à marca. A identidade vem do temporário
                // que marcamos, e a leitura é feita novamente no destino escolhido.
                guard iguais(gravado, try? inspecionar(destino)), lerMarca(destino) != nil else {
                    _ = renamex_np(destino.path, novo.path, UInt32(RENAME_EXCL))
                    throw Recusa.quarentena
                }
                return
            }
            if errno == EEXIST { throw Recusa.destino }
            guard semOperacaoEspecial(errno) else { throw Recusa.gravacao }
            try criarSemSobrescrever(de: novo, em: destino)
        }
    }

    private static func substituirComCopia(_ novo: URL, em destino: URL, anterior: stat, pasta: URL) throws {
        let reserva = pasta.appendingPathComponent("anterior.pdf")
        do { try FileManager.default.copyItem(at: destino, to: reserva) }
        catch { throw recusa(error) }
        let atual = try inspecionar(destino)
        guard iguais(anterior, atual), anterior.st_size == atual?.st_size,
            anterior.st_mtimespec.tv_sec == atual?.st_mtimespec.tv_sec,
            anterior.st_mtimespec.tv_nsec == atual?.st_mtimespec.tv_nsec
        else { throw Recusa.destino }
        guard rename(novo.path, destino.path) == 0 else { throw recusaErrno(errno) }
        do {
            // Em certos volumes, a marca precisa ser escrita novamente após o rename comum.
            try marcar(destino)
        } catch {
            guard rename(reserva.path, destino.path) == 0 else { throw Recusa.restauracao }
            throw Recusa.volumeIncompativel
        }
    }

    private static func criarSemSobrescrever(de novo: URL, em destino: URL) throws {
        // Nestes volumes o rename comum poderia cobrir um arquivo criado após a seleção.
        let descritor = open(destino.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        if descritor < 0 { throw errno == EEXIST ? Recusa.destino : recusaErrno(errno) }
        let saida = FileHandle(fileDescriptor: descritor, closeOnDealloc: true)
        defer { try? saida.close() }
        func aindaEMeu() -> Bool {
            var criado = stat()
            return fstat(descritor, &criado) == 0 && iguais(criado, try? inspecionar(destino))
        }
        do {
            try marcar(destino)
            guard aindaEMeu() else { throw Recusa.destino }
            let entrada = try FileHandle(forReadingFrom: novo)
            defer { try? entrada.close() }
            while let parte = try entrada.read(upToCount: 65_536), !parte.isEmpty {
                try saida.write(contentsOf: parte)
            }
            try saida.synchronize()
            // FAT pode atribuir outra identidade após alocar os primeiros blocos.
            guard aindaEMeu() else { throw Recusa.destino }
            try marcar(destino)
            guard aindaEMeu(), lerMarca(destino) != nil else { throw Recusa.quarentena }
        } catch {
            if aindaEMeu() { unlink(destino.path) }
            throw recusa(error)
        }
    }

    private static func inspecionar(_ url: URL) throws -> stat? {
        var dados = stat()
        if lstat(url.path, &dados) == 0 { return dados }
        if errno == ENOENT { return nil }
        throw Recusa.destino
    }

    private static func iguais(_ esperado: stat, _ visto: stat?) -> Bool {
        esperado.st_dev == visto?.st_dev && esperado.st_ino == visto?.st_ino
    }

    private static func recusaErrno(_ codigo: Int32) -> Recusa {
        [ENOSPC, EDQUOT].contains(codigo) ? .disco : .volumeIncompativel
    }

    private static func recusa(_ erro: Error) -> Recusa {
        if let recusa = erro as? Recusa { return recusa }
        let erro = erro as NSError
        if erro.domain == NSPOSIXErrorDomain, [Int(ENOSPC), Int(EDQUOT)].contains(erro.code) { return .disco }
        if erro.domain == NSCocoaErrorDomain, erro.code == CocoaError.fileWriteOutOfSpace.rawValue { return .disco }
        if let causa = erro.userInfo[NSUnderlyingErrorKey] as? Error { return recusa(causa) }
        return .volumeIncompativel
    }

    private static func semOperacaoEspecial(_ erro: Int32) -> Bool {
        [ENOTSUP, ENOSYS, EINVAL, EXDEV].contains(erro)
    }
}
