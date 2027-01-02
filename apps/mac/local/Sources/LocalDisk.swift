import DadosLocais
import Foundation
import ShellKit

/// Uma só fila de acesso ao arquivo. Qualquer falha de abertura deixa a porta fechada.
actor LocalDisk {
    let directory: URL
    private var database: LocalDatabase?

    init(directory: URL) { self.directory = directory }

    private var paused = false

    func setPaused(_ value: Bool) {
        paused = value
        if value { database = nil }
    }

    private func open() throws -> LocalDatabase {
        guard !paused else { throw LocalDatabase.Issue.unreadable }
        if let database { return database }
        let opened = try LocalDatabase(directory: directory)
        database = opened
        return opened
    }

    func process(_ request: PedidoDoMotorNaPonte) -> ResultadoDoServico {
        do {
            switch request {
            case .ler(let after, let revision):
                return .dados(try open().read(after: after, revision: revision))
            case .gravar(let revision, let changes):
                #if PROVA_LOCAL
                if CommandLine.arguments[1] == "photoStart-work-fail",
                    var batch = try JSONSerialization.jsonObject(with: changes) as? [[String:Any]],
                    batch.contains(where: { ($0["id"] as? String)?.hasPrefix("copia.tarefa~") == true }) {
                    batch.append(["tipo": "simulaFalha"])
                    return .dados(try open().write(JSONSerialization.data(withJSONObject: batch), revision: revision))
                }
                #endif
                return .dados(try open().write(changes, revision: revision))
            case .receber:
                return .falha(codigo: "pedido_recusado", mensagem: "Pedido indisponível.")
            }
        } catch FalhaDoArmazemDoMotor.revisaoAntiga {
            return .falha(codigo: "copia_mudou", mensagem: "Os dados mudaram. Leia de novo.")
        } catch LocalDatabase.Issue.key {
            return .falha(codigo: "chave_perdida", mensagem: "A chave deste Mac está ausente ou inacessível. Verifique a pasta do app.")
        } catch LocalDatabase.Issue.future {
            return .falha(codigo: "versao_mais_nova", mensagem: "Estes dados são de uma versão mais nova. Atualize o app para abrir.")
        } catch {
            if case .gravar = request {
                return .falha(codigo: "sem_resposta", mensagem: "Não foi possível confirmar a gravação. Verifique o espaço no Mac e leia de novo.")
            }
            return .falha(codigo: "banco_ilegivel", mensagem: "Não foi possível abrir os dados deste Mac. Verifique o banco e a chave.")
        }
    }
}

extension LocalDisk {
    func bookPhotos() throws -> [String: String] { try open().bookPhotos() }

    func photoID(_ slot: PhotoSlot) throws -> UUID? { try open().photoID(slot) }

    func photoBytes(_ id: UUID) throws -> Data? { try open().photoBytes(id) }

    func replacePhoto(_ slot: PhotoSlot, previous: UUID?, with photo: LocalPhoto?) throws {
        try open().replacePhoto(slot, previous: previous, with: photo)
    }
}

extension LocalDisk {
    func cover(_ number: Int) throws -> Data? { try open().cover(number) }
    func keepCover(_ number: Int, bytes: Data) throws { try open().keepCover(number, bytes: bytes) }
}
