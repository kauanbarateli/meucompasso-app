# O módulo Reuniões grava a cópia autorizada pela porta do Drive

Reuniões guarda a autorização, a revisão, o resumo com chave e as
chaves de entrega. Arquivos guarda o texto autorizado como documento do Drive,
em tabela privada por titular. O documento participa da listagem, do uso, da
lixeira e da exportação do Drive. A tela de leitura pertence ao TB02-05.

A API do cliente de transcrição precisa gravar o documento, o
recibo e a tarefa de indexação na mesma transação. A porta de Arquivos aplica
a trava do Drive e as regras da árvore, sem depender de Reuniões. O recibo e
a tarefa carregam apenas identificadores e estado. O executor toma a tarefa
quando o indexador entrar. Até lá, a API informa o estado `received`.

A credencial delegada só envia pedidos em nome do titular e do
cliente que autorizou. A resposta nunca traz a cópia, inclusive quando consta
que ela foi recebida. A retirada explícita e as revisões posteriores entram
em tickets próprios. A exclusão definitiva pelo Drive apaga a cópia e mantém
a identidade da publicação até a exclusão da conta. Um gatilho ao apagar a
cópia remove o trabalho pendente de indexação daquele documento e titular.

O tratador confere a sessão antes de avaliar o caminho. A conta que precisa
aceitar os textos recebe `aceite_pendente` no formato de erro v1 do Timbro.


O teto de 4.000.000 bytes vem acompanhado de limites de 512 falantes,
36.000 falas, 3.600 lacunas e três marcas por fala. A amostra publicada no
contrato tem 3.600 falas em quatro horas. O teto de falas dá margem de
dez vezes, o de lacunas admite uma a cada quatro segundos, e o de marcas
segue os três valores distintos do contrato. O cliente pode atribuir
falas a até 512 pessoas. A forma das listas é conferida antes de validar
cada item, e o primeiro item inválido encerra a validação.

O aceite é conferido antes de ler o corpo. Depois da leitura, a porta de
identidade confere e mantém o token, cliente, concessão, sessão e capacidade
sob bloqueio compartilhado dentro da transação de escrita, após tomar a
trava do titular. Em caso de disputa por uma linha da identidade, a
transação devolve os bloqueios antes de repetir a conferência. Uma
revogação efetiva encerra o pedido sem gravar. Contenção que ultrapassa
as tentativas recebe 503 para o cliente retomar o envio. O papel volta
ao da pessoa antes de escrever no Drive.


A pasta Reuniões recebe transcrições diretamente até ter 400 itens
ativos. A partir daí, o Drive usa uma subpasta pelo mês de início da
reunião em UTC, como `2026-12`. As subpastas contam no limite de 500 itens
do Drive. Se a primeira pasta do mês estiver cheia, a próxima usa um
sufixo, como `2026-12 (2)`. Subpastas com nome do mês e espaço são
reutilizadas. Se forem excluídas ou renomeadas, o destino é escolhido
de novo no envio seguinte. A criação da pasta e do documento usa a
mesma trava, inclusive em dois envios simultâneos. Se Reuniões estiver
cheia e as pastas do mês não tiverem espaço, o serviço pede à pessoa
que libere espaço no Drive.
