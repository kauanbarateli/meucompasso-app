import Foundation

public enum FalhaDaLeituraDoPainel: Error {
    case incompleta
    case appDesatualizado
    case paginaInvalida
}

/// Páginas de uma só leitura do SQLite, limitadas antes de chegar ao envelope da ponte.
public struct LeituraDoPainel: Sendable {
    public let id: UUID
    public let hora: String
    public var contagem: Int { tarefas.count }
    private let fuso: String
    private let tarefas: [TarefaExportada]

    public init(geracao: GeracaoDaCopia, fuso: String) throws {
        let armazem = ArmazemDaCopia(banco: try geracao.abrirCopia())
        let leitura = try armazem.lerParaOPainel()
        guard leitura.conferida, let hora = leitura.estado.ultimaAtualizacao
        else { throw FalhaDaLeituraDoPainel.incompleta }
        guard !leitura.precisaAtualizar else { throw FalhaDaLeituraDoPainel.appDesatualizado }
        self.id = UUID()
        self.hora = hora
        self.fuso = fuso
        self.tarefas = leitura.tarefas.compactMap { registro in
            registro.fields.map { TarefaExportada(id: registro.entity_id, version: registro.version, campos: $0, incluirPosicao: true) }
        }
    }

    public func pagina(_ inicio: Int) throws -> Data {
        guard inicio >= 0, inicio < tarefas.count || inicio == 0 else { throw FalhaDaLeituraDoPainel.paginaInvalida }
        let gravador = JSONEncoder()
        gravador.outputFormatting = [.withoutEscapingSlashes]
        var quantidade = min(500, tarefas.count - inicio)
        while true {
            let fim = inicio + quantidade
            let pagina = Pagina(leitura: id.uuidString.lowercased(), hora: hora, fuso: fuso,
                               tarefas: Array(tarefas[inicio..<fim]), proxima: fim < tarefas.count ? fim : nil)
            let dados = try gravador.encode(pagina)
            if dados.count <= 700 * 1024 { return dados }
            guard quantidade > 1 else { throw FalhaDaLeituraDoPainel.paginaInvalida }
            quantidade /= 2
        }
    }

    private struct Pagina: Encodable {
        let leitura: String
        let hora: String
        let fuso: String
        let tarefas: [TarefaExportada]
        let proxima: Int?
    }
}
