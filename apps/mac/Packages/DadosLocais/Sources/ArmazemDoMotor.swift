import Foundation

public enum FalhaDoArmazemDoMotor: Error {
    case revisaoAntiga
    case linhaInvalida
}

enum LinhasDoMotor {
    static let revisao = "revisao"
    static let marcos = "marcos"
    static let copia = "copia."
    static let carga = "carga."
    static let fila = "fila."
}

/// O que a cópia deste Mac, com a fila por cima, diz das tarefas.
public struct TarefasNoMac: Equatable, Sendable {
    /// Até quando a cópia foi lida do serviço.
    public let hora: String?
    public let presentes: Set<String>
    /// Concluídas, pausadas, canceladas ou excluídas: não há o que avisar.
    public let inativas: Set<String>

    public init(hora: String?, presentes: Set<String>, inativas: Set<String>) {
        (self.hora, self.presentes, self.inativas) = (hora, presentes, inativas)
    }
}

/** A casca carrega as linhas cifradas por conta, e o motor decide as mudanças da transação. */
public final class ArmazemDoMotor {
    private struct MarcosIniciais: Encodable {
        var cursor: String?
        var epoca: String?
        var horaDoServidor: String?
        var restaurando: Bool
        var paginas: Int
        var ultimaLeitura: String?

        func encode(to encoder: Encoder) throws {
            var campos = encoder.container(keyedBy: Campo.self)
            try campos.encode(cursor, forKey: .cursor)
            try campos.encode(epoca, forKey: .epoca)
            try campos.encode(horaDoServidor, forKey: .horaDoServidor)
            try campos.encode(restaurando, forKey: .restaurando)
            try campos.encode(paginas, forKey: .paginas)
            try campos.encodeIfPresent(ultimaLeitura, forKey: .ultimaLeitura)
        }

        private enum Campo: String, CodingKey {
            case cursor, epoca, horaDoServidor, restaurando, paginas, ultimaLeitura
        }
    }

    private struct TipoDaLinha: Decodable {
        let type: String
    }

    private struct RegistroInicial<Campos: Codable>: Codable {
        let type: String
        let entity_id: String
        let version: Int
        let fields: Campos
    }

    private let banco: BancoLocal
    private let localOnly: Bool

    public init(geracao: GeracaoDaCopia, criar: Bool = true) throws {
        localOnly = false
        banco = try geracao.abrirArmazemDoMotor(criar: criar)
    }

    init(local banco: BancoLocal, novo: Bool) throws {
        localOnly = true
        self.banco = banco
        if novo {
            let inicio = MarcosIniciais(restaurando: false, paginas: 0)
            try banco.transacao {
                try banco.gravar(JSONEncoder().encode(inicio), id: LinhasDoMotor.marcos)
                _ = try mudarRevisao()
            }
        }
        try banco.leituraConsistente {
            _ = try revisao()
            guard let dados = try banco.procurar(id: LinhasDoMotor.marcos),
                  try JSONSerialization.jsonObject(with: dados) is [String: Any]
            else { throw FalhaDoBancoLocal.cifra }
        }
    }

    private func iniciar(geracao: GeracaoDaCopia) throws {
        guard try banco.procurar(id: LinhasDoMotor.revisao) == nil else { return }
        let anterior = try? ArmazemDaCopia(banco: geracao.abrirCopia()).lerParaOPainel()
        let confirmada = anterior.flatMap { $0.conferida && !$0.precisaAtualizar ? $0 : nil }
        let gravar = JSONEncoder()
        try banco.transacao {
            guard try banco.procurar(id: LinhasDoMotor.revisao) == nil else { return }
            // O ponto de retomada vem junto: registro que ficasse aqui só voltaria quando mudasse.
            func semear<Campos: Codable>(_ lido: MudancaDaCopia, _ campos: Campos) throws {
                let registro = RegistroInicial(type: lido.type, entity_id: lido.entity_id,
                                               version: lido.version, fields: campos)
                try banco.gravar(gravar.encode(registro), id: LinhasDoMotor.copia + lido.type + "~" + lido.entity_id)
            }
            for lido in (confirmada?.tarefas ?? []) + (confirmada?.outros ?? []) {
                if let campos = lido.fields { try semear(lido, campos) }
                if let campos = lido.curso { try semear(lido, campos) }
                if let campos = lido.habito { try semear(lido, campos) }
                if let campos = lido.caderno { try semear(lido, campos) }
                if let campos = lido.nota { try semear(lido, campos) }
                if let campos = lido.perfisDoPainel { try semear(lido, campos) }
                if let campos = lido.onboarding { try semear(lido, campos) }
                if let campos = lido.perfilDaConta { try semear(lido, campos) }
                if let campos = lido.preferenciaDeEstudos { try semear(lido, campos) }
                if let campos = lido.preferenciaDoMenu { try semear(lido, campos) }
                if let campos = lido.personagemDeHabitos { try semear(lido, campos) }
                if let campos = lido.capaDoPainel { try semear(lido, campos) }
                if let campos = lido.habitoDoCurso { try semear(lido, campos) }
                if let campos = lido.versaoDeNota { try semear(lido, campos) }
                if let campos = lido.agenda { try semear(lido, campos) }
                if let campos = lido.projeto { try semear(lido, campos) }
                if let campos = lido.vinculoDaTarefa { try semear(lido, campos) }
                if let campos = lido.vinculoDeProjeto { try semear(lido, campos) }
            }
            let marcos = MarcosIniciais(cursor: confirmada?.estado.cursor, epoca: confirmada?.estado.epoca,
                                        horaDoServidor: confirmada?.estado.ultimaAtualizacao,
                                        restaurando: false, paginas: confirmada?.estado.paginas ?? 0,
                                        ultimaLeitura: confirmada?.estado.ultimaAtualizacao)
            try banco.gravar(gravar.encode(marcos), id: LinhasDoMotor.marcos)
            _ = try mudarRevisao()
        }
    }

    public func ler(geracao: GeracaoDaCopia, depois: String?, revisao esperada: String?, fuso: String) throws -> Data {
        try iniciar(geracao: geracao)
        return try pagina(depois: depois, revisao: esperada, fuso: fuso)
    }

    func pagina(depois: String?, revisao esperada: String?, fuso: String, maximo: Int = 100) throws -> Data {
        try banco.leituraConsistente {
            let atual = try revisao()
            if let esperada, esperada != atual { throw FalhaDoArmazemDoMotor.revisaoAntiga }
            // A revisão já foi lida. Só uma linha visível a mais indica continuação.
            let pagina = try banco.lerPagina(depois: depois, excluindo: LinhasDoMotor.revisao,
                                             maximo: maximo + 1, limiteDeBytes: Self.pageBytes)
            guard pagina.ilegiveis == 0 else { throw FalhaDoBancoLocal.cifra }
            return try Self.encodePage(pagina.registros, limit: maximo, revision: atual, zone: fuso)
        }
    }

    // A resposta ainda recebe contrato, estado e, no app conectado, hora do serviço.
    private static let pageBytes = 500_000 - 128

    // Os valores já são objetos JSON gravados pelo motor e autenticados pelo banco.
    // Reutilizar esses bytes evita decodificar e recodificar cada tarefa. O cursor
    // e os demais textos são codificados aqui, inclusive para contar os escapes.
    private static func encodePage(_ rows: [RegistroCifradoLido], limit: Int, revision: String, zone: String) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .withoutEscapingSlashes
        var page = Data(#"{"revisao":"#.utf8)
        page.append(try encoder.encode(revision))
        page.append(contentsOf: #","fuso":"#.utf8)
        page.append(try encoder.encode(zone))
        page.append(contentsOf: #","linhas":["#.utf8)

        let end = Data(#"],"proxima":"#.utf8)
        let null = Data("null".utf8)
        var next = null
        for (index, row) in rows.prefix(limit).enumerated() {
            let id = try encoder.encode(row.id)
            let cursor = index + 1 < rows.count ? id : null
            let start = index == 0 ? #"{"id":"# : #",{"id":"#
            let value = #","valor":"#
            let size = start.utf8.count + id.count + value.utf8.count + row.dados.count + 1
            // A primeira linha sempre avança o cursor, mesmo se ocupar a página sozinha.
            if index > 0 && page.count + size + end.count + cursor.count + 1 > pageBytes { break }
            page.append(contentsOf: start.utf8)
            page.append(id)
            page.append(contentsOf: value.utf8)
            page.append(row.dados)
            page.append(contentsOf: "}".utf8)
            next = cursor
        }
        page.append(end)
        page.append(next)
        page.append(contentsOf: "}".utf8)
        return page
    }

    public func aplicar(_ dados: Data, revisao esperada: String) throws -> Data {
        guard let mudancas = try JSONSerialization.jsonObject(with: dados) as? [[String: Any]]
        else { throw FalhaDoArmazemDoMotor.linhaInvalida }
        return try banco.transacao {
            guard try revisao() == esperada else { throw FalhaDoArmazemDoMotor.revisaoAntiga }
            // O executor local também apaga e reinsere ao editar ou restaurar.
            // Confira a exclusão anterior e a ausência final no mesmo COMMIT.
            let removed = localOnly ? try banco.excludedProjects(in: mudancas) : []
            let books = localOnly ? try banco.removableBooks(in: mudancas) : []
            for mudanca in mudancas {
                switch mudanca["tipo"] as? String {
                case "gravar":
                    guard let id = mudanca["id"] as? String, Self.linhaValida(id),
                          let valor = mudanca["valor"] as? [String: Any]
                    else { throw FalhaDoArmazemDoMotor.linhaInvalida }
                    try banco.gravar(JSONSerialization.data(withJSONObject: valor), id: id)
                case "apagar":
                    guard let id = mudanca["id"] as? String, id != LinhasDoMotor.marcos, Self.linhaValida(id)
                    else { throw FalhaDoArmazemDoMotor.linhaInvalida }
                    try banco.apagar(id: id)
                case "descartar_carga":
                    try banco.apagar(prefixo: LinhasDoMotor.carga)
                case "publicar_carga":
                    let carga = try banco.ler(prefixo: LinhasDoMotor.carga)
                    guard carga.ilegiveis == 0 else { throw FalhaDoBancoLocal.cifra }
                    try banco.apagar(prefixo: LinhasDoMotor.copia)
                    for linha in carga.registros {
                        try banco.gravar(linha.dados, id: LinhasDoMotor.copia + linha.id.dropFirst(LinhasDoMotor.carga.count))
                    }
                    try banco.apagar(prefixo: LinhasDoMotor.carga)
                default:
                    throw FalhaDoArmazemDoMotor.linhaInvalida
                }
            }
            for owner in books { try banco.removeBookPhoto(owner) }
            for project in removed { try banco.removePurgedPhoto(project) }
            return try JSONSerialization.data(withJSONObject: ["revisao": mudarRevisao()])
        }
    }

    private struct EstadoDaLeitura: Decodable {
        let cursor: String?
        let ultimaLeitura: String?
    }

    private struct SituacaoDaTarefa: Decodable {
        struct Campos: Decodable { let status: String? }
        let type: String
        let entity_id: String
        let fields: Campos
    }

    private struct LinhaDaFila: Decodable {
        struct Pendencia: Decodable {
            struct Comando: Decodable {
                let command: String
                struct Mudancas: Decodable {
                    struct Movimento: Decodable {
                        struct Pedido: Decodable { let source_column: String; let column: String }
                        let next: Pedido
                    }
                    let board_move: Movimento?
                }
                let entity_id: String
                let changes: Mudancas?
            }
            let estado: String
            let comando: Comando
        }
        let ordem: Double
        let pendencia: Pendencia
    }

    public func tarefasNoMac() throws -> TarefasNoMac {
        try banco.leituraConsistente {
            var presentes: Set<String> = []
            var inativas: Set<String> = []
            for linha in try banco.ler(prefixo: LinhasDoMotor.copia).registros {
                guard let tarefa = try? JSONDecoder().decode(SituacaoDaTarefa.self, from: linha.dados),
                    tarefa.type == "tarefa"
                else { continue }
                presentes.insert(tarefa.entity_id)
                if ["done", "cancelled", "paused"].contains(tarefa.fields.status ?? "") { inativas.insert(tarefa.entity_id) }
            }
            // O que a pessoa fez aqui e ainda não subiu vale por cima, na ordem em que foi feito.
            let fila = try banco.ler(prefixo: LinhasDoMotor.fila).registros
                .compactMap { try? JSONDecoder().decode(LinhaDaFila.self, from: $0.dados) }
                .sorted { $0.ordem < $1.ordem }
            for pendencia in fila.map(\.pendencia) where pendencia.estado != "rascunho" {
                let id = pendencia.comando.entity_id
                switch pendencia.comando.command {
                case "concluirTarefa", "excluirTarefa", "cancelarTarefa", "pausarTarefa": inativas.insert(id)
                case "reabrirTarefa", "restaurarTarefa", "iniciarTarefa": inativas.remove(id)
                case "moverTarefa":
                    if let pedido = pendencia.comando.changes?.board_move?.next,
                        pedido.source_column != pedido.column {
                        if pedido.column == "done" { inativas.insert(id) }
                        else if pedido.column == "open" || pedido.column == "in_progress" { inativas.remove(id) }
                    }
                case "criarTarefa": presentes.insert(id)
                default: break
                }
            }
            return TarefasNoMac(hora: try horaDaLeitura(), presentes: presentes, inativas: inativas)
        }
    }

    public func horaDaLeitura() throws -> String? {
        guard let dados = try banco.procurar(id: LinhasDoMotor.marcos) else { return nil }
        return try JSONDecoder().decode(EstadoDaLeitura.self, from: dados).ultimaLeitura
    }

    func leituraExportavel() throws -> (hora: String, tarefas: [TarefaExportada])? {
        try banco.leituraConsistente {
            guard let hora = try horaDaLeitura() else { return nil }
            let linhas = try banco.ler(prefixo: LinhasDoMotor.copia)
            guard linhas.ilegiveis == 0 else { throw FalhaDoBancoLocal.cifra }
            // A cópia do motor guarda outros tipos além das tarefas, e esta exportação é só delas.
            let tarefas = try linhas.registros.compactMap { linha -> TarefaExportada? in
                guard try JSONDecoder().decode(TipoDaLinha.self, from: linha.dados).type == "tarefa"
                else { return nil }
                let lida = try JSONDecoder().decode(RegistroInicial<TarefaEmCopia>.self, from: linha.dados)
                return TarefaExportada(id: lida.entity_id, version: lida.version, campos: lida.fields)
            }
            return (hora, tarefas)
        }
    }

    private func revisao() throws -> String {
        guard let dados = try banco.procurar(id: LinhasDoMotor.revisao),
            let texto = String(data: dados, encoding: .utf8), UUID(uuidString: texto) != nil
        else { throw FalhaDoArmazemDoMotor.revisaoAntiga }
        return texto
    }

    private func mudarRevisao() throws -> String {
        let nova = UUID().uuidString.lowercased()
        try banco.gravar(Data(nova.utf8), id: LinhasDoMotor.revisao)
        return nova
    }

    static func linhaValida(_ id: String) -> Bool {
        if id == LinhasDoMotor.marcos { return true }
        guard let primeiro = id.firstIndex(of: "."),
            [LinhasDoMotor.copia, LinhasDoMotor.carga, LinhasDoMotor.fila].contains(String(id[...primeiro]))
        else { return false }
        let resto = String(id[id.index(after: primeiro)...])
        let partes = resto.split(separator: "~", omittingEmptySubsequences: false)
        guard let ultimo = partes.last, UUID(uuidString: String(ultimo)) != nil else { return false }
        if partes.count == 1 { return true }
        return !id.hasPrefix(LinhasDoMotor.fila) && partes.count >= 2 &&
            !partes.dropLast().joined(separator: "~").isEmpty
    }
}
