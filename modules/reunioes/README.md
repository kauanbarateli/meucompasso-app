# `@app/reunioes`

Recebe transcrições autorizadas. O [contrato v1](../../contracts/timbro/v1/README.md)
lista os campos aceitos e as recusas. O texto fica associado a uma sessão. Falas
podem se sobrepor e uma lacuna pode ter duração zero.

- `dominio.ts` confere identidades, ordem na linha do tempo, referências do resumo e divisão das falas em partes.
- `contrato.ts` confere a forma dos pedidos e expõe códigos estáveis.
- `interface.tsx` mostra a transcrição e o resumo no Drive, com custo previsto, estados e ligações às falas; o texto continua com trechos paginados e busca em memória.
- `servidor.ts` oferece as rotas de autorização, consulta, leitura e recebimento, e
  declara exportação paginada das publicações e derivados, exclusão e inventário. A credencial usa
  `transcricoes.publicar` e só alcança publicações da própria conta e cliente.

O cliente nativo delegado pede somente as capacidades de transcrição e cada concessão pertence a um aparelho. Em Dispositivos, encerrar o acesso invalida o próximo envio e preserva o conteúdo recebido. A consulta de conta ligada mascara o e-mail e informa versões aceitas e último recebimento da conta.

Uma correção substitui o texto no mesmo documento, com a revisão seguinte
([ADR 0108](../../docs/adr/0108-republicacao-de-transcricao.md)): revisão antiga
é recusada antes de o emissor ser conferido, outro aparelho precisa confirmar a
troca, e `apagarDerivadosDaTranscricao` elimina os derivados na mesma transação da revisão.

A retirada ([ADR 0120](../../docs/adr/0120-retirada-de-reuniao.md)) apaga o texto
na hora, deixa o marcador e agenda o trabalho que limpa os derivados e anota o
marcador fora do banco. `criarReunioesNoServidor` recebe o registro.
Apagar de vez pelo Drive faz o mesmo, por um gatilho da migração.

A transação grava documento, chave de entrega e trabalho pendente de indexação
sob a trava do titular. A transcrição conta na cota de gravações e de bytes da conta nova; repetir a mesma entrega não cobra outra vez, e a revisão substitui os bytes anteriores. O texto fica no Drive. O recibo leva só o estado e os
identificadores. `TIMBRO_RECEBIMENTO=desligado` suspende o envio de texto e mantém
a consulta disponível. A fila conserva o trabalho até que o indexador entre.

Rode `pnpm vitest run modules/reunioes/tests/contrato.test.ts` para conferir o
contrato e `pnpm vitest run apps/web/tests/timbro.banco.test.ts` para a API com
Postgres local. `apps/web/tests/leitura-transcricao.banco.test.ts` cobre a leitura e o isolamento. Os arquivos `apps/web/tests/inventario.banco.test.ts` e
`apps/web/tests/isolamento.banco.test.ts` cobrem inventário e isolamento.

## Simular falhas de entrega

Aponte o cliente sintético para o proxy em loopback. O primeiro número é a
porta do serviço de teste já no ar e o segundo é a porta do proxy.

```sh
node modules/reunioes/tests/simulador-http.ts 3000 3712 sessao_expirada limite indisponivel resposta_perdida
```

Cada PUT de transcrição consome um passo. `sessao_expirada`, `limite` e
`indisponivel` devolvem 401, 429 com espera de 2 segundos e 503. No passo
`resposta_perdida`, o serviço grava e o proxy encerra a conexão antes de
entregar o recibo. Depois do roteiro, todos os pedidos seguem para o serviço.
O proxy reaproveita a credencial da instalação sintética.

## Regra de envio por calendário

A pessoa autoriza o envio por calendário em Ajustes, independentemente da escolha de exibição na Agenda. A fonte da Agenda entra pela montagem; sua confirmação informa somente existência e versão da ocorrência. A referência opaca pertence à conta e ao aparelho, vence até trinta dias após o fim e é conferida junto à regra ao autorizar e novamente ao gravar. Regra desligada ou ocorrência alterada impede a gravação; o que já chegou permanece no Drive.

`GET /v1/timbro/occurrences` exige a capacidade `transcricoes.ocorrencias`, separada da publicação. Uma instalação pareada antes da capacidade nova precisa receber a autorização atualizada. Na leitura, a pessoa pode escolher explicitamente um dos eventos próximos para vincular uma transcrição manual; horário e título não criam o vínculo por si.

As provas incluem `modules/reunioes/tests/calendario.test.ts`, `modules/agenda/tests/para-transcricao.test.ts`, `apps/web/tests/pareamento-timbro.banco.test.ts`, `apps/web/tests/leitura-transcricao.banco.test.ts` e os roteiros de Ajustes e leitura. A segurança depende também da integração e das provas com banco, não só da regra pura.
O registro de derivados vincula conteúdo ao titular, à transcrição, ao tipo e à revisão. A porta `apagarDerivadosDaTranscricao` invalida todos os derivados na transação da revisão; a exclusão da origem também os elimina. O resumo usa a autorização por fonte e a reserva do Assistente. A geração sintética roda em trabalho separado do indexador e não repete chamada de custo incerto. Os textos não entram em diagnóstico. As provas estão em `modules/reunioes/tests/resumo.test.ts`, `apps/web/tests/resumo-reuniao.banco.test.ts` e `apps/web/tests/derivados-de-reuniao.banco.test.ts`.

A fila de preparo monta o índice derivado por fala e revisão. A revisão apaga o índice anterior na própria transação; retirar a transcrição o apaga por chave estrangeira. A busca relê somente o documento ativo pela porta de Arquivos. A recuperação refaz o índice após reaplicar retiradas. Nenhum texto da reunião entra em diagnóstico.
O registro de derivados vincula conteúdo ao titular, à transcrição, ao tipo e à revisão. A porta `apagarDerivadosDaTranscricao` invalida todos os derivados na transação da revisão; a exclusão da origem também os elimina. O resumo usa a autorização por fonte e a reserva do Assistente. A geração sintética roda em trabalho separado do indexador e não repete chamada de custo incerto. A regeneração conserva o resumo anterior da mesma revisão até a troca; a consulta de estado dispensa a releitura do texto, e a estimativa é pedida separadamente. Os textos não entram em diagnóstico. As provas estão em `modules/reunioes/tests/resumo.test.ts`, `apps/web/tests/resumo-reuniao.banco.test.ts` e `apps/web/tests/derivados-de-reuniao.banco.test.ts`.

`transcricaoDaOcorrencia` responde somente o identificador e o início de uma transcrição ativa vinculada ao calendário e à ocorrência do titular (o início escolhe entre as contas do mesmo evento), com a mesma permissão da leitura da transcrição.
