/**
 * A cópia do Drive com a credencial guardada de verdade: o 401 devolve só o pedido de renovação,
 * que passa pelo cofre e pela fila, e a leitura seguinte sai com o acesso novo (ADR 0116).
 */
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import type { Ler } from "@app/servidor/modulo";
import { ORIGEM } from "@app/testes/ambiente";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type Bancada, conta, montarBancada } from "./apoio.ts";

const PDF = "%PDF-1.7\nsintético\n%%EOF";
let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
/** Os acessos com que o Drive foi chamado, e o que ele passou a recusar. */
let acessos: string[];
let recusado: string | null;

beforeEach(async () => {
  acessos = [];
  recusado = null;
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  bancada = await montarBancada(undefined, [
    provedorDoGoogle(
      google,
      google.transportar,
      {
        cliente: "sintetico",
        segredo: "sintetico",
        retorno: `${ORIGEM}/api/conexoes/google/seletor/retorno`,
      },
      true,
    ),
  ]);
});
afterEach(() => bancada?.fechar());

async function drive(pedido: Request) {
  const url = new URL(pedido.url);
  if (!url.pathname.startsWith("/drive/v3/files/")) return new Response(null, { status: 404 });
  const acesso = pedido.headers.get("authorization") ?? "";
  acessos.push(acesso);
  if (acesso === recusado) return new Response(null, { status: 401 });
  if (url.searchParams.get("alt") === "media") return new Response(PDF);
  return Response.json({
    id: "arquivo-a",
    name: "Sintético.pdf",
    mimeType: "application/pdf",
    size: String(Buffer.byteLength(PDF)),
    version: "1",
    capabilities: { canDownload: true },
  });
}

async function filaEmDia() {
  await bancada.executor.executar();
  await bancada.executor.executar();
}

it("o 401 pede a renovação pelo cofre e pela fila, sem derrubar a conta", async () => {
  const pessoa = await bancada.pessoa();
  const autorizar = async (conexao?: Id, finalidade?: "drive") => {
    const endereco = await bancada.abrir(pessoa, "google", conexao, finalidade);
    const volta = google.decidir(endereco, { conta: conta("copia") });
    const fim = await bancada.concluir(pessoa, "google", volta);
    if (!fim.conexao) throw new Error("Conexão ausente.");
    return fim.conexao;
  };
  const conexao = await autorizar();
  await autorizar(conexao, "drive");
  const arquivo = bancada.ambiente.novoId();
  await bancada.ambiente.comoAdmin(
    `INSERT INTO google_drive_items (owner_id, id, connection_id, external_id, created_at,
       changed_at, changed_channel) VALUES ($1, $2, $3, 'arquivo-a', now(), now(), 'web')`,
    [pessoa.titular, arquivo, conexao],
  );
  const ler: Ler = (trabalho) =>
    bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      trabalho({
        banco,
        titular: pessoa.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: bancada.ambiente.relogio.agora(),
      }),
    );
  const pedido = () => ({
    conexao,
    arquivo,
    sinal: AbortSignal.timeout(5_000),
    transportar: drive,
  });
  const metadados = () => bancada.conexoes.metadadosDaCopiaGoogle(ler, pedido());
  const situacao = () =>
    bancada.ambiente.comoAdmin("SELECT status FROM connections WHERE owner_id = $1 AND id = $2", [
      pessoa.titular,
      conexao,
    ]);

  const lido = await metadados();
  if (!lido || "renovar" in lido) throw new Error("A leitura não respondeu.");
  const antigo = acessos[0];

  recusado = antigo ?? null;
  const recusa = await metadados();
  if (!recusa || !("renovar" in recusa)) throw new Error("O 401 não pediu renovação.");
  // Só a função atravessa a porta: o acesso recusado fica no módulo.
  expect(Object.keys(recusa)).toEqual(["renovar"]);
  expect(await situacao()).toEqual([{ status: "active" }]);

  await ler(recusa.renovar);
  await filaEmDia();
  expect(await metadados()).toMatchObject({ metadados: { nome: "Sintético.pdf" } });
  const novo = acessos.at(-1);
  expect(novo).not.toBe(antigo);

  // Trocado o acesso, o pedido velho já não vale: nada é renovado de novo.
  await ler(recusa.renovar);
  await filaEmDia();
  await metadados();
  expect(acessos.at(-1)).toBe(novo);

  // O mesmo no download, que é outra chamada.
  const bytes: number[] = [];
  const receber = () =>
    bancada.conexoes.receberCopiaGoogle(
      ler,
      { ...pedido(), geracao: lido.geracao, metadados: lido.metadados, formato: "original" },
      async (conteudo) => {
        bytes.push((await new Response(conteudo.bytes).arrayBuffer()).byteLength);
      },
    );
  recusado = novo ?? null;
  const noDownload = await receber();
  if (typeof noDownload !== "object") throw new Error("O download não pediu renovação.");
  expect(bytes).toEqual([]);
  await ler(noDownload.renovar);
  await filaEmDia();
  expect(await receber()).toBe(true);
  expect(bytes).toEqual([Buffer.byteLength(PDF)]);
  expect(await situacao()).toEqual([{ status: "active" }]);
});
