# Biblioteca

A Biblioteca cadastra livros, filmes e séries, com conexão à internet, e acompanha página e tempo de leitura, episódio e minuto. A página vem do registro com página mais recente. Minutos somam à parte. A semana começa na segunda no fuso da conta e conta também dias em que houve só registro de página.

- `dominio.ts` calcula posição, percentual, tempo, semana e obra em destaque.
- `contrato.ts` valida comandos e leituras.
- `interface.tsx` oferece o bloco Leitura atual, a Biblioteca, os formulários e o histórico de leitura.
- `servidor.ts` registra livros e leituras, corrige, exclui e desfaz a exclusão de um registro. Também exporta e exclui os dados da conta. A cópia pagina livros e registros, e a leitura do histórico mostra o título do livro.

A página inicial opcional é o primeiro registro de leitura. O histórico ordena por dia civil e depois pela ordem de criação no banco. A obra em destaque é a do último registro ativo. Se ainda não há registros, a tela oferece o livro cadastrado por último. Alterar um registro não troca sua posição no histórico.

Página acima do total é recusada. Voltar páginas pede confirmação no comando. Corrigir mantém os campos que o comando não alterou, e o servidor devolve conflito quando o mesmo campo mudou. Excluir retira o registro dos cálculos e permite desfazer. Se a página ou os minutos mudaram depois da leitura, a exclusão pede que a pessoa confira a nova versão. Se um envio fica sem recibo, fechar a janela atualiza o resumo e o histórico. O expurgo dos excluídos segue o prazo de 90 dias da limpeza.

Série e filme usam a mesma obra do livro, com medida própria ([ADR 0102](../../docs/adr/0102-filmes-e-series-na-mesma-obra.md)). A posição é sempre a do último registro, então desfazer um registro devolve a anterior. Marcar o último episódio não conclui a série: a pessoa começa a temporada seguinte, cadastra outra ou conclui. Voltar pede confirmação, o minuto nunca passa da duração, e a duração e as temporadas não ficam menores que o já visto.

A situação (quero ver, em andamento, concluído e abandonado) escolhida vale até haver um registro mais novo que a escolha. Excluir uma obra, de qualquer tipo, a tira da estante, da leitura atual e da semana, e pode ser desfeito; a limpeza diária a apaga depois de 90 dias.

Livro, série e filme são tipos que se ligam a projeto (`vinculaveis`).

A tela oferece criar uma nota em Notas e, depois de salvá-la, apresenta a escolha de vínculo à obra. Se a releitura falhar, a nota permanece em Notas.

Uma nota de Notas se liga a uma ou mais obras, com capítulo e página (livro) ou temporada e episódio (série), tudo opcional. Aqui fica só o identificador dela: título e endereço chegam a cada leitura pelo tipo `nota` do registro de vinculáveis, que a montagem entrega em `criarBibliotecaNoServidor`. A nota excluída some da obra e volta se for restaurada; excluir a obra preserva a nota e acaba o vínculo, e desfazer o devolve. O começo da nota na tela é desenhado por Notas (`trechoDaNota`), e a nota mostra de qual obra é (`ObrasDaNota`). Essas operações são reservadas ao aplicativo, porque trazem títulos de Notas.

Os testes entram pelo domínio e pela API. Para conferir o módulo na fila, rode `pnpm vitest run modules/biblioteca --maxWorkers=4` com Postgres local.

O roteiro de navegador está em `apps/web/roteiro/biblioteca.spec.ts`. A casca Web usa a API local e a casca em memória usa dados sintéticos.

As janelas com campos de livro, leitura, filme, série e vínculo de nota usam a proteção comum de alterações ([ADR 0137](../../docs/adr/0137-janela-com-rascunho.md)). A pergunta conserva os campos montados; voltar de um passo conserva a edição. As escolhas da janela de notas usam os dados vistos ao abri-la, inclusive durante uma releitura da fonte.

A porta de interface fornece a montagem do primeiro livro para o primeiro acesso, usando o comando de criação existente.

## No app do Mac, sem conta

`local.ts` é a Biblioteca sobre os dados do aparelho, com as mesmas consultas, comandos e recusas do servidor: as regras dos dois lados ficam em `lib/` e há um teste de paridade. A leitura cronometrada, andando ou pausada, continua depois de fechar o app. Obra excluída não tem prazo: fica em `obrasExcluidas` até a pessoa desfazer ou pedir `esvaziarObrasExcluidas`. A procura de capa é uma porta que a montagem entrega; sem ela, `procurarCapas` responde `indisponivel`. A foto da capa é do app (Swift), então não há `alterarCapaDoLivro` aqui.

## Capas e leitura em andamento

[ADR 0147](../../docs/adr/0147-capas-e-leitura-em-andamento.md). Cada livro lido em `resumoDaBiblioteca` e em `leituraAtual` traz `cover_id` e `capa`, o endereço da imagem ou `null`. Sem endereço, ou se a imagem falhar (`onError`), a tela usa a capa ilustrada. A busca só existe quando `resumoDaBiblioteca.busca_de_capas` é verdadeiro.

### Procurar e escolher a capa

```ts
// No envio do formulário, não a cada tecla. Precisa de title ou isbn; campo vazio não vai.
const achado = respostaCapas.parse(
  await dados.consultar("procurarCapas", { title: "Livro sintético", author: "Autora de exemplo" }),
);
// { situacao: "ok", capas: [{ cover_id: 240727, title: "Livro sintético",
//   author: "Autora de exemplo", year: 1999, preview: "/api/v1/capas/240727" }] }
// situacao: "ok" | "desligada" | "indisponivel". Nas duas últimas, capas vem vazia.
```

A capa vai no cadastro ou na alteração do livro, como qualquer campo:

```ts
// Livro novo: os mesmos campos de hoje, mais cover_id.
{ command: "criarLivro", entity_id: ids.novo(), observed_version: null,
  changes: { title: { next: "Livro sintético" }, author: { next: null }, edition: { next: null },
    page_count: { next: 200 }, initial_page: { next: null }, cover_id: { next: 240727 } } }

// Livro que já existe. next: null volta para a ilustrada.
{ command: "alterarObra", entity_id: livro.id, observed_version: livro.version,
  changes: { cover_id: { seen: livro.cover_id ?? null, next: 240727 } } }
```

### Capa no app do Mac

A página do app é local e a política de conteúdo só aceita imagem dela mesma. Por isso o próprio app atende o endereço que vem em `capa` e em `preview`: ele busca a imagem no serviço com o acesso do aparelho e a entrega. A tela usa o mesmo `src` do site.

**Sinal.** `globalThis.__capaRealNoMac === true` diz que este app entrega a capa. Vale desde o começo do documento e a página não o muda. Sem o sinal (app anterior, ou o app de mentira dos roteiros), use a ilustrada sem pedir a imagem.

```ts
const noMac = document.getElementById("app-mac") !== null;
const temCapaReal = !semInternet && (!noMac || (globalThis as { __capaRealNoMac?: boolean }).__capaRealNoMac === true);
// <img src={livro.capa} onError={usarIlustrada}> só quando temCapaReal e livro.capa não for null.
```

**Rota.** `GET pacote://app/api/v1/capas/{número}`; na tela, o relativo `/api/v1/capas/240727`. O número vai de 1 a 2147483647, sem zero à esquerda, sem barra no fim, sem parâmetro. Não há outra entrada: a rota não aceita endereço, e o resto de `/api/` não existe no pacote.

| Resposta | Quando | A `<img>` |
|---|---|---|
| 200, `image/jpeg` ou `image/png`, até 2 MiB | capa disponível | carrega |
| 401 | sem sessão, sessão recusada ou a janela é de outra conta | `onError` |
| 404 | o serviço não tem a capa, ou a busca está desligada | `onError` |
| 503 | sem internet, serviço fora do ar ou resposta que não é imagem | `onError` |
| sem resposta HTTP | identificador inválido | `onError` |

O app não guarda cópia da capa para usar sem internet.

### Leitura em andamento

```ts
const { sessao, agora } = respostaSessaoDeLeitura.parse(await dados.consultar("sessaoDeLeitura"));
// sessao: null, ou
// { id, version, work_id, title, author, page_count, page, cover_id, capa,
//   status: "andando" | "pausada", accumulated_ms, started_at }  // started_at é null na pausa
// page é a página em que a pessoa está.

// Tempo na tela, sem depender do relógio do aparelho:
// desvio = Date.parse(agora) - Date.now(), guardado na hora da resposta
// tempo = accumulated_ms + (started_at ? Date.now() + desvio - Date.parse(started_at) : 0)
```

```ts
// Começar. O id da sessão é quem chama que cria.
{ command: "iniciarSessaoDeLeitura", entity_id: ids.novo(), observed_version: null,
  changes: { work_id: { next: livro.id } } }

// Pausar e retomar (retomarSessaoDeLeitura, de "pausada" para "andando").
{ command: "pausarSessaoDeLeitura", entity_id: sessao.id, observed_version: sessao.version,
  changes: { status: { seen: "andando", next: "pausada" } } }

// Terminar: grava um registro de leitura, com o id da sessão.
{ command: "encerrarSessaoDeLeitura", entity_id: sessao.id, observed_version: sessao.version,
  changes: { status: { seen: sessao.status, next: "concluida" },
    page: { seen: null, next: 48 },              // "em que página você parou?"; pode ser null
    minutes: { seen: null, next: 35 },           // só se a pessoa corrigir o tempo
    confirmed_rewind: { seen: null, next: false } } }

// Desistir, sem registro.
{ command: "descartarSessaoDeLeitura", entity_id: sessao.id, observed_version: sessao.version,
  changes: { status: { seen: sessao.status, next: "descartada" } } }
```

Envie com `useEnvioDeLeitura` e, depois do recibo, leia `sessaoDeLeitura` de novo: a versão muda a cada pausa. Para repetir um envio sem resposta, mande o mesmo comando, sem criar outro `id` nem outra hora. Todos aceitam `at` (ISO, a hora do toque) nas mudanças: `{ at: { next } }` no começo e `{ at: { seen: null, next } }` nos demais.

| `recibo.code` | Quando | O que a tela faz |
|---|---|---|
| `leitura_em_andamento` | começar com outra aberta | mostra a aberta |
| `nao_encontrado` | livro ou sessão que já saiu | lê de novo |
| `versao_antiga` | a sessão mudou em outro aparelho | lê de novo |
| `invalido` | pausar pausada ou retomar andando | lê de novo |
| `pagina_acima_do_total` | página maior que o total; a leitura segue aberta | pede outra página |
| `confirmar_volta_de_paginas` | página menor que a atual; a leitura segue aberta | confirma e reenvia com `confirmed_rewind: true` |

Para desfazer um fim, `excluirRegistroDeLeitura` no registro de mesmo `id`. Quem esquece o cronômetro ligado soma o tempo até terminar, então a tela de fim deve mostrar os minutos e deixar corrigir. Sem internet a leitura em andamento não se lê, e a capa não é garantida: use a ilustrada.

### Foto privada do livro

[ADR 0149](../../docs/adr/0149-foto-da-capa-do-livro.md). O livro precisa existir para receber a foto. A finalidade é `capa_livro`. O recorte é vertical, 800 × 1200. O aplicativo envia `alterarCapaDoLivro` com a versão atual em cada etapa. Primeiro reserva com `pending_photo_id: { seen: anterior, next: objeto }`. Depois do envio e da finalização, aplica com `photo_id: { seen: fotoAnterior, next: objeto }` e `pending_photo_id: { seen: objeto, next: null }`. O serviço retira o número da capa online ao aplicar a foto. Mudar para a internet ou a gravura usa `alterarObra` com `cover_id` numérico ou nulo. Omitir o campo preserva a foto. O resumo traz os dois identificadores privados e o Painel recebe o da foto em uso. A limpeza diária tem prazos independentes para reserva, foto e obra.
