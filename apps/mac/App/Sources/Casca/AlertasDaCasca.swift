import Alertas
import DadosLocais
import Foundation
import ShellKit

/// Os alertas da conta que a janela mostra. Vão de carona na sincronização: não há ciclo próprio.
extension Casca {
    private struct Relacao: Decodable {
        struct Linha: Decodable {
            let id: String
            let tipo: String
            let item: String
            let titulo: String?
            let devido: String
        }
        let agora: String
        let proximos: [Linha]
    }

    private static func data(_ texto: String) -> Date? {
        let comFracao = ISO8601DateFormatter()
        comFracao.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return comFracao.date(from: texto) ?? ISO8601DateFormatter().date(from: texto)
    }

    /// Pedidos que chegam durante uma rodada viram mais uma, e não uma cada. `consultando` pede a
    /// relação à central; sem isso, vale a guardada.
    func acompanharAlertas(consultando: Bool) {
        guard alertas != nil else { return }
        pedidoDeAlertas = (pedidoDeAlertas ?? false) || consultando
        guard rodadaDeAlertas == nil else { return }
        rodadaDeAlertas = Task { [weak self] in
            while let consultar = self?.pedidoDeAlertas {
                self?.pedidoDeAlertas = nil
                await self?.rodarAlertas(consultando: consultar)
            }
            self?.rodadaDeAlertas = nil
        }
    }

    private func rodarAlertas(consultando: Bool) async {
        guard let alertas, alertas.ligados, let copia, let titular = conta, !terminandoSaida else { return }
        if copia.trancadaPorPrazo(de: titular) { return esquecerAlertas() }
        var recebida: Data?
        if consultando {
            let resposta = await servico.consultar("centralDeAvisos", parametros: [:], tela: tela)
            guard conta == titular, !terminandoSaida else { return }
            await observarRecusa(resposta.resultado)
            if case .dados(let lidos) = resposta.resultado {
                copia.guardarPrevistos(lidos, de: titular)
                previstosLidos = (titular, lidos)
                recebida = lidos
            }
        }
        // Sem nada lido nem guardado, o que já está agendado fica como está.
        let naMemoria = previstosLidos.flatMap { $0.titular == titular ? $0.dados : nil }
        guard let dados = recebida ?? naMemoria ?? copia.previstos(de: titular),
            let relacao = try? JSONDecoder().decode(Relacao.self, from: dados),
            let conferida = Self.data(relacao.agora)
        else { return }
        let tarefas = copia.tarefasNoMac(de: titular)
        // A cópia mais nova que a relação também diz o que foi excluído: o que não está nela.
        let copiaMaisNova = tarefas?.hora.flatMap(Self.data).map { $0 > conferida } ?? false
        let previstos = relacao.proximos.compactMap { linha -> AvisoPrevisto? in
            if linha.tipo == "tarefa", let tarefas {
                if tarefas.inativas.contains(linha.item) { return nil }
                if copiaMaisNova, !tarefas.presentes.contains(linha.item) { return nil }
            }
            return Self.data(linha.devido).map {
                AvisoPrevisto(id: linha.id, tipo: linha.tipo, item: linha.item, titulo: linha.titulo, devido: $0)
            }
        }
        await alertas.atualizar(
            previstos, conta: titular, ate: conferida.addingTimeInterval(CopiaPorTitular.prazoSemContato))
    }

    /// Saída, troca, aparelho encerrado ou prazo vencido: os alertas saem, e a relação com eles.
    func esquecerAlertas(de titular: String? = nil) {
        alertas?.cancelarTudo()
        previstosLidos = nil
        if let titular = titular ?? conta { copia?.apagarPrevistos(de: titular) }
    }

    /// A recusa que o serviço ou a cópia deram à página também vale para os alertas.
    func observarRecusa(_ resultado: ResultadoDoServico) async {
        guard case .falha(let codigo, _) = resultado else { return }
        if ["sem_contato", "conta_excluida", "conta_suspensa", "sem_sessao"].contains(codigo) {
            bloquearResumoDaBarra()
        }
        guard alertas != nil else { return }
        switch codigo {
        case "sem_contato", "conta_excluida", "conta_suspensa": esquecerAlertas()
        case "sem_sessao":
            // Também é a resposta a uma janela trocada: só vale com o acesso encerrado de fato.
            let estado = await entrada.situacao().estado
            if estado == .pausado || estado == .entrada { esquecerAlertas() }
        default: break
        }
    }

    func atenderOsAlertas(_ pedido: PedidoDeAlertas) async -> RespostaDoServico {
        guard let alertas else {
            return RespostaDoServico(
                .falha(codigo: "indisponivel", mensagem: "Este app não mostra alertas do macOS."))
        }
        switch pedido {
        case .situacao: break
        case .pedir: await alertas.pedirPermissao()
        case .ligar: alertas.ligados = true
        case .desligar: alertas.ligados = false
        case .mostrarTitulo: alertas.mostrarTitulo = true
        case .esconderTitulo: alertas.mostrarTitulo = false
        }
        if pedido == .esconderTitulo, let resumo = resumoDaBarra, let proximo = resumo.proximo {
            let semTitulo = ResumoDaBarra(titular: resumo.titular, abertas: resumo.abertas,
                concluidas: resumo.concluidas, proximo: .init(inicio: proximo.inicio, titulo: nil, copiado: proximo.copiado),
                semInternet: resumo.semInternet, tarefas: resumo.tarefas, tituloProprio: resumo.tituloProprio, proximoDaCopia: resumo.proximoDaCopia)
            resumoDaBarra = semTitulo
            aoMudarResumoDaBarra?(semTitulo)
        }
        if pedido == .mostrarTitulo || pedido == .esconderTitulo {
            webView.evaluateJavaScript("window.dispatchEvent(new Event('casca:barra'))", completionHandler: nil)
        }
        // Trocar o que o alerta mostra não pede a relação de novo.
        if pedido != .situacao {
            acompanharAlertas(consultando: pedido != .mostrarTitulo && pedido != .esconderTitulo)
        }
        let permissao = await alertas.permissao()
        let situacao: [String: Any] = [
            "permissao": permissao.rawValue, "ligados": alertas.ligados, "titulo": alertas.mostrarTitulo,
        ]
        guard let dados = try? JSONSerialization.data(withJSONObject: situacao) else {
            return RespostaDoServico(.falha(codigo: "falha_local", mensagem: "Não foi possível ler os alertas."))
        }
        return RespostaDoServico(.dados(dados))
    }

    /// Clique no alerta. O de outra conta não abre nada. O caminho é o de sempre: a pergunta pelo
    /// texto por salvar, e a página nova confere o acesso antes de mostrar.
    public func abrirAlerta(tipo: String, item: String, conta marca: String) async {
        var titular = conta
        if titular == nil { titular = await entrada.contaGuardada() }
        guard let titular, Planejamento.marcaDaConta(titular) == marca, UUID(uuidString: item) != nil
        else { return }
        switch tipo {
        case "tarefa": irPara("tarefas?tarefa=\(item)")
        case "contaapagar": irPara("financas?conta=\(item)")
        default: irPara()
        }
    }
}
