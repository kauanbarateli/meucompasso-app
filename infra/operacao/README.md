# Relatório local de consumo

`node infra/operacao/consumo.ts <amostra.json>` lê somente as cotas versionadas e a amostra indicada; não se conecta a serviços nem ao banco. A saída padrão é JSON. Alertas de limiar usam a entrega de diagnóstico e saem na saída de erro: integrar um destinatário operacional ainda é necessário.

A amostra traz `data`, `fim_do_ciclo` exclusivo, `dias_observados`, `pessoas_projetadas` e `medidas`. Cada medida usa o `id` da cota como `recurso`, `atual` como consumo total do fornecedor no ciclo, `compartilhado` como consumo sem pessoa na janela observada, `por_pessoa` como lista de `{ referencia, quantidade }` nessa janela e `natureza` como `medido` ou `estimado`. `null` representa ausência de medição, nunca zero. Em cotas de estoque contínuo, as quantidades por pessoa são crescimento observado, não o estoque atual. As referências são UUIDs trocados, não nomes.

`primeira_cota` compara apenas as cotas com previsão: quando `comparacao_completa` for falso, outra cota sem previsão pode acabar primeiro. A previsão presume que o ritmo observado se mantém e não é garantia. A capacidade projetada considera somente o período restante informado.

A amostra pode incluir `atividade`, resumo produzido pelo medidor de atividade. Ele une janelas de atividade com o tempo de inatividade configurado, atribui o começo da janela à referência observada e separa atividade sem titular. É uma estimativa, não a medição do provedor; eventos perdidos, múltiplas instâncias, sondas e horas anteriores à primeira observação podem mudar o resultado. O medidor não consulta nem acorda o banco. A ligação às visitas e consultas reais ainda falta; não há horas de produção medidas aqui.

Os totais diários de `account_usage` são produzidos pela entrega de diagnóstico existente e permanecem privados na operação. A passagem desses totais para a amostra local ainda não está implementada; uma leitura de banco feita apenas para medi-los poderia acordá-lo e não deve ser agendada.

## Cenário de referência com 100 pessoas

Isto é uma projeção, não uma medição. Suponha a sonda de saúde do OP-02 ativa continuamente a cada minuto, banco já acordado, escala fixa de 0,25 CU e ciclo de 30 dias. A sonda impede o repouso de cinco minutos; nesse cenário, as consultas das 100 pessoas provocam **zero despertares adicionais por dia** depois da partida, embora o banco fique acordado 24 horas por dia. A 0,25 CU, isso representa **6 CU-h por dia** e **180 CU-h por ciclo**, ou **180% da franquia Neon de 100 CU-h**. A cota de processamento do Neon é ultrapassada por volta do 17º dia. Não é possível afirmar que ela seria a primeira a estourar sem medições das outras cotas.

Sem a sonda, o número de despertares depende da distribuição dos pedidos: se todos os aparelhos sincronizassem juntos uma vez por hora, seriam cerca de 24 despertares por dia e 2 horas acordado por dia, desde que nenhum outro pedido estenda as janelas. Com pedidos espalhados, podem se sobrepor e manter o banco acordado. A contagem real e a capacidade usada não foram medidas. Fontes e data constam em `cotas.json` e no [ADR 0084](../../docs/adr/0084-consumo-e-cotas.md).
