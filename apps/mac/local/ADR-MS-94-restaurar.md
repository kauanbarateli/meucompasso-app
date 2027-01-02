# ADR MS-94 A · Restauração em outra instalação

O arquivo cifrado e a chave de recuperação bastam para abrir uma cópia em
uma instalação limpa. A [ponte](../../../contracts/ponte-mac/v1/copia.md)
só recebe a chave na conferência. A página nunca fornece caminhos.

## Formato e conferência

A versão 1 é a do [MS-93 A](ADR-MS-93-copia.md). Na versão 2 o byte de
versão passa a 2, inclusive nos nove bytes de informação do HKDF. O primeiro
bloco autenticado, número zero, declara o esquema lógico em ASCII
`records/1`. Os descritores e dados mantêm o formato anterior. O leitor
aceita 1 com esquema implícito e 2 com declaração obrigatória. Recria o
banco no esquema atual e grava a próxima cópia no formato 2. O arquivo de
origem permanece intacto.

O motor abre um descritor de arquivo regular, autentica os blocos até o
final e examina os registros, referências de fotos e caminhos em memória.
Lê no máximo 1 MiB por bloco e junta até 16 MiB por linha do banco. Não
materializa anexos nem altera os dados em uso nessa fase. Exige os marcos
e a revisão. Uma linha repetida, referência sem imagem, caminho absoluto,
componente vazio, ponto, dois pontos consecutivos como componente, barra
invertida, NUL, pai ausente, descrição de link ou campo desconhecido impede
a restauração. A comparação conservadora de nomes também recusa colisões
de caixa e de normalização Unicode. Um arquivo com nome padrão precisa
corresponder ao UUID do cabeçalho. Uma cópia transportada pode ter outro
nome fora desse padrão.

Um erro na primeira autenticação pode ser chave errada ou corrupção do
primeiro bloco. O código é `chave_invalida` nos dois casos. A interface
pode sugerir conferir também o arquivo. Versão futura e fim prematuro têm
códigos próprios. O identificador da prévia é aleatório e de uso único.

## Antes da troca

Após confirmação, a janela conclui a gravação pendente, fecha a conexão
do banco e suspende a ponte do editor. A nova leitura pelo mesmo descritor
precisa produzir o mesmo resumo SHA-256 da primeira e passar novamente pela
autenticação. O motor cria uma pasta privada 0700 ao lado da pasta ativa.
Gera uma chave de banco 0600 independente, insere as linhas em uma transação
e confere o retrato do SQLite com os resumos das linhas de origem. A chave
de recuperação e o catálogo ficam protegidos como no MS-93.

A pasta escolhida para as notas é a mãe da nova pasta. O motor cria uma
subpasta exclusiva com nome provisório. Abre os componentes por descritor
com `O_NOFOLLOW`, no mesmo dispositivo, e aceita somente os diretórios que
criou. Cada arquivo nasce com `O_EXCL`. O motor relê os bytes, compara o
resumo e confere a árvore inclusive pastas vazias, anexos e excluídas.
Publica a nova pasta sem substituir outra, cria o marcador de acesso,
resolve-o e o guarda no **novo** diretório de dados. Os arquivos de notas
ficam legíveis por outros apps com acesso à pasta, como os originais.

## Ponto de troca e reabertura

O diretório preparado recebe o nome datado que caberá aos dados anteriores.
Uma operação `renameatx_np` com `RENAME_SWAP` troca os dois diretórios. Em
uma instalação sem diretório ativo, `RENAME_EXCL` publica sem substituir
nada. Falha na operação mantém o anterior. A única referência ativa é o
nome fixo do diretório de dados. Não há outro passo para ativar as notas.

Na abertura, `restore.json` dentro do diretório ativo indica que a escolha
de notas pertence a essa geração. Mesmo sem notas na cópia, a janela não
retoma o marcador antigo do suporte do aplicativo. A pasta de notas antiga
continua em seu local original. A tela anterior precisa encerrar para
descartar o estado em memória. Até reabrir, a ponte recusa novas operações.

Se já havia destino e chave de recuperação válidos, ambos são preservados.
Caso contrário o painel pede um destino e a chave informada passa a servir
para as próximas cópias. A lista recomeça vazia para impedir que a limpeza
alcance arquivos anteriores. A rotina diária volta a verificar o prazo ao
abrir e não depende de um serviço em segundo plano.

## Limites

- Uma saída forçada antes da troca mantém a geração antiga ativa. Depois
  da troca, a nova está inteira. Podem sobrar pastas de preparação ou de
  notas sem uso. O motor não exclui essas pastas automaticamente. A fonte
  para localizar a geração anterior é o recibo no diretório **ativo**.
- A troca exige suporte do sistema de arquivos do banco. Uma queda de energia,
  defeito físico ou edição externa concorrente à publicação não tem a mesma
  garantia que encerrar o processo. Se o disco das notas sair, elas ficam
  indisponíveis. O app não volta a combinar o banco novo com notas antigas.
- A restauração preserva os bytes e solicita a data de modificação ao
  volume de destino. Precisão e datas aceitas dependem do volume. Permissões
  e atributos do Finder não fazem parte do formato. A conferência verifica
  a estrutura do motor, sem executar regras de negócio de cada área.
