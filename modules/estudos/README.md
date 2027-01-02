# Estudos

Cursos reúnem matérias, aulas e provas de uma conta. Quando ligados a um projeto, as aulas definem seu progresso; excluir o curso preserva o projeto, o caderno e as notas.

`dominio.ts` contém as regras puras, `contrato.ts` valida os formatos, `servidor.ts` monta os casos de uso, `local.ts` lê a cópia do Mac e `interface.tsx` apresenta as telas. A criação conjunta do curso e caderno é atômica.

As provas ficam em `tests/` e nos roteiros das duas cascas.

A busca encontra cursos pelo nome e relê o curso ativo. Planos e sessões têm recusa declarada: o plano é aberto no curso e as sessões vivem na Agenda. Sem rede, a busca do Mac informa que Estudos fica fora.

Concluir uma sessão pode contar num hábito, quando a pessoa liga o curso a ele. Estudos declara a porta `HabitosDoEstudo` e a montagem a liga ([ADR 0133](../../docs/adr/0133-estudo-que-conta-no-habito.md)).
Sessões registradas mantêm o início, pausas, minutos e observação. O replanejamento desconta o tempo registrado; a meta conta dias diferentes, e desfazer retira a contribuição. A sessão planejada continua na Agenda e aparece em Tarefas por uma projeção de origem. A cópia do Mac pode ser lida sem rede. Mais de quatro horas pede conferência na tela. A janela da sessão usa os mesmos comandos, e a tarefa projetada abre o projeto do curso quando houver vínculo.
