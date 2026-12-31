import type { ConsultaDoDrive } from "@app/arquivos/contrato";
import { TelaDoDrive } from "@app/arquivos/interface";
import { FalhaDeDados } from "@app/cliente/dados";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

const { consulta } = vi.hoisted(() => ({ consulta: vi.fn() }));
vi.mock("@app/cliente/interface", () => ({
  useConsulta: consulta,
  useCliente: () => ({}),
}));

const dados: ConsultaDoDrive = {
  total_bytes: 12,
  trash_bytes: 0,
  items: [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Caderno.pdf",
      kind: "file",
      parent_id: null,
      version: 1,
      origin: "upload",
      media_type: "application/pdf",
      status: "ready",
      modified_at: "2026-12-26T12:00:00Z",
      trash_id: null,
      deleted_at: null,
      expires_at: null,
    },
  ],
};

function tela(estado: { dados?: ConsultaDoDrive; erro: Error }) {
  consulta.mockReturnValue({ ...estado, tentarDeNovo: vi.fn() });
  return renderToStaticMarkup(
    <TelaDoDrive
      arquivos={{ abrir: vi.fn(), enviar: vi.fn(), finalizar: vi.fn(), pedir: vi.fn() }}
      navegacao={{ lugar: null, endereco: () => "/drive", irPara: vi.fn() }}
      fuso="UTC"
    />,
  );
}

test.each(["sem_resposta", "sem_sessao"])(
  "a releitura com %s preserva a lista que já abriu",
  (codigo) => {
    const html = tela({ dados, erro: new FalhaDeDados(codigo, "Falha na releitura.") });
    expect(html).toContain("Caderno.pdf");
    expect(html).toContain("Não foi possível atualizar o Drive.");
  },
);

test("a primeira leitura sem dados ainda mostra o estado de erro", () => {
  const html = tela({ erro: new Error("Falha na leitura inicial.") });
  expect(html).toContain("Não foi possível carregar o Drive.");
});
