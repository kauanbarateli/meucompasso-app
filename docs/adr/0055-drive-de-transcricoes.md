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
