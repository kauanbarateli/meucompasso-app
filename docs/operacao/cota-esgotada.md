# Cota próxima ou esgotada

Para incidente em andamento, siga o [roteiro de cota esgotada](incidentes.md#cota-esgotada).

1. Confira no painel oficial do fornecedor o recurso, o período e o consumo efetivo. O relatório local usa amostras e projeções, que não substituem a medição do fornecedor.
2. Consulte a fonte e a data em `infra/operacao/cotas.json`; atualize os valores versionados se as condições oficiais mudaram.
3. Investigue uso compartilhado e anomalias sem incluir dados pessoais em registros. A sonda externa não consulta o banco; confira a distribuição das visitas e consultas antes de alterar qualquer rotina.
4. Se houver interrupção, siga o roteiro de saúde e informe o responsável. Mudanças de plano, contratação e criação de recursos externos dependem de decisão própria; não são automáticas.

Os avisos de cota são emitidos ao executar o relatório com uma amostra que atingiu o limiar. Enquanto não houver destino operacional configurado, ficam na saída de erro do comando; não há envio externo garantido.
