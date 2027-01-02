# Contrato `ponte-mac/v1`

As mensagens entre a tela do pacote e o app de Mac. É interno do app: o serviço não o conhece. Quem lê: o app em Swift, `packages/cliente` e os testes das duas linguagens.

| Arquivo | Formato |
|---|---|
| `pedido.schema.json` | o que a página manda por `window.webkit.messageHandlers.ponte.postMessage` |
| `resposta.schema.json` | o que volta na promessa do mesmo `postMessage` |
| `respostas-recusadas.json` | respostas que a tela não aceita, como a de uma versão que ela não conhece; as de `tipo` `conta` são as que o app também não manda |
| `casos.json` | pedidos aceitos e recusados, que Swift e TypeScript decidem igual |
| `respostas-do-servico.json` | o que o serviço manda e o que o app deixa chegar à página, caso a caso. `comandos` associa os comandos que usam o mesmo recibo aplicado |

## Lista fechada

| `type` | Campos | Resposta |
|---|---|---|
| `consultar` | `name`: nome da consulta, só letras, até 64; `params`: opcional, só o que a lista abaixo tem | `data` ou `error` |
| `consultarLote` | `queries`: de 1 a 20, cada uma com `name` e, quando a consulta leva, `params`. Ficam de fora as de texto digitado, como a pergunta livre e a prévia da regra, as de leitura em provedor, como o histórico de delegações, e as do Cofre (ADR 0134) | `data`: uma por pedido, na mesma ordem, com `data` ou `error` (ver [exemplo](resposta.lote.exemplo.json)); ou `error`, quando o pedido inteiro falha |
| `preverExtrato` | `body`: conta bancária, formato, conteúdo em base64 e mapa de CSV quando houver | `data` ou `error` |
| `enviar` | `operation`: o envelope de `sync/v1`, com todos os campos | `receipt` ou `error` |
| `conta` | nenhum: a página não diz conta nenhuma | `account` ou `error` |
| `acesso` | nenhum | `access` |
| `entrar` | nenhum: a página não escolhe conta nem endereço | `access` |
| `cancelarEntrada` | nenhum | `access` |
| `saida` | `action`: `situacao`, ou `sair` com `pendencias` (o número que a pessoa viu; `null` quando não dava para contar). A conta é a que o app conhece | `data` com `pendencias` e `saiu`, ou `error` |
| `atualizacao` | `action`: `situacao`, `atualizar` ou `adiar`. A página não diz versão nem endereço | `data` com `versao` (a nova, ou `null`) e `adiada`, ou `error` |
| `ajustesDaCaptura` | nenhum; abre os ajustes nativos do atalho global | `data`: confirma que os ajustes foram apresentados |
| `comandos` | `commands`: até 60, cada um com `id`, `name` e `shortcut` (como `Alt+Shift+KeyT`, ou `null`) | `data`: confirma que o menu Comandos foi montado. Escolher um item dispara `casca:comando` na página, com `id` e `keyboard` |
| `widget` | `action`: `situacao` ou `ajustes`; só oferece ajustes quando o grupo está disponível | `data`: disponibilidade do widget |
| `resumoDaBarra` | `account`, `open`, `completed` e `next` (`start` pronto, `title` opcional e, só sem internet, `copied` com a hora da cópia, `HH:mm` ou `dd/MM HH:mm`; `null`; ou `sem_internet` quando a Agenda não pode ser consultada) | `data`: confirma a entrega à barra nativa |
| `alertas` | `action`: `situacao`, `pedir`, `ligar`, `desligar`, `mostrarTitulo` ou `esconderTitulo`. A página não diz o que avisar nem quando | `data` com `permissao` (`indefinida`, `concedida` ou `negada`), `ligados` e `titulo`, ou `error` |
| `abrirAceite` | nenhum: o endereço é o do app | `access` |
| `abrirConfirmacaoDeEmail` | nenhum: abre Meu perfil no serviço, onde o e-mail se confirma | `access` |
| `abrirConexoes` | nenhum: abre Contas e conexões no serviço | `access` |
| `conectarPorChave` | `input`: `servico`, `chave`, `permissoes` e, quando cabe, `reconectar` (a conexão que troca de chave) e `trazer` (só `true`). A página não diz conta nem endereço | `data` com `conexao`, ou `error` |

O pedido de `moverTarefa` leva `board_move.next.source_column`, `column` e `before_id`, como em `pedido.mover.exemplo.json`. A origem informa se a pessoa só alterou a ordem.

Achada uma versão nova, o app dispara `casca:atualizacao` na página, que então pergunta `situacao`.

O app não manda nada sem pedido. Link externo não é mensagem: a política de navegação o entrega ao navegador do sistema.

## Tema da janela

A página informa o tema pelo canal local `window.webkit.messageHandlers.temaDaJanela.postMessage`, sem resposta. O único argumento é uma string: `sistema`, `claro` ou `grafite` (ver [exemplos](tema.exemplos.json)). A mensagem só é ouvida no quadro principal de `pacote://app` e na página atual. Valor ou origem inválidos são ignorados. A primeira pintura segue o sistema, e a troca de página na mudança de conta devolve a janela ao sistema até a próxima mensagem. O canal de dados acima continua independente do tema.

## Chave de um serviço

`conectarPorChave` leva ao serviço a chave colada no app (ADR 0145). O app só a aceita do quadro principal da origem fechada, na janela da conta aberta, e a manda uma vez para `/api/conexoes/<servico>/chave` com o acesso dessa conta. A chave não entra em fila, cópia local, registro, diagnóstico nem resposta, e não há nova tentativa. Sem internet, nada é guardado: a pessoa cola de novo.

## Prévia de extrato

`preverExtrato` entrega somente ao serviço um corpo de leitura de CSV ou OFX. A mensagem tem limite próprio para até 2.000.000 bytes de arquivo em base64; o limite de 1 MiB continua para os demais pedidos. A resposta é filtrada pela lista de campos da prévia e tem limite próprio. O arquivo fica em memória, não entra na fila e não vai para diagnóstico. A requisição usa a conta e a sessão já vinculadas à janela; sem conexão, a prévia não funciona.

## Parâmetros de consulta

| Consulta | Parâmetro | Formato |
|---|---|---|
| `detalheDaTarefa`, `detalheDoEvento`, `detalheDoHabito`, `detalheDaReserva`, `reservasDaTarefa` | `id` | identificador em minúsculas, 36 caracteres |
| `sugestoesDaReuniao` | `id`, `estimate` | identificador da transcrição obrigatório; `estimate=1` pede também a previsão de custo |
| `origemDaReuniao` | `id` | identificador da tarefa em minúsculas, obrigatório |
| `resumoDaReuniao` | `id`, `estimate` | identificador da transcrição obrigatório; `estimate=1` pede também a previsão de custo |
| `previaDoPlano` | `pedido` | a janela do plano em texto, no corpo do pedido, obrigatório |
| `perguntaLivre` | `id`, `pergunta` | os dois obrigatórios: identificador da conversa e o texto, até 2000, no corpo do pedido |
| `procurarCapas` | `title`, `author`, `isbn` | `title` ou `isbn`; texto até 200, no corpo do pedido |
| `previaDaRegra` | `model`, `scope` | os dois obrigatórios: modelo da regra e o escopo em texto, até 2000, no corpo do pedido |
| `catalogoClickUp`, `calendariosDoGoogle` | `conexao` | identificador da conexão, obrigatório |
| `propostasDoAssistente` | `conversa`, `revelar` | identificadores, opcionais |
| `versoesDaNota` | `id` | identificador da nota |
| `planoDeEstudos` | `id` | identificador do plano em minúsculas, obrigatório |
| `planoNaExclusaoDoCurso` | `id` | identificador do curso em minúsculas, obrigatório |
| `capturas` | `id`, `antes` | identificadores em minúsculas, opcionais: `id` traz só aquela captura; `antes`, a página de pendentes mais antigas que ela |
| `detalheDaTarefa`, `detalheDoEvento`, `detalheDoHabito`, `detalheDaReserva`, `reservasDaTarefa`, `detalheDaConta`, `faturasDoCartao`, `importacoesDeExtrato` | `id` | identificador em minúsculas, 36 caracteres |
| `detalheDoProjeto`, `projetoDaTarefa` | `id` | identificador do projeto ou da tarefa |
| `itensDoProjeto`, `registrosVinculaveis` | `id`, `tipo` | `id` do projeto obrigatório; `tipo`, o tipo de registro em minúsculas, até 40, opcional |
| `projetosDoRegistro` | `tipo`, `alvo` | os dois juntos: tipo de registro e identificador |
| `historicoDeLeitura` | `id`, `registro`, `offset` | `id` do livro obrigatório quando há parâmetros, `registro` opcional no mesmo formato de identificador e `offset` opcional com número decimal de até 16 dígitos, sem sinal ou zero à esquerda |
| `contasDoMes`, `extratoDoMes`, `previsaoDoMes`, `orcamentoDoMes` | `mes` | mês em `AAAA-MM`, opcional; sem ele, o mês de hoje da conta |
| `gastosDoPeriodo` | `periodo` | `semana` ou `mes`; sem ele, o mês |
| `gastosDoDia` | `dia` | dia civil em `AAAA-MM-DD` |
| `avisoDoItem` | `tipo`, `id` | os dois juntos: tipo em letras minúsculas, até 40, e identificador |
| `previaDosAvisos` | `fuso` | nome de fuso, até 64 caracteres |
| `listaDeTarefas` | `status` | `open`, `in_progress`, `paused`, `done`, `cancelled` ou `deleted` |
| `eventosDoGoogle` | `conexao`, `atualizar` | identificador da conexão obrigatório e `atualizar` opcional como `true` ou `false` |
| `semanaDaAgenda` | `date` | dia civil em `AAAA-MM-DD`, opcional; sem ele, o serviço usa o dia da conta |
| `mesDaAgenda` | `date` | qualquer dia do mês pedido, em `AAAA-MM-DD`, opcional; sem ele, o mês do dia da conta |

Consulta fora da tabela não leva `params`. `resumoDaReuniao`, `sugestoesDaReuniao` e `metadadosDaCopiaDoGoogle` também não saem sem eles. Parâmetro desconhecido, `params` vazio ou valor fora do formato são `campo_invalido`, decidido no app. A tabela está em `Ponte.swift` e em `packages/cliente/mac.ts`; consulta nova com parâmetro muda os dois.

## A consulta de fora

`procurarNoClickUp` e `tarefaNoClickUp` leem um provedor na hora. São consultas com texto digitado: o app as manda por `POST /api/v1/consultas/<nome>`, com a entrada no corpo, e espera o prazo longo. Só existem com internet: a cópia não responde por elas e nada do que vem é guardado. Sem rede, a resposta é `sem_internet` e a tela diz que a busca precisa de internet.

`procurarCapas` procura a capa de um livro pelo nosso servidor (ADR 0147). Responde `situacao`: `ok`, `desligada` ou `indisponivel`. Cada capa traz `preview`, um endereço do nosso servidor; o app do Mac atende esse endereço dentro do pacote, por GET e fora da ponte (formato em `modules/biblioteca/README.md`). Quando a imagem não abre, vale a capa ilustrada. O mesmo vale para `capa` nos livros.

## A conta

- `account` é o identificador opaco da conta da sessão em uso: letras, números, `-` e `_`, até 64. Nunca nome, e-mail ou sessão: o que tiver outro formato vira `error` com `sem_resposta`.
- A tela pergunta antes de montar o Painel e fica presa à conta respondida. Se a sessão passar a ser de outra, o pedido dessa tela recebe `sem_sessao` e nada é lido nem gravado na conta nova.
- Há 30 dias sem o serviço responder, a cópia responde `sem_contato`: a tela pede internet, nada é apagado e a fila espera. `sem_sessao` segue sendo o acesso recusado.
- Sem sessão, o app entra antes de responder. Sem serviço alcançado, a resposta é a falha, e a tela não envia nada enquanto não souber a conta.

## A entrada

`entradaDoApp` responde em `data` com `cadastro` (`aberto` ou `fechado`), `textos` (a versão vigente de cada um) e, só quando o serviço não envia e-mail, `envio: "desligado"`; sem o campo, há envio. O app lê apenas o que nomeia, então um campo novo não quebra o app já instalado (ver os exemplos [com envio](resposta.entrada-do-app.exemplo.json) e [sem envio](resposta.entrada-do-app-sem-envio.exemplo.json)).

`access.status` diz onde o acesso deste Mac está: `indisponivel` (não há serviço publicado), `automatico` (a conta de ensaio, que entra sozinha), `entrada`, `entrando` (esperando o navegador voltar), `conectado`, `pausado` (o acesso venceu ou foi encerrado; nada é apagado) ou `trancado` (o macOS não entregou o que está guardado no Chaveiro sem perguntar). `access.notice`, quando há, diz por que a última tentativa não deu: `recusada`, `vencida`, `sem_internet` ou `falhou`.

- `entrar` abre o navegador do sistema e responde `entrando` na hora. A página pergunta `acesso` até a resposta mudar.
- Com `trancado`, `entrar` primeiro lê o Chaveiro deixando o macOS perguntar: é o único pedido que pode abrir o diálogo dele. Se abrir, responde a situação guardada, sem navegador; se não, segue para o navegador.
- A resposta não traz conta, código, token nem endereço. Nenhuma resposta da ponte traz token (ver "O que passa do serviço").
- `aceite_pendente` não é uma situação de acesso: chega como `error`, e a página pede `abrirAceite`.

## Regras

- **Origem.** Só o quadro principal de `pacote://app` é ouvido. Qualquer outro recebe `origem_recusada`.
- **Limite.** 1.048.576 bytes em UTF-8, contados sobre o que `JSONSerialization` produz (sem escapar a barra), nos dois sentidos. Resposta maior, de sucesso ou de erro, vira `error` com `grande_demais`.
- **Profundidade.** Até 32 níveis.
- **Campos e tipos conferidos um a um.** O WebKit retira função, símbolo, `undefined` e `BigInt` antes de o app receber, e entrega `Map`, `Set` e `Error` como `{}` (PR-01). Conferir se é JSON não percebe o campo que sumiu.
- **Sim ou não não é número.** `observed_version: true` é recusado.

## Recusas

A promessa é rejeitada com uma destas classes, sem o conteúdo da mensagem: `mensagem_invalida`, `grande_demais`, `contrato_desconhecido`, `tipo_desconhecido`, `campo_invalido`, `origem_recusada`. A ordem da conferência é a da lista, com a origem antes de tudo.

## Falhas (`error`)

`code` é `sem_internet` (o app não alcançou o serviço), `sem_resposta`, `grande_demais` ou um código conhecido do serviço, como `app_desatualizado`. Código desconhecido vira `sem_resposta`. `message` é sempre uma frase do app.

## O que passa do serviço

Nada do serviço chega à página sem passar pelo formato dela. A lista é fechada, e vive em `RespostaDoContrato.swift`.

- **Erro.** Só o código, se for um de: `invalido`, `sem_sessao`, `sem_permissao`, `aceite_pendente`, `nao_encontrado`, `conflito_de_recibo`, `operacao_anterior_desconhecida`, `app_desatualizado`, `indisponivel`. A frase é a do app. O texto do serviço não é lido.
- **Consulta.** `tarefasDeHoje`, `detalheDaTarefa`, `listaDeTarefas`, `minhaConta`, `atalhos`, `leituraAtual`, `resumoDaBiblioteca`, `historicoDeLeitura`, `ajustesDeIa`, `agentesConectados`, `conexoesDeTranscricao`, `rotinaDeHabitos`, `listaDeHabitos` e `detalheDoHabito` saem do Mac. De cada uma, só os campos do formato dela, cada um conferido: identificador, dia, instante, opção ou número. Campo a mais fica no app. Campo que falta ou fora do formato recusa a resposta inteira, com `sem_resposta`. Consulta nova entra na lista com o formato.
- **Consulta.** `tarefasDeHoje`, `detalheDaTarefa`, `listaDeTarefas`, `minhaConta`, `leituraAtual`, `resumoDaBiblioteca`, `historicoDeLeitura`, `ajustesDeIa`, `rotinaDeHabitos`, `listaDeHabitos`, `detalheDoHabito`, `capturas`, `contagemDeCapturas` e `capturaDeOrigem` saem do Mac. De cada uma, só os campos do formato dela, cada um conferido: identificador, dia, instante, opção ou número. Campo a mais fica no app. Campo que falta ou fora do formato recusa a resposta inteira, com `sem_resposta`. Consulta nova entra na lista com o formato.
- **Consulta.** `tarefasDeHoje`, `detalheDaTarefa`, `listaDeTarefas`, `minhaConta`, `leituraAtual`, `resumoDaBiblioteca`, `historicoDeLeitura`, `ajustesDeIa`, `fusoDaConta`, `rotinaDeHabitos`, `listaDeHabitos` e `detalheDoHabito` saem do Mac. De cada uma, só os campos do formato dela, cada um conferido: identificador, dia, instante, opção ou número. Campo a mais fica no app. Campo que falta ou fora do formato recusa a resposta inteira, com `sem_resposta`. Consulta nova entra na lista com o formato.
- **Consulta.** `tarefasDeHoje`, `detalheDaTarefa`, `listaDeTarefas`, `minhaConta`, `leituraAtual`, `resumoDaBiblioteca`, `historicoDeLeitura`, `ajustesDeIa`, `fusoDaConta`, `rotinaDeHabitos`, `listaDeHabitos`, `detalheDoHabito`, `contasDoMes`, `contasDoPainel`, `detalheDaConta`, `extratoDoMes`, `previsaoDoMes`, `gastosDoPeriodo`, `gastosDoDia`, `orcamentoDoMes`, `metasDaConta`, `cartoes`, `faturasDoCartao`, `importacoesDeExtrato`, `centralDeAvisos`, `avisoDoItem`, `preferenciasDeAvisos` e `previaDosAvisos` saem do Mac. Finanças e Avisos são lidos só pela internet, sem cópia no Mac. De cada uma, só os campos do formato dela, cada um conferido: identificador, dia, instante, opção ou número. Campo a mais fica no app. Campo que falta ou fora do formato recusa a resposta inteira, com `sem_resposta`. Consulta nova entra na lista com o formato.
- **Consulta.** De Projetos saem `projetos`, `detalheDoProjeto`, `projetoDaTarefa`, `projetosDasTarefas`, `itensDoProjeto`, `registrosVinculaveis` e `projetosDoRegistro`, com a mesma regra. Sem internet, o app as responde pela cópia; nela, o item de um tipo que o Mac não lê vem como `sem_internet`, motivo que o serviço nunca envia.
- **Consulta.** `tarefasDeHoje`, `detalheDaTarefa`, `listaDeTarefas`, `minhaConta`, `leituraAtual`, `resumoDaBiblioteca`, `historicoDeLeitura`, `ajustesDeIa`, `agentesConectados`, `conexoesDeTranscricao`, `rotinaDeHabitos`, `listaDeHabitos`, `detalheDoHabito`, `capturas`, `contagemDeCapturas`, `capturaDeOrigem`, `fusoDaConta`, `contasDoMes`, `contasDoPainel`, `detalheDaConta`, `extratoDoMes`, `previsaoDoMes`, `gastosDoPeriodo`, `gastosDoDia`, `orcamentoDoMes`, `metasDaConta`, `cartoes`, `faturasDoCartao`, `importacoesDeExtrato`, `centralDeAvisos`, `avisoDoItem`, `preferenciasDeAvisos`, `previaDosAvisos` saem do Mac. Finanças e Avisos são lidos só pela internet, sem cópia no Mac. De cada consulta, só os campos do formato dela, conferidos: identificador, dia, instante, opção ou número. Campo a mais fica no app. Campo que falta ou fora do formato recusa a resposta inteira, com `sem_resposta`. Consulta nova entra na lista com o formato.
- **Recibo.** Os campos de `sync/v1`, com os mesmos cuidados. `message` é a frase do app para o `code` do recibo, ou nula. Em `conflicts`, `current` é texto, número, sim ou não, ou nulo.
- **Segunda camada.** A resposta que repetir um segredo do próprio pedido (o token de acesso, o de renovação ou a instalação) é descartada, ainda que o segredo tenha deixado de valer antes de ela chegar.

## Hora do serviço (`server_time`)

Opcional em toda resposta: a hora do cabeçalho `Date` do serviço, em ISO 8601 UTC. As telas contam o dia e os prazos por ela, e não pelo relógio do Mac. Sem serviço alcançado, o campo não vem.

## `casos.json`

`recusa` nula é pedido aceito. Dois campos montam o que não caberia escrito:

- `bytes`: preencher `operation.changes.title.next` com `x` até o pedido ter esse tamanho;
- `profundidade`: trocar `operation.changes.title.next` por essa quantidade de listas, uma dentro da outra.

## Mudar o formato

Como em `sync/v1`: exemplo publicado não muda nem some, e mudança que o quebra pede `v2`. O app e o pacote saem sempre juntos, então não há versão antiga em circulação.

### Transferências do Drive

`pedido.schema.json` fecha as cinco operações do ADR 0054. Consultar `drive` ou esvaziar a
lixeira continuam pelas rotas comuns `consultar` e `enviar`. O Swift valida a janela e o
gesto para abrir um painel. A escolha traz até 20 IDs de uso único, válidos por 10 minutos.
Cada envio devolve outro ID opaco. O acompanhamento aceita até quatro consultas por
segundo por documento. O reenvio usa esse ID para conservar o temporário e pode levar um
nome alternativo. O início de um item pendente indica `object_id`.

`resposta-drive.schema.json` descreve a escolha, o identificador do envio, as etapas com
contagem de bytes e a confirmação sem dados. O cancelamento após registro passa pelo
recibo e envia o item para a lixeira. Abertura e cancelamento devolvem `data: null`.
Mensagens de falha são fixas para cada código conhecido. A página nunca recebe caminho,
URL de armazenamento, credencial nem bytes do arquivo.

No pedido `diagnostico`, a página envia somente `code` e `screen` das listas do esquema. O app encaminha o aviso pela própria rede. Uma resposta de falha do serviço pode trazer `request_id`, que a página mostra junto do erro.
O canal `temaDaJanela` também aceita um objeto com `theme` (`sistema`, `claro` ou `grafite`), `transparency` e `reduce_motion` (booleanos). O app valida os três campos e guarda somente essas escolhas para a primeira pintura; mensagens no formato anterior continuam aceitas.

A cópia aceita `capaLer` sem identificador de conta e `capaGuardar` com identificadores da imagem e da transferência nativa, versão e foco. A página não envia bytes: o app obtém a miniatura da transferência concluída e da conta ativa. A gravação confere novamente a capa atual no serviço; a cópia valida e cifra a miniatura. A sessão e a conta ativa limitam a leitura; até as cópias antigas são reprocessadas antes de chegar à página, com o limite de miniatura do ADR 0097.
A cópia aceita `capaLer` sem identificador de conta e `capaGuardar` com identificador da imagem, versão, foco, tipo e miniatura em base64 de até 512.000 bytes. A gravação confere novamente a capa atual da conta no serviço; a cópia valida e cifra a miniatura. A sessão e a conta ativa limitam a leitura.

A operação privada local `copiarNoCofre` recebe apenas `{text}` (até 65.536 bytes UTF-8), não chama o serviço e não registra o texto. A resposta confirma somente a cópia. A casca agenda a limpeza após 30 segundos e a faz apenas se a contagem de mudanças da área de transferência continuar igual; a limpeza continua após sair da tela ou bloquear.
A cada leitura de `escolhasDeModulos` que o serviço responde, o app guarda cifrados na cópia os identificadores das áreas desativadas. A cópia aceita `areasLer`, sem parâmetro, e responde `{"desativadas": [...]}`: é o que a busca respeita sem internet.

Para a primeira pintura, a página entrega à cópia o desenho do menu que está mostrando: `menuGuardar` leva `preferencia` com formato, atalhos do menu, grupos recolhidos e resumos, sem conta nem versão, e o app confere os códigos antes de cifrar. `menuLer`, sem parâmetro, responde o mesmo objeto ou `null`. A conta é a ativa, como na leitura das áreas (ADR 0142).

`pesquisarGmail` e `mensagemGmail` usam POST com campos fechados, somente serviço e prazo longo. Não alimentam a cópia local; o conteúdo da mensagem vem como texto sem interpretação de marcação.
A foto de participante é pedida por conexão, evento e posição, sem endereço; a resposta aceita somente imagem PNG ou JPEG limitada.
As consultas `respostaProntaDeHoje` e `respostaProntaDeAvisos` passam pela ponte com o formato de resposta pronta, sem cópia local; sem rede, o assistente informa que precisa de internet.

O envio privado usa o mesmo comando do serviço sem passar pela fila de cópia. A autorização do passe é opcional no envelope: quando fornecida, deve ter o formato previsto; a exigência de passe ou de outra prova é sempre decidida pelo comando no servidor. O exemplo sem passe é sintético e exercita a mesma porta em Swift e TypeScript.

## Arquivos do app sem conta

O [contrato das notas locais](notas.md) descreve a extensão exclusiva da janela
local, inclusive a inscrição no aviso de alterações. A janela conectada continua
recusando esses pedidos.

O [contrato de fotos locais](fotos.md) define `fotosDoMac`, os quatro destinos,
o recorte em memória e a confirmação da troca na janela local.

## Atalho global da captura local

Ajustes usa `captureShortcut()` de `@app/cliente/mac`. O canal
`window.webkit.messageHandlers.captureShortcut` só atende o quadro principal da
página local. Sem o canal, o cliente devolve `undefined` e oculta a escolha.

| Pedido | Efeito |
| --- | --- |
| `"state"` | Lê a escolha deste Mac |
| `"c"`, `"space"`, `"n"` | Solicita ⌃⌥C, ⌃⌥Espaço ou ⌃⌥N |
| `"off"` | Libera a combinação |

A resposta `{"selected":"n","unavailable":"c"}` mantém ⌃⌥N porque ⌃⌥C está
ocupado. Se o próprio atalho escolhido estiver ocupado na abertura, os dois
campos são iguais. Quando não há conflito, `unavailable` é a string vazia.
O app guarda só a escolha nas preferências do Mac e recusa pedidos desconhecidos.

Para guardar, o painel nativo chama `window.saveQuickCapture(id, text)` com
argumentos do WebKit. O identificador acompanha o rascunho em memória e permite
repetir o mesmo pedido se faltar a resposta. Só um recibo aplicado de
`criarCaptura` devolve `true` e libera o texto. A troca de dados na restauração
bloqueia a captura até reabrir o app ou até a troca falhar.
