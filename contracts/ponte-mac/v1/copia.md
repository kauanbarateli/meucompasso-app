# Cópias de segurança do app local · MS-93 A

O cliente é `copiaDoMac()` em `@app/cliente/mac`. Use só na janela do app local.
O seletor do macOS decide o destino. Não peça um caminho em um campo de texto.
A ligação com uma tela e a restauração ficam para os próximos tickets.

A página principal do pacote envia ao canal `ponte` um objeto com
`contract = "ponte-mac/v1"`, `type = "copiaLocal"` e `action` igual ao nome
do método. Só `confirmarChave` recebe mais um campo. Campos extras são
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

A resposta tem `contract`, `ok` e `data` em caso de sucesso ou `error`
com `code` e `message`. O cliente converte o erro em `FalhaDeDados`.
Uma resposta malformada ou uma falha de transporte dá `sem_resposta`.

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
| `em_andamento` | Esperar a operação atual terminar |
| `sem_resposta` | Reler o estado antes de tentar novamente |

Trocar de pasta preserva a chave e os arquivos no destino anterior. A lista e
a retenção começam de novo no destino novo. O [ADR do formato](../../../apps/mac/local/ADR-MS-93-copia.md)
descreve a verificação, os limites e o que uma restauração precisa conferir.
