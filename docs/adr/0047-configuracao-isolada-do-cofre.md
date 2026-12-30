# Configuração isolada do Cofre

**Confirmado no MC27-01.** O formato 1 segue o PR-08, com Argon2id em trabalhador por derivação, WebCrypto e a lista fechada de custos. A senha, a chave escrita e os grupos de confirmação ficam na página. A lista de contas sintéticas é configurada no servidor.

| Ameaça | Motivo da decisão | Limite |
|---|---|---|
| Extensão, medição de uso ou código da página lendo a senha | A navegação web para o Cofre é uma página inteira, com política de conteúdo própria. A derivação tem um trabalhador novo, encerrado ao concluir ou ao cancelar. O cliente descarta referências ao sair | JavaScript não garante apagar strings da memória. Uma extensão com acesso à página ou quem controla o código servido ainda pode ler o que foi digitado |
| Cliente delegado tentando usar o Cofre | O caminho comum do ADR 0017 aplica `soNoAplicativo` sem capacidade delegável. Busca, Painel, vínculos, avisos e assistente ficam fora do módulo. Contas fora da lista e clientes de fora recebem a resposta e o diagnóstico da operação inexistente | A sessão de primeira parte usa o cookie web ou um aplicativo da lista fechada com aparelho válido, conforme o ADR 0029. A identidade marca `doAplicativo` e confirma a origem do Mac pelo aparelho cadastrado. O canal informado pelo cliente não concede acesso |
| Pedido atrasado depois de uma retomada ou troca de conta | A API limita as linhas ao titular nos filtros e no banco. A confirmação nomeia o Cofre atual e a revisão. A aposentadoria e a nova configuração acontecem na mesma transação, sob o contador do titular | O servidor aceita a confirmação emitida por um cliente com sessão completa e a revisão correta. A conferência dos grupos é responsabilidade da página |
| Exposição no recibo, no diagnóstico ou no diário | Os campos cifrados e os parâmetros de derivação são sigilosos. O diário interno recebe metadados da mudança e a consulta de situação devolve os parâmetros públicos do formato | A cópia local do Mac e os clientes delegados não recebem o diário. A exportação dos envelopes depende da decisão de LG-01 |
| Perda da senha e da chave | A pessoa confirma que guardou a chave separada do aparelho. Recomeçar uma configuração pendente cria outro Cofre e aposenta o identificador anterior | Copiar, imprimir e baixar saem deliberadamente da página por ação da pessoa. A chave que já foi impressa ou gravada não pode ser recolhida |
| Troca concorrente ou resposta perdida | Um comando exige o verificador da via, a prova da chave e a revisão exata; grava as duas vias e revoga os passes no mesmo compromisso. A repetição busca o recibo pelo identificador original antes de verificar a credencial antiga | A página mantém o pedido apenas em memória. Depois de fechá-la, a pessoa precisa ter guardado a chave nova e a anterior até saber qual vale |
| Recomeço indevido ou confirmação vencida | A ação é reservada à primeira parte, pede confirmação explícita e senha da conta, limita tentativas por titular e reconfere senha e sessão ou aparelho sob trava na mesma transação da exclusão | A operação é irreversível; uma pessoa que possua a sessão e a senha da conta pode apagar os envelopes. Os itens não são recuperáveis pelo suporte |
| Roubo ou adivinhação de credenciais | O servidor reserva e grava a tentativa antes de conferir a prova; a troca usa o mesmo contador da abertura pela mesma via | A reserva sobrevive a falhas, e pode impor espera ao titular. A proteção não impede ataques no próprio aparelho comprometido |

O registro do comando usa um identificador de configuração separado do `vault_id`. Isso preserva o recibo e permite rejeitar o reaparecimento de um `vault_id` aposentado mesmo quando chega num novo pedido.

Para uma senha nova, os espaços do início e do fim causam recusa explícita. Espaços no meio são permitidos e seguem a normalização do PR-08. Isso evita adotar espaços de borda por engano. A derivação preserva a normalização do formato para credenciais existentes.

A casca web desenha o Cofre pela rota genérica de páginas. O proxy descarta as políticas de conteúdo e de relatório que vierem no pedido. Só uma sessão liberada, no endereço canônico, recebe a política com nonce. Sem esse nonce, a rota devolve a página de endereço inexistente antes de consultar o serviço. O mesmo nonce autoriza o estilo e o script que cobrem a página. O navegador carrega o componente do Cofre sob demanda quando o documento do Cofre tem o nonce.

Todos os arquivos de `/_next/static` recebem a mesma política. Ela restringe a execução ao código da própria origem com suporte ao WebAssembly e impede pedidos de rede do trabalhador. A senha segue para ele pelo canal privado do trabalhador.

A leitura de fronteiras recusa os nomes das tabelas em outras migrações, independentemente do comando. No código, cobre referências estáticas, incluindo nomes em listas SQL, acompanhamento em variáveis locais e importações identificáveis. Nomes calculados em execução, valores recebidos de outro arquivo e SQL montado por funções ficam sujeitos à revisão.

## Pendências

- O Mac deve guardar a conta, o `vault_id` e o custo conforme a seção 8 de PR-08.
- O passe de MC27-02 precisa incluir o `vault_id`, pois `generation` volta a 1 quando nasce outro Cofre.
- A decisão sobre compromisso de chave do AES-GCM fica com a pessoa especialista, antes que haja item gravado. Até essa decisão, nenhum item real entra no Cofre.

Na recuperação ou troca voluntária, o aparelho abre o envelope anterior e prepara localmente duas vias novas para a mesma chave de itens. A chave de recuperação nova é mostrada e confirmada antes da gravação. Os envelopes e verificadores mudam juntos, com nova geração; os itens não são recifrados. O comando de recomeço usa `vault_id` como identificador público da operação, aposenta-o e apaga os itens e a configuração na mesma transação. A prova da senha da conta fica apenas no processo; recibo e diagnóstico não a carregam.

Ao recomeçar, a confirmação da escrita solicita um aviso genérico de segurança ao endereço da conta pela fila existente. O aviso não contém itens, provas nem credenciais. A escrita não depende do correio; uma falha antes de colocar a mensagem na fila pode deixar o aviso sem entrega, e a fila repete os envios que ela já recebeu.
