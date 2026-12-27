# Sincronização Google por calendário

Cada calendário escolhido tem trabalho e cursor próprios. A leitura busca todas as páginas antes de publicar eventos e cursor na mesma transação. Se o cursor vencer, uma carga completa substitui somente a cópia daquele calendário; se uma página falhar, a cópia anterior e o cursor ficam intactos. A geração da conexão, a escolha do calendário e a permissão local são conferidas antes de publicar.

O evento é identificado pelo titular, calendário e identificador da origem. Séries guardam a regra; exceções guardam a série e o início original, inclusive cancelamentos. Dia inteiro é data civil, separado do instante; o fuso recebido é preservado. Desligar a Agenda ou desmarcar o calendário apaga a cópia correspondente e invalida resultados em curso.

A janela aprovada começa doze meses antes e inclui o futuro. A limpeza diária remove eventos únicos vencidos e agenda a conferência das séries. Para uma série com UNTIL definitivamente anterior ao corte, considera também sua duração e apaga sem chamar a origem. Para COUNT ou fim não determinado, consulta a primeira ocorrência depois do corte. Sem ocorrência, apaga a série; com ocorrência, mantém e agenda a próxima conferência para a data do término mais doze meses. Falha, limite ou calendário indisponível conservam a série para nova tentativa no dia seguinte. Uma exceção ainda na janela não é apagada junto com a série. O agendamento consulta periodicamente e isola a falha de cada calendário. A leitura usa o escopo de eventos somente leitura, além do escopo da lista, e provedor externo é sempre simulado nos testes.

A última leitura dos eventos por uma tela fica em um campo técnico da conexão, atualizado no máximo a cada dez minutos e omitido da cópia da pessoa. A própria consulta retorna a cópia disponível e adianta o trabalho pendente dos calendários cuja última conferência passou de quinze minutos, sem criar outro trabalho vivo. A próxima conferência fica em quinze minutos após leitura recente (menos de trinta minutos), uma hora após leitura nas últimas 24 horas e seis horas nos demais casos.

## Falha isolada e atraso à vista

A falha de um calendário não segura os outros: cada um conta as próprias falhas e espera de 1 minuto a 6 horas, crescendo a cada uma. Se o erro não for resposta do Google e a fila esgotar as tentativas, o calendário não para de vez: conta mais uma falha, descarta a carga pela metade e volta depois da espera dele. Abrir a tela não antecipa nenhuma dessas esperas.

Está atrasado o calendário com falha contada ou com pedido em repetição. Conexões mostra, na linha da conta, o nome de cada um e desde quando: a última leitura completa ou, sem nenhuma, a escolha. Reconectar uma conta zera a espera e pede de novo só os calendários dela; desmarcar e marcar um calendário recomeça só ele. Nada disso pede coluna nova.

