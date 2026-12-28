@testable import Casca
import DadosLocais
import Foundation
import ShellKit
import XCTest

/// O app muda de serviço num Mac que já tem dados. O pior caso é a mesma conta nos dois, como
/// quando o banco de um nasce de uma cópia do outro: a fila é escolhida pela conta.
final class TrocaDeServicoTests: XCTestCase {
    private let titular = "conta-a"
    private let local = "http://localhost:3227"
    private let publicado = "https://servico.exemplo.invalid"

    @MainActor
    func testAFilaDeUmServicoNaoApareceNoOutroEmNenhumSentido() throws {
        for (antes, depois) in [(local, publicado), (publicado, local)] {
            let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            addTeardownBlock { try? FileManager.default.removeItem(at: raiz) }
            // Um Chaveiro por nome de serviço, como o do macOS.
            var cofres: [String: CofreSinteticoDaCopia] = [:]
            func abrir(_ origem: String) throws -> (CopiaNoMac, CopiaPorTitular, SaidaEmAndamento) {
                let url = try XCTUnwrap(URL(string: origem))
                let dados = DadosDoServico(raiz: raiz, origem: url)
                let nome = dados.servicoDasChaves(para: "br.exemplo.invalid")
                let cofre = cofres[nome] ?? CofreSinteticoDaCopia()
                cofres[nome] = cofre
                let pasta = dados.pasta.appendingPathComponent("copias", isDirectory: true)
                let cliente = try XCTUnwrap(ClienteDaAPI(
                    configuracao: ConfiguracaoDoServico(
                        endereco: url, email: "ensaio@exemplo.invalid", senha: "sintetica"),
                    versoes: VersoesDoApp(app: "0.1.0", contrato: 1), sessao: .ephemeral))
                let copia = try CopiaPorTitular(
                    pasta: pasta, titular: titular,
                    chaves: ChavesDaCopia(
                        ler: cofre.ler, abrir: cofre.lerPerguntando, guardar: cofre.guardar,
                        apagar: cofre.apagar, nomes: cofre.nomes))
                let mac = CopiaNoMac(cliente: cliente, pasta: pasta, chaveiro: cofre, nomes: cofre.nomes)
                return (mac, copia, SaidaEmAndamento(pasta: dados.pasta))
            }

            let (macDeAntes, copiaDeAntes, saidaDeAntes) = try abrir(antes)
            let geracao = try copiaDeAntes.preparar()
            try geracao.abrirPendencias().gravar(Data("pendência sintética".utf8), id: "op")
            let pagina = try JSONDecoder().decode(PaginaDaCopia.self, from: Data("""
                {"contract":"sync/v1","request_id":"teste","status":"ok","server_time":"2026-03-16T14:00:00.000Z",
                 "epoch":"epoca","snapshot":true,"cursor":"diario","has_more":false,"changes":[]}
                """.utf8))
            try ArmazemDaCopia(banco: geracao.abrirCopia()).gravar(pagina, titular: titular, depoisDe: 0)
            try copiaDeAntes.publicar(geracao)
            try saidaDeAntes.anotar(titular, confirmadas: 1, apagando: false)
            XCTAssertEqual(macDeAntes.pendencias(de: titular), 1, antes)

            let (macDeDepois, copiaDeDepois, saidaDeDepois) = try abrir(depois)
            XCTAssertNil(try copiaDeDepois.abrir(), "\(antes) → \(depois): a cópia não abre no outro")
            XCTAssertEqual(macDeDepois.pendencias(de: titular), 0, "\(antes) → \(depois): nada a enviar")
            XCTAssertNil(saidaDeDepois.pendente(), "\(antes) → \(depois): a saída é do outro serviço")

            // Sair da conta no serviço novo não apaga o que ficou guardado do anterior.
            try copiaDeDepois.excluirConfirmada()
            let (macDeVolta, copiaDeVolta, saidaDeVolta) = try abrir(antes)
            XCTAssertNotNil(try copiaDeVolta.abrir(), "\(depois) → \(antes): a cópia continua legível")
            XCTAssertEqual(macDeVolta.pendencias(de: titular), 1, "\(depois) → \(antes): a fila ficou")
            XCTAssertEqual(saidaDeVolta.pendente()?.titular, titular, "\(depois) → \(antes)")
        }
    }
}
