/**
 * A hospedagem na Vercel. Escreve pelo programa `vercel` e lê pela API.
 *
 * A versão é instalada em produção sem receber o domínio, conferida no endereço dela e só então
 * promovida. Cada publicação leva nos metadados a versão e a publicação que atendia antes, que
 * é para onde o retorno vai.
 *
 * A aprovação é um segundo endereço do projeto, dado à publicação que passou na última
 * conferência no domínio. Quem publica em outro ambiente o lê só com o token, sem segredo daqui.
 *
 * O token e os segredos nunca vão como argumento: o token segue no ambiente do programa e cada
 * segredo pela entrada padrão dele.
 *
 * O que está no ar tem três respostas: uma versão, nada, ou não sei. "Nada" é só o 404 com o
 * código que a documentação dá. Qualquer outra coisa fora do esperado é "não sei", e para.
 * O que só a conta confirma está na lista para o responsável, em docs/operacao.
 */
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { type Candidata, type Hospedagem, NadaPedido, NoArDesconhecido } from "./hospedagem.ts";
import { ambienteLimpo } from "./processos.ts";
import { alguemResponde } from "./saude.ts";

export interface ContaDaVercel {
  token: string;
  organizacao: string;
  projeto: string;
  /** O segredo que abre o endereço protegido de uma publicação ainda fora do ar. */
  desvio?: string;
  api: string;
}

/** O que a API devolve, só no que se lê aqui. Nada vem garantido. */
interface Corpo {
  id?: unknown;
  url?: unknown;
  deploymentId?: unknown;
  readySubstate?: unknown;
  meta?: { versao?: unknown; anterior?: unknown; implantacao?: unknown } | null;
  error?: { code?: unknown };
  lastAliasRequest?: {
    type?: unknown;
    fromDeploymentId?: unknown;
    toDeploymentId?: unknown;
    jobStatus?: unknown;
    requestedAt?: unknown;
  } | null;
  envs?: unknown;
  pagination?: { next?: unknown } | null;
  hiddenProductionEnvCount?: unknown;
}
type Implantacao = Corpo & { id: string };
/** Uma variável na listagem, só no que se lê: o valor fica sem ser olhado. */
type Variavel = { key?: unknown; target?: unknown } | null;

const texto = (valor: unknown): string | null =>
  typeof valor === "string" && valor !== "" ? valor : null;

// Os genéricos de https://vercel.com/docs/rest-api/errors, lidos em 26/12/2026.
const CODIGOS = new Set([
  "bad_request",
  "forbidden",
  "internal_server_error",
  "method_unknown",
  "not_found",
  "rate_limited",
]);

/** Os únicos pedidos que se entendem. Um `Map`: nome herdado de objeto não é da lista. */
const TIPOS = new Map<string, "promover" | "voltar">([
  ["promote", "promover"],
  ["rollback", "voltar"],
]);

/** O formato de identificador de publicação que se aceita ler. */
const ID = /^[A-Za-z0-9_-]{1,80}$/;

/** Quanto cada comando pode levar. Publicar inclui compilar lá. */
const LIMITE_MS = 15 * 60_000;

function comando(
  conta: ContaDaVercel,
  argumentos: string[],
  { pasta = tmpdir(), entrada = "", limiteMs = LIMITE_MS } = {},
): Promise<string> {
  const emDois = argumentos[0] === "env" || argumentos[0] === "alias";
  const nome = argumentos.slice(0, emDois ? 2 : 1).join(" ");
  return new Promise((resolver, recusar) => {
    const filho = spawn("vercel", argumentos, {
      cwd: pasta,
      env: ambienteLimpo({
        VERCEL_TOKEN: conta.token,
        VERCEL_ORG_ID: conta.organizacao,
        VERCEL_PROJECT_ID: conta.projeto,
      }),
      timeout: limiteMs,
    });
    let saida = "";
    let erro = "";
    filho.stdout.on("data", (pedaco) => {
      saida += pedaco;
    });
    filho.stderr.on("data", (pedaco) => {
      erro += pedaco;
    });
    filho.on("error", () =>
      recusar(new Error(`O programa vercel não rodou (${nome}): ele está instalado?`)),
    );
    filho.on("close", (codigo) => {
      if (codigo === 0) return resolver(saida);
      // A saída do programa pode repetir o que se mandou: dela só se reconhece o motivo.
      const motivo = /upgrade to pro|further than the previous/i.test(erro)
        ? "o plano gratuito só volta à publicação imediatamente anterior."
        : "O motivo está no painel da Vercel.";
      recusar(new Error(`O programa vercel falhou em ${nome} (saída ${codigo}). ${motivo}`));
    });
    filho.stdin.end(entrada);
  });
}

/** A saída de `deploy` é o endereço. Outra coisa não se adivinha. */
function enderecoDaSaida(saida: string): URL {
  const texto = saida.trim();
  const url = URL.canParse(texto) ? new URL(texto) : null;
  // Os segredos vão para este endereço: só com TLS, ou nesta máquina.
  if (url?.protocol === "https:" || url?.hostname === "127.0.0.1") return url;
  throw new Error("vercel deploy respondeu algo que não é o endereço da publicação.");
}

export function hospedagemVercel({
  origem,
  conta,
  esperaMs = 60_000,
  prazoMs = 30_000,
  limiteDaAprovacaoMs = 60_000,
}: {
  /** O domínio de produção do ambiente. */
  origem: string;
  conta: ContaDaVercel;
  /** Quanto esperar o domínio passar a apontar para o que se pediu. */
  esperaMs?: number;
  /** Quanto cada pedido à API pode levar. */
  prazoMs?: number;
  /** Quanto retirar a aprovação pode levar: o `voltar` espera por isso antes de trocar. */
  limiteDaAprovacaoMs?: number;
}): Hospedagem {
  const dominio = new URL(origem).host;
  const resumo = createHash("sha256").update(conta.projeto).digest("hex").slice(0, 16);
  /** Um por projeto: aponta para a última publicação aprovada. */
  const aprovada = `aprovada-${resumo}.vercel.app`;

  /** O corpo da resposta, ou `null` só no 404 documentado. O resto é não saber. */
  async function pedir(
    caminho: string,
    filtros: Record<string, string> = {},
    /** A listagem de variáveis pode vir como lista solta: vira `{ envs }`. */
    { lista = false } = {},
  ): Promise<Corpo | null> {
    const url = new URL(caminho, conta.api);
    for (const [nome, valor] of Object.entries(filtros)) url.searchParams.set(nome, valor);
    if (conta.organizacao.startsWith("team_")) url.searchParams.set("teamId", conta.organizacao);
    let status: number;
    let corpo: Corpo | null = null;
    try {
      const resposta = await fetch(url, {
        headers: { authorization: `Bearer ${conta.token}` },
        signal: AbortSignal.timeout(prazoMs),
      });
      status = resposta.status;
      const lido = await resposta.text();
      if (lido.trimStart().startsWith("{")) corpo = JSON.parse(lido);
      else if (lista && lido.trimStart().startsWith("[")) corpo = { envs: JSON.parse(lido) };
    } catch (erro) {
      const porque = (erro as Error).name === "TimeoutError" ? "no prazo" : "como se espera";
      throw new NoArDesconhecido(`a API da Vercel não respondeu ${porque}.`);
    }
    // https://vercel.com/docs/rest-api/errors: o código vale para todos os caminhos.
    if (status === 404 && corpo?.error?.code === "not_found") return null;
    if (status !== 200 || !corpo) {
      // Só o número e um código conhecido: o resto pode repetir o que se mandou.
      const codigo = texto(corpo?.error?.code);
      const generico = " (código fora da lista conhecida)";
      const dito = !codigo ? "" : CODIGOS.has(codigo) ? ` ${codigo}` : generico;
      throw new NoArDesconhecido(`a Vercel respondeu ${status}${dito}.`);
    }
    return corpo;
  }

  async function implantacao(ref: string): Promise<Implantacao> {
    const achada = await pedir(`/v13/deployments/${encodeURIComponent(ref)}`);
    const id = texto(achada?.id);
    if (!achada || !id) throw new NoArDesconhecido("a Vercel não descreveu a publicação.");
    return { ...achada, id };
  }

  /** O identificador do que o domínio atende, ou `null` antes da primeira publicação. */
  async function apontado(): Promise<string | null> {
    const alias = await pedir(`/v4/aliases/${encodeURIComponent(dominio)}`, {
      projectId: conta.projeto,
    });
    if (!alias) return null;
    const id = texto(alias.deploymentId);
    if (!id) throw new NoArDesconhecido("o domínio existe e não diz qual publicação atende.");
    return id;
  }

  async function noDominio() {
    const id = await apontado();
    return id ? implantacao(id) : null;
  }

  /** A identidade que o comando deu a ela, e que a saúde do domínio repete. */
  function implantacaoDe(publicada: Implantacao): string {
    const dita = texto(publicada.meta?.implantacao);
    if (dita && ID.test(dita)) return dita;
    throw new NoArDesconhecido("há uma publicação que não veio deste comando: veja no painel.");
  }

  /** O que tem a aprovação gravada, `null` se não há nenhuma. */
  async function aAprovada(): Promise<{ versao: string; implantacao: string } | null> {
    const alias = await pedir(`/v4/aliases/${aprovada}`, { projectId: conta.projeto });
    if (!alias) return null;
    const id = texto(alias.deploymentId);
    if (!id) throw new NoArDesconhecido("o endereço de aprovação não diz qual publicação.");
    const publicada = await implantacao(id);
    return { versao: versaoDe(publicada), implantacao: implantacaoDe(publicada) };
  }

  async function aprovacao(versao: string): Promise<string | null> {
    try {
      const aprovada = await aAprovada();
      return aprovada?.versao === versao ? aprovada.implantacao : null;
    } catch (erro) {
      throw new Error(`Não dá para saber se ${versao} passou: ${(erro as Error).message}`);
    }
  }

  const retirarAprovacao = () =>
    comando(conta, ["alias", "remove", aprovada, "--confirm-name", aprovada], {
      limiteMs: limiteDaAprovacaoMs,
    });

  function versaoDe(publicada: Implantacao): string {
    const versao = texto(publicada.meta?.versao);
    if (versao && /^[0-9a-f]{12}$/.test(versao)) return versao;
    throw new NoArDesconhecido("há uma publicação que não veio deste comando: veja no painel.");
  }

  /** O programa saiu bem: falta o domínio confirmar. */
  async function esperarNoDominio(id: string) {
    const limite = Date.now() + esperaMs;
    while ((await apontado()) !== id) {
      if (Date.now() > limite) {
        throw new Error("A troca não apareceu no endereço do ambiente. Confira no painel.");
      }
      await new Promise((pronto) => setTimeout(pronto, Math.min(2_000, esperaMs / 5)));
    }
  }

  return {
    // Promover e voltar são uma operação só do lado de lá: não há troca pela metade a consertar.
    consertar: async () => null,

    // https://vercel.com/docs/rest-api/projects/retrieve-the-environment-variables-of-a-project-by-id-or-name
    async nomesDasVariaveis() {
      const achado = await pedir(
        `/v10/projects/${encodeURIComponent(conta.projeto)}/env`,
        {},
        { lista: true },
      );
      const incompleta = "A Vercel não listou todas as variáveis do projeto: não dá para conferir.";
      // Em partes ou com nome escondido, a falta de um deles não prova nada.
      if (!Array.isArray(achado?.envs) || achado.pagination?.next) throw new Error(incompleta);
      if (achado.hiddenProductionEnvCount) throw new Error(incompleta);
      return (achado.envs as Variavel[]).flatMap((variavel) => {
        const nome = texto(variavel?.key);
        if (!nome) throw new Error(incompleta);
        return [variavel?.target].flat().includes("production") ? [nome] : [];
      });
    },

    async atual() {
      const publicada = await noDominio();
      return publicada && { versao: versaoDe(publicada), implantacao: implantacaoDe(publicada) };
    },

    aprovacao,

    async revogarConferencia(versao) {
      if (await aprovacao(versao)) await retirarAprovacao();
    },

    async publicar({ versao, pasta }, variaveis): Promise<Candidata> {
      const anterior = await apontado();
      for (const [nome, valor] of Object.entries(variaveis)) {
        await comando(
          conta,
          [
            ...["env", "add", nome, "--environment", "production"],
            ...["--sensitive", "--force", "--yes"],
          ],
          { pasta, entrada: valor },
        );
      }
      const propria = randomUUID();
      const saida = await comando(
        conta,
        [
          ...["deploy", "--prod", "--skip-domain", "--yes", "--meta", `versao=${versao}`],
          ...["--meta", `implantacao=${propria}`],
          ...(anterior ? ["--meta", `anterior=${anterior}`] : []),
          ...["--env", `APP_VERSAO=${versao}`, "--env", `APP_IMPLANTACAO=${propria}`],
        ],
        { pasta },
      );
      const url = enderecoDaSaida(saida);
      const nova = await implantacao(url.host);
      if (nova.readySubstate !== "STAGED") {
        throw new Error(
          "A publicação não ficou esperando a promoção: pode estar no ar sem conferência.",
        );
      }
      const cabecalhos: Record<string, string> = {};
      if (conta.desvio) cabecalhos["x-vercel-protection-bypass"] = conta.desvio;
      return {
        endereco: url.origin,
        cabecalhos,
        async promover() {
          await comando(conta, ["promote", url.origin, "--yes", "--timeout", "5m"], { pasta });
          await esperarNoDominio(nova.id);
        },
        // Fica na Vercel sem domínio: não atende ninguém.
        descartar() {},
      };
    },

    async marcarConferida({ versao, implantacao: id }) {
      const atual = await noDominio();
      if (!atual || versaoDe(atual) !== versao || implantacaoDe(atual) !== id) {
        throw new NadaPedido("O domínio não atende essa implantação: sem aprovação.");
      }
      const endereco = texto(atual.url);
      if (!endereco) throw new NoArDesconhecido("a publicação não diz o próprio endereço.");
      // O nome não muda de dono sozinho: sai de onde estava antes de ir para a nova.
      if ((await aAprovada()) !== null) await retirarAprovacao();
      await comando(conta, ["alias", "set", endereco, aprovada]);
      if ((await aprovacao(versao)) !== id) {
        throw new Error("A aprovação não apareceu na Vercel.");
      }
    },

    async anterior() {
      const id = texto((await noDominio())?.meta?.anterior);
      return id ? versaoDe(await implantacao(id)) : null;
    },

    async voltar() {
      const id = texto((await noDominio())?.meta?.anterior);
      if (!id) throw new NadaPedido("Não há versão anterior para voltar.");
      const destino = await implantacao(id);
      const versao = versaoDe(destino);
      const propria = implantacaoDe(destino);
      await comando(conta, ["rollback", id, "--yes", "--timeout", "5m"]);
      await esperarNoDominio(id);
      return { versao, implantacao: propria };
    },

    // Se a Vercel não deixar retirar o domínio de produção, o erro sai e a pendência fica.
    async retirar() {
      await comando(conta, ["alias", "remove", dominio, "--confirm-name", dominio]);
    },

    responde: () => alguemResponde(origem),

    // https://vercel.com/docs/instant-rollback: os três estados finais e os dois em curso.
    async ultimaTroca() {
      const projeto = await pedir(`/v9/projects/${encodeURIComponent(conta.projeto)}`, {
        rollbackInfo: "true",
      });
      if (!projeto) throw new NoArDesconhecido("a Vercel não achou o projeto.");
      const pedido = projeto.lastAliasRequest;
      if (!pedido) return null;
      const { type, jobStatus, fromDeploymentId, toDeploymentId, requestedAt } = pedido;
      const tipo = TIPOS.get(texto(type) ?? "");
      const estado = texto(jobStatus) ?? "";
      const emAndamento = ["pending", "in-progress"].includes(estado);
      const final = ["succeeded", "failed", "skipped"].includes(estado);
      const eId = (valor: unknown) => typeof valor === "string" && ID.test(valor);
      // Não há identificador documentado: o conjunto dos campos é que distingue um pedido.
      const conhecido =
        tipo &&
        (emAndamento || final) &&
        (fromDeploymentId === null || eId(fromDeploymentId)) &&
        eId(toDeploymentId) &&
        Number.isFinite(requestedAt);
      if (!conhecido) {
        throw new NoArDesconhecido("a Vercel contou a última troca de um jeito que não se lê.");
      }
      /** Publicação feita por fora não tem versão: o pedido não se identifica por ela. */
      const versaoEm = async (id: unknown) =>
        typeof id === "string"
          ? implantacao(id)
              .then(versaoDe)
              .catch(() => null)
          : null;
      // Guarda-se só o resumo: o que veio de fora não entra no banco.
      const marca = createHash("sha256")
        .update(JSON.stringify([type, fromDeploymentId, toDeploymentId, requestedAt]))
        .digest("hex");
      return {
        emAndamento,
        falhou: final && estado !== "succeeded",
        marca,
        tipo,
        destino: await versaoEm(toDeploymentId),
        origem: await versaoEm(fromDeploymentId),
      };
    },
  };
}
