/**
 * Sonda MC28-03: a recuperação de senha não espera atrás dos avisos de contas a pagar.
 *
 * Destino: packages/servidor/tests/sonda-mc28-03-ordem.banco.test.ts
 * Comando:
 *   pnpm vitest run packages/servidor/tests/sonda-mc28-03-ordem.banco.test.ts --project banco --maxWorkers=1 --disableConsoleIntercept
 *
 * Esperado em 837bb2df e em junta/leva-30 (fc605b17): VERMELHO, e é achado ("ACHADO 3").
 */
import { instante } from "@app/base/tempo";
import { simularProvedorDeEmail } from "@app/conectores/simulador-email";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { Ambiente } from "../../testes/ambiente.ts";
import { criarCorreio, LIMITES_DE_EMAIL } from "../email.ts";
import { abrirAnotacoes } from "./apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

it("ACHADO 3: com avisos acumulados, a recuperação sai no primeiro passe", async () => {
  let adiantado = 0;
  const agora = () => instante(new Date(Date.now() + adiantado).toISOString());
  const provedor = simularProvedorDeEmail();
  const correio = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: `1:${"s".repeat(43)}`,
    provedor,
    remetente: "nao-responda@exemplo.invalid",
    agora,
    registrar: () => {},
    conferirAviso: async () => true,
  });
  const conta = async () => {
    const { titular } = await ambiente.pessoa();
    const [linha] = await ambiente.comoAdmin<{ email: string }>(
      'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1 RETURNING email',
      [titular],
    );
    return { titular, email: (linha as { email: string }).email };
  };
  const a = await conta();
  const b = await conta();
  for (let n = 0; n < LIMITES_DE_EMAIL.porPasso; n++) {
    await correio.enfileirar({
      tipo: "aviso",
      para: a.email,
      conta: a.titular,
      ocorrencia: crypto.randomUUID(),
      link: "https://exemplo.invalid/financas",
      cancelamento: "https://exemplo.invalid/api/cancelar-avisos?codigo=sintetico",
      assunto: "",
      texto: "",
    });
  }
  adiantado = 1_000;
  const token = await ambiente.identidade.senhas.emitirRecuperacao(b.email, agora(), 3600);
  await correio.enfileirar({
    tipo: "recuperacao",
    para: b.email,
    assunto: "",
    texto: "",
    link: `https://exemplo.invalid/nova-senha#${token}`,
  });
  await correio.despachar();
  expect(provedor.entregues.map(({ mensagem }) => mensagem.tipo)).toContain("recuperacao");
});
