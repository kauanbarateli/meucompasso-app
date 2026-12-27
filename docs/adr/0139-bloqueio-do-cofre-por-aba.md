# 0139 · Inatividade do Cofre por aba

27/12/2026. Decisão para COFRE-ABAS-E-BUSCA.

## Problema

Cada aba mantém seu próprio Cofre aberto, rascunho e relógio de atividade. Ao vencer a aba parada, transmitir seu bloqueio para todas apagava uma edição ainda em uso em outra aba, mesmo que ali o prazo de inatividade não tivesse vencido.

## Decisão

O prazo de cinco minutos é independente por aba. Ao vencer, a aba interrompe seu trabalho, descarta as referências da abertura e bloqueia seu Cofre sem transmitir o bloqueio às outras. Uma aba que continue ativa preserva a edição; ela também bloqueia quando completar cinco minutos sem atividade própria.

O bloqueio explícito, a proteção da casca, a saída e a alteração da conta ou do Cofre preservam as proteções existentes entre abas. Uma troca de senha ou geração que altere o Cofre continua invalidando a abertura anterior. O vencimento por inatividade não envia pedido ao serviço: o passe já tem validade limitada e expira, sem invalidar os passes das outras abas. Em uma releitura ou gravação que receba recusa de passe, a aba aberta tenta renová-lo com a prova que ainda mantém em memória; se não conseguir, informa a falha e permite nova tentativa.

## Prova e limite

`apps/web/roteiro/cofre-regressao.ts` abre duas abas, dá atividade à segunda depois de dois minutos, confere que o vencimento da primeira preserva o texto da segunda e avança até o vencimento próprio dela. O roteiro também confere que o vencimento não chama o serviço e que uma releitura com passe vencido o renova ou permite nova tentativa. O caso de bloqueio explícito em outra aba continua no mesmo roteiro. As provas aguardam execução no GitHub.

Descartar referências limita o que a página mantém acessível, mas não garante sobrescrever a memória do JavaScript, como documentado no [desenho PR-08](../provas/PR-08/desenho.md#d14--memória-e-bloqueio).
