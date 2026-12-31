# 0129 · Identidade OFX na prévia de extrato

27/12/2026. Decisão para MC20-02; confirmação e reversão continuam desativadas pelo ADR 0087.

## Decisão

O OFX é lido no serviço, em memória, pela mesma rota e conferência do CSV. O arquivo é texto não confiável: no máximo 2.000.000 bytes, 5.000 transações, 100.000 nós, profundidade 64 e 4.096 caracteres por campo; banco, agência, conta e FITID têm teto de 255 caracteres. O leitor aceita OFX 1 SGML e OFX 2 XML, as codificações já documentadas, data civil com horário e fuso e somente BRL. Nenhum DTD ou entidade externa é resolvido. Descrição e valor não entram em diagnósticos.

A identidade é instituição, agência quando presente e conta. A prévia só informa se ela corresponde, diverge ou ainda não foi confirmada; não entrega os identificadores à página e não grava nada. A migração reserva os identificadores para a confirmação futura e a cópia de dados; não confirma a identidade nem cria linhas ou lotes. Se a identidade do arquivo não coincide com a conta antes confirmada, a prévia avisa e não usa o FITID para reconhecer linhas.

FITID só identifica uma linha quando aparece uma vez no arquivo, é válido e há exatamente uma linha ativa anterior com a mesma identidade, dia e valor. Descrição pode mudar. FITID ausente, grande, repetido ou reaproveitado com outro dia ou valor não basta: a conferência recua para conta, dia, descrição, valor e ocorrência, como no CSV. A correspondência por FITID reserva a ocorrência histórica antes da comparação por descrição: nenhuma ocorrência anterior reconhece duas linhas da prévia, independentemente da ordem. Isso preserva linhas iguais e reconhece extratos dos dois formatos. Mesmo uma coincidência de FITID, dia e valor não prova que o banco nunca reutilizou o número; não há medição de bancos reais nesta entrega.

As colunas são protegidas pelas mesmas políticas por titular e entram no inventário, cópia, exclusão e recuperação. Na exportação para planilha, identificadores também são protegidos contra fórmulas. Valores ocultos não expõem as linhas nem a situação da identidade. A confirmação e a reversão exigem a decisão de proveniência e concorrência registrada no ADR 0087; a identidade inicial só poderá ser guardada quando houver caminho seguro aprovado.

## Prova e limites

As provas sintéticas cobrem SGML, XML, acentos, fuso, centavos, limites, moeda, ausência de acesso a rede, isolamento, FITID reutilizado e comparação com CSV. A resposta do Mac passa pelo mesmo formato da prévia. As provas e as capturas nos dois temas aguardam a infraestrutura e o responsável; não foram executadas neste andar.

O formato segue a [especificação OFX 2.2 da Financial Data Exchange](https://www.financialdataexchange.org/common/Uploaded%20files/OFX%20files/OFX%202.2.pdf), conforme a fonte oficial consultada para o leitor em 27/12/2026 e registrada no README de Finanças.
