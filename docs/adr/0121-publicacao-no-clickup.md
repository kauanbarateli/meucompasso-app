# 0121 · Publicação e anotação em tarefa do ClickUp

Estado: em implementação.

A anotação particular pertence à conta e ao vínculo local da tarefa, continua após a desconexão e não é enviada ao ClickUp. Tem versão própria, isolamento por titular e participa da cópia e da exclusão da conta.

Comentário e criação são propostas da operação externa confirmada do ADR 0020. O conteúdo confirmado é o conteúdo enviado; a confirmação precisa identificar a conta, o destino e as pessoas que podem receber avisos. Campos obrigatórios e responsáveis são consultados na origem. Escolha única, etiquetas, data, caixa de marcar, dinheiro, endereço, e-mail e telefone são preenchidos aqui; os tipos que exigem outra tela são recusados antes do envio, com o nome do campo e caminho para o ClickUp. Nomes de responsáveis e acompanhantes devolvidos pela tarefa ou pela lista aparecem na confirmação e só permanecem no conteúdo da operação. Quando a origem não os devolve, a confirmação informa que os nomes não estão disponíveis. A criação não acrescenta uma tarefa atribuída exclusivamente a outra pessoa à lista pessoal.

**Acesso.** A anotação particular e as consultas de opções do aplicativo exigem `clickup.anotacoes`; a proposta de publicação continua com `clickup.escrever`. O agente de fora recebe, se a pessoa autorizar, `clickup.ler` somente para a projeção das tarefas trazidas (ADR 0125). Ameaça: confundir a permissão do agente com a leitura de texto particular. As operações de anotação e opções ficam reservadas ao aplicativo e não aceitam a capacidade do agente. Limite: o aplicativo precisa receber a nova capacidade no aceite; uma concessão antiga não a concede automaticamente.

O ClickUp não oferece chave de repetição segura para essas duas ações. O conector realiza uma única chamada de escrita. Uma resposta perdida não provoca novo envio. A conferência lê a identidade da conexão e a página completa da origem: só um comentário da própria pessoa com texto idêntico e instante posterior ao início do envio, ou só uma tarefa criada pela própria pessoa na lista com título idêntico e instante posterior, confirma o sucesso. Sem correspondência única ou sem página completa, a pessoa confere manualmente; texto repetido não é prova suficiente. Só uma decisão posterior explícita pode iniciar outra proposta.

As leituras feitas antes do envio têm prazo próprio de 10 segundos, menor que o da chamada: origem muda na leitura vira espera, porque nada saiu. A releitura pedida pela pessoa só vale enquanto há trabalho vivo para levá-la; sem ele, a operação volta a ser uma proposta comum. Durante a releitura não se confirma, e cancelar continua valendo.

Nenhum texto, nome ou credencial entra em diagnóstico. Os testes usam somente simulador e dados sintéticos. O funcionamento com o serviço real não foi medido.
