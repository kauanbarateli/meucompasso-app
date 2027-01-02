# Publicar

Um comando, nesta ordem. Falhou um passo, os seguintes não rodam.

| Passo | Faz |
|---|---|
| variáveis do Google | lê só os **nomes** das variáveis de produção que a hospedagem guarda e recusa [configuração do Google pela metade](#variáveis-do-google). Sem a lista inteira, para |
| alvo | confere nome e endereço, e trava: uma publicação por vez no banco. Com [pendência](voltar.md#publicação-indeterminada), recusa |
| versão | copia o commit e instala. A produção só aceita a versão que está aprovada **e atendendo** no ensaio, e o ensaio é lido de novo antes de promover |
| verificar | `pnpm verificar`, [com folga de prazo](#a-folga-da-verificação) |
| segredos | arquivos e histórico |
| compilar | compila e procura segredos no que vai ao navegador |
| prévia da migração | lista o que falta aplicar e recusa o que não é aditivo; na produção, depois da primeira publicação, a [lista de exceções](../../infra/publicacao/README.md#exceções-de-migração) não vale para o que falta. Função criada ou trocada sai pelo nome: o corpo não é lido, e alguém precisa revisar |
| o que está no ar | uma versão, nada, ou não sei. Sem saber, ou com a versão no ar sem aprovação, para aqui |
| compatibilidade | os testes de banco da versão no ar contra o esquema novo, [com folga de prazo](#a-folga-da-verificação), menos o `inventario.banco`: ele compara o catálogo com o que o código declara, e reprovaria toda coluna nova. Pelo mesmo motivo saem o `inventario-exclusao.banco`, o `eliminacao-com-dados.banco` e o caso da `isolamento.banco` que pede uma linha em cada tabela: reprovariam toda tabela nova. Os quatro rodam no `verificar`, com o código novo |
| migrar | conexão direta, papel que migra |
| publicar | anota a [pendência](voltar.md#publicação-indeterminada), retira a aprovação antiga desta versão e instala sem pôr no ar |
| conferir a candidata | no endereço dela, a versão certa responde e o banco também. Se não, nada muda no ar |
| promover | o endereço do ambiente passa a apontar para ela. Com uma troca em andamento na hospedagem, ou sem conseguir lê-la, recusa antes de pedir |
| saúde | a mesma conferência no endereço do ambiente. Qualquer conferência de saúde que falhe depois de promover, também a da aprovação e a da leitura que fecha, volta sozinho para a implantação que atendia, inclusive quando é a mesma versão; sendo a primeira publicação, tira do endereço. Se só a gravação da aprovação falha, com a saúde certa, a nova fica e a publicação fica pendente |
| aprovar | grava que a versão passou aqui |

No fim, o comando relê o que está no ar e só então apaga a pendência. Se faltar prova, ele termina com erro e diz o que falta, mesmo com todos os passos verdes.

## A folga da verificação

No computador de quem publica, a suíte inteira roda mais devagar que nas partes do GitHub: a recuperação estourou os 20 s neste Mac, e no ensaio um teste de carga teve a consulta cortada aos 25 s, com a mesma versão verde antes. Era prazo, e não defeito. Por isso os passos `verificar` e `compatibilidade` do publicador, e só eles, rodam com `VERIFICAR_COM_FOLGA=1`:

- o prazo dos testes e dos ganchos, o padrão e o escrito no próprio teste, vale quatro vezes;
- o teste que falha roda de novo, até duas vezes;
- no fim sai a lista do que só passou na repetição. Olhe: pode ser lentidão ou um teste instável.

O que cada teste exige não muda, e o que falha nas três vezes derruba a publicação. A folga não alarga os prazos do próprio produto (uma consulta cortada continua cortada, e vale a repetição) nem as esperas que o teste faz por dentro. `pnpm verificar` comum e o GitHub das entregas não a ligam. Quem alarga o prazo é `infra/publicacao/lib/folga.mjs`, que depende de uma função interna do Vitest: se uma atualização a mudar, `folga.test.ts` cai.

## Comando

```sh
node infra/publicacao/publicar.ts --alvo ensaio --confirmar ensaio --hospedagem local
node infra/publicacao/publicar.ts --alvo producao --confirmar producao --hospedagem local
```

No workflow, a produção só começa depois de um passo que confere, com o banco do ensaio, que lá não há pendência. Publicando a produção à mão, rode antes `node infra/publicacao/conferir-pendencia.ts --alvo ensaio --confirmar ensaio`, com `BANCO_MIGRADOR_URL` do ensaio.

`--versao <commit>` publica outro commit que não o atual. Não há alvo padrão. `--hospedagem local` é o ensaio nesta máquina; `--hospedagem vercel` é o que o workflow usa.

## Variáveis

Vêm do ambiente de quem roda, nunca de arquivo do repositório.

| Variável | Para quê | Vai para o serviço publicado |
|---|---|---|
| `BANCO_MIGRADOR_URL` | conexão **direta** com o dono do banco | **não** |
| `BANCO_SERVICO_URL` | conexão compartilhada, papel `app_service` | sim |
| `SESSAO_SEGREDO` | assina a sessão | sim |
| `RECIBO_CHAVE` | resumo dos recibos. Trocar invalida reenvios | sim |
| `CRON_SECRET` | o agendador da fila | sim |
| `SAUDE_SEGREDO` | quem pode perguntar se o banco responde | sim |
| `CONEXOES_CHAVES` | cifra o que as conexões guardam, como a chave do ClickUp. `número:base64`, a primeira cifra ([como trocar](../adr/0034-conexoes-de-servico.md)) | sim |
| `RESPONSAVEL_PELOS_DADOS`, `CONTATO_PARA_DADOS` | quem responde pelos dados. Sem os dois, o cadastro não abre | sim, quando há |
| `CADASTRO_ABERTO` | `sim` abre o cadastro, se o resto permitir | sim, quando há |
| `CADASTRO_SO_PARA` | o resumo do único e-mail que pode criar conta. Calculado com o `RECIBO_CHAVE` (`apps/web/servidor/cadastro-so-para.ts`) | sim, quando há |
| `CABECALHO_DE_REDE` | o cabeçalho com o endereço de quem chama (`x-forwarded-for` na Vercel). Sem ele, o cadastro não abre | sim, quando há |
| `BUSCA_DE_CAPAS`, `OPEN_LIBRARY_CONTATO` | `ligada` e o e-mail que a Open Library recebe em cada busca ([ADR 0147](../adr/0147-capas-e-leitura-em-andamento.md)). As duas ou nenhuma, e só com a versão 3 da política de privacidade | sim, quando há |
| `EMAIL_SEGREDO` | cifra a fila de e-mail. Só onde há [envio de verdade](email.md) | sim, quando exigido |

Na Vercel, mais estas, também só do ambiente:

| Variável | O que é |
|---|---|
| `VERCEL_TOKEN` | token da conta. Segue no ambiente do programa `vercel`, nunca como argumento |
| `VERCEL_ORG_ID` | identificador do time ou da conta |
| `VERCEL_PROJECT_ID` | o projeto do ambiente. Tem de ser o anotado em `infra/ambientes` |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | abre o endereço protegido da candidata. Sem proteção, não precisa |

O comando grava as variáveis do serviço no projeto, pela entrada padrão do programa. Elas valem para publicações novas: o retorno reabre a anterior com as que ela tinha. Ele nunca apaga: para desligar o que era opcional, tire a variável do projeto na Vercel e publique de novo. O programa é o `vercel` em versão fixa, instalado pelo workflow.

`APP_ORIGEM` sai de `infra/ambientes`. Cada ambiente tem os seus valores, sorteados com o [comando de segredos](../../infra/ambientes/README.md#segredos) e anotados lá pela impressão. Publicar e voltar recusam, antes de qualquer conexão, o que não bate.

### Variáveis do Google

O comando não grava as variáveis `GOOGLE_*`: quem responde pela instalação as cola direto no projeto, em Production, e elas valem a partir da publicação seguinte. Antes de tudo, a publicação confere pelos nomes, sem ler valor, e para se houver `GOOGLE_CLIENT_ID` sem `GOOGLE_CLIENT_SECRET` (ou o contrário), ou `GOOGLE_GMAIL_ENVIO` sem `GOOGLE_GMAIL_LEITURA`: assim nada sobe desligado sem ninguém saber. Voltar e consertar não fazem essa conferência.

## Se falhar

Leia o nome do passo na última linha. Uma falha do programa `vercel` diz só o comando e o número: o motivo está no painel da Vercel. Até `migrar`, nada mudou. Depois dele, o banco está no esquema novo e a versão anterior continua servindo (se a falha for depois de promover, o comando volta para ela): corrija e rode **o mesmo comando**; o que já foi aplicado não é aplicado de novo.

Se a mensagem disser que a publicação ficou **indeterminada**, ou se o comando foi interrompido no meio (a máquina desligou, o workflow estourou o tempo), rode [`consertar`](voltar.md#publicação-indeterminada) antes: publicar recusa até lá.

Se o arquivo de migração falha no meio, ele é desfeito inteiro. Os arquivos anteriores da mesma publicação ficam aplicados. Arquivo já aplicado não se edita: a correção é uma migração nova.

Dois arquivos com o mesmo horário no nome também são recusados: troque o horário do novo.

A recusa de migração é um aviso cedo, por leitura do texto. O que ela não consegue ler, como o `EXECUTE` de um texto ou um `DO` escrito entre aspas, é recusado; o corpo de uma função não é lido. Quem prova a compatibilidade são os testes da versão anterior.

## Primeira vez em um banco novo

Antes da primeira publicação, crie o papel do serviço com a senha que vai em `BANCO_SERVICO_URL`. Quem cria é o `app_migrator`: criado por outro papel, a migração que o ajusta é recusada (42501).

```sql
CREATE ROLE app_service LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD '...';
```

Depois anote a impressão do banco em `infra/ambientes` ([como](../../infra/ambientes/README.md)).

## Ensaio nesta máquina

`node infra/publicacao/ensaio.ts` sobe dois bancos com dados inventados, publica duas versões, provoca as falhas, volta e desliga tudo. O registro da última prova está em [docs/provas/OP-01](../provas/OP-01/ensaio.md).
