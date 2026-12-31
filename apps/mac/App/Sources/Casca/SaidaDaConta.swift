import AppKit
import DadosLocais
import ShellKit
import WebKit

/// Sair da conta neste Mac. A tela é da página; quem conta o que falta enviar e quem apaga é o app.
extension Casca {
    /// "Sair da conta…", no menu. Sem a página assumir no prazo, quem confirma é uma pergunta do Mac.
    public func pedirSaida() {
        guard !terminandoSaida else { return }
        final class Vez { var usada = false }
        let vez = Vez()
        let seguir: @MainActor (Bool) -> Void = { [weak self] daPagina in
            guard !vez.usada else { return }
            vez.usada = true
            if !daPagina { Task { await self?.confirmarSaidaNoMac() } }
        }
        let prazo = Timer(timeInterval: Self.prazoDaPagina, repeats: false) { _ in
            MainActor.assumeIsolated { seguir(false) }
        }
        RunLoop.main.add(prazo, forMode: .common)
        webView.callAsyncJavaScript(
            "return window.dispatchEvent(new Event('casca:sair', { cancelable: true }));",
            arguments: [:], in: nil, in: .page
        ) { resposta in
            prazo.invalidate()
            seguir((try? resposta.get()) as? Bool == false)
        }
    }

    private func contaDaSaida() async -> String? {
        if let conta { return conta }
        return await entrada.contaGuardada()
    }

    /// As mudanças da cópia e os envios do Drive. Nulo: há cópia e não deu para contar.
    private func pendencias(de titular: String?) -> Int? {
        let arquivos = enviosDoDrive?() ?? drive?.enviosPorTerminar ?? 0
        guard let titular, let copia else { return arquivos }
        return copia.pendencias(de: titular).map { $0 + arquivos }
    }

    func confirmarSaidaNoMac() async {
        guard !terminandoSaida else { return }
        guard let titular = await contaDaSaida() else {
            let trancado = await entrada.situacao().estado == .trancado
            await avisarSemSaida(trancado ? .acessoTrancado : .semConta, webView.window)
            return
        }
        // Mudado o número enquanto saía, a pergunta volta com o novo.
        while true {
            let vistas = pendencias(de: titular)
            guard await confirmarSaida(vistas, webView.window) else { return }
            switch await sair(titular, vistas: vistas) {
            case .mudou: continue
            case .nada: return await avisarSemSaida(.falhou, webView.window)
            default: return
            }
        }
    }

    /// A tela fica presa do começo ao fim: sem navegar e sem criar mudança nova.
    private func sair(_ titular: String?, vistas: Int?) async -> FimDaSaida {
        terminandoSaida = true
        // Trocada a conta, a janela ainda mostra a anterior por um instante: sair ali apagaria uma e
        // encerraria o acesso da outra. A janela passa à conta atual, e nada sai.
        if let titular, let guardada = await entrada.contaGuardada(), guardada != titular {
            terminandoSaida = false
            seguir(guardada, de: webView)
            await avisarSemSaida(.contaMudou, webView.window)
            return .outraConta
        }
        let fim = await terminarSaida(titular, confirmado: Confirmado(pendencias: vistas))
        // Encerrando o app, nada volta a abrir.
        if fim == .encerrando { return fim }
        terminandoSaida = false
        guard fim == .completa || fim == .comOAparelhoNaLista else {
            // A saída não aconteceu: os alertas tirados no começo dela voltam.
            acompanharAlertas(consultando: true)
            return fim
        }
        conta = nil
        descartarAPagina()
        if fim == .comOAparelhoNaLista { await avisarAparelhoNaLista(webView.window) }
        return fim
    }

    public var temSaidaPorTerminar: Bool { marcaDaSaida?.pendente() != nil }

    /// Antes da primeira tela: retoma a saída que ficou anotada. Falso: o app está encerrando, e
    /// nada deve ser aberto.
    public func retomarSaida() async -> Bool {
        guard let pendente = marcaDaSaida?.pendente() else { return true }
        terminandoSaida = true
        let fim: FimDaSaida
        if pendente.apagando {
            fim = await terminarSaida(pendente.titular, confirmado: nil)
        } else {
            fim = await confirmarDeNovo(pendente)
        }
        guard fim != .encerrando else { return false }
        terminandoSaida = false
        switch fim {
        case .completa: break
        case .comOAparelhoNaLista: await avisarAparelhoNaLista(webView.window)
        // Desistida a saída, a marca sai: nada fica autorizado para outra abertura.
        case .mudou: largarAMarca()
        case .outraConta:
            largarAMarca()
            await avisarSemSaida(.contaMudou, webView.window)
        case .nada, .encerrando:
            largarAMarca()
            await avisarSemSaida(.falhou, webView.window)
        }
        return true
    }

    /// O acesso não chegou a sair, e o app pode ter sido usado desde a confirmação.
    private func confirmarDeNovo(_ pendente: SaidaEmAndamento.Pendente) async -> FimDaSaida {
        let titular = pendente.titular
        let guardada = await entrada.contaGuardada()
        if let guardada, guardada != titular { return .outraConta }
        // Sem ler o acesso, não se sabe de quem ele é.
        if guardada == nil, await entrada.situacao().estado == .trancado {
            await avisarSemSaida(.acessoTrancado, webView.window)
            return .mudou
        }
        var confirmadas = pendente.confirmadas
        while true {
            let atuais = pendencias(de: titular)
            if atuais != confirmadas {
                guard await confirmarSaida(atuais, webView.window) else { return .mudou }
                confirmadas = atuais
            }
            let fim = await terminarSaida(titular, confirmado: Confirmado(pendencias: confirmadas))
            if fim != .mudou { return fim }
        }
    }

    private func largarAMarca() {
        do { try marcaDaSaida?.concluir() }
        catch { registrarSaidaQueFicouAnotada() }
    }

    private enum FimDaSaida {
        /// Nada saiu, e a pessoa continua na conta.
        case nada
        /// O acesso guardado já não é o da conta que a janela mostra: nada saiu.
        case outraConta
        /// O número já não é o que a pessoa confirmou: nada saiu.
        case mudou
        /// Ficou pela metade e o app está encerrando.
        case encerrando
        case completa, comOAparelhoNaLista
    }

    /// O número que a pessoa viu e confirmou; nulo, ela viu que não deu para contar.
    private struct Confirmado { let pendencias: Int? }

    /// Tudo o que é da conta: o acesso, a cópia com as chaves e a fila, as sobras do Drive, o que a
    /// janela guardou e a marca, por último. Cada passo pode ser repetido. Sem `confirmado`, é a
    /// retomada de uma limpeza em que o acesso já tinha saído.
    private func terminarSaida(_ titular: String?, confirmado: Confirmado?) async -> FimDaSaida {
        var (semAcesso, naLista) = (confirmado == nil, false)
        /// Vale até o primeiro apagar.
        func mudou() -> Bool {
            guard let confirmado, !semAcesso else { return false }
            return pendencias(de: titular) != confirmado.pendencias
        }
        // Antes de qualquer outra coisa: daqui em diante nenhum alerta desta conta toca. A relação
        // guardada sai com a cópia, adiante.
        alertas?.cancelarTudo()
        while true {
            if mudou() { return .mudou }
            // Antes de o acesso sair: é com ele que o serviço encerra este aparelho, e só ele.
            if !(await entrada.encerrarNoServico()) { naLista = true }
            // O serviço pode ter demorado: conta de novo, na hora de apagar.
            if mudou() { return .mudou }
            do {
                // Anotada só aqui: fechado o app durante a espera, nada se apaga na volta.
                if let confirmado {
                    try marcaDaSaida?.anotar(titular, confirmadas: confirmado.pendencias, apagando: semAcesso)
                }
                // O acesso sai primeiro: sem ele, nada é lido nem enviado enquanto o resto sai.
                try await entrada.sair()
                semAcesso = true
                try marcaDaSaida?.anotar(titular, confirmadas: confirmado?.pendencias, apagando: true)
                if let titular { try await copia?.apagar(de: titular) }
                drive?.invalidar()
                drive?.recolherSobras()
                await dados.removeData(
                    ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
                try marcaDaSaida?.concluir()
                return naLista ? .comOAparelhoNaLista : .completa
            } catch {
                registrarFalhaDaSaida()
                // Nada saiu ainda: a escolha não fica valendo para depois, quando pode haver
                // mudança que a pessoa não viu.
                if !semAcesso {
                    largarAMarca()
                    return .nada
                }
                guard await avisarSaidaIncompleta(webView.window) else {
                    encerrarOApp()
                    return .encerrando
                }
            }
        }
    }

    func atenderASaida(_ pedido: PedidoDeSaida) async -> RespostaDoServico {
        let falhou = RespostaDoServico(
            .falha(codigo: "falha_local", mensagem: "Não foi possível sair. Tente de novo."))
        let titular = await contaDaSaida()
        switch pedido {
        case .situacao:
            return Self.respostaDaSaida(pendencias(de: titular), saiu: false)
        case .sair(let vistas):
            guard !terminandoSaida else { return falhou }
            // O que mudou depois da escolha não foi confirmado por ninguém.
            switch await sair(titular, vistas: vistas) {
            case .mudou: return Self.respostaDaSaida(pendencias(de: titular), saiu: false)
            case .nada, .outraConta, .encerrando: return falhou
            case .completa, .comOAparelhoNaLista: return Self.respostaDaSaida(0, saiu: true)
            }
        }
    }

    /// Com a saída em andamento, nada que crie ou envie mudança é atendido.
    func recusaDuranteASaida(_ pedido: PedidoDaPonte) -> RespostaDoServico? {
        guard terminandoSaida else { return nil }
        switch pedido {
        case .copia, .drive, .enviar, .privada, .preverExtrato, .entrar, .abrirDriveGoogle, .abrirAgendaGoogle,
             .abrirCriacaoDeConta, .abrirConfirmacaoDeEmail, .abrirConexoes,
             .entrarComSenha, .criarConta, .recuperarSenha, .conectarPorChave, .abrirDocumento,
             .saida(.sair), .atualizacao(.atualizar):
            return RespostaDoServico(
                .falha(codigo: "indisponivel", mensagem: "O app está saindo da conta."))
        default: return nil
        }
    }

    private static func respostaDaSaida(_ pendencias: Int?, saiu: Bool) -> RespostaDoServico {
        let valor: [String: Any] = ["pendencias": pendencias.map { $0 as Any } ?? NSNull(), "saiu": saiu]
        guard let dados = try? JSONSerialization.data(withJSONObject: valor) else {
            return RespostaDoServico(.falha(codigo: "falha_local", mensagem: "Não foi possível sair."))
        }
        return RespostaDoServico(.dados(dados))
    }
}
