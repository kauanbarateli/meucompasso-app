import Foundation
import ShellKit
import XCTest

/// Os mesmos arquivos que os testes em TypeScript leem.
final class PonteTests: XCTestCase {
    func testAbrirDriveGoogleNaoAceitaEnderecoDaPagina() {
        XCTAssertEqual(try? Ponte.ler(["contract": "ponte-mac/v1", "type": "abrirDriveGoogle"]).get(), .abrirDriveGoogle)
        XCTAssertEqual(Ponte.ler(["contract": "ponte-mac/v1", "type": "abrirDriveGoogle", "url": "https://exemplo.invalid"]), .failure(.campoInvalido))
        XCTAssertEqual(try? Ponte.ler(["contract": "ponte-mac/v1", "type": "abrirAgendaGoogle"]).get(), .abrirAgendaGoogle)
        XCTAssertEqual(Ponte.ler(["contract": "ponte-mac/v1", "type": "abrirAgendaGoogle", "url": "https://exemplo.invalid"]), .failure(.campoInvalido))
        XCTAssertEqual(try? Ponte.ler(["contract": "ponte-mac/v1", "type": "abrirCriacaoDeConta"]).get(), .abrirCriacaoDeConta)
        XCTAssertEqual(Ponte.ler(["contract": "ponte-mac/v1", "type": "abrirCriacaoDeConta", "url": "https://exemplo.invalid"]), .failure(.campoInvalido))
        XCTAssertEqual(try? Ponte.ler(["contract": "ponte-mac/v1", "type": "abrirConfirmacaoDeEmail"]).get(), .abrirConfirmacaoDeEmail)
        XCTAssertEqual(Ponte.ler(["contract": "ponte-mac/v1", "type": "abrirConfirmacaoDeEmail", "url": "https://exemplo.invalid"]), .failure(.campoInvalido))
        XCTAssertEqual(try? Ponte.ler(["contract": "ponte-mac/v1", "type": "abrirConexoes"]).get(), .abrirConexoes)
        XCTAssertEqual(Ponte.ler(["contract": "ponte-mac/v1", "type": "abrirConexoes", "url": "https://exemplo.invalid"]), .failure(.campoInvalido))
    }

    func testOLoteRecusaAConsultaDoCofre() {
        XCTAssertEqual(
            Ponte.ler([
                "contract": "ponte-mac/v1", "type": "consultarLote",
                "queries": [["name": "tarefasDeHoje"], ["name": "situacaoDoCofre"]],
            ]),
            .failure(.campoInvalido))
    }

    func testOLoteRecusaALeituraDaAgendaDeFora() {
        XCTAssertEqual(Ponte.ler([
            "contract": "ponte-mac/v1", "type": "consultarLote",
            "queries": [["name": "leituraAgendaGoogle", "params": [
                "evento": "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a31", "alcance": "este",
            ]]],
        ]), .failure(.campoInvalido))
    }

    func testOLoteRecusaAEstimativaEOsAssistentesDoClickUp() {
        let id = "019a1b2c-3d4e-7000-8000-000000000001"
        func ler(_ uma: [String: Any]) -> Result<PedidoDaPonte, RecusaDaPonte> {
            Ponte.ler(["contract": "ponte-mac/v1", "type": "consultarLote", "queries": [uma]])
        }
        for nome in ["resumoDaReuniao", "sugestoesDaReuniao"] {
            XCTAssertEqual(ler(["name": nome, "params": ["id": id, "estimate": "1"]]), .failure(.campoInvalido))
        }
        for nome in ["configuracaoCriacaoClickUp", "pessoasComentarioClickUp"] {
            XCTAssertEqual(ler(["name": nome]), .failure(.campoInvalido))
        }
    }

    func testAceitaTodosOsExemplosDePedido() throws {
        let exemplos = try arquivosDoContrato().filter {
            $0.lastPathComponent.hasPrefix("pedido.") && $0.lastPathComponent.hasSuffix(".exemplo.json")
        }
        XCTAssertFalse(exemplos.isEmpty)
        for exemplo in exemplos {
            if case .failure(let recusa) = Ponte.ler(try json(exemplo)) {
                XCTFail("\(exemplo.lastPathComponent): \(recusa.rawValue)")
            }
        }
    }

    /// O pedido que fechava o app no macOS 15, agora no tamanho máximo.
    func testAPreviaDoPlanoLevaOTextoAteOLimite() {
        func ler(_ quantos: Int) -> Result<PedidoDaPonte, RecusaDaPonte> {
            Ponte.ler(["contract": Ponte.contrato, "type": "consultar", "name": "previaDoPlano",
                       "params": ["pedido": String(repeating: "x", count: quantos)]])
        }
        guard case .success = ler(100_000) else { return XCTFail("recusou o limite") }
        XCTAssertEqual(ler(100_001), .failure(.campoInvalido))
    }

    func testDecideCadaCasoComoOContrato() throws {
        let casos = try XCTUnwrap(try json(pasta().appendingPathComponent("casos.json")) as? [[String: Any]])
        XCTAssertGreaterThan(casos.count, 30)
        // Se o processo morrer, a última linha aponta o caso e a etapa. Só o nome: nunca o pedido.
        func anotar(_ linha: String) {
            FileHandle.standardError.write(Data("caso do contrato \(linha)\n".utf8))
        }
        for (indice, caso) in casos.enumerated() {
            let nome = try XCTUnwrap(caso["caso"] as? String)
            anotar("\(indice), montar: \(nome)")
            let pedido = try montar(caso)
            anotar("\(indice), decidir: \(nome)")
            let obtida: String?
            switch Ponte.ler(pedido) {
            case .success: obtida = nil
            case .failure(let recusa): obtida = recusa.rawValue
            }
            anotar("\(indice), conferir: \(nome)")
            XCTAssertEqual(obtida, caso["recusa"] as? String, nome)
        }
        anotar("nenhum: a volta terminou")
    }

    func testOCasoNoLimiteTemExatamenteOTamanhoPedido() throws {
        let casos = try XCTUnwrap(try json(pasta().appendingPathComponent("casos.json")) as? [[String: Any]])
        for caso in casos where caso["bytes"] != nil {
            let dados = try serializar(try montar(caso))
            XCTAssertEqual(dados.count, caso["bytes"] as? Int)
        }
    }

    func testRecusaDataENaoNumeroSemDerrubar() {
        for valor in [Date() as Any, Double.nan as Any, Double.infinity as Any] {
            let pedido: [String: Any] = ["contract": Ponte.contrato, "type": "consultar", "name": valor]
            guard case .failure(.mensagemInvalida) = Ponte.ler(pedido) else {
                return XCTFail("aceitou \(valor)")
            }
        }
    }

    func testOPedidoLidoCarregaSoOQueOContratoDiz() throws {
        let consulta = try json(pasta().appendingPathComponent("pedido.consultar.exemplo.json"))
        XCTAssertEqual(try Ponte.ler(consulta).get(), .consultar(nome: "tarefasDeHoje"))
        let detalhe = try json(pasta().appendingPathComponent("pedido.detalhe.exemplo.json"))
        XCTAssertEqual(
            try Ponte.ler(detalhe).get(),
            .consultar(nome: "detalheDaTarefa", parametros: ["id": "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12"]))
        // Uma captura só, para mostrar o outro lado de um texto em conflito.
        XCTAssertEqual(
            try Ponte.ler([
                "contract": "ponte-mac/v1", "type": "consultar", "name": "capturas",
                "params": ["id": "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12"],
            ]).get(),
            .consultar(nome: "capturas", parametros: ["id": "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12"]))
        let conta = try json(pasta().appendingPathComponent("pedido.conta.exemplo.json"))
        XCTAssertEqual(try Ponte.ler(conta).get(), .conta)

        let envio = try XCTUnwrap(
            try json(pasta().appendingPathComponent("pedido.criar.exemplo.json")) as? [String: Any])
        guard case .enviar(let operacao) = try Ponte.ler(envio).get() else { return XCTFail() }
        let lida = try JSONSerialization.jsonObject(with: operacao) as? NSDictionary
        XCTAssertEqual(lida, envio["operation"] as? NSDictionary)
    }

    func testRespostaAcimaDoLimiteViraFalha() throws {
        let grande = Data(("\"" + String(repeating: "x", count: Ponte.limite) + "\"").utf8)
        let resposta = Ponte.resposta(.dados(grande))
        XCTAssertEqual(resposta["ok"] as? Bool, false)
        XCTAssertEqual((resposta["error"] as? [String: Any])?["code"] as? String, "grande_demais")
    }

    func testErroAcimaDoLimiteTambemViraGrandeDemais() throws {
        let enorme = String(repeating: "x", count: Ponte.limite)
        let esperado = try json(pasta().appendingPathComponent("resposta.grande.exemplo.json")) as? NSDictionary

        for resultado in [
            ResultadoDoServico.falha(codigo: "invalido", mensagem: enorme),
            .falha(codigo: enorme, mensagem: "Não há."),
        ] {
            XCTAssertEqual(Ponte.resposta(resultado) as NSDictionary, esperado)
        }
    }

    func testSoOIdentificadorOpacoSaiComoConta() throws {
        let arquivo = pasta().appendingPathComponent("respostas-recusadas.json")
        let recusadas = try XCTUnwrap(try json(arquivo) as? [[String: Any]])
        let textos = recusadas.filter { $0["tipo"] as? String == "conta" }
            .compactMap { ($0["resposta"] as? [String: Any])?["account"] as? String }
            // O caso do campo a mais traz uma conta boa: o que a recusa é o campo.
            .filter { $0.count != 36 || $0.hasSuffix("\n") }
        XCTAssertGreaterThanOrEqual(textos.count, 4)
        for texto in textos {
            let resposta = Ponte.resposta(.conta(texto))
            XCTAssertEqual(resposta["ok"] as? Bool, false, texto)
            XCTAssertNil(resposta["account"], texto)
            XCTAssertEqual((resposta["error"] as? [String: Any])?["code"] as? String, "sem_resposta", texto)
        }
        let esperado = try XCTUnwrap(
            try json(pasta().appendingPathComponent("resposta.conta.exemplo.json")) as? [String: Any])
        let conta = try XCTUnwrap(esperado["account"] as? String)
        XCTAssertEqual(Ponte.resposta(.conta(conta)) as NSDictionary, esperado as NSDictionary)
    }

    func testDiagnosticoVaiEVoltaComoNosExemplos() throws {
        let pedido = try json(pasta().appendingPathComponent("pedido.diagnostico.exemplo.json"))
        XCTAssertEqual(try Ponte.ler(pedido).get(), .diagnostico(.init(codigo: .falhaInterface, tela: .tarefas)))
        let esperado = try XCTUnwrap(
            try json(pasta().appendingPathComponent("resposta.falha-do-pedido.exemplo.json")) as? [String: Any])
        let referencia = try XCTUnwrap(esperado["request_id"] as? String)
        let resposta = Ponte.resposta(.falhaDoPedido(
            codigo: "indisponivel", mensagem: "Não foi possível concluir agora. Tente de novo.", pedido: referencia))
        XCTAssertEqual(resposta as NSDictionary, esperado as NSDictionary)
    }

    func testDiagnosticoDistingueAsTelasNovas() throws {
        for tela in [AvisoDeDiagnostico.Tela.habitos, .agenda, .financas, .estudos] {
            let pedido: [String: Any] = ["contract": "ponte-mac/v1", "type": "diagnostico",
                                         "code": "falha_interface", "screen": tela.rawValue]
            XCTAssertEqual(try Ponte.ler(pedido).get(), .diagnostico(.init(codigo: .falhaInterface, tela: tela)))
        }
    }

    func testConsultasDaPublicacaoExigemParametrosDaMesmaPonte() throws {
        let alvo = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12"
        for (nome, parametros) in [
            ("anotacaoClickUp", ["tarefa": alvo]),
            ("pendentePublicacaoClickUp", ["tipo": "comentario", "alvo": alvo]),
            ("configuracaoCriacaoClickUp", ["lista": alvo]),
            ("pessoasComentarioClickUp", ["tarefa": alvo]),
        ] {
            let pedido: [String: Any] = ["contract": Ponte.contrato, "type": "consultar", "name": nome, "params": parametros]
            XCTAssertEqual(try Ponte.ler(pedido).get(), .consultar(nome: nome, parametros: parametros))
        }
        let invalido: [String: Any] = ["contract": Ponte.contrato, "type": "consultar", "name": "pendentePublicacaoClickUp", "params": ["tipo": "outro", "alvo": alvo]]
        if case .success = Ponte.ler(invalido) { XCTFail("Tipo de publicação desconhecido passou.") }
    }

    func testAEntradaVaiEVoltaComoNosExemplos() throws {
        for (arquivo, pedido) in [
            ("pedido.acesso.exemplo.json", PedidoDaPonte.acesso),
            ("pedido.entrar.exemplo.json", .entrar),
            ("pedido.cancelar-entrada.exemplo.json", .cancelarEntrada),
            ("pedido.abrir-aceite.exemplo.json", .abrirAceite),
            ("pedido.abrir-drive-google.exemplo.json", .abrirDriveGoogle),
            ("pedido.abrir-agenda-google.exemplo.json", .abrirAgendaGoogle),
            ("pedido.abrir-criacao-de-conta.exemplo.json", .abrirCriacaoDeConta),
            ("pedido.abrir-confirmacao-de-email.exemplo.json", .abrirConfirmacaoDeEmail),
            ("pedido.abrir-conexoes.exemplo.json", .abrirConexoes),
            ("pedido.entrada-do-app.exemplo.json", .entradaDoApp),
            ("pedido.abrir-documento.exemplo.json", .abrirDocumento(.privacidade)),
            ("pedido.entrar-com-senha.exemplo.json",
             .entrarComSenha(PedidoComSenha(email: "pessoa@exemplo.invalid", senha: "senha sintetica de ensaio"))),
            ("pedido.criar-conta.exemplo.json",
             .criarConta(PedidoComSenha(
                nome: "Pessoa de Ensaio", email: "pessoa@exemplo.invalid", senha: "senha sintetica de ensaio",
                aceite: ["privacidade": 1, "termos": 1],
                desafio: DesafioRespondido(token: "desafio-sintetico", resposta: "sete"),
                fuso: "America/Sao_Paulo"))),
            ("pedido.recuperar-senha.exemplo.json",
             .recuperarSenha(email: "pessoa@exemplo.invalid", desafio: nil)),
            ("pedido.navegar-google.exemplo.json", .consultar(nome: "navegarDriveGoogle", parametros: ["conexao": "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a31", "nome": "arquivo sintetico"])),
            ("pedido.procurar-clickup.exemplo.json",
             .consultar(nome: "procurarNoClickUp", parametros: ["termo": "etapa sintética"])),
        ] {
            XCTAssertEqual(try Ponte.ler(try json(pasta().appendingPathComponent(arquivo))).get(), pedido)
        }
        for (arquivo, situacao) in [
            ("resposta.acesso.exemplo.json", SituacaoDoAcesso(.pausado)),
            ("resposta.acesso-aviso.exemplo.json", SituacaoDoAcesso(.entrada, aviso: .vencida)),
        ] {
            let esperado = try json(pasta().appendingPathComponent(arquivo)) as? NSDictionary
            XCTAssertEqual(Ponte.resposta(situacao) as NSDictionary, esperado, arquivo)
        }
    }

    func testAChaveColadaEhLidaENaoApareceQuandoImpressa() throws {
        let exemplo = try json(pasta().appendingPathComponent("pedido.conectar-por-chave.exemplo.json"))
        let pedido = try Ponte.ler(exemplo).get()
        XCTAssertEqual(
            pedido,
            .conectarPorChave(PedidoComChave(
                servico: "clickup", chave: "pk_1_CHAVESINTETICA000",
                permissoes: ["consultar_tarefas", "alterar_tarefas"], trazer: true)))
        for impresso in ["\(pedido)", String(reflecting: pedido)] {
            XCTAssertFalse(impresso.contains("CHAVESINTETICA"), impresso)
        }
        var despejo = ""
        dump(pedido, to: &despejo)
        XCTAssertFalse(despejo.contains("CHAVESINTETICA"), despejo)
    }

    func testAsOpcoesDaEntradaTemOFormatoDosExemplos() throws {
        for (arquivo, semEnvio) in [
            ("resposta.entrada-do-app.exemplo.json", false),
            ("resposta.entrada-do-app-sem-envio.exemplo.json", true),
        ] {
            let esperado = try json(pasta().appendingPathComponent(arquivo)) as? NSDictionary
            let opcoes = OpcoesDaEntrada.abertas(
                cadastro: true, textos: [TextoVigente(documento: "termos", versao: 2)],
                semEnvio: semEnvio)
            XCTAssertEqual(Ponte.resposta(opcoes) as NSDictionary, esperado, arquivo)
        }
    }

    func testAsRespostasTemOFormatoDosExemplos() throws {
        for (arquivo, resultado) in [
            ("resposta.sem-internet.exemplo.json",
             ResultadoDoServico.falha(codigo: "sem_internet", mensagem: "Sem internet. Confira a conexão e tente de novo.")),
            ("resposta.desatualizado.exemplo.json",
             .falha(codigo: "app_desatualizado", mensagem: "Atualize o app para continuar.")),
        ] {
            let esperado = try json(pasta().appendingPathComponent(arquivo)) as? NSDictionary
            XCTAssertEqual(Ponte.resposta(resultado) as NSDictionary, esperado, arquivo)
        }
        for (arquivo, chave) in [
            ("resposta.dados.exemplo.json", "data"), ("resposta.recibo.exemplo.json", "receipt"),
            ("resposta.hora.exemplo.json", "data"),
        ] {
            let esperado = try XCTUnwrap(try json(pasta().appendingPathComponent(arquivo)) as? [String: Any])
            let valor = try JSONSerialization.data(withJSONObject: try XCTUnwrap(esperado[chave]))
            let resposta = Ponte.resposta(
                chave == "data" ? .dados(valor) : .recibo(valor), hora: esperado["server_time"] as? String)
            XCTAssertEqual(resposta as NSDictionary, esperado as NSDictionary, arquivo)
        }
    }

    private func pasta() -> URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().appendingPathComponent("../../../../../contracts/ponte-mac/v1")
            .standardized
    }

    func testPreviaDeExtratoAceitaApenasArquivoLimitado() throws {
        let exemplo = try json(pasta().appendingPathComponent("pedido.previa-extrato.exemplo.json"))
        guard case .preverExtrato(let corpo) = try Ponte.ler(exemplo).get(),
              let lido = try JSONSerialization.jsonObject(with: corpo) as? [String: Any] else {
            return XCTFail("A prévia deve viajar em JSON pela ponte.")
        }
        XCTAssertEqual(lido["format"] as? String, "ofx")
        let grande: [String: Any] = [
            "contract": "ponte-mac/v1", "type": "preverExtrato", "body": [
                "account_id": "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12", "format": "ofx",
                "content": String(repeating: "A", count: 2_666_672),
            ],
        ]
        XCTAssertThrowsError(try Ponte.ler(grande).get())
    }

    func testSoAImportacaoDeExtratoEnviaAcimaDoLimite() throws {
        let envio = try XCTUnwrap(
            try json(pasta().appendingPathComponent("pedido.criar.exemplo.json")) as? [String: Any])
        var operacao = try XCTUnwrap(envio["operation"] as? [String: Any])
        operacao["changes"] = ["content": ["next": String(repeating: "A", count: 2_666_668)]]
        for (comando, aceito) in [("importarExtrato", true), ("criarTarefa", false)] {
            operacao["command"] = comando
            let pedido: [String: Any] = [
                "contract": "ponte-mac/v1", "type": "enviar", "operation": operacao,
            ]
            XCTAssertEqual((try? Ponte.ler(pedido).get()) != nil, aceito, comando)
        }
    }

    private func arquivosDoContrato() throws -> [URL] {
        try FileManager.default.contentsOfDirectory(at: pasta(), includingPropertiesForKeys: nil)
    }

    private func json(_ arquivo: URL) throws -> Any {
        try JSONSerialization.jsonObject(with: Data(contentsOf: arquivo), options: [.fragmentsAllowed])
    }

    private func serializar(_ valor: Any) throws -> Data {
        try JSONSerialization.data(withJSONObject: valor, options: [.withoutEscapingSlashes])
    }

    /// Monta o que não caberia escrito em `casos.json`.
    private func montar(_ caso: [String: Any]) throws -> Any {
        let pedido = try XCTUnwrap(caso["pedido"])
        guard caso["bytes"] != nil || caso["profundidade"] != nil else { return pedido }
        var raiz = try XCTUnwrap(pedido as? [String: Any])
        var operacao = try XCTUnwrap(raiz["operation"] as? [String: Any])
        func trocar(_ valor: Any) {
            operacao["changes"] = ["title": ["next": valor]]
            raiz["operation"] = operacao
        }
        if let niveis = caso["profundidade"] as? Int {
            var valor: Any = "fim"
            for _ in 0..<niveis { valor = [valor] }
            trocar(valor)
        }
        if let alvo = caso["bytes"] as? Int {
            trocar("")
            trocar(String(repeating: "x", count: alvo - (try serializar(raiz)).count))
        }
        return raiz
    }

    func testServicoParadoTrocaSoAFraseDeSemInternet() throws {
        let sozinha = try XCTUnwrap(Ponte.comServicoParado(
            Ponte.resposta(.falha(codigo: "sem_internet", mensagem: "Sem internet."))) as? [String: Any])
        let erro = try XCTUnwrap(sozinha["error"] as? [String: Any])
        XCTAssertEqual(erro["code"] as? String, "sem_internet")
        XCTAssertEqual(erro["message"] as? String, Ponte.servicoParado)
        let lote = try XCTUnwrap(Ponte.comServicoParado(Ponte.resposta(lote: [
            RespostaDoServico(.falha(codigo: "sem_internet", mensagem: "Sem internet.")),
            RespostaDoServico(.falha(codigo: "invalido", mensagem: "Outra falha.")),
        ])) as? [String: Any])
        let itens = try XCTUnwrap(lote["data"] as? [[String: Any]])
        XCTAssertEqual((itens[0]["error"] as? [String: Any])?["message"] as? String, Ponte.servicoParado)
        XCTAssertEqual((itens[1]["error"] as? [String: Any])?["message"] as? String, "Outra falha.")
    }
}
