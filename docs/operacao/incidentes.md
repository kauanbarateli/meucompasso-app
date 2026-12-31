# Incidentes

Para quem responde. O nome e o telefone de quem responde e do substituto ficam **fora do repositório**, onde os dois alcancem. **Ainda não foram definidos.** Para ensaiar de novo, com os tempos: `node infra/banco/com-base.ts node infra/operacao/ensaio-de-incidentes.ts`, com o serviço compilado. O registro do último ensaio está em [provas](../provas/OP-04/ensaios.md).

## Sempre, antes de qualquer roteiro

1. Anote a hora em que soube e o que viu.
2. Abra um registro do incidente, fora do repositório: horas, o que fez, o que deu certo. Não copie para ele dado de quem usa o produto.
3. Se uma parte do serviço está causando dano, **desligue essa parte primeiro** e investigue depois.

## Desligar e religar uma parte

Não precisa publicar. Vale em menos de um minuto. A tela aberta mostra o aviso na próxima consulta, o resto continua, a fila do Mac espera e os trabalhos esperam sem gastar tentativa. Conta e baixar os dados nunca são desligados.

```sh
pnpm interruptor listar
pnpm interruptor desligar module tarefas --motivo defeito --previsao 2026-01-31T15:00-03:00 --quem <apelido> --nota "o que houve"
pnpm interruptor ligar module tarefas --quem <apelido> --nota "o que corrigiu"
pnpm interruptor desligar connector google --motivo fornecedor --previsao 2026-01-31T15:00-03:00 --quem <apelido> --nota "o que houve"
```

- Módulos: os de `modules/` com lado servidor, menos `conta`. Um nome errado é recusado.
- Motivos: `defeito`, `manutencao`, `fornecedor`, `seguranca`, `cota`.
- A previsão aparece para quem usa. O motivo e a nota, não. Não escreva dado de pessoa na nota.
- Passou a previsão: a página de situação para de prometer hora, o serviço registra `previsao_vencida` uma vez, em até um dia, e manda o alerta a quem estiver configurado (**hoje ninguém está**), e a parte **continua desligada**. Para dar outra previsão, rode `desligar` de novo.
- O Assistente lê Tarefas, Biblioteca e Drive quando a pessoa pede, e os Avisos leem Tarefas e Finanças. Em suspeita de vazamento numa dessas, desligue também quem a lê: `assistente`, `avisos`.
- A cópia dos dados no Mac continua sendo atualizada e lida: o interruptor não a alcança.

O que as pessoas veem sem entrar: `/situacao`.

### Acesso de operação, uma vez por ambiente

Com o dono do banco, crie um acesso só para isso, e guarde a senha fora do repositório:

```sql
CREATE ROLE operacao_responsavel LOGIN PASSWORD '...' IN ROLE app_operator;
```

Rode o comando com `BANCO_OPERACAO_URL` desse acesso, na conexão direta. Sem a variável, ele fala com o banco local desta cópia. O banco grava quem entrou; o `--quem` é o apelido de quem digitou.

## Site fora do ar

1. Peça `GET /api/saude` e siga [saúde falhando](saude.md).
2. Se começou numa publicação, [volte](voltar.md).
3. Veja no painel da hospedagem se o projeto está no ar e se a cota acabou. Se acabou, veja [cota esgotada](#cota-esgotada).
4. Se só uma parte falha, desligue essa parte.
5. Se o provedor está fora, não há o que fazer além de esperar e avisar. A página `/situacao` cai junto com o site: avise por outro meio.
6. Quando voltar, confira `/api/saude` e `/api/saude/banco`, entre numa conta de teste e confira `pnpm interruptor listar`.

## Vazamento suspeito

1. Desligue o que pode estar expondo (`--motivo seguranca`). Se não souber o que é, desligue todos os módulos e os conectores, um comando cada.
2. Guarde os registros do serviço e do banco como estão. Não apague nada para "limpar".
3. Troque os segredos que podem ter saído ([lista](publicar.md#variáveis)) e publique:
   - senha do papel `app_service` (`BANCO_SERVICO_URL`) e do dono do banco;
   - `SESSAO_SEGREDO`, `CRON_SECRET`, `SAUDE_SEGREDO`, `EMAIL_SEGREDO`;
   - `GOOGLE_CLIENT_SECRET`, no painel do Google;
   - `RECIBO_CHAVE` só se ela saiu: trocar invalida reenvios pendentes.
4. Derrube todos os acessos, com o dono do banco. Todo mundo entra de novo, no navegador e em cada aparelho:

   ```sql
   BEGIN;
   DELETE FROM identity."oauthAccessToken";
   DELETE FROM identity."oauthRefreshToken";
   DELETE FROM identity.authorization_code_grant;
   DELETE FROM identity.session;
   DELETE FROM identity.verification;
   DELETE FROM identity.password_recovery;
   DELETE FROM identity.email_outbox;
   COMMIT;
   ```

   São as mesmas tabelas que a restauração esvazia. **Este trecho ainda não foi ensaiado.**
5. Descubra o que saiu, de quem e desde quando. Anote o que não dá para saber.
6. Decida a comunicação. A [Resolução CD/ANPD nº 15/2024](https://www.in.gov.br/en/web/dou/-/resolucao-cd/anpd-n-15-de-24-de-abril-de-2024-556243024) (publicada em 26/04/2024, lida em 27/12/2026):
   - comunica quando o incidente pode trazer risco ou dano relevante; dado de autenticação é um dos critérios (artigos 4º e 5º);
   - **3 dias úteis** para a ANPD e para as pessoas afetadas, contados de quando se soube que dado pessoal foi afetado (artigos 6º e 9º). Para agente de pequeno porte o prazo conta em dobro; confirme antes se este serviço se enquadra;
   - a ANPD recebe [pelo peticionamento eletrônico](https://www.gov.br/anpd/pt-br/assuntos/comunicacao-de-incidentes-de-seguranca-cis), enviado pelo encarregado ou representante. O cadastro no sistema é feito antes: **faça já**;
   - o registro do incidente fica guardado por no mínimo cinco anos, mesmo quando não se comunica (artigo 10).
7. Corrija, publique e só então religue.

## Cota esgotada

Limites lidos em 27/12/2026. Confira de novo no dia: eles mudam.

| Onde | O que acontece | Como volta |
|---|---|---|
| Banco (Neon gratuito): horas de processamento | o processamento é suspenso | no período seguinte, ou mudando de plano ([planos](https://neon.com/docs/introduction/plans), atualizada em 23/12/2026) |
| Banco: transferência (5 GB por mês) | suspenso, e pedidos HTTP respondem 402 | igual (mesma página) |
| Banco: armazenamento | segue no ar, mas gravar falha | apagar o que sobra ou mudar de plano (mesma página) |
| Hospedagem (Vercel Hobby) | "em geral", o recurso só volta depois de 30 dias ([Hobby](https://vercel.com/docs/plans/hobby), atualizada em 12/11/2026) | esperar, ou passar para o Pro. A página não diz se o projeto inteiro pausa |

1. Descubra qual cota foi, no painel de cada um.
2. Avise: se só o banco parou, o site abre e nada grava. Desligar os módulos não adianta, porque o interruptor mora no banco.
3. Decida: esperar ou pagar. **Pagar é decisão do responsável pelo produto.**
4. **Passo de retorno**, depois que o provedor liberar:
   1. `GET /api/saude` e `GET /api/saude/banco` respondem;
   2. rode [`consertar`](voltar.md#publicação-indeterminada) se havia publicação em andamento;
   3. entre numa conta de teste, crie e apague uma tarefa;
   4. confira no Mac que o que ficou na fila subiu;
   5. confira `pnpm interruptor listar` e religue o que foi desligado.
5. Anote quanto cada passo levou.

## Conector revogado ou recusado

**Uma conta só** (a pessoa tirou a permissão no Google): nada a fazer na operação. A conexão pede reconexão, e a pessoa reconecta em Ajustes, Contas e conexões.

**O aplicativo inteiro** (credencial revogada, aplicação bloqueada ou erro em todas as contas):

1. `pnpm interruptor desligar connector google --motivo fornecedor ...`. Nenhuma chamada sai, e o que já foi copiado continua legível.
2. No painel do provedor, veja o motivo. Se foi o segredo, gere outro, grave em `GOOGLE_CLIENT_SECRET` e publique.
3. Religue e teste com uma conta de teste.
4. Contas que ficaram pedindo reconexão precisam reconectar. Avise.

## Cópia atrasada

A cópia independente parou de acompanhar o banco. Aos 45 minutos de mudança sem cópia sai o alerta (**hoje sem destino configurado**); aos 54, com a proteção ligada, o serviço **pausa as gravações** e avisa quem usa. Ler, baixar os dados e pedir a exclusão continuam.

1. Veja por que a rodada parou: o agendador, o armazenamento ou a credencial da cópia.
2. Rode uma rodada à mão: `node infra/recuperacao/comando.ts <módulo-de-configuração>`. Saindo bem, as gravações voltam sozinhas.
3. Só se a cópia não puder voltar logo, e sabendo que o que for gravado daí em diante pode se perder: `node infra/recuperacao/comando.ts --desativar <módulo-de-configuração>`. **É decisão do responsável pelo produto.**
4. Voltando a cópia, publique um ponto, confira e ligue a proteção de novo: `--ativar`.
5. Anote quanto tempo ficou sem cópia. Se houve falha do banco nesse intervalo, siga [recuperação](recuperacao.md).

O agendador e o módulo de configuração de produção ainda não existem.
