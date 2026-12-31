# Cópia local cifrada e recebimento paginado no Mac

A regra de montagem fica em TypeScript, de acordo com os ADRs [0014](0014-motor-em-typescript.md)
e [0016](0016-carregar-e-montar.md). O servidor e a cópia de tarefas chamam as mesmas funções de
montagem. O Swift mantém o armazenamento e traz as páginas pela sessão nativa.

## Cópia e pendências

O arquivo SQLite usa AES-GCM do CryptoKit sobre cada registro. O SQLite e o CryptoKit já vêm
com o macOS. Cada gravação recebe um nonce aleatório gerado pelo CryptoKit. Titular, tabela,
identificador e versão do esquema entram nos dados autenticados. SQLite recebe só o texto
cifrado e os metadados de armazenamento. Prazos, títulos, situação e datas só entram no
filtro e na ordenação depois de decifrar. A pasta e os arquivos ficam excluídos do Time Machine.

O arquivo de pendências fica separado da cópia. Uma chave ausente ou ilegível não autoriza
substituir a geração. A recuperação cria uma geração com outra chave e conserva o arquivo
anterior quando ela contém pendências ou a contagem não pode ser lida. A pessoa consegue
saber a contagem mesmo se a chave anterior sumir. Depois de conferir e publicar a geração
nova, o app remove a pasta e a chave da anterior se a própria geração mostrar zero pendências.
Um marcador local mantém a limpeza pendente se o app fechar entre a publicação e a remoção.
Se a assinatura mudou e o macOS recusar a exclusão da chave de uma geração já publicada,
a pasta pode sair primeiro. Resta uma chave sem dados para abrir, registrada para nova
tentativa. Um preparo nunca publicado conserva a pasta e a chave até o Chaveiro permitir
a remoção da chave. A próxima limpeza tenta de novo.

O app usa o Chaveiro comum já adotado para a sessão, com o serviço próprio
`<identificador do app>.dados`. O item não sincroniza com o iCloud. Uma cópia do Chaveiro
leva o item protegido pela senha de entrada do Mac. A cifra protege os arquivos em disco e
as cópias desses arquivos. Um programa rodando com a sessão da pessoa aberta fica fora
dessa proteção. Uma linha apagada do arquivo aparece como uma tarefa a menos. Um arquivo
antigo válido colocado no lugar do novo abre com a hora que ele guardava. Quando houver
equipe na Apple, a migração para o Chaveiro deste aparelho segue o roteiro da assinatura
do app e inclui a chave dos dados. Ao confirmar a saída ou a exclusão da conta,
o app remove as chaves de todas as gerações daquele titular no serviço de dados, inclusive
a chave guardada antes de o apontador chegar ao disco.

Até o MC02-06, trocar de conta ou receber uma revogação de sessão encerra a leitura da
conta anterior, mas a cópia cifrada e a respectiva chave permanecem no Mac. A sessão
nova não pode abrir essa cópia.

## Medida da leitura nativa

Em um Mac17,3 com Apple M5 e macOS 27.2.1, `BancoLocalTests.testLeituraCifradaDeDezMilTarefas`
mediu 29,0 ms com 10 mil registros reduzidos. Na revisão de `f4a85eb`, a sonda `test7a`
mediu 58 ms para ler e gerar o JSON de 10 mil tarefas completas e 146 ms para a carga
nativa. O JSON tem 2,1 MB. A ponte vai entregá-lo em páginas de uma mesma leitura,
dentro do limite de 1 MB por resposta. O tempo até a primeira tela será medido no
ensaio do Painel.

## Diário e carga completa

A mesma transação do servidor confere sessão, capacidade e Aceite. A visão de leitura obedece
à política por titular da tabela de tarefas e expõe os campos que o Mac monta.

O cursor autenticado para o titular separa a posição de avanço da cabeça que a consulta
viu. Uma página carrega o estado dos registros na hora em que lê, inclusive mudanças além
da posição em que parou. A cabeça leva o último número conhecido e a impressão da linha
nesse número, formada pelo identificador da operação e pelo instante gravado. A mesma
consulta SQL lê a página e as impressões da cabeça atual e da cabeça anterior.

O servidor vence o cursor se a cabeça anterior ficou além da atual, se a presença ou a
impressão da linha mudou, se há um buraco no caminho, ou se mudou o UUID da época. Isso
permite detectar uma volta do banco mesmo quando o UUID da cópia de segurança permanece
igual. Conta com diário todo limpo pode retomar de uma cabeça sem linha até haver mudanças.
O UUID fica em `sync_meta.journal_epoch` e permite forçar uma carga nova. Ao reaplicar
exclusões fora do diário, a restauração precisa girar esse UUID na transação que libera a base.

A primeira página lê as linhas e o ponto do diário no mesmo comando SQL. Em várias
páginas, a varredura por identificador continua desse ponto. Ao terminar a varredura,
o recebimento aplica as mudanças do diário à carga em preparo, inclusive exclusões.
A última página publica a fotografia conferida. A próxima busca parte do ponto já lido.
Uma carga parcial ilegível recomeça em um arquivo de reparo. A troca só acontece depois
da conferência e preserva os arquivos da cópia publicada e das pendências enquanto a
carga está em curso. Dano na carga e cursor vencido compartilham até três recomeços
por chamada, após 100, 200 e 400 ms. Falhas de disco cheio, permissão e Chaveiro
são devolvidas ao chamador. Depois de uma espera ou pedido, a mesma geração precisa
continuar aberta para a carga avançar. Cada chamada faz até 48 pedidos e devolve
`limite_da_carga` se ainda houver páginas. O próximo preparo retoma do cursor gravado.

A visão traz apenas tarefas sem marca de exclusão. Excluir chega pelo diário como remoção,
e restaurar devolve o registro inteiro, com descrição, dia, hora e conclusão. O Mac
preserva a prioridade se ela vier na página. O filtro de situação usa a mesma entrada da
Lista. Consultar as excluídas exige internet, porque elas saem da cópia.

Se a página trouxer uma situação de uma versão futura, o Mac guarda o registro cifrado
junto aos demais e conclui o recebimento. A leitura da cópia indica que o app precisa ser
atualizado antes de oferecer o selo.

O cursor de sincronização pode revelar o instante da última mudança da conta, inclusive do Cofre, a um cliente autorizado apenas a tarefas; a revisão desse metadado permanece pendente.
