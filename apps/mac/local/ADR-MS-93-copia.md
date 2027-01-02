# ADR MS-93 A · Cópia local recuperável, versão 1

**Decisão** — Uma execução produz um arquivo completo e independente,
`backup-<uuid>.msbackup`, no destino escolhido no painel do Mac. Só a
janela do app local agenda cópias e responde ao [contrato da ponte](../../../contracts/ponte-mac/v1/copia.md).
A restauração e a tela têm tickets próprios.

## Coerência das origens

O motor usa uma conexão de leitura e a [API de cópia online do SQLite](https://www.sqlite.org/backup.html).
Transfere 256 páginas por vez para um banco temporário privado do SQLite,
com limite de espera de 60 segundos entre passos. Os corpos permanecem
cifrados nesse banco. O arquivo em uso, o WAL e o diário ficam no Mac.
Depois de fechar o trabalho de captura, confere `quick_check`, versão 1 do
esquema e conjunto de tabelas. Uma tabela ou versão desconhecida interrompe a cópia.

Exporta os registros lógicos de `records` e, se presente, `local_photos`
do MS-115. Autentica cada corpo com a chave e o contexto do banco, inclusive
a identificação da linha, antes de cifrá-lo para recuperação. Assim o outro
Mac pode recriar um banco com chave nova. As chaves do Mac, o marcador de
acesso às pastas e o catálogo de cópias ficam fora desse fluxo.

A pasta de notas usa a autorização do editor. Uma escolha indisponível
impede publicar. Sem escolha, o arquivo contém apenas o retrato do banco.
O inventário inclui pastas vazias, arquivos ocultos, anexos, Markdown em
qualquer codificação e `.excluidas`. Os nomes são relativos à raiz original.
O percurso abre cada componente por descritor, ignora links simbólicos e
aliases do Finder e recusa links físicos múltiplos, outro volume, arquivos
especiais, nomes sem UTF-8, falta de leitura e profundidade acima de 128.
O destino não pode ficar dentro das notas ou dos dados privados. As notas
também não podem conter esses dados nem ficar dentro deles.

Compara nome, identidade, tamanho e instante de alteração de atributos antes
do retrato, durante a leitura e ao final. Se detectar mudança, abandona a
tentativa. O banco tem um instante transacional. Banco e pasta externa não
participam de uma mesma transação. Uma alteração externa que escape dessas
comparações pode produzir divergência. O formato preserva bytes e data de
modificação, sem ACL, atributos estendidos, etiquetas ou permissões do Finder.

## Chave de recuperação

O CryptoKit gera 256 bits aleatórios independentes da chave do banco. O
texto usa Base32 RFC 4648 sem preenchimento, em 14 grupos de 4 caracteres,
sobre os 32 bytes seguidos dos primeiros 3 bytes de SHA-256 desses 32 bytes.
Os três bytes ajudam a detectar erros de digitação. A confirmação compara
também a chave completa. Não há senha humana, dica ou chave no arquivo.

O diretório privado do banco (0700) guarda `recovery.key` (32 bytes, 0600)
e `backup.state` (0600). Exige o dono atual e arquivo regular sem outros
links. A falta da chave com estado existente impede a geração de substituta.
O estado contém autorização do destino, identidade, confirmação e recibos.
É JSON cifrado por AES-GCM na representação combinada do CryptoKit, com
nonce aleatório e chave própria derivada por HKDF-SHA256 da chave de
recuperação, salt vazio, informação ASCII `backup.state/1`, saída de 32 bytes.

## Arquivo binário

Todos os inteiros são big-endian. Os primeiros 85 bytes ficam visíveis.

| Offset | Bytes | Campo |
|---|---:|---|
| 0 | 8 | ASCII `MSBACKUP` |
| 8 | 1 | Versão binária 1 |
| 9 | 36 | UUID ASCII minúsculo com hífens, igual ao do nome |
| 45 | 8 | Int64, início da cópia em milissegundos desde 1970 UTC |
| 53 | 32 | Salt aleatório novo a cada arquivo |

A [HKDF-SHA256 do CryptoKit](https://developer.apple.com/documentation/cryptokit/hkdf)
recebe a chave de recuperação, o salt acima e os primeiros nove bytes do
cabeçalho como informação. A saída de 32 bytes é usada apenas neste arquivo.
Cada bloco usa [AES-256-GCM do CryptoKit](https://developer.apple.com/documentation/cryptokit/aes/gcm).

- No disco, cada bloco contém comprimento L em UInt32, L bytes de texto
  cifrado e tag de 16 bytes. L vai de 0 até 1.048.576.
- A numeração implícita começa em zero, inclui metadados e encerramento e
  deve ser menor que 4.294.967.295. O nonce tem quatro bytes zero e o número
  do bloco em UInt64. Nunca se retoma a escrita de uma cópia interrompida.
- Dados autenticados adicionais são o cabeçalho inteiro, o número em UInt64
  e L em UInt32, nessa ordem. Trocar cabeçalho, número, tamanho ou conteúdo
  invalida a autenticação. Cada bloco precisa autenticar antes de ser usado.
- Uma entrada começa com um bloco não vazio de JSON UTF-8. Os campos são
  `kind`, `name`, `bytes` (Int64 não negativo) e, quando presente, `modified`
  (Int64 em milissegundos desde 1970 UTC). Seguem exatamente `bytes` bytes em
  blocos de 1 MiB, com o último reduzido ao restante. Entradas de zero bytes
  dispensam blocos de conteúdo.
- `records` e `local_photos` usam o identificador da linha como nome. O corpo
  é o valor original após abrir a cifra do banco. São obrigatórios `marcos`
  e `revisao` em `records`. A entrada `notes`, de nome vazio e tamanho zero,
  marca o início da pasta, mesmo vazia. `directory` e `file` usam caminhos
  relativos UTF-8 com separador barra, sem NUL, componente vazio, ponto ou
  ponto duplo. Diretórios têm tamanho zero.
- Um bloco de comprimento zero autenticado encerra o fluxo. Corte antes dele
  ou qualquer byte após ele invalida a cópia.

**Leitura no MS-94** — Conferir versão e UUID esperado, abrir com a chave
digitada e usar `ArchiveReader.verify` somente com uma área de preparação
isolada. A visita a uma entrada pode ocorrer antes de descobrir um erro no
fim. Validar esquema e referências, recusar caminhos conflitantes, inclusive
por normalização ou caixa, e recriar as linhas sob chave local nova. Só
publicar a restauração após validar o conjunto inteiro, com a confirmação
prevista no MS-94. O leitor de blocos por si só não faz a restauração.

## Publicação e retenção

Ao iniciar e a cada 15 minutos com a janela viva, o app verifica se falta uma
cópia no dia civil local. Uma tentativa automática que falhou pode ser refeita
ao reabrir ou por pedido. Uma cópia manual bem-sucedida também conta para o
dia. O bloqueio exclusivo impede duas operações de escrita simultâneas.

O marcador do macOS é resolvido sem montar o disco ou recriar caminhos.
Confere caminho, inode, criação e UUID do volume. Sem UUID exige também
o mesmo dispositivo, o que pode exigir nova escolha após reconectar.
O arquivo provisório nasce exclusivo no destino. O motor sincroniza, fecha,
reabre, autentica tudo e compara o SHA-256 dos bytes escritos e relidos.
Confere novamente a identidade e renomeia sem substituir um arquivo existente.
Só depois de gravar o recibo no catálogo privado pode começar a limpeza.

Mantém a publicação mais recente de cada um dos últimos sete dias com cópia
válida e, entre as anteriores, a mais recente de cada uma de quatro semanas
distintas. Uma nova manual pode substituir a diária do mesmo dia. A limpeza
só considera recibos desse destino com UUID, identidade, tamanho, digest e
autenticação conferidos. Reserva cada entrada antiga sob um nome exclusivo,
confere-a novamente antes de remover e tenta devolvê-la ao nome de origem em
caso de falha. Trocar de destino reinicia o catálogo, preservando o anterior
no disco. Arquivos desconhecidos, substituídos ou adulterados ficam de fora.

## Limites

- O diretório em uso com as chaves fica excluído do Time Machine. A cópia
  cifrada pode entrar se o destino participar do Time Machine. A escolha do
  usuário para a pasta externa das notas continua valendo.
- Nome do arquivo, hora, tamanho e comprimentos dos blocos são visíveis.
  Alguém com a chave pode ler e criar cópias. A proteção local não isola
  processos com acesso à conta desbloqueada, ao app, à memória ou ao sistema.
- A autenticação não recupera dados apagados, não detecta sozinha a repetição
  de uma cópia antiga íntegra e não protege contra perda do disco junto com o
  Mac. Sem a chave anotada e sem o Mac original, perde-se a possibilidade
  de recuperar. Dados que tenham cifra própria continuam exigindo sua chave.
- Queda do processo pode deixar um provisório cifrado ou uma publicação sem
  recibo. Não se remove material sem prova de origem. Não há garantia contra
  falha física, perda de energia, alteração hostil simultânea do diretório ou
  falhas de persistência do volume. A verificação é local, sem envio à rede.
