const LINHAS: string[] = [];
/**
 * REV-OP-03. Copiar para packages/servidor/tests/ em 2530e793 e rodar com --silent=false:
 *   pnpm vitest run --project banco --silent=false packages/servidor/tests/sonda-fila.banco.test.ts
 * Só mede e imprime linhas "REV"; nenhuma expectativa de veredito. Só dado sintético.
 */
import { instante } from "@app/base/tempo";
import { simularProvedorDeEmail } from "@app/conectores/simulador-email";
import { afterAll, beforeAll, beforeEach, it, vi } from "vitest";
import type { Ambiente } from "../../testes/ambiente.ts";
import { criarCorreio } from "../email.ts";
import { abrirAnotacoes } from "./apoio.ts";

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
let ambiente: Ambiente;
let adiantado = 0;
let provedor: ReturnType<typeof simularProvedorDeEmail>;
let registros: Record<string, unknown>[] = [];
const diga = (texto: string) => LINHAS.push(`REV ${texto}\n`);
const agora = () => instante(new Date(Date.now() + adiantado).toISOString());
const correio = (segredo = "s".repeat(64)) =>
  criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo,
    provedor,
    remetente: "nao-responda@exemplo.invalid",
    agora,
    registrar: (registro) => registros.push(registro as Record<string, unknown>),
  });

beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
beforeEach(async () => {
  await ambiente.comoAdmin(
    "DELETE FROM identity.email_outbox; DELETE FROM identity.email_sent;" +
      " DELETE FROM identity.email_suppression; DELETE FROM identity.email_count",
  );
  adiantado = 0;
  registros = [];
  provedor = simularProvedorDeEmail();
});
afterAll(() => ambiente?.fechar());

async function conta() {
  const { titular } = await ambiente.pessoa();
  const [linha] = await ambiente.comoAdmin<{ email: string }>(
    'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1 RETURNING email',
    [titular],
  );
  return { titular, email: linha?.email ?? "" };
}
async function pedir(email: string, segredo?: string) {
  const token = await ambiente.identidade.senhas.emitirRecuperacao(email, agora(), 3600);
  const link = `https://exemplo.invalid/nova-senha#${token}`;
  await correio(segredo).enfileirar({ tipo: "recuperacao", para: email, assunto: "", texto: "", link });
}
const avisar = (email: string) =>
  correio().enfileirar({ tipo: "senha_trocada", para: email, assunto: "", texto: "" });
const naFila = async () =>
  (await ambiente.comoAdmin<{ n: number }>("SELECT count(*)::int AS n FROM identity.email_outbox"))[0]?.n;
const avisos = () => provedor.entregues.filter((e) => e.mensagem.tipo === "senha_trocada").length;
const contagem = () => correio().contagemDoDia(agora().slice(0, 10));

it("F1 o aviso de senha trocada divide o limite com a recuperação", async () => {
  const a = await conta();
  for (let n = 0; n < 5; n++) {
    await pedir(a.email);
    await correio().despachar();
  }
  await avisar(a.email);
  let saiu: number | null = null;
  for (let minuto = 1; minuto <= 90 && saiu === null; minuto++) {
    adiantado = minuto * MINUTO;
    await correio().despachar();
    if (avisos()) saiu = minuto;
  }
  diga(`F1 cinco recuperações antes: o aviso saiu no minuto ${saiu}`);
});

it("F1b com o endereço da conta trocado durante a espera, o aviso some", async () => {
  const a = await conta();
  for (let n = 0; n < 5; n++) {
    await pedir(a.email);
    await correio().despachar();
  }
  await avisar(a.email);
  await correio().despachar();
  await ambiente.comoAdmin(`UPDATE identity."user" SET email = 'novo-' || email WHERE id = $1`, [a.titular]);
  adiantado = HORA + MINUTO;
  await correio().despachar();
  diga(`F1b avisos entregues=${avisos()} na fila=${await naFila()} último registro=${registros.at(-1)?.codigo}`);
});

it("F2 o aviso é desistido com o provedor fora do ar, bem antes de um dia", async () => {
  const a = await conta();
  await avisar(a.email);
  provedor.programar(...Array.from({ length: 50 }, () => "fora_do_ar" as const));
  let minuto = 0;
  for (; minuto < 1440; minuto++) {
    adiantado = minuto * MINUTO;
    await correio().despachar();
    if (!(await naFila())) break;
  }
  diga(`F2 desistiu no minuto ${minuto} de 1440, com ${provedor.pedidos.length} tentativas`);
});

it("F3 provedor lento passa da posse", async () => {
  provedor = simularProvedorDeEmail({ reconheceRepeticao: false });
  const a = await conta();
  await pedir(a.email);
  const lento = Promise.withResolvers<void>();
  provedor.programar({ esperar: lento.promise });
  const primeiro = correio().despachar();
  await vi.waitFor(() => {
    if (provedor.pedidos.length !== 1) throw new Error("ainda não");
  });
  adiantado = 2 * MINUTO;
  await correio().despachar();
  lento.resolve();
  await primeiro;
  const [linha] = await ambiente.comoAdmin<{ n: number }>("SELECT count(*)::int AS n FROM identity.email_sent");
  const chaves = new Set(provedor.pedidos.map((p) => p.envio.chave)).size;
  diga(
    `F3 pedidos=${provedor.pedidos.length} chaves=${chaves} entregues sem idempotência=${provedor.entregues.length}` +
      ` contados no limite=${linha?.n} contagem=${JSON.stringify(await contagem())}`,
  );
});

it("F4 a posse antiga vale de novo depois de um limite do provedor", async () => {
  const a = await conta();
  await pedir(a.email);
  const lento = Promise.withResolvers<void>();
  provedor.programar({ esperar: lento.promise }, { limite: 1800 });
  const primeiro = correio().despachar();
  await vi.waitFor(() => {
    if (provedor.pedidos.length !== 1) throw new Error("ainda não");
  });
  adiantado = 2 * MINUTO;
  await correio().despachar();
  const espera = async () => {
    const [linha] = await ambiente.comoAdmin<{ em: Date }>("SELECT next_attempt_at AS em FROM identity.email_outbox");
    return linha ? Math.round((linha.em.getTime() - Date.parse(agora())) / 1000) : null;
  };
  const antes = await espera();
  lento.reject(new Error("sem resposta"));
  await primeiro;
  diga(`F4 espera pedida pelo provedor=${antes}s, depois do executor atrasado=${await espera()}s`);
});

it("F5 trocar o segredo", async () => {
  const [a, b] = [await conta(), await conta()];
  await correio().registrarRetorno(a.email, "reclamacao");
  await pedir(a.email);
  const antes = await naFila();
  await pedir(a.email, "n".repeat(64));
  await correio("n".repeat(64)).despachar();
  const recebeu = provedor.entregues.length;
  await pedir(b.email);
  registros = [];
  await correio("n".repeat(64)).despachar();
  diga(
    `F5 quem reclamou: na fila com o segredo antigo=${antes}, entregue com o novo=${recebeu}.` +
      ` Mensagem do segredo antigo: ${registros.map((r) => r.codigo)} na fila=${await naFila()}` +
      ` contagem=${JSON.stringify(await contagem())}`,
  );
});

it("F6 o que é descartado sem deixar rastro", async () => {
  const a = await conta();
  await correio().enfileirar({
    tipo: "confirmacao",
    para: `endereco-novo-${a.email}`,
    link: "https://exemplo.invalid/confirmar#sintetico",
    codigo: "000000",
  } as never);
  const novo = `na fila=${await naFila()} registros=${registros.length}`;
  await correio().registrarRetorno(a.email, "devolvido");
  registros = [];
  await pedir(a.email);
  diga(`F6 confirmação para endereço ainda pendente: ${novo}. Endereço suprimido: na fila=${await naFila()} registros=${registros.length}`);
});

for (let i = 0; i < 14; i++) it(`REV ${i}`, () => { if (LINHAS[i]) throw new Error(LINHAS[i]); });
