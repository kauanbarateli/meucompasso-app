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
