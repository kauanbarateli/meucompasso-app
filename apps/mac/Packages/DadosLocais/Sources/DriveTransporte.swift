import CryptoKit
import Foundation
import ShellKit

struct FalhaDoDrive: Error, Sendable {
    let codigo: String
    let mensagem: String

    static let indisponivel = Self(codigo: "indisponivel", mensagem: "Os arquivos ainda não estão disponíveis.")
    static let resposta = Self(codigo: "sem_resposta", mensagem: "Sem resposta. Confira a conexão e tente de novo.")
    static let invalido = Self(codigo: "invalido", mensagem: "Não foi possível usar esta seleção.")
    static let mudou = Self(codigo: "arquivo_alterado", mensagem: "O arquivo mudou. Escolha o arquivo de novo.")
    static let escolha = Self(codigo: "escolha_recusada", mensagem: "Escolha um PDF, JPEG ou PNG dentro do limite.")
    static let painel = Self(codigo: "painel_indisponivel", mensagem: "Clique novamente para abrir a seleção.")
    static let integridade = Self(codigo: "integridade_do_arquivo", mensagem: "Não foi possível conferir o arquivo baixado.")
    static let disco = Self(codigo: "espaco_insuficiente", mensagem: "Libere espaço no disco e tente de novo.")
    static let quarentena = Self(codigo: "salvamento_recusado", mensagem: "Não foi possível gravar o arquivo com segurança.")

    var dados: [String: String] { ["code": codigo, "message": mensagem] }

    static func doServico(_ resposta: RespostaDoServico) throws -> Data {
        switch resposta.resultado {
        case .dados(let dados), .recibo(let dados): return dados
        case .falha(let codigo, let mensagem), .falhaDoPedido(let codigo, let mensagem, _):
            throw Self(codigo: codigo, mensagem: mensagem)
        case .conta: throw Self.resposta
        }
    }
}

func idDoDrive(_ id: UUID) -> String { id.uuidString.lowercased() }

struct DriveTransporte: Sendable {
    struct Leitura: Decodable, Sendable {
        let id: String
        let version_id: String
        let url: String
        let type: TipoDoDrive
        let size: Int
        let sha256: String
        let name: String

        func mesmoArquivo(_ outra: Self) -> Bool {
            id == outra.id && version_id == outra.version_id && type == outra.type &&
                size == outra.size && sha256 == outra.sha256 && name == outra.name
        }
    }

    struct Reserva: Decodable, Sendable {
        let id: String
        let version_id: String
        let upload_url: String?
        let upload_headers: [String: String]?
    }

    private let destino: DestinoDoDrive
    private let envio: URLSession
    private let leitura: URLSession

    init(destino: DestinoDoDrive, configurar: () -> URLSessionConfiguration = { .ephemeral }) {
        self.destino = destino
        self.envio = Self.sessao(configurar(), inatividade: 900, total: 900)
        self.leitura = Self.sessao(configurar(), inatividade: 60, total: 1_800)
    }

    private static func sessao(
        _ sessao: URLSessionConfiguration, inatividade: TimeInterval, total: TimeInterval
    ) -> URLSession {
        sessao.timeoutIntervalForRequest = inatividade
        sessao.timeoutIntervalForResource = total
        sessao.waitsForConnectivity = false
        sessao.httpShouldSetCookies = false
        sessao.httpCookieStorage = nil
        sessao.urlCredentialStorage = nil
        sessao.urlCache = nil
        return URLSession(configuration: sessao, delegate: ProgressoDoDrive(), delegateQueue: nil)
    }

    func enviar(
        _ reserva: Reserva, arquivo: URL, tamanho: Int, progresso: @escaping @Sendable (Int) -> Void
    ) async throws {
        guard let endereco = reserva.upload_url else {
            guard reserva.upload_headers == nil else { throw FalhaDoDrive.integridade }
            return
        }
        let pedido = try destino.pedido(endereco, para: .enviar(tamanho: tamanho),
            cabecalhos: reserva.upload_headers ?? [:])
        let (_, resposta) = try await envio.upload(for: pedido, fromFile: arquivo,
            delegate: ProgressoDoDrive(progresso))
        guard let status = (resposta as? HTTPURLResponse)?.statusCode,
            (200..<300).contains(status) || status == 412
        else { throw FalhaDoDrive.resposta }
    }

    func baixar(_ arquivo: Leitura, para temporario: URL) async throws {
        guard (1...TipoDoDrive.limiteDoArquivoGuardado).contains(arquivo.size),
            arquivo.sha256.range(of: #"\A[0-9a-f]{64}\z"#, options: .regularExpression) != nil
        else { throw FalhaDoDrive.integridade }
        let pedido = try destino.pedido(arquivo.url, para: .ler, cabecalhos: [:])
        let (bytes, resposta) = try await leitura.bytes(for: pedido)
        guard let status = (resposta as? HTTPURLResponse)?.statusCode, status == 200,
            resposta.expectedContentLength == -1 || resposta.expectedContentLength == Int64(arquivo.size)
        else { throw FalhaDoDrive.integridade }
        let descritor = open(temporario.path, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard descritor >= 0 else { throw FalhaDoDrive.disco }
        let saida = FileHandle(fileDescriptor: descritor, closeOnDealloc: true)
        defer { try? saida.close() }

        var resumo = SHA256()
        var bloco = Data()
        bloco.reserveCapacity(65_536)
        var tamanho = 0
        for try await byte in bytes {
            if tamanho == arquivo.size { throw FalhaDoDrive.integridade }
            bloco.append(byte)
            tamanho += 1
            if bloco.count == 65_536 {
                try Task.checkCancellation()
                if tamanho == bloco.count, !arquivo.type.reconhece(bloco) { throw FalhaDoDrive.integridade }
                try saida.write(contentsOf: bloco)
                resumo.update(data: bloco)
                bloco.removeAll(keepingCapacity: true)
            }
        }
        guard tamanho == arquivo.size,
            tamanho >= 65_536 || arquivo.type.reconhece(bloco)
        else { throw FalhaDoDrive.integridade }
        try saida.write(contentsOf: bloco)
        resumo.update(data: bloco)
        guard resumo.finalize().map({ String(format: "%02x", $0) }).joined() == arquivo.sha256
        else { throw FalhaDoDrive.integridade }
    }
}

private final class ProgressoDoDrive: NSObject, URLSessionTaskDelegate {
    private let progresso: @Sendable (Int) -> Void
    init(_ progresso: @escaping @Sendable (Int) -> Void = { _ in }) { self.progresso = progresso }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? { nil }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
        totalBytesSent: Int64, totalBytesExpectedToSend: Int64
    ) { progresso(Int(totalBytesSent)) }
}
