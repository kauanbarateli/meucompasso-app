# Duas versões da mesma nota

27/12/2026. Escrito com o ticket MC07-03; as provas ainda não rodaram.

## Decisão

- **Quem chega primeiro fica na nota.** O envio que parte de uma versão antiga é recusado (`versao_antiga`), como já era.
- **O texto recusado vai num segundo comando** (`guardarVersaoDaNota`), com identificador próprio e guardado antes do envio, para `note_versions`. Ele só sai do aparelho depois do recibo desse comando. No Mac, o identificador deriva da operação recusada: refazer depois de uma queda não cria uma segunda versão.
- **Escolher leva a versão da nota e a da recusada.** Uma terceira edição no meio recusa a escolha, e a tela relê.
- **Três saídas:** ficar com a da nota, ficar com a outra, ou duas notas. O que sobra fica 30 dias no mesmo registro, volta como nota e sai pela limpeza.
- **A diferença é por bloco e por palavra,** calculada no aparelho (`dominio.ts`), sem biblioteca, e dita por texto e sinal além do destaque.
- **A versão guardada é texto da pessoa:** entra na cópia dos dados, na exclusão da conta, na cópia de segurança, no isolamento e na cópia do Mac.
- **Escolher precisa do serviço.** Sem internet, o Mac mostra as duas versões e não grava a escolha.

## O que se perde

- O serviço não junta parágrafos sozinho: duas mudanças em lugares diferentes da nota também pedem escolha.
- No navegador, até o rascunho protegido (MC02-08) entrar no sistema, o que segura o texto entre a recusa e o segundo comando é o aviso de texto por salvar. Fechar a página ignorando o aviso perde a versão recusada.
- A comparação desiste do detalhe por palavra quando os textos divergem demais, e marca o bloco inteiro.
