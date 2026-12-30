# Ambiente de uso

O sistema de pé nesta máquina para usar de verdade, em `http://localhost:3227`. Separado do app
instalado e das cópias de desenvolvimento: banco em `127.0.0.1:3228`, projeto `uso-local`,
volume próprio e compilação em `apps/web/.next-uso` e `.next-uso-b`, que se revezam: atualizar
compila uma com a outra no ar.

| Comando | Faz |
|---|---|
| `pnpm uso:subir` | liga o banco e serve; só na primeira vez compila, cria o banco e migra |
| `pnpm uso:parar` | desliga; os dados ficam |
| `pnpm uso:situacao` | diz o que está no ar, se o banco pede senha e onde ficam os dados |
| `pnpm uso:atualizar` | copia o banco, compila o código atual, migra e sobe |
| `pnpm uso:caixa` | mostra o último e-mail, com o código e o link |
| `pnpm uso:google` | liga o Google de verdade; `--remover` volta ao simulado |

Nenhum comando apaga dado.

## E-mail

Nenhum e-mail sai da máquina. Tudo o que seria enviado aparece em
**`http://localhost:3227/uso/caixa`**, o mais novo em cima, com o código e o link em destaque. O
aviso "Confirme seu e-mail" do Painel e do perfil leva até lá. A página só responde a quem a abre
nesta máquina, por `localhost`. Confirme o e-mail logo: recuperar a senha só manda o link para
endereço confirmado.

## Cofre e exclusão de conta

O Cofre aparece para toda conta, com o aviso "Só para teste. Não guarde senha de verdade ainda."
Fora do ambiente de uso ele continua fechado até a revisão independente.

Cada exclusão de conta é anotada em `exclusoes/exclusoes.jsonl`, na pasta do ambiente, fora do
banco: restaurar uma cópia não apaga a anotação. O pedido dá sete dias para desistir; vencidos,
o agendador apaga a conta na visita seguinte.

Em Ajustes, o aviso de ensaio diz o que é de verdade: o ClickUp conectado por chave sempre é, e
uma alteração confirmada muda o ClickUp de quem deu a chave; o Google é simulado até ser ligado.

## Google de verdade

`pnpm uso:google` pede, no terminal, o ID e o segredo de um cliente do Google do tipo Aplicativo
da Web; o segredo não aparece na tela nem vai por argumento. Os dois ficam em `google.json`, na
pasta do ambiente, só do usuário (0600), e só o serviço os recebe: nem a compilação, nem o
agendador, nem as cópias. Nada vem do ambiente do terminal. No fim o comando mostra os dois
endereços que o cliente precisa ter cadastrados e religa o serviço que estiver no ar. Conecte
pelo navegador em `http://localhost:3227`.

- Uma versão compilada antes deste comando sobe no simulado; `uso:atualizar` a troca.
  `uso:situacao` diz "Google: ligado" ou "Google: simulado".
- Conta do Google simulado já conectada passa a pedir reconexão, e a credencial dela não sai desta
  máquina. Não é uma conta do Google: desconecte-a e conecte a verdadeira.
- `uso:google --remover` avisa, pede confirmação, apaga as chaves e volta ao simulado. Desconecte
  antes as contas verdadeiras, ou retire o acesso em <https://myaccount.google.com/permissions>:
  sem as chaves o serviço não consegue revogá-las.

Com o Google de verdade entram a leitura da agenda e os arquivos escolhidos no seletor. O resto
é perguntado pelo comando, um de cada vez, e fica desligado sem um sim:

| Opção | Variável | Escopo a acrescentar no Google |
|---|---|---|
| Criar, alterar e excluir eventos | `GOOGLE_AGENDA_ESCRITA=sim` | `calendar.events.owned` |
| Pesquisar e abrir mensagens do Gmail | `GOOGLE_GMAIL_LEITURA=sim` | `gmail.readonly` |
| Enviar pelo Gmail (só com a leitura ligada) | `GOOGLE_GMAIL_ENVIO=sim` | `gmail.send` |
| Foto dos participantes, pelos seus contatos | `GOOGLE_CONTATOS_FOTOS=sim` | `contacts.readonly` |

Fora do ambiente de uso, a variável é configurada à mão; sem ela, nada muda.

Um envio que ficou sem resposta não é repetido: a operação fica por conferir, e a conferência
procura a mensagem na caixa da própria conta, pelo identificador. Se o Gmail o tiver trocado, só
vale uma enviada igual em tudo (destinatários, assunto, texto e anexos), única, entre um minuto
antes e dez depois da chamada.

## Agendador

`uso:subir` liga, ao lado do serviço, o que faz o papel do agendador da hospedagem
(`agendador.ts`): visita `/api/trabalhos` ao subir e a cada cinco minutos, com o segredo
`CRON_SECRET` da pasta, e anota em `agendador.log` a visita que falhar. `uso:parar` o desliga.
Com o computador dormindo não há visita; a limpeza diária, marcada para as 7h UTC, só roda se ele
estiver ligado nessa hora.

Segredos, arquivos do Drive, cópias e registros ficam numa pasta do dono, fora do repositório,
que `uso:situacao` mostra. Os simuladores só ligam com `USO_LOCAL=1`, endereço desta máquina
**e** banco desta máquina (`apps/web/servidor/uso-local.ts`). A compilação de produção recusa
a variável, a rota `/uso/` e o código da caixa.

Limites: as concessões do Google simulado vivem na memória, e depois de reiniciar é preciso
conectar de novo.

## Senha do banco

A porta do banco só atende esta máquina e pede senha (SCRAM), uma para cada papel que entra:
`postgres`, `app_migrator` e `app_service`. As provas e as cópias de desenvolvimento continuam sem.
As senhas nascem ao acaso e ficam em `senhas-do-banco.json`, na pasta do ambiente, só do usuário
(0600). Não vão em argumento de programa, registro nem mensagem; o banco guarda só o verificador.

O banco que já existia é convertido no lugar pelo `uso:atualizar`, depois da cópia; um novo, na
primeira subida. Se a conferência falhar (sem senha e com senha errada recusados, com a certa
aceita), as regras anteriores voltam, o ambiente entra como antes e o comando avisa; enquanto a
senha não estiver ligada, toda subida repete o aviso. Com o arquivo perdido, a subida seguinte gera
senhas novas; corrompido, o comando para e pede que ele seja movido antes do `uso:subir`.

Arquivo, e não o Chaveiro: o serviço precisa ler sem abrir diálogo, e um item lido assim sai para
qualquer programa do mesmo usuário, como o arquivo. **Limite:** quem já roda como o seu usuário lê
o arquivo, o ambiente do processo do serviço e comanda o Docker, por dentro do qual se entra sem
senha (é por ali que a cópia e a volta passam). A senha barra quem só alcança a porta.

Uma versão de antes da senha não entra no banco. O segundo bloco de volta, abaixo, já trata disso;
voltando só o código, sem o bloco, rode antes:

```sh
docker start uso-local-banco-1 &&
until docker exec uso-local-banco-1 pg_isready -h 127.0.0.1 -U postgres; do sleep 1; done &&
docker exec -u postgres uso-local-banco-1 sh -c 'cp "$PGDATA/pg_hba.conf.sem-senha" "$PGDATA/pg_hba.conf" && psql -U postgres -qc "SELECT pg_reload_conf()"'
```
## Versão no ar

`GET /api/saude` responde o commit de que a compilação em uso saiu, anotado ao compilar. É por ele
que o instalador do app de Mac sabe se o serviço no ar já traz o app que vai instalar. Uma
compilação sem a anotação responde `desconhecida`.

## Atualizar e voltar de uma cópia

`uso:atualizar` confere se as dependências instaladas são as do `pnpm-lock.yaml`, compila com a
versão antiga no ar, para o serviço, copia o banco e os arquivos, aplica as migrações (todas ou
nenhuma) e troca. `uso:subir` não migra depois da primeira vez.

Com o banco à frente do código (ele tem migração que o código não conhece), `uso:atualizar` recusa
antes de compilar e de parar o serviço, e diz para voltar o código à versão mais nova. O
`uso:subir` também recusa, antes de ligar, e confere ainda a compilação que vai servir: se só ela é
antiga, o caminho é `uso:atualizar`. A mesma conferência vale para a versão anterior que
voltaria ao ar depois de uma migração que não entrou. A volta a uma cópia sobe normalmente: banco,
compilação e código voltam juntos.

Chamado por `pnpm`, o próprio pnpm instala antes o que faltar (`verifyDepsBeforeRun`), com o
serviço ainda no ar; a conferência do comando vale para quando isso não acontece.

O que acontece quando falha depende do banco:

- **A migração não entrou** (porta ocupada, cópia, ou a própria migração, que se desfaz inteira):
  a versão anterior volta ao ar.
- **A migração entrou** e o serviço novo não respondeu: ele é tentado mais uma vez. Se não subir,
  fica parado, e a mensagem mostra a cópia e os comandos para voltar. A versão anterior nunca é
  ligada sobre o banco novo, e nada é restaurado sozinho.
- **O banco não responde** para dizer qual dos dois: nada é ligado.

Antes de migrar fica anotado em `atualizacao-em-curso.json` o que o banco tinha. Se o comando for
cortado no meio, o `uso:subir` e o `uso:atualizar` seguintes perguntam ao banco: se nada entrou,
usam a versão anterior; se entrou, a nova; se ele não responde, não ligam nada. O `uso:subir`
também recusa ligar uma versão que peça migração que o banco não tem (a lista fica na pasta da
compilação) e um banco em uso sem registro da versão (mande `uso:atualizar`, que copia antes), e
nenhum dos dois cria um banco no lugar de um que sumiu.

Recomendação: quem roda o comando numa fila com prazo (`vez`) dá a ele 900 segundos
(`VEZ_TETO_PESADO=900`): cortado no meio, ninguém liga nada de volta.

A passagem da primeira versão do ambiente para a de agora é provada em
`infra/banco/tests/atualizacao-do-ambiente.banco.test.ts`: conta, tarefas e arquivo continuam, e o
esquema fica igual ao de uma instalação nova.

Voltar perde o que foi escrito depois da cópia; por isso não há comando para isso. São dois
blocos, cada um colado **inteiro**. A mensagem de falha do `uso:atualizar` já os traz preenchidos.
Para montar à mão, troque `<cópia>` pelo caminho da cópia sem o `.dump`, `<pasta>` pela pasta que
`uso:situacao` mostra, e `<compilação>` pela outra de `.next-uso` e `.next-uso-b`, diferente da que
`compilacao-atual` diz. As aspas ficam: a pasta tem espaço no nome.

Conta apagada depois da cópia não volta: o primeiro bloco reaplica, na base restaurada e antes de
ela valer, o que está em `exclusoes/exclusoes.jsonl`.

A primeira linha dele só lê esse registro, com tudo ainda no ar. Se alguma linha não se lê, ela
sai com erro, diz o número da linha e nada muda. Para resolver:

1. Guarde uma cópia do arquivo.
2. Cada anotação começa em `{` e termina em `}`, uma por linha. Se há duas emendadas na linha,
   separe-as. Se só sobrou um pedaço, tire-o **sabendo que uma conta, reunião ou conversa apagada
   pode voltar**.
3. Cole o bloco de novo. Se ele já tinha passado dali numa tentativa anterior, remova antes a base
   `app_volta` (`docker start uso-local-banco-1 && docker exec uso-local-banco-1 dropdb -U postgres
   app_volta`) e mova a pasta `arquivos.volta`.

Para desistir da volta, `pnpm uso:subir` religa a versão atual. Sem o arquivo, a conferência só
avisa: é o normal enquanto nada foi apagado, e é o que mostra quem apontou para a pasta errada.

Primeiro, com o código **como está** (o da versão anterior pode não ter o passo das exclusões):

```sh
node infra/uso/volta.ts --conferir "<pasta>" &&
pnpm uso:parar &&
docker start uso-local-banco-1 &&
until docker exec uso-local-banco-1 pg_isready -h 127.0.0.1 -U postgres; do sleep 1; done &&
docker cp "<cópia>.dump" uso-local-banco-1:/tmp/volta.dump &&
docker exec uso-local-banco-1 createdb -U postgres -O app_migrator app_volta &&
docker exec uso-local-banco-1 pg_restore -U postgres --exit-on-error -d app_volta /tmp/volta.dump &&
test ! -e "<pasta>/arquivos.volta" &&
cp -R "<cópia>-arquivos" "<pasta>/arquivos.volta" &&
node infra/uso/volta.ts "<pasta>" &&
docker exec uso-local-banco-1 psql -v ON_ERROR_STOP=1 -U postgres -d postgres --single-transaction -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'app'" -c "ALTER DATABASE app RENAME TO app_substituida" -c "ALTER DATABASE app_volta RENAME TO app" &&
mv "<pasta>/arquivos" "<cópia>-arquivos-substituidos" &&
mv "<pasta>/arquivos.volta" "<pasta>/arquivos" &&
{ test ! -e "<pasta>/atualizacao-em-curso.json" || mv "<pasta>/atualizacao-em-curso.json" "<cópia>-em-curso.json"; } &&
printf %s <compilação> > "<pasta>/compilacao-atual"
```

Depois volte o código para a versão anterior (`git`) e cole:

```sh
pnpm install --frozen-lockfile &&
docker start uso-local-banco-1 &&
until docker exec uso-local-banco-1 pg_isready -h 127.0.0.1 -U postgres; do sleep 1; done &&
{ test -f infra/uso/senha.ts || docker exec -u postgres uso-local-banco-1 sh -c 'f="$PGDATA/pg_hba.conf"; test ! -e "$f.sem-senha" || { cp "$f.sem-senha" "$f" && psql -U postgres -qc "SELECT pg_reload_conf()"; }'; } &&
pnpm uso:subir
```

As quatro linhas de `arquivos` só valem se a pasta `<cópia>-arquivos` existir. Termine com
`uso:subir`, e não com `uso:atualizar`, que migraria de novo.

Se o bloco parar antes da troca de nomes, o banco `app` continua o de antes. Sobras de uma
tentativa travam a seguinte e saem à mão, depois de conferidas: `app_volta` (a leitura que não
terminou) e `app_substituida` (o banco trocado numa volta anterior), com `dropdb`; a pasta
`arquivos.volta`, na do ambiente, movida para outro lugar.

Se ele parar **depois** da troca de nomes (`app` já é a cópia), rode as linhas que faltam, uma a
uma e na ordem (arquivos, anotação e marca), antes do segundo bloco.

O limite de 20 s por transação do papel `app_service` é do servidor de banco, e não da base: ele
continua depois da volta.
