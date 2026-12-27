# Projetos e o vínculo com as tarefas

27/12/2026. Escrito com o ticket MC08-01; as provas ainda não rodaram.

## Decisão

- **Projetos usa Tarefas; Tarefas não conhece Projetos.** Projetos lê título, situação e prazo pela porta `lerResumosDeTarefas`, e o campo e a coluna entram na tela de Tarefas por registro, como a ação da Agenda ([ADR 0041](0041-agenda-le-titulos-de-tarefas.md)).
- **O vínculo é de Projetos** (`project_tasks`), com chave única por titular e tarefa: um projeto por tarefa. A referência leva o titular junto. O banco não tem cascata. Antes de Tarefas apagar de vez, o serviço chama o que Projetos declara em `antesDeApagar`: o vínculo sai na mesma transação, com registro no diário, e Tarefas continua sem saber dele. O mesmo vale para os vínculos de um projeto que sai pelo prazo.
- **O registro do vínculo tem o identificador da tarefa** e existe para toda tarefa visível, ligada ou não. Ligar a mesma tarefa a dois projetos ao mesmo tempo dá conflito no segundo. Só se liga a projeto do titular, não excluído nem arquivado.
- **Uma conta de progresso,** em `modules/projetos/dominio.ts`: concluídas sobre não canceladas; a excluída sai e volta ao restaurar; sem tarefa que conte é "Sem etapas". A porcentagem arredonda para baixo.
- **Excluir o projeto não toca as linhas dos vínculos.** A leitura as ignora. Desfazer, por 30 dias, traz de volta só o que ninguém ligou a outro depois.
- **Reservado ao aplicativo,** porque as leituras trazem títulos de tarefas. Abrir a agentes exige exigir também `tarefas.ler`.

## O que se perde

- Cursos com progresso por aulas ficam para o caso de estudo (MC15-01).
- Uma tarefa não entra em dois projetos.
