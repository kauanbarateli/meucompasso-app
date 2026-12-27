# Biblioteca

A Biblioteca cadastra livros, filmes e séries, com conexão à internet, e acompanha página e tempo de leitura, episódio e minuto. A página vem do registro com página mais recente. Minutos somam à parte. A semana começa na segunda no fuso da conta e conta também dias em que houve só registro de página.

- `dominio.ts` calcula posição, percentual, tempo, semana e obra em destaque.
- `contrato.ts` valida comandos e leituras.
- `interface.tsx` oferece o bloco Leitura atual, a Biblioteca, os formulários e o histórico de leitura.
- `servidor.ts` registra livros e leituras, corrige, exclui e desfaz a exclusão de um registro. Também exporta e exclui os dados da conta. A cópia pagina livros e registros, e a leitura do histórico mostra o título do livro.

A página inicial opcional é o primeiro registro de leitura. O histórico ordena por dia civil e depois pela ordem de criação no banco. A obra em destaque é a do último registro ativo. Se ainda não há registros, a tela oferece o livro cadastrado por último. Alterar um registro não troca sua posição no histórico.

Página acima do total é recusada. Voltar páginas pede confirmação no comando. Corrigir mantém os campos que o comando não alterou, e o servidor devolve conflito quando o mesmo campo mudou. Excluir retira o registro dos cálculos e permite desfazer. Se a página ou os minutos mudaram depois da leitura, a exclusão pede que a pessoa confira a nova versão. Se um envio fica sem recibo, fechar a janela atualiza o resumo e o histórico. O expurgo dos excluídos segue o prazo de 90 dias da limpeza.

Série e filme usam a mesma obra do livro, com medida própria ([ADR 0102](../../docs/adr/0102-filmes-e-series-na-mesma-obra.md)). A posição é sempre a do último registro, então desfazer um registro devolve a anterior. Marcar o último episódio não conclui a série: a pessoa começa a temporada seguinte, cadastra outra ou conclui. Voltar pede confirmação, o minuto nunca passa da duração, e a duração e as temporadas não ficam menores que o já visto.

A situação (quero ver, em andamento, concluído e abandonado) escolhida vale até haver um registro mais novo que a escolha. Excluir uma obra, de qualquer tipo, a tira da estante, da leitura atual e da semana, e pode ser desfeito; a limpeza diária a apaga depois de 90 dias.

Livro, série e filme são tipos que se ligam a projeto (`vinculaveis`).

A tela oferece criar uma nota em Notas e, depois de salvá-la, apresenta a escolha de vínculo à obra. Se a releitura falhar, a nota permanece em Notas.

Uma nota de Notas se liga a uma ou mais obras, com capítulo e página (livro) ou temporada e episódio (série), tudo opcional. Aqui fica só o identificador dela: título e endereço chegam a cada leitura pelo tipo `nota` do registro de vinculáveis, que a montagem entrega em `criarBibliotecaNoServidor`. A nota excluída some da obra e volta se for restaurada; excluir a obra preserva a nota e acaba o vínculo, e desfazer o devolve. O começo da nota na tela é desenhado por Notas (`trechoDaNota`), e a nota mostra de qual obra é (`ObrasDaNota`). Essas operações são reservadas ao aplicativo, porque trazem títulos de Notas.

Os testes entram pelo domínio e pela API. Para conferir o módulo na fila, rode `pnpm vitest run modules/biblioteca --maxWorkers=4` com Postgres local.

O roteiro de navegador está em `apps/web/roteiro/biblioteca.spec.ts`. A casca Web usa a API local e a casca em memória usa dados sintéticos.

As janelas com campos de livro, leitura, filme, série e vínculo de nota usam a proteção comum de alterações ([ADR 0137](../../docs/adr/0137-janela-com-rascunho.md)). A pergunta conserva os campos montados; voltar de um passo conserva a edição. As escolhas da janela de notas usam os dados vistos ao abri-la, inclusive durante uma releitura da fonte.

A porta de interface fornece a montagem do primeiro livro para o primeiro acesso, usando o comando de criação existente.
