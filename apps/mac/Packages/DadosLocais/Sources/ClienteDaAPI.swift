import Foundation
import ShellKit

/// Onde está o serviço e com que conta de ensaio entrar sozinho. Só compilação de teste traz a
/// conta: a entrada de verdade é pelo navegador do sistema.
public struct ConfiguracaoDoServico: Codable, Sendable {
    public let endereco: URL
    public let email: String
    public let senha: String

    public init(endereco: URL, email: String, senha: String) {
        self.endereco = endereco
        self.email = email
        self.senha = senha
    }

    enum CodingKeys: String, CodingKey { case endereco = "api", email, senha }
}

/// O que cada pedido declara de si, para o serviço dizer se ainda é compatível.
public struct VersoesDoApp: Sendable {
    public let app: String
    public let contrato: Int

    public init(app: String, contrato: Int) {
        self.app = app
        self.contrato = contrato
    }
}

/// A API pela rede nativa. A prova de quem pede, o token do aparelho ou o cookie da conta de
/// ensaio, nunca entra na página.
public actor ClienteDaAPI: Servico {
    private static let semInternet = ResultadoDoServico.falha(
        codigo: "sem_internet", mensagem: "Sem internet. Confira a conexão e tente de novo.")
    private static let semResposta = ResultadoDoServico.falha(
        codigo: "sem_resposta", mensagem: "Sem resposta. Confira a conexão e tente de novo.")
    private static let contaExcluida = ResultadoDoServico.falha(
        codigo: "conta_excluida", mensagem: "A conta foi excluída.")
    private static let contaSuspensa = ResultadoDoServico.falha(
        codigo: "conta_suspensa", mensagem: "A conta está suspensa.")
    /// A sessão não é a desta tela: ela precisa passar pela entrada antes de pedir de novo.
    private static let outraTela = ResultadoDoServico.falha(
        codigo: "sem_sessao", mensagem: "Entre de novo para continuar.")
    private static let naoAlcancou: Set<URLError.Code> = [
        .notConnectedToInternet, .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed,
        .networkConnectionLost, .dataNotAllowed, .internationalRoamingOff,
    ]

    private enum Prova {
        case contaDeEnsaio(ConfiguracaoDoServico)
        case aparelho(any Portador)
    }

    private let prova: Prova
    private let versoes: VersoesDoApp
    private let origem: String
    private let sessao: URLSession
    private let sessaoDemorada: URLSession
    /// Depois de `app_desatualizado`, nada mais é enviado até o app ser trocado.
    private var desatualizado: ResultadoDoServico?
    /// A conta da sessão, dita pela entrada. Sessão e conta vivem só na memória, juntas.
    private var contaDaSessao: String?
    /// A conta do que a tela atual já mostra. Vai em todo pedido dela, mesmo que a sessão
    /// passe a ser de outra: quem recusa então é o serviço.
    private var contaDaTela: String?
    private var tela = 0
    /// O serviço respondeu que não tem a rota do lote: até fechar o app, as consultas vão sozinhas.
    private var semLote = false

    /// Com a conta de ensaio: entra sozinho e guarda o cookie só na memória.
    public init?(
        configuracao: ConfiguracaoDoServico, versoes: VersoesDoApp,
        sessao: URLSessionConfiguration = .ephemeral
    ) {
        self.init(configuracao.endereco, .contaDeEnsaio(configuracao), versoes, sessao)
    }

    /// Com o acesso do aparelho: o token vai no cabeçalho, sem cookie nenhum, que o serviço
    /// recusa junto com ele.
    public init?(
        origem: URL, portador: any Portador, versoes: VersoesDoApp,
        sessao: URLSessionConfiguration = .ephemeral
    ) {
        sessao.httpShouldSetCookies = false
        sessao.httpCookieStorage = nil
        self.init(origem, .aparelho(portador), versoes, sessao)
    }

    private init?(
        _ endereco: URL, _ prova: Prova, _ versoes: VersoesDoApp, _ sessao: URLSessionConfiguration
    ) {
        guard let esquema = endereco.scheme, let host = endereco.host,
            esquema == "https" || (esquema == "http" && ["127.0.0.1", "localhost"].contains(host))
        else { return nil }
        self.prova = prova
        self.versoes = versoes
        self.origem = "\(esquema)://\(host)" + (endereco.port.map { ":\($0)" } ?? "")
        // Sem resposta neste tempo, a tela devolve o controle. O mesmo prazo do navegador.
        sessao.timeoutIntervalForRequest = 15
        sessao.timeoutIntervalForResource = 15
        sessao.waitsForConnectivity = false
        self.sessao = URLSession(configuration: sessao, delegate: SemRedirecionar(), delegateQueue: nil)
        let finalizacao = sessao.copy() as! URLSessionConfiguration
        finalizacao.timeoutIntervalForRequest = 120
        finalizacao.timeoutIntervalForResource = 120
        self.sessaoDemorada = URLSession(
            configuration: finalizacao, delegate: SemRedirecionar(), delegateQueue: nil)
    }

    /// As que o serviço responde lendo um provedor na hora, com o prazo longo.
    static let consultasDeFora: Set<String> = ["procurarNoClickUp", "tarefaNoClickUp", "configuracaoCriacaoClickUp", "pessoasComentarioClickUp", "navegarDriveGoogle", "pesquisarGmail", "mensagemGmail", "metadadosDaCopiaDoGoogle", "perguntaLivre", "historicoDeDelegacoesDoProjeto", "leituraAgendaGoogle", "procurarCapas"]
    /// Consultas cujo parâmetro é texto digitado. A mesma lista está no cliente da web.
    static let consultasNoCorpo: Set<String> = consultasDeFora.union(["buscar", "previaDoPlano", "previaDaRegra", "transcricaoDaOcorrencia"])

    public func consultar(_ nome: String, parametros: [String: String] = [:], tela: Int) async
        -> RespostaDoServico
    {
        guard let formato = RespostaDoContrato.consultas[nome] else {
            return RespostaDoServico(Self.semResposta)
        }
        var caminho = "/api/v1/consultas/\(nome)"
        // Texto digitado vai no corpo: o endereço fica em registro de acesso.
        if Self.consultasNoCorpo.contains(nome) {
            guard let corpo = try? JSONSerialization.data(withJSONObject: parametros)
            else { return RespostaDoServico(Self.semResposta) }
            let leitura: Leitura =
                Self.consultasDeFora.contains(nome) ? .consultaDeFora(formato) : .consulta(formato)
            return await autenticado(pedido("POST", caminho, corpo), tela: tela, leitura: leitura).resposta
        }
        if !parametros.isEmpty {
            var busca = URLComponents()
            busca.queryItems = parametros.sorted { $0.key < $1.key }.map {
                URLQueryItem(name: $0.key, value: $0.value)
            }
            caminho += "?" + (busca.percentEncodedQuery ?? "")
        }
        return await autenticado(pedido("GET", caminho), tela: tela, leitura: .consulta(formato)).resposta
    }

    /// Um pedido ao serviço por várias consultas; cada resposta passa pelo formato da sua.
    public func consultarEmLote(_ consultas: [ConsultaDaPonte], tela: Int) async -> [RespostaDoServico] {
        func paraTodas(_ resposta: RespostaDoServico) -> [RespostaDoServico] { consultas.map { _ in resposta } }
        if semLote { return await umaAUma(consultas, tela: tela) }
        let pedidas: [[String: Any]] = consultas.map {
            $0.parametros.isEmpty ? ["nome": $0.nome] : ["nome": $0.nome, "params": $0.parametros]
        }
        guard let corpo = try? JSONSerialization.data(withJSONObject: ["consultas": pedidas])
        else { return paraTodas(RespostaDoServico(Self.semResposta)) }
        let formatos = consultas.map {
            Self.consultasNoCorpo.contains($0.nome) ? nil : RespostaDoContrato.consultas[$0.nome]
        }
        let resposta = await autenticado(
            pedido("POST", "/api/v1/lote-de-consultas", corpo), tela: tela, leitura: .lote(formatos)
        ).resposta
        // Um serviço anterior à rota recusa o pedido inteiro: até fechar o app, uma a uma.
        if case .falha("nao_encontrado", _) = resposta.resultado {
            semLote = true
            return await umaAUma(consultas, tela: tela)
        }
        guard case .dados(let dados) = resposta.resultado,
            let itens = try? JSONSerialization.jsonObject(with: dados) as? [[String: Any]],
            itens.count == consultas.count
        else { return paraTodas(resposta) }
        return itens.map { item in
            if let erro = item["error"] as? [String: String], let codigo = erro["code"],
                let frase = erro["message"]
            {
                if let pedido = item["request_id"] as? String {
                    return RespostaDoServico(
                        .falhaDoPedido(codigo: codigo, mensagem: frase, pedido: pedido), hora: resposta.hora)
                }
                return RespostaDoServico(.falha(codigo: codigo, mensagem: frase), hora: resposta.hora)
            }
            guard let valor = item["data"],
                let json = try? JSONSerialization.data(
                    withJSONObject: valor, options: [.fragmentsAllowed, .sortedKeys, .withoutEscapingSlashes])
            else { return RespostaDoServico(Self.semResposta, hora: resposta.hora) }
            return RespostaDoServico(.dados(json), hora: resposta.hora)
        }
    }

    private func umaAUma(_ consultas: [ConsultaDaPonte], tela: Int) async -> [RespostaDoServico] {
        var respostas: [RespostaDoServico] = []
        for uma in consultas {
            let resposta = await consultar(uma.nome, parametros: uma.parametros, tela: tela)
            // Sem rede, insistir só faria cada uma esperar o mesmo prazo.
            if case .falha("sem_internet", _) = resposta.resultado {
                return respostas + Array(repeating: resposta, count: consultas.count - respostas.count)
            }
            respostas.append(resposta)
        }
        return respostas
    }

    /// O que veio do lote, item a item: só o código conhecido e o que o formato deixa passar.
    private static func lerLote(
        _ corpo: Any?, _ formatos: [RespostaDoContrato.Formato?], pedido: Any?
    ) -> [[String: Any]]? {
        guard let itens = corpo as? [[String: Any]], itens.count == formatos.count else { return nil }
        return zip(itens, formatos).map { item, formato in
            if let erro = item["error"] as? [String: Any] {
                if let codigo = erro["code"] as? String, let frase = RespostaDoContrato.frases[codigo] {
                    var lido: [String: Any] = ["error": ["code": codigo, "message": frase]]
                    // O código do pedido é o mesmo para o lote, e só a indisponibilidade o mostra.
                    if codigo == "indisponivel", let pedido = pedido as? String,
                        UUID(uuidString: pedido) != nil {
                        lido["request_id"] = pedido
                    }
                    return lido
                }
            } else if let dados = item["data"], let lidos = formato?.ler(dados) {
                return ["data": lidos]
            }
            return [:]
        }
    }

    public func preverExtrato(_ corpo: Data, tela: Int) async -> RespostaDoServico {
        await autenticado(
            pedido("POST", "/api/v1/extratos/previa", corpo), tela: tela,
            leitura: .consulta(RespostaDoContrato.previaDoExtrato)).resposta
    }

    /// Sem sessão, a conta de ensaio entra antes de dizer. A tela que pergunta fica presa à
    /// conta respondida: se ela passar a ser outra, nada dela é lido nem gravado por essa tela.
    public func conta(tela: Int) async -> RespostaDoServico {
        guard abrirTela(tela) else { return RespostaDoServico(Self.outraTela) }
        if case .contaDeEnsaio(let conta) = prova, contaDaSessao == nil,
            case .failure(let recusada) = await entrar(conta)
        {
            return recusada.falha
        }
        let atual = await contaEmUso()
        guard tela == self.tela, let conta = atual, contaDaTela == nil || contaDaTela == conta
        else { return RespostaDoServico(Self.outraTela) }
        contaDaTela = conta
        return RespostaDoServico(.conta(conta))
    }

    /// Falso para pedido de uma tela que já foi trocada. Tela nova não herda a conta.
    private func abrirTela(_ tela: Int) -> Bool {
        guard tela >= self.tela else { return false }
        if tela > self.tela { (self.tela, contaDaTela) = (tela, nil) }
        return true
    }

    public func enviar(_ operacao: Data, tela: Int) async -> RespostaDoServico {
        await enviar(operacao, tela: tela, daFila: nil)
    }

    /// Com a conta dona da fila, o pedido só sai se o acesso for dela.
    public func enviar(_ operacao: Data, tela: Int, daFila: String?) async -> RespostaDoServico {
        if let desatualizado { return RespostaDoServico(desatualizado) }
        var envio = pedido("POST", "/api/v1/comandos", operacao)
        // O serviço só lê um corpo grande de quem anuncia o comando.
        let campos = (try? JSONSerialization.jsonObject(with: operacao)) as? [String: Any]
        if let nome = campos?["command"] as? String,
            Expressao.casa(nome, "[A-Za-z]{1,64}")
        {
            envio.setValue(nome, forHTTPHeaderField: "x-app-command")
        }
        let resposta = await autenticado(envio, tela: tela, leitura: .recibo, daFila: daFila).resposta
        if case .falha("app_desatualizado", _) = resposta.resultado { desatualizado = resposta.resultado }
        return resposta
    }

    /// O corpo privado não passa pela cópia nem pela fila local.
    public func privada(_ nome: String, entrada: Data, tela: Int) async -> RespostaDoServico {
        guard let formato = RespostaDoContrato.privadas[nome] else { return RespostaDoServico(Self.semResposta) }
        return await autenticado(
            pedido("POST", "/api/v1/privadas/\(nome)", entrada), tela: tela, leitura: .privada(formato)).resposta
    }

    /// A chave colada no app vai uma vez ao serviço (ADR 0145): sem cópia, fila ou registro.
    public func conectarPorChave(_ chave: PedidoComChave, tela: Int) async -> RespostaDoServico {
        var corpo: [String: Any] = ["chave": chave.chave, "permissoes": chave.permissoes]
        corpo["reconectar"] = chave.reconectar
        if chave.trazer { corpo["trazer"] = true }
        // A ponte só deixa passar letras no nome do serviço, que entra no endereço.
        guard Expressao.casa(chave.servico, "[a-z]{1,32}"),
            let dados = try? JSONSerialization.data(withJSONObject: corpo)
        else { return RespostaDoServico(Self.semResposta) }
        var envio = pedido("POST", "/api/conexoes/\(chave.servico)/chave", dados)
        // O serviço confere a chave no fornecedor antes de responder.
        envio.timeoutInterval = 30
        return await autenticado(envio, tela: tela, leitura: .chave).resposta
    }

    /// A imagem da capa escolhida, com o mesmo acesso das consultas. Sem cópia neste Mac.
    public func capa(_ numero: Int, tela: Int) async -> CapaDoServico {
        guard RotaDaCapa.numeros.contains(numero) else { return .semImagem(status: 404) }
        let resposta = await autenticado(
            pedido("GET", "/api/v1/capas/\(numero)"), tela: tela, leitura: .capa).resposta
        switch resposta.resultado {
        case .dados(let dados):
            guard let tipo = Self.tipoDaImagem(dados) else { return .semImagem(status: 503) }
            return .imagem(dados, tipo: tipo)
        case .falha("sem_sessao", _): return .semImagem(status: 401)
        case .falha("nao_encontrado", _): return .semImagem(status: 404)
        default: return .semImagem(status: 503)
        }
    }

    /// JPEG ou PNG, pelo começo dos bytes e até o tamanho que o serviço aceita.
    private static func tipoDaImagem(_ dados: Data) -> String? {
        guard dados.count <= 2 * 1024 * 1024 else { return nil }
        if dados.starts(with: [0xFF, 0xD8, 0xFF]) { return "image/jpeg" }
        if dados.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) { return "image/png" }
        return nil
    }

    /// A rota da capa não responde em JSON: vale o status, e o corpo só quando é imagem.
    private func lerCapa(_ dados: Data, status: Int?) -> ResultadoDoServico {
        switch status {
        case 200? where Self.tipoDaImagem(dados) != nil: .dados(dados)
        case 401?: Self.outraTela
        case 404?: .falha(codigo: "nao_encontrado", mensagem: "Sem capa.")
        default: Self.semResposta
        }
    }

    /// Confere quem pode ler a cópia sem enviar um pedido novo nem mudar a conta da tela.
    public func contaDaJanela(_ tela: Int) async -> String? {
        let atual = await contaEmUso()
        guard tela == self.tela, atual == contaDaTela else { return nil }
        return atual
    }

    public func receberCopia(_ consulta: PedidoDeCopia, tela: Int) async -> RecebimentoDaConta {
        guard let corpo = try? JSONEncoder().encode(consulta)
        else { return RecebimentoDaConta(titular: nil, resposta: .falha(codigo: "invalido")) }
        let (conta, resposta) = await autenticado(
            pedido("POST", "/api/v1/sync/recebimento", corpo), tela: tela, leitura: .recebimento,
            titular: consulta.titular)
        let recebimento: RespostaDaCopia = switch resposta.resultado {
        case .dados(let dados): LeitorDaCopia.interpretar(dados, pedido: consulta)
        case .falha(let codigo, _): .falha(codigo: codigo)
        default: .falha(codigo: "sem_resposta")
        }
        return RecebimentoDaConta(titular: conta, resposta: recebimento)
    }

    public func receberParaMotor(_ consulta: PedidoDeCopia, tela: Int) async -> RespostaDoServico {
        guard let corpo = try? JSONEncoder().encode(consulta) else { return RespostaDoServico(Self.semResposta) }
        let resposta = await autenticado(
            pedido("POST", "/api/v1/sync/recebimento", corpo), tela: tela, leitura: .recebimento,
            titular: consulta.titular).resposta
        guard case .dados(let dados) = resposta.resultado else { return resposta }
        guard let conferida = LeitorDaCopia.codificarParaMotor(dados, pedido: consulta)
        else { return RespostaDoServico(Self.semResposta, hora: resposta.hora) }
        return RespostaDoServico(.dados(conferida), hora: resposta.hora)
    }

    public func diagnosticar(_ aviso: AvisoDeDiagnostico, tela: Int) async {
        guard tela >= self.tela, let corpo = try? JSONSerialization.data(withJSONObject: [
            "code": aviso.codigo.rawValue, "screen": aviso.tela.rawValue,
        ]) else { return }
        var envio = pedido("POST", "/api/operacao/diagnostico", corpo)
        envio.setValue(nil, forHTTPHeaderField: "origin")
        envio.httpShouldHandleCookies = false
        envio.timeoutInterval = 2
        _ = try? await sessao.data(for: envio)
    }

    enum RotaDeArquivo {
        case reservar(Data)
        case finalizar(Data)
        case abrir(UUID)
    }

    /// Respostas de arquivos ficam na camada nativa, inclusive os endereços assinados.
    func arquivo(_ rota: RotaDeArquivo, tela: Int) async -> RespostaDoServico {
        if let desatualizado { return RespostaDoServico(desatualizado) }
        let respondida: (conta: String?, resposta: RespostaDoServico)
        switch rota {
        case .reservar(let corpo):
            respondida = await autenticado(pedido("POST", "/api/v1/arquivos/pedir", corpo), tela: tela, leitura: .arquivo)
        case .finalizar(let corpo):
            respondida = await autenticado(
                pedido("POST", "/api/v1/arquivos/finalizar", corpo), tela: tela, leitura: .finalizacaoDeArquivo)
        case .abrir(let id):
            respondida = await autenticado(
                pedido("GET", "/api/v1/arquivos/" + id.uuidString.lowercased()), tela: tela, leitura: .arquivo)
        }
        let (conta, resposta) = respondida
        if case .falha("app_desatualizado", _) = resposta.resultado { desatualizado = resposta.resultado }
        // O que volta de um arquivo leva endereço assinado: só segue se quem respondeu é a conta da tela.
        if case .dados = resposta.resultado, conta == nil || conta != contaDaTela {
            return RespostaDoServico(Self.outraTela, hora: resposta.hora)
        }
        return resposta
    }

    /// Saindo da conta: a sessão de ensaio, o cookie dela e a conta da tela deixam de existir.
    public func esquecer() {
        (contaDaSessao, contaDaTela) = (nil, nil)
        sessao.configuration.httpCookieStorage?.removeCookies(since: .distantPast)
    }

    private func pedido(_ metodo: String, _ caminho: String, _ corpo: Data? = nil) -> URLRequest {
        var pedido = URLRequest(url: URL(string: origem + caminho)!)
        pedido.httpMethod = metodo
        pedido.setValue(versoes.app, forHTTPHeaderField: "x-app-version")
        pedido.setValue(String(versoes.contrato), forHTTPHeaderField: "x-app-contract")
        if let corpo {
            // O serviço só aceita escrita com cookie vinda da própria origem.
            pedido.setValue(origem, forHTTPHeaderField: "origin")
            pedido.setValue("application/json", forHTTPHeaderField: "content-type")
            pedido.httpBody = corpo
        }
        return pedido
    }

    private func contaEmUso() async -> String? {
        switch prova {
        case .contaDeEnsaio: contaDaSessao
        case .aparelho(let portador): await portador.conta()
        }
    }

    private func autenticado(
        _ pedido: URLRequest, tela: Int, leitura: Leitura, titular: String? = nil, daFila: String? = nil
    ) async -> (conta: String?, resposta: RespostaDoServico) {
        guard abrirTela(tela) else { return (nil, RespostaDoServico(Self.outraTela)) }

        let (conta, resposta) =
            switch prova {
            case .contaDeEnsaio(let ensaio):
                await comCookie(pedido, ensaio, tela: tela, leitura: leitura, titular: titular ?? daFila)
            case .aparelho(let portador):
                await comToken(pedido, portador, tela: tela, leitura: leitura, titular: titular ?? daFila)
            }
        if let titular {
            // Uma recusa pode autorizar a exclusão local: a sessão também precisa valer nessa resposta.
            let atual = await contaEmUso()
            guard tela == self.tela, conta == titular, atual == titular,
                contaDaTela == nil || contaDaTela == titular
            else {
                if case .falha(let codigo, _) = resposta.resultado, RespostaDaCopia.falhasSemTitular.contains(codigo) {
                    return (nil, resposta)
                }
                return (nil, RespostaDoServico(Self.outraTela, hora: resposta.hora))
            }
            contaDaTela = titular
            return (conta, resposta)
        }
        switch resposta.resultado {
        case .dados, .recibo:
            // O pedido fica preso à conta com que saiu. Se, enquanto ele estava fora, o acesso
            // ou a tela passaram a ser de outra, o que voltou não é para ninguém ver.
            let atual = await contaEmUso()
            guard tela == self.tela, conta == atual, contaDaTela == nil || contaDaTela == conta
            else { return (nil, RespostaDoServico(Self.outraTela, hora: resposta.hora)) }
            contaDaTela = conta
        case .conta, .falha, .falhaDoPedido: break
        }
        return (conta, resposta)
    }

    /// Sem sessão, entra com a conta de ensaio e repete uma vez. Repetir um envio é seguro: a
    /// operação é a mesma. Se a entrada for de outra conta, nada da tela vai para ela.
    private func comCookie(
        _ pedido: URLRequest, _ ensaio: ConfiguracaoDoServico, tela: Int, leitura: Leitura,
        titular: String?
    ) async -> (String?, RespostaDoServico) {
        let conta = contaDaTela ?? contaDaSessao
        if let titular, let conta, conta != titular { return (nil, RespostaDoServico(Self.outraTela)) }
        let resposta = await fazer(comConta(pedido, titular ?? conta), leitura)
        guard case .falha("sem_sessao", _) = resposta.resultado else { return (conta, resposta) }
        let nova: String
        switch await entrar(ensaio) {
        case .success(let conta): nova = conta
        case .failure(let recusada): return (conta, recusada.falha)
        }
        guard tela == self.tela, contaDaTela == nil || contaDaTela == nova,
            titular == nil || titular == nova
        else {
            return (conta, RespostaDoServico(Self.outraTela, hora: resposta.hora))
        }
        return (nova, await fazer(comConta(pedido, nova), leitura))
    }

    /// O token recusado é renovado e o pedido repetido uma vez. Recusado também o novo, o
    /// acesso acabou.
    private func comToken(
        _ pedido: URLRequest, _ portador: any Portador, tela: Int, leitura: Leitura,
        titular: String?
    ) async -> (String?, RespostaDoServico) {
        // O lote vai por POST e só lê: a recusa dele vale tanto quanto a de um GET.
        let lendo: Bool
        if case .lote = leitura { lendo = true } else { lendo = pedido.httpMethod == "GET" }
        do {
            var credencial = try await (lendo ? portador.credencialParaLeitura() : portador.credencial())
            var recusado: String?
            // Os segredos presos a este pedido: o que vale na hora de responder pode ser outro.
            var segredos = Set(credencial.segredos)
            while true {
                // A conta se sabe antes de enviar: a tela de uma não pede com o token de outra.
                guard tela == self.tela, contaDaTela == nil || contaDaTela == credencial.conta,
                    titular == nil || titular == credencial.conta
                else {
                    return (nil, RespostaDoServico(Self.outraTela))
                }
                var comProva = pedido
                comProva.setValue("Bearer \(credencial.token)", forHTTPHeaderField: "authorization")
                let resposta = await fazer(comProva, leitura)
                if case .falha("sem_sessao", _) = resposta.resultado {
                    if recusado == nil {
                        recusado = credencial.token
                        if lendo {
                            do { credencial = try await portador.recusadaParaLeitura(credencial.token) }
                            catch FalhaDeAcesso.contaExcluida { throw FalhaDeAcesso.contaExcluida }
                            catch FalhaDeAcesso.contaSuspensa { throw FalhaDeAcesso.contaSuspensa }
                            catch {
                                // A leitura já foi recusada pelo serviço. Uma falha na renovação
                                // não autoriza a cópia a responder no lugar dele.
                                return (credencial.conta, RespostaDoServico(Self.outraTela, hora: resposta.hora))
                            }
                        } else {
                            credencial = try await portador.recusada(credencial.token)
                        }
                        segredos.formUnion(credencial.segredos)
                        continue
                    }
                    await portador.encerrado(credencial.token)
                }
                return (credencial.conta, semSegredo(resposta, segredos))
            }
        } catch {
            let falha: ResultadoDoServico =
                switch error as? FalhaDeAcesso {
                case .semSessao: Self.outraTela
                case .semInternet: Self.semInternet
                case .semResposta, nil: Self.semResposta
                case .contaExcluida: Self.contaExcluida
                case .contaSuspensa: Self.contaSuspensa
                }
            let conta = titular == nil ? nil : await portador.conta()
            return (conta, RespostaDoServico(falha))
        }
    }

    /// Segunda camada: resposta que repete um segredo não segue para a página.
    private func semSegredo(_ resposta: RespostaDoServico, _ segredos: Set<String>) -> RespostaDoServico {
        let texto: Data
        switch resposta.resultado {
        case .dados(let dados), .recibo(let dados): texto = dados
        case .falha(let codigo, let mensagem): texto = Data("\(codigo) \(mensagem)".utf8)
        case .falhaDoPedido(let codigo, let mensagem, let pedido): texto = Data("\(codigo) \(mensagem) \(pedido)".utf8)
        case .conta: return resposta
        }
        let repete = segredos.contains { !$0.isEmpty && texto.range(of: Data($0.utf8)) != nil }
        return repete ? RespostaDoServico(Self.semResposta, hora: resposta.hora) : resposta
    }

    private func comConta(_ pedido: URLRequest, _ conta: String?) -> URLRequest {
        var pedido = pedido
        pedido.setValue(conta, forHTTPHeaderField: "x-app-account")
        return pedido
    }

    private func entrar(_ ensaio: ConfiguracaoDoServico) async -> Result<String, FalhaDaEntrada> {
        let credenciais = ["email": ensaio.email, "senha": ensaio.senha]
        guard let corpo = try? JSONSerialization.data(withJSONObject: credenciais) else {
            return .failure(FalhaDaEntrada(falha: RespostaDoServico(Self.semResposta)))
        }
        let resposta = await fazer(pedido("POST", "/api/entrar", corpo), .entrada)
        guard case .dados(let dados) = resposta.resultado else {
            return .failure(FalhaDaEntrada(falha: resposta))
        }
        // Sem a conta, nenhum pedido com o cookie seria aceito.
        guard let objeto = try? JSONSerialization.jsonObject(with: dados) as? [String: Any],
            let conta = objeto["conta"] as? String
        else {
            return .failure(FalhaDaEntrada(falha: RespostaDoServico(Self.semResposta, hora: resposta.hora)))
        }
        contaDaSessao = conta
        return .success(conta)
    }

    private struct FalhaDaEntrada: Error {
        let falha: RespostaDoServico
    }

    private func fazer(_ pedido: URLRequest, _ leitura: Leitura) async -> RespostaDoServico {
        let dados: Data
        let resposta: URLResponse
        do {
            switch leitura {
            case .finalizacaoDeArquivo, .consultaDeFora:
                (dados, resposta) = try await sessaoDemorada.data(for: pedido)
            default:
                (dados, resposta) = try await sessao.data(for: pedido)
            }
        } catch let erro as URLError where Self.naoAlcancou.contains(erro.code) {
            return RespostaDoServico(Self.semInternet)
        } catch let erro as NSError where erro.domain == NSPOSIXErrorDomain && erro.code == Int(EPERM) {
            // Rede barrada para este app, por filtro ou isolamento: nada saiu do Mac.
            return RespostaDoServico(Self.semInternet)
        } catch {
            return RespostaDoServico(Self.semResposta)
        }
        let http = resposta as? HTTPURLResponse
        return RespostaDoServico(
            interpretar(dados, status: http?.statusCode, leitura),
            hora: http?.value(forHTTPHeaderField: "Date").flatMap(Self.instante))
    }

    /// O cabeçalho `Date` de HTTP, em ISO 8601.
    private static func instante(_ data: String) -> String? {
        let leitor = DateFormatter()
        leitor.locale = Locale(identifier: "en_US_POSIX")
        leitor.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return leitor.date(from: data).map { ISO8601DateFormatter().string(from: $0) }
    }

    /// De onde sai o que se lê, e o formato que ele tem de ter.
    private enum Leitura {
        case consulta(RespostaDoContrato.Formato)
        case lote([RespostaDoContrato.Formato?])
        case privada(RespostaDoContrato.Formato)
        case consultaDeFora(RespostaDoContrato.Formato)
        case recibo
        case recebimento
        case arquivo
        case finalizacaoDeArquivo
        /// A entrada da conta de ensaio: fica no app e não segue para a página.
        case entrada
        /// A conexão por chave: a página recebe só qual conexão nasceu.
        case chave
        /// Os bytes de uma imagem, entregues pela rota local.
        case capa
    }

    private func interpretar(_ dados: Data, status: Int?, _ leitura: Leitura) -> ResultadoDoServico {
        if case .capa = leitura { return lerCapa(dados, status: status) }
        if case .recebimento = leitura, dados.count > 700 * 1024 { return Self.semResposta }
        guard let status, let corpo = try? JSONSerialization.jsonObject(with: dados) as? [String: Any]
        else { return Self.semResposta }
        guard (200..<300).contains(status) else {
            guard let erro = corpo["error"] as? [String: Any], let codigo = erro["code"] as? String
            else { return Self.semResposta }
            if case .recebimento = leitura, let frase = LeitorDaCopia.recusasDoRecebimento[codigo] {
                return .falha(codigo: codigo, mensagem: frase)
            }
            let propria: String? =
                if case .chave = leitura { RespostaDoContrato.frasesDaChave[codigo] } else { nil }
            guard let frase = propria ?? RespostaDoContrato.frases[codigo] else { return Self.semResposta }
            if codigo == "indisponivel", let pedido = corpo["request_id"] as? String,
                UUID(uuidString: pedido) != nil {
                switch leitura {
                case .consulta, .lote, .consultaDeFora, .privada, .recibo: return .falhaDoPedido(codigo: codigo, mensagem: frase, pedido: pedido)
                case .entrada, .recebimento, .arquivo, .finalizacaoDeArquivo, .chave, .capa: break
                }
            }
            return .falha(codigo: codigo, mensagem: frase)
        }
        let valor: Any? =
            switch leitura {
            case .consulta(let formato), .consultaDeFora(let formato): corpo["data"].flatMap(formato.ler)
            case .lote(let formatos): Self.lerLote(corpo["data"], formatos, pedido: corpo["request_id"])
            case .privada(let formato): formato.ler(corpo)
            case .recibo: corpo["receipt"].flatMap(RespostaDoContrato.lerRecibo)
            case .recebimento: corpo
            case .entrada, .arquivo, .finalizacaoDeArquivo: corpo["data"]
            case .chave: RespostaDoContrato.chave.ler(corpo)
            case .capa: nil
            }
        guard let valor,
            let json = try? JSONSerialization.data(
                withJSONObject: valor, options: [.fragmentsAllowed, .sortedKeys, .withoutEscapingSlashes])
        else { return Self.semResposta }
        if case .recibo = leitura { return .recibo(json) }
        return .dados(json)
    }
}

/// Um redirecionamento levaria o envelope, ou a senha, a outro endereço.
private final class SemRedirecionar: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        nil
    }
}
