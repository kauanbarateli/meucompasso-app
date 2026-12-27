# Projetos

Projeto com as tarefas ligadas a ele e o quanto falta, com a conta à mostra. Usa Tarefas pela porta; Tarefas não o conhece.

## Portas

- `dominio`: a conta do progresso, as frases, a ordem das entregas e a cor.
- `contrato`: formatos dos comandos e das respostas.
- `interface`: `TelaProjetos`, `blocoDeProjetos`, `campoDoProjeto` e `colunaDoProjeto`, que a casca registra em Tarefas.
- `servidor`: `projetosNoServidor`.

## Regras

- **Um projeto por tarefa,** guardado aqui, com a referência pelo titular. Ligar a mesma tarefa a dois ao mesmo tempo dá conflito.
- **Uma conta só:** concluídas sobre não canceladas. A excluída sai e volta ao restaurar. Sem tarefa que conte é "Sem etapas", sem 0% e sem barra.
- **Excluir preserva as tarefas** e pode ser desfeito por 30 dias; volta só o que ninguém ligou a outro depois.
- **Arquivar** tira da lista, das entregas e do Painel. Projeto arquivado não recebe tarefa.
- **Só no aplicativo.** As leituras trazem títulos de tarefas.
- O nome do projeto não vai para recibo, diário nem diagnóstico.

A decisão está no ADR 0060. O uso sem internet no Mac ainda não existe.

Teste: `pnpm vitest run modules/projetos apps/web/tests/projetos.banco.test.ts`.
