# 0079 · Hábitos sem internet no Mac

**Proposta para MC14-03.** O Mac guarda os hábitos e as marcas na cópia, e marcar e desfazer passam pela mesma fila cifrada das tarefas (ADR 0049).

## Decisão

- **A cópia leva hábitos só a quem pede.** O pedido de recebimento ganha `types`. Sem ele, o serviço manda só tarefas, como antes: o app já instalado não conhece o outro tipo e recusaria a página. O cursor lembra os tipos; quem passa a pedir mais um recebe `cursor_expired` e carrega tudo de novo. O serviço sobe antes do app.
- **Um dia é um campo do hábito** na cópia (`day_2026_03_16`), como no comando. A marca se identifica por hábito e dia, e duas do mesmo dia dão uma.
- **Na fila, cada dia anda sozinho.** O catálogo marca `marcarDia` e `desmarcarDia` como `porCampo`: a marca que o serviço recusa não segura as dos outros dias, e a escolha da pessoa alcança só o dia dela.
- **O dia vai no comando**, no fuso da conta, na hora do clique. Marca feita ontem sem rede entra em ontem. Dia que o serviço ainda não tem, como o de um relógio adiantado, fica na fila como marca parada, com o motivo na tela.
- **Vale a última ação que o serviço recebeu** ([ADR 0031](0031-marca-de-habito-vale-o-ultimo-pedido.md)). Isto não é conflito: o aparelho que tinha confirmado o dia avisa que ele mudou em outro lugar, quando a leitura passa da versão do recibo.
- **Criar, editar, pausar e arquivar pedem internet.** O ticket não os pede.

## Consequências

- O módulo de Hábitos ganha a porta `local.ts` e passa a usar `packages/sync`. Nenhuma relação nova entre módulos.
- A exportação da cópia do Mac segue só com tarefas, e a contagem de envios dela inclui as marcas.
- O aviso de "mudou em outro lugar" fica em memória: fechar o app o perde, e a tela já mostra o que vale.
