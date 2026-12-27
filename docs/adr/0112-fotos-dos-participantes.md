# Fotos autorizadas dos participantes

A autorização de fotos é independente da Agenda e vinculada à mesma conta conectada. Nesta entrega existe apenas o provedor simulado, com alcance próprio: nenhum adaptador consulta contatos ou imagens reais. A autorização da Agenda não pede esse alcance.

A Agenda informa à montagem se a conexão ainda está visível; a porta de Conexões falha fechada quando não recebe essa decisão. A consulta exige sessão do aplicativo com detalhes da Agenda e lê o participante pelo evento, conexão e posição, nunca por endereço enviado pela tela. Confere permissão, conta, calendário e geração antes e depois da chamada e verifica se o participante continua no evento. Um contato só tem foto com endereço completo e correspondência única; nome ambíguo, imagem padrão, falha ou demora viram iniciais.

A origem fornece bytes ao serviço, sem endereço de imagem para a página. O serviço limita o tamanho e aceita apenas assinatura e tipo PNG ou JPEG. A tela busca somente círculos visíveis, até quatro pedidos simultâneos, com prazo de dois segundos; não usa armazenamento persistente. A memória vence em dois minutos e o cancelamento descarta respostas atrasadas. Desligar ou desconectar limpa as imagens das abas da conta; na origem não há cópia persistida. Imagens não entram no diagnóstico nem na exportação.

O pedido de autorização registra a finalidade para distinguir fotos da reconexão comum. A permissão e a escolha de desligar permanecem nos dados da conexão, como os demais serviços. A inclusão de uma origem real exige implementação própria e testes de interoperabilidade, fora desta entrega.

A cópia anterior não distinguia pessoas de salas e equipamentos. Ela é conservada, mas seus participantes não são apresentados nem usados para fotos até uma leitura completa que descarte recursos. A migração reinicia o cursor dos calendários visíveis e invalida as páginas transitórias antigas; mantém esperas de erro e não apaga a cópia publicada.
