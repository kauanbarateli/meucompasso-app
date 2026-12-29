/**
 * A hospedagem desta máquina, com um `next` de mentira: o que o processo ligado recebe, e o que
 * continua no ar quando uma troca de versão fica pela metade.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { impressaoDoBanco, impressaoDoSegredo, travar } from "../alvo.ts";
import type { Publicacao } from "../lib/hospedagem.ts";
import { hospedagemLocal } from "../lib/hospedagem-local.ts";
import { portaLivre } from "../lib/processos.ts";
import { retornar } from "../voltar.ts";
import { chaveDasConexoes } from "./chave-das-conexoes.ts";
import { copiaCompilada } from "./next-de-mentira.ts";

const [MORRER, FILHO] = ["./morrer.cjs", "./publicar-local-filho.ts"].map((arquivo) =>
  fileURLToPath(new URL(arquivo, import.meta.url)),
) as [string, string];

const temporarias: string[] = [];
const temporaria = () => {
  const pasta = mkdtempSync(join(tmpdir(), "hospedagem-"));
  temporarias.push(pasta);
  return pasta;
};
const ligadas: { desligar(): void }[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const hospedagem of ligadas.splice(0)) hospedagem.desligar();
  for (const pasta of temporarias.splice(0)) rmSync(pasta, { recursive: true, force: true });
});

async function montar() {
  const pasta = temporaria();
  const origem = `http://127.0.0.1:${await portaLivre()}`;
  const estado = join(pasta, "estado");
  const copia = copiaCompilada(pasta);
  const hospedagem = hospedagemLocal({ pasta: estado, origem });
  ligadas.push(hospedagem);
  /** Publica em outro processo, que morre no ponto pedido. Devolve o sinal que o encerrou. */
  const publicarEMorrer = (versao: string, ponto: string) =>
    new Promise<string | null>((pronto) => {
      spawn(process.execPath, ["--require", MORRER, FILHO, estado, origem, versao, copia], {
        env: { PATH: process.env.PATH, HOME: process.env.HOME, MORRER: ponto },
        stdio: "ignore",
      }).on("close", (_codigo, sinal) => pronto(sinal));
    });
  return {
    hospedagem,
    estado,
    origem,
    publicarEMorrer,
    instalar: (versao: string) => hospedagem.publicar({ versao, pasta: copia }, {}),
    publicar: async (versao: string) =>
      (await hospedagem.publicar({ versao, pasta: copia }, {})).promover(),
    noAr: async () => (await fetch(origem, { signal: AbortSignal.timeout(5_000) })).text(),
    /** Daqui em diante o estado não grava, como em um disco cheio. */
    travarEstado: () => mkdirSync(join(estado, "estado.json.novo")),
    soltarEstado: () => rmSync(join(estado, "estado.json.novo"), { recursive: true }),
  };
}

describe("o serviço publicado", () => {
  it("sobe sem o endereço nem a senha de quem migra, que quem publica tem", async () => {
    const pasta = temporaria();
    const copia = copiaCompilada(pasta);
    const web = join(copia, "apps/web");

    const senha = "senha-sintetica-de-quem-migra";
    const migrador = `postgresql://app_migrator:${senha}@127.0.0.1:1/app`;
    const servico = "postgresql://app_service:senha-sintetica@127.0.0.1:1/app";
    const segredos = Object.fromEntries(
      ["SESSAO_SEGREDO", "RECIBO_CHAVE", "CRON_SECRET", "SAUDE_SEGREDO"].map((nome) => [
        nome,
        randomBytes(32).toString("base64url"),
      ]),
    );
    const chave = chaveDasConexoes("ensaio");
    const variaveis = {
      BANCO_MIGRADOR_URL: migrador,
      BANCO_SERVICO_URL: servico,
      ...segredos,
      CONEXOES_CHAVES: `1:${chave}`,
    };
    // No ambiente de quem publica estão as duas, como no comando de verdade.
    for (const [nome, valor] of Object.entries(variaveis)) vi.stubEnv(nome, valor);
    const origem = `http://127.0.0.1:${await portaLivre()}`;
    const alvo = travar({
      pedido: { alvo: "ensaio", confirmar: "ensaio" },
      ambientes: new Map([
        [
          "ensaio",
          {
            nome: "ensaio",
            origem,
            regiao: "local",
            impressaoDoBanco: impressaoDoBanco(servico),
            impressoesDosSegredos: Object.fromEntries(
              Object.entries({ ...segredos, CONEXOES_CHAVES: chave }).map(([nome, valor]) => [
                nome,
                impressaoDoSegredo(nome, "ensaio", valor),
              ]),
            ),
          },
        ],
      ]),
      variaveis,
    });
    const hospedagem = hospedagemLocal({ pasta: join(pasta, "estado"), origem });

    ligadas.push(hospedagem);

    await hospedagem.publicar({ versao: "abc123", pasta: copia }, alvo.servico);
    const recebido = JSON.parse(readFileSync(join(web, "ambiente.json"), "utf8"));

    expect(recebido).toMatchObject({ BANCO_SERVICO_URL: servico, APP_VERSAO: "abc123" });
    expect(Object.keys(recebido)).not.toContain("BANCO_MIGRADOR_URL");
    expect(JSON.stringify(recebido)).not.toContain(senha);
  });
});

describe("instalar não é pôr no ar", () => {
  it("a candidata responde no endereço dela, e a anterior segue atendendo", async () => {
    const { hospedagem, instalar, publicar, noAr } = await montar();
    await publicar("aaa");

    const candidata = await instalar("bbb");

    expect(await noAr()).toBe("aaa");
    expect((await hospedagem.atual())?.versao).toBe("aaa");
    expect(await (await fetch(candidata.endereco)).text()).toBe("bbb");
    await candidata.promover();
    candidata.descartar();
    expect(await noAr()).toBe("bbb");
  });

  it("descartada, a candidata é desligada", async () => {
    const { instalar, publicar, noAr } = await montar();
    await publicar("aaa");
    const candidata = await instalar("bbb");

    candidata.descartar();

    await vi.waitFor(() => expect(fetch(candidata.endereco)).rejects.toThrow());
    expect(await noAr()).toBe("aaa");
  });
});

describe("tirar do endereço", () => {
  it("fica sem resposta, sem sobrar troca pela metade, e publicar volta a funcionar", async () => {
    const { hospedagem, publicar, noAr } = await montar();
    await publicar("aaa");
    expect(await hospedagem.responde()).toBe(true);

    await hospedagem.retirar();

    expect(await hospedagem.atual()).toBeNull();
    expect(await hospedagem.responde()).toBe(false);
    expect((await hospedagem.ultimaTroca())?.emAndamento).toBe(false);
    await publicar("bbb");
    expect(await noAr()).toBe("bbb");
  });

  it("uma troca morta no meio aparece como em andamento, até consertar", async () => {
    const { hospedagem, publicar, publicarEMorrer } = await montar();
    await publicar("aaa");
    await publicarEMorrer("bbb", "antes:estado.json");

    expect((await hospedagem.ultimaTroca())?.emAndamento).toBe(true);
    await hospedagem.consertar({});
    expect((await hospedagem.ultimaTroca())?.emAndamento).toBe(false);
  });
});

describe("a primeira publicação, morta em cada fronteira", () => {
  // Sem versão anterior, só há dois fins: nada no ar, ou a nova registrada e atendendo.
  it.each([
    ["antes de anotar a intenção", "antes:intencao.json", null],
    ["com a intenção anotada", "depois:intencao.json", null],
    ["com o destino trocado e o roteador por ligar", "depois:destino", null],
    ["atendendo, antes de gravar o estado", "antes:estado.json", null],
    ["com o estado gravado", "depois:estado.json", "bbb"],
  ])("%s", async (_caso, ponto, registrada) => {
    const { hospedagem, publicar, publicarEMorrer, noAr, origem } = await montar();
    expect(await publicarEMorrer("bbb", ponto)).toBe("SIGKILL");

    await hospedagem.consertar({});

    expect((await hospedagem.atual())?.versao ?? null).toBe(registrada);
    const atende = await fetch(origem, { signal: AbortSignal.timeout(2_000) }).then(
      async (resposta) => (resposta.ok ? resposta.text() : null),
      () => null,
    );
    expect(atende).toBe(registrada);
    expect(await hospedagem.consertar({})).toBeNull();
    // Publicar de novo funciona em seguida.
    await publicar("ccc");
    expect(await noAr()).toBe("ccc");
  });

  it("sem conseguir gravar o estado, a candidata sai da rota", async () => {
    const { publicar, travarEstado, soltarEstado, origem, noAr } = await montar();
    travarEstado();

    await expect(publicar("bbb")).rejects.toThrow();

    expect((await fetch(origem)).status).toBe(503);
    soltarEstado();
    await publicar("bbb");
    expect(await noAr()).toBe("bbb");
  });

  it("o retorno sobre ela diz que não há nada no ar", async () => {
    const { hospedagem, publicarEMorrer } = await montar();
    await publicarEMorrer("bbb", "antes:estado.json");

    await expect(retornar(hospedagem, {}, () => {})).rejects.toThrow(/nada no ar/);
  });
});

describe("a troca de versão só vale com o estado gravado", () => {
  it("publicar sem conseguir gravar deixa a anterior no ar e no registro", async () => {
    const { hospedagem, publicar, noAr, travarEstado, soltarEstado } = await montar();
    await publicar("aaa");
    travarEstado();

    await expect(publicar("bbb")).rejects.toThrow();

    expect(await noAr()).toBe("aaa");
    expect((await hospedagem.atual())?.versao).toBe("aaa");
    soltarEstado();
    await publicar("bbb");
    expect(await noAr()).toBe("bbb");
    await hospedagem.voltar({});
    expect(await noAr()).toBe("aaa");
  });

  it("voltar sem conseguir gravar deixa a que estava, e o retorno continua possível", async () => {
    const { hospedagem, publicar, noAr, travarEstado, soltarEstado } = await montar();
    await publicar("aaa");
    await publicar("bbb");
    travarEstado();

    await expect(hospedagem.voltar({})).rejects.toThrow();

    expect(await noAr()).toBe("bbb");
    expect((await hospedagem.atual())?.versao).toBe("bbb");
    soltarEstado();
    await hospedagem.voltar({});
    expect(await noAr()).toBe("aaa");
  });

  it.each([
    ["depois de trocar e antes de gravar", "bbb", "aaa"],
    ["com o registro à frente do que atende", "aaa", "bbb"],
  ])("parada %s, o conserto põe no ar o registrado", async (_caso, atendendo, registrado) => {
    const { hospedagem, estado, publicar, noAr } = await montar();
    const [arquivo, destino] = [join(estado, "estado.json"), join(estado, "destino")];
    await publicar("aaa");
    copyFileSync(arquivo, `${arquivo}.de-aaa`);
    copyFileSync(destino, `${destino}.de-aaa`);
    await publicar("bbb");
    // Monta o que sobra de uma parada: o registro de uma e o destino da outra.
    if (registrado === "aaa") copyFileSync(`${arquivo}.de-aaa`, arquivo);
    if (atendendo === "aaa") copyFileSync(`${destino}.de-aaa`, destino);
    expect(await noAr()).toBe(atendendo);

    expect(await hospedagem.consertar({})).toContain(registrado);

    expect(await noAr()).toBe(registrado);
    expect(await hospedagem.consertar({})).toBeNull();
  });

  it("o retorno sobre uma troca pela metade fica na registrada, sem descer mais um degrau", async () => {
    const { hospedagem, estado, publicar, noAr } = await montar();
    const arquivo = join(estado, "estado.json");
    await publicar("aaa");
    await publicar("bbb");
    copyFileSync(arquivo, `${arquivo}.de-bbb`);
    await publicar("ccc");
    // A máquina parou depois de trocar o destino e antes de gravar: atende ccc, consta bbb.
    copyFileSync(`${arquivo}.de-bbb`, arquivo);
    const linhas: string[] = [];

    const versao = await retornar(hospedagem, {}, (linha) => linhas.push(linha));

    expect(versao).toBe("bbb");
    expect(await noAr()).toBe("bbb");
    expect(linhas.join("\n")).toContain("pela metade");
    // Sem nada pendente, o mesmo comando volta um degrau.
    expect(await retornar(hospedagem, {}, () => {})).toBe("aaa");
    expect(await noAr()).toBe("aaa");
  });
});

describe("outra implantação da mesma versão", () => {
  it("o retorno vai para a que ela substituiu", async () => {
    const { hospedagem, publicar, noAr } = await montar();
    await publicar("aaa");
    await publicar("bbb");
    const antes = await hospedagem.atual();
    await publicar("bbb");
    expect(await hospedagem.atual()).not.toEqual(antes);

    expect(await hospedagem.voltar({})).toEqual(antes);

    expect(await hospedagem.atual()).toEqual(antes);
    expect(await noAr()).toBe("bbb");
  });

  it("mesmo aprovada a nova, a anterior é a que ela substituiu, como na Vercel", async () => {
    const { hospedagem, publicar } = await montar();
    await publicar("aaa");
    await publicar("bbb");
    const antes = await hospedagem.atual();
    await publicar("bbb");

    await hospedagem.marcarConferida((await hospedagem.atual()) as Publicacao);

    expect(await hospedagem.anterior()).toBe("bbb");
    expect(await hospedagem.voltar({})).toEqual(antes);
  });

  it("religada com outra configuração perde a aprovação, e com a mesma não", async () => {
    const { hospedagem, publicar, estado, origem } = await montar();
    await publicar("aaa");
    const antes = (await hospedagem.atual()) as Publicacao;
    await hospedagem.marcarConferida(antes);
    const derrubar = async () => {
      process.kill(hospedagem.pid("aaa") as number, "SIGKILL");
      await vi.waitFor(async () => expect((await fetch(origem)).status).not.toBe(200));
    };

    await derrubar();
    await hospedagem.consertar({});
    expect(await hospedagem.atual()).toEqual(antes);
    expect(await hospedagem.aprovacao("aaa")).toBe(antes.implantacao);

    await derrubar();
    await hospedagem.consertar({ SESSAO_SEGREDO: "valor-sintetico-novo" });
    expect((await hospedagem.atual())?.implantacao).not.toBe(antes.implantacao);
    expect(await hospedagem.aprovacao("aaa")).toBeNull();
    expect(readFileSync(join(estado, "estado.json"), "utf8")).not.toContain("valor-sintetico");
  });
});
