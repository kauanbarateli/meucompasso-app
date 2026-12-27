# Duas versões da mesma nota

27/12/2026. Escrito com o ticket MC07-03; as provas ainda não rodaram.

## Decisão

- **Quem chega primeiro fica na nota.** O envio que parte de uma versão antiga é recusado (`versao_antiga`), como já era.
- **O texto recusado vai num segundo comando** (`guardarVersaoDaNota`), com identificador próprio e guardado antes do envio, para `note_versions`. Ele só sai do aparelho depois do recibo desse comando. No Mac, o identificador deriva da operação recusada: refazer depois de uma queda não cria uma segunda versão.
- **Um aparelho tem no máximo uma versão pendente por nota.** O que se escreve depois da recusa grava por cima dela, pelo mesmo comando e com o mesmo identificador, na pausa de sempre, até a escolha. Já escolhida, o texto novo ganha outra versão. Regravar é do aplicativo: quem é de fora só cria.
- **No Mac, toda recusa de texto vira versão**, também a de quem vinha depois de outra recusada. Mover e arquivar que estavam na mesma fila saem depois; não entrando, aparecem em Envio deste Mac. A nota aberta é avisada e passa à comparação.
- **Escolher leva a versão da nota e a da recusada.** Uma terceira edição no meio recusa a escolha, e a tela relê.
- **Três saídas:** ficar com a da nota, ficar com a outra, ou duas notas. O que sobra fica 30 dias no mesmo registro, volta como nota e sai pela limpeza.
- **A diferença é por bloco e por palavra,** calculada no aparelho (`dominio.ts`), sem biblioteca, e dita por texto e sinal além do destaque.
- **A versão guardada é texto da pessoa:** entra na cópia dos dados, na exclusão da conta, na cópia de segurança, no isolamento e na cópia do Mac.
- **Escolher precisa do serviço.** Sem internet, o Mac mostra as duas versões e não grava a escolha.

## O que se perde

- O serviço não junta parágrafos sozinho: duas mudanças em lugares diferentes da nota também pedem escolha.
- No navegador, o texto entre a recusa e o segundo comando fica no rascunho protegido só onde a pessoa o autorizou, e até 200 mil caracteres de documento. Fora disso, o que o segura é o aviso de texto por salvar, e fechar a página ignorando o aviso perde a versão recusada.
- Escolher no instante em que a rede volta pode aceitar uma terceira edição que a pessoa não viu. O que sai fica 30 dias.
- Fechado o app do Mac, ou recarregada a página no navegador, com uma versão já criada, uma recusa nova da mesma nota cria uma segunda versão, escolhida uma de cada vez.
- A comparação desiste do detalhe por palavra quando os textos divergem demais, e marca o bloco inteiro.
