import Foundation

/// O que passa do serviço para a página (`contracts/ponte-mac/v1`). De um erro, só o código de
/// uma lista conhecida, com a frase daqui: nenhum texto do serviço. De um sucesso, só os campos
/// do contrato, cada um no formato dele; o que vier a mais fica.
enum RespostaDoContrato {
    static let frases = [
        "invalido": "Confira os campos e tente de novo.",
        "sem_sessao": "Entre de novo para continuar.",
        "sem_permissao": "Este acesso não permite essa ação.",
        "aceite_pendente": "Há um texto novo para aceitar.",
        "nao_encontrado": "Registro não encontrado.",
        "conflito_de_recibo": "Esta operação já foi enviada com outro conteúdo.",
        "operacao_anterior_desconhecida": "Envie antes a alteração anterior e tente de novo.",
        "app_desatualizado": "Atualize o app para continuar.",
        "indisponivel": "Não foi possível concluir agora. Tente de novo.",
    ]

    /// O recibo que não foi aplicado diz o porquê por um código, com a frase daqui.
    private static let frasesDoRecibo = [
        "invalido": "Confira os campos e tente de novo.",
        "nao_encontrado": "Registro não encontrado.",
        "versao_antiga": "Isto mudou em outro lugar. Confira e tente de novo.",
        "operacao_anterior_sem_efeito": "A alteração anterior não foi aplicada. Escolha o que manter.",
        "ainda_pode_concluir": "A ação anterior ainda pode terminar. Aguarde um instante.",
        "confirmar_volta_de_paginas": "Confirme que deseja voltar páginas.",
        "pagina_acima_do_total": "A página não pode passar do total do livro.",
        "situacao_invalida": "Essa mudança de situação não está disponível.",
    ]

    indirect enum Formato: Sendable {
        case texto
        /// De zero para cima.
        case inteiro
        case numero(ClosedRange<Double>)
        /// De um para cima: versão e número de mudança.
        case positivo
        case logico
        /// Texto, número, sim ou não, ou nada: o valor atual de um campo em conflito.
        case simples
        case como(String)
        case um([String])
        case nulavel(Formato)
        case lista(Formato, quantidade: Int? = nil)
        case objeto([String: Formato], opcionais: [String: Formato] = [:])

        /// Nulo: fora do formato, e a resposta inteira não passa.
        func ler(_ valor: Any) -> Any? {
            switch self {
            case .texto: return valor as? String
            case .inteiro: return Self.inteiro(valor, aPartirDe: 0)
            case .numero(let limites):
                guard !Self.ehSimOuNao(valor), let numero = valor as? NSNumber,
                    limites.contains(numero.doubleValue)
                else { return nil }
                return numero
            case .positivo: return Self.inteiro(valor, aPartirDe: 1)
            case .logico: return Self.ehSimOuNao(valor) ? valor : nil
            case .simples: return valor is String || valor is NSNumber || valor is NSNull ? valor : nil
            case .como(let expressao):
                return (valor as? String).flatMap { texto in
                    texto.range(of: "\\A(?:\(expressao))\\z", options: .regularExpression) != nil ? texto : nil
                }
            case .um(let opcoes): return (valor as? String).flatMap { opcoes.contains($0) ? $0 : nil }
            case .nulavel(let formato): return valor is NSNull ? valor : formato.ler(valor)
            case .lista(let formato, let quantidade):
                guard let itens = valor as? [Any], quantidade == nil || itens.count == quantidade
                else { return nil }
                let lidos = itens.compactMap(formato.ler)
                return lidos.count == itens.count ? lidos : nil
            case .objeto(let campos, let opcionais):
                guard let objeto = valor as? [String: Any] else { return nil }
                var lido: [String: Any] = [:]
                for (nome, formato) in campos {
                    guard let valor = objeto[nome].flatMap(formato.ler) else { return nil }
                    lido[nome] = valor
                }
                for (nome, formato) in opcionais where objeto[nome] != nil {
                    guard let valor = objeto[nome].flatMap(formato.ler) else { return nil }
                    lido[nome] = valor
                }
                return lido
            }
        }

        private static func inteiro(_ valor: Any, aPartirDe minimo: Int) -> Int? {
            ehSimOuNao(valor) ? nil : (valor as? Int).flatMap { $0 >= minimo ? $0 : nil }
        }

        /// Sim ou não chega como `NSNumber` também: o tipo é o que separa.
        private static func ehSimOuNao(_ valor: Any) -> Bool {
            (valor as? NSNumber).map { CFGetTypeID($0) == CFBooleanGetTypeID() } ?? false
        }
    }

    private static let identificador = Formato.como(
        "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    private static let dia = Formato.como(#"\d{4}-\d{2}-\d{2}"#)
    private static let instante = Formato.como(
        #"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})"#)
    private static let fuso = Formato.como("[A-Za-z0-9_+/-]{1,64}")

    private static let camposDaTarefa: [String: Formato] = [
        "id": identificador, "version": .positivo, "title": .texto, "description": .texto,
        "due_on": .nulavel(dia), "status": .um(["open", "done"]),
    ]
    private static let tarefa = Formato.objeto(camposDaTarefa)
    private static let tarefaDeHoje = Formato.objeto(
        camposDaTarefa.merging(["completed_at": .nulavel(instante), "atrasada": .logico]) { $1 })

    private static let progressoDaLeitura = Formato.objeto([
        "pagina": .nulavel(.inteiro), "percentual": .nulavel(.numero(0...100)),
        "minutos": .inteiro, "lido": .logico,
    ])
    private static let livro = Formato.objeto([
        "id": identificador, "version": .positivo, "title": .texto, "author": .nulavel(.texto),
        "edition": .nulavel(.texto), "page_count": .nulavel(.positivo), "progresso": progressoDaLeitura,
    ])
    private static let diaDaSemanaDeLeitura = Formato.objeto([
        "dia": dia, "minutos": .inteiro, "temRegistro": .logico,
    ])
    private static let semanaDeLeitura = Formato.objeto([
        "hoje": dia, "inicio": dia, "fim": dia, "minutos": .inteiro,
        "diasDeLeitura": .inteiro, "dias": .lista(diaDaSemanaDeLeitura, quantidade: 7),
        "ultimaSessao": .nulavel(.positivo),
    ])
    private static let registroDeLeitura = Formato.objeto([
        "id": identificador, "version": .positivo, "read_on": dia,
        "page": .nulavel(.inteiro), "minutes": .nulavel(.positivo),
    ])

    /// Consulta fora daqui não sai do Mac. Consulta nova entra com o formato dela.
    static let consultas: [String: Formato] = [
        "tarefasDeHoje": .objeto([
            "hoje": dia, "fuso": fuso, "tarefas": .lista(tarefaDeHoje), "abertas": .inteiro,
            "concluidas": .inteiro,
        ]),
        "detalheDaTarefa": .nulavel(tarefa),
        "listaDeTarefas": .objeto(["tarefas": .lista(tarefa)]),
        "minhaConta": .nulavel(.objeto(["nome": .texto, "email": .texto, "fuso": fuso])),
        "leituraAtual": .objeto(["livro": .nulavel(livro), "fuso": fuso]),
        "resumoDaBiblioteca": .objeto([
            "livros": .lista(livro), "leituraAtual": .nulavel(identificador), "semana": semanaDeLeitura,
        ]),
        "historicoDeLeitura": .nulavel(.objeto(["registros": .lista(registroDeLeitura), "mais": .logico])),
    ]

    private static let recibo = Formato.objeto([
        "contract": .um(["sync/v1"]), "operation_id": identificador, "entity_id": identificador,
        "result": .um(["applied", "conflict", "rejected"]),
        "code": .nulavel(.um(Array(frasesDoRecibo.keys))),
        // Lido só para exigir o formato: quem escreve a frase é `lerRecibo`.
        "message": .nulavel(.texto),
        "version": .nulavel(.positivo), "change_number": .nulavel(.positivo), "recorded_at": instante,
        "conflicts": .lista(
            .objeto(["field": .como("[a-z][a-z0-9_]{0,63}")], opcionais: ["current": .simples])),
        "last_change": .nulavel(
            .objeto([
                "channel": .um(["web", "mac", "timbro", "assistente", "agente", "trabalho"]), "at": instante,
            ])),
    ])

    static func lerRecibo(_ valor: Any) -> Any? {
        guard var lido = recibo.ler(valor) as? [String: Any] else { return nil }
        let frase = (lido["code"] as? String).flatMap { frasesDoRecibo[$0] }
        lido["message"] = frase ?? NSNull()
        return lido
    }
}
