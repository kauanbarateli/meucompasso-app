# Cofre

Configura a senha própria do Cofre e exige confirmação da chave de recuperação antes do primeiro item. As cascas são as únicas dependentes do módulo. A configuração fica pendente no servidor quando a pessoa sai antes de confirmar.

- `dominio.ts` normaliza e valida a senha. `contrato.ts` confere os campos e o formato aceito.
- `interface.tsx` monta a experiência e executa a criptografia no aparelho. A implementação segue o formato 1 de [PR-08](../../docs/provas/PR-08/desenho.md), com WebCrypto e trabalhador dedicado usando `hash-wasm` 4.13.0, de Dani Biró, sob licença MIT.
- `servidor.ts` abre cada envelope só depois de contar e conferir o verificador; a prova própria gera passe curto preso à sessão, ao Cofre e à geração. Bloquear revoga os passes. Sem a lista `COFRE_CONTAS_DE_TESTE` de UUIDs separados por vírgulas, a consulta e os comandos são invisíveis para todas as contas.

No Mac, a ponte limita a consulta aos campos públicos previstos e substitui as frases dos recibos por textos locais, para não repassar conteúdo inesperado do serviço. A conferência exata de formato e custo segue na página, antes da derivação; a filtragem da ponte não autentica o serviço.

Nenhum segredo é guardado pelo código da página. A sessão da conta não fornece a senha da conta ao Cofre, então a comparação entre as duas senhas não está disponível. O app instalado depende da sessão de primeira parte de MC02-02. A aprovação para uso real depende de MC27-04.

Testar o contrato com `pnpm vitest run modules/cofre/tests/formato.test.ts` e a API com `pnpm vitest run apps/web/tests/cofre.banco.test.ts`. Os vetores reutilizam o pacote criado por `node modules/cofre/tests/empacotar-vetores.ts <pasta-temporaria> --somente-empacotar`. É possível testá-lo com `node modules/cofre/tests/trabalhador-empacotado.ts <pasta-temporaria>` sem abrir navegador. No Mac, compile `docs/provas/PR-08/verificador/mac/webview.swift` para `<pasta-temporaria>/webview`. Rode `node modules/cofre/tests/empacotar-vetores.ts <pasta-temporaria>` pela fila para executar Chromium, WebKit e WKWebView e guardar as capturas sintéticas.

A cópia geral da conta não inclui os dados desta área: o acesso exige desbloqueio próprio. A exclusão da conta continua removendo-os. A exportação própria depende de uma forma de abertura aprovada.

A restauração de item excluído em até 30 dias foi proposta no ticket, mas não é critério de aceite: os envelopes excluídos permanecem cifrados por esse prazo, sem restauração na interface desta etapa.
