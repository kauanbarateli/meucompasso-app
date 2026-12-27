/**
 * O serviço de mentira do ensaio da entrada: aceite, troca, renovação e a API, como em
 * `contracts/autorizacao/v1`. Atrás das consultas fica o mesmo adaptador em memória do roteiro.
 * Só dados sintéticos, só em 127.0.0.1.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { instante } from "@app/base/tempo";
import { FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { comContaSintetica } from "../../web/roteiro/memoria/conta.ts";
import { criarDadosEmMemoria } from "../../web/roteiro/memoria/dados.ts";

/** Duas contas sintéticas, cada uma com os próprios dados. */
export const CONTA_A = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a14";
export const CONTA_B = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a15";
const segredo = (nome: string) => `${nome}-${randomBytes(24).toString("base64url")}`;
const resumo = (texto: string) => createHash("sha256").update(texto).digest("base64url");

export function servicoDeMentira(porta: number) {
  // O adaptador em memória foi feito para o navegador: aqui ganha o pouco que lê dele.
  Object.defineProperty(globalThis, "location", { configurable: true, value: { search: "" } });
  const guardado = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (chave: string) => guardado.get(chave) ?? null,
      setItem: (chave: string, valor: string) => void guardado.set(chave, valor),
      removeItem: (chave: string) => void guardado.delete(chave),
    },
  });
  // Cada adaptador lê o guardado ao nascer e depois vive na própria memória.
  const criar = () => {
    const relogio = { agora: () => instante(new Date().toISOString()) };
    // A casca confirma a sessão lendo a conta: sem ela a cobertura não sai.
    return comContaSintetica(criarDadosEmMemoria(null, relogio).porta, null);
  };
  const dados = new Map([
    [CONTA_A, criar()],
    [CONTA_B, criar()],
  ]);

  const estado = {
    /** Segundos de vida do próximo acesso. */
    vida: 3600,
    /** As contas com texto novo por aceitar. */
    aceitesPendentes: new Set<string>(),
    /** As consultas destas contas só respondem depois de `soltar`. */
    segurar: new Set<string>(),
    presos: [] as (() => void)[],
    /** O que cada conta mandou gravar. */
    envios: [] as { conta: string; operacao: string }[],
    perderRespostas: 0,
    /** Tudo o que não pode aparecer em lugar nenhum do app. */
    segredos: new Set<string>(),
    instalacoes: [] as string[],
    enderecos: [] as string[],
    renovacoes: 0,
  };
  const codigos = new Map<string, { desafio: string; retorno: string; conta: string }>();
  const acessos = new Map<string, string>();
  const renovacoes = new Map<string, { conta: string; resposta?: string }>();

  function emitir(conta: string, extra: Record<string, string> = {}) {
    const acesso = segredo("acesso");
    const renovacao = segredo("renovacao");
    acessos.set(acesso, conta);
    renovacoes.set(renovacao, { conta });
    estado.segredos.add(acesso).add(renovacao);
    return JSON.stringify({
      access_token: acesso,
      token_type: "Bearer",
      expires_in: estado.vida,
      refresh_token: renovacao,
      scope: "openid offline_access",
      ...extra,
    });
  }

  function trocar(campos: URLSearchParams): string | null {
    if (campos.get("grant_type") === "authorization_code") {
      const pedido = codigos.get(campos.get("code") ?? "");
      codigos.delete(campos.get("code") ?? "");
      const verificador = campos.get("code_verifier") ?? "";
      const instalacao = campos.get("installation_id") ?? "";
      if (!pedido || resumo(verificador) !== pedido.desafio) return null;
      if (campos.get("redirect_uri") !== pedido.retorno || instalacao.length !== 43) return null;
      estado.segredos.add(verificador).add(instalacao);
      estado.instalacoes.push(instalacao);
      return emitir(pedido.conta, {
        account: pedido.conta,
        device_id: resumo(`aparelho/v1\n${pedido.conta}\n${instalacao}`),
      });
    }
    const anterior = renovacoes.get(campos.get("refresh_token") ?? "");
    if (!anterior) return null;
    estado.renovacoes += 1;
    anterior.resposta ??= emitir(anterior.conta);
    return anterior.resposta;
  }

  function responder(resposta: ServerResponse, status: number, corpo: string, tipo = "json") {
    resposta.writeHead(status, {
      "content-type": tipo === "json" ? "application/json" : "text/html; charset=utf-8",
    });
    resposta.end(corpo);
  }

  async function atender(pedido: IncomingMessage, resposta: ServerResponse) {
    const url = new URL(pedido.url ?? "/", `http://127.0.0.1:${porta}`);
    estado.enderecos.push(url.href);
    let corpo = "";
    for await (const parte of pedido) corpo += parte;

    if (url.pathname === "/oauth/oauth2/authorize") {
      const busca = url.search;
      return responder(
        resposta,
        200,
        `<!doctype html><title>Aceite simulado</title><h1>App de Mac pede acesso</h1>
         <a href="/aceitar${busca}">Autorizar</a> <a href="/recusar${busca}">Recusar</a>
         <a href="/aceitar${busca}&como=b">Outra conta</a>`,
        "html",
      );
    }
    if (url.pathname === "/aceitar" || url.pathname === "/recusar") {
      const volta = new URL(url.searchParams.get("redirect_uri") ?? "");
      volta.searchParams.set("state", url.searchParams.get("state") ?? "");
      if (url.pathname === "/recusar") volta.searchParams.set("error", "access_denied");
      else {
        const codigo = segredo("codigo");
        estado.segredos.add(codigo);
        codigos.set(codigo, {
          desafio: url.searchParams.get("code_challenge") ?? "",
          retorno: url.searchParams.get("redirect_uri") ?? "",
          conta: url.searchParams.get("como") === "b" ? CONTA_B : CONTA_A,
        });
        volta.searchParams.set("code", codigo);
      }
      resposta.writeHead(302, { location: volta.href });
      return resposta.end();
    }
    if (url.pathname === "/oauth/oauth2/token") {
      const emitido = trocar(new URLSearchParams(corpo));
      if (!emitido) return responder(resposta, 400, `{"error":"invalid_grant"}`);
      if (estado.perderRespostas > 0) {
        estado.perderRespostas -= 1;
        return resposta.destroy();
      }
      return responder(resposta, 200, emitido);
    }

    const falha = (status: number, code: string, message: string) =>
      responder(resposta, status, JSON.stringify({ error: { code, message } }));
    const token = (pedido.headers.authorization ?? "").replace("Bearer ", "");
    const conta = acessos.get(token);
    const daConta = dados.get(conta ?? "");
    if (!conta || !daConta || pedido.headers.cookie) {
      return falha(401, "sem_sessao", "Entre de novo para continuar.");
    }
    if (estado.aceitesPendentes.has(conta)) {
      return falha(403, "aceite_pendente", "Há um texto novo para aceitar.");
    }
    try {
      if (url.pathname.startsWith("/api/v1/consultas/")) {
        const nome = url.pathname.slice("/api/v1/consultas/".length);
        const params = Object.fromEntries(url.searchParams);
        const lido = await daConta.consultar(nome, params);
        if (estado.segurar.has(conta)) {
          await new Promise<void>((soltar) => estado.presos.push(soltar));
        }
        return responder(resposta, 200, JSON.stringify({ data: lido }));
      }
      estado.envios.push({ conta, operacao: corpo });
      const recibo = await daConta.enviar(JSON.parse(corpo) as Operacao);
      // O app lê o recibo inteiro de `sync/v1`; o adaptador em memória devolve só o que a tela usa.
      const inteiro = {
        contract: "sync/v1",
        ...recibo,
        change_number: estado.envios.length,
        recorded_at: new Date().toISOString(),
        conflicts: [],
        last_change: null,
      };
      return responder(resposta, 200, JSON.stringify({ receipt: inteiro }));
    } catch (erro) {
      if (!(erro instanceof FalhaDeDados)) throw erro;
      return falha(400, erro.codigo, erro.message);
    }
  }

  const servidor = createServer((pedido, resposta) => {
    void atender(pedido, resposta).catch((erro) => {
      // Sem isto, um erro daqui parece queda de rede no app.
      process.stderr.write(`serviço de mentira: ${erro?.stack ?? erro}\n`);
      resposta.destroy();
    });
  });

  return {
    estado,
    origem: `http://127.0.0.1:${porta}`,
    ligar: () =>
      new Promise<void>((pronto, falhou) => {
        servidor.once("error", falhou).listen(porta, "127.0.0.1", () => {
          servidor.off("error", falhou);
          pronto();
        });
      }),
    desligar: () =>
      new Promise<void>((pronto) => {
        servidor.closeAllConnections();
        servidor.close(() => pronto());
      }),
    /** As respostas atrasadas saem agora. */
    soltar() {
      estado.segurar.clear();
      for (const soltar of estado.presos.splice(0)) soltar();
    },
    /** O acesso deixa de valer antes da hora; a renovação continua. */
    recusarOAcesso() {
      acessos.clear();
    },
    /** Como encerrar o aparelho no serviço: nada do que ele tem volta a valer. */
    encerrar() {
      acessos.clear();
      renovacoes.clear();
    },
  };
}
