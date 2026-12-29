# Recuperação

Leva o banco e os arquivos para um destino cifrado, fora do projeto principal, e os traz de volta em uma base isolada. É a prova do PR-05: roda só contra Postgres em contêiner nesta máquina. **Não há rotina em produção** (OP-11).

A decisão está no [ADR 0032](../../docs/adr/0032-copia-por-chaves-e-ponto-no-destino.md), e o que fazer em cada falha, em [docs/operacao/recuperacao.md](../../docs/operacao/recuperacao.md).

## Ensaio, em um comando

```sh
node infra/recuperacao/ensaio.ts --alvo recuperacao-ensaio [--falha <nome>] [--tarefas 3000] [--aceitar-atraso <frase>] [--saida <arquivo>]
```

Monta uma origem sintética em ambiente descartável com banco e arquivos, copia, provoca a falha, restaura em um ambiente vazio e compara. Falhas: `perda-do-projeto` (a padrão), `arquivo-corrompido`, `registro-removido` e `rotina-parada`. Sai 0 com tudo conferido, 1 com conferência falha e 2 recusado.

O alvo é um **nome** (`recuperacao-ensaio`, com sufixo opcional). O Docker precisa usar seu contexto local canônico, `desktop-linux` no Mac com Docker Desktop ou `default` com o soquete padrão. Variáveis que trocam contexto ou endereço são recusadas. Os contêineres de 512 MB usam as portas 55051 e 55052. Um contêiner já presente é recusado. A remoção confere o ID criado e a marca aleatória gravada nele durante a rodada.

## Exercício completo, em um comando

```sh
node infra/recuperacao/exercicio.ts --alvo recuperacao-ensaio [--tarefas 3000] [--saida <arquivo>]
```

Os dois cenários, erro de operação e perda total do projeto, com a conta excluída depois da cópia, a fila de trabalhos na base restaurada, as pessoas entrando de novo e o Mac refazendo a cópia sem perder o que esperava ([ADR 0119](../../docs/adr/0119-exercicio-de-restauracao.md)). O que cada conferência significa está no [roteiro](../../docs/operacao/recuperacao.md#exercício-completo). `packages/testes/tests/exemplares.ts` dá uma linha a cada tabela; `exercicio-mac.ts` é o motor do aplicativo contra o serviço; `exercicio-conferencia.ts` compara módulo a módulo.

## Restaurar um acervo que já existe

```sh
node infra/recuperacao/restaurar.ts --alvo recuperacao-ensaio --acervo <pasta> --chave <arquivo> --origem <identidade> [--ponto <número>] [--aceitar-atraso <frase>] [--aceitar-faltas] [--saida <arquivo>]
```

Restaura em um contêiner próprio de 512 MB, na porta 55053, removido no fim, com os arquivos no armazenamento de faz de conta. O arquivo de `--chave` guarda os 32 bytes em base64. O relatório é um JSON com a idade do ponto, o tempo de cada etapa, as exclusões reaplicadas, os arquivos e as referências conferidos pelo resumo e as faltas por conta, sem nome nem conteúdo. Sai 0 com tudo conferido, 1 com alguma falta e 2 recusado.

## Antes de o serviço poder conectar

Além de reaplicar as exclusões e repor os arquivos, a restauração derruba os acessos, vence as operações externas confirmadas, **troca a época do diário**, para o aplicativo do Mac refazer a cópia local, e marca os avisos já vencidos para não saírem por e-mail de novo. As tabelas que apontam para arquivo são achadas pelas chaves estrangeiras, então módulo novo entra na conferência sem mudar o código.

## O que a exclusão reposta não apaga

A reaplicação descobre pelo catálogo, em qualquer esquema, as tabelas com `owner_id` do tipo `uuid` ou vínculo com `accounts`, e apaga delas as linhas da conta. Tabela de extensão fica de fora. O resto fica por decisão registrada:

| O que | O que acontece | Decisão |
|---|---|---|
| `storage_private.removal_queue` | fica, sem o titular, até o arquivo sair do armazenamento | [ADR 0070](../../docs/adr/0070-suspensao-e-exclusao-da-conta.md) |
| `operation_diagnostics.events` | fica até vencer, só com a referência trocada | [ADR 0064](../../docs/adr/0064-diagnostico-sem-conteudo.md) |
| `operation_diagnostics.account_usage` | fica até vencer, só com a referência trocada | [ADR 0084](../../docs/adr/0084-consumo-e-cotas.md) |
| `activity_private.action_series` e `active_people_daily` | totais, sem conta | [ADR 0038](../../docs/adr/0038-pessoas-ativas-sem-conteudo.md) |
| `operation_receipts`, `activity_private.useful_activity` e `test_accounts` | o gatilho da conta os lê e eles saem com ela | [ADR 0038](../../docs/adr/0038-pessoas-ativas-sem-conteudo.md) |
| Resumos de endereço, contagens e códigos mortos da identidade | ficam nos prazos deles, sem vínculo com a conta | [ADR 0070](../../docs/adr/0070-suspensao-e-exclusao-da-conta.md) |
| `recovery.*` | anotações da cópia; a liberação esvazia as mudanças | [ADR 0032](../../docs/adr/0032-copia-por-chaves-e-ponto-no-destino.md) |
| `sync_meta.journal_epoch` | não diz de ninguém; a liberação troca a época | [ADR 0032](../../docs/adr/0032-copia-por-chaves-e-ponto-no-destino.md) |

## Portas

| Arquivo | Promete |
|---|---|
| `copia.ts` | `copiar`: completa ou trecho, conforme o que o destino tem. `consolidar`: o ponto do dia, montado no destino sem ler a origem |
| `restaurar.ts` | o roteiro de linha de comando sobre um acervo existente |
| `idade.ts` | lê a idade e a contagem de mudanças ainda não copiadas, sem suas chaves |
| `@app/base/politica-da-copia` | calcula alerta, incidente, pausa e prazo da reserva com relógio recebido por parâmetro |
| `restauracao.ts` | `restaurar`: uma base nova e os arquivos a partir de um ponto, com as exclusões reaplicadas e os acessos derrubados. Recusa cópia velha ou incompleta |
| `exclusoes.ts` | `registrarExclusao`: anota fora do banco o que foi apagado ou revogado, só identificadores |
| `arquivos.ts` | que versões entram no ponto, levá-las ao destino, repor no armazenamento e contar o que não casa |
| `simulado.ts` | o armazenamento do ensaio: o simulador do FN-05, mais listar e perder |
| `armazem.ts` | comprime e cifra com AES-256-GCM. Objetos são imutáveis e as referências das listas são atualizadas à parte |
| `servidor.ts` | o Postgres em contêiner, com `pg_dump` e `pg_restore` da mesma versão; `instalarCaptura` |

## Chave diária de rede

A estrutura de `identity.daily_network_key`, `identity.password_attempt` e `identity.password_denial` é restaurada vazia: as linhas ficam fora da cópia completa, dos trechos e da conferência de conteúdo. A chave anterior e os resumos temporários de senha não devem reaparecer ao restaurar. O registro interno do banco (WAL) tem retenção própria e não é abrangido por essa exclusão.

## O ponto

Cada manifesto em `pontos/<número>` leva a identidade da origem e o retrato da captura. A rotina guarda os objetos, monta o candidato pela mesma função da restauração e confere os dados. Depois atualiza `cabecas/pontos` e confirma na origem.

| Campo | O que é |
|---|---|
| `covered_until` | tudo o que foi **confirmado** até este instante está no ponto. Vem do relógio de quem copia, lido antes do retrato |
| `full` e `segments` | a cópia completa e os trechos a aplicar, em ordem |
| `marker` | o que a origem anota depois de o destino receber |
| `schema` e `capture` | resumo das migrações e das revisões dos gatilhos no catálogo |
| `origin` | identificador da origem, guardado também dentro do banco e autenticado em cada objeto |
| `roles` | os papéis do serviço, sem senha |
| `exclusions` | os registros de exclusão que existiam na hora |
| `files` | as versões de arquivo do ponto: `{owner_id, object_id, object_version, version_id, key, size, sha256, current, object}` |

Na revisão, a conferência do trecho de 150 mil mudanças levou 7,2 s. O Node atingiu 594 MB e a base descartável atingiu 68 MB (269 MB com o WAL). Produção fica por medir em OP-11.

Com 100 mil tarefas, a conferência levou 3,79 s na completa e 2,49 s e 1,99 s nos trechos. O maior valor amostrado foi 127 MiB (133.510.847 bytes) para a base e 271 MiB (284.505.791 bytes) com o WAL do destino. A coleta na origem e a transferência ficaram fora dessa medição. Produção fica por medir em OP-11. [Amostras por ponto](../../docs/provas/PR-05/relatorio.md#montagem-antes-de-publicar)

### Arquivos

- **Só o confirmado.** Entram as versões `ready` de `stored_versions`, lidas no mesmo retrato do banco. A chegada e a chave reservada ficam de fora.
- `object` é onde o conteúdo está no destino, em `arquivos/`. Nulo: a linha ficou sem arquivo.
- A chave nunca é reutilizada: o que o destino já tem não é lido de novo na origem. A cópia completa relê o destino e repõe o que se estragou, com outro nome.
- A transferência acontece depois de fechar o retrato. A fila de remoção do FN-05 dá 24 horas ao arquivo substituído.
- A restauração lista as chaves presentes e informa as divergências por conta usando apenas identificadores e contagens. O simulador mantém um inventário de chaves e titulares fora do banco. Chaves sem titular conhecido entram com `owner_id: null`. A implementação desse inventário no armazenamento real fica em OP-06.

## Invariantes

- **Nada se perde por confirmar fora de ordem.** Não há cursor: a cópia leva as chaves visíveis e apaga só as que levou.
- **Todo candidato é montado e conferido em uma base descartável do destino.** A completa usa o resumo do mesmo retrato do dump. O trecho usa as linhas e sequências já recolhidas, sem nova leitura na origem. Um trecho que falha leva a uma completa na mesma rodada. Se a completa falhar, a origem conserva a trilha e o último ponto publicado continua valendo, sujeito ao aviso de atraso.
- A oficina usa o Postgres local, com acesso restrito à administração. O dono com marca da origem identifica a base desde a criação. A limpeza remove a base mesmo quando a rodada falha. A rodada seguinte recolhe só as sobras da própria rotina. O WAL pode conservar dados decifrados após a remoção. A oficina tem a mesma proteção do banco principal em servidor dedicado. O disco em produção deve ser cifrado (OP-11).
- A rotina confere a oficina antes de ler a origem. Quando um trecho falha e a completa resolve, o diagnóstico informa o tipo e o código da falha do trecho.
- **A origem só esquece depois de o destino publicar o ponto.** Na rodada para o acervo independente, a confirmação na origem espera também a publicação completa no acervo; falha no transporte conserva a trilha para repetição. Uma cópia interrompida pode ser repetida e reaproveita os objetos válidos já gravados.
- Mudança de esquema, volta no tempo da origem ou tabela esvaziada fazem outra completa. A mudança do gatilho ou da função no catálogo exige pedir uma completa. Captura ausente ou fora do modo sempre ativo impede a cópia.
- A restauração recusa a cabeceira se faltar o manifesto anunciado ou se houver um manifesto mais novo guardado. A pessoa escolhe o ponto pelo número. O consolidado também recusa quando há um manifesto posterior à cabeceira. Na próxima cópia, a origem ainda tem as mudanças que não confirmou e pede uma completa se a marca não continuar a cabeceira.
- A base é sempre nova. O serviço (`app_service`) só conecta após reaplicar exclusões, conferir os arquivos repostos e invalidar os acessos. Se parar antes disso, recomece em outra base com o mesmo ponto. O armazenamento reaproveita os objetos íntegros da tentativa anterior e preserva os que já existiam.
- As exclusões retiram as linhas antes de repor os arquivos correspondentes. Quem anota a exclusão de um arquivo no Drive registra a versão de `stored_objects` primeiro e também a de `drive_entries`. Ao excluir uma pasta, os filhos da mesma conta que permanecerem voltam à raiz. Exclusões bloqueadas por uma referência são reaplicadas após as demais e a restauração recusa se o vínculo continuar. Objetos antigos que sobreviveram no armazenamento são contados quando ficam sem linha e continuam inacessíveis pelo serviço.
- **Ao restaurar, caem todas as sessões, tokens e códigos**, e confirmação de operação externa que estava pendente volta vencida. A trava de remoção em massa usa a mesma lista para dispensar a contagem dessas tabelas.
- Versão atual sem conteúdo íntegro mantém o serviço fechado até escolher um ponto íntegro ou aceitar as faltas explicitamente. Versões antigas sem conteúdo são contadas. Cópia do banco velha (mais de 60 minutos), ausente ou alterada exige escolher um ponto ou aceitar o atraso.
- **A chave e a identidade esperada são guardadas fora do acervo.** Ao reabrir o destino, passe as duas para `criarArmazem`.

- **A ordem é anotar, apagar, confirmar e só então expurgar.** 1. Anota fora do banco; se a anotação falhar, nada é apagado. 2. Apaga na origem: se o banco se perder entre as duas, a restauração aplica o que foi anotado, e anotar depois deixaria o dado voltar. 3. A anotação só pode sair do acervo quando a origem tiver confirmado a exclusão e todo ponto guardado for posterior a essa confirmação. O serviço faz assim com a conta (ADR 0070). Limite (OP-11): o expurgo simulado compara a posição da anotação, e não a confirmação, e deixa sair a de um ponto cuja base foi tirada entre os passos 1 e 3.
- A lista de exclusões é encadeada por número e resumo, com referência própria em `cabecas/exclusoes`. A restauração aplica as exclusões tardias sob trava antes de liberar. A exclusão atinge a versão anotada e as anteriores. O resultado separa exclusões que surtiram efeito das que ficaram sem efeito. O formato 2 guarda também a identidade da última exclusão conhecida no ponto e no marco já expurgado; antes de restaurar ou esquecer, a identidade e a posição precisam coincidir. Formatos anteriores são recusados: ainda não há acervo publicado.

## Limites conhecidos

- No serviço, a captura vem das migrações (a partir da `202612271060`), e `infra/banco/migrar.ts` chama `recovery.install()` depois de migrar, o que alcança tabela nova. `captura.sql` é a versão que o ensaio e os testes aplicam.
- Ao recriar o papel da cópia, mantenha-o sem superusuário e conceda `BYPASSRLS`, leitura de todas as contas e acesso de leitura e confirmação à trilha. O registro restrito vale nas sessões administrativas que tratam o conteúdo decifrado da oficina e do destino.
- Se o papel da cópia recebe acesso por esquema, aplique as concessões abaixo depois da migração 202612271050 e antes da primeira cópia com esses esquemas. Defina a variável `papel_da_copia` do `psql` com o nome do papel de cópia já provisionado. `BYPASSRLS` continua necessário para a leitura de todas as contas.

  ```sql
  GRANT USAGE ON SCHEMA sync_meta, activity_private TO :"papel_da_copia";
  GRANT SELECT ON ALL TABLES IN SCHEMA activity_private TO :"papel_da_copia";
  -- Leitura do diagnóstico (ADR 0064) e do registro dos interruptores (ADR 0076).
  GRANT app_backup_diagnostico TO :"papel_da_copia";
  GRANT USAGE ON SCHEMA sync_meta TO :"papel_da_copia";
  GRANT SELECT ON sync_meta.journal_epoch TO :"papel_da_copia";
  ```

  Ao fazer a primeira cópia, confira a publicação de um novo ponto. Uma recusa por falta de permissão conserva o ponto anterior e a trilha, e a cópia volta a avançar quando o acesso é concedido.
- O serviço anota a exclusão de conta antes de apagar, pela porta `@app/conectores/exclusoes`, e não apaga nada se a anotação falhar. `registroNoArmazem` liga a porta a esta lista; o armazenamento real entra com o OP-06, e até lá o serviço de produção não exclui conta nenhuma. Registro excluído, sessão, aparelho, aceite e autorização de IA ainda não são anotados pelo serviço: o que sair depois da última cópia volta na perda do projeto.
- Dump, arquivos e cifra são feitos em memória, um arquivo por vez. Para o volume real, precisa ser em fluxo (OP-11).
- A [guarda proposta no ADR 0053](../../docs/adr/0053-armazenamento-dos-arquivos-e-copia.md) mantém uma cópia por dia durante sete dias e uma por semana até completar 30. OP-11 configura e verifica a limpeza das partes, dos pontos e das exclusões expiradas com acesso separado. Até lá, o ensaio reaplica as exclusões sem expurgar fisicamente o acervo.
- A pasta local confirma o arquivo e os diretórios no disco. A rotina simulada do OP-06 lê de volta as partes novas antes de publicar as cabeceiras e confere as existentes em rodízio de 30 dias.

## Retomar o preparo do acervo

As marcas `-w-` (testemunha do índice) e `-v-` (confirmação do ponto) são dois objetos independentes com o mesmo comprovante: número do ponto mais recente e resumo do índice. São gravadas e lidas de volta após conferir o índice; qualquer uma permite identificar a geração e o ponto confirmados se o índice mais novo sumir. A falta de uma marca é avisada e a outra mantém o comprovante disponível.

A entrada do ensaio é [`copiarParaAcervo`](../../docs/provas/OP-06/rodada-simulada.ts). Ao encontrar a pasta de preparo vazia, reabre automaticamente o último ponto confirmado com a chave e a identidade esperadas, traz a lista de exclusões e publica a próxima rodada. A sequência continua pela referência do acervo. A falta irrecuperável de uma parte do ponto faz a rodada tomar uma completa da origem.

O [planejamento de expurgo](../../docs/provas/OP-06/guarda-simulada.ts) mantém os sete dias mais recentes e uma cópia por semana de calendário, de segunda a domingo em UTC, até o limite de 30 dias. Também verifica a idade da base completa e entrega ao operador as gerações de índice e lista com as chaves que ficaram sem referências. A remoção de verdade, a limpeza das pastas de trabalho e a verificação dessas gerações antes da limpeza concorrente ficam no OP-11.

## Testar

`pnpm vitest run infra/recuperacao` (precisa do Docker no ar). Os testes usam bases do contêiner da suíte como origem, oficina e destino.

`node infra/recuperacao/medir.ts` repete a comparação das duas formas de trilha.

## Executor externo

`node infra/recuperacao/comando.ts <módulo-de-configuração>` executa uma rodada e termina. O módulo exporta `configurar()` com as portas `operacao` e `captura` de `ConfiguracaoDaRodada` em `comando.ts`; a chave e as credenciais pertencem somente a esse processo. A trava de sessão impede rodadas simultâneas enquanto a conexão que a detém permanece ativa. O comando usa a mesma publicação e confirmação no acervo das provas de recuperação. O adaptador de armazenamento real, o módulo de configuração e o agendador precisam ser providos e verificados antes da abertura pública; não há destino de produção configurado aqui.

A proteção nasce desligada. Depois de publicar e conferir o primeiro ponto independente, rode `node infra/recuperacao/comando.ts --ativar <módulo-de-configuração>`: o comando abre o ponto do acervo e exige que sua marca coincida com a origem antes de ativar. A ativação recusa se houver mudança pendente há 54 minutos. Para abrir a trava, rode `node infra/recuperacao/comando.ts --desativar <módulo-de-configuração>`; os alertas continuam para a cópia configurada. A rodada e a ativação avisam `ARQUIVOS_SEM_BYTES` com contagem, sem expor chaves. Antes da ativação, a trilha pode acumular sem bloquear desenvolvimento ou teste. O agendador independente de minuto a minuto continua sendo condição de abertura pública.
