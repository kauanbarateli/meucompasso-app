# Diário de mudanças numerado por titular

**Proposta.** Cada escrita recebe um número obtido sob bloqueio de uma linha contadora do titular. Uma sequência global é mais simples, mas uma transação lenta pode confirmar depois com número menor e o leitor pularia a mudança. O diário guarda só tipo, identificador, versão e operação, e serve à sincronização, à cópia independente e à busca.

**Época.** O diário tem uma época, que muda quando o servidor é restaurado de uma cópia. O cursor, a página de recebimento e o lote a levam. Depois de restaurar, o mesmo número de mudança ou de versão pode apontar para outro conteúdo: o cursor de outra época vence e o cliente recarrega, o lote de outra época é recusado sem recibo, e o cliente envia de novo, com a mesma operação, o que tinha recibo e ainda não aparecia na cópia. O que o aparelho já tinha visto na cópia antes de saber da restauração se perde com ela.

**Retenção.** Recibos e diário são guardados por 90 dias. Cursor anterior ao que foi podado vence e pede carga completa. O identificador da operação só evita um segundo efeito enquanto o recibo existe: o cliente não envia de novo, sem conferência da pessoa, o que foi ao servidor há mais tempo que isso, pelo relógio do servidor. Encurtar o prazo no servidor exige mudar o cliente antes.
