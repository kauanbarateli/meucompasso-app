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

`uso:atualizar` compila com a versão antiga no ar, para o serviço, copia o banco e os arquivos,
aplica as migrações (todas ou nenhuma) e troca. Se falhar, a versão antiga volta. `uso:subir`
não migra depois da primeira vez. A passagem da primeira versão do ambiente para a de agora é provada em
`infra/banco/tests/atualizacao-do-ambiente.banco.test.ts`: conta, tarefas e arquivo continuam, e o
esquema fica igual ao de uma instalação nova.

Restaurar apaga o que foi escrito depois da cópia; por isso não há comando para isso. Com o
ambiente parado e o contêiner do banco ligado:

    docker cp <cópia>.dump uso-local-banco-1:/tmp/volta.dump
    docker exec uso-local-banco-1 dropdb -U postgres --force app
    docker exec uso-local-banco-1 pg_restore -U postgres -C -d postgres /tmp/volta.dump

Depois, `pnpm uso:atualizar`.
