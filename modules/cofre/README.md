# Cofre

Configura a senha própria do Cofre e exige confirmação da chave de recuperação antes do primeiro item. Também recupera o acesso, troca as duas vias sem recifrar itens e permite recomeçar após confirmação com a senha da conta. As cascas são as únicas dependentes do módulo. A configuração fica pendente no servidor quando a pessoa sai antes de confirmar.

- `dominio.ts` normaliza e valida a senha. `contrato.ts` confere os campos e o formato aceito.
- `interface.tsx` monta a experiência e executa a criptografia no aparelho. A implementação segue o formato 1 de [PR-08](../../docs/provas/PR-08/desenho.md), com WebCrypto e trabalhador dedicado usando `hash-wasm` 4.13.0, de Dani Biró, sob licença MIT.
- `servidor.ts` abre cada envelope só depois de contar e conferir o verificador; a prova própria gera passe curto preso à sessão, ao Cofre e à geração. Bloquear revoga os passes. Sem a lista `COFRE_CONTAS_DE_TESTE` de UUIDs separados por vírgulas, a consulta e os comandos são invisíveis para todas as contas.

No Mac, a ponte limita a consulta aos campos públicos previstos e substitui as frases dos recibos por textos locais, para não repassar conteúdo inesperado do serviço. A conferência exata de formato e custo segue na página, antes da derivação; a filtragem da ponte não autentica o serviço.

Os campos do Cofre pedem ao navegador que não complete, corrija nem verifique ortografia durante a digitação. A página mantém segredos só em memória. Na configuração não recebe a senha da conta e não consegue compará-la com a senha do Cofre; no recomeço, a pessoa digita a senha da conta para confirmar a ação. O app instalado depende da sessão de primeira parte de MC02-02. Antes de oferecer a chave nova, o aparelho reabre as duas vias com as credenciais novas. A chave exibida é ocultada após cinco minutos. A troca só grava após a confirmação da nova chave; uma resposta perdida é repetida com o mesmo identificador. Sem senha e sem chave, recomeçar apaga os itens e aposenta o Cofre de forma irreversível. A aprovação para uso real depende de MC27-04.

Testar o contrato com `pnpm vitest run modules/cofre/tests/formato.test.ts` e a API com `pnpm vitest run apps/web/tests/cofre.banco.test.ts`. Os vetores reutilizam o pacote criado por `node modules/cofre/tests/empacotar-vetores.ts <pasta-temporaria> --somente-empacotar`. É possível testá-lo com `node modules/cofre/tests/trabalhador-empacotado.ts <pasta-temporaria>` sem abrir navegador. No Mac, compile `docs/provas/PR-08/verificador/mac/webview.swift` para `<pasta-temporaria>/webview`. Rode `node modules/cofre/tests/empacotar-vetores.ts <pasta-temporaria>` pela fila para executar Chromium, WebKit e WKWebView e guardar as capturas sintéticas.

A cópia geral da conta não inclui os dados desta área: o acesso exige desbloqueio próprio. A exclusão da conta continua removendo-os. A exportação própria depende de uma forma de abertura aprovada.

Cada aba conta sua própria inatividade e se bloqueia após cinco minutos sem uso, sem chamar o serviço; o passe expira por seu próprio prazo. A releitura e a gravação tentam renovar o passe recusado. Bloqueio explícito, saída, troca de conta, proteção da casca e alteração do Cofre continuam protegendo as outras abas. Veja [ADR 0139](../../docs/adr/0139-bloqueio-do-cofre-por-aba.md).

A restauração de item excluído em até 30 dias foi proposta no ticket, mas não é critério de aceite: os envelopes excluídos permanecem cifrados por esse prazo, sem restauração na interface desta etapa.

No retorno do onboarding, uma marca fixa no endereço só habilita a volta à configuração. A situação confirmada vem da consulta do Cofre, não da marca. Ameaça: tomar uma navegação como prova de configuração. Motivo: o botão de continuidade só aparece após confirmação real. Limite: sair antes preserva a configuração pendente e volta à mesma etapa; o endereço não comprova que a pessoa concluiu o Cofre.
