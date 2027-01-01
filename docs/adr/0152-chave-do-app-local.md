# 0152. Chave do banco do app local durante a prova sem conta

Decisão de 1º de janeiro de 2027 para o MS-81, limitada ao app local e aos dados sintéticos desta etapa. Mantêm-se os ADRs 0029 e 0039 no aplicativo conectado.

## Medição

Em `so-mac-swift-ms81-chave`, o Mac descartável do GitHub executou dois binários diferentes com assinatura local, sandbox, mesmo identificador, requisito designado e caminho. A primeira versão guardou no Chaveiro uma chave aleatória, conferiu o conteúdo e leu outra vez em processo novo. A segunda recebeu OSStatus −25293. As duas mantiveram a interação do Chaveiro desativada. Isso demonstra falha da leitura silenciosa. A sonda não exibe diálogo nem determina qual pergunta apareceria com a interação permitida. O teste específico registra esse resultado na configuração medida. Outra política de assinatura pede uma nova medição.

## Decisão

A primeira abertura prepara num diretório privado novo uma chave aleatória de 256 bits e o banco com os marcadores e a revisão. A publicação do diretório usa renomeação exclusiva no mesmo volume. O arquivo da chave é criado com modo 0600, a pasta com 0700. A leitura rejeita link, arquivo de outro usuário, permissões ampliadas e tamanho errado. Com a pasta já existente, não se cria chave, arquivo de banco ou esquema. Uma falha é mostrada para a pessoa. Um diretório temporário interrompido antes de conter qualquer gravação confirmada pode permanecer no disco.

A única conexão da janela passa por um ator. Continua valendo a transação do motor, inclusive a troca da revisão. O WebKit só recebe as linhas pedidas. A chave não é parte da ponte, da página, do pacote distribuído ou dos registros de diagnóstico.
## Rede do WebKit

Em `so-mac-testes-app-local-ms81c` e `…ms81d`, o app sem permissão de rede não abriu a página em 45 segundos. Na segunda prova a janela abriu, mas o WebKit não chegou a pedir os dados. A [PR-01](../provas/PR-01/relatorio.md) já havia isolado essa dependência ao trocar só as permissões. Por isso a assinatura da janela inclui o sandbox e a [permissão de cliente](https://developer.apple.com/documentation/BundleResources/Entitlements/com.apple.security.network.client). O programa isolado que mede o Chaveiro continua somente com o sandbox.

A permissão de cliente permitiria conexões de código nativo. O app não inicia cliente de serviço. A origem interna usa arquivos do pacote, com `connect-src 'none'`, imagens locais ou embutidas e formulários e quadros proibidos. A navegação só aceita o documento inicial na janela principal. A prova tenta abrir uma conexão, buscar uma imagem e navegar para uma porta de escuta em loopback, com controle positivo antes de cada abertura. Ela verifica a política da página, a recusa da navegação e se a porta ficou sem conexões do app. Não mede todo o tráfego do sistema.

## Alcance

Os corpos das linhas do SQLite são cifrados e autenticados por AES-GCM com contexto de tabela, identificador e versão. Uma cópia isolada do banco não traz a chave. Esquema, identificadores, quantidade e tamanho aproximado das linhas podem ser vistos. As permissões limitam a leitura por outras contas comuns do Mac. Quem puder ler os dois arquivos, inclusive um processo com acesso aos arquivos do mesmo usuário, administrador ou cópia de toda a pasta, pode ler os dados. A proteção não impede retorno a uma versão anterior da pasta nem detecta a remoção de toda ela antes de abrir. Perder a chave impede a recuperação a partir do banco sozinho.

O armazenamento mantém a política atual de exclusão de backup. A cópia cifrada com recuperação é outra etapa. O Cofre terá proteção e revisão próprias. Esta decisão não autoriza usar segredos nem dados reais na prova.
