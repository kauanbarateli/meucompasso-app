# Aviso antes de compromisso

O compromisso não é um item com prazo que se lê um por vez: o convite se repete em até três contas, as séries chegam sem as ocorrências e o que muda no calendário não passa por comando nosso. Por isso os Avisos têm uma segunda forma de fonte, `FonteDeCompromissos`, que entrega o intervalo inteiro já juntado. O aplicativo a liga com as portas da Agenda (eventos próprios, reservas e junção de convites) e de Conexões (leitura dos eventos); nenhum módulo passa a usar outro.

O identificador do aviso é um resumo do compromisso e da ocorrência original: identificador da reunião mais ocorrência, no convite; evento mais dia original, no próprio. A marca é o instante de começo, e não a antecedência: trocar a preferência move o que não tocou e não repete o que tocou.

A fila compara os próximos dois dias com o que está marcado quando um evento, uma conexão ou a escolha de calendários muda, quando uma leitura do Google publica mudança, na hora de cada toque e, havendo compromisso adiante, uma vez por dia por pessoa. Quem já tinha evento antes dos avisos entra pela limpeza diária, que passa por cada pessoa e põe na fila uma visita só. Não há consulta de minuto em minuto nem trabalho por evento. Em consequência, a central só lista compromissos das próximas 48 horas, e uma mudança feita no Google pouco antes da hora pode não chegar a tempo; Ajustes mostra a última atualização das contas.

As séries do Google se expandem por uma regra pura da Agenda. Repetição que ela não calcula vira a primeira vez só, sem erro.

Quem não tem a capacidade de ver os detalhes da agenda recebe "Compromisso às 10h", sem título. Os registros guardam só contagens de criados, cancelados e atrasados.
