# A primeira publicação

Banco de produção: criado no Neon em 28/12/2026, com as 188 migrações. Nada mais foi publicado, e nenhum passo abaixo foi rodado em conta de verdade.

## O que depende do dono

1. Criar **uma** conta gratuita na Vercel, com segundo fator, e nela dois projetos (ensaio e produção), com **Root Directory** `apps/web`.
2. Criar no Neon um segundo projeto, em São Paulo, para o ensaio.
3. Ter um repositório no GitHub com o código na `main`: é de lá que a publicação roda.
4. Criar as senhas do banco (abaixo) e gravar no GitHub os segredos dos dois ambientes.
5. Aprovar a política de privacidade e os termos, hoje em rascunho: sem isso ninguém cria conta, nem o dono.
6. Decidir a frase das cópias de segurança (abaixo): sem ela a compilação para e nada é publicado.
7. Dizer o nome de quem responde pelos dados e um e-mail de contato.

## O caminho mais curto

Uma conta gratuita da Vercel basta: os dois ambientes são dois projetos da mesma conta. A ordem não muda: a produção só recebe a versão que está aprovada **e atendendo** no ensaio.

1. O dono faz os itens 1 a 3. O token da Vercel e o segredo de *Protection Bypass for Automation* de cada projeto saem como em [O que criar](o-que-criar.md).
2. Banco do ensaio: precisa do mesmo preparo que o de produção recebeu (papel `app_migrator` dono do banco). Em seguida, as senhas.
3. Senhas, nos dois bancos, no editor SQL do Neon, com o papel dono do banco. Cada uma é longa, sorteada, só com letras, números, `-` e `_`, e não se repete. Na produção, a senha de `app_migrator` usada no preparo foi descartada de propósito.

   ```sql
   ALTER ROLE app_migrator PASSWORD '...';
   SET ROLE app_migrator;
   ALTER ROLE app_service PASSWORD '...';
   RESET ROLE;
   ```

4. Para cada ambiente, `node infra/publicacao/sortear.ts --alvo <nome> --saida <arquivo fora do repositório>`. Os valores vão para os segredos do GitHub, com o nome que o arquivo já traz; as impressões vão para `infra/ambientes`. **Guarde `CONEXOES_CHAVES` também num gerenciador de senhas:** perdida, as chaves do ClickUp gravadas não abrem mais.
5. Grave também, por ambiente, `BANCO_MIGRADOR_URL` (conexão direta), `BANCO_SERVICO_URL` (conexão compartilhada, papel `app_service`), os quatro da Vercel e os quatro abaixo.

   | Segredo no GitHub (com `ENSAIO_` ou `PRODUCAO_`) | Valor |
   |---|---|
   | `RESPONSAVEL_PELOS_DADOS` | o nome que aparece na política |
   | `CONTATO_PARA_DADOS` | o e-mail ou endereço `https` de contato |
   | `CADASTRO_ABERTO` | `sim`. Para fechar, grave `nao` e publique: apagar o segredo não apaga a variável já gravada na Vercel |
   | `CABECALHO_DE_REDE` | `x-forwarded-for` |

6. A equipe anota em `infra/ambientes` o endereço, o `projetoNaVercel`, a impressão do banco e a dos segredos, e liga `PUBLICACAO_LIGADA=sim`.
7. Enviar à `main` publica no ensaio. Conferir a [lista da primeira publicação](o-que-criar.md#o-que-conferir-na-primeira-publicação). Só então pedir a produção, escrevendo `producao`.

Publicar deste Mac, à mão, não serve: o comando roda `pnpm verificar`, que aqui não roda.

## Limites da Vercel no plano gratuito

Conferidos na documentação oficial em 28/12/2026, sem publicar nada.

| O que usamos | Vale? |
|---|---|
| `schedules` a cada 30 minutos | sim: o mínimo é [15 minutos](https://vercel.com/docs/schedules/limits), com até 15 de atraso. O recurso está em beta. (A chave antiga, `crons`, só aceitaria uma vez por dia.) |
| o agendador manda `CRON_SECRET` | sim, para [rotas](https://vercel.com/docs/schedules/handle-runs) |
| `maxDuration` 210 | sim: o máximo é [300 segundos](https://vercel.com/docs/functions/configuring-functions/duration) |
| uso | [só pessoal ou não comercial](https://vercel.com/legal/terms); o retorno vai só à publicação anterior |

## O que a publicação não liga

| Parte | Sem a conta | O que a pessoa vê |
|---|---|---|
| E-mail | sem provedor | "Esqueci minha senha": *Ainda não enviamos e-mail, então não há como receber um link de nova senha.* Confirmação: o aviso diz o mesmo, sem pedir código. Trocar o e-mail é recusado |
| Google | sem `GOOGLE_CLIENT_ID` | não aparece para conectar |
| Arquivos | sem armazenamento | o envio é recusado |
| IA | sem fornecedor | aparece como indisponível |
| Excluir a conta pela tela | sem registro das exclusões fora do banco | recusa, e manda pedir pelo contato |

No app do Mac, "Esqueci a senha" ainda abre com o texto de sempre; a recusa aparece ao enviar.

## Antes de abrir para mais gente

**Não há limite de tentativas de senha publicado.** `ABUSO_LIMITES_ATIVOS` é recusado na produção enquanto não houver um desafio de verdade ([ADR 0066](../adr/0066-origem-e-limites-de-abuso.md)). Com `CADASTRO_ABERTO=sim`, qualquer pessoa que ache o endereço cria conta e tenta senhas sem freio. Para uso só do dono: crie a sua conta, grave `nao` e publique de novo, e use uma senha longa e única.

## Proposta para as cópias de segurança (não aplicada)

Para os dois campos pendentes da política, só com o que é verdade hoje:

- **Fornecedor das cópias de segurança:** *Nenhum além da Neon, que guarda o banco. Ainda não fazemos cópia em outro serviço.*
- **País do processamento das cópias de segurança:** *Brasil (São Paulo), o mesmo do banco.*

Quanto tempo a Neon deixa voltar no tempo no plano gratuito não foi conferido: a frase não promete prazo. Há uma linha da política que também precisa de ajuste antes da aprovação: a das marcas de "um registro mudou" diz que são apagadas quando a cópia de segurança leva a mudança, e sem cópia elas ficam.
