# `@app/arquivos`

Organiza arquivos privados no Drive da conta. A raiz e cada pasta aceitam até 500 itens ativos. A árvore tem até 16 níveis, contando cada item a partir da raiz. Nomes na mesma pasta são únicos após remover os espaços das extremidades, normalizar Unicode NFC e ignorar a caixa. Arquivo e pasta dividem o mesmo conjunto de nomes.

- `dominio.ts` decide destinos, exclusão e restauração em árvore e soma de bytes.
- `contrato.ts` define os campos e limites. O envio de PDF aceita até 50 MB e imagens JPEG ou PNG até 10 MB. A finalidade de arquivo comum aceita até 50 MB, reconhece ZIP pelos bytes ou usa tipo binário genérico e entrega só para download, sem prévia.
- `servidor.ts` usa o caminho comum de comandos e a trava do titular. A consulta do Drive soma o tamanho das versões guardadas, incluindo a lixeira. Uma chegada ainda em conferência não é arquivo pronto. A limpeza só confirma a chave exata depois do armazenamento confirmar a remoção.
- `interface.tsx` exibe o Drive e recebe a porta de arquivos da casca. A área precisa de internet.

A listagem ordena transcrições pela data de início da reunião; a leitura consulta somente documentos ativos do titular e entrega o texto em partes paginadas. A cópia da conta exporta a organização do Drive e o conteúdo das transcrições em partes paginadas. A guarda comum entrega as versões e os bytes dos arquivos.

A exclusão em árvore marca um gesto. Ao restaurar uma subpasta, o Drive recupera os pais necessários e os descendentes excluídos no mesmo gesto. A lixeira tem prazo de 30 dias, e pode ser esvaziada por confirmação. Esvaziar apaga de vez e é só do aplicativo (`soNoAplicativo`, ADR 0029): cliente de fora só leva para a lixeira.
Ao esvaziar a lixeira, os bytes saem da contagem do Drive de imediato e ficam no armazenamento até o prazo da fila e a confirmação da remoção.

O titular permanece na fila até a remoção ou até a exclusão da conta. Na exclusão, o executor recebe só a chave opaca e o prazo.

O armazenamento da web fica disponível com configuração completa de S3 e a confirmação dos cabeçalhos seguros. A remoção usa `ARMAZENAMENTO_REMOCAO_CHAVE` e `ARMAZENAMENTO_REMOCAO_SEGREDO`, diferentes da credencial de leitura e gravação. O simulador local atende em uma origem separada em desenvolvimento e teste.

Provas locais

- `pnpm vitest run modules/arquivos/tests/dominio.test.ts`
- `pnpm vitest run apps/web/tests/drive.banco.test.ts`
- `pnpm --filter @app/web roteiro drive.spec.ts --project=next --project=drive-webkit` após compilar o roteiro
- `CAPTURAS=1 pnpm --filter @app/web roteiro drive-capturas.spec.ts --project=next --workers=1` para as capturas de revisão no Chromium, após compilar o roteiro


A pasta Reuniões recebe transcrições diretamente até ter 400 itens
ativos. A partir daí, o Drive usa uma subpasta pelo mês de início da
reunião em UTC, como `2026-12`. As subpastas contam no limite de 500 itens
do Drive. Se a primeira pasta do mês estiver cheia, a próxima usa um
sufixo, como `2026-12 (2)`. Subpastas com nome do mês e espaço são
reutilizadas. Se forem excluídas ou renomeadas, o destino é escolhido
de novo no envio seguinte. A criação da pasta e do documento usa a
mesma trava, inclusive em dois envios simultâneos. Se Reuniões estiver
cheia e as pastas do mês não tiverem espaço, o serviço pede à pessoa
que libere espaço no Drive.

A pesquisa do Gmail consulta somente o simulador habilitado na composição e não indexa nem guarda mensagens. Uma conta sem permissão ou indisponível não impede as demais. A abertura converte o corpo em texto num documento isolado; links HTTPS são mostrados fora da moldura. O pedido da permissão restrita é por conta em Conexões e começa desabilitado por configuração. A cópia de anexos do Gmail ainda não existe. Testes: `apps/web/tests/gmail.banco.test.ts`, `modules/arquivos/tests/gmail-seguranca.test.ts` e `pnpm --filter @app/web gmail:testar`.
A cópia de um arquivo escolhido no Google Drive (`lib/copia.ts`, ADR 0116) é só do aplicativo: `metadadosDaCopiaDoGoogle` lê o que o Google diz do item, `copiarDoGoogle` faz o pedido, `copiasDoGoogle` conta o andamento e `cancelarCopiaDoGoogle` desiste sem apagar o que já ficou pronto. Um trabalho baixa para uma chave reservada e outro finaliza pelo caminho do envio. A origem chega por porta na montagem; sem ela, o pedido é recusado. Provas: `apps/web/tests/copia-drive.banco.test.ts`.
O nome e a origem dos arquivos ativos participam da busca; o resultado é relido no Drive, então a lixeira não aparece mesmo antes da atualização do índice. A leitura de transcrições para indexação passa pela porta de servidor e exige o titular e documento ativo.
A pesquisa do Gmail consulta somente o simulador habilitado na composição e não indexa nem guarda mensagens. Uma conta sem permissão ou indisponível não impede as demais. A abertura converte o corpo em texto num documento isolado; links HTTPS são mostrados fora da moldura. O pedido da permissão restrita é por conta em Conexões e começa desabilitado por configuração. A cópia de anexos aguarda a porta do MC22-02. Testes: `apps/web/tests/gmail.banco.test.ts`, `modules/arquivos/tests/gmail-seguranca.test.ts` e `pnpm --filter @app/web gmail:testar`.
A pesquisa do Gmail consulta somente o simulador habilitado na composição e não indexa nem guarda mensagens. Uma conta sem permissão ou indisponível não impede as demais. A abertura apresenta o corpo como texto em `pre`; links HTTPS são mostrados à parte. O pedido da permissão restrita é por conta em Conexões e começa desabilitado por configuração. A cópia de anexos aguarda a porta do MC22-02. Testes: `apps/web/tests/gmail.banco.test.ts`, `modules/arquivos/tests/gmail-seguranca.test.ts` e `pnpm --filter @app/web gmail:testar`.
