# Busca

Acha tarefas, notas, projetos e obras da Biblioteca e abre o original. Não conhece nenhum deles: cada módulo declara em `busca` o que se pode achar (`FonteDeBusca`, em `@app/servidor/modulo`), e um módulo pode dizer de onde é o registro de outro (`OrigemDaBusca`, como o projeto de uma tarefa ou de um registro ligado).

## Portas

- `dominio`: comparar sem acento, o trecho, o destaque e a ordem; as combinações de teclas, as reservadas e os comandos de cada casca. Vale no serviço e no Mac.
- `contrato`: formatos das consultas e do comando.
- `interface`: a janela de busca, o botão do menu, os atalhos e a seção de Ajustes que os troca.
- `servidor`: `criarBuscaNoServidor`, montado com os módulos já declarados.
- `local`: `montarAreaDeBusca(fontes)`, a busca do app local do Mac.

## Regras

- **O índice só aponta.** `search_entries` guarda palavras. O que aparece é relido na fonte, com a permissão do pedido; o que saiu ou mudou não aparece, mesmo com índice atrasado ou adulterado.
- **Índice derivado:** fica fora do arquivo dos dados e se refaz por um trabalho `indice` por conta, que apaga o guardado antes. A restauração o grava sozinha; `pnpm busca:refazer`, à mão. Página que falha de vez não para as outras, e a resposta vem marcada como incompleta.
- **Só se abre resultado do texto que está escrito.**
- **O texto digitado** vai no corpo de um POST e não entra em endereço, registro, diagnóstico nem armazenamento do navegador.
- **O Cofre é recusado no registro,** na montagem: nem ele se declara, nem outro declara um registro dele.
- **Módulo desativado** aparece só pelo nome, sem conteúdo nem contagem.
- **Acessados recentemente:** os dez últimos abertos, só tipo, identificador e hora. Somem com o registro.

## No app local do Mac

Sem serviço e sem índice gravado: cada busca relê o que está no Mac pelas fontes de `apps/mac/local/pagina/fontes-da-busca.ts` (tarefas, notas, projetos, compromissos, hábitos e cursos). O resultado aponta para o original, excluído não aparece e o Cofre é recusado na montagem. O texto digitado não é gravado: `registrarAbertura` guarda tipo, identificador e hora dos dez últimos abertos, e `buscasRecentes` os devolve.

O corpo das notas está nos arquivos. Ele é lido aos poucos na primeira busca (`preparando`) e fica só na memória; arquivo mudado é relido. O tempo com dez mil tarefas e mil notas sai em `apps/mac/tests/busca-no-mac.test.ts`.

## Comandos

A janela também executa os comandos que cada módulo declara na porta de interface (ADR 0110). Comando novo: uma linha na declaração do módulo e `data-comando` no botão que já faz aquilo. Aqui nada muda.

A decisão da busca está no ADR 0098.

Teste: `pnpm vitest run modules/busca apps/web/tests/busca.banco.test.ts apps/web/tests/busca-registro.test.ts apps/mac/tests/busca-local.test.ts`. Tempo: `pnpm medir:busca`.

Arquivos ativos do Drive entram pelo nome e origem. Os vínculos do Google ficam fora até a busca ter consulta à origem fora da transação; com Conexões ativo, a janela informa essa limitação e orienta procurar no Drive. Reuniões indexa cada fala com a revisão e relê o documento antes de mostrar falante, momento e trecho; uma retirada elimina o índice por cascata. A abertura leva à fala na web e no Mac. Campos declarados como dinheiro não entram na comparação nem no índice. A medição de 200 reuniões ainda não foi realizada.

Finanças expõe somente a descrição dos lançamentos, enquanto os valores não estão ocultos. A fonte não lê nem indexa valor ou saldo.

Cursos entram pelo nome. Sugestões de reunião, planos e sessões de estudo e prévias OFX têm recusa declarada pelos módulos, com motivo; uma fonte do mesmo tipo não pode ser registrada junto da recusa.
