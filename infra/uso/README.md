# Ambiente de uso

O sistema de pé nesta máquina para usar de verdade, em `http://localhost:3227`. Separado do app
instalado e das cópias de desenvolvimento: banco em `127.0.0.1:3228`, projeto `uso-local`,
volume próprio e compilação em `apps/web/.next-uso` e `.next-uso-b`, que se revezam: atualizar
compila uma com a outra no ar.

| Comando | Faz |
|---|---|
| `pnpm uso:subir` | compila na primeira vez, liga o banco, aplica as migrações e serve |
| `pnpm uso:parar` | desliga; os dados ficam |
| `pnpm uso:situacao` | diz o que está no ar e onde ficam os dados |
| `pnpm uso:atualizar` | copia o banco, compila o código atual, migra e sobe |
| `pnpm uso:caixa` | mostra o último e-mail, com o código e o link |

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

Em Ajustes, as conexões dizem que são um ensaio: tudo o que se conecta ali é simulado.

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

## Atualizar e voltar de uma cópia

`uso:atualizar` confere se as dependências instaladas são as do `pnpm-lock.yaml`, compila com a
versão antiga no ar, para o serviço, copia o banco e os arquivos, aplica as migrações (todas ou
nenhuma) e troca. `uso:subir` não migra depois da primeira vez.

Chamado por `pnpm`, o próprio pnpm instala antes o que faltar (`verifyDepsBeforeRun`), com o
serviço ainda no ar; a conferência do comando vale para quando isso não acontece.

O que acontece quando falha depende do banco:

- **A migração não entrou** (porta ocupada, cópia, ou a própria migração, que se desfaz inteira):
  a versão anterior volta ao ar.
- **A migração entrou** e o serviço novo não respondeu: ele é tentado mais uma vez. Se não subir,
  fica parado, e a mensagem mostra a cópia e os comandos para voltar. A versão anterior nunca é
  ligada sobre o banco novo, e nada é restaurado sozinho.
- **O banco não responde** para dizer qual dos dois: nada é ligado.

Recomendação: quem roda o comando numa fila com prazo (`vez`) dá a ele 900 segundos
(`VEZ_TETO_PESADO=900`): cortado no meio, ninguém liga nada de volta.

A passagem da primeira versão do ambiente para a de agora é provada em
`infra/banco/tests/atualizacao-do-ambiente.banco.test.ts`: conta, tarefas e arquivo continuam, e o
esquema fica igual ao de uma instalação nova.

Voltar apaga o que foi escrito depois da cópia; por isso não há comando para isso. Volte o código
para a versão anterior (`git`) e rode `pnpm install --frozen-lockfile`. Depois, com o serviço
parado e o contêiner do banco ligado, na pasta do ambiente (a que `uso:situacao` mostra):

    docker cp <cópia>.dump uso-local-banco-1:/tmp/volta.dump
    docker exec uso-local-banco-1 dropdb -U postgres --force app
    docker exec uso-local-banco-1 pg_restore -U postgres -C -d postgres /tmp/volta.dump
    mv arquivos <cópia>-arquivos-substituidos
    cp -R <cópia>-arquivos arquivos
    printf %s <compilação anterior> > compilacao-atual

`<cópia>` é o caminho sem o `.dump`, e a compilação anterior é a outra de `.next-uso` e
`.next-uso-b`, diferente da que `compilacao-atual` diz. As duas linhas dos arquivos só valem se a
pasta `<cópia>-arquivos` existir. Termine com `pnpm uso:subir`, e não com `uso:atualizar`, que
migraria de novo.
