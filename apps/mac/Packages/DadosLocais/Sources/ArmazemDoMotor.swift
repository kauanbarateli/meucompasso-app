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

    public init(geracao: GeracaoDaCopia, criar: Bool = true) throws {
        banco = try geracao.abrirArmazemDoMotor(criar: criar)
    }

    private func iniciar(geracao: GeracaoDaCopia) throws {
        guard try banco.procurar(id: LinhasDoMotor.revisao) == nil else { return }
        let anterior = try? ArmazemDaCopia(banco: geracao.abrirCopia()).lerParaOPainel()
        let confirmada = anterior.flatMap { $0.conferida && !$0.precisaAtualizar ? $0 : nil }
        let gravar = JSONEncoder()
        try banco.transacao {
            guard try banco.procurar(id: LinhasDoMotor.revisao) == nil else { return }
            for tarefa in confirmada?.tarefas ?? [] {
                guard let campos = tarefa.fields else { continue }
                let registro = RegistroInicial(type: tarefa.type, entity_id: tarefa.entity_id,
                                               version: tarefa.version, fields: campos)
                try banco.gravar(gravar.encode(registro), id: LinhasDoMotor.copia + tarefa.entity_id)
            }
            // O ponto de retomada vem junto: hábito que ficasse aqui só voltaria quando mudasse.
            for habito in confirmada?.habitos ?? [] {
                guard let campos = habito.habito else { continue }
                let registro = RegistroInicial(type: habito.type, entity_id: habito.entity_id,
                                               version: habito.version, fields: campos)
                try banco.gravar(gravar.encode(registro), id: LinhasDoMotor.copia + habito.entity_id)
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
        return try banco.leituraConsistente {
            let atual = try revisao()
            if let esperada, esperada != atual { throw FalhaDoArmazemDoMotor.revisaoAntiga }
            let pagina = try banco.lerPagina(depois: depois, maximo: 100)
            guard pagina.ilegiveis == 0 else { throw FalhaDoBancoLocal.cifra }
            var retorno: [[String: Any]] = []
            var bytes = 0
            for linha in pagina.registros {
                if linha.id == LinhasDoMotor.revisao { continue }
                if bytes + linha.dados.count > 500_000 && !retorno.isEmpty { break }
                bytes += linha.dados.count + linha.id.utf8.count
                let valor = try JSONSerialization.jsonObject(with: linha.dados, options: [.fragmentsAllowed])
                retorno.append(["id": linha.id, "valor": valor])
            }
            var proxima: Any = NSNull()
            if let ultima = retorno.last?["id"] as? String,
               retorno.count < pagina.registros.count || pagina.registros.count == 100 {
                proxima = ultima
            }
            return try JSONSerialization.data(withJSONObject: [
                "revisao": atual, "linhas": retorno, "proxima": proxima, "fuso": fuso,
            ], options: [.withoutEscapingSlashes])
        }
    }

    public func aplicar(_ dados: Data, revisao esperada: String) throws -> Data {
        guard let mudancas = try JSONSerialization.jsonObject(with: dados) as? [[String: Any]]
        else { throw FalhaDoArmazemDoMotor.linhaInvalida }
        return try banco.transacao {
            guard try revisao() == esperada else { throw FalhaDoArmazemDoMotor.revisaoAntiga }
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
            return try JSONSerialization.data(withJSONObject: ["revisao": mudarRevisao()])
        }
    }

    private struct EstadoDaLeitura: Decodable {
        let cursor: String?
        let ultimaLeitura: String?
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

    private static func linhaValida(_ id: String) -> Bool {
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
