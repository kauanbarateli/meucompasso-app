# Conexão e calendários do Google

Documentação do Google consultada em 26 de dezembro de 2026.

A conexão usa o identificador permanente `sub`. O e-mail identifica a conta para a pessoa e pode mudar. [OpenID Connect do Google](https://developers.google.com/identity/openid-connect/openid-connect).

A menor permissão para listar os calendários é `calendar.calendarlist.readonly`. O adaptador percorre as páginas antes de devolver a lista. Uma falha conserva a última lista válida no serviço que o chama. [Referência de CalendarList.list](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list).

O acesso fora da sessão depende da autorização `offline`. Um projeto externo do Google em modo de teste emite tokens de renovação que vencem em sete dias quando o acesso inclui calendários. [OAuth para aplicações web](https://developers.google.com/identity/protocols/oauth2/web-server#offline) e [validade de tokens de renovação](https://developers.google.com/identity/protocols/oauth2#expiration).

## Titulares independentes

Cada titular tem uma vaga Google. A trava do titular também impede que dois retornos abertos antes da primeira conexão ocupem duas vagas. A mesma identidade Google pode ser conectada por dois titulares. Cada titular tem conexão, credenciais cifradas e cópia de calendários próprias. Leituras, publicações e remoções usam o titular da sessão. A tela de Conexões só recebe dados da própria conta.

Desconectar sempre pede a revogação ao Google e remove a cópia local. O Google confirma que a revogação retira os escopos daquela identidade para todo o projeto OAuth e invalida os tokens de acesso e renovação de todos os clientes daquele projeto para aquela identidade. A invalidação pode demorar a se propagar. Se a credencial de outro titular cair, o aplicativo descobre na próxima renovação daquela conexão e mostra o pedido normal de reconexão, sem indicar o que ocorreu em outra conta. [Revogação no Google](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke).

## Identidade na troca

O adaptador lê o `sub` do `id_token` recebido diretamente do endpoint HTTPS de troca do Google, autenticado pelo cliente e com redirecionamentos recusados. Confere emissor, destinatário, validade e nonce do token e usa o e-mail só como rótulo. O nonce é o desafio PKCE único do pedido, conferido novamente a partir do verificador guardado. A identidade chega na própria troca. O endpoint `userinfo` permanece na confirmação da revogação, pois a origem pode levar algum tempo para encerrar o acesso após aceitar o cancelamento. [ID token no fluxo de servidor do Google](https://developers.google.com/identity/openid-connect/openid-connect#obtainuserinfo).

Se a troca emitir uma credencial mas o ID token não identificar uma conta válida, o retorno de Conexões pede para tentar de novo e encerra o pedido. Nenhuma conexão ou credencial daquela troca é gravada. Sem identidade, a credencial só é revogada se não houver conexão Google protegida nem outro pedido Google em andamento. Nos demais descartes, uma conexão protegida da mesma identidade ou outro pedido impede a revogação: o segredo é descartado e o diagnóstico conta o caso por serviço, sem dados da conta. Uma trava transacional ordena a criação de pedidos e a decisão de revogar. Uma função restrita no banco responde apenas se há proteção, sem devolver dados de outra conta. A ausência de identidade exige uma verificação conservadora de todas as conexões Google.

## Revogação sem transação aberta

Nenhuma chamada de revogação segura transação nem trava. Antes de chamar, fica anotada a intenção: o trabalho da fila em curso ou, na troca sem identidade, o pedido marcado por um prazo curto. A transação fecha, o provedor é chamado e o resultado é gravado em outra. Enquanto há intenção válida do Google, de qualquer conta, ninguém começa uma autorização Google nova: o pedido responde que não foi possível concluir agora. Outra função restrita no banco responde só se há revogação no ar. Se a gravação de uma credencial falhar, a compensação não chama o provedor: anota a revogação, e a fila chama.

Ameaça: uma autorização nova nascer durante a revogação e cair junto dela, ou um provedor lento segurar travas de outras contas. Limite: com o banco ou o cofre fora na compensação, o acesso não é revogado e o diagnóstico conta o caso. Um processo que morre no meio de uma revogação da fila deixa o Google sem autorização nova até a posse vencer.
