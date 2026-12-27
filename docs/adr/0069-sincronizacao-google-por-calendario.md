# Sincronização Google por calendário

Cada calendário escolhido tem trabalho e cursor próprios. A leitura busca todas as páginas antes de publicar eventos e cursor na mesma transação. Se o cursor vencer, uma carga completa substitui somente a cópia daquele calendário; se uma página falhar, a cópia anterior e o cursor ficam intactos. A geração da conexão, a escolha do calendário e a permissão local são conferidas antes de publicar.

O evento é identificado pelo titular, calendário e identificador da origem. Séries guardam a regra; exceções guardam a série e o início original, inclusive cancelamentos. Dia inteiro é data civil, separado do instante; o fuso recebido é preservado. Desligar a Agenda ou desmarcar o calendário apaga a cópia correspondente e invalida resultados em curso.

A janela aprovada começa doze meses antes e inclui o futuro. A limpeza diária remove o que sair da janela. O agendamento consulta periodicamente e isola a falha de cada calendário. A leitura usa o escopo de eventos somente leitura, além do escopo da lista, e provedor externo é sempre simulado nos testes.
