# Cópias de segurança do app local · MS-93 A e MS-94 A

O cliente é `copiaDoMac()` em `@app/cliente/mac`. Use só na janela do app local.
O seletor do macOS decide o destino. Não peça um caminho em um campo de texto.
A tela tem um ticket próprio.

A página principal do pacote envia ao canal `ponte` um objeto com
`contract = "ponte-mac/v1"`, `type = "copiaLocal"` e `action` igual ao nome
do método. A tabela indica os campos aceitos. Campos extras são
recusados. O canal rápido `paginas` e a janela com conta não aceitam essas
mensagens. A ação antiga `copia` continua separada.

| Método | Entrada adicional | Resultado da promessa |
|---|---|---|
| `estado()` | nenhuma | Estado da configuração e da última publicação |
| `escolherPasta()` | nenhuma | Abre o painel nativo e devolve o estado. Cancelar devolve `null` e mantém a escolha anterior |
| `copiarAgora()` | nenhuma | Resumo da cópia publicada e conferida. Pode levar alguns minutos |
| `listar()` | nenhuma | Resumos em ordem da publicação mais recente para a mais antiga. Relê e autentica os arquivos reconhecidos no destino atual |
| `mostrarChave()` | nenhuma | Texto Base32 em 14 grupos de 4, separados por hífen. A chave só sai por esta ação |
| `confirmarChave(chave)` | `chave` em texto, até 128 bytes ASCII | Confere os dígitos de verificação e a chave completa. Devolve `null` e grava a confirmação |
| `conferir(chave)` | `chave` com o mesmo formato de `confirmarChave` | Abre o seletor de arquivo e autentica a cópia inteira. Devolve uma prévia ou `null` ao cancelar |
| `restaurar(id, true)` | `id` da prévia e `confirmado` booleano igual a `true` | Abre os seletores e a confirmação final. Devolve um recibo ou `null` se a pessoa cancelar |

A resposta tem `contract`, `ok` e `data` em caso de sucesso ou `error`
com `code` e `message`. O cliente converte o erro em `FalhaDeDados`.
Uma resposta malformada ou uma falha de transporte dá `sem_resposta`.

## Restauração

1. Após a pessoa pedir para restaurar, solicite a chave. Descarte a entrada
   ao chamar `conferir`. O arquivo pode estar fora da pasta das cópias
   automáticas. O painel nativo é o único que recebe o caminho.
2. Apresente data, versão e contagens. O `id` da prévia é uma autorização
   temporária local para aquela conferência. Dura até 15 minutos em memória.
   Uma nova conferência ou a saída do app a descarta. O identificador de
   `listar` não serve aqui.
3. Só chame `restaurar` com o sim explícito. O pedido consome a prévia.
   Se houver notas, o Mac pede onde criar uma nova subpasta exclusiva.
   Sem configuração anterior, pede também o destino das próximas cópias.
   A confirmação nativa final abre com Cancelar como opção padrão.
4. A janela guarda o texto pendente e suspende as operações. O motor relê
   o arquivo, prepara a geração nova e só então publica. Em caso de erro
   a tela continua usando os dados anteriores. Se perder a resposta,
   reabra antes de concluir se a troca ocorreu.

Exemplo de prévia

```json
{
  "id": "01990000-0000-7000-8000-000000000072",
  "data": 1800000000000,
  "versao": 1,
  "registros": 112,
  "tarefas": 100,
  "fotos": 2,
  "notas": 10,
  "arquivos": 12,
  "pastas": 3,
  "temPastaDeNotas": true
}
```

`data` usa milissegundos desde 1970 UTC. `versao` identifica o formato do
arquivo. `registros` conta as linhas do motor, exceto revisão e marcos.
`tarefas` conta as linhas de tarefa. `fotos` conta imagens próprias, sem
as referências. `notas` conta arquivos Markdown inclusive em Excluídas.
`arquivos` inclui as notas, os anexos e os ocultos. `pastas` exclui a raiz.
`temPastaDeNotas` distingue uma pasta vazia da ausência de pasta.

O recibo contém `{ anterior, pastaNotas, reabrir: true }`. Os nomes são
apenas os últimos componentes. `anterior` é `null` se não havia dados
locais. `pastaNotas` é `null` se a cópia não trazia a pasta. O aviso nativo
mostra os endereços completos e oferece Encerrar. Reabra o app para usar o
conjunto novo. `estado()` também devolve o campo opcional `anterior` após
reabrir, mesmo se o app caiu logo depois da troca. A pasta anterior fica
ao lado da pasta de dados no suporte do aplicativo. Notas externas antigas
ficam onde estavam.

O [ADR da restauração](../../../apps/mac/local/ADR-MS-94-restaurar.md)
detalha a migração, a retomada das cópias e os limites após interrupções.

## Estado

```json
{
  "pasta": "Arquivo",
  "ultima": {
    "id": "01990000-0000-7000-8000-000000000011",
    "data": 1800000000000,
    "bytes": 8421,
    "notas": true
  },
  "chaveConfirmada": true,
  "emAndamento": false,
  "erro": null
}
```

- `pasta` é só o nome final, ou `null` sem escolha. `ultima` é o resumo da
  última publicação registrada nessa pasta, ou `null`. Para conferir se ainda
  existe e abre, use `listar()`. A data é o início da cópia em milissegundos
  desde 1970 UTC. `notas` indica que a pasta das notas entrou, mesmo vazia.
- `chaveConfirmada` só muda após digitar a chave certa. Maiúsculas e minúsculas
  são equivalentes. Espaço, hífen, tabulação e quebras de linha são opcionais.
  A confirmação é um lembrete para a pessoa. A primeira escolha já habilita a
  cópia diária. Para não esperar a próxima verificação, use `copiarAgora()`.
- A tela deve pedir a chave só por gesto explícito, ocultá-la ao sair da tela
  e descartar a entrada. Nunca inclua a resposta ou o pedido de confirmação em
  logs, relatórios, capturas, armazenamento web, telemetria ou mensagens de erro.
- `emAndamento` cobre também a escolha e a leitura das cópias. Enquanto
  houver operação só `estado()` continua disponível. `erro` é o código da
  última falha de cópia nesta abertura ou do acesso ao destino, ou `null`.

| Código | Orientação para a tela |
|---|---|
| `sem_pasta` | Pedir que a pessoa escolha uma pasta |
| `disco_ausente` | Reconectar o disco ou escolher a pasta de novo |
| `sem_permissao` | Conferir o acesso e se o destino é gravável |
| `sem_espaco` | Liberar espaço no Mac ou no destino |
| `pasta_invalida` | Escolher uma pasta fora dos dados em uso e das notas |
| `notas_indisponiveis` | Conferir o acesso à pasta de notas e a todos os anexos |
| `origem_mudou` | Tentar de novo quando terminar a edição |
| `banco_ilegivel` | Conferir o banco local. Não iniciar um banco vazio |
| `chave_invalida` | Conferir a digitação ou a chave guardada no Mac |
| `copia_invalida` | A conferência ou o pedido falhou |
| `copia_incompleta` | Arquivo cortado. Escolher um exemplar completo |
| `versao_mais_nova` | Atualizar o app antes de tentar novamente |
| `confirmacao_invalida` | Refazer a conferência e pedir o sim |
| `reabrir_app` | Encerrar e reabrir o app |
| `em_andamento` | Esperar a operação atual terminar |
| `sem_resposta` | Reler o estado antes de tentar novamente |

Trocar de pasta preserva a chave e os arquivos no destino anterior. A lista e
a retenção começam de novo no destino novo. O [ADR do formato](../../../apps/mac/local/ADR-MS-93-copia.md)
descreve a verificação, os limites e o que uma restauração precisa conferir.
