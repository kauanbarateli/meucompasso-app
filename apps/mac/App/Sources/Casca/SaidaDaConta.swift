import AppKit
import ShellKit
import WebKit

/// Sair da conta neste Mac. A tela é da página; quem conta o que falta enviar e quem apaga é o app.
extension Casca {
    /// "Sair da conta…", no menu. Sem a página assumir no prazo, quem confirma é uma pergunta do Mac.
    public func pedirSaida() {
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

    /// Falso: algo ficou, e a pessoa precisa saber.
    private func sair(_ titular: String?) async -> Bool {
        do {
            // O acesso sai primeiro: sem ele, nada é lido nem enviado enquanto o resto sai.
            try await entrada.sair()
            if let titular { try await copia?.apagar(de: titular) }
        } catch {
            registrarFalhaDaSaida()
            return false
        }
        drive?.invalidar()
        conta = nil
        descartarAPagina()
        return true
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
