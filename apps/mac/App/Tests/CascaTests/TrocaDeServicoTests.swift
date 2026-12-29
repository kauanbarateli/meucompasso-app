@testable import Casca
import Acesso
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

    /// No Chaveiro de verdade: um item que outro programa criou não abre calado, como o que a
    /// compilação anterior do app deixa. O app publicado não pode dar com ele.
    func testOPublicadoNaoAchaOAcessoTrancadoDoOutro() async throws {
        let identificador = "br.organizacaopessoal.mac.testes-swift.\(UUID().uuidString)"
        let raiz = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let anterior = "\(identificador).sessao"
        for item in ["sessao", "instalacao"] {
            XCTAssertEqual(
                try Self.security("add-generic-password", "-s", anterior, "-a", item, "-w", "sintetico"), 0)
        }
        let doNovo = DadosDoServico(raiz: raiz, origem: URL(string: publicado))
            .servicoDoAcesso(para: identificador)
        addTeardownBlock {
            for item in ["sessao", "instalacao"] {
                _ = try? Self.security("delete-generic-password", "-s", anterior, "-a", item)
            }
            try? Chaveiro(servico: doNovo).apagar("instalacao")
        }

        func abrir(_ origem: String) async throws -> (SituacaoDoAcesso, String) {
            let url = try XCTUnwrap(URL(string: origem))
            let nome = DadosDoServico(raiz: raiz, origem: url).servicoDoAcesso(para: identificador)
            let acesso = Acesso(
                origem: url, aparelho: Aparelho(nome: "Mac de ensaio", versao: "0.1.0"),
                cofre: Chaveiro(servico: nome), abrir: { _ in })
            return (await acesso.situacao(), nome)
        }
        let (doLocal, nomeDoLocal) = try await abrir(local)
        XCTAssertEqual(nomeDoLocal, anterior, "o serviço deste Mac mantém o nome de sempre")
        XCTAssertEqual(doLocal, SituacaoDoAcesso(.trancado), "a premissa: o item não abre calado")

        let (situacao, nome) = try await abrir(publicado)
        XCTAssertEqual(situacao, SituacaoDoAcesso(.entrada), "a primeira tela do publicado é a de entrar")
        // O número do aparelho nasce no item novo, e o acesso do local continua guardado.
        try Chaveiro(servico: nome).guardar(Data("sintetico".utf8), em: "instalacao")
        XCTAssertEqual(try Chaveiro(servico: nome).ler("instalacao"), Data("sintetico".utf8))
        XCTAssertEqual(try Self.security("find-generic-password", "-s", anterior, "-a", "sessao"), 0)
    }

    private nonisolated static func security(_ argumentos: String...) throws -> Int32 {
        let processo = Process()
        processo.executableURL = URL(fileURLWithPath: "/usr/bin/security")
        processo.arguments = argumentos
        processo.standardOutput = FileHandle.nullDevice
        processo.standardError = FileHandle.nullDevice
        try processo.run()
        processo.waitUntilExit()
        return processo.terminationStatus
    }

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
