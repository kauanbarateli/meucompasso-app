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
troca, e `descartarDerivados` é o único ponto em que o derivado perde a validade.

A transação grava documento, chave de entrega e trabalho pendente de indexação
sob a trava do titular. O texto fica no Drive. O recibo leva só o estado e os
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

O registro de derivados vincula conteúdo ao titular, à transcrição, ao tipo e à revisão. A porta `apagarDerivadosDaTranscricao` invalida todos os derivados na transação da revisão; a exclusão da origem também os elimina. O resumo usa a autorização por fonte e a reserva do Assistente. A geração sintética roda em trabalho separado do indexador e não repete chamada de custo incerto. Os textos não entram em diagnóstico. As provas estão em `modules/reunioes/tests/resumo.test.ts`, `apps/web/tests/resumo-reuniao.banco.test.ts` e `apps/web/tests/derivados-de-reuniao.banco.test.ts`.
