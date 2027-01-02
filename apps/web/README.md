# `@app/web`

O aplicativo do navegador, em Next.js. Ele monta telas e serviços; regra de produto fica nos módulos. Hoje tem a página pública, o cadastro, a entrada, o primeiro acesso, o Painel com as tarefas de hoje, a API, a rota da fila e a vitrine de componentes em `/vitrine`.

| Onde | O quê |
|---|---|
| `app/page.tsx` | o Painel, com a primeira pintura pronta do servidor. Sem sessão, mostra a página pública |
| `app/entrar` | entrada com e-mail e senha. Com o cadastro aberto, mostra "Criar conta" |
| `app/criar-conta` | o cadastro. Fechado, responde 404 |
| `app/primeiro-acesso` | o primeiro registro, com escolha e prévia. Sem sessão, vai para `/entrar` |
| `app/privacidade`, `app/termos`, `app/contato` | textos públicos, sem conta e sem JavaScript. `/privacidade/1` e `/termos/1` guardam cada versão |
| `legal/` | os textos em versões. Rascunho se reescreve (dado pessoal novo só acrescenta a linha dele na v1); revisada, não se edita: crie a seguinte e registre o resumo em `tests/textos.test.ts` |
| `servidor/inventario.ts`, `servidor/fornecedores.ts` | o inventário de dados e quem os recebe |
| `app/aceite`, `app/api/aceite`, `app/api/sair` | o novo aceite e o cadastro que parou no meio: ver o que falta, aceitar e sair. Os formulários funcionam sem JavaScript; com ele, sair limpa a aba e avisa as outras (`telas/saida.tsx`) |
| `app/api/v1/rascunhos/chave` | `POST`: entrega à sessão web a chave do rascunho, sem cache |
| `app/api/conta` | `POST`: cria a conta e abre a sessão. Só com o cadastro aberto e a origem de `APP_ORIGEM` |
| `app/recuperar-senha`, `app/nova-senha` | pedido público de recuperação e definição da nova senha |
| `app/api/recuperar-senha`, `app/api/conferir-recuperacao`, `app/api/nova-senha`, `app/api/trocar-senha` | solicitação, conferência e ações de senha por `POST`, com origem conferida |
| `proxy.ts` | renova a validade da sessão no banco ao abrir a página |
| `app/api/entrar` | `POST`: abre a sessão e diz a conta (`data.conta`), que os pedidos com cookie levam em `x-app-account`. Só aceita a origem de `APP_ORIGEM` |
| `app/api/v1/comandos` | `POST`: toda escrita |
| `app/api/v1/consultas/[nome]` | `GET`: leituras |
| `app/api/trabalhos` | `POST`: o agendador da hospedagem, com o segredo |
| `servidor/montagem.ts` | junta módulos, banco e identidade na API e na fila de `@app/servidor`; o gatilho é o `after` do Next |
| `servidor/cadastro.ts`, `servidor/entrada.ts`, `servidor/pagina.ts` | o cadastro, a entrada e a primeira pintura, que lê a sessão e entrega à tela a conta para a qual ela é montada |
| `telas/` | o adaptador do navegador, as telas de cadastro, entrada e primeiro acesso, e a lista de blocos do Painel |
| `vercel.json` | o agendamento de reserva |

A saída está em Ajustes, em Meu perfil, e na tela do aceite. Ela troca a chave de rascunho deste navegador na mesma transação que encerra a sessão; falha na troca mantém a sessão e informa que a saída não foi concluída. O limite de tentativas chega com o MC03-04. Por isso o cadastro só abre com `APP_ORIGEM` em endereço local (`localhost`, `127.0.0.1` ou `[::1]`). Fora dele, só com `CADASTRO_ABERTO=sim` **e** quem responde pelos dados e o contato configurados (LG-03). `CADASTRO_ABERTO` com outro valor fecha. Uma função só decide: `cadastroAberto`.

## Texto novo

Com o texto já revisado, crie `legal/termos-2.ts` (ou `privacidade-2.ts`), registre em `legal/textos.ts` e o resumo em `tests/textos.test.ts`. Com `pedeNovoAceite: true`, na entrada seguinte a pessoa vai para `/aceite` e o serviço recusa o resto até aceitar.

Fora do endereço local, o cadastro só abre com `CADASTRO_ABERTO=sim`, textos sem rascunho e sem pendências de publicação, `RESPONSAVEL_PELOS_DADOS` e `CONTATO_PARA_DADOS`.

Ao revisar um texto, preencha os campos indicados em `pendenciasDePublicacao` e retire os marcadores correspondentes. O build padrão bloqueia a publicação enquanto a versão atual de um texto for rascunho ou tiver pendências. Com `COMPILACAO_DE_PROVA=1`, a verificação lista as pendências e permite concluir a compilação para ensaios. As conferências de segurança do compilado valem nos dois modos. O instalador local do Mac declara a compilação de prova junto com `SERVICO_AUTONOMO=1`.

## Sessão

- A sessão vale 30 dias desde a última renovação. Abrir uma página também renova, pelo `proxy.ts`. A renovação faz efeito só no banco.
- `HttpOnly`, `Secure`, `SameSite` e a validade são decididos só na identidade (`@app/servidor`).
- Sem o cookie da sessão, a pessoa é visitante: nem o serviço é montado, nem o banco é acordado. Com o cookie e o banco fora, a página diz que está indisponível.
- Idas ao banco por página de quem entrou: 2 no `proxy.ts` e 9 na pintura, que lê a sessão uma vez. O teste `pagina-sessao.banco.test.ts` conta.

A página com conta nasce coberta (`telas/cobertura.tsx`): tela nova com dados precisa de `PaginaComConta` em volta. Se o código da tela não iniciar em dez segundos, um aviso com recarga aparece sem expor a conta. Sessão recusada pausa a tela sem perder o que foi escrito; sair de propósito descarta. Limites: sem JavaScript o aplicativo não abre, e o texto coberto continua na memória da página. A decisão está no ADR 0026.

## Agendamento

`vercel.json` declara `/api/trabalhos` a cada 30 minutos, em `schedules`. A hospedagem manda `Authorization: Bearer <CRON_SECRET>`. No plano gratuito, o [limite](https://vercel.com/docs/schedules/limits) é de uma vez a cada 15 minutos, com até 15 de atraso; `schedules` está em beta. O formato antigo, `crons`, aceita [só uma vez por dia](https://vercel.com/docs/schedules) no gratuito e não serve. Nada foi publicado: confira de novo na publicação.

## Origem de rede para limites de abuso

`CABECALHO_DE_REDE` identifica o único cabeçalho fornecido por um proxy confiável. O valor previsto é `x-forwarded-for` quando a hospedagem for a primeira fronteira e sobrescrever valores externos. Antes da abertura, OP-01 precisa conferir no serviço publicado, enviando um valor forjado. Essa verificação ainda não foi feita. Quando a proteção estiver concluída, sem a configuração o cadastro fora da máquina ficará fechado, e a origem desconhecida seguirá o limite geral ([ADR 0066](../../docs/adr/0066-origem-e-limites-de-abuso.md)).
`regions` põe as funções em São Paulo (`gru1`), junto do banco; o plano gratuito aceita [uma região](https://vercel.com/docs/functions/configuring-functions/region). `git.deploymentEnabled` desligado impede a publicação automática a cada envio: quem publica é o comando de [docs/operacao](../../docs/operacao/publicar.md), depois de conferir.

`/api/saude` diz a versão no ar sem tocar no banco. `/api/saude/banco` consulta o banco e exige `SAUDE_SEGREDO`.

## Ambiente

| Variável | Conteúdo |
|---|---|
| `BANCO_SERVICO_URL` | endereço do banco com o papel `app_service` |
| `APP_ORIGEM` | endereço público, a única origem que pode escrever; dele sai o endereço canônico da página pública |
| `CADASTRO_ABERTO` | opcional: `sim` abre o cadastro fora de casa, se houver responsável e contato; outro valor fecha |
| `CADASTRO_PAUSADO` | opcional: `sim` pausa a criação de contas e mantém a entrada disponível |
| `RESPONSAVEL_PELOS_DADOS`, `CONTATO_PARA_DADOS` | quem responde e o e-mail ou endereço `https` de contato. Sem os dois, as páginas dizem que serão definidos |
| `SESSAO_SEGREDO` | segredo das sessões, com 32 caracteres ou mais |
| `RECIBO_CHAVE` | chave dos recibos e, com rótulo separado, do desafio simulado |
| `CADASTRO_SO_PARA` | opcional: resumo do único e-mail que pode criar conta; os outros recebem a resposta de cadastro fechado |
| `CONEXOES_CHAVES` | chaves que cifram o que as conexões guardam. Sem elas não há o que conectar |
| `ABUSO_LIMITES_ATIVOS` | opcional: `sim` ativa os limites já implementados; desligado por padrão até as provas e a revisão |
| `TETO_CADASTROS_24H` | opcional: teto global de contas novas em 24 horas; zero, o padrão, desliga |
| `LIMITE_CADASTRO_REDE_HORA` | opcional: tentativas sem desafio por rede e hora; padrão 10 |
| `LIMITE_CADASTRO_GERAL_HORA` | opcional: tentativas sem desafio em todo o serviço por hora; padrão 1000 |
| `LIMITE_RECUPERACAO_REDE_HORA` | opcional: pedidos de recuperação sem desafio por rede e hora; padrão 10 |
| `LIMITE_RECUPERACAO_GERAL_HORA` | opcional: pedidos de recuperação sem desafio por hora no serviço; padrão 1000 |
| `LIMITE_SENHA_TENTATIVAS` | opcional: tentativas incorretas por conta e rede ou por credencial em quinze minutos; padrão 10 |
| `LIMITE_SENHA_AGREGADO` | opcional: erros por conta somados em todas as redes antes do desafio; padrão 10 |
| `LIMITE_SENHA_GERAL_HORA` | opcional: entradas sem origem conhecida por hora antes do desafio; padrão 1000 |
| `LIMITE_CODIGO_CONFIRMACAO` | opcional: tentativas de código por conta em quinze minutos; padrão 5 |
| `LIMITE_TROCAS_SENHA` | opcional: trocas de senha autenticadas por conta em quinze minutos; padrão 3 |
| `LIMITE_CONTA_NOVA_DIAS` | opcional: período da proteção de conta nova; padrão 7 dias |
| `LIMITE_CONTA_NOVA_GRAVACOES_DIA` | opcional: gravações por dia UTC para conta nova; padrão 1000 |
| `LIMITE_CONTA_NOVA_ARQUIVOS_BYTES` | opcional: bytes em arquivos e reservas para conta nova; padrão 20000000 |
| `DESAFIO_SIMULADO` | opcional: `sim` liga o simulador sintético para provas; ele não protege produção |
| `EMAIL_REMETENTE` | opcional sem provedor: quem envia os e-mails da conta. Vazio ou inválido desliga só o e-mail |
| `EMAIL_SEGREDO` | `1:` e 32 caracteres ou mais: a cifra da fila de e-mail. Exigido só com envio de verdade ([E-mail](../../docs/operacao/email.md)) |
| `BUSCA_DE_CAPAS` | opcional: `ligada` liga a busca de capas na Open Library ([ADR 0147](../../docs/adr/0147-capas-e-leitura-em-andamento.md)), com `OPEN_LIBRARY_CONTATO`. Só depois da versão 3 da política de privacidade |
| `OPEN_LIBRARY_CONTATO` | opcional: o e-mail que a Open Library pede no cabeçalho dos pedidos. Sem ele, a busca fica desligada |
| `ARQUIVOS_SIMULADOS` | só no computador, com endereço e banco desta máquina: `1` liga o armazenamento de mentira, para o roteiro de navegador. A compilação de produção recusa a variável |
| `EMAIL_SIMULADO` | só no computador, com endereço e banco desta máquina: `1` liga o e-mail de faz de conta, para o roteiro provar recuperação e confirmação. A compilação de produção recusa a variável |
| `USO_LOCAL` | o [ambiente de uso](../../infra/uso/README.md): arquivos, e-mail e serviços simulados e o Cofre aberto, com a mesma trava e a mesma recusa |
| `CRON_SECRET` | segredo do agendador, com 16 caracteres ou mais. Sem ele, `/api/trabalhos` se recusa |
| `EXCLUSOES_ARQUIVO` | só no computador, para testar a exclusão de conta inteira: o arquivo onde cada exclusão é anotada. Com endereço que não é local, o serviço se recusa a subir. Sem ele, "Excluir minha conta" não aparece, o pedido é recusado e o caminho é o contato |

A compilação não precisa de nenhuma. Sem elas, o primeiro pedido à API falha.

- `pnpm --filter @app/web dev` abre em desenvolvimento.
- **Só neste computador.** `dev`, `start` e os roteiros escutam em endereço local. Ameaça: sem `-H`, o `next` escuta em todas as interfaces, e quem está na mesma rede chega ao serviço, com o cadastro aberto. Limite: `next` aceita um endereço só, e `localhost` aqui é `::1` (os navegadores tentam também `127.0.0.1`). Quem publicar em outra máquina diz o endereço: `pnpm --filter @app/web start -H 0.0.0.0`.
- `pnpm --filter @app/web build` compila.
- `/conheca` é a página pública, e a raiz sem sessão mostra a mesma; o endereço canônico das duas é a raiz. Com o cadastro aberto, "Criar conta" é o botão principal e "Entrar" o segundo. As imagens dela saem da casca em memória com os dados fictícios de `telas/conheca/demonstracao.ts`: `pnpm --filter @app/web conheca:imagens`, sempre que a tela do produto mudar. O roteiro da página é `pnpm --filter @app/web conheca:testar`, pela fila da máquina: compila para produção, confere a página e mede o carregamento com rede limitada.
- Cada cópia do repositório tem as suas portas nos roteiros (roteiro, vitrine e página), tiradas do caminho da pasta por `@app/testes/portas`, sem configurar. Porta ocupada por outro programa interrompe com aviso; nada é encerrado.
- `pnpm --filter @app/web roteiro` roda o roteiro de navegador nas duas cascas: o Next com banco local e um pacote em Vite com dados em memória (`roteiro/`). Antes, `roteiro:compilar`. Ele sobe o contêiner desta cópia, cria uma base própria e apaga no fim.
- Mesmo com `--project memoria`, use `roteiro`: a configuração também inicia o Next, que precisa do banco local.
- `apps/web/tests/privadas.banco.test.ts` descobre sozinho as páginas, rotas e consultas e exige sessão de todas. Endereço público novo entra na lista dele.
- `MEDIR_CADASTRO=1 pnpm vitest run apps/web/tests/cadastro-tempo.banco.test.ts` mede o tempo do e-mail novo e do e-mail em uso.
- `apps/web/tests/isolamento.banco.test.ts` é a suíte de isolamento entre as contas A e B: entidade nova entra com uma linha.

- `pnpm --filter @app/web legal:testar`, depois de `build`, confere as páginas legais e grava as capturas em `test-results/capturas-lg-03`.
- `pnpm --filter @app/web vitrine` abre a entrada Vite em `/vitrine.html`.
- Após `pnpm --filter @app/web vitrine:next:build` e `pnpm --filter @app/web vitrine:build`, `pnpm --filter @app/web vitrine:testar` exercita as duas compilações com um navegador e um trabalhador.
- `pnpm --filter @app/web autorizacao:testar` confere, no Chromium e no WebKit, que o retorno do aceite OAuth chega ao cliente. Usa o Postgres desta cópia e não compila o Next.

## Cabeçalhos de segurança

`proxy.ts` põe em toda página a política de `servidor/cabecalhos.ts`, com um número sorteado
por pedido, e mais `x-content-type-options`, `referrer-policy: same-origin`,
`permissions-policy` e, só publicado em `https`, `strict-transport-security`.

- **Ameaça:** um texto de fora virar código na tela de quem tem conta, e a tela ser posta dentro
  da de outro site para colher cliques.
- **Script:** só com o número do pedido e o que um script com número carregar. Em
  desenvolvimento entra `unsafe-eval`, que o React usa para montar as pilhas de erro.
- **Estilo:** folhas da própria origem e `<style>` com o número. Fica aberto o atributo
  `style=""` (`style-src-attr 'unsafe-inline'`), que o React pinta no servidor nas medidas do
  Painel e da Biblioteca. Atributo não roda código; quem conseguisse injetar HTML poderia mudar
  a aparência, e com a política não há como carregar nada de fora a partir dele. Em
  desenvolvimento o estilo embutido fica liberado, para o Next.
- **Fornecedores:** um endereço novo entra em `enderecos`, na lista de fornecedores, e a
  política passa a liberá-lo para imagem e conexão. O armazenamento de arquivos publicado
  entra assim; sem isso o navegador barra o envio. Em casa, o armazenamento simulado escuta em
  porta sorteada de `127.0.0.1`, liberada só ali.
- **Página nova:** nada a fazer. A raiz (`app/layout.tsx`) faz toda página ser pintada a
  cada pedido; uma pronta desde a compilação sairia sem o número e teria os scripts barrados.
- **Fora daqui:** `/api` e `/oauth` mandam os próprios cabeçalhos; os arquivos de `_next/static`
  saem sem nenhum.
- **App de Mac:** a política do pacote (`Pacote.swift`) é mais fechada: não fala com a rede,
  não envia formulário e não usa número, porque nada é pintado no servidor.

## Lista de fornecedores

Endereço externo liberado na política de conteúdo sem fornecedor em `servidor/fornecedores.ts` derruba a suíte, em duas camadas: a leitura do código (`tests/fornecedores.test.ts`) e o cabeçalho de verdade das páginas e das telas de autorização (`roteiro/politica.spec.ts`, `e2e-autorizacao/politica.spec.ts`). Limites: o código não mostra endereço montado em execução; numa diretiva desconhecida, o endereço é reconhecido pelo formato; e o cabeçalho só é conferido nas rotas que os dois testes visitam. Hoje as páginas não mandam política nenhuma, e só as telas de autorização mandam. No cabeçalho, o retorno do aplicativo da pessoa só passa escrito como a origem inteira daquele pedido; no código, o que aponta para o computador local não conta.

As capturas do percurso web usam `playwright.capturas-web.config.ts`: a configuração geral executa WebKit na casca em memória, enquanto essas capturas precisam do Next real nos dois motores.

O primeiro acesso oferece tarefa, leitura, conta a pagar, nota e hábito; cada envio reutiliza seus identificadores se a resposta se perder. O navegador não guarda o texto do formulário para essa retomada.
