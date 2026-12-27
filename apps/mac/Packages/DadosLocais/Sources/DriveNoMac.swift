import AppKit
import OSLog
import ShellKit
import UniformTypeIdentifiers

@MainActor
package final class DriveNoMac {
    struct Escolha {
        let url: URL
        let nome: String
        let tipo: TipoDoDrive
        let tamanho: Int
        let identidade: CopiaDoDrive.Identidade
        let vence: ContinuousClock.Instant
    }

    let cliente: ClienteDaAPI
    let transporte: DriveTransporte
    private let raiz: URL
    private var cotaDaSessao: Task<CotaDoDrive, Error>?
    let relogio = ContinuousClock()
    var escolhas: [UUID: Escolha] = [:]
    var transferencias: [UUID: EnvioNativoDoDrive] = [:]
    var imagemEscolhida: (id: UUID, imagem: ImagemParaRecorte)?
    var versaoDaImagem = UUID()
    var miniaturasConcluidas: [UUID: (objeto: UUID, dados: Data)] = [:]
    var prazosDeMiniaturas: [UUID: Task<Void, Never>] = [:]
    var prazoDaImagem: Task<Void, Never>?
    private var consultas: [ContinuousClock.Instant] = []
    private var painelEmUso = false
    private var painel: NSSavePanel?
    private var gesto: (janela: Int, instante: ContinuousClock.Instant)?
    private var monitor: Any?
    private var abrir: Task<Void, Error>?
    private(set) var geracao = UUID()
    let registro = Logger(subsystem: "Drive", category: "Transferencias")

    package init?(cliente: ClienteDaAPI, origem: String, bucket: String, raiz: URL) {
        guard let destino = DestinoDoDrive(origem: origem, bucket: bucket) else { return nil }
        self.cliente = cliente
        self.transporte = DriveTransporte(destino: destino)
        self.raiz = raiz
        monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown, .keyDown]) {
            [weak self] evento in
            if NSApp.isActive, let janela = evento.window, janela.isKeyWindow, !evento.ehRepeticao {
                self?.anotarGesto(na: janela.windowNumber)
            }
            return evento
        }
    }

    private func anotarGesto(na janela: Int) {
        if !painelEmUso { gesto = (janela, relogio.now) }
    }

    /// Arquivos escolhidos que o serviço ainda não recebeu, os que falharam inclusive: a saída os
    /// conta com o que falta enviar.
    package var enviosPorTerminar: Int {
        transferencias.values.count { $0.etapa != .concluida && $0.etapa != .cancelada }
    }

    package func invalidar() {
        geracao = UUID()
        gesto = nil
        consultas.removeAll()
        painel?.cancel(nil)
        abrir?.cancel()
        escolhas.removeAll()
        descartarImagem()
        prazosDeMiniaturas.values.forEach { $0.cancel() }
        prazosDeMiniaturas.removeAll()
        miniaturasConcluidas.removeAll()
        for envio in transferencias.values {
            if let tarefa = envio.tarefa { tarefa.cancel() }
            else { envio.soltarCopia() }
        }
        transferencias.removeAll()
    }

    package func encerrar() {
        invalidar()
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
    }

    package func responder(_ pedido: PedidoDoDrive, tela: Int, janela: NSWindow?) async -> RespostaDoServico {
        let atual = geracao
        let inicio = relogio.now
        do {
            let valor: Any
            expirar()
            switch pedido {
            case .lerImagem(let id):
                valor = try await lerMiniatura(id, tela: tela, geracao: atual)
            case .escolherImagem:
                valor = try await escolherImagem(janela: janela, geracao: atual)
            case .descartarImagem(let id):
                if imagemEscolhida?.id == id { descartarImagem() }
                valor = NSNull()
            case .recortarImagem(let selecao, let x, let y, let largura, let altura, let finalidade, let projeto):
                valor = try await recortarImagem(selecao, x: x, y: y, largura: largura, altura: altura,
                    finalidade: finalidade, projeto: projeto, tela: tela, geracao: atual)
            case .escolher(let varios):
                valor = try await escolher(varios: varios, janela: janela, geracao: atual)
            case .iniciar(let selecao, let pasta, let item, let nome):
                guard transferencias.count < 40, let escolha = escolhas.removeValue(forKey: selecao)
                else { throw FalhaDoDrive.invalido }
                let envio = EnvioNativoDoDrive(escolha: escolha, pasta: pasta, item: item, nome: nome)
                transferencias[envio.id] = envio
                iniciar(envio, tela: tela)
                valor = idDoDrive(envio.id)
            case .repetir(let id, let nome):
                guard let envio = transferencias[id], envio.etapa == .falhou, !envio.cancelando
                else { throw FalhaDoDrive.invalido }
                if let nome {
                    guard envio.falha?.codigo == "nome_repetido", envio.item == nil else { throw FalhaDoDrive.invalido }
                    envio.registro = nil
                    envio.nome = NomeDoDrive.sugerir(nome, tipo: envio.escolha.tipo)
                }
                iniciar(envio, tela: tela)
                valor = idDoDrive(id)
            case .estado(let id):
                consultas.removeAll { inicio - $0 >= .seconds(1) }
                guard consultas.count < 4 else {
                    throw FalhaDoDrive(codigo: "aguarde", mensagem: "Aguarde um instante.")
                }
                consultas.append(inicio)
                guard let envio = transferencias[id] else { throw FalhaDoDrive.invalido }
                valor = envio.estado
                if envio.etapa == .concluida { transferencias.removeValue(forKey: id) }
            case .cancelar(let id):
                try await cancelar(id, tela: tela, geracao: atual)
                valor = NSNull()
            case .abrir(let id):
                try ocuparPainel(janela)
                defer { liberarPainel() }
                let tarefa = Task { try await abrirArquivo(id, tela: tela, janela: janela, geracao: atual) }
                abrir = tarefa
                defer { abrir = nil }
                try await withTaskCancellationHandler {
                    try await tarefa.value
                } onCancel: {
                    tarefa.cancel()
                }
                valor = NSNull()
            }
            guard atual == geracao else { throw FalhaDoDrive.invalido }
            let dados = try JSONSerialization.data(withJSONObject: valor, options: [.fragmentsAllowed])
            return RespostaDoServico(.dados(dados))
        } catch {
            let falha = Self.falha(error)
            registrar("pedido", falha.codigo, desde: inicio)
            return RespostaDoServico(.falha(codigo: falha.codigo, mensagem: falha.mensagem))
        }
    }

    /// Saindo da conta: o que uma execução interrompida deixou em disco também vai.
    package func recolherSobras() {
        do { try PastaTemporariaDoDrive.recolher(raiz) }
        catch { PastaTemporariaDoDrive.registrar("pasta_nao_limpa") }
    }

    func cota() async throws -> CotaDoDrive {
        if let cotaDaSessao { return try await cotaDaSessao.value }
        let raiz = self.raiz
        let tarefa = Task.detached(priority: .utility) {
            try CotaDoDrive(pasta: PastaTemporariaDoDrive(raiz: raiz))
        }
        cotaDaSessao = tarefa
        do { return try await tarefa.value }
        catch {
            cotaDaSessao = nil
            throw error
        }
    }

    func conferirGeracao(_ atual: UUID) throws {
        try Task.checkCancellation()
        guard geracao == atual else { throw FalhaDoDrive.invalido }
    }

    private func expirar() {
        let agora = relogio.now
        escolhas = escolhas.filter { $0.value.vence > agora }
        for (id, envio) in transferencias where envio.vence <= agora && envio.tarefa == nil {
            envio.soltarCopia()
            transferencias.removeValue(forKey: id)
        }
    }

    private func ocuparPainel(_ janela: NSWindow?) throws {
        guard !painelEmUso, NSApp.isActive, let janela, janela.isKeyWindow,
            let gesto, gesto.janela == janela.windowNumber, relogio.now - gesto.instante <= .seconds(1)
        else { throw FalhaDoDrive.painel }
        self.gesto = nil
        painelEmUso = true
    }

    private func liberarPainel() {
        painel = nil
        painelEmUso = false
    }

    func escolher(varios: Bool, janela: NSWindow?, geracao atual: UUID, somenteImagens: Bool = false) async throws -> [[String: Any]] {
        try ocuparPainel(janela)
        defer { liberarPainel() }
        guard let janela else { throw FalhaDoDrive.painel }
        let painel = NSOpenPanel()
        painel.canChooseFiles = true
        painel.canChooseDirectories = false
        painel.treatsFilePackagesAsDirectories = false
        painel.allowsMultipleSelection = varios
        painel.resolvesAliases = true
        painel.allowedContentTypes = somenteImagens ? [.jpeg, .png] : [.pdf, .jpeg, .png]
        self.painel = painel
        guard await painel.beginSheetModal(for: janela) == .OK, geracao == atual else { return [] }
        try CotaDoDrive.conferirSelecao(painel.urls.count)
        guard escolhas.count + painel.urls.count <= 40 else { throw FalhaDoDrive.escolha }

        let novas: [Escolha] = try painel.urls.map { url in
            let identidade = try CopiaDoDrive.identificar(url)
            let metadados = try url.resourceValues(forKeys: [.contentTypeKey, .isRegularFileKey, .isPackageKey])
            guard metadados.isRegularFile == true, metadados.isPackage != true,
                let tipo = TipoDoDrive.para(metadados.contentType),
                (1...tipo.limiteDeBytes).contains(identidade.tamanho)
            else { throw FalhaDoDrive.escolha }
            return Escolha(url: url, nome: NomeDoDrive.sugerir(url.lastPathComponent, tipo: tipo),
                tipo: tipo, tamanho: identidade.tamanho, identidade: identidade, vence: relogio.now + .seconds(600))
        }
        return novas.map { escolha in
            let id = UUID()
            escolhas[id] = escolha
            return ["id": idDoDrive(id), "name": escolha.nome, "type": escolha.tipo.rawValue, "size": escolha.tamanho]
        }
    }

    private func abrirArquivo(_ id: UUID, tela: Int, janela: NSWindow?, geracao atual: UUID) async throws {
        let sugerido = try await leitura(id, tela: tela)
        guard let janela, janela.isKeyWindow, NSApp.isActive, geracao == atual else { throw FalhaDoDrive.painel }
        let painel = NSSavePanel()
        painel.nameFieldStringValue = NomeDoDrive.sugerir(sugerido.name, tipo: sugerido.type)
        painel.allowedContentTypes = [sugerido.type.tipoDoSistema]
        painel.allowsOtherFileTypes = false
        painel.isExtensionHidden = false
        painel.canSelectHiddenExtension = false
        self.painel = painel
        guard await painel.beginSheetModal(for: janela) == .OK, let destino = painel.url else { return }
        guard geracao == atual, NomeDoDrive.aceita(destino.lastPathComponent, tipo: sugerido.type)
        else { throw FalhaDoDrive.invalido }

        let escolha = try QuarentenaDoDrive.guardarDestino(destino)
        let cota = try await cota()
        let reserva = try await Task.detached {
            try cota.reservar(bytes: sugerido.size, paraCopiar: false)
        }.value
        defer { cota.devolver(reserva) }
        try conferirGeracao(atual)
        let fresco = try await leitura(id, tela: tela)
        guard fresco.mesmoArquivo(sugerido), geracao == atual else { throw FalhaDoDrive.mudou }
        try await transporte.baixar(fresco, para: reserva.arquivo)
        try Task.checkCancellation()
        guard geracao == atual else { throw FalhaDoDrive.invalido }
        try await QuarentenaDoDrive.salvarForaDaLinhaPrincipal {
            try QuarentenaDoDrive.salvar(reserva.arquivo, em: destino, substituir: escolha.existe, escolha: escolha)
        }
    }

    func leitura(_ id: UUID, tela: Int) async throws -> DriveTransporte.Leitura {
        let resposta = await cliente.arquivo(.abrir(id), tela: tela)
        let dados = try FalhaDoDrive.doServico(resposta)
        let leitura = try JSONDecoder().decode(DriveTransporte.Leitura.self, from: dados)
        guard leitura.id == idDoDrive(id), (1...TipoDoDrive.limiteDoArquivoGuardado).contains(leitura.size)
        else { throw FalhaDoDrive.integridade }
        return leitura
    }

    func registrar(_ etapa: String, _ codigo: String, desde inicio: ContinuousClock.Instant) {
        let duracao = (relogio.now - inicio).components
        let ms = duracao.seconds * 1000 + duracao.attoseconds / 1_000_000_000_000_000
        registro.notice("drive etapa=\(etapa, privacy: .public) codigo=\(codigo, privacy: .public) duracao_ms=\(ms) contagem=1")
    }

    static func falha(_ erro: Error) -> FalhaDoDrive {
        if let falha = erro as? FalhaDoDrive { return falha }
        if let falha = erro as? CopiaDoDrive.Recusa {
            switch falha {
            case .arquivoAlterado, .selecao: return .mudou
            case .tamanho, .tipo: return .escolha
            case .prazo:
                return FalhaDoDrive(codigo: "copia_sem_resposta",
                    mensagem: "O disco demorou a responder. A vaga fica ocupada até o disco responder.")
            case .gravacao: return .disco
            default: return .resposta
            }
        }
        if let erro = erro as? QuarentenaDoDrive.Recusa {
            switch erro {
            case .disco: return .disco
            case .volumeIncompativel:
                return FalhaDoDrive(codigo: "outro_disco",
                    mensagem: "Este disco não permite guardar o arquivo com segurança. Escolha outro disco.")
            case .restauracao:
                return FalhaDoDrive(codigo: "restauracao_pendente",
                    mensagem: "Não foi possível concluir a troca. O arquivo anterior está na cópia de recuperação.")
            default: return .quarentena
            }
        }
        if let cota = erro as? CotaDoDrive.Recusa {
            switch cota {
            case .selecao, .tamanho: return .escolha
            case .aguardarVaga:
                return FalhaDoDrive(codigo: "aguarde", mensagem: "Aguarde uma vaga para continuar.")
            case .disco: return .disco
            case .temporario: return .resposta
            }
        }
        if erro is DestinoDoDrive.Recusa { return .indisponivel }
        if let erro = erro as? URLError, [.notConnectedToInternet, .networkConnectionLost].contains(erro.code) {
            return FalhaDoDrive(codigo: "sem_internet", mensagem: "Sem internet. Confira a conexão e tente de novo.")
        }
        return .resposta
    }
}

private extension NSEvent {
    var ehRepeticao: Bool { type == .keyDown && isARepeat }
}

private extension TipoDoDrive {
    static func para(_ tipo: UTType?) -> Self? {
        switch tipo {
        case .pdf: .pdf
        case .jpeg: .jpeg
        case .png: .png
        default: nil
        }
    }

    var tipoDoSistema: UTType {
        switch self {
        case .pdf: .pdf
        case .jpeg: .jpeg
        case .png: .png
        case .zip, .binario: .data
        }
    }
}
