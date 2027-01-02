/** Mesmo executor da janela, na montagem de prova, sem substituir a ponte ou o disco. */
import { criarOperacao, FalhaDeDados } from "@app/cliente/dados";
import { notasDoMac } from "@app/cliente/mac";
import { respostaExcluidas, respostaNota, respostaNotas } from "@app/notas/contrato";
import { documentoDoTexto } from "@app/notas/dominio";
import { localStore } from "../pagina/armazem.ts";
import { abrirDadosDoMac, ids, relogio } from "../pagina/dados.ts";

function check(value: unknown, stage: string): asserts value {
  if (!value) throw Error(stage);
}

function mark(step: string) {
  Reflect.get(window, "webkit").messageHandlers.prova.postMessage(step);
}

async function refused(code: string, action: Promise<void>) {
  try {
    await action;
  } catch (error) {
    if (error instanceof FalhaDeDados && error.codigo === code) return;
    throw error;
  }
  throw Error(`faltou recusa ${code}`);
}

const copyPath = "Carta (cópia de conflito).md";
const interrupted = "Depois da queda";
const before = "Antes da queda";

export async function run(mode: string) {
  const files = notasDoMac();
  const store = localStore();
  const data = abrirDadosDoMac();
  const list = async () => respostaNotas.parse(await data.consultar("notas")).items;
  const trash = async () => respostaExcluidas.parse(await data.consultar("notasExcluidas")).items;
  const read = async (id: string) => respostaNota.parse(await data.consultar("nota", { id }));
  const rows = async () => (await store.carregar()).linhas.map(({ id }) => id);
  const pending = async () => (await rows()).filter((id) => id.startsWith("copia.nota_pendente"));
  const send = (
    command: string,
    entity_id: string,
    observed_version: number | null,
    values: Record<string, unknown> = {},
  ) =>
    data.enviar(
      criarOperacao(
        {
          command,
          entity_id,
          observed_version,
          changes: Object.fromEntries(
            Object.entries(values).map(([field, next]) => [field, { next }]),
          ),
        },
        { ids, relogio },
      ),
    );
  async function create(title: string, body: string) {
    const id = ids.novo();
    const receipt = await send("criarNota", id, null, {
      title,
      content: documentoDoTexto(body),
      notebook_id: null,
    });
    check(receipt.result === "applied" && receipt.version === 1, "criação");
    return id;
  }

  if (mode === "areaFlow") {
    await files.criarPasta("Vazia");
    await refused("arquivo_mudou", files.criarPasta("Vazia"));
    await refused("arquivo_mudou", files.renomearPasta("Oficina", "Vazia"));
    await files.renomearPasta("Oficina", "Materiais");
    await refused("invalido", files.removerPasta("Materiais"));
    check((await files.pastas()).join("|") === "Materiais|Vazia", "pastas");
    await files.removerPasta("Vazia");
    await refused("nao_encontrado", files.abrirFora("Ausente.md"));
    check((await files.listar()).length === 0, "nome incompatível");
    mark("OK pastas");

    const id = await create("Carta", "Rascunho");
    const original = await read(id);
    check(original.content === documentoDoTexto("Rascunho"), "corpo inicial");
    check((await files.ler("Carta.md")).texto.includes("Rascunho"), "arquivo inicial");
    mark("OK criar");
    const edit = await send("salvarNota", id, original.version, {
      content: documentoDoTexto("Revisto"),
    });
    const saved = await read(id);
    check(edit.result === "applied" && saved.version === 2, "versão editada");
    check((await files.ler("Carta.md")).texto.includes("Revisto"), "arquivo editado");
    const [row] = await files.listar();
    check(row?.caminho === "Carta.md" && row.modificado > 0, "data da nota");
    mark("OK editar");

    // Outro processo altera o corpo preservando o cabeçalho. Espera pelo aviso da pasta.
    let notified = false;
    const stop = files.observar(() => {
      notified = true;
    });
    mark("alterar carta");
    for (let i = 0; i < 120; i++) {
      if (
        notified &&
        (await list()).some((item) => item.id === id && item.first_line === "Externo")
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    stop();
    check(
      notified && (await list()).some((item) => item.first_line === "Externo"),
      "aviso externo",
    );
    check((await read(id)).content === documentoDoTexto("Externo"), "leitura externa");
    mark("OK externo");
    const stale = await send("salvarNota", id, saved.version, {
      content: documentoDoTexto("Local"),
    });
    check(stale.result === "conflict" && stale.code === "guardada_a_parte", "recibo de conflito");
    check((await files.ler("Carta.md")).texto.includes("Externo"), "preservar edição");
    check((await files.ler(copyPath)).texto.includes("Local"), "preservar cópia");
    mark("OK conflito");

    const discard = await create("Recorte", "Temporário");
    const hash = (await files.ler("Recorte.md")).soma;
    check((await send("excluirNota", discard, 1)).version === 2, "exclusão");
    check(
      (await trash())[0]?.id === discard && !(await list()).some((item) => item.id === discard),
      "excluída",
    );
    check((await files.ler(".excluidas/Recorte.md")).soma === hash, "arquivo na lixeira");
    mark("OK excluir");
    check(
      (await send("restaurarNota", discard, 2, { deleted: false })).version === 3,
      "restauração",
    );
    check(
      (await files.ler("Recorte.md")).soma === hash && !(await trash()).length,
      "arquivo restaurado",
    );
    mark("OK restaurar");
    check((await send("excluirNota", discard, 3)).version === 4, "nova exclusão");
    check(
      (await send("esvaziarNotasExcluidas", ids.novo(), null)).result === "applied",
      "esvaziar",
    );
    check(!(await trash()).length && (await list()).length === 2, "preservar ativas");
    const kept = await files.listar();
    check(
      kept.length === 2 && kept.every((file) => !file.caminho.startsWith(".excluidas/")),
      "disco após esvaziar",
    );
    mark("OK esvaziar");
  } else if (mode === "areaCrash") {
    const id = await create("Retomar", before);
    await send("salvarNota", id, 1, { content: documentoDoTexto(interrupted) });
    throw Error("faltou a interrupção");
  } else if (mode === "areaRecover") {
    check((await pending()).length === 2, "pendente e bloco");
    check((await files.ler("Retomar.md")).texto.includes(before), "versão anterior");
    const recovered = (await list()).find((item) => item.title === "Retomar");
    check(
      recovered && (await read(recovered.id)).content === documentoDoTexto(interrupted),
      "retomada",
    );
    check((await files.ler("Retomar.md")).texto.includes(interrupted), "arquivo retomado");
    check(!(await pending()).length, "pendência já resolvida");
    mark("OK retomada");
  } else if (mode === "areaRebuild") {
    check(
      !(await rows()).some((key) => key.startsWith("copia.nota_em_arquivo~")),
      "índice inicial",
    );
    const rebuilt = await list();
    const paths = await files.listar();
    check(paths.length === 4 && rebuilt.length === 4, "quantidade reindexada");
    for (const file of paths) {
      const note = rebuilt.find(
        (n) =>
          n.title.normalize("NFC") ===
          file.caminho.split("/").at(-1)?.normalize("NFC").slice(0, -3),
      );
      check(note, "nota reindexada");
      const contents = (await files.ler(file.caminho)).texto;
      check(contents.includes(note.first_line) && note.first_line, "texto reindexado");
      if (file.caminho.startsWith("Materiais/"))
        check(note.notebook_name === "Materiais", "caderno");
      else check(contents.includes(`id: ${note.id}`), "identidade reindexada");
    }
    check(
      (await rows()).filter((key) => key.startsWith("copia.nota_em_arquivo~")).length === 4,
      "índice no disco",
    );
    mark("OK índice");
  } else throw Error("modo de notas");
  return mode;
}
