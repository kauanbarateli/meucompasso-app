import Foundation
import ShellKit

/// O que passa do serviço para a página (`contracts/ponte-mac/v1`). De um erro, só o código de
/// uma lista conhecida, com a frase daqui: nenhum texto do serviço. De um sucesso, só os campos
/// do contrato, cada um no formato dele; o que vier a mais fica.
enum RespostaDoContrato {
    static let frases = [
        "invalido": "Confira os campos e tente de novo.",
        "moeda_ofx_invalida": "O extrato precisa estar em real brasileiro (BRL).",
        "envio_vencido": "O prazo para enviar venceu. Tente de novo.",
        "versao_preterida": "O arquivo mudou. Tente de novo.",
        "limite_excedido": "O arquivo passou do limite de tamanho.",
        "imagem_grande": "A imagem é grande demais.",
        "em_andamento": "A conferência está em andamento. Tente de novo.",
        "envio_cancelado": "Este envio foi cancelado.",
        "limite_gravacoes_conta_nova": "O limite de gravações desta conta foi atingido. Tente novamente amanhã.",
        "limite_arquivos_conta_nova": "O limite de arquivos desta conta foi atingido. Exclua arquivos ou tente mais tarde.",
        "limite_envios": "Você já tem 20 envios abertos. Conclua um deles ou espere vencer.",
        "sem_resposta": "Sem resposta. Confira a conexão e tente de novo.",
        "sem_sessao": "Entre de novo para continuar.",
        "sem_permissao": "Este acesso não permite essa ação.",
        "aceite_pendente": "Há um texto novo para aceitar.",
        "conta_suspensa": "A conta está suspensa.",
        "conta_excluida": "A conta foi excluída.",
        "nao_encontrado": "Registro não encontrado.",
        "conflito_de_recibo": "Esta operação já foi enviada com outro conteúdo.",
        "operacao_anterior_desconhecida": "Envie antes a alteração anterior e tente de novo.",
        "app_desatualizado": "Atualize o app para continuar.",
        "indisponivel": "Não foi possível concluir agora. Tente de novo.",
        "modulo_desligado": "Esta área está fora do ar por um tempo. O que estava salvo continua salvo.",
        "modulo_desativado": "Você desativou esta área. Reative em Ajustes para voltar a usar. O que estava salvo continua salvo.",
    ]

    /// O recibo que não foi aplicado diz o porquê por um código, com a frase daqui.
    private static let frasesDoRecibo = [
        "rascunho_indisponivel": "Confira a conta, os destinatários e os anexos antes de enviar.",
        "envio_em_andamento": "Cancele a proposta ou aguarde a conferência antes de alterar este rascunho.",
        "muitas_pendentes": "Há propostas demais esperando confirmação. Peça para a pessoa decidir antes de propor.",
        "acao_indisponivel": "Essa ação não está disponível agora.",
        "janela_da_origem": "Confirme pela janela do serviço de origem.",
        "ja_concluida": "A tarefa já está concluída.",
        "ja_decidida": "Essa proposta já foi decidida.",
        "ja_mudou": "O que foi criado já mudou ou foi excluído. Nada foi desfeito.",
        "proposta_mudou": "A proposta mudou desde que você viu. Confira de novo.",
        "proposta_repetida": "Já há uma proposta igual esperando a confirmação.",
        "sem_desfazer": "Essa ação não se desfaz por aqui.",
        "tarefa_repetida": "Já há uma tarefa aberta com esse título e esse prazo.",
        "indisponivel": "A origem da âncora está indisponível. Tente de novo.",
        "registro_indisponivel": "Este registro não está mais disponível.",
        "nota_grande": "A nota passou do limite. Divida o texto em mais de uma nota.",
        "documento_invalido": "Não foi possível guardar esta formatação.",
        "nota_vazia": "Escreva alguma coisa para guardar a nota.",
        "nota_excluida": "Esta nota foi excluída em outro lugar. Copie o texto antes de sair.",
        "caderno_indisponivel": "Este caderno não existe mais.",
        "foto_indisponivel": "Esta foto ainda não está pronta.",
        "capa_indisponivel": "Esta imagem ainda não está pronta.",
        "etapas_invalidas": "Uma etapa não pode estar concluída e pulada.",
        "sem_permissao": "Este acesso não permite essa ação.",
        "cofre_ja_existe": "O Cofre já foi configurado.",
        "cofre_repetido": "Abra a configuração novamente para gerar outra chave.",
        "cofre_desatualizado": "A configuração mudou. Abra o Cofre novamente.",
        "dia_sem_marca": "Este dia não recebe marca.",
        "habito_indisponivel": "Este hábito não está disponível para receber o estudo.",
        "nome_repetido": "Já existe um item com este nome na pasta.",
        "pasta_cheia": "A pasta está cheia.",
        "destino_invalido": "O destino escolhido não está disponível.",
        "confirmacao_necessaria": "Confirme o aviso sobre a conta antes de copiar.",
        "copia_pronta": "A cópia já ficou pronta e continua no Drive.",
        "limite_copias": "Você já tem 20 cópias em andamento. Espere uma terminar.",
        "ciclo": "Escolha uma pasta fora deste item.",
        "profundidade": "O destino está fundo demais.",
        "envio_invalido": "Não foi possível registrar o envio.",
        "na_lixeira": "Este item já está na lixeira.",
        "invalido": "Confira os campos e tente de novo.",
        "nao_encontrado": "Registro não encontrado.",
        "versao_antiga": "Isto mudou em outro lugar. Confira e tente de novo.",
        "fonte_indisponivel": "Esta fonte está indisponível.",
        "politica_desatualizada": "As informações sobre o uso mudaram. Atualize os Ajustes para conferir.",
        "fonte_existente": "Esta fonte já está nos Ajustes. Atualize a tela.",
        "resumo_existente": "O resumo já está pronto ou em andamento.",
        "resumo_em_andamento": "Aguarde a geração terminar.",
        "custo_alterado": "O custo previsto mudou. Confira novamente.",
        "procura_em_andamento": "A procura já está em andamento.",
        "sugestao_indisponivel": "Esta sugestão mudou. Confira novamente.",
        "tarefa_ja_criada": "Esta tarefa já foi criada antes.",
        "tarefa_alterada": "A tarefa mudou e fica como está.",
        "agenda_mudou": "A agenda mudou desde a prévia.",
        "teto_atingido": "O limite mensal da inteligência artificial foi atingido.",
        "regra_indisponivel": "Esta regra não está disponível.",
        "fonte_sem_permissao": "Autorize a inteligência artificial a ler o Drive, nos Ajustes, antes de ligar a regra.",
        "regra_existente": "Já existe uma regra igual a esta.",
        "regra_sem_desfazer": "Este item não tem o que desfazer.",
        "calendario_indisponivel": "Este calendário não está disponível.",
        "operacao_anterior_sem_efeito": "A alteração anterior não foi aplicada. Escolha o que manter.",
        "ainda_pode_concluir": "A ação anterior ainda pode terminar. Aguarde um instante.",
        "confirmar_volta_de_paginas": "Confirme que deseja voltar páginas.",
        "pagina_acima_do_total": "A página não pode passar do total do livro.",
        "livro_com_registros": "Este livro já tem leitura registrada.",
        "leitura_em_andamento": "Já há uma leitura em andamento. Termine ou descarte antes de começar outra.",
        "nota_indisponivel": "Esta nota não está disponível.",
        "nota_ja_ligada": "Esta nota já está nesta obra.",
        "referencia_fora_da_obra": "A posição informada não cabe nesta obra.",
        "confirmar_volta": "Confirme que deseja voltar.",
        "minuto_acima_da_duracao": "O minuto não pode passar da duração do filme.",
        "episodio_fora_da_temporada": "Esse episódio passa do total da temporada.",
        "temporada_nao_cadastrada": "Essa temporada ainda não foi cadastrada.",
        "duracao_menor_que_o_visto": "A duração não pode ficar menor que o minuto já visto.",
        "temporada_menor_que_o_visto": "As temporadas não podem ficar menores que o que já foi visto.",
        "ja_convertida": "Esta captura já foi convertida.",
        "destino_indisponivel": "Este destino não está disponível.",
        "destino_mudou": "O que a captura virou já mudou ou foi excluído. Nada foi desfeito.",
        "situacao_invalida": "Essa mudança de situação não está disponível.",
        "limite_redistribuicao": "Esta coluna tem cartões demais para reorganizar de uma vez.",
        "situacao_externa": "A situação é definida na origem.",
        "sem_listas": "Escolha ao menos uma lista.",
        "conferir_antes": "Confira a tarefa no ClickUp antes de propor a mudança.",
        "ja_ha_mudanca": "Já há uma mudança desta tarefa a caminho do ClickUp. Espere o resultado.",
        "nada_mudou": "Nada foi mudado.",
        "responsaveis_indisponiveis": "Confira as pessoas disponíveis no ClickUp antes de delegar.",
        "responsavel_mudou": "Você não está entre os responsáveis. Confira a tarefa novamente.",
        "pagamento_no_futuro": "A data do pagamento não pode ser no futuro.",
        "ja_paga": "Esta conta já está paga.",
        "conta_indisponivel": "Esta conta bancária não está disponível.",
        "extrato_invalido": "Confira o formato e o tamanho do extrato.",
        "valores_ocultos": "Mostre os valores para conferir e importar o extrato.",
        "escolha_invalida": "As escolhas não combinam com o arquivo. Confira a prévia de novo.",
        "vinculo_sem_decisao": "Decida o que fazer com cada provável vínculo antes de importar.",
        "vinculo_mudou": "O que você ia vincular mudou. Confira a prévia de novo.",
        "extrato_ja_importado": "Este extrato já foi importado. Nada foi gravado de novo.",
        "extrato_sem_linhas": "Não há linha para importar.",
        "moeda_ofx_invalida": "O extrato precisa estar em real brasileiro (BRL).",
        "valor_de_conta_paga": "Esta conta já foi paga. Para mudar o valor, desfaça o pagamento, corrija e pague de novo.",
        "valor_ja_recebido": "Este valor já foi recebido. Para mudar, desfaça o recebimento, corrija e registre de novo.",
        "ja_recebida": "Este valor já está recebido.",
        "lancamento_do_recebimento": "Este lançamento veio de um valor a receber. Desfaça o recebimento por lá.",
        "repeticao_mudou": "Esta repetição mudou. Feche e confira.",
        "dia_fora_do_periodo": "Para esta e as próximas, o novo dia precisa ficar no mesmo período.",
        "ocorrencia_fora_da_regra": "Esta ocorrência não está na repetição.",
        "lancamento_da_baixa": "Este lançamento veio de uma conta a pagar. Desfaça o pagamento por lá.",
        "lancamento_invalido": "Confira as contas escolhidas neste lançamento.",
        "orcamento_do_mes_ja_existe": "Este mês já ganhou limites. Feche, confira e salve de novo.",
        "meta_indisponivel": "Esta meta não está disponível.",
        "cartao_indisponivel": "Este cartão não está disponível.",
        "fatura_ja_paga": "Esta fatura já recebeu pagamento. Desfaça o pagamento para mudar.",
        "compra_ja_paga": "Esta compra já tem parcela paga. Registre um estorno.",
        "fatura_mudou": "A fatura mudou. Confira o valor em aberto.",
        "pagamento_acima": "O valor passa do que está em aberto.",
        "lancamento_indisponivel": "Este lançamento não serve para este pagamento.",
        "lancamento_da_fatura": "Este lançamento é um pagamento de fatura. Desfaça o pagamento pelo cartão.",
        "aporte_no_futuro": "A data do aporte não pode ser no futuro.",
        "tipo_sem_aviso": "Este tipo de item não tem aviso.",
        "item_indisponivel": "Este item não está mais disponível.",
        "sem_prazo": "Defina um prazo para marcar o aviso.",
        "item_parado": "Este item não está em andamento.",
        "horario_passado": "Esse horário já passou. Escolha outro.",
        "ainda_nao_tocou": "Este aviso ainda não chegou.",
        "ja_existe": "Este tipo já tem a preferência gravada. Atualize a tela.",
        "modulo_desconhecido": "Esta área não existe.",
        "nao_desativavel": "Esta área não pode ser desativada.",
        "escolha_existente": "Esta área já foi ajustada. Atualize a tela.",
        "projeto_indisponivel": "Este projeto não está disponível.",
        "ja_vinculado": "Este registro já está no projeto.",
    ]

    indirect enum Formato: Sendable {
        case texto
        /// De zero para cima.
        case inteiro
        case inteiroAte(Int)
        case numero(ClosedRange<Double>)
        /// De um para cima: versão e número de mudança.
        case positivo
        case logico
        case nulo
        case verdadeiro
        case alternativas([Formato])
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
            case .inteiroAte(let maximo):
                return Self.inteiro(valor, aPartirDe: 0).flatMap { $0 <= maximo ? $0 : nil }
            case .numero(let limites):
                guard !Self.ehSimOuNao(valor), let numero = valor as? NSNumber,
                    limites.contains(numero.doubleValue)
                else { return nil }
                return numero
            case .positivo: return Self.inteiro(valor, aPartirDe: 1)
            case .logico: return Self.ehSimOuNao(valor) ? valor : nil
            case .nulo: return valor is NSNull ? valor : nil
            case .verdadeiro:
                return Self.ehSimOuNao(valor) && (valor as? Bool) == true ? valor : nil
            case .simples: return valor is String || valor is NSNumber || valor is NSNull ? valor : nil
            case .como(let expressao):
                return (valor as? String).flatMap { texto in
                    Expressao.casa(texto, expressao) ? texto : nil
                }
            case .um(let opcoes): return (valor as? String).flatMap { opcoes.contains($0) ? $0 : nil }
            case .nulavel(let formato): return valor is NSNull ? valor : formato.ler(valor)
            case .lista(let formato, let quantidade):
                guard let itens = valor as? [Any], quantidade == nil || itens.count == quantidade
                else { return nil }
                let lidos = itens.compactMap(formato.ler)
                return lidos.count == itens.count ? lidos : nil
            case .alternativas(let formatos):
                for formato in formatos {
                    if let lido = formato.ler(valor) { return lido }
                }
                return nil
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
    /// A conexão por chave (ADR 0145): a página sabe qual conexão nasceu, e a chave não volta.
    static let chave: Formato = .objeto([
        "situacao": .um(["conectada"]), "conexao": identificador, "rotulo": .texto,
    ])
    /// O que o serviço pode recusar numa chave colada, com a frase daqui.
    static let frasesDaChave = [
        "chave_invalida": "Isto não parece uma chave do serviço. Copie a chave inteira.",
        "chave_recusada": "O serviço não aceitou esta chave. Gere outra e tente de novo.",
        "chave_sem_acesso": "O serviço não deixou esta chave ler a sua conta.",
        "outra_conta": "Esta chave é de outra conta. Use a chave da mesma conta.",
        "limite_de_contas": "Você já tem três contas deste serviço. Desconecte uma para adicionar.",
        "muitas_tentativas": "Muitas tentativas de conexão em pouco tempo. Aguarde alguns minutos e tente de novo.",
        "servico_indisponivel": "O serviço não respondeu. Tente de novo em instantes.",
    ]

    /// A ponte devolve só os campos previstos da operação privada, sem texto extra do serviço.
    private static let envelopeDeChave = Formato.como("A[Q-Za-f][A-Za-z0-9_-]{79}[AQgw]")
    private static let envelopeDeItem = Formato.como("A[Q-Za-f][A-Za-z0-9_-]{378,43728}")
    private static let passePrivado = Formato.como("[A-Za-z0-9_-]{43}")
    static let privadas: [String: Formato] = [
        "abrirCofrePorSenha": .objeto(["data": .objeto(["envelope": envelopeDeChave])]),
        "abrirCofrePorRecuperacao": .objeto(["data": .objeto(["envelope": envelopeDeChave])]),
        "pedirPasseDoCofre": .objeto([
            "data": .objeto(["aberto": .verdadeiro]), "authorization": passePrivado,
        ]),
        "bloquearCofre": .objeto(["data": .objeto(["bloqueado": .verdadeiro])]),
        "listarItensDoCofre": .objeto(["data": .objeto([
            "items": .lista(.objeto([
                "item_id": identificador, "version": .positivo, "envelope": envelopeDeItem,
            ])),
            "after": .nulavel(identificador),
        ])]),
    ]
    private static let dia = Formato.como(#"\d{4}-\d{2}-\d{2}"#)
    private static let instante = Formato.como(
        #"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})"#)
    private static let fuso = Formato.como("[A-Za-z0-9_+/-]{1,64}")

    private static let camposDaTarefa: [String: Formato] = [
        "id": identificador, "version": .positivo, "title": .texto, "description": .texto,
        "due_on": .nulavel(dia), "status": .um(TarefaEmCopia.situacoesConhecidas),
    ]
    private static let origemDaTarefa = Formato.objeto(
        ["id": .texto, "name": .texto, "original_status": .texto],
        opcionais: ["pending": .logico, "move_command": .texto, "space": .texto, "list": .texto, "url": .nulavel(.texto)])
    /// A conclusão falta no detalhe de quem não concluiu.
    private static let tarefa = Formato.objeto(
        camposDaTarefa, opcionais: ["due_time": .nulavel(hora), "completed_at": .nulavel(instante), "source": origemDaTarefa])
    /// Só a lista leva a posição: é por ela que o Quadro guarda a ordem dos cartões.
    private static let tarefaDaLista = Formato.objeto(
        camposDaTarefa,
        opcionais: [
            "due_time": .nulavel(hora), "completed_at": .nulavel(instante),
            "position": .nulavel(.como("[0-9a-f]{32}")), "source": origemDaTarefa,
        ])
    private static let tarefaDeHoje = Formato.objeto(
        camposDaTarefa.merging(["completed_at": .nulavel(instante), "atrasada": .logico]) { $1 },
        opcionais: ["due_time": .nulavel(hora), "source": origemDaTarefa])

    private static let hora = Formato.como("([01][0-9]|2[0-3]):[0-5][0-9]")
    private static let baseDoHorario = ["date": dia, "time_zone": fuso]
    private static let horarioComHora = Formato.objeto(
        baseDoHorario.merging(["time": hora, "duration_minutes": .positivo]) { $1 })
    private static let diaInteiro = Formato.objeto(
        baseDoHorario.merging(["time": .nulo, "duration_minutes": .nulo]) { $1 })
    private static let horario = Formato.alternativas([horarioComHora, diaInteiro])
    private static let regra = Formato.nulavel(.alternativas([
        .objeto(["frequency": .um(["daily", "monthly"]), "until": .nulavel(dia)]),
        .objeto(["frequency": .um(["weekly"]), "until": .nulavel(dia), "weekdays": .lista(.inteiro)]),
    ]))
    private static let categoria = Formato.um(["meetings", "work", "study", "personal"])
    private static let camposDoCompromisso = ["title": Formato.texto, "category": categoria, "schedule": horario]
    private static let textosDoCompromisso = ["location": Formato.texto, "description": Formato.texto]
    private static let compromisso = Formato.objeto(camposDoCompromisso, opcionais: textosDoCompromisso)
    private static let substituto = Formato.nulavel(compromisso)
    private static let quando = Formato.objeto(["schedule": horario, "recurrence": regra])
    private static let intervalo = ["starts_at": instante, "ends_at": instante]
    private static let convidadoGoogle = Formato.objeto([
        "name": .nulavel(.texto), "email": .nulavel(.texto), "response": .nulavel(.texto),
    ])
    private static let origemGoogle = Formato.objeto([
        "connection_id": identificador, "connection_label": .texto, "event_id": identificador,
        "title": .nulavel(.texto), "location": .nulavel(.texto), "meeting_url": .nulavel(.texto),
        "self_response": .nulavel(.texto), "attendees_incomplete": .logico,
        "attendees": .lista(convidadoGoogle),
    ], opcionais: [
        "calendar_id": identificador, "occurrence_key": .nulavel(.texto), "source_etag": .nulavel(.texto), "organizer_self": .logico,
        "guests_can_modify": .logico, "calendar_is_owner": .logico, "write_granted": .logico, "recurring": .logico,
    ])
    private static let externoGoogle = Formato.objeto([
        "original": .nulavel(.texto), "category_key": .texto, "category_override": .nulavel(categoria),
        "response": .um(["aceito", "talvez", "sem_resposta", "recusado"]), "sources": .lista(origemGoogle),
    ])
    private static let contaGoogle = Formato.objeto([
        "id": identificador, "label": .texto, "status": .um(["active", "needs_reconnect"]),
        "reason": .nulavel(.texto), "updated_at": .nulavel(instante), "delayed_since": .nulavel(instante),
    ])
    private static let estadoGoogle = Formato.objeto([
        "version": .positivo, "retention_start": instante,
        "filter": .objeto(["own_visible": .logico, "hidden_connections": .lista(identificador)]),
        "accounts": .lista(contaGoogle),
    ])
    private static let horarioExterno = Formato.alternativas([
        diaInteiro,
        .objeto(baseDoHorario.merging(["time": hora, "duration_minutes": .numero(0...1_000_000_000)]) { $1 }),
    ])
    private static let inicioOriginalGoogle = Formato.objeto([:], opcionais: [
        "date": .nulavel(dia), "date_time": .nulavel(instante), "time_zone": .nulavel(.texto),
    ])
    private static let eventoGoogle = Formato.objeto([
        "id": identificador, "calendar_id": identificador, "external_id": .texto, "title": .nulavel(.texto),
        "ical_uid": .nulavel(.texto), "attendees": .lista(convidadoGoogle), "attendees_incomplete": .logico,
        "self_response": .nulavel(.texto), "location": .nulavel(.texto), "meeting_url": .nulavel(.texto),
        "cancelled": .logico, "start_day": .nulavel(dia), "start_at": .nulavel(instante), "start_zone": .nulavel(.texto),
        "end_day": .nulavel(dia), "end_at": .nulavel(instante), "end_zone": .nulavel(.texto),
        "series_id": .nulavel(.texto), "original_start": .nulavel(inicioOriginalGoogle), "recurrence": .lista(.texto),
    ])
    private static let ocorrencia = Formato.alternativas([
        .objeto(intervalo.merging(["busy": .verdadeiro]) { $1 }),
        .objeto(
            intervalo.merging([
                "event_id": identificador, "original_date": dia, "title": .texto,
                "category": categoria, "schedule": horarioExterno, "has_description": .logico,
            ]) { $1 }, opcionais: ["task_id": identificador, "location": .texto, "external": externoGoogle]),
    ])
    private static let resumoDaAgenda = [
        "starts_on": dia, "ends_before": dia, "today": dia, "time_zone": fuso,
        "occurrences": Formato.lista(ocorrencia),
    ]
    private static let periodoDaAgenda = Formato.objeto([
        "starts_on": dia, "ends_before": dia, "time_zone": fuso,
        "occurrences": .lista(ocorrencia), "limited": .logico,
    ])

    private static let progressoDaLeitura = Formato.objeto([
        "pagina": .nulavel(.inteiro), "percentual": .nulavel(.numero(0...100)),
        "minutos": .inteiro, "lido": .logico,
    ])
    /// Sempre pelo nosso servidor: a página nunca recebe endereço de fora (ADR 0147).
    private static let enderecoDaCapa = Formato.como("/api/v1/capas/[1-9][0-9]{0,9}")
    /// A capa é opcional: o serviço de antes dela não a manda.
    private static let livro = Formato.objeto(
        [
            "id": identificador, "version": .positivo, "title": .texto, "author": .nulavel(.texto),
            "edition": .nulavel(.texto), "page_count": .nulavel(.positivo), "progresso": progressoDaLeitura,
        ],
        opcionais: ["cover_id": .nulavel(.positivo), "capa": .nulavel(enderecoDaCapa),
            // A foto que a pessoa enviou: o objeto é lido pelo app, nunca por endereço.
            "photo_id": .nulavel(identificador), "pending_photo_id": .nulavel(identificador)])
    private static let situacaoDaObra = Formato.um(["quero_ver", "em_andamento", "concluido", "abandonado"])
    private static let obraAssistida = Formato.objeto([
        "id": identificador, "version": .positivo, "kind": .um(["series", "film"]), "title": .texto,
        "release_year": .nulavel(.positivo), "season_episodes": .nulavel(.lista(.nulavel(.positivo))),
        "duration_minutes": .nulavel(.positivo), "status": .nulavel(situacaoDaObra), "situacao": situacaoDaObra,
        "temporada": .nulavel(.positivo), "vistos": .nulavel(.inteiro), "totalDaTemporada": .nulavel(.positivo),
        "proximo": .nulavel(.objeto(["temporada": .positivo, "episodio": .positivo])),
        "minuto": .nulavel(.inteiro), "percentual": .nulavel(.numero(0...100)),
    ])
    private static let livroNaEstante = Formato.objeto([
        "id": identificador, "version": .positivo, "status": .nulavel(situacaoDaObra), "situacao": situacaoDaObra,
    ])
    private static let notaDaObra = Formato.objeto([
        "id": identificador, "version": .positivo,
        "obra": .objeto(["id": identificador, "tipo": .um(["book", "series", "film"]), "titulo": .texto]),
        "nota": .objeto(["id": identificador, "titulo": .texto, "destino": .texto]),
        "chapter": .nulavel(.positivo), "page": .nulavel(.positivo),
        "season": .nulavel(.positivo), "episode": .nulavel(.positivo),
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

    private static let progressoDoProjeto = Formato.objeto([
        "concluidas": .inteiro, "contam": .inteiro, "canceladas": .inteiro,
        "porcentagem": .nulavel(.inteiroAte(100)),
    ])
    private static let camposDoProjeto: [String: Formato] = [
        "id": identificador, "version": .positivo, "nome": .texto, "arquivado": .logico,
        "progresso": progressoDoProjeto, "proxima": .nulavel(dia),
        "capa_id": .nulavel(identificador), "capa_pendente_id": .nulavel(identificador),
        "folhas": .lista(.objeto(["id": identificador, "title": .texto])),
    ]
    private static let camposDaTarefaDoProjeto: [String: Formato] = [
        "id": identificador, "version": .positivo, "title": .texto,
        "status": .um(TarefaEmCopia.situacoesConhecidas), "due_on": .nulavel(dia),
        "due_time": .nulavel(hora), "vinculo": .positivo,
    ]
    private static let tarefaDoProjeto = Formato.objeto(camposDaTarefaDoProjeto, opcionais: ["externa": .logico])
    private static let tipoDeRegistro = Formato.como("[a-z][a-z_]{0,39}")
    private static let motivoDeIndisponivel = Formato.um(["excluido", "sem_acesso"])
    private static let itemLigado = Formato.objeto([
        "id": identificador, "version": .positivo, "alvo": identificador, "titulo": .nulavel(.texto),
        "situacao": .nulavel(.texto), "destino": .nulavel(.texto),
        "indisponivel": .nulavel(motivoDeIndisponivel),
    ])

    private static let imagemDaCapa = Formato.objeto([
        "image_id": .nulavel(identificador), "focus_x": .inteiroAte(10000), "focus_y": .inteiroAte(10000),
    ])

    private static let destinoDoMenu = Formato.um([
        "painel", "tarefas", "agenda", "habitos", "projetos", "notas", "drive", "reunioes",
        "biblioteca", "estudos", "financas", "cofre", "capturas", "ajustes",
    ])
    private static let iconeDoHabito = Formato.um(["target", "steps", "book", "graduation", "sprout", "flame"])
    private static let habito = Formato.objeto([
        "id": identificador, "version": .positivo, "nome": .texto, "icone": iconeDoHabito, "inicio": dia,
        "metas": .lista(.objeto(["desde": dia, "vezes": .positivo], opcionais: ["escolhidos": .positivo])),
        "paradas": .lista(.objeto(["motivo": .um(["pausa", "arquivo"]), "de": dia, "ate": .nulavel(dia)])),
        "marcas": .lista(dia),
    ], opcionais: ["estudo": .lista(dia)])
    private static let politicaDaIa = Formato.como(#"[\s\S]{1,120}"#)
    private static let fonteDaIa = Formato.objeto([
        "source": .alternativas([
            .objeto(["module": .um(["tarefas", "biblioteca", "arquivos", "notas", "reunioes"])]),
            .objeto(["connection_id": identificador]),
        ]),
        "label": .texto, "data": .texto, "authorized": .logico, "available": .logico,
        "permission": .nulavel(.objeto([
            "id": identificador, "version": .positivo, "enabled": .logico, "policy": politicaDaIa,
        ])),
    ])

    private static let camposDaCaptura: [String: Formato] = [
        "id": identificador, "version": .positivo, "text": .texto, "created_at": instante,
    ]
    private static let captura = Formato.objeto(camposDaCaptura)
    private static let capturaConvertida = Formato.objeto(
        camposDaCaptura.merging([
            "destination": .objeto([
                "type": .como("[a-z][a-z_]{0,31}"), "id": identificador, "title": .nulavel(.texto),
            ])
        ]) { $1 })

    private static let caderno = Formato.objeto([
        "id": identificador, "version": .positivo, "name": .texto, "total": .inteiro,
    ])
    private static let camposDaNota: [String: Formato] = [
        "id": identificador, "version": .positivo, "title": .texto,
        "notebook_id": .nulavel(identificador), "notebook_name": .nulavel(.texto),
        "changed_at": instante, "archived": .logico, "versoes": .inteiro,
    ]
    private static let notaNaLista = Formato.objeto(camposDaNota.merging(["first_line": .texto]) { $1 })
    private static let notaAberta = Formato.objeto(
        camposDaNota.merging(["content": .nulavel(.texto), "created_at": instante]) { $1 })
    private static let notaExcluida = Formato.objeto([
        "id": identificador, "version": .positivo, "title": .texto, "first_line": .texto,
        "deleted_at": instante, "notebook_name": .nulavel(.texto), "notebook_deleted": .logico,
    ])
    private static let versoesDaNota = Formato.objeto([
        "nota": .nulavel(.objeto([
            "id": identificador, "version": .positivo, "title": .texto, "content": .nulavel(.texto),
            "changed_at": instante, "changed_channel": .texto,
        ])),
        "items": .lista(.objeto([
            "id": identificador, "version": .positivo, "title": .texto, "content": .nulavel(.texto),
            "written_channel": .texto, "created_at": instante,
        ])),
    ])
    private static let sobraDeVersao = Formato.objeto([
        "id": identificador, "version": .positivo, "title": .texto, "first_line": .texto,
        "resolved_at": instante,
    ])

    private static let mes = Formato.como(#"\d{4}-(0[1-9]|1[0-2])"#)
    /// Saldo e resultado passam do limite de um lançamento e podem ser negativos.
    private static let centavos = Formato.numero(-9_000_000_000_000_000...9_000_000_000_000_000)
    /// Nulo: oculto, e o número não sai do serviço.
    private static let quantia = Formato.nulavel(centavos)
    private static let valoresDaConta: [String: Formato] = [
        "oculto": .logico, "versaoDaPreferencia": .positivo,
    ]
    private static let camposDaContaAPagar: [String: Formato] = [
        "id": identificador, "version": .positivo, "nome": .texto, "valor": .nulavel(.positivo),
        "vencimento": dia, "horaDoAviso": .nulavel(hora), "pagaEm": .nulavel(dia),
    ]
    private static let contaAPagar = Formato.objeto(camposDaContaAPagar)
    private static let repeticao = Formato.objeto([
        "id": identificador, "version": .positivo, "frequencia": .um(["semanal", "mensal", "anual"]),
        "nome": .texto, "valor": .nulavel(.positivo), "horaDoAviso": .nulavel(hora),
        "ate": .nulavel(dia), "pausada": .logico, "sucessora": .nulavel(identificador),
    ])
    private static let categoriaDoDinheiro = Formato.um([
        "alimentacao", "moradia", "transporte", "saude", "educacao", "lazer", "trabalho", "outros",
    ])
    /// Na soma dos gastos entram também os juros da fatura.
    private static let categoriaDoGasto = Formato.um([
        "alimentacao", "moradia", "transporte", "saude", "educacao", "lazer", "trabalho", "outros",
        "juros",
    ])
    private static let gastoDoDia: [String: Formato] = [
        "dia": dia, "gasto": centavos, "acumulado": centavos,
    ]
    private static let somaDosGastos = Formato.objeto([
        "de": dia, "ate": dia, "total": centavos,
        "comparacao": .objeto([
            "ate": dia, "atual": centavos, "anteriorDe": dia, "anteriorAte": dia, "anterior": centavos,
        ]),
        "dias": .lista(.objeto(gastoDoDia.merging(["anterior": .nulavel(.objeto(gastoDoDia))]) { $1 })),
        "categorias": .lista(.objeto([
            "categoria": .nulavel(categoriaDoGasto), "valor": centavos, "porcentagem": .inteiro,
        ])),
    ])
    private static let formatoDoExtrato = Formato.objeto([
        "colunas": .objeto(["dia": .inteiro, "descricao": .inteiro, "valor": .inteiro]),
        "data": .um(["dia_mes_ano", "mes_dia_ano", "ano_mes_dia"]),
        "decimal": .um([",", "."]), "sinalPositivo": .um(["entrada", "saida"]),
        "primeiraLinha": .um(["cabecalho", "dados"]),
    ], opcionais: ["separador": .um([",", ";", "\t"])])
    private static let loteDoExtrato = Formato.objeto([
        "id": identificador, "version": .positivo, "criadoEm": instante, "revertido": .logico,
        "gravados": .inteiro, "vinculados": .inteiro, "baixas": .inteiro, "conhecidos": .inteiro,
        "erros": .inteiro, "ignorados": .inteiro, "desfeitos": .inteiro,
        "mantidos": .lista(.objeto([
            "linha": .positivo, "dia": dia, "descricao": .texto, "centavos": quantia,
            "motivo": .um(["alterado", "fatura", "outro_extrato"]),
        ])),
    ])
    private static let contaBancaria = Formato.objeto([
        "id": identificador, "version": .positivo, "nome": .texto,
        "tipo": .um(["corrente", "poupanca", "dinheiro", "investimento"]),
        "saldoInicial": quantia, "saldo": quantia,
    ])
    private static let lancamento = Formato.objeto([
        "id": identificador, "version": .positivo, "tipo": .um(["entrada", "saida", "transferencia"]),
        "valor": .positivo, "dia": dia, "descricao": .texto, "categoria": .nulavel(categoriaDoDinheiro),
        "conta": .nulavel(identificador), "destino": .nulavel(identificador), "daBaixa": .logico,
        "daContaExcluida": .logico,
        "previsto": .logico,
    ])
    /// Categoria sem limite não vem.
    private static let limitesPorCategoria = Formato.objeto(
        [:],
        opcionais: [
            "alimentacao": .positivo, "moradia": .positivo, "transporte": .positivo, "saude": .positivo,
            "educacao": .positivo, "lazer": .positivo, "trabalho": .positivo, "outros": .positivo,
        ])
    private static let orcamento = Formato.objeto([
        "registro": .nulavel(.objeto(["id": identificador, "version": .positivo])),
        "limites": limitesPorCategoria, "anterior": limitesPorCategoria,
        "limite": centavos, "gasto": centavos, "porcentagem": .nulavel(.inteiro),
        "linhas": .lista(.objeto([
            "categoria": .nulavel(categoriaDoGasto), "gasto": centavos,
            "limite": .nulavel(.positivo), "porcentagem": .nulavel(.inteiro),
        ])),
    ])
    private static let metaDeEconomia = Formato.objeto([
        "id": identificador, "version": .positivo, "nome": .texto, "alvo": .positivo, "prazo": dia,
        "separado": centavos, "porcentagem": .inteiro,
        "aportes": .lista(.objeto([
            "id": identificador, "version": .positivo, "valor": .positivo, "dia": dia,
        ])),
    ])
    private static let identidadeDoCartao: [String: Formato] = [
        "id": identificador, "version": .positivo, "nome": .texto, "fechamento": .positivo,
        "vencimento": .positivo,
    ]
    private static let cartaoNaFaixa = Formato.objeto(
        identidadeDoCartao.merging([
            "proxima": .nulavel(.objeto([
                "mes": mes, "vence": dia, "aberto": quantia, "vencidas": quantia,
            ])),
            "credito": quantia,
        ]) { $1 })
    private static let itemDaFatura = Formato.objeto([
        "id": identificador, "version": .positivo,
        "tipo": .um(["parcela", "estorno", "juros", "ajuste"]), "descricao": .texto,
        "categoria": categoriaDoGasto, "valor": quantia, "dia": dia, "parcela": .nulavel(.positivo),
        "parcelas": .nulavel(.positivo),
        "compra": .nulavel(.objeto(["id": identificador, "version": .positivo])),
    ])
    private static let fatura = Formato.objeto([
        "mes": mes, "fecha": dia, "vence": dia,
        "situacao": .um(["aberta", "fechada", "parcial", "vencida", "paga"]), "total": quantia,
        "pago": quantia, "aberto": quantia, "credito": quantia,
        "abertos": .lista(.objeto(["categoria": categoriaDoGasto, "valor": centavos])),
        "itens": .lista(itemDaFatura),
        "pagamentos": .lista(.objeto([
            "id": identificador, "version": .positivo, "dia": dia, "valor": quantia,
        ])),
    ])
    private static let tipoDeAviso = Formato.como("[a-z]{1,40}")
    private static let linhaDoAviso = Formato.objeto([
        "id": identificador, "version": .positivo, "tipo": tipoDeAviso, "item": identificador,
        "titulo": .nulavel(.texto), "horario": instante, "devido": instante, "adiado": .logico,
        "atrasado": .logico, "visto": .logico,
    ], opcionais: ["dia": dia, "valoresAVista": .logico])
    private static let antesDoCompromisso = Formato.um([
        "5_minutos", "10_minutos", "15_minutos", "30_minutos",
    ])
    private static let escolhaDeAviso = Formato.objeto([
        "version": .positivo,
        "antecedencia": .nulavel(.um([
            "na_hora", "5_minutos", "10_minutos", "15_minutos", "30_minutos", "1_hora", "1_dia",
            "padrao",
        ])),
        "hora": .nulavel(hora),
    ])

    /// A prévia passa pelo mesmo filtro das consultas, sem conservar o arquivo.
    static let previaDoExtrato = Formato.objeto([
        "oculto": .logico, "versaoDaPreferencia": .positivo, "codificacao": .texto,
        "separador": .nulavel(.um([",", ";", "\t"])),
        "linhas": .lista(.alternativas([
            .objeto([
                "situacao": .um(["erro"]), "linha": .positivo,
                "erro": .um(["coluna_ausente", "data_invalida", "descricao_invalida", "valor_invalido"]),
            ]),
            .objeto([
                "situacao": .um(["conhecida", "nova", "possivel_vinculo"]), "linha": .positivo,
                "dia": dia, "descricao": .texto, "centavos": centavos, "repeticao": .positivo,
                "possiveis": .lista(.objeto([
                    "id": identificador, "tipo": .um(["conta_a_pagar", "lancamento"]),
                    "dia": dia, "centavos": centavos, "version": .positivo,
                    "description": .nulavel(.texto), "account_id": .nulavel(identificador),
                    "origin": .um(["conta_em_aberto", "conta_paga", "lancamento", "transferencia", "importado"]),
                ])),
            ]),
        ])),
    ], opcionais: ["identidadeConta": .um(["nao_confirmada", "correspondente", "divergente"])])

    /// Consulta fora daqui não sai do Mac. Consulta nova entra com o formato dela.
    private static let tarefaEncontrada = Formato.objeto([
        "conexao": identificador, "conta": .texto, "workspace": .texto, "id": .texto, "titulo": .texto,
        "espaco": .texto, "lista": .texto, "responsaveis": .lista(.texto), "situacao": .texto,
        "prazo": .nulavel(dia), "url": .nulavel(.como(#"https://app\.clickup\.com/[^\s]*"#)),
    ])
    private static let falhasDaBusca = Formato.lista(.objeto([
        "conta": .texto, "motivo": .um(["reconectar", "indisponivel"]),
    ]))
    private static let tipoNaBusca = Formato.como("[a-z0-9_]{1,40}")
    private static let destinoDaBusca = Formato.objeto([
        "tela": .como("/[a-z-]*"), "parametro": .como("[a-z]{1,20}"),
    ])
    private static let trechoComDestaque = Formato.lista(.objeto(["texto": .texto, "destaque": .logico]))

    private static let tipoDeSessao = Formato.um(["aula", "revisao_fim", "revisao_vespera"])
    private static let horarioDaSessao = Formato.objeto([
        "date": dia, "start": .inteiroAte(1440), "minutes": .positivo,
    ])
    private static let sessaoDoPlano: [String: Formato] = [
        "id": identificador, "date": dia, "start": .inteiroAte(1440), "minutes": .positivo,
        "kind": tipoDeSessao, "lesson_id": .nulavel(identificador), "part": .positivo, "parts": .positivo,
    ]

    private static let anexoDoGmail = Formato.objeto([
        "id": .texto, "nome": .texto, "tipo": .texto, "tamanho": .inteiro, "linkDoDrive": .nulavel(.texto),
    ])
    private static let resumoDoGmail = Formato.objeto([
        "id": .texto, "assunto": .texto, "remetente": .texto, "data": .texto,
        "anexos": .lista(anexoDoGmail),
    ])

    private static let cursoDeEstudos: Formato = .objeto([
        "id": identificador, "version": .positivo, "state": .texto, "deleted": .logico,
    ])

    private static let motivoDaCopia = Formato.um([
        "origem_indisponivel", "origem_mudou", "acesso_revogado", "download_proibido",
        "formato_indisponivel", "exportacao_grande", "arquivo_grande", "destino_indisponivel",
        "conteudo_invalido", "aceite_pendente", "cota_conta_nova", "sem_acesso", "nome_longo",
        "cancelada",
    ])

    static let consultas: [String: Formato] = [
        "sessoesDeEstudo": .objeto(["items": .lista(.objeto(["id": identificador, "version": .positivo, "state": .texto]))]),
        "planos": .objeto(["items": .lista(cursoDeEstudos)]),
        "planoDeEstudos": .nulavel(.objeto([
            "version": .positivo, "course_id": identificador, "subject_id": identificador,
            "exam_on": dia, "minutes_per_day": .positivo, "weekdays": .lista(.inteiroAte(6)),
            "from": .inteiroAte(1440), "to": .inteiroAte(1440), "removed": .lista(identificador),
            "sessions": .lista(.objeto(sessaoDoPlano.merging(["fixed": .logico]) { atual, _ in atual })),
        ])),
        "previaDoPlano": .nulavel(.alternativas([
            .objeto([
                "status": .um(["calculada"]),
                "sessions": .lista(.objeto([
                    "date": dia, "start": .inteiroAte(1440), "minutes": .positivo, "kind": tipoDeSessao,
                    "lesson_id": .nulavel(identificador), "part": .positivo, "parts": .positivo, "title": .texto,
                ])),
                "missing": .inteiro,
                "leftovers": .lista(.objeto([
                    "kind": tipoDeSessao, "lesson_id": .nulavel(identificador), "minutes": .positivo,
                    "title": .texto,
                ])),
                "minutes_that_fit": .nulavel(.positivo),
                "changes": .lista(.objeto([
                    "session_id": identificador, "title": .texto, "before": horarioDaSessao,
                    "after": .nulavel(horarioDaSessao), "moved": .logico,
                ])),
                "added": .inteiro,
            ]),
            .objeto(["status": .um(["prova_passada", "prova_distante"])]),
        ])),
        "planoNaExclusaoDoCurso": .objeto([
            "plans": .inteiro, "leaving": .inteiro, "staying": .lista(horarioDaSessao),
        ]),
        "pesquisarGmail": .objeto([
            "disponivel": .logico,
            "resultados": .lista(.objeto([
                "conta": identificador, "nome": .texto, "mensagens": .lista(resumoDoGmail),
                "falha": .nulavel(.um(["sem_permissao", "indisponivel", "reconectar", "api_desativada"])),
            ], opcionais: ["envio_autorizado": .logico, "cortada": .logico])),
        ], opcionais: ["somente_leitura": .logico, "envio_simulado": .logico]),
        "mensagemGmail": .nulavel(.objeto([
            "assunto": .texto, "remetente": .texto, "data": .texto, "documento": .texto,
            "links": .lista(.texto), "anexos": .lista(anexoDoGmail),
        ], opcionais: ["resposta": .objeto([
            "conversa": .texto, "messageId": .texto, "referencias": .lista(.texto),
            "replyTo": .lista(.texto), "from": .texto, "to": .lista(.texto), "cc": .lista(.texto),
        ])])),
        "rascunhosGmail": .lista(.objeto([
            "id": identificador, "version": .positivo, "operacao": .nulavel(identificador),
            "draft": .objeto([
                "connection": identificador, "to": .lista(.texto), "cc": .lista(.texto),
                "subject": .texto, "body": .texto, "attachments": .lista(identificador),
                "thread": .nulavel(.texto), "message_id": .nulavel(.texto), "references": .lista(.texto),
            ]),
        ])),
        "anexosParaGmail": .lista(.objeto(["id": identificador, "nome": .texto, "tamanho": .inteiro])),
        "cursos": .objeto(["items": .lista(cursoDeEstudos)]),
        "projetosParaEstudos": .objeto(["items": .lista(.objeto(["id": identificador, "nome": .texto]))]),
        "curso": .nulavel(cursoDeEstudos),
        "resumoDaReuniao": .objeto([
            "revision": .positivo, "version": .nulavel(.positivo),
            "status": .um(["vazio", "gerando", "executando", "pronto", "falhou", "desatualizado"]),
            "points": .lista(.objeto(["texto": .texto, "falas": .lista(identificador)])),
            "availability": .um(["disponivel", "sem_fontes", "sem_teto", "teto_atingido", "indisponivel", "aceite_pendente", "fonte_repetida"]),
            "estimated_cents": .nulavel(.inteiro), "parts": .nulavel(.positivo),
        ]),
        "sugestoesDaReuniao": .objeto([
            "revision": .positivo, "version": .nulavel(.positivo),
            "status": .um(["vazio", "gerando", "executando", "pronto", "falhou", "desatualizado"]),
            "availability": .um(["disponivel", "sem_fontes", "sem_teto", "teto_atingido", "indisponivel", "aceite_pendente", "fonte_repetida"]),
            "estimated_cents": .nulavel(.inteiro), "sent_all": .logico,
            "items": .lista(.objeto([
                "tarefa": identificador, "version": .positivo, "situacao": .um(["aberta", "desfeita"]),
                "titulo": .texto, "prazo": .nulavel(dia), "hora": .nulavel(.texto), "fala": identificador,
                "falante": .objeto(["rotulo": .texto, "situacao": .um(["provisional", "suggested", "confirmed"])]),
                "trecho": .texto,
            ])),
            "cadastradas": .lista(.objeto([
                "tarefa": identificador, "titulo": .nulavel(.texto), "fala": .nulavel(identificador),
                "mudou": .logico,
            ])),
        ]),
        "origemDaReuniao": .objeto([
            "origem": .nulavel(.objeto([
                "transcricao": identificador, "titulo": .texto, "em": instante,
                "fala": .nulavel(identificador), "trecho": .nulavel(.texto),
                "falante": .nulavel(.texto), "mudou": .logico, "regra": .logico,
            ])),
        ]),
        // Só o serviço responde estas duas, e nada do que vem delas é guardado.
        "procurarNoClickUp": .objeto([
            "tarefas": .lista(tarefaEncontrada), "continuar": .nulavel(.texto), "parcial": .logico,
            "esperarSegundos": .nulavel(.positivo), "paginas": .inteiro, "semEspacos": .logico,
            "falhas": falhasDaBusca,
        ]),
        "tarefaNoClickUp": .objeto([
            "tarefa": .nulavel(tarefaEncontrada), "esperarSegundos": .nulavel(.positivo),
            "falhas": falhasDaBusca,
        ]),
        "tarefasClickUpDoAgente": .objeto([
            "tarefas": .lista(.objeto([
                "id": identificador, "titulo": .texto, "situacao": .texto,
                "concluida": .logico, "prazo": .nulavel(dia), "lista": .texto,
            ])),
        ]),
        // No Mac, a lista vem de `listaDeTarefas`; daqui só se lê se há conta conectada.
        "tarefasClickUp": .objeto(["conectado": .logico]),
        "catalogoClickUp": .objeto([
            "itens": .lista(.objeto([
                "id": identificador, "workspace_id": .texto, "kind": .um(["workspace", "space", "list"]),
                "external_id": .texto, "space_id": .texto, "name": .texto, "selected": .logico,
                "loaded_at": .nulavel(instante), "version": .positivo,
            ], opcionais: ["sem_acesso": .logico])),
            "situacoes": .lista(.objeto([
                "id": identificador, "workspace_id": .texto, "original_status": .texto,
                "local_group": .um(["open", "in_progress", "done"]), "version": .positivo,
            ])),
            "cargas": .lista(.objeto([
                "workspace_id": .texto, "next_page": .inteiro, "quantidade": .inteiro,
            ], opcionais: ["adiada": .logico])),
            "perdas": .inteiro, "descobrindo": .logico, "esperando": .logico, "semResposta": .logico,
            "falhou": .logico,
        ], opcionais: ["tarefas": .inteiro]),
        "pessoasComentarioClickUp": .nulavel(.objeto(["conta": .texto, "responsaveis": .nulavel(.lista(.texto)), "acompanhantes": .nulavel(.lista(.texto))])),
        "pendentePublicacaoClickUp": .objeto(["operacao": .nulavel(identificador)]),
        "anotacaoClickUp": .nulavel(.objeto(["id": identificador, "version": .positivo, "text": .texto, "fuso": fuso])),
        "destinosCriacaoClickUp": .objeto(["fuso": fuso, "listas": .lista(.objeto([
            "id": identificador, "conta": .texto, "destino": .texto,
        ]))]),
        "configuracaoCriacaoClickUp": .nulavel(.objeto([
            "conta": .texto, "destino": .texto,
            "campos": .lista(.objeto(["id": .texto, "nome": .texto, "tipo": .texto, "obrigatorio": .logico, "opcoes": .lista(.objeto(["id": .texto, "nome": .texto, "ordem": .nulavel(.inteiro)]))])),
            "acompanhantes": .nulavel(.lista(.texto)), "responsaveisDaLista": .nulavel(.lista(.texto)),
            "membros": .lista(.objeto(["id": .texto, "nome": .texto])),
        ])),
        // A janela de alterar no ClickUp: só o serviço responde, e nada disto é guardado.
        "leituraAgendaGoogle": .objeto([
            "etag": .texto, "descricao": .texto, "titulo": .texto, "inicio": .texto, "fim": .texto,
            "local": .nulavel(.texto), "selo": .texto, "resumo": .texto, "conta": .texto,
            "calendario": .texto, "convidadosIncompletos": .logico,
            "convidados": .lista(convidadoGoogle),
            "operacao": .nulavel(.objeto(["id": identificador, "situacao": .texto])),
        ]),
        "agendasGoogleParaCriar": .lista(.objeto([
            "id": identificador, "conexao": identificador, "calendario": .texto,
            "conta": .texto, "podeEscrever": .logico,
            "operacao": .nulavel(.objeto(["id": identificador, "situacao": .texto])),
        ])),
        "pendenciaAgendaGoogle": .nulavel(.objeto(["id": identificador, "situacao": .texto])),
        "alteracaoClickUp": .objeto([
            "id": identificador, "version": .positivo, "titulo": .texto, "situacao": .texto,
            "situacoes": .lista(.objeto([
                "nome": .texto, "tipo": .texto, "grupo": .um(["open", "in_progress", "done"]),
            ])),
            "prazo": .nulavel(dia), "descricao": .texto, "conferidaEm": .nulavel(instante),
            "lida": .logico, "falha": .nulavel(.um(["sem_acesso", "limite", "grande"])),
            "responsaveis": .lista(.texto),
            "participantes": .nulavel(.objeto(["identidade": .texto, "pessoas": .lista(.objeto(["id": .texto, "nome": .texto]))])),
            "podeAlterar": .logico, "fuso": fuso,
            "operacao": .nulavel(.objeto(["id": identificador, "situacao": .texto])),
        ]),
        "historicoDeDelegacoesDoProjeto": .nulavel(.objeto([
            "continuar": .nulavel(identificador),
            "itens": .lista(.objeto(["id": identificador, "dia": dia, "pessoas": .nulavel(.lista(.texto)), "url": .nulavel(.texto)], opcionais: ["naoConferido": .logico, "retorno": .nulavel(.objeto(["tarefa": identificador, "delegacao": identificador, "identidade": .texto, "anteriores": .lista(.texto), "titulo": .texto, "atualizadaEm": .nulavel(.texto), "pessoas": .lista(.objeto(["id": .texto, "nome": .texto])), "fuso": fuso]))])),
        ])),
        "detalheDaOperacao": .nulavel(.objeto([
            "id": identificador, "version": .positivo,
            "status": .um([
                "proposed", "confirmed", "executing", "uncertain", "done", "canceled", "refused",
                "manual_review",
            ]),
            "reason": .nulavel(.texto),
            "content": .nulavel(.objeto([
                "title": .texto, "action": .texto, "account": .texto, "destination": .texto,
                "consequence": .texto,
                "changes": .lista(.objeto(
                    ["field": .texto, "before": .nulavel(.texto), "after": .nulavel(.texto)],
                    opcionais: ["previous": .nulavel(.texto)])),
            ], opcionais: ["observed_version": .nulavel(.texto)])),
            "seal": .nulavel(.texto), "expired": .logico, "checking": .logico,
            "can_repropose": .logico, "repropose_from": .nulavel(instante),
        ])),
        "preferenciaDeEstudos": .objeto(["version": .positivo, "selected": .nulavel(identificador)]),
        "habitosParaEstudos": .objeto(["items": .lista(.objeto(["id": identificador, "nome": .texto]))]),
        "ligacoesDeHabito": .objeto(["items": .lista(.objeto([
            "id": identificador, "version": .positivo, "habit_id": .nulavel(identificador),
        ]))]),
        "perfisDoPainel": .objeto(["version": .positivo, "state": .nulavel(.texto)]),
        "buscar": .objeto([
            "grupos": .lista(.objeto([
                "tipo": tipoNaBusca, "nome": .texto, "destino": destinoDaBusca, "mais": .logico,
                "itens": .lista(.objeto([
                    "id": identificador, "titulo": trechoComDestaque, "trecho": trechoComDestaque,
                    "origem": .nulavel(.texto),
                ], opcionais: ["documento": identificador, "periodo": .como(#"[0-9]{4}-(0[1-9]|1[0-2])"#), "endereco": .como(#"https://[^/@\s]+/[^\s]*"#)])),
            ])),
            "desativados": .lista(.objeto(["nome": .texto, "por": .um(["voce", "operacao"])])),
            "preparando": .logico, "incompleta": .logico,
        ]),
        "buscasRecentes": .objeto([
            "itens": .lista(.objeto([
                "tipo": tipoNaBusca, "grupo": .texto, "destino": destinoDaBusca, "id": identificador,
                "titulo": .texto,
            ], opcionais: ["documento": identificador, "periodo": .como(#"[0-9]{4}-(0[1-9]|1[0-2])"#), "endereco": .como(#"https://[^/@\s]+/[^\s]*"#)])),
        ]),
        "atalhos": .objeto(["combos": .texto, "version": .positivo]),
        "transcricaoDaOcorrencia": .objeto(["document_id": .nulavel(identificador)],
                                           opcionais: ["started_at": .nulavel(instante)]),
        "detalheDaTranscricao": .objeto([
            "title": .texto, "revision": .positivo, "startedAt": instante, "durationMs": .inteiro,
            "speakers": .lista(.objeto([
                "id": .como("s[1-9][0-9]{0,5}"), "label": .texto,
                "labelStatus": .um(["provisional", "suggested", "confirmed"]),
            ])),
        ]),
        "trechosDaTranscricao": .objeto([
            "items": .lista(.alternativas([
                .objeto([
                    "kind": .um(["fala"]), "id": identificador, "speakerId": .como("s[1-9][0-9]{0,5}"),
                    "startMs": .inteiro, "endMs": .inteiro, "text": .texto,
                    "flags": .lista(.um(["inaudible", "overlap", "uncertainVoice"])),
                    "part": .inteiro, "parts": .positivo,
                ]),
                .objeto([
                    "kind": .um(["lacuna"]), "startMs": .inteiro, "endMs": .inteiro,
                    "gapKind": .um(["missing", "interrupted"]),
                ]),
            ])),
            "revision": .positivo,
            "nextOffset": .nulavel(.inteiro),
        ]),
        "cadernos": .objeto(["items": .lista(caderno), "quick_total": .inteiro, "total": .inteiro]),
        "notas": .objeto(["items": .lista(notaNaLista), "mais": .logico]),
        "nota": .nulavel(notaAberta),
        "notasExcluidas": .objeto(["items": .lista(notaExcluida), "mais": .logico]),
        "versoesDaNota": versoesDaNota,
        "sobrasDeVersoes": .objeto(["items": .lista(sobraDeVersao)]),
        "candidatosDeVinculoDeTranscricao": .objeto([
            "link": .nulavel(.objeto([
                "calendar_id": identificador, "occurrence_key": .texto, "version": .positivo,
            ])),
            "candidates": .lista(.objeto([
                "calendar_id": identificador, "calendar_name": .texto,
                "occurrence_key": .texto, "occurrence_version": .texto, "title": .texto,
                "starts_at": instante, "ends_at": instante,
            ])),
        ]),
        "regrasDeTranscricao": .objeto([
            "calendars": .lista(.objeto([
                "calendar_id": identificador, "name": .texto,
                "next": .nulavel(.objeto(["title": .texto, "starts_at": instante])),
                "rule": .nulavel(.objeto([
                    "id": identificador, "calendar_id": identificador,
                    "enabled": .logico, "version": .positivo,
                ])),
            ])),
        ]),
        "agentesConectados": .objeto([
            "agents": .lista(.objeto([
                "id": .como("[A-Za-z0-9_-]{43}"), "client_id": .texto, "name": .texto,
                "created_at": instante, "last_contact_at": instante, "access_expired": .logico,
                "capabilities": .lista(.texto),
            ])),
        ]),
        "aparelhosDaConta": .objeto([
            "devices": .lista(.objeto([
                "id": .como("[A-Za-z0-9_-]{43}"), "client_id": .texto, "name": .texto,
                "app_version": .texto, "created_at": instante, "last_contact_at": instante,
                "access_expired": .logico, "current": .logico,
            ])),
        ]),
        "conexoesDeTranscricao": .objeto([
            "devices": .lista(.objeto([
                "id": .como("[A-Za-z0-9_-]{43}"), "name": .texto, "app_version": .texto,
                "access_expired": .logico, "last_contact_at": instante, "last_received_at": .nulavel(instante),
            ])),
        ]),
        "capturas": .objeto([
            "pendentes": .lista(captura), "arquivadas": .lista(captura),
            "convertidas": .lista(capturaConvertida), "mais": .logico,
        ]),
        "contagemDeCapturas": .objeto(["pendentes": .inteiro]),
        "capturaDeOrigem": .objeto([
            "captura": .nulavel(.objeto(["id": identificador, "text": .texto, "created_at": instante])),
        ]),
        "contasDoMes": .objeto(
            valoresDaConta.merging([
                "hoje": dia, "fuso": fuso, "mes": mes, "contas": .lista(contaAPagar), "aPagar": quantia,
                "vencidas": .lista(contaAPagar), "vencidasAPagar": quantia,
            ]) { $1 }),
        "contasDoPainel": .objeto(
            valoresDaConta.merging([
                "temContasBancarias": .logico, "saldo": quantia, "hoje": dia, "fuso": fuso,
                "linhas": .lista(contaAPagar), "faltam": .inteiro,
            ]) { $1 }),
        "detalheDaConta": .nulavel(.objeto(
            camposDaContaAPagar.merging(valoresDaConta) { $1 }.merging([
                "hoje": dia, "contaBancaria": .nulavel(identificador),
                "categoria": .nulavel(categoriaDoDinheiro),
                "contasBancarias": .lista(.objeto(["id": identificador, "nome": .texto])),
                "sentido": .um(["pagar", "receber"]), "repeticao": .nulavel(repeticao),
            ]) { $1 })),
        "previsaoDoMes": .objeto(
            valoresDaConta.merging([
                "hoje": dia, "fuso": fuso, "mes": mes, "aReceber": quantia, "aPagar": quantia,
                "receber": .lista(contaAPagar),
            ]) { $1 }),
        "gastosDoPeriodo": .objeto(
            valoresDaConta.merging([
                "hoje": dia, "periodo": .um(["semana", "mes"]), "gastos": .nulavel(somaDosGastos),
            ]) { $1 }),
        "importacoesDeExtrato": .nulavel(.objeto(
            valoresDaConta.merging([
                "formato": .nulavel(formatoDoExtrato), "lotes": .lista(loteDoExtrato),
            ]) { $1 })),
        "gastosDoDia": .objeto(
            valoresDaConta.merging([
                "dia": dia,
                "lancamentos": .lista(.objeto([
                    "id": identificador, "descricao": .texto,
                    "categoria": .nulavel(categoriaDoGasto), "valor": centavos,
                ])),
            ]) { $1 }),
        "extratoDoMes": .objeto(
            valoresDaConta.merging([
                "temContasBancarias": .logico, "hoje": dia, "mes": mes,
                "contasBancarias": .lista(contaBancaria), "saldo": quantia, "resultado": quantia,
                "lancamentos": .lista(lancamento),
            ]) { $1 }),
        "orcamentoDoMes": .objeto(
            valoresDaConta.merging([
                "hoje": dia, "fuso": fuso, "mes": mes, "orcamento": .nulavel(orcamento),
            ]) { $1 }),
        "metasDaConta": .objeto(
            valoresDaConta.merging(["hoje": dia, "metas": .lista(metaDeEconomia)]) { $1 }),
        "cartoes": .objeto(
            valoresDaConta.merging([
                "hoje": dia, "temContasBancarias": .logico, "cartoes": .lista(cartaoNaFaixa),
                "faltaPagar": quantia, "saldoApos": quantia,
            ]) { $1 }),
        "faturasDoCartao": .nulavel(.objeto(
            valoresDaConta.merging([
                "hoje": dia, "cartao": .objeto(identidadeDoCartao), "totalAberto": quantia,
                "faturas": .lista(fatura),
                "contasBancarias": .lista(.objeto(["id": identificador, "nome": .texto])),
                "lancamentos": .lista(.objeto([
                    "id": identificador, "descricao": .texto, "dia": dia, "valor": quantia,
                ])),
            ]) { $1 })),
        "centralDeAvisos": .objeto([
            "agora": instante, "fuso": fuso, "proximos": .lista(linhaDoAviso),
            "historico": .lista(linhaDoAviso), "naoVistos": .inteiro,
            "tipos": .lista(.objeto(["tipo": tipoDeAviso, "rotulo": .texto, "ligado": .logico])),
        ]),
        "avisoDoItem": .nulavel(.objeto([
            "escolha": .nulavel(escolhaDeAviso),
            "item": .nulavel(.objeto(["temPrazo": .logico, "temHora": .logico, "ativo": .logico])),
            "proximo": .nulavel(instante), "ligado": .logico, "fuso": fuso,
        ], opcionais: ["geral": antesDoCompromisso])),
        "escolhasDeModulos": .objeto([
            "modulos": .lista(.objeto([
                "modulo": .texto, "nome": .texto, "id": .nulavel(identificador), "version": .nulavel(.positivo),
                "oculto": .logico, "desativado": .logico, "desativavel": .logico, "motivo": .nulavel(.texto),
                "para": .nulavel(.objeto([
                    "conexoes": .lista(.texto), "avisos": .lista(.texto), "trabalhos": .lista(.texto),
                ])),
                "antes": .nulavel(.texto),
            ])),
        ]),
        "preferenciasDeAvisos": .objeto([
            "emailDisponivel": .logico, "emailConfirmado": .logico, "fuso": fuso,
            "tipos": .lista(.objeto([
                "tipo": tipoDeAviso, "rotulo": .texto, "ligado": .logico, "emailLigado": .logico,
                "id": .nulavel(identificador), "version": .nulavel(.positivo),
            ], opcionais: ["antecedencia": antesDoCompromisso, "atualizadoEm": .nulavel(instante)])),
        ]),
        "previaDosAvisos": .objeto([
            "avisos": .lista(.objeto(["titulo": .nulavel(.texto), "antes": instante, "depois": instante])),
        ]),
        "situacaoDoCofre": .alternativas([
            .objeto(["state": .um(["empty"])]),
            .objeto([
                "state": .um(["unconfirmed", "confirmed"]), "vault_id": identificador,
                "format": .inteiro, "password_salt": .texto, "revision": .positivo,
                "generation": .positivo, "kdf": .objeto([
                    "algorithm": .texto, "version": .inteiro, "memory_kib": .inteiro,
                    "iterations": .inteiro, "parallelism": .inteiro, "salt_bytes": .inteiro,
                ]),
            ]),
        ]),
        // Os calendários de uma conta do Google, para escolher quais aparecem (Ajustes).
        "calendariosDoGoogle": .lista(.objeto(
            ["id": identificador, "nome": .texto, "visible": .logico, "version": .positivo],
            opcionais: ["carregando": .logico, "atrasadaDesde": .nulavel(instante)])),
        "contasConectadas": .objeto([
            "servicos": .lista(.objeto(["servico": .texto, "nome": .texto, "descricao": .texto], opcionais: [
                "icone": .um(["plug", "calendar-days", "mail"]), "entrada": .um(["autorizacao", "chave"]),
                "permissoes": .lista(.objeto(["id": .texto, "nome": .texto])),
            ])),
            "conectando": .lista(.objeto(["servico": .texto, "nome": .texto, "descricao": .texto], opcionais: ["icone": .um(["plug", "calendar-days", "mail"])])),
            "conexoes": .lista(.objeto([
                "id": identificador, "version": .positivo, "servico": .texto, "nome": .texto, "descricao": .texto, "rotulo": .texto,
                "situacao": .um(["conectando", "conectado", "conectado_em_parte", "atualizacao_atrasada", "precisa_reconectar", "desconectando"]),
                "motivo": .nulavel(.um(["expirada", "recusada", "revogada"])), "acesso": .nulavel(.um(["consultar", "editar", "confirmar"])),
                "permissoes": .lista(.objeto(["id": .texto, "nome": .texto, "concedida": .logico], opcionais: ["desligada": .logico])),
                "conectadaEm": instante, "atualizadaEm": .nulavel(instante),
            ], opcionais: ["icone": .um(["plug", "calendar-days", "mail"]), "calendariosAtrasados": .lista(.objeto(["nome": .texto, "desde": instante])), "envio_simulado": .logico])),
        ]),
        "navegarDriveGoogle": .nulavel(.objeto([
            "arquivos": .lista(.objeto(["id": .texto, "nome": .texto, "tipo": .texto, "pasta": .logico, "local": .nulavel(identificador), "link": .como(#"https://drive\.google\.com/[^\s]{1,2040}"#)])),
            "unidades": .lista(.objeto(["id": .texto, "nome": .texto])), "proxima": .nulavel(.texto),
        ])),
        "metadadosDaCopiaDoGoogle": .objeto(["disponivel": .logico], opcionais: [
            "motivo": motivoDaCopia, "nome": .texto, "tipo": .texto, "nativo": .logico,
            "tamanho": .nulavel(.inteiro), "versao": .texto, "pode_baixar": .logico,
            "organizacao": .um(["sim", "desconhecida"]),
        ]),
        "copiasDoGoogle": .objeto(["copias": .lista(.objeto([
            "id": identificador, "versao": .positivo, "estado": .um(["copiando", "pronta", "falhou"]),
            "motivo": .nulavel(motivoDaCopia), "formato": .um(["pdf", "editavel", "original"]),
            "arquivo": .nulavel(identificador), "criada_em": instante, "conexao": identificador,
            "item": identificador, "nome": .nulavel(.texto), "destino": .nulavel(identificador),
        ]))]),
        "arquivosGoogle": .nulavel(.objeto([
            "conta": .texto, "mais": .logico, "itens": .lista(.objeto([
                "id": identificador, "nome": .nulavel(.texto),
                "destino": .nulavel(.como(#"https://drive\.google\.com/[^\s]{1,2040}"#)),
                "disponivel": .logico,
            ])),
        ])),
        "drive": .objeto([
            "items": .lista(.objeto([
                "id": identificador, "parent_id": .nulavel(identificador), "name": .texto,
                "kind": .um(["folder", "file"]), "version": .positivo, "origin": .nulavel(.um(["upload", "timbro", "google"])),
                "media_type": .nulavel(.um(["application/pdf", "image/jpeg", "image/png", "application/json", "application/zip", "application/octet-stream"])),
                "status": .um(["ready", "pending"]), "modified_at": instante,
                "trash_id": .nulavel(identificador), "deleted_at": .nulavel(instante), "expires_at": .nulavel(instante),
            ])),
            "total_bytes": .inteiro, "trash_bytes": .inteiro,
        ], opcionais: ["uploads_available": .logico]),
        "projetos": .objeto([
            "hoje": dia, "projetos": .lista(.objeto(camposDoProjeto, opcionais: ["descricao": .texto, "cena": .um(CenasDeCapa.todas)])),
            "entregas": .lista(.objeto(
                camposDaTarefaDoProjeto.merging(["projeto": identificador, "nomeDoProjeto": .texto]) { $1 },
                opcionais: ["externa": .logico])),
        ], opcionais: ["indisponiveis": .lista(.texto)]),
        "detalheDoProjeto": .nulavel(.objeto([
            "hoje": dia,
            "projeto": .objeto(camposDoProjeto.merging(["inicio": dia]) { $1 }, opcionais: ["descricao": .texto, "cena": .um(CenasDeCapa.todas)]),
            "tarefas": .lista(tarefaDoProjeto), "semProjeto": .lista(tarefaDoProjeto),
        ], opcionais: ["indisponiveis": .lista(.texto)])),
        "projetoDaTarefa": .nulavel(.objeto([
            "version": .positivo, "projeto": .nulavel(identificador),
            "projetos": .lista(.objeto(["id": identificador, "nome": .texto])),
        ])),
        "projetosDasTarefas": .objeto([
            "vinculos": .lista(.objeto(["tarefa": identificador, "projeto": identificador, "nome": .texto])),
        ]),
        "materiaisRecentes": .objeto(["materiais": .lista(.objeto([
            "id": identificador, "projeto": .texto, "origem": .texto, "icone": .texto,
            "titulo": .texto, "destino": .texto,
        ]))]),
        "itensDoProjeto": .nulavel(.objeto([
            "grupos": .lista(.objeto(
                [
                    "tipo": tipoDeRegistro, "titulo": .texto, "icone": .texto, "total": .inteiro,
                    "itens": .lista(itemLigado),
                ],
                opcionais: ["deFora": .logico])),
        ])),
        "registrosVinculaveis": .nulavel(.objeto([
            "tipos": .lista(.objeto(["tipo": tipoDeRegistro, "titulo": .texto])),
            "tipo": .nulavel(tipoDeRegistro),
            "registros": .lista(.objeto([
                "id": identificador, "titulo": .texto, "situacao": .nulavel(.texto), "ligado": .logico,
            ])),
        ])),
        "projetosDoRegistro": .nulavel(.objeto([
            "projetos": .lista(.objeto([
                "id": identificador, "nome": .texto, "arquivado": .logico,
                "ligacao": .nulavel(.objeto(["id": identificador, "version": .positivo])),
            ])),
        ])),
        "rotinaDeHabitos": .objeto(["hoje": dia, "fuso": fuso, "habitos": .lista(habito)]),
        "listaDeHabitos": .objeto([
            "habitos": .lista(.objeto([
                "id": identificador, "version": .positivo, "name": .texto, "icon": iconeDoHabito,
            ]))
        ]),
        "detalheDoHabito": .nulavel(.objeto([
            "id": identificador, "version": .positivo, "name": .texto, "icon": iconeDoHabito,
            "weekly_target": .inteiro, "paused": .logico, "archived": .logico,
        ], opcionais: ["week_days": .inteiro])),
        "personagemDeHabitos": .objeto([
            "id": identificador, "version": .positivo,
            "haircut": .um(["ondas", "cachos", "curto", "longo"]),
            "hair_color": .um(["preto", "castanho", "ruivo", "prata"]),
            "glasses": .um(["sem", "redondos", "retos"]), "tone": .um(["tom_1", "tom_2", "tom_3", "tom_4"]),
            "shirt": .um(["preta", "anil", "terracota", "verde"]), "visible": .logico,
        ]),
        "tarefasDeHoje": .objeto([
            "hoje": dia, "fuso": fuso, "tarefas": .lista(tarefaDeHoje), "abertas": .inteiro,
            "concluidas": .inteiro,
        ], opcionais: ["indisponiveis": .lista(.texto)]),
        "tarefasDoSeuDia": .objeto(["hoje": dia, "fuso": fuso, "tarefas": .lista(tarefa)]),
        "detalheDaTarefa": .nulavel(tarefa),
        "listaDeTarefas": .objeto(["tarefas": .lista(tarefaDaLista)], opcionais: [
            "sources": .lista(.objeto(["id": .texto, "name": .texto])), "indisponiveis": .lista(.texto),
        ]),
        "minhaConta": .nulavel(.objeto([
            "nome": .texto, "email": .nulavel(.texto), "emailConfirmado": .logico, "trocaEmailPendente": .logico, "fuso": fuso,
            "aparencia": .objeto(["theme": .um(["sistema", "claro", "grafite"]),
                                  "transparency": .logico, "reduce_motion": .logico, "version": .positivo]),
        ])),
        // `choice`, `photo` e `photo_available` são opcionais: o serviço de antes responde só `cover`.
        "capaDoPainel": .nulavel(.objeto(
            ["id": identificador, "version": .positivo, "cover": imagemDaCapa],
            opcionais: [
                "choice": .um(["gravura_1", "gravura_2", "sem_imagem", "foto_propria"]),
                "scene": .um(CenasDeCapa.todas),
                "photo": .nulavel(imagemDaCapa), "photo_available": .logico,
            ])),
        "onboarding": .nulavel(.objeto([
            "id": identificador, "version": .positivo, "current_step": .um(["boas_vindas", "perfil", "painel", "cofre", "contas", "revisao"]),
            "completed_steps": .lista(.texto), "skipped_steps": .lista(.texto), "finished": .logico,
            "finished_at": .nulavel(.texto), "resume_seen": .logico,
        ])),
        "preferenciaDoMenu": .objeto([
            "id": identificador, "version": .positivo, "format": .um(["indice", "capsula", "veleiro", "borda"]),
            "menu_shortcuts": .lista(destinoDoMenu), "collapsed_groups": .lista(.um(["meu_dia", "trabalho", "pessoal"])),
            "summaries": .logico,
        ]),
        "perfilDaConta": .nulavel(.objeto([
            "id": identificador, "version": .positivo, "name": .texto, "email": .nulavel(.texto), "fuso": fuso,
            "photo_id": .nulavel(identificador), "preferred_name": .nulavel(.texto),
            "links": .lista(.objeto(["type": .um(["portfolio", "linkedin", "instagram"]),
                "url": .nulavel(.como(#"https://[^\s]{1,2040}"#))]), quantidade: 3),
        ])),
        "fusoDaConta": .nulavel(.objeto([
            "id": identificador, "version": .positivo, "fuso": fuso, "reconhecido": .logico,
            "recusados": .lista(fuso),
        ])),
        "semanaDaAgenda": .objeto(resumoDaAgenda.merging(["limited": .logico]) { $1 },
                                   opcionais: ["google": estadoGoogle, "google_series_pending": .logico, "unsupported_time_zone": .logico, "google_write_available": .logico]),
        "mesDaAgenda": .objeto(["today": dia, "time_zone": fuso, "hoje": periodoDaAgenda],
                               opcionais: ["mes": periodoDaAgenda, "google_series_pending": .logico, "unsupported_time_zone": .logico]),
        "agendaDoPainel": .objeto(resumoDaAgenda, opcionais: ["google": estadoGoogle]),
        "eventosDoGoogle": .lista(eventoGoogle),
        "fotoDoParticipante": .objeto(["foto": .nulavel(.objeto([
            "tipo": .um(["image/png", "image/jpeg"]),
            "dados": .como("[A-Za-z0-9+/]{1,349998}={0,2}"),
        ]))]),
        "agendaDoSeuDia": .objeto(resumoDaAgenda),
        "detalheDoEvento": .objeto([
            "version": .positivo, "exceptions_version": .inteiro,
            "definition": .objeto(
                camposDoCompromisso.merging([
                    "recurrence": regra,
                    "exceptions": .lista(.objeto(["original_date": dia, "replacement": substituto])),
                ]) { $1 }, opcionais: textosDoCompromisso),
        ]),
        "detalheDaReserva": .alternativas([
            .objeto(["version": .positivo, "task_id": identificador, "title": .texto, "schedule": horarioComHora]),
            .objeto(intervalo.merging(["busy": .verdadeiro]) { $1 }),
        ]),
        "reservasDaTarefa": .objeto([
            "time_zone": fuso, "limited": .logico,
            "occurrences": .lista(.objeto(intervalo.merging(["event_id": identificador]) { $1 })),
        ]),
        "leituraAtual": .objeto(["livro": .nulavel(livro), "fuso": fuso]),
        "estanteDaBiblioteca": .objeto(["obras": .lista(obraAssistida), "livros": .lista(livroNaEstante)]),
        "notasDasObras": .objeto([
            "ligacoes": .lista(notaDaObra),
            "disponiveis": .nulavel(.lista(.objeto(["id": identificador, "titulo": .texto]))),
        ]),
        "resumoDaBiblioteca": .objeto(
            ["livros": .lista(livro), "leituraAtual": .nulavel(identificador), "semana": semanaDeLeitura],
            opcionais: ["busca_de_capas": .logico]),
        "sessaoDeLeitura": .objeto([
            "sessao": .nulavel(.objeto([
                "id": identificador, "version": .positivo, "work_id": identificador, "title": .texto,
                "author": .nulavel(.texto), "page_count": .nulavel(.positivo), "page": .nulavel(.inteiro),
                "cover_id": .nulavel(.positivo), "capa": .nulavel(enderecoDaCapa),
                "status": .um(["andando", "pausada"]), "accumulated_ms": .inteiro,
                "started_at": .nulavel(instante),
            ], opcionais: ["photo_id": .nulavel(identificador)])),
            "agora": instante,
        ]),
        "procurarCapas": .objeto([
            "situacao": .um(["ok", "desligada", "indisponivel"]),
            "capas": .lista(.objeto([
                "cover_id": .positivo, "title": .texto, "author": .nulavel(.texto),
                "year": .nulavel(.inteiro), "preview": enderecoDaCapa,
            ])),
        ]),
        "historicoDeLeitura": .nulavel(.objeto(["registros": .lista(registroDeLeitura), "mais": .logico])),
        "respostaProntaDeHoje": .alternativas([
            .objeto(["situacao": .um(["indisponivel"])]),
            .objeto(["situacao": .um(["sem_permissao"]), "fonte": .texto]),
            .objeto([
                "situacao": .um(["encontrada"]), "fonte": .texto, "total": .inteiro,
                "registros": .lista(.objeto(
                    ["id": identificador, "titulo": .texto, "destino": .texto, "hora": .nulavel(.texto)],
                    opcionais: ["origem": .texto, "atrasada": .logico])),
            ]),
        ]),
        "respostaProntaDeAvisos": .alternativas([
            .objeto(["situacao": .um(["indisponivel"])]),
            .objeto(["situacao": .um(["sem_permissao"]), "fonte": .texto]),
            .objeto([
                "situacao": .um(["encontrada"]), "fonte": .texto, "total": .inteiro,
                "registros": .lista(.objeto([
                    "id": identificador, "titulo": .texto, "destino": .texto, "hora": .nulavel(.texto),
                ])),
            ]),
        ]),
        "regrasPessoais": .objeto([
            "daily_limit": .positivo,
            "models": .lista(.objeto([
                "name": .texto, "title": .texto, "description": .texto, "source_authorized": .logico,
                "calendars": .lista(.objeto(["id": identificador, "name": .texto])),
                "examples": .lista(.objeto(["title": .texto, "scope": .texto])),
            ])),
            "rules": .lista(.objeto([
                "id": identificador, "version": .positivo, "model": .texto, "title": .texto, "summary": .texto,
                "status": .um(["ativa", "desligada", "suspensa", "pausada"]),
                "notice": .nulavel(.um(["suspensa", "pausada", "limite", "sem_busca"])),
                "notice_at": .nulavel(instante),
                "runs": .lista(.objeto([
                    "id": identificador, "version": .positivo, "at": instante, "reason": .nulavel(.texto),
                    "undone": .logico,
                    "items": .lista(.objeto([
                        "id": identificador, "version": .positivo, "title": .texto,
                        "record_id": .nulavel(identificador),
                        "status": .um(["criada", "desfeita", "mantida", "limite"]),
                    ])),
                ])),
            ])),
        ]),
        "previaDaRegra": .nulavel(.objeto([
            "items": .lista(.objeto(["title": .texto, "at": instante, "done": .logico])),
            "without_search": .inteiro, "daily_limit": .positivo,
        ])),
        "ajustesDeIa": .objeto([
            "status": .um(["indisponivel", "sem_teto", "teto_atingido", "disponivel"]),
            "policy": .nulavel(politicaDaIa), "provider": .nulavel(.texto), "retention": .nulavel(.texto),
            "renews_at": .nulavel(instante), "timezone": fuso, "sources": .lista(fonteDaIa),
        ]),
        "propostasDoAssistente": .objeto(["proposals": .lista(proposta)]),
        "perguntaLivre": .objeto(
            ["situacao": .um([
                "gravado", "preparado", "indisponivel", "sem_teto", "sem_fontes", "fonte_repetida",
                "aceite_pendente", "descartado", "teto_atingido", "resposta_invalida", "sem_resultado",
                "provedor_indisponivel", "custo_alterado", "conflito", "preparando", "respondida",
            ])],
            opcionais: ["id": identificador, "naoConsultadas": .lista(.texto), "consultadasEmParte": .lista(.texto), "permissao": .texto]),
        "conversasDoAssistente": .objeto(["conversas": .lista(conversaDoAssistente)]),
    ]

    private static let conversaDoAssistente = Formato.objeto([
        "id": identificador, "pergunta": .texto,
        "estado": .um(["preparando", "respondida", "indisponivel"]), "version": .positivo,
        "criadaEm": instante,
        "resposta": .nulavel(.objeto([
            "texto": .texto, "contagem": .nulavel(.inteiro),
            "referencias": .lista(.objeto(
                ["fonte": .texto, "id": identificador],
                opcionais: ["titulo": .texto, "destino": .texto])),
        ])),
    ])
    private static let campoDaProposta = Formato.alternativas([
        .objeto(["rotulo": .texto, "texto": .texto]),
        .objeto(["rotulo": .texto, "dia": dia]),
        .objeto(["rotulo": .texto, "centavos": .inteiro]),
        .objeto(["rotulo": .texto, "oculto": .logico]),
    ])
    private static let resumoDaProposta = Formato.objeto(
        ["titulo": .texto, "destino": .texto, "consequencia": .texto, "campos": .lista(campoDaProposta)],
        opcionais: ["fonte": .objeto(["titulo": .texto, "destino": .texto])])
    private static let proposta = Formato.objeto([
        "id": identificador, "version": .positivo, "origin": .um(["assistente", "agente"]),
        "agent_client": .nulavel(.um(["agente-claude-code", "agente-codex"])),
        "conversation_id": .nulavel(identificador), "action": .texto, "records": .lista(identificador),
        "risk": .um(["reversivel", "financeira", "externa"]),
        "state": .um([
            "pendente", "enviando", "confirmada", "nao_feita", "a_conferir", "recusada",
            "cancelada", "desfeita",
        ]),
        "title": .texto, "destination": .texto, "operation_id": .nulavel(identificador),
        "created_at": instante, "decided_at": .nulavel(instante), "summary": .nulavel(resumoDaProposta),
        "seal": .nulavel(.como("[0-9a-f]{64}")), "refusal": .nulavel(.texto),
    ])

    private static let recibo = Formato.objeto([
        "contract": .um(["sync/v1"]), "operation_id": identificador, "entity_id": identificador,
        "result": .um(["applied", "conflict", "rejected"]),
        "code": .nulavel(.texto),
        // Lido só para exigir o formato: quem escreve a frase é `lerRecibo`.
        "message": .nulavel(.texto),
        "version": .nulavel(.positivo), "change_number": .nulavel(.positivo), "recorded_at": instante,
        "conflicts": .lista(
            .objeto(
                ["field": .como("[a-z][a-z0-9_]{0,63}")],
                opcionais: ["current": .alternativas([.simples, horario, quando, .objeto(["replacement": substituto])])])),
        "last_change": .nulavel(
            .objeto([
                "channel": .um(["web", "mac", "timbro", "assistente", "agente", "trabalho"]), "at": instante,
            ])),
    ])

    static func lerRecibo(_ valor: Any) -> Any? {
        guard var lido = recibo.ler(valor) as? [String: Any] else { return nil }
        if let codigo = lido["code"] as? String, frasesDoRecibo[codigo] == nil {
            if lido["result"] as? String == "applied" {
                // Um efeito já aplicado não pode ser tratado como recusado e repetido.
                lido["code"] = NSNull()
                lido["message"] = NSNull()
            } else {
                lido["result"] = "rejected"
                lido["code"] = "invalido"
                lido["message"] = frasesDoRecibo["invalido"] ?? NSNull()
            }
            return lido
        }
        let frase = (lido["code"] as? String).flatMap { frasesDoRecibo[$0] }
        lido["message"] = frase ?? NSNull()
        return lido
    }
}
