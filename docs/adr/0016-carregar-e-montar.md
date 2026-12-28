# Toda consulta separa carregar de montar

**Proposta.** *Carregar* sabe onde estão as linhas e existe uma vez para o servidor e outra para a cópia local. *Montar* agrupa, ordena e soma, e existe uma vez só. Sem essa divisão, as duas cascas acabariam com duas versões de cada regra de exibição. Um teste de paridade compara os dois resultados sobre os mesmos dados sintéticos.
