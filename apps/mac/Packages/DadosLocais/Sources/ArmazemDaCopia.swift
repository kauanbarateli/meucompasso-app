import Foundation

public struct EstadoDaCopia: Codable, Sendable {
    public var cursor: String?
    public var epoca: String?
    public var ultimaAtualizacao: String?
    public var paginas: Int = 0
    public var vigente: UUID?
    public var emPreparo: UUID?

    public init() {}
}

public struct LeituraDaCopia: Sendable {
    public let estado: EstadoDaCopia
    public let tarefas: [MudancaDaCopia]
    public let ilegiveis: Int
    /// O armazém do motor nasce desta leitura e precisa de tudo o que o ponto de retomada cobre.
    var outros: [MudancaDaCopia] = []

    public var conferida: Bool { estado.vigente != nil && ilegiveis == 0 }
    public var precisaAtualizar: Bool { tarefas.contains { $0.fields?.situacaoConhecida == false } }
}

/// O titular vai também no conteúdo autenticado, junto dos dados efetivamente recebidos.
private struct RegistroDaCopia<Conteudo: Codable>: Codable {
    let titular: String
    let conteudo: Conteudo
}

/// Transações só da cópia. O arquivo das pendências fica fechado durante toda a carga.
public final class ArmazemDaCopia {
    private static let estado = "estado"
    private let banco: BancoLocal
    private let lerJson = JSONDecoder()
    private let gravarJson = JSONEncoder()

    public init(banco: BancoLocal) {
        self.banco = banco
    }

    public func marcos() throws -> EstadoDaCopia {
        guard let dados = try banco.procurar(id: Self.estado) else { return EstadoDaCopia() }
        return try decifrado(EstadoDaCopia.self, dados)
    }

    public func ler() throws -> LeituraDaCopia {
        let estado = try marcos()
        guard let vigente = estado.vigente else {
            return LeituraDaCopia(estado: estado, tarefas: [], ilegiveis: 0)
        }
        let lida = try lerTarefas(vigente)
        return LeituraDaCopia(estado: estado, tarefas: lida.tarefas, ilegiveis: lida.ilegiveis,
                              outros: lida.outros)
    }

    /// Marcos e linhas precisam pertencer ao mesmo instante, mesmo se o diário avançar nesse meio.
    public func lerParaOPainel() throws -> LeituraDaCopia {
        try banco.leituraConsistente { try ler() }
    }

    func conferirCargaEmAndamento(_ estado: EstadoDaCopia) throws {
        if let preparo = estado.emPreparo, try lerTarefas(preparo).ilegiveis > 0 {
            throw FalhaDaCopia.cargaDanificada
        }
    }

    /// O contador impede que uma resposta antiga passe com o cursor nulo de outra carga.
    public func reiniciarCarga(depoisDe paginas: Int) throws {
        try banco.transacao {
            var estado = try marcos()
            guard estado.paginas == paginas else { return }
            if let preparo = estado.emPreparo { try banco.apagar(prefixo: prefixo(preparo)) }
            estado.cursor = nil
            estado.emPreparo = nil
            estado.paginas += 1
            try guardar(estado)
        }
    }

    @discardableResult
    public func gravar(_ pagina: PaginaDaCopia, titular: String, depoisDe paginas: Int) throws -> Bool {
        guard titular == banco.titular else { throw FalhaDaCopia.titularDaCopiaIncorreto }
        return try banco.transacao {
            var estado = try marcos()
            guard estado.paginas == paginas else { return false }
            if estado.epoca != pagina.epoch, estado.cursor != nil {
                throw FalhaDaCopia.recargaIncompleta
            }

            let destino: UUID
            if pagina.snapshot {
                destino = estado.emPreparo ?? UUID()
                estado.emPreparo = destino
            } else {
                guard estado.emPreparo == nil, let vigente = estado.vigente else {
                    throw FalhaDaCopia.recargaIncompleta
                }
                destino = vigente
            }
            let pasta = prefixo(destino)
            for mudanca in pagina.changes {
                // A versão anterior usava somente o UUID. Remova a linha antiga apenas se
                // ela for do mesmo tipo, sem tocar outro registro com o mesmo identificador.
                let legado = pasta + mudanca.entity_id
                if let dados = try banco.procurar(id: legado),
                   try decifrado(MudancaDaCopia.self, dados).type == mudanca.type {
                    try banco.apagar(id: legado)
                }
                let id = pasta + mudanca.type + "~" + mudanca.entity_id
                if mudanca.operation == "delete" {
                    try banco.apagar(id: id)
                } else {
                    try banco.gravar(gravarJson.encode(RegistroDaCopia(titular: titular, conteudo: mudanca)), id: id)
                }
            }

            if !pagina.has_more {
                if pagina.snapshot {
                    let lida = try lerTarefas(destino)
                    guard lida.ilegiveis == 0 else { throw FalhaDaCopia.cargaDanificada }
                    if let vigente = estado.vigente { try banco.apagar(prefixo: prefixo(vigente)) }
                    estado.vigente = destino
                    estado.emPreparo = nil
                }
                estado.ultimaAtualizacao = pagina.server_time
            }
            estado.cursor = pagina.cursor
            estado.epoca = pagina.epoch
            estado.paginas += 1
            try guardar(estado)
            return true
        }
    }

    private func prefixo(_ geracao: UUID) -> String { geracao.uuidString + "/" }

    private func lerTarefas(_ geracao: UUID) throws
        -> (tarefas: [MudancaDaCopia], outros: [MudancaDaCopia], ilegiveis: Int) {
        let lidos = try banco.ler(prefixo: prefixo(geracao))
        let lidas = lidos.registros.compactMap { try? decifrado(MudancaDaCopia.self, $0.dados) }
        // A cópia recebe todo tipo que o app anuncia: as tarefas saem à parte dos demais.
        return (lidas.filter { $0.type == "tarefa" }, lidas.filter { $0.type != "tarefa" },
                lidos.ilegiveis + lidos.registros.count - lidas.count)
    }

    private func decifrado<Conteudo: Codable>(_ tipo: Conteudo.Type, _ dados: Data) throws -> Conteudo {
        let registro = try lerJson.decode(RegistroDaCopia<Conteudo>.self, from: dados)
        guard registro.titular == banco.titular else { throw FalhaDaCopia.titularDaCopiaIncorreto }
        return registro.conteudo
    }

    private func guardar(_ estado: EstadoDaCopia) throws {
        let registro = RegistroDaCopia(titular: banco.titular, conteudo: estado)
        try banco.gravar(gravarJson.encode(registro), id: Self.estado)
    }
}
