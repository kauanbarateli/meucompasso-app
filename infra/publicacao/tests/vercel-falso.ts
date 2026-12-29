/**
 * A Vercel de mentira, nesta máquina: o programa `vercel`, a parte da API que o adaptador lê, os
 * domínios de produção e os endereços de cada publicação, protegidos como os de lá.
 *
 * Confere os argumentos um a um e devolve os erros que a documentação dá. O que ela não
 * documenta, aqui é suposição, e está na lista do relatório do ticket.
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  request,
  type Server,
  type ServerResponse,
} from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ambienteLimpo, desligar, ligar, portaLivre } from "../lib/processos.ts";

const CLI = fileURLToPath(new URL("./vercel-falso-cli.ts", import.meta.url));

export const HOBBY = "To rollback further than the previous production deployment, upgrade to pro.";

export interface Projeto {
  id: string;
  /** O endereço de produção, como `http://127.0.0.1:4000`. */
  origem: string;
}

export interface Implantacao {
  id: string;
  projeto: string;
  url: string;
  meta: Record<string, string>;
  variaveis: Record<string, string>;
  estado: "STAGED" | "PROMOTED";
}

/** Um passo do simulador que se pode mandar dar errado, uma vez. */
export type Passo =
  | "env add"
  | "deploy"
  | "promote"
  | "rollback"
  | "alias set"
  | "alias remove"
  /** O programa que não volta ao retirar um endereço. */
  | "alias remove demorado"
  | "alias"
  | "deployment"
  /** A publicação ainda fora do ar responde 503 na saúde do banco. */
  | "saúde da candidata"
  /** O endereço de produção responde 503 na saúde do banco. */
  | "saúde do domínio"
  /** `promote` põe no ar e sai com erro: a resposta se perdeu. */
  | "resposta da promoção perdida"
  /** `promote` sai com erro e o domínio muda um pouco depois. */
  | "promoção tardia"
  /** `promote` sai com erro sem o pedido chegar à Vercel. */
  | "promoção sem registro"
  /** `rollback` recusado antes de virar pedido: a API não registra nada. */
  | "retorno sem registro"
  /** `promote` sai com sucesso e o domínio não muda. */
  | "promoção sem efeito"
  /** `deploy` ignora `--skip-domain` e põe no ar direto. */
  | "deploy vai ao ar";

/** Uma resposta posta no lugar da verdadeira. `"mudo"` é nunca responder. */
export type Resposta = { status: number; corpo: string } | "mudo";

export interface Chamada {
  argumentos: string[];
  entrada: string;
  variaveis: string[];
}

type Rota = "alias" | "deployment" | "project" | "env";

interface Pedido {
  type: "promote" | "rollback";
  fromDeploymentId: string | null;
  toDeploymentId: string | null;
  jobStatus: "in-progress" | "succeeded" | "failed" | "skipped";
  requestedAt: number;
}

export async function vercelFalso({
  pasta,
  projetos,
  token,
  organizacao,
  desvio,
}: {
  pasta: string;
  projetos: Projeto[];
  token: string;
  organizacao: string;
  /** O segredo que abre um endereço protegido. */
  desvio: string;
}) {
  mkdirSync(pasta, { recursive: true });
  const implantacoes: Implantacao[] = [];
  const variaveisDe = new Map<string, Record<string, string>>();
  /** O que já atendeu em cada projeto, na ordem. A última atende agora. */
  const historicos = new Map(projetos.map(({ id }) => [id, [] as Implantacao[]]));
  const falhas = new Map<Passo, string>();
  const trocadas = new Map<Rota, Resposta>();
  /** A última promoção ou o último retorno pedido em cada projeto, como a API conta. */
  const pedidos = new Map<string, Pedido>();
  /** Projetos cujo domínio de produção foi retirado. */
  const semDominio = new Set<string>();
  /** Os endereços que alguém deu a uma publicação, fora o domínio de produção. */
  const apelidos = new Map<string, Implantacao>();
  const chamadas: Chamada[] = [];
  const servidores: Server[] = [];
  const processos: number[] = [];
  const portas = new Map<string, number>();

  const falha = (passo: Passo) => {
    const mensagem = falhas.get(passo);
    falhas.delete(passo);
    return mensagem;
  };
  const noAr = (projeto: string) =>
    semDominio.has(projeto) ? undefined : historicos.get(projeto)?.at(-1);
  const achar = (ref: string) =>
    implantacoes.find(({ id, url }) => [id, url, new URL(url).host].includes(ref));

  async function escutar(porta: number, atender: (p: IncomingMessage, r: ServerResponse) => void) {
    const servidor = createServer(atender);
    servidores.push(servidor);
    await new Promise<void>((pronto) => servidor.listen(porta, "127.0.0.1", pronto));
  }

  function repassar(pedido: IncomingMessage, resposta: ServerResponse, porta: number) {
    const adiante = request(
      {
        host: "127.0.0.1",
        port: porta,
        method: pedido.method,
        path: pedido.url,
        headers: pedido.headers,
      },
      (vinda) => {
        resposta.writeHead(vinda.statusCode ?? 502, vinda.headers);
        vinda.pipe(resposta);
      },
    );
    adiante.on("error", () => resposta.writeHead(502).end());
    pedido.pipe(adiante);
  }

  for (const projeto of projetos) {
    await escutar(Number(new URL(projeto.origem).port), (pedido, resposta) => {
      const atual = noAr(projeto.id);
      if (!atual) return void resposta.writeHead(404).end();
      if (pedido.url === "/api/saude/banco" && falha("saúde do domínio")) {
        return void resposta.writeHead(503).end();
      }
      repassar(pedido, resposta, portas.get(atual.id) as number);
    });
  }

  async function subir(
    projeto: string,
    copia: string,
    meta: Record<string, string>,
    extras: Record<string, string>,
  ): Promise<Implantacao> {
    const porta = await portaLivre();
    const web = join(copia, "apps/web");
    const variaveis = { ...variaveisDe.get(projeto), ...extras };
    const pid = ligar(
      [join(web, "node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", `${porta}`],
      {
        pasta: web,
        ambiente: ambienteLimpo({ ...variaveis, NODE_ENV: "production" }),
        registro: join(pasta, `publicacao-${implantacoes.length}.log`),
      },
    );
    processos.push(pid);
    for (let tentativa = 0; ; tentativa += 1) {
      const respondeu = await fetch(`http://127.0.0.1:${porta}/api/saude`).then(
        () => true,
        () => false,
      );
      if (respondeu) break;
      if (tentativa > 300) throw new Error("O servidor não respondeu em 30 s.");
      await new Promise((pronto) => setTimeout(pronto, 100));
    }
    const fora = await portaLivre();
    const implantacao: Implantacao = {
      id: `dpl_${implantacoes.length + 1}`,
      projeto,
      url: `http://127.0.0.1:${fora}`,
      meta,
      variaveis,
      estado: "STAGED",
    };
    portas.set(implantacao.id, porta);
    implantacoes.push(implantacao);
    // Proteção das publicações: só entra quem traz o segredo de desvio.
    await escutar(fora, (pedido, resposta) => {
      if (pedido.headers["x-vercel-protection-bypass"] !== desvio) {
        return void resposta.writeHead(401).end("Authentication Required");
      }
      if (pedido.url === "/api/saude/banco" && falha("saúde da candidata")) {
        return void resposta.writeHead(503).end();
      }
      repassar(pedido, resposta, porta);
    });
    return implantacao;
  }

  function atender(implantacao: Implantacao) {
    semDominio.delete(implantacao.projeto);
    implantacao.estado = "PROMOTED";
    historicos.get(implantacao.projeto)?.push(implantacao);
  }

  /** Os comandos, com as opções que cada um aceita. Outra qualquer é erro de uso. */
  const ESPERA = { yes: { type: "boolean" }, timeout: { type: "string" } } as const;
  const COMANDOS = {
    "env add": {
      posicoes: 1,
      opcoes: {
        environment: { type: "string" },
        sensitive: { type: "boolean" },
        force: { type: "boolean" },
        yes: { type: "boolean" },
      },
    },
    deploy: {
      posicoes: 0,
      opcoes: {
        prod: { type: "boolean" },
        "skip-domain": { type: "boolean" },
        yes: { type: "boolean" },
        meta: { type: "string", multiple: true },
        env: { type: "string", multiple: true },
      },
    },
    "alias set": { posicoes: 2, opcoes: {} },
    "alias remove": { posicoes: 1, opcoes: { "confirm-name": { type: "string" } } },
    promote: { posicoes: 1, opcoes: ESPERA },
    rollback: { posicoes: 1, opcoes: ESPERA },
  } as const;

  class Uso extends Error {}

  const pares = (lista: string[] = []) =>
    Object.fromEntries(
      lista.map((par) => {
        const corte = par.indexOf("=");
        if (corte < 1) throw new Uso(`esperava CHAVE=valor: ${par}`);
        return [par.slice(0, corte), par.slice(corte + 1)];
      }),
    );

  async function comando(pedido: {
    argumentos: string[];
    entrada: string;
    pasta: string;
    ambiente: Record<string, string>;
  }): Promise<string> {
    const { argumentos, entrada, ambiente } = pedido;
    chamadas.push({ argumentos, entrada, variaveis: Object.keys(ambiente) });
    const emDois = argumentos[0] === "env" || argumentos[0] === "alias";
    const nome = (emDois ? argumentos.slice(0, 2).join(" ") : argumentos[0]) ?? "";
    const forma = COMANDOS[nome as keyof typeof COMANDOS];
    if (!forma) throw new Uso(`comando desconhecido: ${nome}`);
    let lidos: { values: Record<string, unknown>; positionals: string[] };
    try {
      lidos = parseArgs({
        args: argumentos.slice(nome.split(" ").length),
        options: forma.opcoes,
        allowPositionals: true,
      });
    } catch (erro) {
      throw new Uso((erro as Error).message);
    }
    const { values, positionals } = lidos;
    if (positionals.length !== forma.posicoes) throw new Uso(`argumentos de ${nome}`);
    const projeto = ambiente.VERCEL_PROJECT_ID ?? "";
    if (ambiente.VERCEL_TOKEN !== token) throw new Error("Error: Not authorized");
    if (ambiente.VERCEL_ORG_ID !== organizacao || !historicos.has(projeto)) {
      throw new Error("Error: Project not found");
    }
    const [alvo = ""] = positionals;
    const pedir = (jobStatus: Pedido["jobStatus"]) => {
      const registro: Pedido = {
        type: nome === "rollback" ? "rollback" : "promote",
        fromDeploymentId: noAr(projeto)?.id ?? null,
        toDeploymentId: achar(alvo)?.id ?? null,
        jobStatus,
        requestedAt: Date.now(),
      };
      pedidos.set(projeto, registro);
      return registro;
    };
    const mensagem = falha(nome as Passo);
    if (mensagem) {
      // A Vercel aceitou o pedido e o trabalho falhou: fica anotado como final.
      if (nome === "promote" || nome === "rollback") pedir("failed");
      throw new Error(mensagem);
    }

    if (nome === "env add") {
      if (values.environment !== "production") throw new Uso("--environment production");
      if (!entrada) throw new Uso("falta o valor na entrada padrão");
      const variaveis = variaveisDe.get(projeto) ?? {};
      if (alvo in variaveis && !values.force) throw new Error(`Error: ${alvo} already exists`);
      variaveisDe.set(projeto, { ...variaveis, [alvo]: entrada });
      return "";
    }
    if (nome === "deploy") {
      if (!values.prod) throw new Uso("só produção é simulada: falta --prod");
      const implantacao = await subir(
        projeto,
        pedido.pasta,
        pares(values.meta as string[]),
        pares(values.env as string[]),
      );
      if (!values["skip-domain"] || falha("deploy vai ao ar")) atender(implantacao);
      return `${implantacao.url}\n`;
    }
    if (nome === "alias remove") {
      if (falha("alias remove demorado")) await new Promise(() => {});
      if (values["confirm-name"] !== alvo) throw new Uso("repita o nome em --confirm-name");
      const dono = projetos.find(({ origem }) => new URL(origem).host === alvo);
      if (dono?.id === projeto && noAr(projeto)) {
        semDominio.add(projeto);
        return "";
      }
      if (apelidos.get(alvo)?.projeto !== projeto) throw new Error("Error: Alias not found");
      apelidos.delete(alvo);
      return "";
    }
    const implantacao = achar(alvo);
    if (implantacao?.projeto !== projeto) throw new Error("Error: Deployment not found");
    if (nome === "alias set") {
      const dado = positionals[1] as string;
      if (apelidos.has(dado)) throw new Error(`Error: The chosen alias ${dado} is already in use.`);
      apelidos.set(dado, implantacao);
      return "";
    }
    if (nome === "promote") {
      if (implantacao.estado === "PROMOTED") {
        throw new Error("Error: deployment was already promoted; use rollback");
      }
      if (falha("promoção sem registro")) throw new Error("Error: socket hang up");
      if (falha("resposta da promoção perdida")) {
        pedir("succeeded");
        atender(implantacao);
        throw new Error("Error: socket hang up");
      }
      if (falha("promoção tardia")) {
        const registro = pedir("in-progress");
        setTimeout(() => {
          atender(implantacao);
          registro.jobStatus = "succeeded";
        }, 300);
        throw new Error("Error: timed out waiting for promotion");
      }
      if (falha("promoção sem efeito")) pedir("skipped");
      else {
        pedir("succeeded");
        atender(implantacao);
      }
      return "";
    }
    if (falha("retorno sem registro")) throw new Error("Error: socket hang up");
    // Plano gratuito: só à que atendia imediatamente antes da atual.
    if (historicos.get(projeto)?.at(-2) !== implantacao) throw new Error(HOBBY);
    pedir("succeeded");
    historicos.get(projeto)?.push(implantacao);
    return "";
  }

  const porta = await portaLivre();
  await escutar(porta, async (pedido, resposta) => {
    const url = new URL(pedido.url ?? "/", "http://simulador");
    const responder = (status: number, corpo: object) =>
      resposta.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(corpo));
    const recusar = (status: number, code: string, message: string) =>
      responder(status, { error: { code, message } });

    if (url.pathname === "/_cli") {
      let corpo = "";
      for await (const pedaco of pedido) corpo += pedaco;
      try {
        const saida = await comando(JSON.parse(corpo));
        return responder(200, { codigo: 0, saida, erro: "" });
      } catch (erro) {
        const codigo = erro instanceof Uso ? 2 : 1;
        return responder(200, { codigo, saida: "", erro: `${(erro as Error).message}\n` });
      }
    }
    if (pedido.headers.authorization !== `Bearer ${token}`) {
      return recusar(403, "forbidden", "Not authorized");
    }
    if (organizacao.startsWith("team_") && url.searchParams.get("teamId") !== organizacao) {
      return recusar(403, "forbidden", "Not authorized");
    }
    const [, , rota, ref = "", parte] = url.pathname.split("/");
    const procurado = decodeURIComponent(ref);
    const nomes: Record<string, Rota> = { aliases: "alias", deployments: "deployment" };
    const qual: Rota = parte === "env" ? "env" : (nomes[rota ?? ""] ?? "project");
    const trocada = trocadas.get(qual);
    if (trocada === "mudo") return;
    if (trocada) return void resposta.writeHead(trocada.status).end(trocada.corpo);
    if (rota === "aliases") {
      const mensagem = falha("alias");
      if (mensagem) return recusar(429, "rate_limited", mensagem);
      const dominio = projetos.find(({ origem }) => new URL(origem).host === procurado);
      const atual = dominio ? noAr(dominio.id) : apelidos.get(procurado);
      const filtro = url.searchParams.get("projectId");
      if (!atual || (filtro && filtro !== atual.projeto)) {
        return recusar(404, "not_found", "The alias was not found");
      }
      return responder(200, { alias: procurado, deploymentId: atual.id, projectId: atual.projeto });
    }
    if (qual === "env") {
      if (!historicos.has(procurado)) return recusar(404, "not_found", "Project not found");
      const envs = Object.keys(variaveisDe.get(procurado) ?? {}).map((key) => ({
        key,
        type: "sensitive",
        target: ["production"],
      }));
      return responder(200, { envs });
    }
    if (rota === "projects") {
      if (!historicos.has(procurado)) return recusar(404, "not_found", "Project not found");
      // Sem `rollbackInfo`, o campo vem sempre vazio.
      const pedido = url.searchParams.get("rollbackInfo") === "true" && pedidos.get(procurado);
      return responder(200, { id: procurado, lastAliasRequest: pedido || null });
    }
    if (rota === "deployments") {
      const mensagem = falha("deployment");
      if (mensagem) return recusar(429, "rate_limited", mensagem);
      const implantacao = achar(procurado);
      if (!implantacao) return recusar(404, "not_found", "The deployment was not found");
      return responder(200, {
        id: implantacao.id,
        url: new URL(implantacao.url).host,
        meta: implantacao.meta,
        readyState: "READY",
        readySubstate: implantacao.estado,
        target: "production",
      });
    }
    return recusar(404, "not_found", "Not found");
  });
  const api = `http://127.0.0.1:${porta}`;

  const bin = join(pasta, "bin");
  mkdirSync(bin, { recursive: true });
  const programa = join(bin, "vercel");
  writeFileSync(programa, `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "${api}" "$@"\n`);
  chmodSync(programa, 0o755);

  return {
    api,
    bin,
    chamadas,
    implantacoes,
    noAr,
    variaveis: (projeto: string) => variaveisDe.get(projeto) ?? {},
    /** Como quem cola uma variável direto no painel, fora do comando. */
    colar: (projeto: string, nome: string, valor: string) =>
      void variaveisDe.set(projeto, { ...variaveisDe.get(projeto), [nome]: valor }),
    falhar: (passo: Passo, mensagem = `falha simulada em ${passo}`) => falhas.set(passo, mensagem),
    /** Daqui em diante essa leitura da API responde isto. */
    responder: (rota: Rota, resposta: Resposta) => trocadas.set(rota, resposta),
    /** A API volta a responder o que é. */
    normal: () => trocadas.clear(),
    async fechar() {
      for (const pid of processos) desligar(pid);
      await Promise.all(
        servidores.map((servidor) => {
          servidor.closeAllConnections();
          return new Promise((pronto) => servidor.close(pronto));
        }),
      );
    },
  };
}
