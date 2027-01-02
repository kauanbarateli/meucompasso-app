# `@app/mac`

O aplicativo de Mac: uma janela WebKit com as mesmas telas do navegador, instaladas junto, e a ponte para o que é nativo. Regra de produto fica nos módulos; o app não a repete.

| Onde | O quê |
|---|---|
| `identidade.json` | identificador, nome do arquivo, esquema de links, pasta de dados, nome no Chaveiro e versões |
| `Packages/ShellKit` | regras puras: a ponte ([`ponte-mac/v1`](../../contracts/ponte-mac/v1/README.md)), a política de navegação e o que o pacote entrega |
| `Packages/DadosLocais` | o cliente da API pela rede nativa e a cópia local cifrada por titular |
| `App/Sources/Casca` | janela, menus, WebKit e o ensaio |
| `pacote/` | o que é instalado com o app: a casca do Mac em TypeScript, o registro das telas e a vitrine. Tela nova entra em `painel.tsx` e no registro da casca web |
| `roteiro/` | o mesmo pacote com a ponte simulada, para o roteiro de navegador |
| `scripts/` | montar, ensaiar, instalar, abrir, ver a situação e remover |

## Requisitos

**macOS 13.3 ou mais novo, em Mac com chip Apple (M1 ou posterior).** É a versão candidata do [PR-01](../../docs/provas/PR-01/relatorio.md), ainda **não comprovada num Mac com esse sistema**: o [roteiro do MC29-01](../../docs/provas/MC29-01/roteiro.md) é o que a comprova ou a sobe. O número vive em `identidade.json` e `Package.swift`, vai no app (`LSMinimumSystemVersion` e a janela "Sobre") e, quando houver download, na página pública.

Abaixo do mínimo, o macOS recusa abrir o app e diz a versão pedida; a imagem de disco traz o requisito em `Requisitos.txt`, e `instalar.sh` para antes de tocar em qualquer coisa, dizendo o motivo.

O Safari 16.4 do macOS 13.3 não tem tudo o que a interface usa: `pacote/compatibilidade.ts` completa o que falta, antes de o resto carregar. Só o que o app usa hoje foi procurado, por leitura do código.

## Sincronização passiva

Com o app aberto e sem mudanças, a próxima sincronização fica em uma janela comum por hora, com deslocamento aleatório estável de até três minutos guardado nas preferências da instalação, não na conta. O atraso nunca passa de uma hora; abertura, ação, foco e reconexão continuam pedindo uma rodada imediatamente. O relógio usa a correção da última resposta do serviço. A contagem simulada e seus limites estão no [ADR 0084](../../docs/adr/0084-consumo-e-cotas.md).

## Envio e conflitos

Com alguma coisa a dizer, o menu mostra acima da conta um indicador: sem internet, esperando, enviando ou precisa de você. Em dia, não mostra nada. A janela que ele abre traz a última atualização, quantas mudanças esperam, a próxima tentativa e "Tentar agora".

Campo mudado nos dois lados mostra os dois valores, e a escolha vira um comando novo. Dia e hora são escolhidos juntos. Tarefa excluída em outro lugar não volta sozinha: o que foi escrito neste Mac fica como rascunho, para criar de novo ou descartar. `pacote/envio.ts` é a lógica; `pacote/indicador-do-envio.tsx` é a tela. Na cópia conferida, Lista, detalhe e Quadro usam a fila para criar, editar, mudar situação, mover e excluir. Uma exclusão ainda não enviada e sem dependentes pode ser desfeita.

## Ícone

O desenho é o que `produto.json` aponta em `brand.icon`, em `apps/web/public`: o símbolo da assinatura na grade do macOS. Depois de mudá-lo, `node apps/mac/scripts/desenhar-icone.ts` gera de novo os PNG, e um teste acusa quando um deles ficou para trás. `construir.sh` monta o `.icns` a partir do PNG; o app de ensaio e o de teste levam a placa clara (`icone-de-teste.png`). O macOS redesenha o ícone conforme o estilo de ícones escolhido em Ajustes.

## Comandos

Todos são pesados e passam pela fila de comandos pesados desta máquina. Precisam do Xcode; os scripts usam `DEVELOPER_DIR` sem mudar o ajuste do sistema.

| Comando | Faz |
|---|---|
| `swift test --package-path apps/mac --scratch-path dist/mac/swift` | testes do Swift, com os exemplos do contrato e um WebKit de verdade |
| `pnpm vitest run apps/mac` | o pacote não leva código de servidor nem segredo |
| `pnpm --filter @app/mac roteiro` | o roteiro de `@app/web` contra o pacote do Mac, no Chromium e no WebKit, menos o caso que supõe a tela sem cobertura, e os casos só do Mac |
| `bash apps/mac/scripts/ensaiar.sh compilar`, depois `rodar` | o app de ensaio com janela; capturas em `dist/mac/provas` |
| `bash apps/mac/scripts/ensaiar-atualizacao.sh` | duas versões do app de ensaio, o pacote, a lista com chave descartável e a conferência pelo volume montado, com assinatura local |
| `bash apps/mac/scripts/medir-primeira-tela.sh` | a primeira tela com 10.000 tarefas guardadas e o serviço fora do ar, dez aberturas do app de ensaio contra o serviço de mentira, na porta 3267; resultado em `dist/mac/provas/primeira-tela.json` |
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

## Janela

A janela tem mínimo de 900 × 600 pontos, lembra o tamanho e a posição e volta para um monitor presente ao reabrir. Os controles e a tela cheia são do macOS. O conteúdo e a barra lateral têm fundo sólido. No macOS 26 ou posterior, **Visualizar → Transparência da janela** alterna o vidro nativo do título e a transparência da página. Reduzir transparência ou Aumentar contraste deixam a janela sólida na hora, e o menu explica a restrição. Reduzir movimento desativa as animações configuráveis da janela. A escolha da transparência fica neste aparelho. O tema segue o sistema até a página informar Claro ou Grafite pela ponte.

A prova de janela roda com `MC02_07_ENSAIO` na pasta de um app de ensaio isolado, `MC02_07_CAPTURAS` na pasta de saída e `MC02_07_MEDIDOR` no executável compilado a partir de `tests/medir-contraste.swift`. Rode `pnpm exec vitest run --project unidade --maxWorkers 1 apps/mac/tests/contraste-da-janela.test.ts` na fila de tela. O ensaio usa uma janela de fundo sintética, captura só pelo número da janela do app e registra as duas notificações do AppKit na ida e na volta da tela cheia. No macOS 15, o teste `testSistemaAnteriorCaiNoSolidoPelaDisponibilidadeRealDaAPI` cobre a variante sólida pela disponibilidade real do sistema.

A contraprova de vidro usa `MC02_07_COMPOSTAS` como pasta de saída e roda `apps/mac/tests/contraste-com-fundo.test.ts` com o mesmo app e medidor. O ScreenCaptureKit recebe somente os dois números de janela do processo de ensaio. O roteiro confere a cor exposta do fundo e registra os RGB da barra longe do título e as seis razões de contraste.

## Entrada

Sem conta, a janela mostra o desenho de `/entrar`: a marca e um cartão no meio, com o estado (chegada, espera do navegador, recusa, serviço parado, pausa). As medidas são as do site, em `packages/ui/estilos.css`.

| A compilação leva | O app |
|---|---|
| endereço do serviço e conta sintética (app de teste) | entra sozinho com a conta, por cookie que fica só na memória |
| só o endereço do serviço | entra ou cria a conta na própria janela; o navegador é a alternativa |
| só o endereço, do app de verdade ligado a um serviço (`construir.sh --servico`) | o mesmo da linha acima; ver [App ligado ao ambiente](#app-ligado-ao-ambiente-deste-mac) |
| nada | diz que a entrada ainda não está disponível |

- **Com senha, dentro do app** ([ADR 0141](../../docs/adr/0141-entrar-dentro-do-aplicativo.md)): vale em qualquer serviço que responda `/api/aplicativo/entrada`, publicado ou deste Mac. A ponte leva `entradaDoApp`, `entrarComSenha`, `criarConta`, `recuperarSenha` e `abrirDocumento` (termos ou privacidade). A senha vai da página ao Swift e do Swift às rotas `/api/aplicativo`, sem cookie, cópia, redirecionamento nem registro; o que volta é um código, trocado pelo par como o do navegador, e o par só é guardado se a conta for a mesma que a rota disse. Aberta a conta, o app troca a janela web sozinho: vai ao Painel, ou ao primeiro acesso em conta nova. Recusa volta à página com um código de lista fechada. Com o acesso pausado e a mesma conta, a janela fica, com o que estava escrito; com o acesso guardado trancado, vale a conta digitada. Cancelar interrompe o pedido na rede, e a tentativa cancelada ou substituída volta como `entrada`, sem recusa.
- **Entrar pelo navegador** abre o navegador do sistema, nunca uma janela do app. O navegador volta para `127.0.0.1`, numa porta que só fica aberta durante a tentativa: fecha no retorno, no cancelamento e aos 10 minutos. Estado e PKCE são de cada tentativa, e uma nova encerra a anterior. A página de retorno limpa o próprio endereço e não carrega nada de fora.
- **No Chaveiro** ficam o acesso e a renovação, a conta, o identificador do aparelho e o valor de instalação, em itens do serviço `<identificador do app>.sessao` (num serviço publicado, com o resumo do endereço no fim). A página nunca os recebe.
- **Renovação:** uma por vez, anotada no Chaveiro antes de pedir, e continuada por quem reabrir o app. Sem resposta, o app repete o pedido; só a segunda recusa da concessão encerra o acesso. Encerrado, o app fica **pausado até entrar de novo**, sem apagar nada. Sem rede é outra coisa, e a tela distingue.
- **Aceite pendente** para o app e oferece abrir `{serviço}/aceite` no navegador.
- **Ao abrir, o app nunca faz o macOS pedir senha.** Com assinatura local, uma versão nova não lê calada os itens que a anterior criou: a tela mostra **o acesso guardado não abriu**, com um botão. Só depois dele o macOS pode perguntar; sem licença, entra-se de novo, e o serviço vê um aparelho novo.

O serviço já cadastra o aplicativo e os aparelhos ([ADR 0029](../../docs/adr/0029-aparelho-com-vida-propria.md)); falta a página Dispositivos.

## App ligado ao ambiente deste Mac

O app de verdade, sem "(teste)", ligado ao [ambiente de uso](../../infra/uso/README.md) em `http://localhost:3227`: uma conta só, a mesma do navegador. Fica ao lado do app de teste, com identificador, Chaveiro e cópia próprios, e não cria banco nem serviço.

```sh
AMBIENTE=<pasta de onde o ambiente roda> bash apps/mac/scripts/instalar-no-ambiente.sh   # instala ou atualiza
bash apps/mac/scripts/inicio.sh instalar          # só com o sim do responsável: liga o serviço ao entrar no Mac
bash apps/mac/scripts/remover-do-ambiente.sh      # diz o que fazer antes, sem mudar nada
bash apps/mac/scripts/remover-do-ambiente.sh --ja-sai   # tira o app, o atalho e o início automático
```

Nenhum deles roda com `sudo`.

- **Primeiro o ambiente, depois o app.** O app recusa resposta a que falta um campo que ele conhece. O instalador recusa um ambiente que não tenha o mesmo código do app, o que não responda e o que **no ar** ainda seja de antes: ele lê o commit em `/api/saude`, que o ambiente grava ao compilar.
- **Serviço novo demais** para o app: quando o serviço passa a exigir outra versão ou contrato, o app mostra **Atualize o app** e guarda o que não foi enviado.
- **Criar conta** é na própria janela do app (ADR 0141): aberta a conta, ele vai ao primeiro acesso. Pela alternativa do navegador, a tela de entrada da autorização também oferece criar conta: ela nasce no navegador, o primeiro acesso termina mandando voltar ao aplicativo e, como o pedido de entrada pendente não passa pelo cadastro, a pessoa clica em Entrar outra vez.
- **Ligar o serviço.** O instalador deixa ao lado do app o `Ligar o serviço.command`: abre o Docker, espera e sobe o serviço pelo `node`, sem o `pnpm`, que poderia instalar pacotes sozinho. O PATH dele é só o do Homebrew, a pasta do `docker` e as do sistema. Sem resposta do serviço, o app diz que ele está parado e manda abrir esse atalho, em vez de "Sem internet". O início automático é um LaunchAgent gerado na pasta da instalação; só `inicio.sh instalar` o coloca nos itens de início.
- **Remover** não toca no ambiente, no banco, na conta nem no app de teste. Antes, saia da conta no app (**Sair da conta…**): isso encerra o aparelho e apaga do Chaveiro o acesso e a chave da cópia. Sem sair, eles ficam, e o aparelho continua na conta até a troca da senha ou 30 dias sem contato. O número de instalação fica no Chaveiro de um jeito ou de outro, e a pasta `~/Library/Containers/<identificador>` só o macOS apaga.

## App ligado ao serviço publicado

O mesmo app de verdade, no mesmo lugar, ligado a um endereço `https`. Não precisa de banco, serviço, Docker nem da cópia do repositório para abrir.

```sh
bash apps/mac/scripts/instalar-publicado.sh https://<endereço do serviço>   # instala ou atualiza
bash apps/mac/scripts/instalar-publicado.sh --entrei                        # depois da primeira entrada
bash apps/mac/scripts/remover-do-ambiente.sh --ja-sai                       # tira o app
```

- **Entrar e criar conta** são na janela do app, como em [Entrada](#entrada); o navegador é a alternativa.
- **Publique antes.** O instalador pergunta `/api/saude` e recusa o endereço que não responde e o serviço mais antigo que o app. Quando não dá para comparar as versões (publicação sem o histórico em comum, ou sem dizer a versão), para: confira a publicação e rode com `--sem-conferir-versao`.
- **Endereço** é um nome de domínio, gravado em minúsculas. Número de IP e `localhost` são recusados.
- **Nada passa de um serviço para o outro.** O instalador diz isso antes de montar. Antes de trocar, deixe o app enviar o que estiver por enviar.
- **Dados por serviço.** A cópia, a fila, as chaves delas, a saída pendente, as transferências e o acesso de um serviço publicado ficam em `servicos/<resumo do endereço>/`, na pasta de dados do app, e no Chaveiro em itens próprios. Os do serviço deste Mac continuam onde sempre estiveram. Assim o app publicado começa pela entrada, sem tentar abrir o item que a compilação anterior criou. Os alertas agendados com o anterior são cancelados.
- **Outro endereço é outro serviço.** Use o endereço definitivo: o que estiver por enviar a um endereço não sai para outro.
- **A troca se desfaz sozinha.** O app é conferido como fechado logo antes, e uma falha no meio devolve o app e o recibo anteriores.
- **O atalho "Ligar o serviço" fica até a primeira entrada** no publicado; `--entrei` confere que ela aconteceu, sem ler o acesso, e o tira. O início automático do serviço local sai já na instalação. O ambiente e o banco ficam.
- **Para voltar ao ambiente**, rode `instalar-no-ambiente.sh`: a cópia, a fila e o acesso dele continuam lá. Como a compilação é outra, o macOS pode pedir a senha para abrir o acesso.
- Sem internet, abre com a cópia da última entrada, como abaixo. A primeira entrada precisa de internet.

`PROVA_SEM_SERVICO=1`, com `DESTINO` e `DADOS` próprios, monta sem perguntar nada ao endereço; no destino de sempre é recusado.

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

- O app roda isolado pelo macOS (App Sandbox), com as permissões de cliente e de servidor de rede, a segunda só para o retorno da entrada em `127.0.0.1`, e com o ambiente endurecido.
- O [Drive no Mac](../../docs/adr/0054-transferir-arquivos-do-drive-no-mac.md) prevê permissão de leitura e gravação limitada ao que a pessoa escolher nos painéis nativos. Sem permissão de execução, acesso geral a Downloads ou acesso persistente.
- A página só carrega o que veio no pacote, por `pacote://app/`, sem rede própria (`connect-src 'none'`). O endereço de uma tela, como `pacote://app/tarefas`, recebe a mesma página.
- A ponte atende só o quadro principal dessa origem, com lista fechada de mensagens, campos, tipos e tamanho. O registro guarda só a classe da recusa.
- Não há volta a um documento anterior: menu, gesto e histórico são recusados. Trocar de tela dentro da página continua valendo. Quando a conta muda, o app troca a janela web, e a página anterior e o histórico dela saem junto.
- Link de fora abre no navegador do sistema. Não há segunda janela, e pedido de janela nova para um endereço do pacote não troca o documento, para não levar o que está escrito.
- O dia e os prazos das telas saem do relógio do serviço, como no navegador, e não do relógio do Mac.
- Quem fala com o serviço é o Swift. Resposta que repete um token é descartada antes de chegar à página. Com a conta de ensaio, a sessão fica só na memória; na entrada da pessoa, o acesso fica no Chaveiro.
- O pedido fica preso à conta da tela: com cookie ela vai em `x-app-account`; com o token do aparelho, o app confere antes de enviar. Se o acesso passar a ser de outra conta, nada da tela vai para ela.
- Sessão recusada cobre a tela sem descartar o que está escrito, e, coberta, a janela aberta não fecha com Voltar nem Esc, e a tela não troca por baixo do aviso: dali a pessoa entra de novo, com a senha ou pelo navegador, sem a página recarregar. A mesma conta devolve texto, janela e foco; outra conta faz o app trocar a janela web; cancelar, falhar ou ficar sem internet mantém a cobertura com o motivo. "Sair desta página" recarrega do começo, e o que não foi salvo se perde. Sem a conta de ensaio, só a casca decide: com texto por salvar em janela ou tela, ela cobre; sem texto, abre a entrada. Com a conta de ensaio, o Swift entra de novo sozinho; a página só vê a recusa quando a conta é outra ou a entrada falha.
- Quem já entrou antes da Biblioteca precisa entrar de novo e autorizar a leitura e a escrita de livros e registros. A nova autorização na mesma conta preserva os dados já guardados.
- O mesmo vale para quem entrou antes de Hábitos: entra de novo e autoriza ver e mudar os hábitos.
- Hábitos precisa de internet no app: o módulo não tem `local.ts`. Sem conexão, a tela diz que não carregou e oferece tentar de novo, e o que já estava na tela fica.
- O mesmo vale para quem entrou antes de Finanças e Avisos: entra de novo e autoriza ver e mudar o dinheiro e os avisos.
- Finanças e Avisos também precisam de internet. Finanças e a Central dizem isso, e nenhum valor guardado aparece sem conexão.
- Não há página de aceite dentro do app. Com aceite pendente, ele cobre a tela e pausa toda a fila. A pessoa aceita no navegador. Ao voltar ao app, uma leitura real confirma o aceite antes de descobrir a tela e retomar o envio. "Já aceitei" também faz essa conferência. A trava vale igual, e só solta depois que as duas coberturas saíram. O link "Ler e aceitar os textos", que uma janela deixa depois do envio recusado, abre a mesma tela por cima dela, sem trocar de documento; aberta assim, Voltar, Escape e Cancelar devolvem ao rascunho. Ao atualizar, a conta sintética do app de teste aceita o que a versão nova pede, como na semente.
- ⌘R, Ir > Painel, Encerrar e "Sair desta página" perguntam antes quando há texto por salvar; a troca de conta não pergunta. Sem resposta da página em 2 segundos, ⌘R, Ir > Painel e Encerrar seguem assim mesmo, e os dois primeiros trocam a janela web por outra: é a saída de uma tela travada, e o que a página guardava só para aquela janela se perde. Encerrar vale também para o Dock e o desligamento do Mac, que mandam o mesmo pedido; o sinal de término do processo (`kill`) encerra na hora, sem passar pela janela.

## Sair da conta

Cada conta tem a sua pasta e as suas chaves. O nome da pasta é um resumo SHA-256 do identificador da conta, que não aparece no caminho; uma cópia criada antes muda de nome ao ser aberta. Trocar de conta sem sair mantém a cópia e a fila da anterior, para quando ela voltar, e a nova não as lê.

**Sair da conta…**, no menu do app, abre a saída na própria página. Sem mudança por enviar, é uma confirmação. Com mudança, a tela diz quantas são e oferece **Enviar agora** (só com rede e acesso valendo), **Continuar na conta** ou **Descartar e sair**, que pede uma segunda confirmação: descartar é definitivo. Quem conta e quem apaga é o app, e os envios do Drive em andamento entram na conta. O número que a pessoa viu vai junto do pedido e é conferido de novo na hora de apagar: se mudou, nada é apagado e a pergunta volta. Enquanto sai, a janela não fecha com Escape, não navega e não aceita mudança nova. Com o Chaveiro sem entregar o acesso, ou com o acesso já de outra conta, o app diz por que não saiu. Se a página não assumir o pedido em 2 segundos, a confirmação é do Mac. Saem o acesso guardado no Chaveiro, a cópia, as chaves dela e a fila da conta, as sobras do Drive em disco, o que a janela web guardou e a janela com o histórico. Ficam o valor de instalação, que identifica este Mac, e as preferências de janela e zoom. Antes de apagar o acesso, o app pede ao serviço que encerre este aparelho, e só este ([ADR 0074](../../docs/adr/0074-sair-da-conta-no-mac.md)); sem resposta, a saída local acontece e um aviso diz que o aparelho continua na lista até ser encerrado em Ajustes. A saída é anotada na hora de apagar, com o número confirmado: fechado o app antes disso, nada saiu. Anotada e com o acesso ainda guardado, a abertura seguinte conta de novo e, se mudou, pergunta antes de apagar; se cair no meio da limpeza, a abertura seguinte termina a limpeza antes de carregar qualquer tela, e se ela falhar o app oferece tentar de novo ou encerrar.

## Prazo sem contato

Passados 30 dias sem o serviço responder, a cópia deixa de ser mostrada e o app pede: conecte à internet para continuar. Nada é apagado, e a fila fica; a primeira resposta do serviço libera. O prazo usa o maior instante que o Mac já mostrou, para o relógio voltado não o devolver. Anotação ilegível conta como vencida.

## Sem internet

O app abre o pacote local e a casca avisa quando um pedido não alcança o serviço.
A primeira carga começa depois de conhecer a conta. Sem conexão, Hoje, a Lista e o
detalhe usam a última cópia conferida e mostram de quando são os dados. No Painel,
essa cópia permite criar, concluir e reabrir tarefas. O Mac guarda a ação cifrada,
envia na ordem ao voltar a rede e repete com o mesmo identificador se perder a resposta.
Para editar outros campos, a pessoa precisa de internet. A troca de conta cancela
a leitura e o trabalho anterior antes de abrir a nova janela web.

O recebimento usa páginas de até 500 mudanças. A ponte limita as respostas a 1 MB.
O SQLite grava as mudanças da cópia e os marcos do motor na mesma transação da fila.
Durante a primeira carga ou quando o cursor vence, a cópia anterior fica disponível
até a nova ser conferida. O Painel e a Lista mostram o estado do envio por tarefa.
Uma recusa por regra mantém o texto para correção.

Com o serviço acessível, a carga da cópia acontece por trás da tela. Sem conexão, a tela
distingue a primeira carga, a leitura disponível, a falta de espaço e a perda da cópia.
O Chaveiro guarda uma chave por geração do titular. Uma chave bloqueada só pede autorização
ao macOS quando a pessoa escolhe abrir a chave. Se o acesso for recusado ou a chave sumir,
a pessoa pode preparar outra cópia. A escolha segue quando a rede voltar e preserva
as pendências da geração anterior. A contagem continua disponível quando o conteúdo fica
ilegível. Um SQLite da cópia danificado é substituído por um arquivo conferido, com a mesma
chave e sem abrir as pendências.

A exportação local entrega as tarefas conferidas, o horário da cópia e a contagem de
pendências em JSON legível. A resposta `conta_suspensa` pausa a cópia. `conta_excluida` encerra
a leitura local e remove as gerações, as pendências, as chaves e o fuso, retomando a remoção se o
Chaveiro falhar no meio. A renovação do acesso também responde `conta_excluida`: o acesso não é
pausado, para a cópia daquela conta ser achada e apagada. Os testes em Swift desse caminho não
foram rodados; a sequência no app instalado, com o aparelho desligado durante a exclusão, entra
com o MC02-06.

Para testar a leitura cifrada, o Chaveiro e a retomada, use `swift test --package-path apps/mac --scratch-path dist/mac/swift
--filter 'BancoLocalTests|ChaveDosDadosTests|ArmazemDaCopiaTests|CopiaPorTitularTests|CicloDaCopiaTests|DisponibilidadeDaCopiaTests'`, pela fila.
A medida nativa e a decisão da cifra estão no [ADR 0037](../../docs/adr/0037-copia-local-do-mac.md).
A abertura offline do Painel será conferida no app instalado. A ponte entregará as tarefas
em páginas abaixo de 1 MB, sempre da mesma leitura da cópia.

Ao entrar pelo navegador, o app pede acesso para ver, criar e alterar compromissos. Um aparelho autorizado antes da chegada da Agenda precisa aceitar essas permissões ao entrar de novo.

A Agenda precisa de rede para ler e gravar. Se a conexão cai, o bloco do Painel e a semana avisam. A janela aberta conserva o rascunho em memória e permite repetir um envio sem recibo quando a rede voltar.

## O que o navegador faz e a janela do app precisa fazer

A janela web não traz tudo o que um navegador traz: sem o método correspondente, o botão fica mudo. `PaineisDoSistema.swift` atende o campo de arquivo (painel de abrir, com o `accept` e o `multiple` da tela), o `window.print` (painel de impressão, com o que a folha de impressão mostra), o arquivo que a própria página monta para guardar (painel de salvar) e o link para o aceite dos textos (navegador padrão). O que a pessoa escolhe num painel só vale para a página e a conta que o abriram, e nenhum nome vai para registro. `tests/recursos-do-navegador.test.ts` conta esses usos nas telas e falha quando aparece um sem resposta no app.

## Alertas

Decisões no [ADR 0096](../../docs/adr/0096-alertas-no-app-de-mac.md). O Mac agenda no macOS o que a central de avisos prevê, até 64 pedidos, e eles tocam sem internet. A relação é lida de carona na sincronização e guardada cifrada por conta.

- A explicação e o pedido de permissão aparecem no primeiro aviso previsto, ou em **Ajustes → Alertas neste Mac**, onde também se desliga e se escolhe mostrar o título.
- O texto é “Você tem um aviso”. Conta a pagar nunca mostra nome nem valor.
- Sair, trocar de conta, encerrar o aparelho ou passar 30 dias sem contato cancela tudo.
- Quantos foram agendados e cancelados vai para o registro do macOS, sem item nem texto. Nada é enviado.
- O app de ensaio não usa a central de notificações. O toque, o pedido do macOS e o clique num app de verdade ainda não foram medidos.

## Atualização

Decisões no [ADR 0090](../../docs/adr/0090-atualizacao-reversivel-do-app-de-mac.md); formato no [contrato `atualizacao/v1`](../../contracts/atualizacao/v1/README.md).

- **Só procura com endereço e chave na compilação:** `LISTA_DE_VERSOES` (HTTPS) e `chaveDasVersoes` de `identidade.json`, ou `CHAVE_DAS_VERSOES`. Hoje os dois estão vazios, e o menu não mostra nada sobre versões.
- **Procura ao abrir e pelo menu** (Procurar atualizações…). Achando, a tela avisa com **Atualizar** e **Depois**. Com o app antigo demais para o serviço, a tela explica, mantém as pendências e oferece atualizar.
- **Atualizar** confere o pacote, guarda a versão em uso em `atualizacao/anterior`, na pasta de dados, abre a imagem de disco e encerra. A pessoa arrasta o app para Aplicativos.
- **Voltar:** instalar a anterior do mesmo jeito. Ela abre os mesmos dados; se o formato deles for mais novo, avisa e encerra sem apagar nada.

### Publicar uma versão

Precisa do que ainda não existe: certificado, perfil de notarização, chave das versões e endereço.

1. `node infra/versoes/publicar.ts chave <arquivo.pem>`, uma vez, fora do repositório, em duas guardas. O que aparece é a chave pública, para `chaveDasVersoes`.
2. `IDENTIDADE_DE_ASSINATURA=… LISTA_DE_VERSOES=… bash apps/mac/scripts/construir.sh --versao X.Y.Z --compilacao N`
3. `bash apps/mac/scripts/empacotar.sh <app> <pacote.dmg>` e `bash apps/mac/scripts/notarizar.sh <pacote.dmg>`
4. `CHAVE_PRIVADA_DAS_VERSOES=<arquivo.pem> node infra/versoes/publicar.ts lista <pedido.json> <lista.json>` e pôr o pacote e a lista no endereço.

**Retirar uma versão:** repetir o passo 4 apontando o pacote anterior.

## Assinatura

Hoje a assinatura é local (`codesign --sign -`), sem conta da Apple: serve para este Mac. Em outro, o macOS recusa abrir o app baixado. O requisito é só o identificador, para uma versão nova ser o mesmo app. `scripts/assinar.sh` usa o certificado de `IDENTIDADE_DE_ASSINATURA` quando há um.

Falta, com a conta da Apple:

1. assinar com `Developer ID Application` e notarizar, pelos scripts acima;
2. declarar o grupo de acesso ao Chaveiro, que exige a equipe (MC02-02), e migrar a chave dos dados para o Chaveiro deste aparelho;
3. conferir a troca de uma instalação local por uma assinada, que não foi medida;
4. num Mac que nunca viu o app, baixar, arrastar e abrir sem contornar o sistema, com gravação.

## Limites

- Só Apple Silicon (`arm64`).
- O mínimo declarado é o macOS 13.3, e o app **só foi medido no macOS 27** ([Requisitos](#requisitos)).
- Sem ícone: `produto.json` não tem um.
- Resposta acima de 1 MB é recusada como grande demais.
- Aberto sem rede, o app só envia depois de o serviço responder uma vez.
- Um `KILL` no `instalar.sh` não mata o que ele tinha mandado rodar (compilação, migração, `pg_restore`), e esses não seguram a trava. Rodar de novo com um deles ainda no ar não foi medido.

### Prova humana do salvamento pelo painel

1. No app assinado de ensaio, abra um PDF sintético no Drive.
2. No painel, selecione um `prova.pdf` já existente em uma imagem de disco de teste e autorize a substituição.
3. Confira se é o PDF novo e se `xattr -p com.apple.quarantine prova.pdf` confirma a marca no destino.
4. Abra o PDF pelo Finder e anote se o macOS mostra um aviso.

A miniatura da imagem do Painel fica na cópia cifrada da conta. A ponte confere a conta ativa, o estado da sessão e a capa atual antes de gravar; a leitura sem rede usa somente essa cópia. Com outra imagem em uso, a miniatura da foto continua guardada; sai na primeira leitura da conta depois que a foto é apagada. O seletor e o envio nativos aguardam a peça compartilhada.

## Captura pela barra

O atalho global deste Mac abre a captura nativa sem pedir Acessibilidade. Em **Ajustes → Captura neste Mac** ou em **Ajustes da captura** no menu do aplicativo, é possível escolher outra combinação ou desligá-la; um atalho ocupado é informado. A janela entrega o texto à única página e ao mesmo motor da captura existente: a confirmação chega depois de guardar na fila cifrada. Ao fechar com texto, a pessoa pode mantê-lo somente em memória enquanto o aplicativo estiver aberto. Sair, trocar de conta ou bloquear a cópia descarta esse rascunho. Sem confirmação em poucos segundos, o texto permanece na janela para nova tentativa. A Agenda ainda depende de internet: a barra informa quando a conexão falta.

## Widget do Mac

Sem grupo de aplicativos configurado pela equipe Apple, o app não inclui nem oferece o widget. Com `GRUPO_DO_WIDGET` e a identidade de assinatura da equipe na montagem, a extensão lê somente um resumo versionado do grupo. A opção **Ajustes → Widget neste Mac**, também disponível no menu do app, permite mostrar títulos; o padrão é só contagens. Sair, trocar ou bloquear a conta remove a marca antes do resumo e solicita atualização ao sistema. O widget informa quando a cópia foi atualizada; valores financeiros, Cofre e títulos de compromissos externos ficam fora. O WidgetKit decide quando atualizar o cache visual; a extensão assinada e o comportamento no macOS mínimo ainda precisam de ensaio.
