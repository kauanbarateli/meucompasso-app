import Foundation
import ShellKit

/// A capa de um projeto ou livro durante o envio: o que o app sabe dele e o comando ainda sem
/// resposta.
@MainActor
final class CapaEmTroca {
    let tipo: DonoDaCapa.Tipo
    let dono: UUID
    var versao: Int
    var capa: UUID?
    var pendente: UUID?
    /// O objeto que o serviço já concluiu: falta só trocar a capa, sem reenviar o arquivo.
    var concluido: String?
    /// Enviado e sem resposta: repete-se o mesmo envelope, e o serviço não aplica duas vezes.
    var enviado: (dados: Data, capa: UUID?, pendente: UUID?)?

    init(_ visto: DonoDaCapa) {
        (tipo, dono, versao, capa, pendente) = (visto.tipo, visto.id, visto.versao, visto.capa, visto.pendente)
    }
}

extension DriveNoMac {
    /// Os mesmos comandos da janela do site, com a versão e os valores que a tela via.
    func mudarCapa(_ troca: CapaEmTroca, capa: UUID?, pendente: UUID?, tela: Int) async throws {
        guard troca.capa != capa || troca.pendente != pendente else { return }
        if troca.enviado == nil || troca.enviado?.capa != capa || troca.enviado?.pendente != pendente {
            func par(_ visto: UUID?, _ novo: UUID?) -> [String: Any] {
                ["seen": visto.map(idDoDrive) as Any? ?? NSNull(), "next": novo.map(idDoDrive) as Any? ?? NSNull()]
            }
            var mudancas: [String: Any] = [:]
            if troca.capa != capa { mudancas[troca.tipo.campoDaCapa] = par(troca.capa, capa) }
            if troca.pendente != pendente { mudancas[troca.tipo.campoDaPendencia] = par(troca.pendente, pendente) }
            let comando = troca.tipo == .projeto ? "alterarCapaDoProjeto" : "alterarCapaDoLivro"
            let dados = try envelope(comando, item: troca.dono, versao: troca.versao, mudancas: mudancas)
            troca.enviado = (dados, capa, pendente)
        }
        try await confirmarCapa(troca, tela: tela)
    }

    private func confirmarCapa(_ troca: CapaEmTroca, tela: Int) async throws {
        guard let enviado = troca.enviado else { return }
        do {
            let recibo = try await confirmar(enviado.dados, tela: tela)
            guard let versao = recibo.version else { throw FalhaDoDrive.integridade }
            (troca.versao, troca.capa, troca.pendente, troca.enviado) = (versao, enviado.capa, enviado.pendente, nil)
        } catch let falha as FalhaDoDrive
            where !Task.isCancelled && !["sem_internet", "sem_resposta"].contains(falha.codigo)
        {
            // Recusa definitiva: nada mudou, e este envelope não volta.
            troca.enviado = nil
            throw falha
        }
    }

    /// Cancelando: a pendência sai do projeto ou do livro, e o serviço descarta o objeto.
    func desistirDaCapa(_ troca: CapaEmTroca, tela: Int) async throws {
        // Primeiro o que ficou sem resposta, para saber o que o serviço já tem.
        do { try await confirmarCapa(troca, tela: tela) }
        catch let falha as FalhaDoDrive where !["sem_internet", "sem_resposta"].contains(falha.codigo) {}
        try await mudarCapa(troca, capa: troca.capa, pendente: nil, tela: tela)
    }
}
