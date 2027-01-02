# MindSail local para Mac

O alvo `AppLocal` usa o nome de `produto.json`. O identificador fixo é `br.mindsail.mac`. A montagem confere o resumo do identificador e para se uma mudança de marca tentaria mudar o contêiner. Não use os instaladores do app conectado. Esta montagem não instala, não registra links, não pede conta e não usa o serviço de atualização. O WebKit precisou da permissão de cliente do sandbox para abrir a página (ADR 0152). A janela usa os arquivos incluídos no app e armazenamento temporário do WebKit. O banco fica em Application Support, na pasta `br.mindsail.mac.dados` do contêiner novo.

## Encaixe de Tarefas

`pagina/dados.ts` monta tudo: `abrirDadosDoMac(avisar)` liga `areaDeTarefas` ao executor comum e ao banco do app, e devolve a mesma porta de dados das outras telas. `ids` e `relogio` saem do mesmo arquivo. A conta local é um nome fixo, sem login. Outra área entra na lista `areas` dali, sem mudar o Swift.

Em `pagina/principal.tsx`, conserve o aviso de tema e substitua o exemplo pela `TelaLocal` de `../tela`. Chame `abrirDadosDoMac` uma vez e entregue a porta à tela em `dados`.

`avisar` recebe `chave_perdida`, `banco_ilegivel` ou `versao_mais_nova` antes de o executor normalizar a falha de disco. Passe esse código para `TelaLocal` em `falha`. Não crie um banco alternativo. Erros de gravação sem confirmação exigem releitura. Uma revisão velha recebe `copia_mudou`.

`motorLer` e `motorGravar` continuam em `ponte-mac/v1`. O app local chama o mesmo leitor de páginas e a mesma transação do armazém antigo. Não há cópia de área nem sessão de sincronização. A ponte de tema só altera a janela. Navegações são restritas ao documento principal, e a política de conteúdo de `Pacote` também restringe os recursos.

## Provas

Use uma fotografia do commit por `enviar-provas` com rótulo `so-mac-testes-app-local-...` no Mac do GitHub. O teste em `apps/mac/tests/app-local.test.ts` executa `provar.sh`. O passo posterior confere novamente o manifesto e a soma antes de entregar o artefato `app-local` por três dias. Descompacte o artefato para obter `MindSail.zip`, `SHA256.txt` e `provas.txt`. Confira com `shasum -a 256 -c SHA256.txt`. A assinatura é local, sem notarização.

O roteiro `Provas/check.js` só entra na montagem com `PROVA_LOCAL`, de identidade terminada em `.prova`. Para o MS-82, adapte ali a criação e a leitura do exemplo à nova página. O teste usa o mesmo caminho para as duas versões. A interrupção força a escrita das páginas alteradas antes de SIGKILL, depois de 40 confirmações e antes do COMMIT seguinte. A versão de entrega é recompilada sem o roteiro e sem o ponto de interrupção. O ZIP é extraído, comparado e a assinatura é verificada de novo.

## Notas em arquivos

O alvo `NoteFiles` pertence ao app sem conta. A página usa
[`notasDoMac()`](../../../contracts/ponte-mac/v1/notas.md). Leia o
[ADR MS-114](ADR-MS-114-notas.md) antes de alterar permissões ou o tratamento
de conflitos. Em uma rodada `so-mac-swift-ms114-...`, os testes de arquivos
incluem duas interrupções de processo. O rótulo `so-mac-swift-ms114-pasta`
também habilita a medição de uma pasta externa entre assinaturas locais.
A prova do pacote em `so-mac-testes-app-local-ms114-...` confere a ponte da
janela em duas versões no mesmo caminho. Use só o Mac descartável.

Para testar a área de Notas com arquivos reais, use uma fotografia
`so-mac-testes-app-local-ms114b-...`. A versão 1 recebe a pasta inventada por
“Abrir com”. A versão 2 usa o acesso salvo. A escolha no painel do macOS fica
para o roteiro manual do piloto.

A montagem de prova executa `Provas/area.ts` dentro do WebKit, pela mesma
`abrirDadosDoMac` que a tela usa. Não depende dos controles do editor. A janela
grava uma nota e um processo externo a altera. O roteiro confere os dois textos
após o conflito, a passagem por Excluídas e a permanência das notas ativas.
Em outra abertura, o processo termina com SIGKILL após sincronizar metade do
temporário. A versão anterior precisa estar inteira antes de retomar o texto
pendente. Por último, um banco novo reindexa a mesma pasta, sem alterar os
arquivos. O script confere que o pacote de entrega não inclui os roteiros.

## Fotos e capas

O [contrato das fotos](../../../contracts/ponte-mac/v1/fotos.md) descreve
`fotosDoMac` e o uso com o recorte nativo existente. O alvo local mantém
apenas a foto aplicada no banco. A seleção e o recorte pendente ficam na
memória da janela. O motor continua lendo apenas as linhas de dados.

Uma fotografia `so-mac-testes-app-local-ms115-...` gera um JPEG sintético de
6000 × 4000 no Mac descartável. A janela de prova recebe o arquivo sem abrir
o seletor. A primeira linha `MS115` registra largura, altura e bytes. Cada
uma das cinco linhas seguintes registra, em milissegundos, preparação da
prévia, recorte de Projeto, aplicação, carregamento por `Image.onload` e total.
A prova usa a geometria da tela, a ponte, o banco e a rota local reais. Ela
confere os quatro destinos e o original. Na segunda versão, uma interrupção
antes do `COMMIT` testa se a referência e a imagem anterior continuam juntas.
O pacote de entrega é conferido sem a imagem sintética e sem o roteiro.
