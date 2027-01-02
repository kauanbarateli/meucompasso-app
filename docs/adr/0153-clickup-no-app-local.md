# 0153. ClickUp no app local

Decisão de 2 de janeiro de 2027 para o MS-101. Vale só para o app local do Mac. O [ADR 0145](0145-chave-do-clickup-dentro-do-aplicativo.md) continua valendo para o serviço, que não muda.

## Decisão

Cada pessoa cola a própria chave pessoal. Ela vai da janela ao Swift e fica só no Chaveiro deste Mac. Não há servidor no meio, nem banco, cópia de segurança, registro, erro ou endereço com a chave. A página continua sem internet (`connect-src 'none'`): quem fala com o ClickUp é o Swift, pela porta abaixo. As regras ficam na página, em TypeScript, e reaproveitam os leitores e conectores que o serviço usa.

## A porta que o Swift cumpre

Os tipos estão em `modules/clickup/contrato.ts` (`PortaDoClickUp`, `PedidoAoClickUp`, `RespostaDaPorta`). São três operações.

| Operação | O que faz | O que volta |
| --- | --- | --- |
| `conectar(chave)` | Confere o formato, chama `GET /api/v2/user` com a chave e, só em 200, guarda a chave sob o `user.id` (em texto). Substitui a que houver desse id. | `RespostaDaPorta` dessa chamada. Formato errado volta como `resposta` com `status` 401, sem ir à rede. |
| `desconectar(conta)` | Apaga a chave dessa conta. Pode repetir. | Resolve quando ela não existe mais. Rejeita se o Chaveiro não a apagou. |
| `pedir(conta, pedido)` | Faz uma chamada com a chave guardada. | `RespostaDaPorta` |

`RespostaDaPorta` tem quatro situações:

| Situação | Quando |
| --- | --- |
| `resposta` | O ClickUp respondeu, com qualquer código. Leva `status`, `corpo` (texto, `""` sem corpo), `retryAfter` e `rateLimitReset` (os cabeçalhos `Retry-After` e `X-RateLimit-Reset`, ou nulo). |
| `sem_chave` | Não há chave dessa conta no Chaveiro (cópia restaurada em outro Mac, item apagado ou Chaveiro recusou a leitura). Nada saiu. |
| `sem_internet` | Com certeza nada saiu: `notConnectedToInternet`, `cannotFindHost`, `cannotConnectToHost`, `dnsLookupFailed`, `dataNotAllowed`. |
| `sem_resposta` | Qualquer outra falha, inclusive prazo de 15 s, conexão perdida e corpo acima de 8 MiB. O pedido pode ter chegado. Na dúvida, é esta. |

Regras do lado nativo:

- A origem é fixa: `https://api.clickup.com`. O `caminho` precisa começar com `/api/v2/`, sem `..`, sem `//` no começo e sem outro endereço; senão a promessa rejeita sem ir à rede, porque é erro de programa.
- O Swift põe `Authorization: <chave>` (sem `Bearer`) e, quando há corpo, `Content-Type: application/json`. A página não manda cabeçalho nem endereço.
- Não segue redirecionamento: um 3xx volta como `resposta`.
- Nenhuma operação devolve, registra ou repete a chave. Erros não levam chave, caminho nem corpo.
- Sem chave guardada, nada vai à rede.

A chave nunca volta: nenhuma das três operações a lê de volta para a página.

## Os nomes que a tela usa

A tela usa os mesmos nomes e formatos da web, servidos pela porta de dados local. Os formatos estão em `modules/clickup/contrato.ts` e `modules/conexoes/contrato.ts`.

Consultas: `contasConectadas` (só o ClickUp em `servicos`, com `entrada: "chave"`; sem a porta nativa, `servicos` vem vazio), `catalogoClickUp {conexao}`, `tarefasClickUp`, `alteracaoClickUp {tarefa}`, `detalheDaOperacao {id}`, `anotacaoClickUp {tarefa}`, `procurarNoClickUp {termo, continuar?}`, `tarefaNoClickUp {identificador, conexao?}`, `destinosCriacaoClickUp`, `pessoasComentarioClickUp {tarefa}`, `configuracaoCriacaoClickUp {lista}`, `pendentePublicacaoClickUp {tipo, alvo}`.

Comandos: `desconectarServico`, `descobrirClickUp`, `escolherListaClickUp`, `agruparSituacaoClickUp`, `iniciarCargaClickUp`, `conferirTarefaClickUp`, `proporAlteracaoClickUp`, `proporComentarioClickUp`, `proporCriacaoClickUp`, `salvarAnotacaoClickUp`, `confirmarOperacao`, `cancelarOperacao`, `conferirOperacaoDeNovo`, `encerrarOperacao`, `reproporOperacao`.

Conectar não é um comando: a chave não passa pela porta de dados, que guarda o resumo de cada envio. A porta que `abrirDadosDoMac` devolve tem `conectarPorChave({servico, chave, permissoes, reconectar?, trazer?})`, com a mesma assinatura da tela da web, que resolve em `{conexao}` ou rejeita com `FalhaDeDados` (`chave_invalida`, `chave_recusada`, `chave_sem_acesso`, `outra_conta`, `limite_de_contas`, `muitas_tentativas`, `sem_internet`, `sem_resposta`, `servico_indisponivel`).

Tarefas trazidas aparecem nas listas de Tarefas e do dia com `source: {id: "clickup", name: "ClickUp", original_status, pending?, outdated?, space?, list?, url?}`. `outdated` quer dizer que a chave foi recusada, falta neste Mac ou foi desconectada: a tarefa fica como estava.

## Fronteiras

`modules/clickup/local.ts` não importa os conectores. Ele declara do que precisa, e `apps/mac/local/pagina` cumpre com `@app/conectores/clickup` sobre a porta nativa, convertendo `Request` em `PedidoAoClickUp`. O mapa de módulos não muda.

## O que muda em relação à web

- A busca de espaços e a carga rodam na página, com o app aberto: ao abrir, ao pedir e a cada 15 minutos. O teto é de 90 chamadas por minuto por conta, e a espera pedida pelo ClickUp é respeitada (entre 5 segundos e 5 minutos).
- Sem resposta, a conta descansa um minuto. Uma alteração que pode ter chegado é conferida na origem (depois desse minuto e então 1, 5, 15 e 60 minutos depois) e nunca é enviada outra vez; sem achar, fica em revisão para a pessoa encerrar.
- Não há avisos do ClickUp, delegação e volta pelo histórico, nem reordenação das tarefas trazidas.
- Se o app fechar entre o Swift guardar a chave e a página gravar a conta, a chave fica no Chaveiro sem conta que a use. Conectar de novo grava por cima.
