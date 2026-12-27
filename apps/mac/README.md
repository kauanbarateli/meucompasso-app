# `@app/mac`

O aplicativo de Mac: uma janela WebKit com as mesmas telas do navegador, instaladas junto, e a ponte para o que é nativo. Regra de produto fica nos módulos; o app não a repete.

| Onde | O quê |
|---|---|
| `identidade.json` | identificador, nome do arquivo, esquema de links, pasta de dados, nome no Chaveiro e versões |
| `Packages/ShellKit` | regras puras: a ponte ([`ponte-mac/v1`](../../contracts/ponte-mac/v1/README.md)), a política de navegação e o que o pacote entrega |
| `Packages/DadosLocais` | o cliente da API pela rede nativa. A cópia local (MC02-03) entra aqui |
| `App/Sources/Casca` | janela, menus, WebKit e o ensaio |
| `pacote/` | o que é instalado com o app: a casca do Mac em TypeScript, o registro das telas e a vitrine. Tela nova entra em `painel.ts`, aqui e na casca web |
| `roteiro/` | o mesmo pacote com a ponte simulada, para o roteiro de navegador |
| `scripts/` | montar, ensaiar, instalar, abrir, ver a situação e remover |

## Comandos

Todos são pesados e passam pela fila de comandos pesados desta máquina. Precisam do Xcode; os scripts usam `DEVELOPER_DIR` sem mudar o ajuste do sistema.

| Comando | Faz |
|---|---|
| `swift test --package-path apps/mac --scratch-path dist/mac/swift` | testes do Swift, com os exemplos do contrato e um WebKit de verdade |
| `pnpm vitest run apps/mac` | o pacote não leva código de servidor nem segredo |
| `pnpm --filter @app/mac roteiro` | o roteiro de `@app/web` contra o pacote do Mac, no Chromium e no WebKit, menos o caso que supõe a tela sem cobertura, e os casos só do Mac |
| `bash apps/mac/scripts/ensaiar.sh compilar`, depois `rodar` | o app de ensaio com janela; capturas em `dist/mac/provas` |
| `bash apps/mac/scripts/instalar.sh` | instala ou atualiza o app de teste em `~/Applications` e deixa o serviço local no ar |
| `bash apps/mac/scripts/abrir.sh` | liga o banco e o serviço, se preciso, e abre o app |
| `bash apps/mac/scripts/situacao.sh` | diz o que está instalado e no ar, sem mudar nada |
| `bash apps/mac/scripts/remover.sh` | tira o app e o serviço; banco, tarefas e cópias ficam |
| `bash apps/mac/scripts/remover.sh --apagar-dados` | apaga também o banco, as cópias e os dados, depois de mostrar o que vai sumir e pedir confirmação |
| `ENSAIO_DA_INSTALACAO=1 pnpm vitest run --project unidade apps/mac/tests/instalacao-real` | instala, atualiza, provoca falhas, apaga o contêiner, instala duas lado a lado e remove, em pastas temporárias e nas portas 3227, 3228, 3237 e 3238 |
| `ENSAIO_DA_ATUALIZACAO=<pasta temporária> pnpm vitest run --project unidade apps/mac/tests/atualizacao-real -t "etapa 1:"` | uma das 19 etapas do ensaio de atualização, com migração quebrada, migração que derruba as versões, erro de compilação, Ctrl-C, cortes sem aviso, porta real que não sobe e volta pela cópia do banco, nas portas 3247 e 3248 |

Atualizar, abrir ou remover uma instalação a partir de uma cópia pede as dependências nela: num clone novo, rode `pnpm install` antes (os três scripts conferem e dizem). Numa cópia que só andou de versão, o próprio pnpm instala o que faltar antes de compilar.

**Num Mac com o app instalado**, `instalar.sh` e `remover.sh` sem variáveis agem sobre ele. Os ensaios usam sempre destino, dados e portas próprios, e o ensaio com janela usa a porta 3257.

Os dois ensaios de instalação só rodam quando pedidos. Cada etapa (`-t "etapa N:"`) cabe em uma vez na fila; o estado fica no disco e a última remove tudo.

O app de teste entra sozinho com uma conta sintética. A entrada de verdade é de MC02-02: sem conta de teste, o app diz que a entrada ainda não está disponível.

## App de teste

Toda compilação com conta sintética que não é de ensaio sai como **app de teste**: identificador terminado em `.teste`, "(teste)" no nome e arquivo próprio. Ele não divide pasta, dados nem preferências com o app de verdade.

- **Recibo.** `instalar.sh` grava, na pasta de dados (`~/Library/Application Support/organizacao-pessoal-teste`), um valor aleatório, o caminho do app, o processo do serviço e o banco; o mesmo valor vai dentro do app. Atualizar, abrir e remover só agem quando os dois batem. Senão, param, dizem por quê e não tocam em nada.
- **Serviço.** O processo entra no recibo assim que nasce, e só é encerrado se o início ainda for o anotado e o comando, ou a pasta em que ele roda, também.
- **Banco.** É só dele, com projeto, contêiner, porta (3218) e volume próprios, marcados com a pasta de dados. `pnpm verificar`, `banco:recriar` e `banco:apagar` não o alcançam.
- **Identificador por destino.** Em `~/Applications` é o terminado em `.teste`. Em qualquer outro `DESTINO` ele leva um resumo do caminho, e cada lugar tem os seus dados. `remover.sh` não apaga dados que outro app instalado use.
- **Uma operação por vez.** `instalar.sh`, `abrir.sh` e `remover.sh` usam a mesma trava, com o número e o início do processo, ao lado da pasta de dados. Se o dono morreu, ela é de quem chegar.
- **Só a execução da vez apaga ou renomeia o banco.** Cada uma se anota no próprio Postgres antes de mexer nele. Uma restauração que um corte deixou viva é recusada quando volta a andar.
- **`abrir.sh` entra e lê pelo serviço** antes de abrir o app. Se ele responder erro, religa; se continuar, diz e sai com erro.
- **Atualizar** mantém as tarefas. Com o serviço anterior no ar, só compila. Depois, nesta ordem: para o anterior, copia o banco, aplica as migrações que faltam, prova a versão nova já no banco migrado (numa cópia descartável, por uma porta de prova, lendo e gravando), troca o app, fecha o recibo e **só então** liga o serviço na porta de verdade.
- **Falha antes do recibo** desfaz: o app e o serviço voltam à mesma versão, a mensagem diz o que falhou e o erro completo fica em `falha.log`, na pasta de dados. Antes de dizer que nada se perdeu, o script sobe a versão anterior sobre uma cópia descartável do banco e lê e grava por ela. Se o banco já migrado a derrubar, ele volta à cópia feita antes de migrar; a porta de verdade estava fechada desde antes dela. Se nem isso der certo, a mensagem diz e mostra o comando.
- **Depois do recibo não há volta.** Se o serviço não subir na porta, a instalação está inteira na versão nova, e a mensagem diz o motivo e manda rodar `abrir.sh`. Nada é restaurado depois que alguém pôde gravar.
- **Atualização cortada sem aviso** (Mac desligado, processo morto). Antes de a migração começar, a próxima execução de `instalar.sh`, `abrir.sh` ou `remover.sh` traz de volta a versão anterior. Depois, `abrir.sh` não liga nada e sai com erro: quem termina é o `instalar.sh`, com a mesma cópia, cujo caminho está no diário da troca (`troca.plist`).
- **Sessão própria.** O serviço não é derrubado por Ctrl-C nem pelo fechamento do Terminal. A telemetria do Next fica desligada, na compilação e no serviço.
- **Encerrar o serviço** não espera para sempre: `TERM`, até dez segundos, e `KILL` só se ainda for o mesmo processo.
- **Cópia mais antiga** do repositório, que não conhece uma migração já aplicada, é recusada antes de mudar qualquer coisa.
- **Depois de reiniciar o Mac** nada sobe sozinho: abra o Docker e rode `abrir.sh`.
- **O serviço instalado não depende do repositório.** Ele roda de `versoes/`, na pasta de dados, onde ficam a versão atual e a anterior. Mudar, compilar ou apagar a cópia não o derruba. Para abrir depois de reiniciar, `abrir.sh` de qualquer cópia serve.

`DESTINO` e `DADOS` trocam as duas pastas; `PORTA` e `PORTA_DO_BANCO`, as portas.

### Voltar à cópia do banco

Quando há migração a aplicar, `instalar.sh` guarda antes uma cópia em `copias/`, na pasta de dados. Nenhuma sai enquanto a atualização não termina bem, e repetir a tentativa sobre o mesmo banco não cria outra; atualizado, ficam as duas últimas. Para voltar a uma delas, feche o app, encerre o serviço que `situacao.sh` mostrar (`kill <processo>`) e rode, com o `<projeto>` que está em `recibo.plist`:

```sh
docker exec -i <projeto>-banco-1 pg_restore -U postgres --clean --if-exists --create --exit-on-error -d postgres < "<pasta de dados>/copias/<arquivo>.dump"
```

O comando vale também se o banco `app` não existir mais. Depois rode `instalar.sh` de uma cópia com a migração corrigida. O que foi escrito depois da cópia se perde.

### Quando algo sumiu ou foi cortado

- **App apagado à mão:** `instalar.sh` o repõe, com os mesmos dados. `remover.sh` só age com o app no lugar.
- **Depois de `remover.sh`:** `instalar.sh` traz as mesmas tarefas; `remover.sh --apagar-dados` apaga o que ficou. Os dados locais do app, no contêiner do macOS, só o próprio app consegue apagar: sem ele, ficam.
- **Restauração cortada no meio** (sobrou só o banco `app_volta`): a próxima execução termina a troca do nome.
- **Contêiner do banco apagado, volume no lugar:** `abrir.sh` e `instalar.sh` recriam o contêiner sobre o volume.
- **Apagar sem terminal:** `--apagar-dados` não apaga, salvo com `--sem-perguntar`, que os ensaios usam.
- **Primeira instalação cortada** (Mac desligado, processo morto): `instalar.sh` desfaz o resto dela e recomeça.

## Identificadores

São neutros, sem o nome do produto, e **não mudam depois da primeira instalação de verdade**: trocar o identificador separa a pessoa dos dados e das entradas do Chaveiro. O nome que se vê na janela, nos menus e no Finder vem de `produto.json` na compilação. O arquivo continua `OrganizacaoPessoal.app` (ou `-teste`). O nome de `produto.json` é o nome em português do pacote (`pt-BR.lproj`); o padrão continua o do arquivo, porque, sendo outro, o macOS deixa de usar o traduzido.

## Segurança

- O app roda isolado pelo macOS (App Sandbox), com a permissão de cliente de rede e mais nenhuma, e com o ambiente endurecido.
- A página só carrega o que veio no pacote, por `pacote://app/`, sem rede própria (`connect-src 'none'`). O endereço de uma tela, como `pacote://app/tarefas`, recebe a mesma página.
- A ponte atende só o quadro principal dessa origem, com lista fechada de mensagens, campos, tipos e tamanho. O registro guarda só a classe da recusa.
- Link de fora abre no navegador do sistema. Não há segunda janela.
- O dia e os prazos das telas saem do relógio do serviço, como no navegador, e não do relógio do Mac.
- Quem fala com o serviço é o Swift. A sessão fica só na memória; nada vai ao Chaveiro ainda.
- Todo pedido com cookie leva a conta da tela em `x-app-account`. Se a sessão passar a ser de outra conta, nada da tela vai para ela.
- Sessão recusada cobre a tela sem descartar o que está escrito, e, coberta, a janela aberta não fecha com Voltar nem Esc: a mesma conta a devolve em "Tentar de novo", e "Sair desta página" recarrega do começo. O Swift entra de novo sozinho; a página só vê a recusa quando a conta é outra ou a entrada falha. A entrada de verdade é de MC02-02.
- O app não tem tela de aceite dos textos. Ao atualizar, a conta sintética do app de teste aceita o que a versão nova pede, como na semente; para conta de verdade, a tela é de MC02-02.

## Sem internet

O app abre igual, porque as telas estão no pacote. A casca mostra o aviso "Sem internet" quando um pedido não alcança o serviço, e tira quando um pedido dá certo. O que já estava na tela continua.

## Assinatura

Hoje a assinatura é local (`codesign --sign -`), sem conta da Apple: serve para este Mac. Em outro, o macOS recusa abrir o app baixado. O requisito é só o identificador, para uma versão nova ser o mesmo app.

Quando houver equipe na Apple:

1. assinar com o certificado `Developer ID Application` e tirar o requisito escrito à mão, que passa a citar a equipe;
2. enviar para notarização (`notarytool`) e grampear o resultado (`stapler`);
3. declarar o grupo de acesso ao Chaveiro, que exige a equipe (MC02-02);
4. conferir a troca de uma instalação local por uma assinada, que não foi medida.

## Limites

- Só Apple Silicon (`arm64`).
- O mínimo declarado é o macOS 13.3, e o app **só foi medido no macOS 27**.
- Sem ícone: `produto.json` não tem um.
- Resposta acima de 1 MB é recusada como grande demais.
- Aberto sem rede, o app só envia depois de o serviço responder uma vez.
- Um `KILL` no `instalar.sh` não mata o que ele tinha mandado rodar (compilação, migração, `pg_restore`), e esses não seguram a trava. Rodar de novo com um deles ainda no ar não foi medido.
