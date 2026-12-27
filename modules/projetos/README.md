# Projetos

Projeto com as tarefas ligadas a ele, o quanto falta, com a conta à mostra, e os outros registros que têm a ver com ele. Usa Tarefas pela porta; Tarefas não o conhece.

## Portas

- `dominio`: a conta do progresso, as frases, a ordem das entregas e a cor.
- `contrato`: formatos dos comandos e das respostas.
- `interface`: `TelaProjetos`, `blocoDeProjetos`, `campoDoProjeto` e `colunaDoProjeto`, que a casca registra em Tarefas, e `ProjetosDoRegistro` e `JanelaDoRegistro`, para as telas dos outros registros.
- `servidor`: `criarProjetosNoServidor`, que recebe o registro dos módulos, e `reunirVinculaveis`.

## Regras

- **Um projeto por tarefa,** guardado aqui, com a referência pelo titular. Ligar a mesma tarefa a dois ao mesmo tempo dá conflito.
- **Uma conta só:** concluídas sobre não canceladas. A excluída sai e volta ao restaurar. Sem tarefa que conte é "Sem etapas", sem 0% e sem barra.
- **Excluir preserva as tarefas** e pode ser desfeito por 30 dias; volta só o que ninguém ligou a outro depois.
- **Arquivar** tira da lista, das entregas e do Painel. Projeto arquivado não recebe tarefa.
- **Vínculo é ligação:** tipo e identificador, sem cópia de título ou conteúdo (ADR 0099). Cada módulo declara os seus tipos em `vinculaveis`; Projetos não conhece nenhum, e o Cofre é recusado.
- **Desligar não toca o original.** O excluído ou sem acesso aparece sem nome.
- **O vínculo não muda o progresso.**
- **Só no aplicativo.** As leituras trazem títulos.
- O nome do projeto não vai para recibo, diário nem diagnóstico.

A decisão está no ADR 0060. O uso sem internet no Mac ainda não existe.

Teste: `pnpm vitest run modules/projetos apps/web/tests/projetos.banco.test.ts apps/web/tests/vinculos.banco.test.ts`.

A capa é privada e pertence ao projeto: uma pendência deve ser associada antes da conferência, e só a imagem pronta pode substituir a atual. O cancelamento, a substituição e a exclusão encaminham as chaves para a fila comum; reservas abandonadas são descartadas após 24 horas. Detalhes no [ADR 0061](../../docs/adr/0061-capa-privada-de-projeto.md).

As pastas da lista e do Painel abrem no lugar, uma por vez, com teclado e Escape; apresentam até duas tarefas abertas e a mesma capa 5:4 da página. A casca web fornece a transferência privada, e o recorte é compartilhado com as imagens da conta. Sem transparência, o fundo é sólido.
