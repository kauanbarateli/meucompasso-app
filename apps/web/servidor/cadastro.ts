/** O cadastro pela web: o interruptor e a rota. A regra é de `@app/conta`. */
import { randomUUID } from "node:crypto";
import { cadastro } from "@app/conta/contrato";
import { cadastrar } from "@app/conta/servidor";
import { recusarPorVersao } from "@app/servidor/api";
import { comPrazoDaCopia } from "@app/servidor/banco";
import { cookieDeRascunhoNaEntrada } from "@app/servidor/rascunho";
import { pendenciasDePublicacao, TEXTOS, textosAtuais } from "../legal/textos.ts";
import { lerCorpo } from "./corpo-json.ts";
import { responder } from "./entrada.ts";
import { montagem, VERSOES_MINIMAS } from "./montagem.ts";
import { responsavelPelosDados } from "./responsavel.ts";
import { enviarConfirmacao } from "./rotas-de-confirmacao.ts";

/** Nomes que só existem na própria máquina. */
const EM_CASA = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Se o cadastro está aberto: a tela de entrada, a de cadastro, a rota e a página pública
 * perguntam aqui. Em casa, abre; `CADASTRO_ABERTO` com outro valor que não `sim` fecha.
 * Fora de casa só abre com `sim`, com quem responde pelos dados configurado e com os textos
 * revisados e com os campos de publicação preenchidos (LG-03). A
 * proteção contra abuso ainda não existe (MC03-04): até lá, não publique com `sim`.
 */
export function cadastroAberto(
  ambiente: Record<string, string | undefined> = process.env,
  textos = TEXTOS,
): boolean {
  const { CADASTRO_ABERTO, APP_ORIGEM } = ambiente;
  if (CADASTRO_ABERTO !== undefined && CADASTRO_ABERTO !== "sim") return false;
  if (emCasa(APP_ORIGEM)) return true;
  const rascunho = Object.values(textos).some((versoes) => versoes.at(-1)?.rascunho);
  return (
    CADASTRO_ABERTO === "sim" &&
    !rascunho &&
    pendenciasDePublicacao(textos).length === 0 &&
    responsavelPelosDados(ambiente) !== null
  );
}

export function emCasa(origem: string | undefined): boolean {
  const endereco = origem && URL.canParse(origem) ? new URL(origem) : null;
  // A origem inteira, e não um pedaço dela: `localhost.exemplo.com` não é a casa.
  return (
    endereco !== null &&
    endereco.origin === origem &&
    /^https?:$/.test(endereco.protocol) &&
    EM_CASA.has(endereco.hostname)
  );
}

const MENSAGENS: Record<string, string> = {
  nome: "Escreva o seu nome, com até 100 caracteres.",
  email: "Escreva um e-mail válido.",
  senha: "Escreva uma senha.",
  fuso: "Escolha o seu fuso horário.",
  aceite: "Marque que leu e aceita os termos e a política de privacidade.",
};

const recusar = (status: number, code: string, message: string, field?: string) =>
  responder(status, { error: { code, message, ...(field && { field }) } });

export async function criarContaPelaRota(pedido: Request): Promise<Response> {
  const antigo = recusarPorVersao(pedido, VERSOES_MINIMAS);
  if (antigo) return antigo;
  if (!cadastroAberto()) return recusar(404, "nao_encontrado", "Registro não encontrado.");
  const { identidade, banco, relogio, origem } = montagem();
  // Sem isto, outro site poderia pôr o navegador da pessoa numa conta que ele criou.
  if (pedido.headers.get("origin") !== origem) {
    return recusar(403, "sem_permissao", "Este acesso não permite essa ação.");
  }
  const lido = cadastro.safeParse(await lerCorpo(pedido));
  if (!lido.success) {
    const campo = lido.error.issues[0]?.path[0];
    const nome = typeof campo === "string" ? campo : undefined;
    return recusar(400, "invalido", MENSAGENS[nome ?? ""] ?? "Confira os campos.", nome);
  }

  const inicio = performance.now();
  // Só o tipo, o código, a duração e a classe da falha: nada do que foi escrito.
  const registrar = (codigo: string, falha?: unknown) =>
    console.log(
      JSON.stringify({
        evento: "cadastro",
        codigo,
        duracao_ms: Math.round(performance.now() - inicio),
        request_id: randomUUID(),
        ...(falha instanceof Error && { falha: falha.name }),
      }),
    );
  try {
    const resultado = await comPrazoDaCopia(banco, () =>
      cadastrar({ identidade, banco, agora: relogio.agora(), textos: textosAtuais() }, lido.data),
    );
    if (resultado.situacao === "sem_aceite") {
      registrar("invalido");
      return recusar(400, "invalido", MENSAGENS.aceite as string, "aceite");
    }
    if (resultado.situacao === "texto_mudou") {
      registrar("texto_mudou");
      return recusar(
        409,
        "texto_mudou",
        "Os textos mudaram. Recarregue a página, leia e marque de novo.",
        "aceite",
      );
    }
    if (resultado.situacao === "senha_recusada") {
      registrar("invalido");
      return recusar(400, "invalido", resultado.motivo, "senha");
    }
    if (resultado.situacao === "email_em_uso") {
      registrar("email_em_uso");
      return recusar(409, "email_em_uso", "Este e-mail já tem cadastro. Entre com a sua senha.");
    }
    registrar("ok");
    const servico = montagem();
    servico.depoisDaResposta(async () => {
      await comPrazoDaCopia(servico.banco, () => enviarConfirmacao(servico, resultado.conta));
    });
    // Só a contagem por versão: quem aceitou está no banco, não no diagnóstico.
    for (const { documento, versao } of resultado.aceitos) {
      console.log(JSON.stringify({ evento: "aceite", documento, versao, contagem: 1 }));
    }
    const cabecalhos = new Headers();
    for (const cookie of resultado.cookies) cabecalhos.append("set-cookie", cookie);
    const cookieDoNavegador = cookieDeRascunhoNaEntrada(pedido);
    if (cookieDoNavegador) cabecalhos.append("set-cookie", cookieDoNavegador);
    return responder(200, { data: { conta: resultado.conta } }, cabecalhos);
  } catch (erro) {
    registrar("indisponivel", erro);
    return recusar(503, "indisponivel", "Não foi possível concluir agora. Tente de novo.");
  }
}
