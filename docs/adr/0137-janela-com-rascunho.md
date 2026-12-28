# 0137 · Janela com alterações por salvar

27/12/2026. Uma janela que aceita texto, números ou datas pode perder o que foi preenchido quando fecha pelo teclado, por um botão ou pelo histórico. Cada módulo também vinha tratando o foco e o bloqueio de envio de uma forma.

## Decisão

A peça `useJanelaComRascunho`, de `@app/cliente/interface`, coordena o diálogo com o histórico, pergunta antes de descartar, devolve o foco ao campo e avisa ao sair da página. A tela fornece `mudou()` e `ocupado()`; `mudou` lê o valor atual na hora da saída, inclusive antes de uma atualização de estado desenhar. A peça não recebe nem armazena o conteúdo. O componente visual `PerguntaDeDescarte`, de `@app/ui`, usa os botões e a apresentação existentes.

A janela chama `fechar` no Escape, X e Cancelar, `finalizar` no evento `close`, e `salvo` somente depois do recibo aplicado. O último pedido continua pendente enquanto a casca cobre a tela e termina quando ela volta. O formulário permanece montado enquanto a pergunta aparece. Escolhas sem texto ou conteúdo por salvar não usam a peça só para perguntar; salvamento automático e rascunhos protegidos mantêm suas próprias regras.

## Limites

A peça não persiste o conteúdo e não substitui a recuperação protegida; tampouco garante que um pai que desmonte a janela por conta própria conserve o formulário. Em formulários controlados, a leitura de `mudou` deve consultar o campo atual ou uma referência alterada na própria entrada, nunca uma cópia sincronizada depois por efeito. A verificação em navegador e nas cascas continua necessária.
