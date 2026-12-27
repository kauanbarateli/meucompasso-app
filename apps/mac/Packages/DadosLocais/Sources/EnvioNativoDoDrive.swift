import AppKit

@MainActor
final class EnvioNativoDoDrive {
    enum Etapa: String {
        case aguardando, copiando, enviando, finalizando, concluida, falhou, cancelada
    }

    let id = UUID()
    let escolha: DriveNoMac.Escolha
    let pasta: UUID?
    var finalidade: String?
    var capa: CapaEmTroca?
    var miniatura: Data?
    var nome: String
    var item: UUID?
    var registro: Data?
    var exclusao: Data?
    var pedido = UUID()
    var finalizacao = UUID()
    var confirmado: DriveTransporte.Reserva?
    var etapa = Etapa.aguardando
    var bytes = 0
    var falha: FalhaDoDrive?
    var tarefa: Task<Void, Never>?
    var cancelando = false
    var vence = ContinuousClock().now + .seconds(600)
    var copia: (cota: CotaDoDrive, reserva: CotaDoDrive.Reserva, resumo: String)?

    init(escolha: DriveNoMac.Escolha, pasta: UUID?, item: UUID?, nome: String?) {
        self.escolha = escolha
        self.pasta = pasta
        self.item = item
        self.nome = nome.map { NomeDoDrive.sugerir($0, tipo: escolha.tipo) } ?? escolha.nome
    }

    var estado: [String: Any] {
        var dados: [String: Any] = ["stage": etapa.rawValue, "bytes": bytes, "total": escolha.tamanho]
        if let item { dados["object_id"] = idDoDrive(item) }
        dados["error"] = falha?.dados
        return dados
    }

    func soltarCopia() {
        if let copia { copia.cota.devolver(copia.reserva) }
        copia = nil
    }
}

extension DriveNoMac {
    func iniciar(_ envio: EnvioNativoDoDrive, tela: Int) {
        envio.etapa = .aguardando
        envio.falha = nil
        let atual = geracao
        envio.tarefa = Task {
            let inicio = relogio.now
            do {
                try await transferir(envio, tela: tela, geracao: atual)
                try conferirGeracao(atual)
                envio.etapa = .concluida
                guardarMiniaturaConcluida(envio)
                envio.soltarCopia()
                registrar("envio", "ok", desde: inicio)
            } catch {
                let falha = Self.falha(error)
                if Task.isCancelled {
                    envio.etapa = .cancelada
                    envio.soltarCopia()
                } else {
                    if ["envio_vencido", "versao_preterida"].contains(falha.codigo) {
                        envio.pedido = UUID()
                        envio.finalizacao = UUID()
                        envio.confirmado = nil
                    }
                    envio.falha = falha
                    envio.etapa = .falhou
                    envio.vence = relogio.now + .seconds(600)
                }
                registrar("envio", falha.codigo, desde: inicio)
            }
            envio.tarefa = nil
        }
    }

    private func copiar(_ envio: EnvioNativoDoDrive) async throws {
        let escolha = envio.escolha
        let cota = try await cota()
        let reserva: CotaDoDrive.Reserva
        while true {
            try Task.checkCancellation()
            do {
                reserva = try await Task.detached(priority: .utility) {
                    try cota.reservar(bytes: escolha.tamanho, paraCopiar: true)
                }.value
                break
            } catch CotaDoDrive.Recusa.aguardarVaga {
                try await Task.sleep(for: .milliseconds(350))
            }
        }
        envio.etapa = .copiando
        let copia = try await CopiaDoDrive.copiar(
            de: escolha.url, para: reserva.arquivo, tamanho: escolha.tamanho, tipo: escolha.tipo,
            identidade: escolha.identidade, conferirTipo: true, aoEncerrarSemCopia: { cota.devolver(reserva) })
        do {
            try Task.checkCancellation()
            try await Task.detached(priority: .utility) { try cota.concluirCopia(reserva) }.value
            envio.copia = (cota, reserva, copia.resumo.map { String(format: "%02x", $0) }.joined())
        } catch {
            cota.devolver(reserva)
            throw error
        }
    }

    private func transferir(_ envio: EnvioNativoDoDrive, tela: Int, geracao atual: UUID) async throws {
        if envio.copia == nil { try await copiar(envio) }
        try conferirGeracao(atual)
        guard let copia = envio.copia else { throw FalhaDoDrive.invalido }
        let tamanho = envio.escolha.tamanho
        let reserva: DriveTransporte.Reserva
        if let confirmada = envio.confirmado {
            reserva = confirmada
        } else {
            envio.etapa = .enviando
            envio.bytes = 0
            var campos: [String: Any] = [
                "operation_id": idDoDrive(envio.pedido),
                "purpose": envio.finalidade ?? (envio.escolha.tipo == .pdf ? "drive_pdf" : "drive_imagem"),
                "name": envio.escolha.nome,
                "size": tamanho,
                "sha256": copia.resumo,
            ]
            campos["object_id"] = envio.item.map(idDoDrive)
            let corpo = try JSONSerialization.data(withJSONObject: campos)
            let resposta = await cliente.arquivo(.reservar(corpo), tela: tela)
            reserva = try JSONDecoder().decode(DriveTransporte.Reserva.self, from: FalhaDoDrive.doServico(resposta))
            try conferirGeracao(atual)
            guard let item = UUID(uuidString: reserva.id), UUID(uuidString: reserva.version_id) != nil,
                envio.item == nil || envio.item == item
            else { throw FalhaDoDrive.integridade }
            if envio.item == nil && envio.finalidade == nil {
                let operacao = try envio.registro ?? envelope(
                    "registrarEnvioDoDrive", item: item, versao: nil,
                    mudancas: ["name": ["next": envio.nome], "parent_id": ["next": envio.pasta.map(idDoDrive) as Any? ?? NSNull()]])
                envio.registro = operacao
                let recibo = try await confirmar(operacao, tela: tela)
                guard let id = recibo.entity_id, let registrado = UUID(uuidString: id) else {
                    throw FalhaDoDrive.integridade
                }
                envio.item = registrado
                if registrado != item {
                    // A resposta anterior foi perdida e a nova reserva pertence a outro item.
                    envio.pedido = UUID()
                    envio.finalizacao = UUID()
                    try await transferir(envio, tela: tela, geracao: atual)
                    return
                }
            }
            try conferirGeracao(atual)
            // O serviço só conclui e entrega a capa que um projeto já aponta.
            if let capa = envio.capa, capa.concluido != reserva.id {
                try await mudarCapa(capa, capa: capa.capa, pendente: item, tela: tela)
                try conferirGeracao(atual)
            }
            try await transporte.enviar(reserva, arquivo: copia.reserva.arquivo, tamanho: tamanho) {
                [weak envio] bytes in
                Task { @MainActor in
                    guard let envio, envio.etapa == .enviando else { return }
                    envio.bytes = min(max(envio.bytes, bytes), tamanho)
                }
            }
            envio.confirmado = reserva
        }
        try conferirGeracao(atual)
        envio.bytes = tamanho
        envio.etapa = .finalizando
        if envio.capa?.concluido != reserva.id {
            let corpo = try JSONSerialization.data(withJSONObject: [
                "id": reserva.id, "version_id": reserva.version_id, "operation_id": idDoDrive(envio.finalizacao),
            ])
            _ = try FalhaDoDrive.doServico(await cliente.arquivo(.finalizar(corpo), tela: tela))
            envio.capa?.concluido = reserva.id
        }
        if let capa = envio.capa {
            try conferirGeracao(atual)
            try await mudarCapa(capa, capa: UUID(uuidString: reserva.id), pendente: nil, tela: tela)
        }
        if envio.finalidade != nil { envio.item = UUID(uuidString: reserva.id) }
    }

    func cancelar(_ id: UUID, tela: Int, geracao atual: UUID) async throws {
        guard let envio = transferencias[id], !envio.cancelando else { throw FalhaDoDrive.invalido }
        envio.cancelando = true
        defer { envio.cancelando = false }
        envio.tarefa?.cancel()
        await envio.tarefa?.value
        try conferirGeracao(atual)
        // A pessoa desistiu: o arquivo sai do disco já, mesmo que o serviço não responda.
        envio.soltarCopia()
        envio.etapa = .cancelada
        var item = envio.item
        if item == nil, let operacao = envio.registro {
            // Repete o envelope para distinguir um recibo perdido de uma recusa definitiva.
            do {
                let recibo = try await confirmar(operacao, tela: tela)
                if let id = recibo.entity_id { item = UUID(uuidString: id) }
            } catch let falha as FalhaDoDrive where
                ["nome_repetido", "pasta_cheia", "destino_invalido", "profundidade", "envio_invalido"].contains(falha.codigo)
            {}
        }
        if let item, envio.finalidade == nil {
            let exclusao: Data
            if let pronta = envio.exclusao {
                exclusao = pronta
            } else {
                guard let versao = try await versaoDoItem(item, tela: tela) else {
                    transferencias.removeValue(forKey: id)
                    return
                }
                exclusao = try envelope("excluirItemDoDrive", item: item, versao: versao, mudancas: [:])
                envio.exclusao = exclusao
            }
            try conferirGeracao(atual)
            do {
                _ = try await confirmar(exclusao, tela: tela)
            } catch let falha as FalhaDoDrive where ["conflito", "versao_antiga"].contains(falha.codigo) {
                // Uma resposta definitiva permite consultar novamente a versão na próxima tentativa.
                envio.exclusao = nil
                throw falha
            }
        }
        if let capa = envio.capa {
            try await desistirDaCapa(capa, tela: tela)
            try conferirGeracao(atual)
        }
        transferencias.removeValue(forKey: id)
    }

    struct Recibo: Decodable {
        let entity_id: String?
        let result: String
        let code: String?
        let message: String?
        let version: Int?
    }

    func confirmar(_ operacao: Data, tela: Int) async throws -> Recibo {
        let resposta = try FalhaDoDrive.doServico(await cliente.enviar(operacao, tela: tela))
        let recibo = try JSONDecoder().decode(Recibo.self, from: resposta)
        guard recibo.result == "applied" else {
            throw FalhaDoDrive(codigo: recibo.result == "conflict" ? "conflito" : (recibo.code ?? "indisponivel"),
                mensagem: recibo.message ?? FalhaDoDrive.resposta.mensagem)
        }
        return recibo
    }

    private func versaoDoItem(_ item: UUID, tela: Int) async throws -> Int? {
        struct Drive: Decodable {
            struct Item: Decodable { let id: String; let version: Int; let trash_id: String? }
            let items: [Item]
        }
        let dados = try FalhaDoDrive.doServico(await cliente.consultar("drive", tela: tela))
        let drive = try JSONDecoder().decode(Drive.self, from: dados)
        return drive.items.first { $0.id == idDoDrive(item) && $0.trash_id == nil }?.version
    }

    func envelope(_ comando: String, item: UUID, versao: Int?, mudancas: [String: Any]) throws -> Data {
        try JSONSerialization.data(withJSONObject: [
            "contract": "sync/v1", "command": comando,
            "operation_id": idDoDrive(UUID()), "entity_id": idDoDrive(item),
            "observed_version": versao as Any? ?? NSNull(), "after": NSNull(), "changes": mudancas,
            "created_at": ISO8601DateFormatter().string(from: Date()),
        ])
    }
}
