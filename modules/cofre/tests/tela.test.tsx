import { identificador } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import { ProvedorDoCliente } from "@app/cliente/interface";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SituacaoDoCofre } from "../contrato.ts";
import { CUSTO_DA_SENHA } from "../dominio.ts";
import { TelaDoCofre } from "../interface.tsx";

const leitura = vi.hoisted(() => ({
  dados: undefined as SituacaoDoCofre | undefined,
  erro: null as Error | null,
  tentarDeNovo: vi.fn(),
}));

vi.mock("@app/cliente/interface", async (importar) => ({
  ...(await importar<typeof import("@app/cliente/interface")>()),
  useConsulta: () => leitura,
}));

const titular = identificador("0198c3a0-0000-7000-8000-0000000000aa");
const metadados = {
  vault_id: "0198c3a0-0000-7000-8000-0000000000ab",
  format: 1,
  kdf: CUSTO_DA_SENHA,
  password_salt: "AAAAAAAAAAAAAAAAAAAAAA",
  revision: 1,
  generation: 1,
} as const;

function desenhar() {
  return renderToStaticMarkup(
    <ProvedorDoCliente
      dados={{ conta: titular, consultar: vi.fn(), enviar: vi.fn() }}
      navegacao={{ endereco: "/cofre", irPara: vi.fn() }}
      relogio={{ agora: () => instante("2026-12-26T12:00:00Z") }}
      ids={{ novo: () => titular }}
    >
      <TelaDoCofre />
    </ProvedorDoCliente>,
  );
}

function falha(codigo: string) {
  leitura.erro = new FalhaDeDados(codigo, "Motivo interno sintético");
  const html = desenhar();
  expect(html).not.toContain("Motivo interno sintético");
  expect(html).not.toContain("Configurar Cofre");
  return html;
}

beforeEach(() => {
  leitura.dados = undefined;
  leitura.erro = null;
});

afterEach(() => vi.unstubAllGlobals());

describe("estados da tela do Cofre", () => {
  it("no vazio, oferece a mesma configuração no topo e no cartão", () => {
    leitura.dados = { state: "empty" };
    const html = desenhar();
    expect(html).toContain("Cofre bloqueado");
    expect(html).toContain("O acesso ao Cofre é separado da sua conta.");
    expect(html).toContain("Crie uma senha própria e guarde a chave de recuperação.");
    expect(html.match(/Configurar Cofre/g)).toHaveLength(2);
    expect(html).toContain('data-assistente="fechado"');
    expect(html).not.toContain("Abrir demonstração");
  });

  it.each([
    ["unconfirmed", "Retomar configuração"],
    ["confirmed", "Desbloquear"],
  ] as const)("repete a ação da situação %s no topo e no cartão", (state, acao) => {
    leitura.dados = { ...metadados, state };
    const html = desenhar();
    expect(html.split(acao)).toHaveLength(3);
    expect(html).not.toContain("Configurar Cofre");
  });

  it("anuncia o carregamento sem oferecer a configuração ainda", () => {
    const html = desenhar();
    expect(html).toContain("Abrindo o Cofre");
    expect(html).toContain('<p role="status">Lendo a configuração.</p>');
    expect(html).not.toContain("Configurar Cofre");
    expect(html).not.toContain("Tentar de novo");
  });

  it.each(["indisponivel", "sem_resposta"])("oferece nova tentativa na falha %s", (codigo) => {
    leitura.dados = { state: "empty" };
    const html = falha(codigo);
    expect(html).toContain("Cofre indisponível");
    expect(html).toContain("Tentar de novo");
    expect(html).not.toContain("Sem internet");
  });

  it.each(["sem_permissao", "nao_encontrado", "modulo_desativado"])(
    "oculta as ações e o nome do Cofre na recusa %s",
    (codigo) => {
      const html = falha(codigo);
      expect(html).toContain("Página indisponível");
      expect(html).not.toContain("Cofre");
      expect(html).not.toContain("Tentar de novo");
    },
  );

  it.each([
    ["sem_internet", true],
    ["sem_resposta", false],
  ] as const)("explica a falta de conexão na falha %s", (codigo, conectado) => {
    vi.stubGlobal("navigator", { onLine: conectado });
    const html = falha(codigo);
    expect(html).toContain("Sem internet");
    expect(html).toContain("Conecte-se para continuar.");
    expect(html).toContain("Tentar de novo");
  });
});
