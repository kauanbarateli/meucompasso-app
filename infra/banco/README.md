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
| `app_worker` | a fila, que atravessa contas: a tabela `jobs`, as datas do que vence e a lista de titulares; nas tabelas de autorização de `identity`, só número da linha, vencimento e vínculo ([ADR 0019](../../docs/adr/0019-autorizacao-unica-de-clientes.md)); só apaga o que passou do prazo | obedece, com políticas próprias |

Papéis do Postgres valem para o servidor inteiro, não para uma base: um atributo trocado, à mão ou por uma migração de outra branch, continua mesmo nas bases novas, até `pnpm banco:apagar`.

No serviço publicado, quem opera define a senha de `app_service` fora do repositório e roda as migrações com o dono.

A conta só é apagada por `delete_current_account()`. Ela roda como `app_migrator`, que ignora as políticas por linha: o que a prende à conta de quem pediu é o filtro dentro dela, e não o banco. Um papel próprio, sem `BYPASSRLS`, fica para a exclusão de conta (LG-02).

## Fila

| Comando | Faz |
|---|---|
| `pnpm trabalhos:falhas` | lista as falhas definitivas: número (aponta uma só, sem dizer a conta), módulo, tipo, tentativas, classe e código do erro |
| `pnpm trabalhos:reprocessar <número>` | devolve uma à fila, com as tentativas zeradas |

Só no banco local desta cópia, na base `app`. No serviço publicado ainda não há comando.

## Migrações

`migracoes/AAAAMMDDHHMM_nome.sql`, aplicadas em ordem, cada uma em uma transação. Sempre aditivas. Arquivo já aplicado não muda: a migração seguinte corrige.

As tabelas de login são o SQL que a biblioteca gera. Ao atualizá-la, o teste `o esquema da identidade é o que a biblioteca de login espera` diz o que falta, e isso vira migração nova.

## Chaves privadas pendentes de remoção

`storage_private.removal_queue` guarda só chave aleatória e prazo, sem titular. A criação da chave agenda a remoção para 24 horas depois. O campo `not_before` não antecede o fim do endereço de envio mais dois minutos, nem o fim da posse de conferência mais recente; a publicação da vencedora retira sua reserva na mesma transação. A exclusão preserva o prazo anterior para não apagar uma chegada enquanto seu endereço ainda pode ser usado. A consulta de vencidas é apenas uma lista, não uma autorização para apagar.

Ameaça: um envio iniciado antes do vencimento pode terminar depois dele, e um finalizador pode estar em curso durante a exclusão da conta. O prazo reduz a chance de corrida, mas não prova que os escritores terminaram. MC21-01 precisa reclamar a chave, impedir publicação simultânea e comprovar a quiescência dos escritores antes de remover definitivamente o marcador; sem essa prova, deve conservá-lo e reconciliar a remoção. A limpeza e a medição da duração máxima dos escritores ainda não existem aqui.
