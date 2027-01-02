# A primeira publicação

Banco de produção: criado no Neon em 28/12/2026, com as 188 migrações. Nada mais foi publicado, e nenhum passo abaixo foi rodado em conta de verdade.

## O que depende do dono

1. Uma conta gratuita na Vercel, com segundo fator.
2. Um *token* dela, criado em **Account Settings → Tokens**.
3. O nome de quem responde pelos dados, um e-mail de contato e o e-mail com que vai criar a própria conta.
4. A política de privacidade e os termos: aprovados. Mudar o texto pede versão nova.

## O resto é um comando

Quem opera roda, do computador de desenvolvimento, `publicar-de-verdade` (fica fora do repositório), primeiro com `--so-conferir`. Antes de criar ou guardar qualquer coisa, ele confere o token e os endereços do Neon, mostra a conta e o time da Vercel, o plano, os projetos, o commit e o e-mail do dono, e só segue com `sim` digitado. Depois:

1. cria os dois projetos na Vercel, com `apps/web` como raiz, sem Git ligado, e liga a proteção nos dois: no painel, **Vercel Authentication** → **(Legacy) Standard Protection**. Ela protege as prévias e os endereços de cada implantação e deixa o domínio de produção aberto;
2. cria a regra de limite do firewall nos dois (abaixo);
3. troca a senha de `neondb_owner` na *branch* `ensaio`, que nasceu com a da produção, e põe senha em `app_migrator` e `app_service` nas duas;
4. sorteia os segredos e guarda tudo no Chaveiro do Mac; rodar de novo reaproveita;
5. anota endereços, projetos e impressões em `infra/ambientes`, em um commit. Enquanto o repositório for público, esse commit fica só na cópia limpa de onde se publica, fora das levas;
6. publica no ensaio, confere o limite de tentativas lá (11 pedidos seguidos dão 429; em `/api/%65ntrar`, 429 ou 404, que é não chegar à senha), com pedidos comuns, sem o desvio da proteção, e só então publica a produção.

No ensaio o agendador fica desligado (`AGENDADOR=desligado`): cada visita acordaria o banco, na cota de horas que é da produção. A limpeza diária, por isso, não roda lá.

**Nunca use "Reset from parent" na `ensaio`** (painel ou `neon branches reset`): ela voltaria a ser cópia da produção, com os dados e as senhas de lá.

**O token** da Vercel tem validade curta e é revogado no fim; na rodada seguinte, `--trocar VERCEL_TOKEN`. Só se cola quando a pergunta aparece.

**Só o dono cria conta.** A produção sobe com o cadastro aberto e `CADASTRO_SO_PARA`, um resumo com chave do e-mail dele: qualquer outro recebe a resposta de cadastro fechado. No ensaio o cadastro fica fechado. Criada a conta, rode com `--fechar-cadastro`: ele grava o fechamento, que vale nas rodadas seguintes, e publica. Só depois disso se revoga o token. A variável `CADASTRO_SO_PARA` continua na Vercel até alguém a apagar no painel.

**Limite de tentativas.** Uma regra no firewall da Vercel, por endereço de rede: passando de 10 pedidos em um minuto, somados, em `/api/entrar`, `/api/aplicativo/entrar`, `/oauth/entrada`, `/api/conta` e `/api/aplicativo/criar-conta`, a resposta é 429. O plano gratuito aceita [uma regra de limite](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting). Os contadores são por região. A soma entre os cinco caminhos não está dita na documentação e não foi medida.

Se a Vercel recusar a criação pela API, o comando para, e a regra é feita à mão em cada um dos dois projetos (depois, rodar o comando de novo, que a confere):

1. **Firewall**, na barra lateral do projeto → **Configure** → **+ New Rule**; nome `limite-de-senha`.
2. **If**: *Request Path* *Equals* `/api/entrar`; para cada um dos outros quatro caminhos, **OR** e a mesma condição.
3. **Then**: **Rate Limit** (**Continue** no aviso de preço); *Fixed Window*; **Time Window** 60 s; **Request Limit** 10; chave *IP*; ação *Too Many Requests (429)*.
4. **Save Rule** → **Review Changes** → **Publish**.

**Guarde o Chaveiro.** `CONEXOES_CHAVES` perdida, as chaves do ClickUp gravadas não abrem mais. Por isso o comando para, sem mudar nada, se um segredo, o projeto, o endereço ou o banco já publicados fossem mudar.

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
| Capas de livros | sem `BUSCA_DE_CAPAS=ligada` | não há busca; os livros usam a capa ilustrada |
| Excluir a conta pela tela | sem registro das exclusões fora do banco | recusa, e manda pedir pelo contato |

No app do Mac, a recusa de "Esqueci a senha" aparece ao enviar.

## Antes de abrir para mais gente

`ABUSO_LIMITES_ATIVOS` continua recusado na produção enquanto não houver um desafio de verdade ([ADR 0066](../adr/0066-origem-e-limites-de-abuso.md)). A regra do firewall segura a força bruta de um endereço; não segura quem troca de endereço. Abrir o cadastro para outras pessoas pede os limites do serviço.

## Antes de mudar os textos

A política descreve o serviço como sobe hoje. Ligar e-mail, Google, arquivos, inteligência artificial, busca de capas, Cofre ou cópia de segurança pede texto novo antes. Os fornecedores estão em `apps/web/servidor/fornecedores.ts`, e a fonte de cada país, abaixo.

### Onde cada fornecedor processa

Lido em 28/12/2026, para `apps/web/servidor/fornecedores.ts`.

| Fornecedor | O que a página diz | Fonte |
|---|---|---|
| Vercel | as funções rodam na região escolhida, `gru1`; "Primary processing facilities are in the United States" (o contrato cita Pro e Enterprise) | [regiões](https://vercel.com/docs/regions), [contrato de dados](https://vercel.com/legal/dpa), [privacidade](https://vercel.com/legal/privacy-policy) |
| Neon | usa a AWS, na região escolhida ao criar o banco; não diz de onde o suporte acessa | [conformidade](https://neon.com/docs/security/compliance) |
| Google | "We maintain servers around the world" | [transferências](https://policies.google.com/privacy/frameworks) |
| ClickUp | "Stored at and processed [...] including, but not limited to the United States" | [privacidade](https://clickup.com/terms/privacy) |
