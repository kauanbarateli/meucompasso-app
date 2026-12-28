# `@app/servidor`

O serviço: sessão, caminho único dos comandos, consultas, fila de trabalhos, banco e diagnóstico. Não conhece o produto. Os módulos se registram nele, e quem monta é o aplicativo. Corpos que levam mais de um segundo exigem nova conferência da sessão e das permissões antes de acessar os dados.

| Porta | Promete |
|---|---|
| `api.ts` | `criarApi`: recebe `Request` e devolve `Response` em `/api/v1/comandos`, `/api/v1/consultas/{nome}` e `/api/v1/lote-de-consultas` (ADR 0134) |
| `arquivos.ts` | API de arquivos e consultas internas para exportação, exclusão e limpeza futura; a enumeração da exclusão não autoriza apagar bytes |
| `atividade.ts` | lista os totais diários por série para a operação e calcula a série vigente no agendador |
| `modulo.ts` | o que um módulo entrega: entidade, comandos, consultas, tipos acompanhados, trabalho, excluídos a apagar, exportar e excluir; `agendar` e `EsperarAntes` |
| `eliminacao.ts` | `criarEliminacao`: a exclusão de fato da conta, em etapas gravadas que podem repetir, e `excluirAgora` para a conta separada ([ADR 0070](../../docs/adr/0070-suspensao-e-exclusao-da-conta.md)) |
| `exportacao.ts` | pedido, montagem em segundo plano, entrega e remoção da cópia da conta |
| `marca-da-sessao.ts` | uma marca da sessão do navegador, para prender a ela o retorno de um serviço de fora |
| `rascunho.ts` | entrega à sessão web a chave que abre o rascunho cifrado |
| `segredos.ts` | a credencial de um serviço de fora: cifrada antes do banco, com o número da chave ao lado e a troca de chave |
| `email.ts` | `criarCorreio`: a fila de envio dos e-mails da conta, cifrada, com repetição, limite por endereço, supressão e contagem do dia; `modeloDeEmail` ([ADR 0063](../../docs/adr/0063-fila-de-email.md)) |
| `interruptores.ts` | `criarInterruptores`: o que a operação desligou, por módulo e conector, lido em até 10 segundos; `exigirModulo` e `exigirConector` recusam com `modulo_desligado`; `anotarPrevisoesVencidas` ([ADR 0076](../../docs/adr/0076-interruptor-por-modulo-e-conector.md)) |
| `inventario.ts` | `inventarioDoServico`: os dados pessoais das tabelas do serviço |
| `operacoes.ts` | `criarOperacoes`: o que sai para um serviço de fora, da proposta à conferência |
| `trabalhos.ts` | `criarExecutor`: `executar`, `disparar` (depois da resposta), `atender` (o agendador) e `limpar`; `falhas` e `reprocessar` para quem opera |
| `banco.ts` | `criarBanco` e `comoPessoa`, a única forma de chegar a dado de pessoa, e `lerComoPessoa`, sem escrita; `comoExecutor`, o papel da fila |
| `limites-de-abuso.ts` | contagens atômicas por rede, conta e credencial para conter abuso |
| `identidade.ts` | sessão a partir do pedido, por cookie ou `Bearer`, com a biblioteca de login por trás; a pergunta se há cookie de sessão, sem banco; as telas e a troca de código de `/oauth` para Mac, Timbro e agentes |

## Encerramento da própria ligação

O POST de encerramento aceita somente o acesso do Mac ou do cliente nativo de transcrição configurado, sem cookie nem corpo. A ligação é identificada pela credencial e sua geração; repetição com acesso ainda válido não altera outras ligações. Acesso vencido não encerra no serviço: o cliente apaga sua credencial e a pessoa pode encerrar em Dispositivos. A ameaça e os limites estão no [ADR 0074](../../docs/adr/0074-sair-da-conta-no-mac.md).

## Versão mínima do app instalado

O Mac manda `x-app-version` (`0.2.0`) e `x-app-contract` (o número de `sync/vN`). Abaixo de `versoesMinimas`, a resposta é 426 `app_desatualizado`, sem recibo e antes do banco. Só um dos dois cabeçalhos, ou um ilegível, é 400 `invalido`. Sem os dois, como no navegador, nada muda. As rotas fora de `/api/v1` usam `recusarPorVersao`.

**É compatibilidade, não segurança:** quem quiser omite os cabeçalhos. A mínima que vale fica só em `apps/web/servidor/montagem.ts`.

Cada módulo pode declarar em `copia` o tipo, a consulta que autoriza sua leitura
e uma vista que retorna `owner_id`, `id`, `version` e `fields`. O recebimento
negocia a lista com o aplicativo e vincula o cursor ao conjunto permitido
([ADR 0081](../../docs/adr/0081-tipos-da-copia-no-mac.md)).

## Invariantes

- **Titular, canal e cliente vêm da sessão.** O envelope que os informa é recusado.
- **A tela diz para qual conta foi montada.** O cookie é um só para todas as abas: com ele, todo comando e consulta leva `x-app-account`. Sem o cabeçalho, `invalido`; com outra conta, `sem_sessao`, sem recibo e sem ler nem gravar nada. Ele não escolhe o titular, só confere o da sessão. Sessão sem cookie não precisa dele.
- **Aceite pendente não passa.** Com `aceitesExigidos`, quem não aceitou a versão pedida recebe `aceite_pendente` em todo comando e consulta, sem recibo e sem gravar nada ([ADR 0026](../../docs/adr/0026-aceite-no-caminho-unico.md)). A leitura da conta traz os aceites junto.
- **Duas barreiras.** O módulo filtra pelo titular, e a transação assume `app_person`, sob políticas por linha. A conexão é a de `app_service`. Cada conexão nova tem o papel conferido antes da primeira consulta, inclusive as da identidade: com papel que ignora políticas, o serviço se recusa a atender.
- **Uma transação por comando.** Registro, número de mudança, recibo e trabalhos entram juntos ou nenhum entra.
- **Efeitos que só se sabem depois de gravar** vão por `efeitosDepoisDeGravar`: diário, identificadores usados e fila na mesma transação, até 10.000 por comando ([ADR 0138](../../docs/adr/0138-efeitos-depois-da-gravacao.md)).
- **Número de mudança sob bloqueio.** A linha de `change_counters` fica travada até confirmar: as gravações de um titular acontecem uma por vez, e um leitor nunca vê um número maior antes de um menor.
- **Um recibo por titular e operação.** O conteúdo é comparado por um resumo com chave (`RECIBO_CHAVE`). Trocar a chave faz o reenvio de uma operação antiga virar `conflito_de_recibo`.
- **Identificador usado não volta.** `criar` recusa um `entity_id` que o titular já teve naquele tipo, mesmo excluído: a versão voltaria a 1, e um pedido atrasado acertaria o registro novo. A prova está em `used_identifiers`, que guarda só titular, tipo e identificador e não tem prazo; o diário, sim.
- **`after` é do mesmo registro.** Tipo e identificador têm de bater. O cliente não se compara, porque quem entra de novo no Mac recebe outro `client_id`.
- **Excluir com `after` só passa se a operação citada partiu do que a pessoa via.** Juntar mudança alheia, nela ou antes na cadeia, dá conflito.
- **Clientes nativos delegados** recebem apenas as capacidades configuradas pela casca e continuam fora do acesso de primeira parte. A revalidação de gravação mantém a concessão e o aparelho ativos sob bloqueio até confirmar.
- **O que o cliente autorizado pode é conferido a cada pedido**, na concessão da pessoa: as capacidades que valem são as atuais que ela também aceitou. O token não as carrega. Cookie e `Bearer` juntos são recusados. Decisão e limites no [ADR 0019](../../docs/adr/0019-autorizacao-unica-de-clientes.md).
- **Campos de outro módulo.** Uma leitura pode usar `Contexto.temCapacidade` para esconder um campo de outro módulo. A própria operação continua exigindo a capacidade com que foi registrada.
- **Número fora da faixa não entra.** `1e999` é recusado na leitura do pedido, sem recibo.
- **Cadastro e recuperação protegidos.** Contagens atômicas por rede e gerais usam janelas de hora UTC e resumos com chave diária aleatória; acima do teto, pedem desafio visível. Ameaça: cadastros e pedidos automatizados afetarem a disponibilidade. Limite: o desafio disponível é simulador; os limites ficam desligados e não podem ser ativados em produção sem provedor real. A limpeza remove os contadores até 24 horas depois da janela.
- **Recuperação por endereço.** O correio controla os envios por endereço; depois dos tetos, espaça a entrega sem calar a recuperação. Para endereço ainda não confirmado, a disputa conserva o limite próprio: atingido o teto, não envia outro link e mantém a resposta uniforme.
- **Diagnóstico sem conteúdo.** Tipo, nome registrado, canal, código, duração, contagem e identificador do pedido; de erro interno, a classe e o código do banco, nunca a mensagem.
- **Diagnóstico sem conteúdo.** A lista permite tipo, operação registrada, canal, código, duração, contagem, código do pedido, módulo, versão e referência opaca da conta. A falha leva classe e código técnico permitidos. A guarda expira em 30 dias. O [ADR 0064](../../docs/adr/0064-diagnostico-sem-conteudo.md) descreve os alertas e a entrega.
- **Confirmação de senha.** Para impedir que um cookie roubado baste para uma ação sensível, `confirmarSenha` confere a senha da própria sessão web no pedido da ação. A porta devolve só o resultado, usa o mesmo limite e a mesma normalização do cadastro, e distingue recusa da senha, sessão ausente, token e falha do serviço. Tentativas de ações autenticadas compartilham o limite pela sessão; a entrada conta por conta e rede.
- **A senha em claro pode ficar na memória.** Ameaça: quem lê a memória do processo a encontra depois de o cadastro terminar. Motivo: o derivado é calculado antes da transação, para nenhuma conexão ficar presa, e chega à biblioteca pelo contexto assíncrono (`identidade.ts`). Uma conexão aberta durante o próprio cadastro herda esse contexto, e a senha fica enquanto ela viver. Limite: nenhum caminho a leva a outro pedido, porque quem espera resposta dessa conexão lê o próprio contexto, e o derivado só é entregue para a mesma senha.

## Pessoas ativas

Cada módulo declara ações úteis no registro de comandos. A lista ordenada de pares módulo/comando define a série. Em Tarefas, criar, editar, concluir e reabrir conta como ação útil. A montagem rejeita declarações do Cofre. Só um comando da pessoa com recibo aplicado pode contar.

O recibo interno recebe o dia civil no fuso da conta e a série, sem mudar o formato público. O dia vem do instante original limitado pelo cadastro e pela chegada. Uma data inválida ou anterior à chegada em mais de 60 dias fica sem dia. A reserva diária projeta uma linha por conta, dia e série a partir dos recibos. Recibos anteriores à classificação não têm o dia original. A limpeza do executor remove as linhas por conta com mais de 90 dias e retira a classificação correspondente dos recibos.

Na reserva diária, calcula-se a janela inclusiva de 30 dias por data do relatório (UTC). Os dias que faltaram entram juntos. Os últimos 68 dias podem receber correções por sincronização atrasada, incluindo a virada do fuso e o retorno D7. Primeira ação é o primeiro dia útil observável na série, no período em que os dados por conta ainda estão guardados. A espera é medida em dias civis desde o cadastro e somada por coorte. O retorno é contado na coorte da primeira ação, pela presença de uma ação exatamente no dia 1 ou 7. Primeira ação, espera e retornos aparecem como “menos de 5” quando a coorte tem menos de cinco pessoas. Uma nova definição reaproveita os recibos das ações em comum no período de guarda. A definição anterior recebe ações até o fim do dia UTC da troca.

A marca de conta de teste ou carga fica em tabela privada e é gravada pela operação; o papel da pessoa não pode lê-la nem alterá-la. A apuração exclui essas contas. A exclusão projeta os recibos que faltam antes da cascata. Conserva só uma contribuição anônima no dia da exclusão; a contagem a inclui enquanto esse dia estiver na janela de 30 dias. A marca expira quando o dia sai da janela. Primeira ação, espera e retornos são reapurados sem a conta excluída. A fila não lê a projeção nem o corpo dos recibos para calcular o total. O comando local de operação fica em `infra/banco`; painel e aviso aos 100 ficam com OP-02.

## A fila

- **Preparar e gravar.** `preparar` lê e calcula sem transação aberta: cada leitura é uma transação curta que não escreve nem trava linha. `gravar` é uma transação só, que o banco interrompe aos 3 s, antes de a pessoa desistir de esperar, aos 5.
- **Uma vez, quando o efeito é no banco.** `gravar` roda no papel do titular, e a conclusão é gravada na mesma transação: os dois valem, ou nenhum. Comando emitido por trabalho tem `operation_id` tirado do número do trabalho e recibo com canal `trabalho`.
- **Efeito fora do banco não entra aqui.** Desfazer a transação não desfaz uma chamada a serviço de fora. A confirmação e a conferência na origem são de FN-06.
- **Posse com prazo de 5 minutos.** A tomada sobe a versão da linha. O executor antigo encontra outra versão, ou o prazo vencido, e desfaz o que fez; também não registra falha, haja ou não sucessor. Enquanto ele tem a linha travada, ninguém a toma.
- **Oito tentativas**, com 1, 5, 15, 30, 60, 180 e 360 minutos entre elas, ou a espera que o provedor pedir, se for maior. A tentativa conta na tomada: o trabalho que derruba o processo também desiste.
- **Cinco por módulo e um por conta conectada**, contando todos os executores. A tomada é uma por vez, sob trava. No módulo cujo trabalho chama serviço de fora (`dividePorPessoa`: conexões, ClickUp e, com a cópia do Drive ligada, arquivos), cada pessoa toma até 2 das cinco vagas quando outra também tem trabalho vencido, e até 4 quando está sozinha; vem primeiro o mais antigo de cada pessoa, depois o segundo.
- **Vaga que abre.** Quem termina um trabalho toma o seguinte na hora, até 75 s do início do passo. Se o processo que ocupava a vaga morreu, não há quem a perceba: o que esperava começa na próxima resposta ou na reserva, depois de vencida a posse.
- **Papel do executor (`app_worker`)**: lê e muda a fila, apaga o que venceu (de recibos e diário vê só a data; das tabelas de autorização, número, vencimento e vínculo) e lista titulares. Não lê conteúdo de ninguém. O trabalho em si roda como `app_person`, preso ao titular gravado nele.
- **Titular, permissão e módulo** são conferidos na hora de executar. Sem eles, o trabalho termina `canceled`, sem efeito.
- **Nenhum trabalho novo depois de 75 s** do início da chamada. É o limite do passo. O que sobrar fica para a próxima resposta ou para a reserva.
- **A limpeza** vai junto da chamada do agendador entre 7h e 7h30 UTC: recibos e diário com mais de 90 dias, concluídos e cancelados com mais de 30, falhas com mais de 90, tokens e códigos de autorização vencidos, o vínculo de código que ficou sem token, o acesso que não virou conta e, por titular, os excluídos que o módulo declarar. Ela apaga **um dia depois** do prazo, contado pelo relógio mais atrasado entre o do processo e o do banco.
- **O banco também guarda o prazo.** A política de cada tabela impede o `app_worker` de apagar antes da hora pelo relógio do banco, e o que não terminou nunca sai. Nos excluídos, quem apaga é o módulo, no papel da pessoa: ali não há política, só o corte da limpeza. A data de cada linha é a do processo que a gravou, menos a do vínculo de código, que é a do banco.
- **As tabelas de autorização** saem primeiro, em lotes de 1.000, cada um na própria transação, e a falha de uma não prende o resto ([ADR 0019](../../docs/adr/0019-autorizacao-unica-de-clientes.md)). O resto sai como antes, em uma transação só.

## Metas, como se contam

- **Três consultas por hora** com o produto parado são três **visitas** ao banco, porque é a visita que o acorda. O teste conta as visitas e os comandos de cada uma.
- **Dez segundos** para começar valem quando há vaga no módulo. Sem vaga, o trabalho começa quando uma abre.
- **Exceção:** a vaga que abre depois de 75 segundos do início do passo só é usada na próxima resposta ou na reserva, que vem a cada 30 minutos. O trabalho não se perde nem gasta tentativa. Tomado mais tarde, ele morreria com a rota, aos 90 s, e prenderia a vaga pelos 5 minutos da posse.
- **O tempo de resposta de `/api/trabalhos`** varia com o que há na fila. Só o vê quem tem o segredo, que é o agendador.

O que demora vai em `preparar`. O registro pode mudar entre as duas partes: `gravar` lê de novo o que decide a gravação, e os comandos levam `observedVersion`.

## Operação externa confirmada

Tudo o que sai para um serviço de fora. Quem usa chama `criarOperacoes` com os conectores, registra o `modulo` devolvido e propõe com `propor`, na própria transação. A decisão está nos ADRs [0020](../../docs/adr/0020-operacao-externa-confirmada.md) e [0027](../../docs/adr/0027-operacao-externa-no-servico.md).

| Comando | De → para |
|---|---|
| `confirmarOperacao` | proposta → confirmada. Leva o resumo (`seal`) que a consulta deu |
| `cancelarOperacao` | proposta → cancelada |
| `encerrarOperacao` | a conferir à mão → concluída |
| `reproporOperacao` | a conferir à mão → proposta, passado o prazo em que o provedor ainda a concluiria; antes, `ainda_pode_concluir` |
| `conferirOperacaoDeNovo` | recomeça a validade; confirmada vencida volta a proposta |

As passagens que o banco aceita, e nenhuma outra:

| De | Para |
|---|---|
| proposta | confirmada, cancelada, recusada |
| confirmada | em andamento; cancelada antes do envio (`called_at` vazio) |
| em andamento | concluída, proposta, recusada, incerta |
| incerta | concluída, proposta, a conferir à mão |
| a conferir à mão | concluída, proposta |

De proposta para recusada só a releitura que a pessoa pediu: a origem não aceita mais (sem permissão, lista mudada ou pedido recusado), e o banco exige esse motivo quando não houve confirmação.

Consultas: `detalheDaOperacao` (com o conteúdo, enquanto existe) e `historicoDeOperacoes` (tipo, provedor, canal, situação e instantes).

- **Só a pessoa decide.** Confirmar, encerrar e propor de novo só pelos canais `web` e `mac`. O assistente e os agentes propõem.
- **A confirmação é de um conteúdo.** O resumo tem chave e prende operação, titular, revisão e conteúdo. A proposta que muda, ou que volta de qualquer lugar, sobe a revisão. Confirmar o que já foi confirmado é conflito.
- **10 minutos**, pelo relógio do banco, contados da proposta ou de quando a pessoa conferiu de novo. Conferidos ao confirmar e ao executar.
- **Nunca repetir.** "Em andamento" é confirmado no banco antes da chamada, sem transação aberta durante ela. Trabalho que volta e acha a operação em andamento espera o prazo da chamada e a deixa incerta. Dali só se confere. E só grava "em andamento", e depois só chama, quem ainda tem a posse do trabalho com tempo para a chamada inteira; quem congelou e acordou tarde não envia (tabela no ADR 0027).
- **Conferência.** Até cinco, com 1, 5, 15 e 60 minutos entre elas. "Nada mudou" só vale depois do prazo de início (10 s), mais o tempo da chamada, mais o prazo de gravação do conector, somados no envio e gravados na linha (`effect_until`). Sem prova, fica a conferir à mão, e nada mais consulta a origem.
- **O texto da pessoa** (conta, destino, antes e depois) sai do banco quando a operação termina. Recibo, diário, trabalho e diagnóstico nunca o levam.
- **Prazos.** Proposta esquecida por 30 dias é cancelada; o histórico sem texto sai 90 dias depois de terminar; o que está a conferir à mão fica até a pessoa encerrar.
- **A tela não precisa insistir.** `checking` só é verdade enquanto uma conferência roda.
- **Ninguém fica "conferindo" para sempre.** Quando a fila desiste do trabalho, a operação sai dali na mesma transação (`desistir`, em `lib/desistencia.ts`). Se o trabalho morre sem registrar (processo morto na última tentativa, trabalho cancelado ou já apagado), a leitura já mostra o estado certo, e o comando da pessoa grava o salto antes de agir. **Confirmada volta a proposta**, com `not_applied`: "em andamento" é gravado antes da chamada, então nada saiu. O resto vai para a conferir à mão.

**Limites conhecidos.** O estado que a fila muda não entra no diário de sincronização.

## Credenciais de serviços de fora

A tabela fica no esquema `connection_private`, com o papel próprio `app_secrets`, que o serviço assume dentro da transação da pessoa só para ler e gravar. O papel da pessoa e o da fila não a alcançam, e a política dele filtra o titular. A cifra é AES-256-GCM, presa à chave, ao titular e ao identificador: copiada para outra linha, não abre.

`lerChaves` recebe `número:base64,número:base64`, com chaves de 32 bytes; a primeira é a atual. **Trocar de chave são dois passos:** primeiro a nova entra atrás da atual em todos os processos (`1:antiga,2:nova`), depois passa à frente (`2:nova,1:antiga`), e só então `trocarChave` roda. A antiga sai quando ela devolve zero trocadas e zero ilegíveis.

**Ameaça.** Quem lê o ambiente do serviço e o banco abre tudo; quem lê só o banco, ou uma cópia dele, não. **Limite.** A chave fica na memória do processo, e o papel `app_service` pode assumir `app_secrets`: a separação protege de consulta errada e de exportação, não de quem executa código no serviço.

## Acompanhar mudanças

Quem precisa saber que um registro mudou declara `acompanha: [tipo]` no próprio registro de módulo. Quem muda o registro não o conhece.

- **O que o comando grava**, na mesma transação: uma linha em `jobs` para cada interessado, com o titular, `kind` (o interessado), `entity_type`, `entity_id` e a hora. Nada do conteúdo, nem qual foi a operação. Sem a linha, não há registro, número nem recibo.
- **O que o interessado recebe**: `{ tipo, id }` em `trabalho`, e lê o estado atual. A linha pode ser executada depois de outra mudança, mais de uma vez para o mesmo estado, ou quando o registro já não existe: o resultado tem de ser o mesmo.
- **Duas linhas do mesmo registro podem rodar juntas.** O limite é por módulo, não por registro. Quem grava a partir delas trava o titular (`travarContadorDeMudancas`) ou se apoia em uma unicidade no banco.
- **Só comando passa por aqui.** A limpeza dos excluídos e a exclusão da conta não avisam ninguém: cada módulo apaga o que guardou.

## Para um módulo entrar

1. `entidade`: `ler`, `inserir`, `atualizar` e `remover`, sempre filtrando pelo titular.
2. Comandos: `criar`, `editar` ou `excluir`, com capacidade, formato dos campos e regra pura.
3. `sigilosos`: campos que nunca entram em recibo, diário, valor atual de conflito ou diagnóstico.
4. Consultas em duas metades: `carregar` as linhas e `montar` o que aparece.
5. Tabela nova: `owner_id` na chave, `version`, política por linha, e uma linha em `apps/web/tests/isolamento.banco.test.ts`.
6. `trabalho`, se o módulo acompanha algum tipo: `preparar` e `gravar` recebem só tipo e identificador e leem o estado atual; `permitido` cancela o que perdeu a permissão.
7. `excluidos`, se o módulo guarda registro excluído: o prazo e `apagarAnteriores`.
8. `inventario`: ver abaixo.

## Declarar os dados pessoais

Cada módulo escreve `lib/inventario.ts`, com uma entrada por tabela (`esquema.tabela`) e cada coluna marcada como `texto`, `identificacao` ou `tecnico`, e o entrega no campo `inventario` de `definirServidor` ([ADR 0025](../../docs/adr/0025-inventario-no-contrato-de-modulo.md)).
Tabela com dado pessoal diz `guarda`, `para`, `prazo` (o que o código faz) e `recebe`; sem dado pessoal, diz `semDadoPessoal` com o motivo. A entrada vai, igual, para a "Lista completa" da política de privacidade (`apps/web/legal/privacidade-1.ts`, enquanto for rascunho): escreva para quem usa.
`pnpm vitest run apps/web/tests/inventario.banco.test.ts` acusa tabela ou coluna sem declaração, repetida ou que não existe.

## Aplicativos instalados

A lista de aplicativos atendidos é fechada, em `lib/aplicativos.ts`; quem monta entrega as capacidades deles, com o texto da tela de aceite. Cada um é um aparelho (`identity.device`), com vida própria sem a sessão do navegador ([ADR 0029](../../docs/adr/0029-aparelho-com-vida-propria.md)). `identidade.aparelhos.encerrar` derruba um; `encerrarTodos` derruba os da conta e serve à operação.

## Ainda não existe

Lote, recebimento e cursor (sincronização); conector de verdade e registro das operações no aplicativo (MC13-01 em diante); desligar módulo pela pessoa (hoje o executor aceita a função `moduloAtivo`, e ninguém a fornece); página Dispositivos, telas finais de aceite e cadastro de outros aplicativos além do Mac (ADR 0029); limpeza das sessões vencidas (MC03-02); limite de pedidos; rotas de cadastro e entrada.

Testar: `pnpm vitest run packages/servidor` (precisa do Docker no ar).

## Armazenamento privado (em construção)

A porta e os adaptadores de armazenamento ficam em [`@app/conectores`](../conectores/README.md), que assina pedidos para S3 com `aws4fetch` 1.0.20 (MIT). A leitura retorna fluxo, e o envio vincula tamanho, método, chave e condição de não sobrescrever; o endereço expira em 15 minutos. A condição depende do armazenamento e não substitui a cópia dos bytes conferidos para outra chave.

Ameaça: um endereço vazado pode ser usado enquanto for válido. Motivo: o prazo curto e a assinatura limitam a capacidade entregue. Limite: a porta ainda não está ligada à produção, e a limpeza de órfãos depende de MC21-01. O simulador não comprova a compatibilidade de um provedor real.

OP-06 precisa decidir as regras de origem cruzada do armazenamento, a política de conteúdo da página e o caminho do Mac, onde a tela não fala diretamente com a rede. O endereço de leitura só pode ser habilitado quando a origem separada garantir `X-Content-Type-Options: nosniff`; o simulador emite esse cabeçalho, mas isso não comprova a configuração de um provedor. PDF é entregue como anexo com nome fixo `documento.pdf` assinado. A futura tela deve ler os bytes diretamente do armazenamento e salvá-los no navegador com o nome limpo devolvido pela API, sem colocá-lo no endereço; o armazenamento precisa permitir essa leitura cruzada para a origem do aplicativo. No Mac, a ponte é quem salva o arquivo. Essas partes ainda não estão construídas. O adaptador em memória é apenas para ensaios locais e não serve para medir a memória do serviço.

Para PDF, a conferência em fluxo verifica os bytes de assinatura, o resumo e o marcador final `%%EOF`; ela não é um validador completo da estrutura nem remove conteúdo ativo. Por isso PDF é sempre anexo, em origem separada com `nosniff`.

A consulta para futura exportação enumera versões prontas e marca o ponteiro atual apenas no instante da consulta. O histórico vem como `unverified`: os bytes podem ter sido removidos. LG-01 terá de confirmar cada chave e coordenar leitura com substituição e limpeza.

Para imagens, `sharp` 0.35.6 (Apache-2.0) usa libvips como biblioteca separada e sem modificações (LGPL-3.0 ou posterior), exceção aceita pelo responsável. Os pacotes `@img/sharp-libvips-*` trazem outros componentes e seus avisos; preserve os avisos da plataforma distribuída e cumpra as condições de suas licenças. Motivo, ameaça e limites: [ADR 0028](../../docs/adr/0028-reprocessar-imagens-com-sharp.md).

O serviço confere até 10 MB, 50 milhões de pixels e 16.384 pixels por lado no cabeçalho, admite um processamento de imagem por processo e reduz a cópia ao lado maior de 4096 pixels, ou menos se a finalidade assim declarar. Uma leitura que não termina é interrompida; outras imagens recebem indisponível enquanto a vaga estiver ocupada. Metadados PNG têm limite acumulado de 1 MiB após descompressão, antes do decodificador. O reprocessamento não detecta informação escondida nos próprios pixels.

Medição isolada no macOS arm64 com PNGs sintéticos de 50 milhões de pixels e saída limitada a 4096: pico de 174.192 KiB (aprox. 178 MB) com transparência e 135.776 KiB (aprox. 139 MB) sem transparência. A medição não garante o pico de outros arquivos ou ambientes.

### Validação contra o que está gravado

A regra pura confere apenas os campos validados enviados. Para uma decisão que depende do banco, o comando pode declarar `impedimento`: recebe o contexto transacional, o identificador e os campos validados (vazios na exclusão), e devolve código e mensagem ou nulo. Ele roda antes de gravar, depois da validação e da conferência de conflito. A recusa guarda recibo, sem registrar mudança nem consumir identificador. Veja o [ADR 0035](../../docs/adr/0035-validacao-contra-registros.md).

## Chave para rascunho de navegador

A rota só aceita sessão web própria, origem do serviço e conta da tela. O navegador recebe um número aleatório em cookie HttpOnly, Secure e SameSite=Lax; o banco guarda só seu resumo. Cada conta e navegador tem escolha e chave próprias, com prazo de 30 dias; a escolha nasce desligada. A sessão é travada e o aceite conferido antes da entrega na transação da pessoa. A resposta não entra em cache nem em diagnóstico. O texto nunca chega ao serviço, e a chave fica fora da exportação. A tabela tem política por titular e sai com a conta.

**Ameaça:** outra conta, aplicativo conectado ou aba com sessão trocada obter a chave. **Motivo:** sessão própria travada, conta da tela, aceite e política por linha. **Limites:** quem opera o banco pode ler as chaves; código que roda na página autenticada também pode recebê-las. A saída troca a chave do navegador na mesma transação que encerra a sessão; a troca ou recuperação de senha troca as chaves de todos. Sem o cookie do navegador, a saída encerra a sessão sem alterar as chaves dos outros navegadores; a chave sem referência fica até vencer e ser limpa. O executor apaga as linhas vencidas com um dia de folga e só lê o prazo. A interface está em integração; as provas de rotação, limpeza e reversão de falha aguardam execução e revisão.
## Baixar os dados

A porta `exportacao.ts` monta o trabalho da fila, usa a guarda privada e serve as partes pela API da sessão. A gravação do pedido e do primeiro trabalho acontece na mesma transação. A restrição por titular reúne pedidos simultâneos na mesma cópia.

O plano fixa os tipos a exportar antes de o trabalho começar. Cada tipo paginado tem contagem independente e um retrato somente leitura. Um módulo legado é lido inteiro enquanto ainda usa a porta antiga. A etapa interrompida recomeça e as anteriores confirmadas são reaproveitadas. A contagem divergente impede a publicação. Partes numeradas em TAR incluem JSON, arquivos guardados, a lista de exclusões e o índice offline `inicio.html`. A porta do módulo fornece os rótulos da leitura e a ordem dos registros. Datas e horas usam o fuso do retrato. O HTML é dividido em páginas por tipo. O relógio da fila registra o mesmo vencimento para todas as partes, sete dias depois que a cópia fica pronta.

**Ameaça.** Outra conta pode ter descoberto o identificador do pacote ou a pessoa pode abrir um texto escrito para ser interpretado como código. A rota confere a sessão e o titular antes de ler a guarda. A versão HTML escapa os campos e tem política de conteúdo restrita. Os endereços apagam o acesso no vencimento mesmo se a guarda ainda não respondeu à limpeza.

**Limite.** O retrato é por tipo. A memória da leitura paginada é limitada pela página e por um registro. O simulador guarda os arquivos em memória e não serve para medir o consumo nas integrações reais. A guarda real precisa das credenciais distintas de leitura e remoção. Uma queda antes da publicação deixa chaves privadas de tentativas anteriores para remoção posterior. O executor repete a remoção da chave exata quando o primeiro resultado é incerto.

**Cofre.** O arquivo geral nunca inclui dados decifrados do Cofre. A confirmação da senha da conta abre o pedido da cópia e não autoriza o desbloqueio próprio do Cofre. Um módulo com esse requisito declara `dadosDaConta.soNoAplicativo`: mantém o inventário e a exclusão da conta, e fica fora do plano da cópia. A guarda comum de arquivos é enumerada à parte, por isso a montagem recusa finalidades dessa guarda em módulos marcados. O Cofre deve manter seus bytes fora da guarda comum.

Tarefas declara a parte paginada pela própria porta de servidor. A parte inclui `created_at`, `changed_at`, `changed_channel` e `completed_at`, além de `deleted_at` para as tarefas excluídas há menos de 30 dias. Tarefas, Conta e Aceites deixam de fora a chave interna do titular, pois a cópia já pertence a uma única conta. Conta e Aceites também omitem a versão interna usada para controlar concorrência. A conferência do TAR compara os campos entregues com o inventário e registra o motivo de cada exclusão.

**Limpeza e recuperação.** Perder todas as tentativas de montagem ou ficar sem um trabalho vivo libera um novo pedido. A limpeza diária procura referências restantes de pedidos vencidos e falhos. Reagenda a remoção exata com espera de um, dois, quatro e até sete dias entre as recuperações definitivas. Uma posse vencida pode voltar à fila enquanto houver tentativa. O prazo de quiescência da chave continua valendo antes de removê-la.

**Arquivos.** Um retrato de metadados no Postgres fixa versões, ordem e contagem. Cada trabalho processa até quatro arquivos e até 50 MB de bytes originais por padrão, preservando o cursor só ao confirmar o lote. Uma queda repete o lote incompleto. Antes de buscar os bytes, uma leitura atual, no papel do titular, confere se a versão ainda existe. Se saiu, confirma só a contagem junto do cursor e informa o total no LEIA-ME. Se a versão continua no banco, bytes ausentes sem remoção confirmada da guarda impedem a publicação. A organização do Drive liga pelo identificador do objeto às versões atuais do retrato de arquivos. O vínculo continua válido depois de renomear e, se a versão sair durante a montagem, a página de destino indica a exclusão.

O retrato de registros é somente leitura e tem prazo próprio de 10 minutos para manter o mesmo instante durante a montagem. O plano de arquivos é gravado atomicamente e tem prazo de transação de 30 segundos e de instrução de 25 segundos; a guarda de atraso da cópia é conferida antes dele. Estes prazos não foram medidos para o volume real.

**Temporários.** Cada passo varre as pastas na entrada e na saída, mesmo quando a montagem falha. A pasta registra o processo que a criou para remover sobras assim que ele sair. Pastas recentes de processos vivos ficam protegidas. Depois de um dia, a limpeza também remove pastas antigas sem número de processo, ou cujo número voltou a ser usado. O limite não inclui cabeçalhos, metadados e fragmentos de HTML. Para os atalhos do Drive, a montagem lê o plano paginado no papel do titular e guarda apenas os identificadores dos arquivos com versão atual num índice temporário em disco. Cada página consulta esse índice, que é removido com a pasta do passo.

**Aplicativos e aceite.** A cópia inclui os aplicativos autorizados da própria conta, as capacidades aprovadas e a data do último aceite da autorização. A função do banco só devolve essa projeção. A sessão web do titular continua exigida durante um aceite pendente, com confirmação de senha no pedido. A exceção pertence à rota da cópia.

Provas com PostgreSQL local e dados sintéticos em `packages/servidor/tests/exportacao.banco.test.ts` e `packages/servidor/tests/retrato.banco.test.ts`.

A recuperação pendente permanece na fila até envio, substituição, recusa do provedor ou exclusão da conta. O token fica inativo até a tentativa de envio; depois vale por uma hora. Uma nova tentativa após o vencimento troca o token, sem ressuscitar um pedido revogado.
A futura exclusão da conta (LG-02) deve chamar `comoPessoa` com `exclusaoDaConta: true` somente no fluxo autenticado de exclusão, para continuar disponível quando a cópia estiver atrasada. A opção não deve ser usada para outros comandos.

Durante a pausa por atraso da cópia, o e-mail de recuperação de senha não é enviado; a pessoa pode tentar de novo depois da retomada.

A limpeza em lotes lê somente `ctid` e a coluna de prazo em `draft_keys`, `operation_receipts` e `change_log`, sem acesso à chave ou aos demais campos. O PostgreSQL permite concessão por coluna ([GRANT no PostgreSQL 18](https://www.postgresql.org/docs/18/sql-grant.html)); `ctid` é coluna de sistema ([colunas de sistema](https://www.postgresql.org/docs/18/ddl-system-columns.html)). Consulta em 27/12/2026.

Um comando pode pedir aviso genérico de segurança depois da gravação. A montagem agenda o correio fora da transação; uma falha do correio não desfaz a ação. Repetir um recibo não pede outro aviso.
