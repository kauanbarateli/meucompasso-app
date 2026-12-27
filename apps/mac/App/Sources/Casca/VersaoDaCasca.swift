import AppKit
import DadosLocais
import ShellKit
import WebKit

/// A versão do app na janela. A tela do aviso é da página; quem procura e confere é o app.
extension Casca {
    /// Envio, saída ou dado que não se confere: com qualquer um, o pacote não é aberto.
    func impedimentoParaTrocar() async -> String? {
        if terminandoSaida || marcaDaSaida?.pendente() != nil {
            return "Há uma saída da conta por terminar. Termine a saída e atualize depois."
        }
        if enviando > 0 { return "Há um envio em andamento. Tente de novo em instantes." }
        if (enviosDoDrive?() ?? drive?.enviosPorTerminar ?? 0) > 0 {
            return "Há arquivos do Drive por enviar. Envie ou cancele antes de atualizar."
        }
        let legiveis = await dadosLegiveis()
        if !legiveis {
            return "Não foi possível conferir o que está guardado neste Mac. Nada foi trocado."
        }
        return nil
    }

    /// A cópia e a fila da conta deste Mac abrem. Com o Chaveiro trancado nem se sabe qual é.
    private func dadosLegiveis() async -> Bool {
        guard let copia else { return true }
        var titular = conta
        if titular == nil { titular = await entrada.contaGuardada() }
        if let titular { return copia.pendencias(de: titular) != nil }
        return await entrada.situacao().estado != .trancado
    }

    /// Depois da primeira tela: a versão nova que leu os dados apaga a anterior, e só então se
    /// procura a próxima.
    public func conferirVersao() async {
        guard let atualizacao else { return }
        if await dadosLegiveis() {
            atualizacao.concluirTroca()
        } else if let anterior = atualizacao.versaoAnterior {
            await avisarDadosNaoLidos(anterior, webView.window)
        }
        if case .nova = await atualizacao.procurar() { anunciarAtualizacao() }
    }

    /// "Procurar atualizações…", no menu.
    public func procurarAtualizacao() async {
        guard let atualizacao else { return }
        let busca = await atualizacao.procurar()
        if case .nova = busca {
            atualizacao.adiada = false
            anunciarAtualizacao()
        } else {
            await avisarSemNovidade(busca, webView.window)
        }
    }

    private func anunciarAtualizacao() {
        webView.evaluateJavaScript("window.dispatchEvent(new Event('casca:atualizacao'))", completionHandler: nil)
    }

    func atenderAAtualizacao(_ pedido: PedidoDeAtualizacao) async -> RespostaDoServico {
        if pedido == .situacao, let atualizacao, !atualizacao.procurou { await atualizacao.procurar() }
        if pedido == .adiar { atualizacao?.adiada = true }
        if pedido == .atualizar {
            guard let atualizacao else {
                return RespostaDoServico(.falha(codigo: "indisponivel", mensagem: "Não há versão nova."))
            }
            if let motivo = await atualizacao.atualizar() {
                return RespostaDoServico(.falha(codigo: "indisponivel", mensagem: motivo))
            }
        }
        let valor: [String: Any] = [
            "versao": atualizacao?.disponivel.map { $0 as Any } ?? NSNull(),
            "adiada": atualizacao?.adiada ?? false,
        ]
        guard let dados = try? JSONSerialization.data(withJSONObject: valor) else {
            return RespostaDoServico(.falha(codigo: "falha_local", mensagem: "Não foi possível conferir a versão."))
        }
        return RespostaDoServico(.dados(dados))
    }
}
