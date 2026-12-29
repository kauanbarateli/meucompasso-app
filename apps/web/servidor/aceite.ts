/**
 * O que ainda funciona para quem tem um texto novo a aceitar: ver o que falta, aceitar e sair.
 * Só pela web, com a sessão do cookie: um cliente autorizado não aceita pela pessoa.
 */
import { fuso, instante } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { Recusa } from "@app/servidor/api";
import { comPrazoDaCopia } from "@app/servidor/banco";
import { lerComSessao, temCookieDeSessao } from "@app/servidor/identidade";
import { exigidos, textosAtuais, versaoAtual } from "../legal/textos.ts";
import type { Documento } from "../legal/versao.ts";
import { cadastroPausado, contaPodeNascer } from "./cadastro.ts";
import { responder } from "./entrada.ts";
import { montagem } from "./montagem.ts";
import { reservarCadastro } from "./teto-de-cadastro.ts";
import { destinoDaVolta, nomeDaVolta } from "./volta.ts";

async function sessaoDaWeb(pedido: Request) {
  if (!temCookieDeSessao(pedido.headers.get("cookie"))) return null;
  const { identidade, relogio } = montagem();
  const sessao = await identidade.sessaoDe(pedido, instante(relogio.agora()));
  return sessao?.canal === "web" ? sessao : null;
}

/**
 * O que o titular ainda precisa aceitar. Sem conta (o cadastro parou no meio), tudo, e a
 * conta nasce com o aceite.
 */
export async function pendentes(titular: Parameters<typeof aceitar>[1]) {
  const conta = await montagem().banco.lerComoPessoa(titular, (banco) =>
    contaNoServidor.ler(banco, titular),
  );
  const faltam = conta
    ? Object.entries(exigidos()).filter(
        ([documento, versao]) => (conta.aceitos?.[documento] ?? 0) < versao,
      )
    : Object.entries(textosAtuais());
  return {
    semConta: !conta,
    fuso: conta?.fuso ?? null,
    faltam: faltam.map(([documento]) => documento as Documento),
  };
}

/** Para a tela de aceite. Nulo: sem sessão. */
export async function aceitePendente(cookie: string | null) {
  if (!temCookieDeSessao(cookie)) return null;
  const sessao = await sessaoDaWeb(new Request(montagem().origem, { headers: { cookie } }));
  if (!sessao) return null;
  const { semConta, fuso, faltam } = await pendentes(sessao.titular);
  return { conta: sessao.titular, semConta, fuso, textos: faltam.map(versaoAtual) };
}

export const regiaoEscolhida = (valor: FormDataEntryValue | null) => {
  try {
    return typeof valor === "string" ? fuso(valor) : null;
  } catch {
    return null;
  }
};

/** Só se volta para a tela de autorização desta origem, que confere o pedido de novo. */
export const destinoDeVolta = (valor: unknown) =>
  typeof valor === "string" && valor.startsWith("/oauth/aceite?") ? valor : null;

const daTelaDoAceite = (parametros: Record<string, string | null>) => {
  const consulta = new URLSearchParams(
    Object.entries(parametros).flatMap(([nome, valor]) => (valor ? [[nome, valor]] : [])),
  ).toString();
  return consulta ? `/aceite?${consulta}` : "/aceite";
};

/** Para a tela de autorização: nulo se nada falta; senão, leva ao aceite e guarda a volta. */
export async function antesDoAceite(pedido: Request): Promise<Response | null> {
  if (!temCookieDeSessao(pedido.headers.get("cookie"))) return null;
  const sessao = await sessaoDaWeb(pedido);
  if (!sessao) return null;
  let faltam: Awaited<ReturnType<typeof pendentes>>["faltam"];
  try {
    ({ faltam } = await pendentes(sessao.titular));
  } catch (erro) {
    if (erro instanceof Recusa && erro.codigo === "conta_suspensa") return para("/conta-suspensa");
    throw erro;
  }
  if (!faltam.length) return null;
  const { pathname, search } = new URL(pedido.url);
  return para(daTelaDoAceite({ voltar: `${pathname}${search}` }));
}

const para = (destino: string, cookies: string[] = []) => {
  const cabecalhos = new Headers({ location: destino, "cache-control": "no-store" });
  for (const cookie of cookies) cabecalhos.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers: cabecalhos });
};
const recusar = (status: number, code: string) =>
  responder(status, { error: { code, message: "Não foi possível concluir." } });

/**
 * As duas portas são formulários simples: funcionam sem JavaScript. Como todo pedido com
 * sessão, levam a conta para a qual a tela foi montada: outra conta que entrou no mesmo
 * navegador não herda o que a pessoa marcou na anterior.
 */
async function entradaDoFormulario(pedido: Request) {
  const { origem, identidade, relogio } = montagem();
  if (pedido.headers.get("origin") !== origem) return recusar(403, "sem_permissao");
  const inicioDaSessao = relogio.agora();
  const sessao = await sessaoDaWeb(pedido);
  if (!sessao) return recusar(401, "sem_sessao");
  let lido: Awaited<ReturnType<typeof lerComSessao<FormData>>>;
  try {
    lido = await lerComSessao(
      sessao,
      relogio,
      () => pedido.formData().catch(() => new FormData()),
      (agora) => identidade.sessaoDe(pedido, agora, { renovar: false }),
      inicioDaSessao,
    );
  } catch (erro) {
    if (erro instanceof Recusa && erro.codigo === "sem_sessao") return recusar(401, "sem_sessao");
    throw erro;
  }
  if (lido.sessao.canal !== "web") return recusar(401, "sem_sessao");
  const { corpo: campos } = lido;
  if (campos.get("conta") !== sessao.titular) {
    const voltar = destinoDeVolta(campos.get("voltar"));
    const volta = nomeDaVolta(campos.get("volta"));
    return para(daTelaDoAceite({ erro: "conta", voltar, volta }));
  }
  return { sessao: lido.sessao, campos };
}

export async function aceitarPelaRota(pedido: Request): Promise<Response> {
  const entrada = await entradaDoFormulario(pedido);
  if (entrada instanceof Response) return entrada;
  const { sessao, campos } = entrada;
  let situacao: Awaited<ReturnType<typeof pendentes>>;
  try {
    situacao = await pendentes(sessao.titular);
  } catch (erro) {
    if (erro instanceof Recusa && erro.codigo === "conta_suspensa") {
      return para("/conta-suspensa");
    }
    throw erro;
  }
  const { semConta, faltam } = situacao;
  const voltar = destinoDeVolta(campos.get("voltar"));
  const volta = nomeDaVolta(campos.get("volta"));
  const tentarDeNovo = (erro: string) => para(daTelaDoAceite({ erro, voltar, volta }));
  // A autorização que esperava vale mais; depois, a tela que o app pediu.
  const depois = voltar ?? destinoDaVolta(volta) ?? "/";
  if (!faltam.length) return para(depois);
  if (campos.get("aceite") !== "on") return tentarDeNovo("marque");

  const atuais = textosAtuais();
  // A versão que a tela mostrou tem de ser a de agora.
  if (faltam.some((documento) => campos.get(documento) !== String(atuais[documento]))) {
    return tentarDeNovo("mudou");
  }
  const regiao = semConta ? regiaoEscolhida(campos.get("fuso")) : null;
  if (semConta && !regiao) return tentarDeNovo("fuso");
  if (semConta && (cadastroPausado() || !(await contaPodeNascer(sessao.titular)))) {
    return tentarDeNovo("pausado");
  }
  const servico = montagem();
  const gravados = await comPrazoDaCopia(servico.banco, async () => {
    const vaga = semConta ? await reservarCadastro(servico.banco.conexoes) : undefined;
    if (vaga === null) return null;
    const registros = await aceitar(
      servico.banco,
      sessao.titular,
      Object.fromEntries(faltam.map((documento) => [documento, atuais[documento] as number])),
      regiao ? { fuso: regiao, agora: instante(servico.relogio.agora()) } : undefined,
    );
    await vaga?.concluir(sessao.titular);
    return registros;
  });
  if (!gravados) return tentarDeNovo("teto");
  // Só a contagem por versão, como no cadastro.
  for (const { documento, versao } of gravados) {
    console.log(JSON.stringify({ evento: "aceite", documento, versao, contagem: 1 }));
  }
  return para(depois);
}

export async function sairPelaRota(pedido: Request): Promise<Response> {
  const entrada = await entradaDoFormulario(pedido);
  if (entrada instanceof Response) return entrada;
  try {
    return para("/", await montagem().identidade.sair(pedido));
  } catch {
    // A mesma falha precisa ser legível também quando o formulário funciona sem JavaScript.
    return new Response(
      '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Não foi possível sair</title><main><h1>Não foi possível sair.</h1><p>Tente de novo.</p><a href="/">Voltar ao aplicativo</a></main></html>',
      {
        status: 503,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
          "x-content-type-options": "nosniff",
        },
      },
    );
  }
}
