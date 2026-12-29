# Banco

Postgres 18. No ambiente local e nas suítes, a imagem oficial em contêiner, presa pelo digest em `compose.yaml`, com 512 MB.

| Comando | Faz |
|---|---|
| `pnpm banco:recriar` | apaga e refaz tudo: contêiner, base `app` migrada e duas contas sintéticas |
| `pnpm banco:subir` | liga o contêiner, sem mexer nos dados |
| `pnpm banco:parar` | desliga, guardando os dados |
| `pnpm banco:apagar` | remove contêiner, rede e dados |

Cada cópia do repositório (um andar) tem o seu contêiner, sem configurar nada: o projeto do Compose sai da pasta da raiz, com um resumo do caminho, e a porta é uma livre que o Docker escolhe em `127.0.0.1`. A porta muda a cada subida, e `banco:subir` e `banco:recriar` a mostram. `BANCO_PROJETO` e `BANCO_PORTA`, quando existem, valem no lugar.

A suíte desliga no fim só o que ela mesma ligou, e cria do zero a base de teste, com as migrações de agora, mesmo com o contêiner já no ar. Duas execuções ao mesmo tempo **na mesma cópia** dividem o contêiner, e a primeira a acabar pode desligá-lo: deixe-o no ar antes com `banco:subir`.

Tudo passa por `conteiner.ts`. Chamar o `compose.yaml` à mão sem `BANCO_PROJETO` falha de propósito.

O app de teste do Mac tem um banco só dele (`app-de-teste.ts`, chamado pelos scripts de `apps/mac`): outro projeto, porta fixa, volume com nome (`compose.app-de-teste.yaml`) e o rótulo da pasta de dados da instalação, e não o desta cópia. Os `banco:*` e a suíte não o alcançam.

**Só se usa, liga, para, recria ou apaga o contêiner que traz o rótulo desta cópia.** O `compose.yaml` grava em `banco.raiz` a pasta que o criou. Sem rótulo, ou com o de outra cópia, os comandos `banco:*` e a suíte recusam, esteja ele no ar ou parado, e a mensagem diz o que fazer. Nada é apagado por você. Assim, duas cópias não disputam o mesmo banco, nem com o mesmo `BANCO_PROJETO`. A conferência acontece antes de cada comando: o caso que ela não cobre é as duas ligarem, no mesmo instante, um projeto que ainda não tem contêiner.

Contêiner sem rótulo (anterior a essa regra) ou de uma pasta que não existe mais sai com `docker rm --force --volumes <nome>`, que leva os dados junto.

## Registro do Postgres

Por padrão, um erro de restrição escreve a linha inteira no registro do servidor, com o que a pessoa digitou. O `compose.yaml` liga `log_error_verbosity=terse`, `log_min_error_statement=panic` e `log_parameter_max_length_on_error=0`, e um teste provoca a violação e procura o conteúdo na saída. Um contêiner anterior a essas opções também é anterior ao rótulo, e por isso é recusado.

Limites: a mensagem principal de um erro de conversão de tipo ainda cita o valor. O serviço valida formato e tipo antes de chegar ao banco.

**No Neon não sabemos se essas opções podem ser configuradas.** Antes de haver dado de pessoa lá, PR-03 e OP-02 precisam conferir o que o registro dele guarda.

Não há senha no repositório: o contêiner aceita conexão sem senha, só a partir desta máquina.

## Papéis

| Papel | Para quê | Políticas por linha |
|---|---|---|
| `app_migrator` | migrações. No serviço publicado, é o dono criado pelo provedor | ignora |
| `app_service` | conexão do serviço e tabelas de login (`identity`) | obedece |
| `app_person` | o pedido de uma pessoa e o trabalho dela, assumido dentro da transação; não entra sozinho | obedece |
| `app_secrets` | as credenciais de serviços de fora (`connection_private`), assumido dentro da transação da pessoa só para ler e gravar; não entra sozinho | obedece, filtrando o titular |
| `app_worker` | a fila, que atravessa contas: a tabela `jobs`, as datas do que vence e a lista de titulares; nas tabelas de autorização de `identity`, só número da linha, vencimento e vínculo ([ADR 0019](../../docs/adr/0019-autorizacao-unica-de-clientes.md)); só apaga o que passou do prazo | obedece, com políticas próprias |

Papéis do Postgres valem para o servidor inteiro, não para uma base: um atributo trocado, à mão ou por uma migração de outra branch, continua mesmo nas bases novas, até `pnpm banco:apagar`.

No serviço publicado, quem opera define a senha de `app_service` fora do repositório e roda as migrações com o dono.

A linha da conta só é apagada por `delete_current_account()`, que só o papel `app_eraser` chama. Ela roda como `app_migrator`, que ignora as políticas por linha: o que a prende à conta da transação é o filtro dentro dela. Todo o resto da exclusão roda como `app_eraser`, sem `BYPASSRLS`, preso à conta pelas políticas por linha (ADR 0070). Tabela nova com titular, onde `app_person` não apaga, dá `SELECT`, `DELETE` e a política `eliminacao` ao papel na própria migração.

## Fila

| Comando | Faz |
|---|---|
| `pnpm trabalhos:falhas` | lista as falhas definitivas: número (aponta uma só, sem dizer a conta), módulo, tipo, tentativas, classe e código do erro |
| `pnpm trabalhos:reprocessar <número>` | devolve uma à fila, com as tentativas zeradas |

Só no banco local desta cópia, na base `app`. No serviço publicado ainda não há comando.

## Pessoas ativas

`pnpm pessoas:ativas` imprime os últimos 30 dias publicados de cada série. Os retornos D1 e D7 acompanham a coorte do dia da primeira ação. O comando mostra “menos de 5” para as estatísticas de coortes menores. A limpeza diária apaga dias de atividade por conta com mais de 90 dias (`activity_private.useful_activity`); `activity_private.active_people_daily` guarda os totais por dia e série, e `activity_private.action_series` guarda a lista de comandos por série. `pnpm pessoas:ativas marcar-teste <conta>` exclui a conta sintética ou de carga das próximas apurações. Ambos operam na base local `app`.

## Migrações

`migracoes/AAAAMMDDHHMM_nome.sql`, aplicadas em ordem, cada uma em uma transação. Sempre aditivas. Arquivo já aplicado não muda: a migração seguinte corrige.

**A publicação recusa o que não é só aditivo** (`node infra/publicacao/migracoes.ts`, e um teste no `pnpm verificar`): apagar, renomear, trocar tipo, passar a exigir valor, coluna obrigatória sem padrão, regra ou unicidade em tabela que já existe, retirar permissão do serviço, repetir o horário de outro arquivo, `EXECUTE` de texto dentro de um `DO` (o de `GRANT` e o de gatilho passam) e `DO` com o corpo entre aspas simples.

**Em dois passos, um arquivo cada:** a regra entra com `NOT VALID` e o arquivo seguinte faz `VALIDATE CONSTRAINT`; a coluna nova nasce aceitando vazio ou com valor padrão. Unicidade em tabela que já existe e passar a exigir valor não têm essa saída: combine antes de escrever.

**Exceção** é pelo nome do arquivo e pelo resumo do conteúdo, com o motivo, em `infra/publicacao/migracoes-aceitas.json`, e passa por revisão. Cabe quando as linhas existentes e o código publicado cumprem a regra sem mudar nada **e** ainda não houve publicação; depois da primeira, são os dois passos.

As tabelas de login são o SQL que a biblioteca gera. Ao atualizá-la, o teste `o esquema da identidade é o que a biblioteca de login espera` diz o que falta, e isso vira migração nova.

## Chaves privadas pendentes de remoção

`storage_private.removal_queue` guarda uma chave aleatória, o prazo e o titular enquanto a conta existir. A criação da chave agenda a remoção para 24 horas depois. O campo `not_before` preserva o fim do endereço de envio mais dois minutos e o fim da posse de conferência mais recente. A publicação retira a reserva da chave definitiva na mesma transação.

Quando a conta é excluída, as chaves ficam na fila com o titular nulo e o prazo preservado. A limpeza do executor toma somente chaves sem titular que venceram e já não têm registro de armazenamento. Ela remove por chave exata e confirma no banco depois de o armazenamento responder. Se a confirmação se perder, a mesma chave pode ser removida de novo. O prazo de um escritor no provedor real depende da configuração do armazenamento.
