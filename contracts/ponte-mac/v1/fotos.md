# Fotos e capas no Mac local

A janela sem conta oferece `fotosDoMac(destino, canal = canalDoApp())` de
`@app/cliente/mac`. A foto guardada pertence ao destino. O app conectado continua
com os pedidos do Drive e recusa esta extensão.

| Uso | `purpose` | `owner_id` | Proporção do editor | Saída |
|---|---|---|---|---|
| Perfil | `foto_perfil` | `null` | 1 | quadrado de até 1024 px |
| Painel | `capa_painel` | `null` | 1224 / 198 | recorte de pelo menos 1224 px de largura |
| Projeto | `capa_projeto` | UUID do projeto | 5 / 4 | 1000 × 800 |
| Livro | `capa_livro` | UUID do livro | 2 / 3 | 800 × 1200 |

## Ligação com a área e a tela

```ts
import { fotosDoMac } from "@app/cliente/mac";

const fotos = fotosDoMac({ purpose: "foto_perfil", owner_id: null });
const atual = await fotos.ler();
const porta = fotos.recorte;
const aplicar = async (resultado: { id: string; transferencia: string }) => {
  const nova = await fotos.aplicar(resultado, atual?.id ?? null);
  // Mostre nova.src e use nova.id como referência na próxima alteração.
};
```

- `ler()` retorna `null` ou `{ id, src }`. Passe `src` diretamente à imagem na página local.
  O endereço relativo `/api/v1/fotos/<uuid>` só serve para a janela do app local.
  Use `ler()` ao abrir e depois de uma resposta incerta para saber qual escolha vale.
- Passe `porta` e `aplicar` ao recorte nativo. `porta.semInternet` é sempre `false`
  para que o componente funcione mesmo sem rede. Os textos sobre envio e conexão
  pertencem às telas e precisam de adaptação ao modo local.
- `porta.escolher()` deve partir de um clique ou tecla na janela ativa. Devolve
  `{ id, width, height, thumbnail }` ou `null` se a pessoa cancelar. A miniatura
  é uma URL de dados JPEG ou PNG, com até 512 px e 128.000 bytes antes de base64.
  As dimensões são da imagem orientada, com até 4096 px no lado maior.
- `porta.enviar(id, recorte, sinal, avisar)` prepara o recorte em memória.
  Devolve `{ id, transferencia }`, em que `id` identifica a nova foto e
  `transferencia` é o identificador da seleção. O método aceita o mesmo
  `AbortSignal` e o mesmo retorno de progresso do componente existente.
  `porta.descartar(idDaSelecao)` cancela uma escolha pendente. Uma nova
  seleção, dez minutos, uma navegação ou o fim da janela invalidam a anterior.
- `aplicar(resultado, idAnterior)` confirma a troca e devolve `{ id, src }`.
  Passe `null` apenas se não havia foto. `remover(idAnterior)` exige a referência
  atual e devolve `void`. Só chame ao apagar a foto. Usar uma gravura ou ocultar
  a foto do Painel mantém a cópia guardada, conforme o ADR 0148.
- A fonte da foto própria é o destino na ponte. A área decide o que exibir
  (foto, gravura, nenhuma). A transação da foto não abrange ações separadas
  da área. Nunca apague primeiro para depois trocar.

## Mensagens

A página envia `{ contract: "ponte-mac/v1", type: "fotos", action, purpose, owner_id, ... }`
no canal `ponte`. Todos os identificadores são UUIDs em minúsculas. Os campos
são fechados. O [exemplo de recorte](fotos-local.json) é lido pelos dois clientes.

| `action` | Campos adicionais obrigatórios | `data` |
|---|---|---|
| `escolher` | nenhum | prévia ou `null` |
| `recortar` | `selection_id`, `x`, `y`, `width`, `height` | UUID da foto preparada |
| `descartar` | `selection_id` | `null` |
| `ler` | nenhum | UUID atual ou `null` |
| `aplicar` | `selection_id`, `photo_id`, `previous_id` (pode ser `null`) | UUID confirmado |
| `remover` | `previous_id` | `null` |

O retângulo usa frações da imagem orientada, a partir do alto à esquerda.
O retângulo inteiro precisa caber na imagem e ter largura e altura positivas.
A página nunca indica arquivo ou endereço para leitura. O seletor abre para
um gesto recente, de até um segundo, e permite um JPEG ou PNG de até 10 MB,
50 milhões de pixels e 16.384 px por lado. O Mac lê o original uma vez, em
modo de leitura. O recorte é recodificado sem carregar os metadados da origem.
Transparência usa PNG. Imagem opaca usa JPEG.

A janela só aceita a seleção e a foto pendente do mesmo destino. O banco
local confere a referência antiga, grava a foto e sua referência e só então
remove a cópia anterior, na mesma transação. A remoção também é atômica.
Os conteúdos ficam cifrados com a chave do banco em `local_photos`. Os nomes
dos destinos e os UUIDs das linhas são visíveis no índice SQLite. Quem tem
o banco e sua chave no mesmo Mac pode ler a foto. Não há chave extra, envio
ao Drive, nova permissão do sistema ou gravação do caminho original.

`FalhaDeDados.codigo` distingue `invalido` (pedido), `foto_invalida` (seleção
ou recorte), `foto_pequena` (Painel), `escolha_expirada` (selecione novamente),
`foto_mudou` (releia e peça confirmação antes de tentar outra vez) e
`sem_resposta` (confira o estado pelo método `ler`).
