# Tipos da cópia no Mac

O pedido de recebimento continua em `sync/v1` e declara os tipos entendidos.
A ausência da lista mantém o pedido antigo de tarefas. O serviço ignora tipos
desconhecidos e só inclui os permitidos pela consulta correspondente à sessão.
Cada módulo registra sua projeção por titular, tipo e consulta; o serviço não
precisa conhecer o formato de cada produto.

O cursor identifica o conjunto efetivamente permitido. Quando ele muda, o
serviço pede outra carga. A carga substitui a cópia somente quando completa;
a fila de operações continua na geração existente. O Swift anuncia apenas
formatos que conhece e recusa qualquer tipo inesperado.

Um estado único por conta usa um identificador fixo próprio do tipo, e respeita
as mesmas versões e exclusões que os outros registros.
