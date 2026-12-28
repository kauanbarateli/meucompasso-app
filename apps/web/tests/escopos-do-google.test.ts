import { provedorDoGoogle } from "@app/conexoes/servidor";
import { expect, it, vi } from "vitest";
import { provedoresConfigurados } from "../servidor/registro-provedores.ts";

/** Com todas as chaves ligadas, o endereço que a pessoa abre pede o escopo de cada permissão. */
const google = provedoresConfigurados(
  {
    GOOGLE_CLIENT_ID: "123-sintetico.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "segredo-falso-de-teste",
    GOOGLE_DRIVE_AMPLO: "sim",
    GOOGLE_GMAIL_LEITURA: "sim",
    GOOGLE_GMAIL_ENVIO: "sim",
    GOOGLE_AGENDA_ESCRITA: "sim",
    GOOGLE_CONTATOS_FOTOS: "sim",
  },
  async () => new Response(null, { status: 503 }),
  () => 0,
).find(({ servico }) => servico === "google");

it.each((google?.permissoes ?? []).map(({ id, escopos }) => [id, escopos] as const))(
  "o endereço de autorização pede o escopo de %s",
  (_id, escopos) => {
    const endereco = google?.autorizador.enderecoDeAutorizacao({
      estado: "e".repeat(43),
      desafio: "d".repeat(43),
      retorno: "http://localhost:3000/api/conexoes/google/retorno",
      escopos,
    });

    const pedidos = new URL(endereco ?? "").searchParams.get("scope")?.split(" ") ?? [];
    expect(pedidos.sort()).toEqual(["openid", "email", ...escopos].sort());
  },
);

it("com tudo ligado, pede estes escopos e nenhum a mais", () => {
  const endereco = google?.autorizador.enderecoDeAutorizacao({
    estado: "e".repeat(43),
    desafio: "d".repeat(43),
    retorno: "http://localhost:3000/api/conexoes/google/retorno",
    escopos: google.permissoes.flatMap(({ escopos }) => escopos),
  });

  const api = "https://www.googleapis.com/auth/";
  expect(new URL(endereco ?? "").searchParams.get("scope")?.split(" ").sort()).toEqual(
    [
      "openid",
      "email",
      `${api}calendar.calendarlist.readonly`,
      `${api}calendar.events.readonly`,
      `${api}calendar.events.owned`,
      `${api}gmail.readonly`,
      `${api}gmail.send`,
      `${api}drive.file`,
      `${api}drive.readonly`,
      `${api}contacts.readonly`,
    ].sort(),
  );
});

it("a lista de permissões da prova é a inteira", () => {
  expect(google?.permissoes.map(({ id }) => id)).toEqual(
    expect.arrayContaining([
      "enviar_gmail",
      "consultar_gmail",
      "consultar_fotos",
      "alterar_eventos",
    ]),
  );
});

it("desconectar ou perder as fotos apaga a lista de contatos da memória", async () => {
  const esquecer = vi.fn();
  const provedor = provedorDoGoogle(
    {} as never,
    async () => new Response(null, { status: 503 }),
    undefined,
    false,
    false,
    false,
    false,
    { escopo: "escopo-sintetico", buscar: async () => null, esquecer },
  );
  const apagar = (permissoes: string[] | null) =>
    provedor.apagarConteudo?.({} as never, { conexao: "conexao" as never, permissoes });

  await apagar(["consultar_drive"]);
  expect(esquecer).not.toHaveBeenCalled();
  await apagar(["consultar_fotos"]);
  expect(esquecer).toHaveBeenCalledTimes(1);
  // Na desconexão o resto do apagar pede o banco, que aqui não existe.
  await apagar(null)?.catch(() => {});
  expect(esquecer).toHaveBeenCalledTimes(2);
});
