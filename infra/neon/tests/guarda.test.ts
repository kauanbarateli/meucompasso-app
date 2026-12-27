/** A porta do CLI: o que precisa valer, junto, antes de cada comando que escreve. */
import { describe, expect, it } from "vitest";
import { BANCO, cliDoNeon, PAPEL, type Posse } from "../cli.ts";
import { type Defeitos, NOME_DO_PROJETO, PRODUCAO, PROJETO, simuladorDoNeon } from "./simulador.ts";

const AGORA = new Date("2026-12-25T22:00:00Z");
/** O nome que a ferramenta dá, com a parte sorteada. */
const DESTA = "pr-03-20261225-2100-d35a";
const SENSIVEIS = ["delete", "restore", "connection-string", "roles", "databases"];
const sensiveis = (verbos: string[]) => verbos.filter((verbo) => SENSIVEIS.includes(verbo));

type Porta = ReturnType<typeof cliDoNeon>;
const escritas = {
  "roles create": (porta, id) => porta.criarPapel(id),
  "databases create": (porta, id) => porta.criarBanco(id),
  "connection-string": (porta, id) => porta.endereco(id, { compartilhada: false }),
  "branches restore": (porta, id) => porta.voltar(id, AGORA, `${DESTA}-antes1`),
  "branches delete": (porta, id) => porta.apagar(id),
} satisfies Record<string, (porta: Porta, id: string) => unknown>;

const posse = (extras: Partial<Posse> = {}): Posse => ({
  id: "br-desta",
  nome: DESTA,
  desde: "2026-12-25T21:00:00.000Z",
  familia: DESTA,
  pedidos: [DESTA],
  soLimpar: false,
  ...extras,
});

/** Um projeto com a branch `br-desta`, pronta para qualquer escrita. */
function montar(posses: Posse[] = [posse()], defeitos: Defeitos = {}, marcas: object = {}) {
  const neon = simuladorDoNeon(defeitos);
  neon.acrescentar("br-desta", DESTA);
  Object.assign(neon.ramos.get("br-desta") ?? {}, {
    papeis: ["neondb_owner", PAPEL],
    bancos: ["neondb", BANCO],
    ...marcas,
  });
  return { neon, porta: cliDoNeon(PROJETO, neon.executar, () => posses, NOME_DO_PROJETO) };
}

describe.each(Object.entries(escritas))("%s", (comando, escrever) => {
  it("aceita a branch desta execução, no projeto, comum e filha da esperada", async () => {
    const { neon, porta } = montar();

    await escrever(porta, "br-desta");

    expect(neon.verbos()).toEqual(["projects", "list", expect.any(String)]);
    expect(sensiveis(neon.verbos())).toHaveLength(1);
  });

  it.each([
    ["sem id", undefined],
    ["com id vazio", ""],
    ["com um nome no lugar do id", "production"],
    ["na produção", PRODUCAO],
    ["em branch de outra pessoa", "br-alheia"],
  ])("recusa %s, sem pedir nada", async (_caso, id) => {
    const { neon, porta } = montar();

    await expect(async () => escrever(porta, id as string)).rejects.toThrow(/Recusado/);

    expect(neon.pedidos).toEqual([]);
  });

  it.each([
    ["é a padrão", { default: true }, /padrão/],
    ["não diz se é a padrão", { default: undefined }, /padrão/],
    ["é a principal", { primary: true }, /padrão/],
    ["está protegida", { protected: true }, /protegida/],
    ["não diz se está protegida", { protected: undefined }, /protegida/],
    ["é de outro projeto", { project_id: "outro-projeto" }, /projeto/],
    ["não diz o projeto", { project_id: undefined }, /projeto/],
    ["é filha de outra", { parent_id: "br-outra" }, /filha/],
    ["não tem mãe", { parent_id: undefined }, /filha/],
    ["mudou de nome", { name: "pr-03-20261225-2100-0000" }, /nome/],
    ["nasceu antes da posse", { created_at: "2026-12-24T00:00:00.000Z" }, /antes/],
    ["não diz quando nasceu", { created_at: undefined }, /antes/],
  ])("recusa a branch que %s, e explica", async (_caso, marcas, motivo) => {
    const { neon, porta } = montar([posse()], {}, marcas);

    await expect(async () => escrever(porta, "br-desta")).rejects.toThrow(motivo);

    expect(sensiveis(neon.verbos())).toEqual([]);
  });

  it.each([
    ["não mostra a branch", (ramos: object[]) => ramos.slice(0, 1)],
    ["mostra a branch duas vezes", (ramos: object[]) => [...ramos, ramos[1]]],
    ["não é uma lista", () => ({ branches: [] })],
    ["traz item sem nome", (ramos: object[]) => [...ramos, { id: "br-x" }]],
  ])("recusa quando a lista atual %s", async (_caso, trocar) => {
    const { neon, porta } = montar([posse()], {
      adulterar: (verbo, resposta) => (verbo === "list" ? trocar(resposta as object[]) : resposta),
    });

    await expect(async () => escrever(porta, "br-desta")).rejects.toThrow(/Recusado.*lista/);

    expect(sensiveis(neon.verbos())).toEqual([]);
  });

  it("recusa o nome que a criação não pediu", async () => {
    const { neon, porta } = montar([posse({ pedidos: [] })]);

    await expect(async () => escrever(porta, "br-desta")).rejects.toThrow(/nunca pediu/);

    expect(sensiveis(neon.verbos())).toEqual([]);
  });

  it("recusa quando há outra com o mesmo nome", async () => {
    const { neon, porta } = montar();
    neon.acrescentar("br-gemea", DESTA);

    await expect(async () => escrever(porta, "br-desta")).rejects.toThrow(/mais de uma/);

    expect(sensiveis(neon.verbos())).toEqual([]);
  });

  it("recusa a branch de nome fora do formato, mesmo anotada com ele", async () => {
    const { neon, porta } = montar(
      [posse({ nome: "pr-03-qualquer" })],
      {},
      {
        name: "pr-03-qualquer",
      },
    );

    await expect(async () => escrever(porta, "br-desta")).rejects.toThrow(/formato/);

    expect(sensiveis(neon.verbos())).toEqual([]);
  });

  it.each([undefined, "producao-de-verdade"])(
    "recusa com o nome do projeto %s, sem escrever",
    async (nome) => {
      const { neon } = montar();
      const porta = cliDoNeon(PROJETO, neon.executar, () => [posse()], nome);

      await expect(async () => escrever(porta, "br-desta")).rejects.toThrow(/nome-do-projeto/);

      expect(neon.verbos()).toEqual(["projects"]);
    },
  );

  const apaga = comando === "branches delete";
  it(`${apaga ? "aceita" : "recusa"} a branch que veio do registro de recuperação`, async () => {
    const { neon, porta } = montar([posse({ soLimpar: true })]);

    const tentativa = (async () => escrever(porta, "br-desta"))();

    if (apaga) await tentativa;
    else await expect(tentativa).rejects.toThrow(/só serve para apagar/);
    expect(sensiveis(neon.verbos())).toHaveLength(apaga ? 1 : 0);
  });
});

it("aceita como mãe a cópia da volta no tempo, se for da mesma criação", async () => {
  for (const [nome, aceita] of [
    [`${DESTA}-antes1`, true],
    ["pr-03-20261225-2100-beef-antes1", false],
  ] as const) {
    const pedida = posse({ pedidos: [DESTA, `${DESTA}-antes1`] });
    const { neon, porta } = montar([pedida], {}, { parent_id: "br-copia" });
    neon.acrescentar("br-copia", nome);

    const tentativa = porta.apagar("br-desta");

    if (aceita) await tentativa;
    else await expect(tentativa).rejects.toThrow(/filha/);
  }
});

it("só cria a partir da padrão deste projeto, e com o prefixo", async () => {
  const { neon, porta } = montar([]);
  const dados = { nome: "pr-03-x", pai: PRODUCAO, maquina: 0.25, expiraEm: AGORA.toISOString() };

  await expect(porta.criar({ ...dados, nome: "producao" })).rejects.toThrow(/pr-03-/);
  expect(neon.pedidos).toEqual([]);
  await expect(porta.criar({ ...dados, pai: "br-desta" })).rejects.toThrow(/padrão/);

  expect(neon.verbos()).toEqual(["projects", "list"]);
});
