# Relatório local de consumo

`node infra/operacao/consumo.ts <amostra.json>` lê as cotas versionadas e a amostra indicada e faz uma leitura da tabela de totais no banco local desta cópia. Execute apenas quando precisar do relatório: essa leitura pode acordar o banco. O comando assume o papel local de operação, que só lê esses totais e não lê a correspondência com as contas. `BANCO_OPERACAO_URL`, se definido, deve apontar para um banco local e para um papel autorizado a assumir `app_operator`. Não há leitura agendada nem destino IPC. A saída padrão é JSON. Alertas de limiar usam a entrega de diagnóstico e saem na saída de erro: integrar um destinatário operacional ainda é necessário.

A amostra traz `data`, `fim_do_ciclo` exclusivo, `dias_observados`, `pessoas_projetadas` e `medidas`. Cada medida usa o `id` da cota como `recurso`, `atual` como consumo total do fornecedor no ciclo, `compartilhado` como consumo sem pessoa na janela observada, `por_pessoa` como lista de `{ referencia, quantidade }` nessa janela e `natureza` como `medido` ou `estimado`. `null` representa ausência de medição, nunca zero. Em cotas de estoque contínuo, as quantidades por pessoa são crescimento observado, não o estoque atual. As referências são UUIDs trocados, não nomes.

`primeira_cota` compara apenas as cotas com previsão: quando `comparacao_completa` for falso, outra cota sem previsão pode acabar primeiro. A previsão presume que o ritmo observado se mantém e não é garantia. A capacidade projetada considera somente o período restante informado.

A amostra pode incluir `atividade`, resumo produzido pelo medidor de atividade. Ele une janelas de atividade com o tempo de inatividade configurado, atribui o começo da janela à referência observada e separa atividade sem titular. É uma estimativa, não a medição do provedor; eventos perdidos, múltiplas instâncias, sondas e horas anteriores à primeira observação podem mudar o resultado. O medidor não consulta nem acorda o banco. A ligação às visitas e consultas reais ainda falta; não há horas de produção medidas aqui.

Com o diagnóstico ativado, a transação que já atende cada consulta ou comando agrega uma contagem diária por referência opaca, sem abrir outra conexão de medição. O relatório lê os totais entre `data - dias_observados + 1` e `data`, inclusive, e mostra consultas e comandos por pessoa. A soma alimenta a estimativa de chamadas de função; não cobre acessos anônimos nem todas as rotas do fornecedor. O total oficial e o uso compartilhado continuam dependentes da amostra. A referência não sai em registro de processo nem em resposta da API do produto.

## Cenário de referência com 100 pessoas

Isto é uma estimativa, não uma medição. A sonda externa consulta somente a página de disponibilidade e **não acorda o banco**. Com 100 aparelhos acordados ao longo de 24 horas e uma sincronização por hora, os horários dos pedidos determinam o resultado:

- Se os 100 sincronizam juntos a cada hora e não há outras consultas, são cerca de **24 despertares por dia** e **2 horas acordado por dia**, supondo cinco minutos até repousar. A 0,25 CU, são **0,5 CU-h por dia** e **15 CU-h em 30 dias**, ou **15% da franquia Neon de 100 CU-h**; essa cota não estoura nesse cenário.
- Se os pedidos chegam uniformemente a cada 36 segundos durante o dia inteiro, o banco não encontra cinco minutos livres: após o primeiro despertar, fica acordado **24 horas por dia**, consumindo **6 CU-h por dia** ou **180 CU-h em 30 dias** (180%). Nesse cenário, a cota de processamento do Neon estoura por volta do 17º dia. Não há dados das demais cotas para dizer se seria a primeira.

A atividade efetiva, as sobreposições, a capacidade e os demais recursos não foram medidos; a sonda de fora não explica essas horas. O relatório solicitado por uma pessoa pode provocar um despertar adicional. Fontes e data constam em `cotas.json` e no [ADR 0084](../../docs/adr/0084-consumo-e-cotas.md).
