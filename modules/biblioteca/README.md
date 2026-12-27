# Biblioteca

A Biblioteca cadastra livros e acompanha página e tempo de leitura, com conexão à internet. A página vem do registro com página mais recente. Minutos somam à parte. A semana começa na segunda no fuso da conta e conta também dias em que houve só registro de página.

- `dominio.ts` calcula posição, percentual, tempo, semana e obra em destaque.
- `contrato.ts` valida comandos e leituras.
- `interface.tsx` oferece o bloco Leitura atual, a Biblioteca, os formulários e o histórico de leitura.
- `servidor.ts` registra livros e leituras, corrige, exclui e desfaz a exclusão de um registro. Também exporta e exclui os dados da conta. A cópia pagina livros e registros, e a leitura do histórico mostra o título do livro.

A página inicial opcional é o primeiro registro de leitura. O histórico ordena por dia civil e depois pela ordem de criação no banco. A obra em destaque é a do último registro ativo. Se ainda não há registros, a tela oferece o livro cadastrado por último. Alterar um registro não troca sua posição no histórico.

Página acima do total é recusada. Voltar páginas pede confirmação no comando. Corrigir mantém os campos que o comando não alterou, e o servidor devolve conflito quando o mesmo campo mudou. Excluir retira o registro dos cálculos e permite desfazer. Se a página ou os minutos mudaram depois da leitura, a exclusão pede que a pessoa confira a nova versão. Se um envio fica sem recibo, fechar a janela atualiza o resumo e o histórico. O expurgo dos excluídos segue o prazo de 90 dias da limpeza.

Os testes entram pelo domínio e pela API. Para conferir o módulo na fila, rode `pnpm vitest run modules/biblioteca --maxWorkers=4` com Postgres local.

O roteiro de navegador está em `apps/web/roteiro/biblioteca.spec.ts`. A casca Web usa a API local e a casca em memória usa dados sintéticos.
