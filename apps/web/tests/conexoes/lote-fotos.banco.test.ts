/** A foto do participante chama o provedor: não entra no lote, nem na tela nem no serviço. */
import { ESCOPO_FOTOS_SIMULADO } from "@app/conectores/google/fotos";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

const ORIGEM = "http://localhost:3000";
const imagem = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  ),
);
let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
let chamadasAoProvedor: number;

beforeEach(async () => {
  chamadasAoProvedor = 0;
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
    contatos: () => [
      {
        nome: "Pessoa sintética",
        enderecos: ["pessoa@exemplo.invalid"],
        padrao: false,
        tipo: "image/png",
        imagem,
      },
    ],
  });
  const base = provedorDoGoogle(google, google.transportar);
  bancada = await montarBancada(undefined, [
    {
      ...base,
      permissoes: [
        ...base.permissoes,
        {
          id: "consultar_fotos",
          nome: "Fotos dos participantes",
          escopos: [ESCOPO_FOTOS_SIMULADO],
          acesso: "consultar",
          opcional: true,
        },
      ],
      async buscarFoto(...args) {
        chamadasAoProvedor += 1;
        return google.buscarFoto(...args);
      },
    },
  ]);
});
afterEach(() => bancada?.fechar());

async function eventoComFoto(pessoa: Pessoa) {
  const { conexao } = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(await bancada.abrir(pessoa, "google"), { conta: conta("origem-a") }),
  );
  if (!conexao) throw new Error("Conexão não criada.");
  await bancada.concluir(
    pessoa,
    "google",
    google.decidir(await bancada.abrir(pessoa, "google", conexao, "fotos"), {
      conta: conta("origem-a"),
    }),
  );
  const calendario = bancada.ambiente.novoId();
  const evento = bancada.ambiente.novoId();
  await bancada.ambiente.comoAdmin(
    `INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel)
    VALUES ($1,$2,$3,'calendario','Agenda',true,now(),'web')`,
    [pessoa.titular, calendario, conexao],
  );
  await bancada.ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,attendees,attendees_verified,changed_at)
    VALUES ($1,$2,$3,'evento','Encontro','2026-12-27T12:00Z','2026-12-27T13:00Z',
      '[{"name":"Pessoa sintética","email":"pessoa@exemplo.invalid","response":"accepted"}]'::jsonb,true,now())`,
    [pessoa.titular, evento, calendario],
  );
  return { conexao, evento };
}

it("o lote não chama o provedor", async () => {
  const pessoa = await bancada.pessoa();
  const { conexao, evento } = await eventoComFoto(pessoa);
  const cabecalhos = { cookie: pessoa.cookie, "x-app-account": pessoa.titular };

  // Contraprova: sozinha, a foto vem do provedor.
  const params = { conexao, evento, indice: "0" };
  const sozinha = await bancada.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/fotoDoParticipante?${new URLSearchParams(params)}`, {
      headers: cabecalhos,
    }),
  );
  expect(await sozinha.json()).toMatchObject({ data: { foto: { tipo: "image/png" } } });
  expect(chamadasAoProvedor).toBe(1);

  const lote = await bancada.api.tratar(
    new Request(`${ORIGEM}/api/v1/lote-de-consultas`, {
      method: "POST",
      headers: { ...cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({
        consultas: [{ nome: "fotoDoParticipante", params }, { nome: "contasConectadas" }],
      }),
    }),
  );
  const { data } = (await lote.json()) as { data: { error?: { code: string } }[] };
  expect(data[0]?.error?.code).toBe("invalido");
  expect(chamadasAoProvedor).toBe(1);
});
