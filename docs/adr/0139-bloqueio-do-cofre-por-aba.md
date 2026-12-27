# 0139 · Inatividade do Cofre por aba

27/12/2026. Decisão para COFRE-ABAS-E-BUSCA.

## Problema

Cada aba mantém seu próprio Cofre aberto, rascunho e relógio de atividade. Ao vencer a aba parada, transmitir seu bloqueio para todas apagava uma edição ainda em uso em outra aba, mesmo que ali o prazo de inatividade não tivesse vencido.

## Decisão

O prazo de cinco minutos é independente por aba. Ao vencer, a aba interrompe seu trabalho, descarta as referências da abertura e bloqueia seu Cofre sem transmitir o bloqueio às outras. Uma aba que continue ativa preserva a edição; ela também bloqueia quando completar cinco minutos sem atividade própria.

O bloqueio explícito, a proteção da casca, a saída e a alteração da conta ou do Cofre preservam as proteções existentes entre abas. Uma troca de senha ou geração que altere o Cofre continua invalidando a abertura anterior. O pedido de bloqueio usa o caminho já existente, que invalida os passes do mesmo Cofre, inclusive de outras abas. Uma gravação na aba ativa tenta obter novo passe com a prova que ela mantém em memória. A continuidade de uma releitura depois dessa invalidação precisa ser verificada separadamente; este caso comprova a preservação do rascunho, não a gravação nem a releitura.

## Prova e limite

`apps/web/roteiro/cofre-regressao.ts` abre duas abas, dá atividade à segunda depois de dois minutos, confere que o vencimento da primeira preserva o texto da segunda e avança até o vencimento próprio dela. O caso de bloqueio explícito em outra aba continua no mesmo roteiro. A prova aguarda execução no GitHub.

Descartar referências limita o que a página mantém acessível, mas não garante sobrescrever a memória do JavaScript, como documentado no [desenho PR-08](../provas/PR-08/desenho.md#d14--memória-e-bloqueio).
