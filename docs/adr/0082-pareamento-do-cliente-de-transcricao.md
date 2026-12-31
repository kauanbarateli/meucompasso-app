# Pareamento do cliente de transcrição

O serviço cadastra o cliente nativo de transcrição com retorno em loopback e código com PKCE. A lista de capacidades é própria: publicar transcrições confirmadas, consultar recibos e solicitar retirada. A autorização delegada não é sessão de primeira parte e não recebe as capacidades do aplicativo do Mac. A retirada continua reservada ao ticket próprio.

A credencial fica vinculada ao aparelho e à geração da concessão. A transação de publicação confere a credencial, a concessão, as capacidades e o aparelho, conservando os bloqueios até gravar. Encerrar o aparelho impede novos envios sem apagar as transcrições já recebidas. Reconectar exige nova autorização. A consulta curta informa o nome, o e-mail mascarado ou ausente, as versões aceitas e o último recebimento daquela conta e cliente; o registro atual não distingue qual aparelho fez o envio.

A seção Dispositivos foi registrada por Reuniões e mostra somente conexões de transcrição porque a página geral de aparelhos do Mac ainda não existe. Isso mantém o encerramento junto à capacidade que ele protege, sem conceder ao cliente de transcrição acesso a dados de outras áreas. Quando os aparelhos do Mac entrarem na página, a casca deve reunir as duas fontes em uma seção de conta compartilhada, com rótulos e ações específicos para cada tipo; a migração da propriedade entre módulos exige sua decisão de fronteira e preserva a revogação e o isolamento de cada conta.

Um aparelho sem contato por 30 dias aparece com acesso vencido. A pessoa pode encerrá-lo; a cópia da conta conserva os metadados do aparelho. A tela informa que áudio, gravações e reuniões não confirmadas não são enviados.
