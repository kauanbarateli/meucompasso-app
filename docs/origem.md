# Código reaproveitado

Origem: repositório do projeto anterior, Segundo Cérebro, revisão `61a4f73d`. O próprio código de lá indica que veio de uma revisão mais antiga (`ffdf064`).

**Licença.** O repositório de origem não declara licença: não há arquivo de licença nem campo de licença no `package.json`. O reaproveitamento é interno, entre projetos do mesmo responsável. Antes de abrir este código a terceiros, confirme a licença.

Teste do projeto antigo não comprova o novo. Os testes daqui foram reescritos e rodam neste repositório.

| Aqui | Na origem | O que mudou |
|---|---|---|
| `packages/base/lib/civil.ts` | `src/core/tempo/civil.ts`; leitura da hora de parede de `src/core/tempo/tempo.ts` | nomes; o último dia do mês sai do calendário em vez de uma tabela; fração de segundo não é aceita |
| `packages/base/tempo.ts` | `src/core/tempo/tempo.ts`, `day-range.ts` | o fuso fixo virou parâmetro obrigatório; dia, instante e fuso viraram tipos; o intervalo parte de um dia civil e não de um `Date` |
| `packages/base/dinheiro.ts` | `src/core/dinheiro/index.ts` | nomes; `somar` e `dividirEmParcelas` são novos |
| `packages/base/erros.ts` | `src/core/contracts/base.ts` | códigos em português; só os que uma regra levanta |
| `packages/base/relogio.ts`, `gerador-de-ids.ts` | formatos `Relogio` e `GeradorDeIds` de `src/core/contracts/base.ts` | o relógio devolve `Instante`; a implementação é nova |
| `packages/base/tests/tempo.test.ts`, `dinheiro.test.ts` | `tests/core/tempo.test.ts`, `dinheiro.test.ts` | casos adaptados ao fuso por parâmetro e casos novos |

## App de Mac

Origem: aplicativo de Mac do projeto anterior, revisão `1749ba0`. Mesma condição de licença do trecho acima. Nenhum arquivo foi copiado: as ideias foram reescritas, e os testes são daqui.

| Aqui | Na origem | O que mudou |
|---|---|---|
| `apps/mac/App/Sources/Casca/MenuPrincipal.swift` | `MainMenu.swift` | só os itens que o app executa; o nome vem de `produto.json` |
| `apps/mac/Packages/ShellKit/Sources/Navegacao.swift` | `NavigationPolicy.swift`, `WebOrigin.swift` | a origem permitida é o pacote instalado, e não um endereço na rede |
| `apps/mac/App/Sources/Casca/Casca.swift` | `MainWindowController.swift` | mantidos: nunca há segunda janela e o conteúdo que cai não recarrega sozinho |

## Fotografias

| Aqui | De onde veio |
|---|---|
| `modules/painel/lib/ceu.webp`, o céu do cabeçalho do Painel | `Painel.html` da v05, campo `images.sky`, convertida de JPEG para WebP |
| `modules/conta/lib/entrada/horizonte.webp`, a serra das telas de entrada e do primeiro acesso | imagem `HorizonteManha` do desenho do primeiro acesso, no Figma, recortada e convertida de PNG para WebP |

A origem e a autoria das duas não foram localizadas. Em 28/12/2026, o responsável pelo produto autorizou o uso delas no ar.

## Assinatura vetorial

`apps/web/public/assinatura.svg` foi exportado por Vitral do nó 3-37 do quadro de Painel da v05. Os três caminhos, o recorte, o traço e a regra de preenchimento foram preservados; a casca exibe o arquivo como imagem e, no tema Grafite, aplica um filtro que o torna branco.
