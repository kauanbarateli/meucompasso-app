# Notas em arquivos no Mac local

A página usa `notasDoMac(canal = canalDoApp())` de `@app/cliente/mac`. Cada método
assíncrono envia `{contract: "ponte-mac/v1", type: "notas", action, ...}` pela
ponte normal da janela. O app conectado não oferece esta operação.

| Método | Resultado no cliente |
|---|---|
| `situacao()` | `{estado: "disponivel" \| "ausente" \| "sem_pasta", nome: string \| null, interna: boolean}` |
| `escolher()` | mesma situação ou `null` se cancelar |
| `mostrar()` | `void`, mostra a pasta no Finder |
| `listar()` | `Array<{caminho: string, soma: string, bytes: number}>` incluindo `.excluidas/` |
| `ler(caminho)` | `{texto: string, soma: string, bytes: number}` |
| `gravar(caminho, texto, soma: string \| null)` | `{soma: string}`, apenas criação se a soma é nula |
| `mover(caminho, destino, soma)` | `void`, o destino precisa estar livre |
| `apagar(caminho, soma)` | `void`, apenas arquivos já em `.excluidas/` |
| `observar(avisar: () => void)` | síncrono, devolve função para parar de escutar `casca:notasAlteradas`. Releia a lista ao receber o aviso. |

Todos os caminhos e textos são strings. Caminhos relativos em UTF-8 com extensão
`.md`. A soma é SHA-256 dos bytes, hexadecimal minúsculo. Uma nota acima de
524.288 bytes abre só para leitura. A ponte nunca escolhe um nome alternativo.
Em caso de colisão o chamador escolhe o nome da cópia e cria com soma nula.

Uma falha lança `FalhaDeDados` com `codigo` igual a `arquivo_mudou` se a soma
divergir ou o destino existir, `nao_encontrado` em leitura sem arquivo,
`pasta_ausente` quando a pasta estiver inacessível ou sem escolha, `invalido`
para caminho ou campos inválidos, `somente_leitura` para tamanho excedido,
`sem_resposta` para outras falhas. Uma pasta inacessível nunca equivale a lista vazia.

## Mensagens do app local

A página usa `window.webkit.messageHandlers.ponte`. A ponte só atende a janela
atual no quadro principal do pacote. O canal rápido `paginas` não aceita notas.
O decodificador do app conectado e seu esquema geral não ganham acesso a arquivos.
Os campos a seguir se somam a `contract`, `type` e `action`. Campos extras são
recusados. O limite do envelope continua em 1 MiB. O resultado vem em `data`
quando `ok` é verdadeiro, ou em `error: {code, message}` quando falha.

| `action` | Campos adicionais | `data` |
|---|---|---|
| `situacao`, `escolher`, `mostrar` | nenhum | situação, situação ou nulo, nulo respectivamente |
| `listar` | `cursor` nulo no início ou UUID da continuação | `{arquivos, proxima}`, até 100 linhas. Cursor de uso único. Outra listagem na mesma janela invalida a anterior |
| `ler` | `caminho`, `inicio` em bytes, `soma` nula no início e a mesma soma nos blocos seguintes | `{soma, bytes, conteudo}`. Tamanho e soma do arquivo inteiro. Bloco de até 384 KiB em base64 |
| `gravar` | `caminho`, `conteudo` em base64, `soma` ou nulo | `{soma}` |
| `mover` | `caminho`, `destino`, `soma` | nulo |
| `apagar` | `caminho`, `soma` | nulo |
| `observar`, `parar` | `id` de inscrição com 32 dígitos hexadecimais minúsculos | nulo |

Este pedido cria uma nota com o texto “# Janela”.

```json
{"contract":"ponte-mac/v1","type":"notas","action":"gravar","caminho":"Oficina/Janela.md","conteudo":"IyBKYW5lbGE=","soma":null}
```

O aviso não contém dados. Também pode decorrer de uma gravação do app. As
mudanças entre duas leituras de metadados podem gerar um aviso só. Sem observador,
o app não percorre a pasta em segundo plano. Um erro de leitura não autoriza
limpar o índice. A camada de Notas mantém o texto pendente até a confirmação,
decide o nome da cópia de conflito e pede confirmação antes de esvaziar.
