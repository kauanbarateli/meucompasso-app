# 0131 · Envio confirmado pelo Gmail

Estado: implementado apenas no simulador; provas integradas pendentes. Decisão registrada em 27/12/2026.

Enviar uma mensagem é irreversível e uma resposta de rede perdida não demonstra que a mensagem deixou de sair. A pessoa deve conferir a conta, os destinatários, o assunto, o texto e os anexos antes de confirmar. A confirmação fica vinculada à revisão exata; uma edição exige outra confirmação. Rascunhos são privados à conta do aplicativo. O corpo e os endereços não entram em diário, recibo ou diagnóstico. Aplicam-se as operações externas dos ADRs 0020 e 0027.

A autorização de envio é distinta da autorização de leitura e pedida por conta no primeiro uso. A recusa não deve retirar a leitura. A composição deste ticket instala somente um transporte sintético; não há envio real nem aprovação presumida. O responsável precisará tratar a aprovação do Google antes de uma integração real.

Cada operação tem um Message-ID estável derivado da chave da revisão. A conferência procura esse identificador na caixa enviada da mesma conexão; a presença pode confirmar o efeito, enquanto a ausência não o refuta: o Google não oferece aqui um prazo comprovado para a indexação. Sem leitura ou prova, a operação continua em conferência. Não há segundo envio automático. Mensagens de resposta preservam a conversa e os cabeçalhos de referência. Uma integração real terá de verificar essa estratégia com o serviço e não pode inferir entrega ao destinatário apenas da aceitação do envio.

Anexos pertencem ao Drive próprio e somam até 15 MB; nome, tamanho e versão devem fazer parte da revisão confirmada e ser conferidos antes do envio. O rascunho fica bloqueado enquanto uma proposta ou conferência está aberta; para editar uma proposta, é preciso cancelá-la e apresentar a nova revisão. A execução verifica novamente os metadados, o tamanho e o resumo dos bytes antes de chamar o simulador. A exclusão da conta remove rascunhos e a cópia da conta os inclui.

Fontes oficiais consultadas em 27/12/2026: [envio](https://developers.google.com/workspace/gmail/api/guides/sending), [conversas](https://developers.google.com/workspace/gmail/api/guides/threads), [escopos](https://developers.google.com/workspace/gmail/api/auth/scopes) e [pesquisa de mensagens](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list). O comportamento real não foi medido.

Uma falha antes de iniciar a chamada ao Gmail, como um anexo que mudou ou saiu do Drive, é recusada como não enviada. Depois de iniciar, resposta perdida permanece em conferência. Na conferência manual a pessoa pode declarar que não foi enviada: o encerramento libera o rascunho sem reenvio. A declaração de envio confirmado remove o rascunho na mesma transação do desfecho. A escolha é uma declaração da pessoa, não prova independente do provedor.
