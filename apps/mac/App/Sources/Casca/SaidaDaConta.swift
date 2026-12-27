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

    /// Sem conta ou sem cópia, não há o que enviar. Nulo: há cópia e não deu para contar.
    private func pendencias(de titular: String?) -> Int? {
        guard let titular, let copia else { return 0 }
        return copia.pendencias(de: titular)
    }

    func confirmarSaidaNoMac() async {
        let titular = await contaDaSaida()
        guard titular != nil, await confirmarSaida(pendencias(de: titular), webView.window) else { return }
        _ = await sair(titular)
    }

    /// Falso: nada terminou, e a pessoa precisa saber.
    private func sair(_ titular: String?) async -> Bool {
        do { try marcaDaSaida?.anotar(titular) }
        catch {
            registrarFalhaDaSaida()
            return false
        }
        let fim = await terminarSaida(titular, retomando: false)
        guard fim != .incompleta else { return false }
        conta = nil
        descartarAPagina()
        if fim == .comOAparelhoNaLista { await avisarAparelhoNaLista(webView.window) }
        return true
    }

    public var temSaidaPorTerminar: Bool { marcaDaSaida?.pendente() != nil }

    /// Antes da primeira tela: termina a saída que um fechamento interrompeu. Falso: o app está
    /// encerrando, e nada deve ser aberto.
    public func retomarSaida() async -> Bool {
        guard let pendente = marcaDaSaida?.pendente() else { return true }
        terminandoSaida = true
        let fim = await terminarSaida(pendente.titular, retomando: true)
        guard fim != .incompleta else { return false }
        terminandoSaida = false
        if fim == .comOAparelhoNaLista { await avisarAparelhoNaLista(webView.window) }
        return true
    }

    private enum FimDaSaida { case incompleta, completa, comOAparelhoNaLista }

    /// Tudo o que é da conta: o acesso, a cópia com as chaves e a fila, as sobras do Drive, o que a
    /// janela guardou e a marca, por último. Cada passo pode ser repetido.
    private func terminarSaida(_ titular: String?, retomando: Bool) async -> FimDaSaida {
        var (semAcesso, naLista) = (false, false)
        while true {
            // Antes de o acesso sair: é com ele que o serviço encerra este aparelho, e só ele.
            if !(await entrada.encerrarNoServico()) { naLista = true }
            do {
                // O acesso sai primeiro: sem ele, nada é lido nem enviado enquanto o resto sai.
                try await entrada.sair()
                semAcesso = true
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
                if !semAcesso, !retomando {
                    try? marcaDaSaida?.concluir()
                    return .incompleta
                }
                guard await avisarSaidaIncompleta(webView.window) else {
                    encerrarOApp()
                    return .incompleta
                }
            }
        }
    }

    func atenderASaida(_ pedido: PedidoDeSaida) async -> RespostaDoServico {
        let titular = await contaDaSaida()
        let atuais = pendencias(de: titular)
        switch pedido {
        case .situacao:
            return Self.respostaDaSaida(atuais, saiu: false)
        case .sair(let vistas):
            // O que apareceu depois da escolha não foi confirmado por ninguém.
            if let vistas, atuais.map({ $0 > vistas }) ?? true {
                return Self.respostaDaSaida(atuais, saiu: false)
            }
            guard await sair(titular) else {
                return RespostaDoServico(
                    .falha(codigo: "falha_local", mensagem: "Não foi possível sair. Tente de novo."))
            }
            return Self.respostaDaSaida(0, saiu: true)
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
