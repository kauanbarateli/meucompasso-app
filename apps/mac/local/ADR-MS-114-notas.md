# ADR MS-114 · Notas locais em Markdown

Decisão de 01/01/2027 para o app local. Complementa o [ADR 0152](../../../docs/adr/0152-chave-do-app-local.md).

## Arquivos e privacidade

O arquivo Markdown é a fonte da nota. O texto, o cabeçalho, o título no nome do
arquivo, os nomes dos cadernos, os horários e o tamanho ficam legíveis para
quem puder acessar a pasta. Isso inclui notas movidas para `.excluidas`, cópias
de conflito e temporários. A troca de arquivo não cifra nem apaga com segurança
os bytes da versão antiga. Um serviço que copie ou sincronize a pasta também
pode levar o texto. O MindSail não envia esses arquivos pela rede. O uso do
Time Machine depende da configuração do Mac e da pasta. Não é uma garantia de
restauração. Senhas pertencem ao Cofre.

A chave dos valores do banco continua onde está. O índice reconstruível e o
texto pendente cabem ao executor de Notas. Este componente não limpa o pendente,
não converte Markdown e não escolhe quem vence um conflito.

## Permissões da janela

O primeiro pedido de escolha abre o seletor de diretórios do macOS. A janela
sugere criar “MindSail Notas” e explica que os arquivos são legíveis. Cancelar
mantém a escolha anterior. Só a janela do app local recebe as permissões
`com.apple.security.files.user-selected.read-write` para a seleção da pessoa
e `com.apple.security.files.bookmarks.app-scope` para lembrar o acesso.
Continuam a sandbox e a permissão de cliente de rede exigida pelo WebKit.
Não são pedidas permissões gerais sobre Documentos ou outras pastas.

O marcador de acesso do sistema, o caminho e a identidade da raiz são gravados
sem cifra adicional em `notes-folder.json` no Application Support do contêiner.
O arquivo não passa pela ponte. A resolução ocorre sem diálogo e sem montar
discos. Um marcador desatualizado é renovado apenas depois de conferir o
caminho e a identidade. O app pede nova escolha em caso de falha.

Na medição em um Mac descartável, o acesso inicial de controle foi recusado.
O Finder concedeu a pasta por “Abrir com”. Um novo processo da versão 1 e
outro da versão 2 leram e escreveram pelo marcador, com identificador e
caminho iguais, assinaturas locais distintas e sem nova escolha. Isso motivou
manter a pasta externa. A primeira automação do painel não confirmou a seleção.
A montagem de ensaio recebe a pasta por “Abrir com” somente na versão 1.
O tratamento desse evento de teste não entra no pacote de entrega.

## Limites de acesso

A página local só recebe situação, nome curto e caminhos relativos. A origem
precisa ser a do pacote no quadro principal. O cliente não indica um caminho
absoluto ao escolher ou mostrar a pasta. Mostrar usa a pasta validada no Finder.
A janela conectada e o canal de leitura rápida não aceitam os pedidos de notas.

Cada componente se abre em relação ao descritor do pai, sem seguir links. O app
recusa outros volumes dentro da pasta, arquivos especiais, links físicos com
mais de um nome e atalhos do Finder. A identidade da raiz usa volume, inode e
nascimento. Uma mudança pode exigir nova confirmação mesmo que o caminho seja
igual. Uma pasta ausente, trocada ou inacessível interrompe a leitura. Nunca
limpe o índice por esse motivo.

O inventário ignora nomes iniciados por ponto, salvo `.excluidas` na raiz.
Percorre cadernos existentes e só cria um nível de caderno. Confere SHA-256
sobre os bytes de cada arquivo. Uma leitura de nota grande verifica a versão
a cada bloco. Uma nota acima de 512 KiB não aceita regravação. A observação
compara metadados a cada dois segundos enquanto houver interessados. Pode
agrupar mudanças e também avisar sobre ações do próprio app.

## Gravação e limites da prova

Uma criação usa destino exclusivo. Para editar, o app escreve um temporário
irmão, sincroniza o conteúdo, confere a soma observada e troca os nomes
atomicamente. Confere a versão deslocada antes de removê-la. Se aparecer outra
edição durante a troca, tenta desfazer sem substituir uma terceira gravação.
Mover exige destino livre. A remoção definitiva só admite nota de
`.excluidas/` com a soma conferida. A tela deve confirmar o esvaziamento.
Não há remoção por idade.

O teste de interrupção mata um processo na metade da escrita no temporário.
Ele confere os nomes definitivos após a reabertura. Uma interrupção pode
deixar um temporário oculto. Não há limpeza automática desses arquivos.
Outro editor que segure um descritor aberto não é obrigado a cooperar. Não
há transação conjunta entre banco e pasta nem garantia contra queda de energia.
Se o volume não oferecer a troca atômica, a operação falha sem recorrer a uma
escrita sobre o arquivo original.

Veja o [contrato da ponte](../../../contracts/ponte-mac/v1/notas.md).
