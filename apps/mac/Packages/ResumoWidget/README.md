# Resumo do widget

Guarda somente contagens, e títulos de tarefas ou de compromisso próprio quando a pessoa escolhe. O arquivo versionado tem hora da cópia e prazo; uma marca separada identifica a conta e a geração. Sem marca, com conta divergente, versão desconhecida ou prazo vencido, a leitura devolve vazio. A marca sai antes do resumo ao limpar. O widget não lê banco, fila, Chaveiro nem serviço.

`ArquivoDoWidget` recebe uma pasta por parâmetro; `nil` desliga a escrita. Testes em `Tests` usam só pasta temporária sintética.
