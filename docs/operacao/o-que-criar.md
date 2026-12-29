# O que criar antes do primeiro ambiente

Nada disto foi feito. Na ordem. Preços e limites lidos nas páginas oficiais em 25 e 26/12/2026; confira de novo ao criar.

| # | O que o responsável faz | Por quê | Custo |
|---|---|---|---|
| 1 | Autoriza enviar o código a um repositório privado no GitHub | a verificação automática roda lá | grátis, com [2.000 minutos de Actions por mês](https://github.com/pricing) |
| 2 | Liga o segundo fator no GitHub | a conta controla o código e os segredos | [grátis](https://docs.github.com/en/get-started/learning-about-github/githubs-plans) |
| 3 | Decide a proteção da branch principal (abaixo) | sem ela, um pedido de mudança pode entrar com a verificação reprovada | depende da escolha |
| 4 | Cria um **segundo** projeto no Neon, para o ensaio, em São Paulo | franquia e credenciais separadas da produção | grátis: o plano aceita [até 100 projetos](https://neon.com/docs/introduction/plans), cada um com 100 CU-horas por mês |
| 5 | Liga o segundo fator no Neon | a conta alcança o banco | não confirmado nas páginas lidas |
| 6 | Cria a conta na Vercel, **um projeto para o ensaio e outro para a produção**, e liga o segundo fator | hospedagem | plano Hobby grátis, com segundo fator [incluído](https://vercel.com/pricing), **só para [uso pessoal ou não comercial](https://vercel.com/legal/terms)** (seção 4). Para cobrar por algo: Pro, US$ 20 por mês |
| 7 | Em cada banco, cria o papel `app_service` com senha ([como](publicar.md)) | o serviço nunca usa o dono | grátis |
| 8 | Sorteia os segredos de cada ambiente com o [comando](../../infra/ambientes/README.md#segredos), anota as impressões e grava os valores no GitHub | um ambiente não abre o outro | grátis |
| 9 | Em cada projeto da Vercel: **Root Directory** `apps/web`, Git sem publicar sozinho (já está em `vercel.json`) e nenhum deploy feito à mão | o comando é o único que põe no ar; uma publicação feita por fora o faz parar | grátis |
| 10 | Cria o token da Vercel, que precisa alcançar **os dois** projetos (mesma conta ou time), e, em cada projeto, o segredo de [Protection Bypass for Automation](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation) | o token publica; o segredo abre a candidata protegida para a conferência | grátis, em todos os planos |
| 11 | Grava no GitHub, para `ENSAIO_` e `PRODUCAO_`: `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `VERCEL_AUTOMATION_BYPASS_SECRET` | o workflow os lê só no passo que publica. O `ENSAIO_BANCO_MIGRADOR_URL` é lido também antes de a produção publicar, para conferir que o ensaio não tem pendência | grátis |

Depois disso: em `infra/ambientes`, o endereço, o `projetoNaVercel` e a impressão do banco reais de cada ambiente; uma primeira publicação no ensaio, conferindo a [lista abaixo](#o-que-conferir-na-primeira-publicação); e a variável `PUBLICACAO_LIGADA=sim` no repositório. Para o domínio e o envio de e-mail, veja [E-mail](email.md).

## O que conferir na primeira publicação

Só uma conta de verdade confirma estes pontos: até aqui, a Vercel foi imitada nesta máquina. Publique no **ensaio**, confira um por um e só depois peça a primeira produção.

**Onde olhar.** No GitHub, aba **Actions**, na execução "publicar": o comando escreve cada passo, com `▶` quando começa, `✔` quando passa e `✖` quando falha. E no painel da Vercel, no projeto do ensaio.

**Se algo der errado, sempre:** não peça a produção, copie o texto do GitHub e mande para a equipe. Os ajustes no código são dela.

| # | O que olhar | O certo | Se der errado |
|---|---|---|---|
| 1 | O passo `publicar` | aparece `✔ publicar` | se disser que a resposta "não é o endereço da publicação", a Vercel respondeu de outro jeito. O site não muda |
| 2 | O mesmo passo, na primeira vez, quando as variáveis ainda não existem na Vercel | passa | se o erro falar em `vercel env add`, a Vercel não aceitou gravar uma variável nova. O site não muda |
| 3 | O passo `o que está no ar`, da **segunda** publicação em diante | `✔`, e o endereço do ensaio abre a versão da publicação anterior | se disser "Não dá para saber o que está no ar" com o site funcionando, nada foi alterado no banco nem no site. A equipe precisa rodar o [conserto](voltar.md#publicação-indeterminada) antes da próxima |
| 4 | O mesmo passo, na **primeira** publicação de todas | `✔`: a Vercel respondeu que ainda não há nada | se disser "respondeu 404", a resposta dela veio diferente da documentada. Também pede o conserto |
| 5 | Os passos `publicar`, `conferir a candidata` e `promover`; no painel, a publicação nova | o site só muda no `promover`. Antes disso a nova fica esperando (no painel, "Staged") | se o site mudar antes de `promover`, é grave: avise na hora e não use a produção |
| 6 | O passo `conferir a candidata` | `✔` | se disser que respondeu 401 ou 403, confira se o segredo de "Protection Bypass for Automation" do projeto é o mesmo gravado no GitHub, e grave de novo |
| 7 | O endereço do ensaio, no navegador | abre o aplicativo | se abrir uma página de erro da Vercel, confira no projeto se o **Root Directory** é `apps/web` |
| 8 | No painel, os arquivos da publicação, se ele mostrar | não há `node_modules`, `.next`, `.git` nem arquivo que comece com `.env` | se houver `.env`, avise na hora: os segredos precisam ser trocados |
| 9 | Qualquer passo com `✖` | a mensagem diz o passo e o que a Vercel respondeu | se não der para entender, mande o texto inteiro. Só a mensagem do segundo retorno está confirmada na documentação |
| 10 | Peça à equipe para voltar a versão duas vezes seguidas no ensaio | a primeira volta; a segunda é recusada no plano grátis. Depois da recusa, o [conserto](voltar.md#a-versão-que-você-mandou-tirar) pede que você confirme a versão pelo nome, e pode ser preciso esperar 15 minutos | se a segunda também voltar, avise: a Vercel desceu mais uma versão, coisa que o comando não faz nesta máquina |
| 11 | Quanto tempo o passo `promover` leva (está escrito ao lado do `✔`) | menos de um minuto | se passar de dois minutos ou a execução disser "indeterminada", peça o conserto. Nada vai para a produção enquanto isso |
| 12 | O passo `aprovar`; no painel, um endereço que começa com `aprovada-` | `✔`, e o endereço continua existindo depois das publicações seguintes | se o passo falhar ou o endereço sumir, a produção recusa a versão. É o lado seguro, mas trava a publicação: avise a equipe |
| 13 | Qualquer publicação que termine bem | termina sem pedir para esperar | se toda publicação disser "ainda pode terminar" ou "não deu para ler na hospedagem", a Vercel está contando o andamento da troca de outro jeito: avise |
| 14 | Peça à equipe para fazer, num projeto de teste, uma primeira publicação que falhe na última conferência | o comando tira o endereço do ar e fica liberado | se disser que "o endereço ainda responde" ou falhar em `alias remove`, a Vercel não deixa retirar o endereço de produção pelo programa: retire no painel e avise |
| 15 | Depois de uma publicação, a equipe lê o registro da última troca na Vercel (`lastAliasRequest`) | mostra o pedido assim que é aceito, com o tipo, a publicação de destino e a hora, e muda a cada pedido novo | se demorar a aparecer ou repetir os mesmos dados em dois pedidos, avise: o comando passa a esperar 15 minutos sem precisar |
| 16 | Qualquer mensagem "a Vercel respondeu … (código fora da lista conhecida)" | não aparece | anote o número e veja o painel; avise, para o código entrar na lista |
| 17 | No registro da última troca, os campos `fromDeploymentId` e `toDeploymentId`, depois de um retorno | o de origem é a publicação que saiu e o de destino, a que voltou | se vierem vazios ou trocados, o comando não anota sozinho a versão que saiu com o banco fora do ar: avise |
| 18 | O passo `aprovar` da primeira publicação | `✔`: o serviço disse qual implantação respondeu | se disser "responde outra implantação", a variável `APP_IMPLANTACAO` não chegou ao serviço: avise |

O tempo de publicar, promover e voltar na Vercel ainda não foi medido.

As chaves das conexões e a configuração do cadastro, e o que depende do dono, estão em [A primeira publicação](primeira-publicacao.md).

## Proteção da branch principal em repositório privado

- **GitHub Free não protege.** A proteção de branch em repositório privado está na lista dos planos [Pro e Team](https://docs.github.com/en/get-started/learning-about-github/githubs-plans), e os [conjuntos de regras](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets) falam em Team e Enterprise.
- **Preço do Pro:** não aparece nas páginas oficiais lidas. O [Team](https://github.com/pricing) custa US$ 4 por pessoa por mês.
- **Revisor obrigatório antes da produção** não existe em repositório privado no Free, no Pro nem no Team ([ambientes](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)). Por isso a produção é pedida à mão, com o nome escrito.
- **No Free privado também não há segredo por ambiente** (mesma página): os segredos são do repositório, e quem pode enviar código pode alcançá-los por um workflow novo. Mudança vinda de fora não os recebe.

Sem o plano pago, o que segura é o próprio comando: publicar roda a verificação e para se ela falhar. A entrada na branch principal fica na disciplina de quem envia.

## Outros limites que valem lembrar

- `schedules`, que a fila usa, está em [beta](https://vercel.com/docs/schedules). No Hobby, a menor frequência é de [15 minutos](https://vercel.com/docs/schedules/limits), com até 15 de atraso; usamos 30.
- No Hobby, o retorno vai só à [publicação imediatamente anterior](https://vercel.com/docs/instant-rollback).
- O Neon gratuito aceita [10 branches por projeto](https://neon.com/docs/introduction/plans), contando a principal. A branch temporária por mudança em análise não foi feita: depende da conta.
