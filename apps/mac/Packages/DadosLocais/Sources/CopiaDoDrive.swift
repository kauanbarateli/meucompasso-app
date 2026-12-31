import CryptoKit
import Darwin
import Foundation
import os

enum CopiaDoDrive {
    struct Resultado: Equatable, Sendable {
        let tamanho: Int
        let resumo: SHA256.Digest
    }

    struct Identidade: Equatable, Sendable {
        let dispositivo: dev_t
        let inode: ino_t
        let tamanho: Int
        let segundos: Int
        let nanossegundos: Int
        let mudancaSegundos: Int
        let mudancaNanossegundos: Int

        fileprivate init(_ dados: stat) {
            dispositivo = dados.st_dev
            inode = dados.st_ino
            tamanho = Int(dados.st_size)
            segundos = dados.st_mtimespec.tv_sec
            nanossegundos = dados.st_mtimespec.tv_nsec
            mudancaSegundos = dados.st_ctimespec.tv_sec
            mudancaNanossegundos = dados.st_ctimespec.tv_nsec
        }
    }

    enum Recusa: Error {
        case selecao
        case tamanho
        case tipo
        case arquivoAlterado
        case leitura
        case gravacao
        case cancelada
        case prazo
    }

    static func identificar(_ url: URL) throws -> Identidade {
        var dados = stat()
        guard url.isFileURL, lstat(url.path, &dados) == 0, dados.st_mode & S_IFMT == S_IFREG
        else { throw Recusa.selecao }
        return Identidade(dados)
    }

    private final class Entrega: Sendable {
        private struct Estado {
            var resultado: Result<Resultado, Error>?
            var espera: CheckedContinuation<Resultado, Error>?
        }

        private let estado = OSAllocatedUnfairLock(initialState: Estado())

        @discardableResult
        func entregar(_ resultado: Result<Resultado, Error>) -> Bool {
            let (aceito, espera) = estado.withLock { estado in
                guard estado.resultado == nil else { return (false, nil as CheckedContinuation<Resultado, Error>?) }
                estado.resultado = resultado
                let espera = estado.espera
                estado.espera = nil
                return (true, espera)
            }
            espera?.resume(with: resultado)
            return aceito
        }

        func esperar() async throws -> Resultado {
            try await withCheckedThrowingContinuation { espera in
                let jaEntregue = estado.withLock { estado in
                    if estado.resultado == nil { estado.espera = espera }
                    return estado.resultado
                }
                if let jaEntregue { espera.resume(with: jaEntregue) }
            }
        }
    }

    /// A resposta tem prazo mesmo quando uma leitura está presa no sistema de arquivos.
    /// Só o trabalhador libera a reserva quando perder a corrida, depois de fechar os descritores.
    static func copiar(
        de selecionado: URL, para temporario: URL, tamanho: Int, tipo: TipoDoDrive,
        identidade: Identidade? = nil, conferirTipo: Bool = false,
        prazo: Duration = .seconds(120), aoEncerrarSemCopia: @escaping @Sendable () -> Void = {},
        lerBloco: @escaping @Sendable (FileHandle, Int) throws -> Data? = { try $0.read(upToCount: $1) }
    ) async throws -> Resultado {
        let entrega = Entrega()
        let relogio = ContinuousClock()
        let vence = relogio.now + prazo
        let tarefa = Task.detached(priority: .utility) {
            do {
                let resultado = try copiar(de: selecionado, para: temporario, tamanho: tamanho, tipo: tipo,
                    identidade: identidade, conferirTipo: conferirTipo, lerBloco: lerBloco) {
                    if Task.isCancelled { throw Recusa.cancelada }
                    if relogio.now >= vence { throw Recusa.prazo }
                }
                if !entrega.entregar(.success(resultado)) {
                    try? FileManager.default.removeItem(at: temporario)
                    aoEncerrarSemCopia()
                }
            } catch {
                aoEncerrarSemCopia()
                entrega.entregar(.failure(error))
            }
        }
        let limite = Task.detached {
            do { try await relogio.sleep(until: vence) } catch { return }
            if entrega.entregar(.failure(Recusa.prazo)) { tarefa.cancel() }
        }
        defer { limite.cancel() }
        return try await withTaskCancellationHandler {
            try await entrega.esperar()
        } onCancel: {
            if entrega.entregar(.failure(Recusa.cancelada)) { tarefa.cancel() }
        }
    }

    static func copiar(
        de selecionado: URL, para temporario: URL, tamanho: Int, tipo: TipoDoDrive,
        identidade: Identidade? = nil, conferirTipo: Bool = false,
        lerBloco: (FileHandle, Int) throws -> Data? = { try $0.read(upToCount: $1) },
        interromperSeNecessario: () throws -> Void
    ) throws -> Resultado {
        guard selecionado.isFileURL, temporario.isFileURL else { throw Recusa.selecao }
        guard (1...tipo.limiteDeBytes).contains(tamanho) else { throw Recusa.tamanho }
        try interromperSeNecessario()
        let descritor = open(selecionado.path, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK)
        guard descritor >= 0 else { throw Recusa.selecao }
        let entrada = FileHandle(fileDescriptor: descritor, closeOnDealloc: true)
        defer { try? entrada.close() }
        let antes = try estado(descritor)
        let dadosDaAbertura = Identidade(antes)
        guard dadosDaAbertura.tamanho == tamanho, identidade == nil || identidade == dadosDaAbertura
        else { throw Recusa.arquivoAlterado }

        let destino = open(temporario.path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0o600)
        guard destino >= 0 else { throw Recusa.gravacao }
        let saida = FileHandle(fileDescriptor: destino, closeOnDealloc: true)
        var concluida = false
        defer {
            if !concluida {
                try? saida.close()
                try? FileManager.default.removeItem(at: temporario)
            }
        }

        var resumo = SHA256()
        var copiados = 0
        while true {
            try interromperSeNecessario()
            let bytes: Data
            do {
                guard let bloco = try lerBloco(entrada, min(65_536, tamanho - copiados + 1)),
                    !bloco.isEmpty
                else { break }
                bytes = bloco
            } catch {
                throw Recusa.leitura
            }
            try interromperSeNecessario()
            if conferirTipo && copiados == 0 && !tipo.reconhece(bytes) { throw Recusa.tipo }
            copiados += bytes.count
            guard copiados <= tamanho else { throw Recusa.arquivoAlterado }
            do {
                try saida.write(contentsOf: bytes)
            } catch {
                throw Recusa.gravacao
            }
            resumo.update(data: bytes)
        }
        let depois = try estado(descritor)
        guard copiados == tamanho, dadosDaAbertura == Identidade(depois)
        else { throw Recusa.arquivoAlterado }
        do {
            try saida.close()
        } catch {
            throw Recusa.gravacao
        }
        try interromperSeNecessario()
        concluida = true
        return Resultado(tamanho: copiados, resumo: resumo.finalize())
    }

    private static func estado(_ descritor: Int32) throws -> stat {
        var dados = stat()
        guard fstat(descritor, &dados) == 0, dados.st_mode & S_IFMT == S_IFREG else {
            throw Recusa.selecao
        }
        return dados
    }
}
