/** Prova da junção de Notas: a ponte, o disco e a tela são os de produção. */
import { criarOperacao, FalhaDeDados } from "@app/cliente/dados";
import { notasDoMac } from "@app/cliente/mac";
import { respostaCadernos, respostaExcluidas, respostaNota, respostaNotas } from "@app/notas/contrato";
import { documentoDoTexto } from "@app/notas/dominio";
import { abrirDadosDoMac, ids, relogio } from "../pagina/dados.ts";

const say = (text: string) =>
  Reflect.get(window, "webkit").messageHandlers.prova.postMessage(text.replaceAll("\n", " "));
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const get = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s);
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const body = () => get("#notas")?.textContent ?? "";

async function wait<T>(what: () => T, label: string, tries = 300): Promise<NonNullable<T>> {
  for (let i = 0; i < tries; i++) {
    const found = what();
    if (found) return found as NonNullable<T>;
    await pause(40);
  }
  throw Error(`Espera por ${label} · ${body().slice(0, 160)}`);
}
const why = (e: unknown) => (e instanceof FalhaDeDados ? e.codigo : String(e));
const editor = () => get('#notas [aria-label="Texto da nota"][contenteditable="true"]');
const card = (title: string) =>
  all(".notas-cartao").find(
    (el) => el.querySelector(".notas-cartao-titulo")?.textContent?.trim() === title,
  );
const notes = async () => (await wait(() => get('a[href="#notas"]'), "menu")).click();
async function openNote(title: string) {
  (await wait(() => card(title), title)).click();
}
function type(text: string) {
  const field = editor();
  if (!field) throw Error("sem editor");
  field.focus();
  getSelection()?.selectAllChildren(field);
  if (!document.execCommand("insertText", false, text)) throw Error("digitação recusada");
}
const save = () => (Reflect.get(window, "salvarAntesDeFechar") as () => Promise<boolean>)();
async function photo(name: string) {
  for (const theme of ["claro", "grafite"]) {
    document.documentElement.dataset.mcTheme = theme;
    await document.fonts.ready;
    await pause(400);
    say(`foto ${name}-${theme}`);
    await pause(1300);
  }
}

async function raw(action: string, fields: Record<string, unknown>) {
  const reply = await Reflect.get(window, "webkit")
    .messageHandlers.ponte.postMessage({ contract: "ponte-mac/v1", type: "notas", action, ...fields })
    .catch((e: unknown) => ({ ok: false, error: { code: `exceção ${e}` } }));
  say(`R ${reply.ok ? "ACEITOU" : reply.error?.code} ${action} ${JSON.stringify(fields).slice(0, 150)}`);
  return reply;
}

export async function run(mode: string) {
  const files = notasDoMac();
  const data = abrirDadosDoMac();
  const send = async (
    command: string,
    entity_id: string,
    observed_version: number | null,
    values: Record<string, unknown> = {},
  ) => {
    try {
      const r = await data.enviar(
        criarOperacao(
          {
            command,
            entity_id,
            observed_version,
            changes: Object.fromEntries(Object.entries(values).map(([f, next]) => [f, { next }])),
          },
          { ids, relogio },
        ),
      );
      say(`C ${command} ${r.result} ${"code" in r ? r.code : ""} v${r.version}`);
      return r;
    } catch (e) {
      say(`C ${command} RECUSOU ${why(e)} ${e instanceof Error ? e.message : ""}`);
      return null;
    }
  };
  const list = async () => respostaNotas.parse(await data.consultar("notas")).items;
  const books = async () => respostaCadernos.parse(await data.consultar("cadernos")).items;
  const trash = async () => respostaExcluidas.parse(await data.consultar("notasExcluidas")).items;
  const byTitle = async (title: string) => {
    const found = (await list()).find((n) => n.title === title);
    if (!found) throw Error(`sem a nota ${title}`);
    return found;
  };
  const book = async (name: string) => {
    const found = (await books()).find((n) => n.name === name);
    if (!found) throw Error(`sem o caderno ${name}: ${(await books()).map((b) => b.name)}`);
    return found;
  };

  if (mode === "areaMenu") {
    await wait(() => get('a[href="#notas"]'), "menu");
    say(`menu ${all("nav a, nav button").map((a) => a.textContent?.trim()).join(" | ")}`);
    say(`habitos ${document.documentElement.outerHTML.includes("bitos")}`);
    await notes();
    await wait(() => card("Simples"), "lista");
    await photo("lista");
    return mode;
  }

  if (mode === "areaLatino") {
    await notes();
    await wait(() => card("Simples"), "lista", 120);
    say(`latino ${!!card("Latino")}`);
    (await wait(() => card("Latino"), "nota em outra codificação", 25)).click();
    await pause(900);
    say(`abriu ${editor() ? "editor" : get(".nota-leitura") ? "leitura" : "nada"} · ${body().slice(-260)}`);
    await photo("outra-codificacao");
    return mode;
  }
  if (mode === "areaTrancada") {
    await notes();
    await wait(() => card("Simples"), "lista", 120);
    say(`trancada na lista ${!!card("Trancada")}`);
    return mode;
  }
  if (mode === "areaIds") {
    const ids = (await list()).filter((n) => /Trancada|Interna/.test(n.title)).map((n) => `${n.title}=${n.id}`);
    say(`ids ${ids.sort().join(" ")}`);
    say(`cadernos ${(await books()).map((b) => `${b.name}=${b.id}`).sort().join(" ")}`);
    return mode;
  }
  if (mode === "areaTravada") {
    await notes();
    for (const title of ["Travada", "SoLeitura"]) {
      await openNote(title);
      await wait(() => editor()?.textContent?.includes("original"), title);
      type(`${title} com texto novo`);
      await pause(0);
      say(`gravou ${title} ${await save()} · ${body().slice(-200)}`);
      await pause(6500);
      say(`outra nota responde ${await list().then((l) => l.length, why)}`);
      say(`travada confere ${title}`);
      await pause(300);
      const other = card("Viagem");
      other?.click();
      await pause(1500);
      say(`abriu Viagem ${!!other} ${editor()?.textContent?.slice(0, 40)} · ${body().slice(-200)}`);
      await photo(`travada-${title.toLowerCase()}`);
    }
    say("tentar sair");
    await pause(4000);
    say("continua aberta");
    return mode;
  }
  if (mode === "areaDestravada") {
    await notes();
    await wait(() => card("Viagem"), "lista", 200);
    await pause(3000);
    say(`lista ${(await files.listar()).map((f) => f.caminho).sort().join(" | ")}`);
    return mode;
  }
  if (mode === "areaSaiJa") {
    await notes();
    await openNote("Viagem");
    await wait(() => editor()?.textContent?.includes("Texto"), "viagem");
    type("Digitado e fechado na hora");
    say("sair");
    await pause(20000);
    throw Error("não encerrou");
  }
  if (mode === "areaLimite") {
    const one = btoa("invasor");
    const sum = "0".repeat(64);
    const paths = [
      "../Fora.md", "Pai/../../Fora.md", "./Simples.md", "Pai/./Solta.md", "..", "../", "/etc/hosts",
      "/etc/hosts.md", ".excluidas/../../Fora.md", ".excluidas/../Simples.md", 
      "Atalho.md", "PastaAtalho/Segredo.md", "Duro.md", ".oculta/Segredo.md", ".git.md", "Simples.md/",
      "Simples.md/x.md", "Pai//Solta.md", "", "a\u0000.md", "a\n.md", "C:\\x.md", "A:B.md", "x\u2028.md",
      `${"a".repeat(300)}.md`, `${"p/".repeat(600)}x.md`, "Foto.txt", "Atalho.md/../Simples.md",
      "Simples.MD/../../Fora.md", "\ud800.md",
    ];
    for (const caminho of paths) {
      await raw("ler", { caminho, inicio: 0, soma: null });
      await raw("gravar", { caminho: caminho.replace(/Simples\.md$/, "Nova.md"), conteudo: one, soma: null });
      await raw("gravar", { caminho, conteudo: one, soma: sum });
      await raw("mover", { caminho: "Simples.md", destino: caminho, soma: sum });
      await raw("apagar", { caminho, soma: sum });
      await raw("abrirFora", { caminho });
    }
    const { soma } = await files.ler("Simples.md");
    say("LEGITIMO a soma certa");
    for (const destino of ["../Sumiu.md", "PastaAtalho/Sumiu.md", "/tmp/Sumiu.md", "Pai/../../Sumiu.md", "Atalho.md"])
      await raw("mover", { caminho: "Simples.md", destino, soma });
    await raw("apagar", { caminho: "Simples.md", soma });
    for (const nome of ["..", ".", "../X", "/tmp/X", "a/b", ".x", "", "PastaAtalho", "a\u0000", "A:B"]) {
      await raw("criarPasta", { nome });
      await raw("removerPasta", { nome });
      await raw("renomearPasta", { nome: "Pai", novo: nome });
      await raw("renomearPasta", { nome, novo: "Levada" });
    }
    await raw("removerPasta", { nome: ".excluidas" });
    await raw("renomearPasta", { nome: ".excluidas", novo: "Aberta" });
    say(`lista ${(await files.listar()).map((f) => f.caminho).sort().join(" | ")}`);
    say(`pastas ${(await files.pastas()).join(" | ")}`);
    return mode;
  }

  if (mode === "areaAbrir") {
    await notes();
    await wait(() => all(".notas-cartao").length > 5, "lista");
    const titles = all(".notas-cartao-titulo").map((el) => el.textContent?.trim() ?? "");
    for (const title of titles) {
      await openNote(title);
      await pause(500);
      say(`abriu ${title} · ${editor() ? "editor" : get(".nota-leitura") ? "leitura" : "nada"}`);
      if (title === "Tabela") await photo("leitura");
      // Foco e seleção dentro da nota, como quem só lê.
      editor()?.focus();
      await pause(100);
    }
    say("sair");
    await pause(20000);
    throw Error("não encerrou");
  }

  if (mode === "areaDados") {
    // Desconhecido: excluir e restaurar.
    for (const title of ["Tabela", "Marca"]) {
      const n = await byTitle(title);
      await send("excluirNota", n.id, n.version);
      const gone = (await trash()).find((t) => t.title === title);
      say(`excluida ${title} ${!!gone}`);
      await pause(300);
      say(`confere ${title}`);
      await pause(500);
      if (gone) await send("restaurarNota", n.id, gone.version, { deleted: false });
    }
    // Nota conhecida: editar mantém o que o Finder guarda?
    const plain = await byTitle("Simples");
    await send("salvarNota", plain.id, plain.version, { content: documentoDoTexto("Texto novo") });
    const obs = await byTitle("Propriedades");
    await send("salvarNota", obs.id, obs.version, { content: documentoDoTexto("Corpo novo") });
    // Dentro de "Pai / Filho".
    say(`cadernos ${(await books()).map((b) => b.name).join(" | ")}`);
    const loose = await byTitle("Solta");
    await send("excluirNota", loose.id, loose.version);
    const inner = await byTitle("Dentro");
    await send("excluirNota", inner.id, inner.version);
    say(`dentro ainda ativa ${(await list()).some((n) => n.title === "Dentro")}`);
    // Caderno com anexo.
    const work = await book("Obra");
    await send("renomearCaderno", work.id, work.version, { name: "obra" });
    const lower = (await books()).find((b) => b.id === work.id);
    say(`caixa ${lower?.name}`);
    await send("renomearCaderno", work.id, lower?.version ?? 0, { name: "Reforma" });
    const reform = (await books()).find((b) => b.id === work.id);
    say("confere anexo renomeado");
    await pause(500);
    await send("excluirCaderno", work.id, reform?.version ?? 0, { deleted: true, notes_to: "trash" });
    say("confere anexo excluido");
    await pause(500);
    const father = await book("Pai");
    await send("excluirCaderno", father.id, father.version, { deleted: true, notes_to: "trash" });
    say(`cadernos ${(await books()).map((b) => b.name).join(" | ")}`);
    const old = await byTitle("Antiga");
    await send("excluirNota", old.id, old.version);
    for (const t of await trash()) say(`data ${t.title} ${t.deleted_at}`);
    return mode;
  }

  if (mode === "areaRebuild") {
    for (const t of await trash()) say(`data ${t.title} ${t.deleted_at}`);
    for (const n of await list()) say(`nota ${n.title} · ${n.notebook_name ?? "-"} · ${n.first_line.slice(0, 40)}`);
    return mode;
  }

  if (mode === "areaEsvaziar") {
    say(`antes ${(await trash()).map((t) => t.title).join(" | ")}`);
    await notes();
    const nav = await wait(
      () => all(".notas-caderno").find((el) => el.textContent?.includes("Excluídas")),
      "excluídas",
    );
    nav.click();
    const empty = await wait(
      () => all("#notas button").find((b) => b.textContent?.trim().startsWith("Esvaziar")),
      "esvaziar",
    );
    await photo("excluidas");
    const before = (await trash()).length;
    empty.click();
    const box = await wait(() => get("dialog[open]"), "confirmação");
    await pause(600);
    say(`confirmação ${box.textContent?.trim()} · foco ${document.activeElement?.textContent}`);
    await photo("confirmar");
    say(`sem confirmar ${(await trash()).length === before}`);
    const cancel = all("dialog[open] button").find((b) => b.textContent?.trim() === "Cancelar");
    cancel?.click();
    await wait(() => !get("dialog[open]"), "cancelar");
    say(`cancelado ${(await trash()).length === before}`);
    say("confere cancelado");
    await pause(500);
    empty.click();
    await wait(() => get("dialog[open]"), "confirmação de novo");
    all("dialog[open] button").find((b) => /^Esvaziar/.test(b.textContent?.trim() ?? ""))?.click();
    await pause(3000);
    // Ler por aqui usaria outra cópia do índice: a tela e o disco respondem.
    say(`depois ${all("#notas button").filter((b) => b.textContent?.trim() === "Restaurar").length} na tela · ${body().slice(0, 120)}`);
    return mode;
  }

  if (mode === "areaGolpe") {
    await notes();
    await openNote("Diario");
    await wait(editor, "editor");
    const start = Number(/Parte (\d+)/.exec(editor()?.textContent ?? "")?.[1] ?? 0);
    say(`leu ${start}`);
    for (let i = start + 1; i < start + 4000; i++) {
      type(`Parte ${i} ${"palavra ".repeat(400)}fim`);
      say(`digitou ${i}`);
      // O pedido de fechar chega em outra volta da página, nunca dentro da própria tecla.
      await pause(0);
      if (await save()) say(`salvo ${i}`);
    }
    throw Error("faltou a interrupção");
  }
  if (mode === "areaDigita") {
    // Sem forçar o salvamento: quanto texto uma queda leva.
    await notes();
    await openNote("Diario");
    await wait(editor, "editor");
    const t0 = performance.now();
    for (let i = 0; i < 400; i++) {
      type(`Segundo ${((performance.now() - t0) / 1000).toFixed(1)}`);
      say(`digitou ${((performance.now() - t0) / 1000).toFixed(1)}`);
      await pause(200);
    }
    throw Error("faltou a interrupção");
  }
  if (mode === "areaVer") {
    await notes();
    await openNote("Diario");
    await wait(editor, "editor");
    await pause(700);
    say(`texto ${editor()?.textContent?.slice(0, 40)} … ${editor()?.textContent?.slice(-4)}`);
    say(`lista ${(await files.listar()).map((f) => f.caminho).sort().join(" | ")}`);
    return mode;
  }

  if (mode === "areaCorrida") {
    await notes();
    for (let i = 1; i <= 8; i++) {
      await openNote(`Corrida ${i}`);
      await wait(() => editor()?.textContent?.includes("início"), `corrida ${i}`);
      type(`dentro ${i}`);
      say(`digitou ${i}`);
      if (i % 2) await pause(12 * i);
      const ok = await save();
      say(`respondeu ${i} ${ok}`);
      await pause(900);
      await save();
      say(`confere ${i}`);
      await pause(400);
    }
    return mode;
  }

  if (mode === "areaPasta") {
    await notes();
    await openNote("Viagem");
    await wait(() => editor()?.textContent?.includes("Roteiro"), "viagem");
    type("Texto digitado sem a pasta");
    say("tirar pasta");
    await wait(() => body().includes("não foi encontrada"), "aviso da pasta");
    say(`salvou sem pasta ${await save()}`);
    await photo("pasta-ausente");
    say("tentar sair");
    await pause(2500);
    say(`continua aberta ${document.body.textContent?.includes("Ainda há texto por salvar")}`);
    say("devolver pasta");
    await pause(1200);
    all("#notas button").find((b) => b.textContent?.trim() === "Tentar de novo")?.click();
    await wait(() => card("Viagem"), "volta da lista");
    await pause(800);
    say(`depois da volta ${editor()?.textContent?.slice(0, 60)}`);
    say("sair");
    await pause(20000);
    throw Error("não encerrou");
  }

  if (mode === "areaRapida") {
    await notes();
    (await wait(() => get("#notas .notas-rapida"), "botão da nota rápida")).click();
    const field = await wait(() => get<HTMLTextAreaElement>("dialog[open] textarea"), "campo");
    field.focus();
    document.execCommand("insertText", false, "Lembrar da janela aberta");
    await wait(() => field.value.includes("janela aberta"), "digitado");
    say("sair");
    await pause(20000);
    throw Error("não encerrou");
  }

  if (mode === "areaEstado") {
    say(`estado ${JSON.stringify(await files.situacao())}`);
    try {
      say(`arquivos ${(await files.listar()).map((f) => f.caminho).join(" | ")}`);
    } catch (e) {
      say(`arquivos RECUSOU ${why(e)}`);
    }
    return mode;
  }
  const read = respostaNota;
  void read;
  throw Error("modo desconhecido");
}
