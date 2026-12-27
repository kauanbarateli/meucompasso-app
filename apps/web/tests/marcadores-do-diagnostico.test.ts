import { readdirSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { instante } from "@app/base/tempo";
import { observarErrosDaInterface } from "@app/cliente/diagnostico";
import { criarRecebimentoDeDiagnostico, type Diagnostico } from "@app/servidor/diagnostico";
import { expect, it, vi } from "vitest";
import { ENDERECOS_REGISTRADOS } from "../telas/enderecos.ts";
import { SECOES } from "../telas/painel.ts";
import {
  CAMINHOS_DO_DIAGNOSTICO,
  TELAS_DO_DIAGNOSTICO,
  telaDoDiagnostico,
} from "../telas/telas-do-diagnostico.ts";

const paginas = () => {
  const pasta = fileURLToPath(new URL("../app/", import.meta.url));
  return readdirSync(pasta, { recursive: true, withFileTypes: true })
    .filter((arquivo) => /^page(?:\.vitrine)?\.tsx$/.test(arquivo.name))
    .map((arquivo) => `/${relative(pasta, arquivo.parentPath)}`)
    .filter((caminho) => caminho !== "/[...destino]");
};

it("cada página e seção registrada tem uma tela coberta pelo diagnóstico", () => {
  const caminhos = [
    ...paginas(),
    ...ENDERECOS_REGISTRADOS,
    ...SECOES.map((secao) => secao.endereco),
  ];
  if (caminhos.some((caminho) => caminho === undefined))
    throw new Error("Seção registrada sem endereço de diagnóstico.");
  const faltantes = caminhos.filter(
    (caminho): caminho is string =>
      caminho !== undefined && !Object.hasOwn(CAMINHOS_DO_DIAGNOSTICO, caminho),
  );
  expect(faltantes, `Sem diagnóstico: ${faltantes.join(", ")}`).toEqual([]);
  expect(telaDoDiagnostico("/estudos")).toBe("estudos");
  expect(telaDoDiagnostico("/aceite/baixar-dados")).toBe("baixar_dados");
  expect(telaDoDiagnostico("/ajustes/aparencia")).toBe("aparencia");
  expect(telaDoDiagnostico("/termos/1")).toBe("termos");
  expect(telaDoDiagnostico("/privacidade/1")).toBe("privacidade");
  expect(telaDoDiagnostico("/recuperar-senha")).toBe("recuperar_senha");
  expect(telaDoDiagnostico("/ajustes/dispositivos")).toBe("dispositivos");
  expect(telaDoDiagnostico("/ajustes/suporte")).toBe("suporte");
  expect(telaDoDiagnostico("/situacao")).toBe("situacao");
  expect(telaDoDiagnostico("/confirmar-email")).toBe("confirmar_email");
  expect(telaDoDiagnostico("/recuperar-conta")).toBe("recuperar_conta");
  expect(
    telaDoDiagnostico(
      new URL("https://exemplo.invalid/nova-senha#token=MARCADOR-SEGREDO").pathname,
    ),
  ).toBe("nova_senha");
  expect(telaDoDiagnostico("/nao-existe")).toBe("nao_encontrado");
});

it("um erro marcado de cada tela percorre o cliente e a porta do servidor sem o conteúdo", async () => {
  const registros: Diagnostico[] = [];
  const textosTestados: string[] = [];
  const requisicoes: Promise<Response>[] = [];
  const origem = "https://exemplo.invalid";
  let minuto = 0;
  const relogio = {
    agora: () => instante(new Date(Date.UTC(2026, 11, 26, 12, minuto)).toISOString()),
  };
  const receber = criarRecebimentoDeDiagnostico({
    origem,
    relogio,
    telas: TELAS_DO_DIAGNOSTICO,
    gerarId: () => crypto.randomUUID(),
    registrar: (registro) => registros.push(registro),
  });
  for (const caminho of Object.keys(CAMINHOS_DO_DIAGNOSTICO)) {
    minuto++;
    const janela = new EventTarget();
    const parar = observarErrosDaInterface(
      janela,
      () => telaDoDiagnostico(caminho),
      (dados) => {
        const requisicao = receber(
          new Request(`${origem}/api/operacao/diagnostico`, {
            method: "POST",
            headers: { origin: origem, "content-type": "application/json" },
            body: JSON.stringify(dados),
          }),
        );
        requisicoes.push(requisicao);
        return requisicao;
      },
    );
    const marcador = `MARCADOR-OP02-${minuto}-SECRETO`;
    textosTestados.push(marcador);
    janela.dispatchEvent(
      Object.assign(new Event("error"), {
        message: marcador,
        error: new Error(marcador),
        filename: `${origem}/${marcador}?token=${marcador}`,
      }),
    );
    parar();
  }
  expect((await Promise.all(requisicoes)).every(({ status }) => status === 202)).toBe(true);
  expect(registros).toHaveLength(textosTestados.length);
  const gravado = JSON.stringify(registros);
  for (const marcador of textosTestados) expect(gravado).not.toContain(marcador);
  expect(new Set(registros.map(({ tela }) => tela))).toContain("drive");
  expect(new Set(registros.map(({ tela }) => tela))).toContain("biblioteca");
  expect(new Set(registros.map(({ tela }) => tela))).toContain("conexoes");
});

it("agrupa erros repetidos por tela durante um minuto", () => {
  vi.useFakeTimers();
  try {
    const janela = new EventTarget();
    let tela = "tarefas";
    const relatar = vi.fn(async () => {});
    const parar = observarErrosDaInterface(janela, () => tela, relatar);
    for (let i = 0; i < 1000; i++) janela.dispatchEvent(new Event("error"));
    expect(relatar).toHaveBeenCalledTimes(1);
    tela = "painel";
    janela.dispatchEvent(new Event("error"));
    expect(relatar).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60_000);
    janela.dispatchEvent(new Event("error"));
    expect(relatar).toHaveBeenCalledTimes(3);
    parar();
  } finally {
    vi.useRealTimers();
  }
});

it("a página de nova senha relata somente o marcador fixo, sem o fragmento secreto", async () => {
  const avisos: unknown[] = [];
  const janela = new EventTarget();
  const endereco = new URL("https://exemplo.invalid/nova-senha#token=MARCADOR-SEGREDO");
  const parar = observarErrosDaInterface(
    janela,
    () => telaDoDiagnostico(endereco.pathname),
    async (aviso) => {
      avisos.push(aviso);
    },
  );
  janela.dispatchEvent(new Event("error"));
  expect(avisos).toEqual([{ code: "falha_interface", screen: "nova_senha" }]);
  expect(JSON.stringify(avisos)).not.toContain("MARCADOR-SEGREDO");
  parar();
});

it.each([
  ["/confirmar-email", "confirmar_email"],
  ["/recuperar-conta", "recuperar_conta"],
  ["/ajustes/dispositivos", "dispositivos"],
  ["/ajustes/areas", "areas"],
  ["/ajustes/suporte", "suporte"],
  ["/situacao", "situacao"],
])("o marcador de %s não inclui o segredo", async (caminho, esperado) => {
  const avisos: unknown[] = [];
  const janela = new EventTarget();
  const endereco = new URL(`https://exemplo.invalid${caminho}#MARCADOR-SEGREDO`);
  const parar = observarErrosDaInterface(
    janela,
    () => telaDoDiagnostico(endereco.pathname),
    async (aviso) => {
      avisos.push(aviso);
    },
  );
  janela.dispatchEvent(new Event("error"));
  expect(avisos).toEqual([{ code: "falha_interface", screen: esperado }]);
  expect(JSON.stringify(avisos)).not.toContain("MARCADOR-SEGREDO");
  parar();
});
