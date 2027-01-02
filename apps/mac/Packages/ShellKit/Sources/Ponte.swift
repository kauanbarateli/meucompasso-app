import Foundation

/// O que o serviço respondeu, ou a falta de resposta. `dados` e `recibo` chegam como JSON.
public enum ResultadoDoServico: Sendable, Equatable {
    case dados(Data)
    case recibo(Data)
    /// O identificador opaco da conta da sessão: nem nome, nem e-mail, nem sessão.
    case conta(String)
    case falha(codigo: String, mensagem: String)
    case falhaDoPedido(codigo: String, mensagem: String, pedido: String)
}

public enum RecusaDaPonte: String, Error, Sendable {
    case origemRecusada = "origem_recusada"
    case mensagemInvalida = "mensagem_invalida"
    case grandeDemais = "grande_demais"
    case contratoDesconhecido = "contrato_desconhecido"
    case tipoDesconhecido = "tipo_desconhecido"
    case campoInvalido = "campo_invalido"
}

public enum PedidoDoMotorNaPonte: Sendable, Equatable {
    case ler(depois: String?, revisao: String?)
    case gravar(revisao: String, mudancas: Data)
    case receber(pedido: String, cursor: String?)
}

public enum PedidoDaCopiaNaPonte: Sendable, Equatable {
    case motor(PedidoDoMotorNaPonte)
    case situacao
    case capaLer
    case capaGuardarNativa(id: UUID, transferencia: UUID, versao: Int, focoX: Int, focoY: Int)
    case areasLer
    case menuLer
    case menuGuardar(preferencia: Data)
    case capaGuardar(id: UUID, versao: Int, focoX: Int, focoY: Int, tipo: String, bytes: Data)
    case ler(leitura: UUID?, pagina: Int)
    case recuperar
}

public enum PedidoDeSaida: Sendable, Equatable {
    case situacao
    /// `vistas` é o número que a pessoa tinha à frente ao escolher sair. Nulo quando ela escolheu
    /// sem a contagem ser conhecida.
    case sair(vistas: Int?)
}

public struct AvisoDeDiagnostico: Sendable, Equatable {
    public enum Codigo: String, Sendable {
        case falhaInterface = "falha_interface"
    }

    public enum Tela: String, Sendable {
        case painel, tarefas, habitos, agenda, financas, biblioteca, estudos, drive, ajustes, perfil, conexoes, entrada
        case desconhecida = "nao_encontrado"
    }

    public let codigo: Codigo
    public let tela: Tela

    public init(codigo: Codigo, tela: Tela) {
        self.codigo = codigo
        self.tela = tela
    }
}

/// A versão do app: o que há de novo, instalar ou deixar para depois.
public enum PedidoDeAtualizacao: String, Sendable, Equatable {
    case situacao, atualizar, adiar
}

/// Os alertas deste Mac: a permissão do macOS e as duas escolhas da pessoa.
public enum PedidoDeAlertas: String, Sendable, Equatable {
    case situacao, pedir, ligar, desligar, mostrarTitulo, esconderTitulo
}

public struct ResumoDaBarra: Sendable, Equatable {
    public struct Tarefa: Sendable, Equatable {
        public let id: String
        public let titulo: String
        public init(id: String, titulo: String) { (self.id, self.titulo) = (id, titulo) }
    }
    public struct Proximo: Sendable, Equatable {
        public let inicio: String
        public let titulo: String?
        /// Quando a cópia foi lida, só quando o Mac está sem internet.
        public let copiado: String?
        public init(inicio: String, titulo: String?, copiado: String? = nil) {
            (self.inicio, self.titulo, self.copiado) = (inicio, titulo, copiado)
        }
    }
    public let titular: String
    public let abertas: Int
    public let concluidas: Int
    public let proximo: Proximo?
    public let semInternet: Bool
    public let tarefas: [Tarefa]
    public let tituloProprio: String?
    public let proximoDaCopia: Bool
    public init(titular: String, abertas: Int, concluidas: Int, proximo: Proximo?, semInternet: Bool = false,
                tarefas: [Tarefa] = [], tituloProprio: String? = nil, proximoDaCopia: Bool = false) {
        (self.titular, self.abertas, self.concluidas, self.proximo, self.semInternet, self.tarefas, self.tituloProprio, self.proximoDaCopia) = (titular, abertas, concluidas, proximo, semInternet, tarefas, tituloProprio, proximoDaCopia)
    }
}

public enum PedidoDaPonte: Sendable, Equatable {
    case consultar(nome: String, parametros: [String: String] = [:])
    /// Várias consultas num pedido só (ADR 0134).
    case consultarEmLote([ConsultaDaPonte])
    /// Só a leitura de extrato leva um arquivo em memória no corpo.
    case preverExtrato(corpo: Data)
    /// A tela pergunta para qual conta foi montada. Não diz nada: quem sabe é o app.
    case conta
    /// O envelope de `sync/v1`, já conferido, como JSON.
    case enviar(operacao: Data)
    /// Entrada e autorização privadas só passam em memória, pela rede nativa.
    case privada(nome: String, entrada: Data)
    /// Onde a entrada está, e o que a página pode pedir dela: nenhum leva mais nada.
    case acesso
    case entrar
    case cancelarEntrada
    case abrirAceite
    case abrirDriveGoogle
    case abrirAgendaGoogle
    case abrirCriacaoDeConta
    case abrirConfirmacaoDeEmail
    case abrirConexoes
    /// A entrada dentro do app (ADR 0141). A senha passa em memória: sem cópia, fila ou registro.
    case entradaDoApp
    case entrarComSenha(PedidoComSenha)
    case criarConta(PedidoComSenha)
    case recuperarSenha(email: String, desafio: DesafioRespondido?)
    /// A chave colada no app (ADR 0145). Como a senha: em memória, sem cópia, fila ou registro.
    case conectarPorChave(PedidoComChave)
    case abrirDocumento(DocumentoDoApp)
    case copia(PedidoDaCopiaNaPonte)
    case diagnostico(AvisoDeDiagnostico)
    case drive(PedidoDoDrive)
    case saida(PedidoDeSaida)
    case atualizacao(PedidoDeAtualizacao)
    case alertas(PedidoDeAlertas)
    case resumoDaBarra(ResumoDaBarra)
    case widget(acao: String)
    case ajustesDaCaptura
    /// Os comandos que a tela oferece agora, para o menu.
    case comandos([ComandoDoMenu])
}

public struct ConsultaDaPonte: Sendable, Equatable {
    public let nome: String
    public let parametros: [String: String]
    public init(_ nome: String, parametros: [String: String] = [:]) {
        self.nome = nome
        self.parametros = parametros
    }
}

public struct ComandoDoMenu: Sendable, Equatable {
    public let id: String
    public let nome: String
    /// Como a página escreve a combinação, como `Alt+Shift+KeyT`. Nulo sem atalho.
    public let atalho: String?

    public init(id: String, nome: String, atalho: String?) {
        (self.id, self.nome, self.atalho) = (id, nome, atalho)
    }
}

public enum Ponte {
    public static let contrato = "ponte-mac/v1"
    public static let limite = 1_048_576
    static let profundidade = 32
    private static let formatoDeIdentificador =
        "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"
    private static let formatoDeMes = "[0-9]{4}-(?:0[1-9]|1[0-2])"
    private static let formatoDeTipo = "[a-z][a-z_]{0,39}"
    /// Sem estes, o pedido com parâmetros não diz o que ler.
    private static let parametrosObrigatorios = [

        "curso": ["id"],
        "perguntaLivre": ["id", "pergunta"],
        "previaDaRegra": ["model", "scope"],
        "catalogoClickUp": ["conexao"], "calendariosDoGoogle": ["conexao"],
        "previaDoPlano": ["pedido"], "planoDeEstudos": ["id"], "planoNaExclusaoDoCurso": ["id"],

        "historicoDeDelegacoesDoProjeto": ["id"],

        "arquivosGoogle": ["conexao"], "navegarDriveGoogle": ["conexao"],
        "eventosDoGoogle": ["conexao"],
        "fotoDoParticipante": ["conexao", "evento", "indice"],
        "avisoDoItem": ["tipo", "id"], "historicoDeLeitura": ["id"], "faturasDoCartao": ["id"],
        "importacoesDeExtrato": ["id"],
        "transcricaoDaOcorrencia": ["calendario", "ocorrencia"],
        "detalheDaTranscricao": ["id"], "trechosDaTranscricao": ["id"], "resumoDaReuniao": ["id"],
        "sugestoesDaReuniao": ["id"], "origemDaReuniao": ["id"],
        "buscar": ["termo"],
        "itensDoProjeto": ["id"], "registrosVinculaveis": ["id"], "projetosDoRegistro": ["tipo", "alvo"],
        "procurarNoClickUp": ["termo"], "tarefaNoClickUp": ["identificador"],
        "leituraAgendaGoogle": ["evento", "alcance"],
        "pendenciaAgendaGoogle": ["evento", "alcance"],
        "pessoasComentarioClickUp": ["tarefa"],
        "configuracaoCriacaoClickUp": ["lista"], "anotacaoClickUp": ["tarefa"],
        "pendentePublicacaoClickUp": ["tipo", "alvo"],
        "alteracaoClickUp": ["tarefa"], "detalheDaOperacao": ["id"],
        "mensagemGmail": ["conta", "mensagem"],
        "metadadosDaCopiaDoGoogle": ["conexao", "item"],
        "candidatosDeVinculoDeTranscricao": ["id"],
    ]
    /// Os parâmetros que cada consulta leva, com o formato de cada um, que também fixa o
    /// tamanho. Consulta fora daqui não leva nenhum.
    private static let parametrosDasConsultas = [
        "historicoDeDelegacoesDoProjeto": ["id": formatoDeIdentificador, "antes": formatoDeIdentificador],
        "arquivosGoogle": ["conexao": formatoDeIdentificador],
        "navegarDriveGoogle": ["conexao": formatoDeIdentificador, "pasta": "[A-Za-z0-9_-]{1,200}", "unidade": "[A-Za-z0-9_-]{1,200}", "nome": #"[\s\S]{1,200}"#, "pagina": #"[\s\S]{1,2000}"#, "listarUnidades": "true|false"],
        "resumoDaReuniao": ["id": formatoDeIdentificador, "estimate": "1"],
        "sugestoesDaReuniao": ["id": formatoDeIdentificador, "estimate": "1"],
        "origemDaReuniao": ["id": formatoDeIdentificador],
        // O texto digitado: o app o manda no corpo do pedido, nunca no endereço.
        "curso": ["id": formatoDeIdentificador],
        "previaDoPlano": ["pedido": #"[\s\S]{1,100000}"#],
        "perguntaLivre": ["id": formatoDeIdentificador, "pergunta": #"[\s\S]{1,2000}"#],
        "procurarCapas": ["title": #"[\s\S]{1,200}"#, "author": #"[\s\S]{1,200}"#, "isbn": "[0-9Xx -]{9,20}"],
        "previaDaRegra": ["model": #"[a-z]+\.[a-z_]+"#, "scope": #"[\s\S]{1,2000}"#],
        "catalogoClickUp": ["conexao": formatoDeIdentificador],
        "calendariosDoGoogle": ["conexao": formatoDeIdentificador],
        "propostasDoAssistente": ["conversa": formatoDeIdentificador, "revelar": formatoDeIdentificador],
        "planoDeEstudos": ["id": formatoDeIdentificador],
        "planoNaExclusaoDoCurso": ["id": formatoDeIdentificador],
        "buscar": ["termo": "(?s:.{1,100})", "grupo": "[a-z0-9_]{1,40}"],
        "procurarNoClickUp": ["termo": #"[\s\S]{2,200}"#, "continuar": "[A-Za-z0-9_-]{1,2000}"],
        "pessoasComentarioClickUp": ["tarefa": formatoDeIdentificador],
        "configuracaoCriacaoClickUp": ["lista": formatoDeIdentificador],
        "pendentePublicacaoClickUp": ["tipo": "comentario|criacao", "alvo": formatoDeIdentificador],
        "anotacaoClickUp": ["tarefa": formatoDeIdentificador],
        "alteracaoClickUp": ["tarefa": formatoDeIdentificador],
        "detalheDaOperacao": ["id": formatoDeIdentificador],
        "tarefaNoClickUp": ["identificador": "[A-Za-z0-9_-]{1,64}", "conexao": formatoDeIdentificador],
        "leituraAgendaGoogle": ["evento": formatoDeIdentificador, "alcance": "este|todos", "original": #"[\s\S]{1,64}"#],
        "pendenciaAgendaGoogle": ["evento": formatoDeIdentificador, "alcance": "este|todos", "original": #"[\s\S]{1,64}"#],
        "pesquisarGmail": ["texto": #"[\s\S]{1,200}"#, "remetente": #"[\s\S]{1,254}"#,
            "depois": "[0-9]{4}-[0-9]{2}-[0-9]{2}", "antes": "[0-9]{4}-[0-9]{2}-[0-9]{2}",
            "comAnexo": "true|false", "listar": "true", "contas": "[0-9a-f-]{36}(?:,[0-9a-f-]{36}){0,2}"],
        "mensagemGmail": ["conta": formatoDeIdentificador, "mensagem": "[A-Za-z0-9_-]{1,200}"],
        "metadadosDaCopiaDoGoogle": ["conexao": formatoDeIdentificador, "item": formatoDeIdentificador],
        "eventosDoGoogle": ["conexao": formatoDeIdentificador, "atualizar": "true|false"],
        "candidatosDeVinculoDeTranscricao": ["id": formatoDeIdentificador],
        "fotoDoParticipante": ["conexao": formatoDeIdentificador, "evento": formatoDeIdentificador, "indice": "0|[1-9][0-9]{0,2}"],
        "transcricaoDaOcorrencia": ["calendario": formatoDeIdentificador, "ocorrencia": #"[\s\S]{1,4096}"#],
        "detalheDaTranscricao": ["id": formatoDeIdentificador],
        "trechosDaTranscricao": ["id": formatoDeIdentificador, "offset": "0|[1-9][0-9]{0,5}"],
        "avisoDoItem": ["tipo": "[a-z]{1,40}", "id": formatoDeIdentificador],
        "contasDoMes": ["mes": formatoDeMes],
        "detalheDaConta": ["id": formatoDeIdentificador],
        "faturasDoCartao": ["id": formatoDeIdentificador],
        "importacoesDeExtrato": ["id": formatoDeIdentificador],
        "capturaDeOrigem": ["id": formatoDeIdentificador],
        "capturas": ["id": formatoDeIdentificador, "antes": formatoDeIdentificador],
        "detalheDaReserva": ["id": formatoDeIdentificador],
        "detalheDaTarefa": ["id": formatoDeIdentificador],
        "detalheDoEvento": ["id": formatoDeIdentificador],
        "detalheDoHabito": ["id": formatoDeIdentificador],
        "detalheDoProjeto": ["id": formatoDeIdentificador],
        "itensDoProjeto": ["id": formatoDeIdentificador, "tipo": formatoDeTipo, "fora": "sim"],
        "projetoDaTarefa": ["id": formatoDeIdentificador],
        "projetosDoRegistro": ["tipo": formatoDeTipo, "alvo": formatoDeIdentificador],
        "registrosVinculaveis": ["id": formatoDeIdentificador, "tipo": formatoDeTipo],
        "extratoDoMes": ["mes": formatoDeMes],
        "gastosDoDia": ["dia": "[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])"],
        "gastosDoPeriodo": ["periodo": "semana|mes"],
        "orcamentoDoMes": ["mes": formatoDeMes],
        "previsaoDoMes": ["mes": formatoDeMes],
        "historicoDeLeitura": [
            "id": formatoDeIdentificador, "registro": formatoDeIdentificador, "offset": "0|[1-9][0-9]{0,15}",
        ],
        "listaDeTarefas": ["status": "open|in_progress|paused|done|cancelled|deleted"],
        "mesDaAgenda": ["date": "[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])"],
        "nota": ["id": formatoDeIdentificador],
        "versoesDaNota": ["id": formatoDeIdentificador],
        "notas": ["notebook": "quick|" + formatoDeIdentificador, "archived": "true|false"],
        "previaDosAvisos": ["fuso": "[A-Za-z0-9_+/-]{1,64}"],
        "reservasDaTarefa": ["id": formatoDeIdentificador],
        "semanaDaAgenda": ["date": "[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])"],
    ]

    private static let consultasPorLote = 20
    /// Só vão sozinhas: texto digitado, leitura de fora, leitura que grava e o Cofre. Uma prova
    /// da tela confere esta lista com o registro dos módulos.
    private static let foraDoLote: Set<String> = [
        "buscar", "navegarDriveGoogle", "procurarNoClickUp", "tarefaNoClickUp", "previaDoPlano",
        "previaDaRegra", "pesquisarGmail", "mensagemGmail", "metadadosDaCopiaDoGoogle",
        "arquivosGoogle", "eventosDoGoogle", "fotoDoParticipante", "itensDoProjeto", "materiaisRecentes",
        "registrosVinculaveis", "situacaoDoCofre", "configuracaoCriacaoClickUp",
        "pessoasComentarioClickUp", "historicoDeDelegacoesDoProjeto",
        "perguntaLivre", "leituraAgendaGoogle", "transcricaoDaOcorrencia", "procurarCapas",
    ]
    /// Vão sozinhas só quando pedem a estimativa do custo, que abre outra transação no serviço.
    private static let foraDoLoteComEstimativa: Set<String> = ["resumoDaReuniao", "sugestoesDaReuniao"]

    public static func ler(_ corpo: Any) -> Result<PedidoDaPonte, RecusaDaPonte> {
        do { return .success(try conferir(corpo)) } catch let recusa as RecusaDaPonte { return .failure(recusa) }
        catch { return .failure(.mensagemInvalida) }
    }

    public static func resposta(_ resultado: ResultadoDoServico, hora: String? = nil,
                                limiteDaResposta: Int = limite) -> [String: Any] {
        /// O limite vale para tudo que volta, erro inclusive: a mensagem vem do serviço.
        func com(_ campos: [String: Any]) -> [String: Any] {
            var resposta = campos.merging(["contract": contrato]) { $1 }
            resposta["server_time"] = hora
            if let tamanho = tamanho(resposta), tamanho <= limiteDaResposta { return resposta }
            resposta["ok"] = false
            resposta["data"] = nil
            resposta["receipt"] = nil
            resposta["error"] = [
                "code": "grande_demais", "message": "A resposta é grande demais para abrir aqui.",
            ]
            return resposta
        }
        func falha(_ codigo: String, _ mensagem: String) -> [String: Any] {
            com(["ok": false, "error": ["code": codigo, "message": mensagem]])
        }
        let semResposta = ("sem_resposta", "Sem resposta. Confira a conexão e tente de novo.")
        let chave: String
        let json: Data
        switch resultado {
        case .falha(let codigo, let mensagem): return falha(codigo, mensagem)
        case .falhaDoPedido(let codigo, let mensagem, let pedido):
            var resposta = falha(codigo, mensagem)
            if casa(pedido, formatoDeIdentificador) { resposta["request_id"] = pedido }
            return resposta
        case .conta(let conta):
            // Um e-mail ou um nome no lugar do identificador não chega à página.
            guard casa(conta, "[A-Za-z0-9_-]{1,64}") else { return falha(semResposta.0, semResposta.1) }
            return com(["ok": true, "account": conta])
        case .dados(let dados): (chave, json) = ("data", dados)
        case .recibo(let dados): (chave, json) = ("receipt", dados)
        }
        guard let valor = try? JSONSerialization.jsonObject(with: json, options: [.fragmentsAllowed]) else {
            return falha(semResposta.0, semResposta.1)
        }
        return com(["ok": true, chave: valor])
    }

    /// Uma resposta por consulta, na ordem do pedido, cada uma com o limite de quando vai sozinha.
    public static func resposta(lote respostas: [RespostaDoServico]) -> [String: Any] {
        let itens: [[String: Any]] = respostas.map {
            let sozinha = resposta($0.resultado)
            if sozinha["ok"] as? Bool == true, let dados = sozinha["data"] { return ["data": dados] }
            var item: [String: Any] = ["error": sozinha["error"] ?? [:]]
            item["request_id"] = sozinha["request_id"]
            return item
        }
        // Não se chama "resposta": o Xcode 26 leria a chamada da função, acima, como esta variável.
        var envelope: [String: Any] = ["contract": contrato, "ok": true, "data": itens]
        envelope["server_time"] = respostas.lazy.compactMap(\.hora).first
        return envelope
    }

    /// O que a pessoa lê quando o serviço é deste Mac e não responde: não é a internet.
    public static let servicoParado =
        "Serviço deste Mac parado. Abra “Ligar o serviço”, na pasta Aplicativos do seu usuário, e espere aparecer que está no ar."

    /// Troca a frase de "sem internet" da resposta, sozinha ou em lote. O código continua o mesmo:
    /// é por ele que o app usa a cópia e guarda na fila.
    public static func comServicoParado(_ resposta: Any?) -> Any? {
        guard var campos = resposta as? [String: Any] else { return resposta }
        func trocar(_ item: [String: Any]) -> [String: Any] {
            guard var erro = item["error"] as? [String: Any], erro["code"] as? String == "sem_internet"
            else { return item }
            erro["message"] = servicoParado
            var novo = item
            novo["error"] = erro
            return novo
        }
        campos = trocar(campos)
        if let itens = campos["data"] as? [[String: Any]] { campos["data"] = itens.map(trocar) }
        return campos
    }

    public static func resposta(_ situacao: SituacaoDoAcesso) -> [String: Any] {
        var acesso = ["status": situacao.estado.rawValue]
        acesso["notice"] = situacao.aviso?.rawValue
        return ["contract": contrato, "ok": true, "access": acesso]
    }

    public static func resposta(_ recusa: RecusaDaEntrada) -> [String: Any] {
        var erro: [String: Any] = ["code": recusa.codigo, "message": recusa.mensagem]
        erro["campo"] = recusa.campo
        if let desafio = recusa.desafio {
            erro["desafio"] = ["token": desafio.token, "pergunta": desafio.pergunta]
        }
        if let textos = recusa.textos {
            erro["textos"] = textos.map { ["documento": $0.documento, "versao": $0.versao] as [String: Any] }
        }
        return ["contract": contrato, "ok": false, "error": erro]
    }

    public static func resposta(_ opcoes: OpcoesDaEntrada) -> [String: Any] {
        switch opcoes {
        case .recusa(let recusa): return resposta(recusa)
        case .abertas(let cadastro, let textos, let semEnvio):
            var dados: [String: Any] = [
                "cadastro": cadastro ? "aberto" : "fechado",
                "textos": textos.map { ["documento": $0.documento, "versao": $0.versao] as [String: Any] },
            ]
            if semEnvio { dados["envio"] = "desligado" }
            return ["contract": contrato, "ok": true, "data": dados]
        }
    }

    /// Cada campo conferido no tipo e no tamanho. Quem julga o conteúdo é o serviço.
    private static func conferirEntrada(_ tipo: String, _ pedido: [String: Any]) throws -> PedidoDaPonte {
        guard campos(pedido, ["contract", "type", "input"]), let dados = pedido["input"] as? [String: Any],
            let email = digitado(dados["email"], ate: 320)
        else { throw RecusaDaPonte.campoInvalido }
        let desafio: DesafioRespondido?
        if let valor = dados["desafio"] {
            guard let lido = valor as? [String: Any], campos(lido, ["token", "resposta"]),
                let token = digitado(lido["token"], ate: 256),
                let resposta = digitado(lido["resposta"], ate: 64)
            else { throw RecusaDaPonte.campoInvalido }
            desafio = DesafioRespondido(token: token, resposta: resposta)
        } else {
            desafio = nil
        }
        let presentes = Set(dados.keys)
        if tipo == "recuperarSenha" {
            guard presentes.isSubset(of: ["email", "desafio"]) else { throw RecusaDaPonte.campoInvalido }
            return .recuperarSenha(email: email, desafio: desafio)
        }
        let nova = tipo == "criarConta"
        let permitidos: Set<String> = nova
            ? ["nome", "email", "senha", "aceite", "desafio", "fuso"]
            : ["email", "senha", "aceite", "desafio"]
        guard presentes.isSubset(of: permitidos),
            let senha = digitado(dados["senha"], ate: 1024), !senha.unicodeScalars.contains("\0")
        else { throw RecusaDaPonte.campoInvalido }
        var aceite: [String: Int]?
        if let valor = dados["aceite"] {
            guard let marcados = valor as? [String: Any], (1...8).contains(marcados.count) else {
                throw RecusaDaPonte.campoInvalido
            }
            aceite = try marcados.reduce(into: [:]) { lidos, marcado in
                guard casa(marcado.key, "[a-z_]{1,40}"), let versao = versao(marcado.value)
                else { throw RecusaDaPonte.campoInvalido }
                lidos[marcado.key] = versao
            }
        }
        if !nova {
            return .entrarComSenha(PedidoComSenha(email: email, senha: senha, aceite: aceite, desafio: desafio))
        }
        guard let nome = digitado(dados["nome"], ate: 400), aceite != nil else {
            throw RecusaDaPonte.campoInvalido
        }
        var fuso: String?
        if let valor = dados["fuso"] {
            guard let lido = valor as? String, casa(lido, "[A-Za-z0-9_+/-]{1,64}") else {
                throw RecusaDaPonte.campoInvalido
            }
            fuso = lido
        }
        return .criarConta(PedidoComSenha(
            nome: nome, email: email, senha: senha, aceite: aceite, desafio: desafio, fuso: fuso))
    }

    /// A forma da chave quem julga é o serviço: aqui só o tipo e o tamanho de cada campo.
    private static func conferirChave(_ pedido: [String: Any]) throws -> PedidoComChave {
        guard campos(pedido, ["contract", "type", "input"]), let dados = pedido["input"] as? [String: Any],
            Set(dados.keys).subtracting(["reconectar", "trazer"]) == ["servico", "chave", "permissoes"],
            let servico = dados["servico"] as? String, casa(servico, "[a-z]{1,32}"),
            let chave = digitado(dados["chave"], ate: 400), !chave.unicodeScalars.contains("\0"),
            let permissoes = dados["permissoes"] as? [String], (1...10).contains(permissoes.count),
            permissoes.allSatisfy({ casa($0, "[a-z_]{1,100}") })
        else { throw RecusaDaPonte.campoInvalido }
        var reconectar: String?
        if let valor = dados["reconectar"] {
            guard let lido = valor as? String,
                casa(lido, "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
            else { throw RecusaDaPonte.campoInvalido }
            reconectar = lido
        }
        var trazer = false
        if let valor = dados["trazer"] {
            // Um número 1 também vira `Bool` na leitura do JSON: só o tipo de sim ou não vale.
            guard let numero = valor as? NSNumber, CFGetTypeID(numero) == CFBooleanGetTypeID(),
                numero.boolValue
            else { throw RecusaDaPonte.campoInvalido }
            trazer = true
        }
        return PedidoComChave(
            servico: servico, chave: chave, permissoes: permissoes, reconectar: reconectar,
            trazer: trazer)
    }

    /// Texto não vazio, contado como a página conta.
    private static func digitado(_ valor: Any?, ate maximo: Int) -> String? {
        (valor as? String).flatMap { !$0.isEmpty && $0.utf16.count <= maximo ? $0 : nil }
    }

    private static func versao(_ valor: Any) -> Int? {
        // Sim ou não também chega como `NSNumber`, e viraria a versão 1.
        guard let numero = valor as? NSNumber, CFGetTypeID(numero) != CFBooleanGetTypeID(),
            numero.doubleValue >= 1, numero.doubleValue <= 1_000_000,
            numero.doubleValue == numero.doubleValue.rounded()
        else { return nil }
        return numero.intValue
    }

    /// Só a prévia e a importação do extrato levam um arquivo, e têm folga para 2 MB em base64.
    private static func limiteDoPedido(_ pedido: [String: Any]) -> Int {
        switch pedido["type"] as? String {
        case "preverExtrato": 2_683_052
        case "enviar" where (pedido["operation"] as? [String: Any])?["command"] as? String == "importarExtrato":
            4_000_000
        default: limite
        }
    }

    private static func conferir(_ corpo: Any) throws -> PedidoDaPonte {
        guard let pedido = corpo as? [String: Any], cabe(pedido, niveis: profundidade),
            let bytes = tamanho(pedido)
        else { throw RecusaDaPonte.mensagemInvalida }
        guard bytes <= limiteDoPedido(pedido) else { throw RecusaDaPonte.grandeDemais }
        guard pedido["contract"] as? String == contrato else { throw RecusaDaPonte.contratoDesconhecido }
        if let tipo = pedido["type"] as? String, PedidoDoDrive.tipos.contains(tipo) {
            return .drive(try PedidoDoDrive.ler(tipo, pedido))
        }
        switch pedido["type"] as? String {
        case "preverExtrato":
            guard campos(pedido, ["contract", "type", "body"]),
                let corpo = pedido["body"] as? [String: Any],
                campos(corpo, ["account_id", "format", "content"]) || campos(corpo, ["account_id", "format", "content", "mapping"]),
                let conta = corpo["account_id"] as? String, casa(conta, formatoDeIdentificador),
                let formato = corpo["format"] as? String, ["csv", "ofx"].contains(formato),
                let conteudo = corpo["content"] as? String, conteudo.utf8.count <= 2_666_668,
                let arquivo = Data(base64Encoded: conteudo), arquivo.count <= 2_000_000,
                formato == "ofx" || corpo["mapping"] is [String: Any]
            else { throw RecusaDaPonte.campoInvalido }
            return .preverExtrato(corpo: try JSONSerialization.data(withJSONObject: corpo))
        case "consultarLote":
            guard campos(pedido, ["contract", "type", "queries"]),
                let lista = pedido["queries"] as? [[String: Any]], (1...consultasPorLote).contains(lista.count)
            else { throw RecusaDaPonte.campoInvalido }
            return .consultarEmLote(try lista.map { uma -> ConsultaDaPonte in
                guard campos(uma, ["name"]) || campos(uma, ["name", "params"]),
                    let nome = uma["name"] as? String, casa(nome, "[A-Za-z]{1,64}"), !foraDoLote.contains(nome),
                    let lidos = parametros(uma["params"], de: nome),
                    !(foraDoLoteComEstimativa.contains(nome) && lidos["estimate"] != nil)
                else { throw RecusaDaPonte.campoInvalido }
                return ConsultaDaPonte(nome, parametros: lidos)
            })
        case "consultar":
            let esperados: Set<String> = ["contract", "type", "name"]
            guard campos(pedido, esperados) || campos(pedido, esperados.union(["params"])),
                let nome = pedido["name"] as? String, casa(nome, "[A-Za-z]{1,64}"),
                let lidos = parametros(pedido["params"], de: nome)
            else { throw RecusaDaPonte.campoInvalido }
            return .consultar(nome: nome, parametros: lidos)
        case "diagnostico":
            guard campos(pedido, ["contract", "type", "code", "screen"]),
                let code = pedido["code"] as? String, let codigo = AvisoDeDiagnostico.Codigo(rawValue: code),
                let screen = pedido["screen"] as? String, let tela = AvisoDeDiagnostico.Tela(rawValue: screen)
            else { throw RecusaDaPonte.campoInvalido }
            return .diagnostico(AvisoDeDiagnostico(codigo: codigo, tela: tela))
        case "conta": return try semCampos(pedido, .conta)
        case "acesso": return try semCampos(pedido, .acesso)
        case "entrar": return try semCampos(pedido, .entrar)
        case "cancelarEntrada": return try semCampos(pedido, .cancelarEntrada)
        case "abrirAceite": return try semCampos(pedido, .abrirAceite)
        case "abrirDriveGoogle": return try semCampos(pedido, .abrirDriveGoogle)
        case "abrirAgendaGoogle": return try semCampos(pedido, .abrirAgendaGoogle)
        case "abrirCriacaoDeConta": return try semCampos(pedido, .abrirCriacaoDeConta)
        case "abrirConfirmacaoDeEmail": return try semCampos(pedido, .abrirConfirmacaoDeEmail)
        case "abrirConexoes": return try semCampos(pedido, .abrirConexoes)
        case "entradaDoApp": return try semCampos(pedido, .entradaDoApp)
        case "entrarComSenha": return try conferirEntrada("entrarComSenha", pedido)
        case "criarConta": return try conferirEntrada("criarConta", pedido)
        case "recuperarSenha": return try conferirEntrada("recuperarSenha", pedido)
        case "conectarPorChave": return .conectarPorChave(try conferirChave(pedido))
        case "abrirDocumento":
            guard campos(pedido, ["contract", "type", "document"]),
                let documento = (pedido["document"] as? String).flatMap(DocumentoDoApp.init(rawValue:))
            else { throw RecusaDaPonte.campoInvalido }
            return .abrirDocumento(documento)
        case "copia": return .copia(try conferirCopia(pedido))
        case "privada":
            guard campos(pedido, ["contract", "type", "name", "input"]),
                let nome = pedido["name"] as? String, casa(nome, "[a-z][A-Za-z0-9]{0,63}"),
                let entrada = pedido["input"] as? [String: Any],
                let bytes = tamanho(entrada), bytes <= 256 * 1024
            else { throw RecusaDaPonte.campoInvalido }
            return .privada(nome: nome, entrada: try JSONSerialization.data(withJSONObject: entrada))
        case "enviarPrivado":
            guard campos(pedido, ["contract", "type", "operation"]),
                let operacao = pedido["operation"] as? [String: Any]
            else { throw RecusaDaPonte.campoInvalido }
            if let valor = operacao["authorization"] {
                guard let autorizacao = valor as? String,
                    casa(autorizacao, "[A-Za-z0-9_-]{43}")
                else { throw RecusaDaPonte.campoInvalido }
            }
            var comum = operacao
            comum.removeValue(forKey: "authorization")
            guard envelope(comum) else { throw RecusaDaPonte.campoInvalido }
            return .enviar(operacao: try JSONSerialization.data(withJSONObject: operacao))
        case "saida": return .saida(try conferirSaida(pedido))
        case "atualizacao":
            guard campos(pedido, ["contract", "type", "action"]),
                let acao = (pedido["action"] as? String).flatMap(PedidoDeAtualizacao.init(rawValue:))
            else { throw RecusaDaPonte.campoInvalido }
            return .atualizacao(acao)
        case "alertas":
            guard campos(pedido, ["contract", "type", "action"]),
                let acao = (pedido["action"] as? String).flatMap(PedidoDeAlertas.init(rawValue:))
            else { throw RecusaDaPonte.campoInvalido }
            return .alertas(acao)
        case "widget":
            guard campos(pedido, ["contract", "type", "action"]),
                  let acao = pedido["action"] as? String, ["situacao", "ajustes"].contains(acao)
            else { throw RecusaDaPonte.campoInvalido }
            return .widget(acao: acao)
        case "ajustesDaCaptura":
            guard campos(pedido, ["contract", "type"]) else { throw RecusaDaPonte.campoInvalido }
            return .ajustesDaCaptura
        case "comandos":
            guard campos(pedido, ["contract", "type", "commands"]),
                let lista = pedido["commands"] as? [[String: Any]], lista.count <= 60
            else { throw RecusaDaPonte.campoInvalido }
            return .comandos(try lista.map { um in
                guard campos(um, ["id", "name", "shortcut"]),
                    let id = um["id"] as? String, casa(id, #"[a-z]{1,30}\.[a-z0-9_-]{1,40}"#),
                    let nome = um["name"] as? String, !nome.isEmpty, nome.unicodeScalars.count <= 80,
                    um["shortcut"] is NSNull
                        || texto(um["shortcut"], #"(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Meta\+)?[A-Za-z0-9]{1,12}"#)
                else { throw RecusaDaPonte.campoInvalido }
                return ComandoDoMenu(id: id, nome: nome, atalho: um["shortcut"] as? String)
            })
        case "resumoDaBarra":
            let basicos: Set<String> = ["contract", "type", "account", "open", "completed", "next"]
            var esperados = basicos
            if pedido["tasks"] != nil { esperados.insert("tasks") }
            if pedido["own_title"] != nil { esperados.insert("own_title") }
            if pedido["copy_next"] != nil { esperados.insert("copy_next") }
            guard campos(pedido, esperados),
                  pedido["copy_next"] == nil || (pedido["copy_next"] as? NSNumber).map({ CFGetTypeID($0) == CFBooleanGetTypeID() }) == true,
                  pedido["own_title"] == nil || pedido["own_title"] is NSNull || (pedido["own_title"] as? String).map({ $0.unicodeScalars.count <= 200 }) == true,
                  let titular = pedido["account"] as? String, casa(titular, "[A-Za-z0-9_-]{1,64}"),
                  let abertas = contagem(pedido["open"]), let concluidas = contagem(pedido["completed"])
            else { throw RecusaDaPonte.campoInvalido }
            var proximo: ResumoDaBarra.Proximo?
            let semInternet = pedido["next"] as? String == "sem_internet"
            if !(pedido["next"] is NSNull) && !semInternet {
                guard let valor = pedido["next"] as? [String: Any],
                      campos(valor, ["start", "title"]) || campos(valor, ["start", "title", "copied"]),
                      valor["copied"] == nil || (valor["copied"] as? String).map({
                          casa($0, #"((0[1-9]|[12][0-9]|3[01])/(0[1-9]|1[0-2]) )?([01][0-9]|2[0-3]):[0-5][0-9]"#)
                      }) == true,
                      let inicio = valor["start"] as? String,
                      casa(inicio, #"([01][0-9]|2[0-3]):[0-5][0-9]"#),
                      valor["title"] is NSNull || (valor["title"] as? String).map({ $0.unicodeScalars.count <= 200 }) == true
                else { throw RecusaDaPonte.campoInvalido }
                proximo = .init(inicio: inicio, titulo: valor["title"] as? String,
                                copiado: valor["copied"] as? String)
            }
            var tarefas: [ResumoDaBarra.Tarefa] = []
            if let lidas = pedido["tasks"] {
                guard let lista = lidas as? [[String: Any]], lista.count <= 8 else { throw RecusaDaPonte.campoInvalido }
                for item in lista {
                    guard campos(item, ["id", "title"]), let id = item["id"] as? String,
                          identificador(id), let titulo = item["title"] as? String,
                          titulo.unicodeScalars.count <= 200 else { throw RecusaDaPonte.campoInvalido }
                    tarefas.append(.init(id: id, titulo: titulo))
                }
            }
            return .resumoDaBarra(.init(titular: titular, abertas: abertas, concluidas: concluidas,
                                       proximo: proximo, semInternet: semInternet, tarefas: tarefas,
                                       tituloProprio: pedido["own_title"] as? String,
                                       proximoDaCopia: pedido["copy_next"] as? Bool ?? false))
        case "enviar":
            guard campos(pedido, ["contract", "type", "operation"]),
                let operacao = pedido["operation"] as? [String: Any], envelope(operacao)
            else { throw RecusaDaPonte.campoInvalido }
            return .enviar(operacao: try JSONSerialization.data(withJSONObject: operacao))
        default:
            throw RecusaDaPonte.tipoDesconhecido
        }
    }

    private static func conferirCopia(_ pedido: [String: Any]) throws -> PedidoDaCopiaNaPonte {
        let basicos: Set<String> = ["contract", "type", "action"]
        switch pedido["action"] as? String {
        case "motorLer" where campos(pedido, basicos.union(["depois", "revisao"])):
            let depois = pedido["depois"] as? String
            let revisao = pedido["revisao"] as? String
            guard (pedido["depois"] is NSNull || depois.map(idDoArmazem) == true),
                  (pedido["revisao"] is NSNull || identificador(revisao)),
                  depois == nil || revisao != nil else { throw RecusaDaPonte.campoInvalido }
            return .motor(.ler(depois: depois, revisao: revisao))
        case "motorGravar" where campos(pedido, basicos.union(["revisao", "mudancas"])):
            guard let revisao = pedido["revisao"] as? String, identificador(revisao),
                let mudancas = pedido["mudancas"] as? [[String: Any]], !mudancas.isEmpty,
                mudancas.allSatisfy(mudancaDoMotor)
            else { throw RecusaDaPonte.campoInvalido }
            return .motor(.gravar(revisao: revisao, mudancas: try JSONSerialization.data(withJSONObject: mudancas)))
        case "motorReceber" where campos(pedido, basicos.union(["recebimento"])):
            guard let recebimento = pedido["recebimento"] as? [String: Any],
                campos(recebimento, ["contract", "request_id", "cursor"]),
                recebimento["contract"] as? String == "sync/v1",
                let id = recebimento["request_id"] as? String, identificador(id),
                recebimento["cursor"] is NSNull || texto(recebimento["cursor"], "[A-Za-z0-9_.-]{0,1024}")
            else { throw RecusaDaPonte.campoInvalido }
            return .motor(.receber(pedido: id, cursor: recebimento["cursor"] as? String))
        case "capaGuardar" where campos(pedido, basicos.union(["image_id", "transfer_id", "version", "focus_x", "focus_y"])):
            guard let escrito = pedido["image_id"] as? String, identificador(escrito), let id = UUID(uuidString: escrito),
                let transferenciaTexto = pedido["transfer_id"] as? String, identificador(transferenciaTexto),
                let transferencia = UUID(uuidString: transferenciaTexto),
                versao(pedido["version"]), let versao = pedido["version"] as? Int,
                let x = pedido["focus_x"] as? NSNumber, CFGetTypeID(x) != CFBooleanGetTypeID(),
                x.doubleValue == Double(x.intValue), (0...10000).contains(x.intValue),
                let y = pedido["focus_y"] as? NSNumber, CFGetTypeID(y) != CFBooleanGetTypeID(),
                y.doubleValue == Double(y.intValue), (0...10000).contains(y.intValue)
            else { throw RecusaDaPonte.campoInvalido }
            return .capaGuardarNativa(id: id, transferencia: transferencia, versao: versao,
                                      focoX: x.intValue, focoY: y.intValue)
        case "capaLer" where campos(pedido, basicos): return .capaLer
        case "areasLer" where campos(pedido, basicos): return .areasLer
        case "menuLer" where campos(pedido, basicos): return .menuLer
        case "menuGuardar" where campos(pedido, basicos.union(["preferencia"])):
            guard let preferencia = pedido["preferencia"] as? [String: Any], formaDoMenu(preferencia)
            else { throw RecusaDaPonte.campoInvalido }
            return .menuGuardar(preferencia: try JSONSerialization.data(withJSONObject: preferencia))
        case "situacao" where campos(pedido, basicos): return .situacao
        case "recuperar" where campos(pedido, basicos): return .recuperar
        case "ler" where campos(pedido, basicos): return .ler(leitura: nil, pagina: 0)
        case "ler" where campos(pedido, basicos.union(["leitura", "pagina"])):
            guard let leitura = pedido["leitura"] as? String, identificador(leitura),
                let id = UUID(uuidString: leitura), versao(pedido["pagina"]), let pagina = pedido["pagina"] as? Int
            else { throw RecusaDaPonte.campoInvalido }
            return .ler(leitura: id, pagina: pagina)
        default: throw RecusaDaPonte.campoInvalido
        }
    }

    private static func conferirSaida(_ pedido: [String: Any]) throws -> PedidoDeSaida {
        let basicos: Set<String> = ["contract", "type", "action"]
        switch pedido["action"] as? String {
        case "situacao" where campos(pedido, basicos): return .situacao
        case "sair" where campos(pedido, basicos.union(["pendencias"])):
            if pedido["pendencias"] is NSNull { return .sair(vistas: nil) }
            guard let numero = pedido["pendencias"] as? NSNumber, numero.doubleValue == 0 || versao(numero),
                CFGetTypeID(numero) != CFBooleanGetTypeID()
            else { throw RecusaDaPonte.campoInvalido }
            return .sair(vistas: numero.intValue)
        default: throw RecusaDaPonte.campoInvalido
        }
    }

    private static func idDoArmazem(_ id: String) -> Bool {
        id == "marcos" || casa(id, "fila[.]" + formatoDeIdentificador) ||
            casa(id, "(copia|carga)[.]([A-Za-z0-9_%!~*'()-]{1,240}~)?" + formatoDeIdentificador)
    }

    private static func mudancaDoMotor(_ mudanca: [String: Any]) -> Bool {
        switch mudanca["tipo"] as? String {
        case "gravar":
            return campos(mudanca, ["tipo", "id", "valor"])
                && (mudanca["id"] as? String).map(idDoArmazem) == true
                && mudanca["valor"] is [String: Any]
        case "apagar":
            return campos(mudanca, ["tipo", "id"])
                && (mudanca["id"] as? String).map(idDoArmazem) == true
                && mudanca["id"] as? String != "marcos"
        case "publicar_carga", "descartar_carga":
            return campos(mudanca, ["tipo"])
        default: return false
        }
    }

    private static func semCampos(_ pedido: [String: Any], _ lido: PedidoDaPonte) throws
        -> PedidoDaPonte
    {
        guard campos(pedido, ["contract", "type"]) else { throw RecusaDaPonte.campoInvalido }
        return lido
    }

    /// Vazio quando o pedido não traz parâmetros; nulo quando traz o que a lista não tem.
    private static func parametros(_ valor: Any?, de consulta: String) -> [String: String]? {
        guard let valor else {
            return ["resumoDaReuniao", "sugestoesDaReuniao", "metadadosDaCopiaDoGoogle", "transcricaoDaOcorrencia"].contains(consulta) ? nil : [:]
        }
        guard let pedidos = valor as? [String: Any], !pedidos.isEmpty,
            let lista = parametrosDasConsultas[consulta]
        else { return nil }
        guard (parametrosObrigatorios[consulta] ?? []).allSatisfy({ pedidos[$0] != nil }) else { return nil }
        var lidos: [String: String] = [:]
        for (nome, valor) in pedidos {
            guard let formato = lista[nome], let escrito = valor as? String, casa(escrito, formato)
            else { return nil }
            lidos[nome] = escrito
        }
        return lidos
    }

    private static let camposDoEnvelope: Set<String> = [
        "contract", "command", "operation_id", "entity_id", "observed_version", "after", "changes",
        "created_at",
    ]

    private static func envelope(_ operacao: [String: Any]) -> Bool {
        guard campos(operacao, camposDoEnvelope),
            operacao["contract"] as? String == "sync/v1",
            texto(operacao["command"], "[a-z][A-Za-z]{0,63}"),
            identificador(operacao["operation_id"]), identificador(operacao["entity_id"]),
            operacao["observed_version"] is NSNull || versao(operacao["observed_version"]),
            operacao["after"] is NSNull || identificador(operacao["after"]),
            texto(operacao["created_at"], #"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})"#),
            let mudancas = operacao["changes"] as? [String: Any], mudancas.count <= 64
        else { return false }
        return mudancas.allSatisfy { nome, valor in
            guard casa(nome, "[a-z][a-z0-9_]{0,63}"), let mudanca = valor as? [String: Any] else {
                return false
            }
            return mudanca["next"] != nil && mudanca.keys.allSatisfy { $0 == "next" || $0 == "seen" }
        }
    }

    private static func campos(_ objeto: [String: Any], _ esperados: Set<String>) -> Bool {
        Set(objeto.keys) == esperados
    }

    /// Só a forma. As listas fechadas são conferidas ao guardar e pelo serviço.
    private static func formaDoMenu(_ menu: [String: Any]) -> Bool {
        let codigo = "[a-z_]{1,32}"
        func codigos(_ valor: Any?, maximo: Int) -> Bool {
            guard let lista = valor as? [Any], lista.count <= maximo else { return false }
            return lista.allSatisfy { texto($0, codigo) }
        }
        guard campos(menu, ["format", "menu_shortcuts", "collapsed_groups", "summaries"]),
              texto(menu["format"], codigo),
              codigos(menu["menu_shortcuts"], maximo: 5), codigos(menu["collapsed_groups"], maximo: 3),
              let resumos = menu["summaries"] as? NSNumber else { return false }
        // Um número 1 também vira `Bool` na leitura do JSON: só o tipo de sim ou não vale.
        return CFGetTypeID(resumos) == CFBooleanGetTypeID()
    }

    /// A expressão vale para o texto inteiro. Com `^…$`, uma quebra de linha no fim passaria.
    private static func casa(_ texto: String, _ expressao: String) -> Bool {
        Expressao.casa(texto, expressao)
    }

    private static func texto(_ valor: Any?, _ expressao: String) -> Bool {
        (valor as? String).map { casa($0, expressao) } ?? false
    }

    private static func identificador(_ valor: Any?) -> Bool {
        texto(valor, formatoDeIdentificador)
    }

    private static func contagem(_ valor: Any?) -> Int? {
        guard let numero = valor as? NSNumber, CFGetTypeID(numero) != CFBooleanGetTypeID(),
              numero.doubleValue >= 0, numero.doubleValue <= 1_000_000,
              numero.doubleValue == numero.doubleValue.rounded() else { return nil }
        return numero.intValue
    }

    /// Sim ou não chega como `NSNumber` também: o tipo é o que separa.
    private static func versao(_ valor: Any?) -> Bool {
        guard let numero = valor as? NSNumber, CFGetTypeID(numero) != CFBooleanGetTypeID() else {
            return false
        }
        let real = numero.doubleValue
        return real >= 1 && real == real.rounded() && real <= 9_007_199_254_740_991
    }

    /// Antes de serializar: a serialização é recursiva, e um valor fundo demais a derrubaria.
    private static func cabe(_ valor: Any, niveis: Int) -> Bool {
        let filhos: [Any]
        switch valor {
        case let objeto as [String: Any]: filhos = Array(objeto.values)
        case let lista as [Any]: filhos = lista
        default: return true
        }
        return niveis > 0 && filhos.allSatisfy { cabe($0, niveis: niveis - 1) }
    }

    private static func tamanho(_ valor: [String: Any]) -> Int? {
        // `isValidJSONObject` recusa Date e NaN, que fariam a serialização derrubar o app.
        guard JSONSerialization.isValidJSONObject(valor) else { return nil }
        return try? JSONSerialization.data(withJSONObject: valor, options: [.withoutEscapingSlashes]).count
    }
}

/// De onde a ponte busca: hoje a API pela rede nativa; com a cópia local, também o SQLite.
/// O que o serviço respondeu e a hora que ele disse, para as telas acertarem o relógio.
public struct RespostaDoServico: Sendable, Equatable {
    public let resultado: ResultadoDoServico
    /// ISO 8601 em UTC. Nulo quando o pedido não chegou a um serviço.
    public let hora: String?

    public init(_ resultado: ResultadoDoServico, hora: String? = nil) {
        self.resultado = resultado
        self.hora = hora
    }
}

public protocol Servico: Sendable {
    /// `tela` conta os documentos carregados na janela: cada um nasce para uma conta só, e o
    /// pedido de um que já foi trocado não vale.
    func consultar(_ nome: String, parametros: [String: String], tela: Int) async -> RespostaDoServico
    /// Na ordem pedida, uma resposta para cada consulta.
    func consultarEmLote(_ consultas: [ConsultaDaPonte], tela: Int) async -> [RespostaDoServico]
    /// Prévia sem gravação e sem guardar o arquivo.
    func preverExtrato(_ corpo: Data, tela: Int) async -> RespostaDoServico
    /// A conta da sessão em uso. A tela que a recebe fica presa a ela.
    func conta(tela: Int) async -> RespostaDoServico
    /// `operacao` é o envelope de `sync/v1` em JSON.
    func enviar(_ operacao: Data, tela: Int) async -> RespostaDoServico
    func privada(_ nome: String, entrada: Data, tela: Int) async -> RespostaDoServico
    /// Conecta um serviço pela chave colada. Pede rede: não há fila nem nova tentativa.
    func conectarPorChave(_ pedido: PedidoComChave, tela: Int) async -> RespostaDoServico
    func diagnosticar(_ aviso: AvisoDeDiagnostico, tela: Int) async
    /// A imagem da capa escolhida, pedida pela rota local (ADR 0147).
    func capa(_ numero: Int, tela: Int) async -> CapaDoServico
}

public extension Servico {
    /// Quem não junta pede uma a uma.
    func consultarEmLote(_ consultas: [ConsultaDaPonte], tela: Int) async -> [RespostaDoServico] {
        var respostas: [RespostaDoServico] = []
        for uma in consultas {
            respostas.append(await consultar(uma.nome, parametros: uma.parametros, tela: tela))
        }
        return respostas
    }
    func privada(_ nome: String, entrada: Data, tela: Int) async -> RespostaDoServico {
        RespostaDoServico(.falha(codigo: "indisponivel", mensagem: "Não foi possível concluir agora."))
    }
    func preverExtrato(_ corpo: Data, tela: Int) async -> RespostaDoServico {
        RespostaDoServico(.falha(codigo: "indisponivel", mensagem: "A prévia não está disponível."))
    }
    func conectarPorChave(_ pedido: PedidoComChave, tela: Int) async -> RespostaDoServico {
        RespostaDoServico(.falha(codigo: "indisponivel", mensagem: "Não foi possível concluir agora."))
    }
    func diagnosticar(_ aviso: AvisoDeDiagnostico, tela: Int) async {}
    func capa(_ numero: Int, tela: Int) async -> CapaDoServico { .semImagem(status: 503) }
}
