/** Os aparelhos ficam no esquema de identidade: a exportação os leva e Ajustes os lista. */

import { criarApi } from "@app/servidor/api";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  type Ambiente,
  abrirAmbiente,
  ORIGEM,
  type Pessoa,
} from "../../../packages/testes/ambiente.ts";
import { contaNoServidor } from "../servidor.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: [contaNoServidor], conta: contaNoServidor });
});
afterAll(() => ambiente?.fechar());

const registrar = (titular: string, nome: string, id: string, cliente = "app-mac") =>
  ambiente.comoAdmin(
    `INSERT INTO identity.device (owner_id, client_id, id, name, app_version, last_contact_at)
     VALUES ($1, $4, $2, $3, '0.1.0', $5)`,
    [titular, id, nome, cliente, ambiente.relogio.agora()],
  );

const nomes = (lista: { corpo: { data: { devices: { name: string; current: boolean }[] } } }) =>
  lista.corpo.data.devices.map(({ name, current }) => (current ? `${name} (este)` : name));

/** Os mesmos pedidos, feitos pelo app do Mac instalado no aparelho dado. */
function peloMac(pessoa: Pessoa, aparelho: string) {
  const api = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: pessoa.titular,
        canal: "mac",
        cliente: "app-mac",
        aparelho,
        capacidades: "todas",
        doAplicativo: true,
      }),
    },
  });
  const cabecalhos = { authorization: "Bearer token_sintetico" };
  return {
    async consulta(nome: string) {
      const resposta = await api.tratar(
        new Request(`${ORIGEM}/api/v1/consultas/${nome}`, { headers: cabecalhos }),
      );
      return { status: resposta.status, corpo: await resposta.json() };
    },
    async comando(nome: string) {
      const resposta = await api.tratar(
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: { ...cabecalhos, "content-type": "application/json" },
          body: JSON.stringify(pessoa.envelope(nome, { changes: {} })),
        }),
      );
      return { status: resposta.status, corpo: await resposta.json() };
    },
  };
}

it("lista os aparelhos ligados à conta, marca o atual e desconecta só os outros", async () => {
  const [ana, beto] = [await ambiente.pessoa(), await ambiente.pessoa()];
  const [este, outro, timbro, agente, encerrado, alheio] = ["c", "d", "e", "f", "g", "h"].map(
    (letra) => letra.repeat(43),
  ) as [string, string, string, string, string, string];
  await registrar(ana.titular, "Mac do escritório", outro);
  await registrar(ana.titular, "Mac de casa", este);
  await registrar(ana.titular, "Gravador", timbro, "timbro");
  await registrar(ana.titular, "Claude Code", agente, "agente-claude-code");
  await registrar(ana.titular, "Mac antigo", encerrado);
  await ambiente.comoAdmin("UPDATE identity.device SET ended_at = now() WHERE id = $1", [
    encerrado,
  ]);
  await registrar(beto.titular, "Mac de Beto", alheio);
  const mac = peloMac(ana, este);

  // O agente tem a própria lista, e o que já saiu não volta.
  const lista = await mac.consulta("aparelhosDaConta");
  expect(lista.status).toBe(200);
  expect(nomes(lista)).toEqual(["Mac de casa (este)", "Mac do escritório", "Gravador"]);
  expect(lista.corpo.data.devices[0]).toEqual({
    id: este,
    client_id: "app-mac",
    name: "Mac de casa",
    app_version: "0.1.0",
    created_at: expect.any(String),
    last_contact_at: expect.any(String),
    access_expired: false,
    current: true,
  });
  // No navegador nenhum aparelho da lista é o que está em uso.
  expect(nomes(await ana.consulta("aparelhosDaConta"))).toEqual([
    "Mac do escritório",
    "Mac de casa",
    "Gravador",
  ]);

  const feito = await mac.comando("desconectarOutrosAparelhos");
  expect(feito.corpo.receipt.result).toBe("applied");
  expect(nomes(await mac.consulta("aparelhosDaConta"))).toEqual(["Mac de casa (este)"]);
  const vivos = await ambiente.comoAdmin(
    "SELECT name FROM identity.device WHERE owner_id = ANY($1) AND ended_at IS NULL ORDER BY name",
    [[ana.titular, beto.titular]],
  );
  expect(vivos.map(({ name }) => name)).toEqual(["Claude Code", "Mac de Beto", "Mac de casa"]);

  const denovo = await mac.comando("desconectarOutrosAparelhos");
  expect(denovo.corpo.receipt).toMatchObject({
    code: "nao_encontrado",
    message: "Não há outro aparelho conectado.",
  });
});

it("pelo site desconecta todos os apps e mantém o navegador e a outra conta", async () => {
  const [ana, beto] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await registrar(ana.titular, "Mac de casa", "i".repeat(43));
  await registrar(ana.titular, "Mac do trabalho", "j".repeat(43));
  await registrar(beto.titular, "Outro Mac", "k".repeat(43));

  const lista = await ana.consulta("aparelhosDaConta");
  expect(nomes(lista)).toEqual(["Mac de casa", "Mac do trabalho"]);
  const envio = await ana.comando("desconectarOutrosAparelhos", { changes: {} });
  expect(envio.corpo.receipt.result).toBe("applied");
  const depois = await ana.consulta("aparelhosDaConta");
  expect(depois.status).toBe(200);
  expect(nomes(depois)).toEqual([]);
  expect(nomes(await beto.consulta("aparelhosDaConta"))).toEqual(["Outro Mac"]);
});

it("leva os aparelhos da própria conta, com nome, versão e último contato", async () => {
  const [ana, beto] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await registrar(ana.titular, "Mac de Ana", "a".repeat(43));
  await registrar(beto.titular, "Mac de Beto", "b".repeat(43));

  const parte = contaNoServidor.dadosDaConta.partesAdicionais?.find(
    ({ tipo }) => tipo === "aparelhos",
  );
  if (!parte) throw new Error("A conta precisa exportar os aparelhos.");
  const aparelhos = await ambiente.banco.comoPessoa(ana.titular, (banco) =>
    parte.ler({ banco, titular: ana.titular } as never, null, 1),
  );
  expect(aparelhos.depois).toBeNull();
  expect(aparelhos.linhas).toEqual([
    expect.objectContaining({
      name: "Mac de Ana",
      app_version: "0.1.0",
      last_contact_at: expect.any(Date),
      ended_at: null,
    }),
  ]);
});

it("exporta apenas o estado de endereço da própria conta", async () => {
  const [ana, beto] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await ambiente.comoAdmin(
    "INSERT INTO identity.pending_email_change (owner_id, address, requested_at) VALUES ($1, $2, now()), ($3, $4, now())",
    [ana.titular, "novo-a@exemplo.invalid", beto.titular, "novo-b@exemplo.invalid"],
  );
  const dados = await ambiente.banco.comoPessoa(ana.titular, (banco) =>
    contaNoServidor.dadosDaConta.exportar({ banco, titular: ana.titular } as never),
  );
  expect(JSON.stringify(dados)).toContain("novo-a@exemplo.invalid");
  expect(JSON.stringify(dados)).not.toContain("novo-b@exemplo.invalid");
});
