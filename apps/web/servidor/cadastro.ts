/** O cadastro pela web: o interruptor e a rota. A regra é de `@app/conta`. */
import { randomUUID } from "node:crypto";
import { cadastro } from "@app/conta/contrato";
import {
  cadastrar,
  enderecoDaContaParaAviso,
  type ResultadoDoCadastro,
  recusaAntesDoAcesso,
} from "@app/conta/servidor";
import { recusarPorVersao } from "@app/servidor/api";
import { comPrazoDaCopia } from "@app/servidor/banco";
import { contarCadastro, obterChaveDeRede } from "@app/servidor/limites-de-abuso";
import { cookieDeRascunhoNaEntrada } from "@app/servidor/rascunho";
import { pendenciasDePublicacao, TEXTOS, textosAtuais } from "../legal/textos.ts";
import { emailPodeCriarConta } from "./cadastro-so-para.ts";
import { emCasa } from "./casa.ts";
import { lerCorpo } from "./corpo-json.ts";
import { conferirDesafio } from "./desafio.ts";
import { responder } from "./entrada.ts";
import { limitarSenha } from "./limite-de-senha.ts";
import { montagem, VERSOES_MINIMAS } from "./montagem.ts";
import { origemDeRede, resumoDaOrigemDesconhecida } from "./origem-de-rede.ts";
import { responsavelPelosDados } from "./responsavel.ts";
import { enviarConfirmacao } from "./rotas-de-confirmacao.ts";
import { reservarCadastro } from "./teto-de-cadastro.ts";

/**
 * Se o cadastro está aberto: a tela de entrada, a de cadastro, a rota e a página pública
 * perguntam aqui. Em casa, abre; `CADASTRO_ABERTO` com outro valor que não `sim` fecha.
 * Fora de casa só abre com `sim`, com quem responde pelos dados configurado e com os textos
 * revisados e com os campos de publicação preenchidos (LG-03). A
 * proteção contra abuso ainda não existe (MC03-04): até lá, não publique com `sim`.
 */
export function cadastroPausado(ambiente: Record<string, string | undefined> = process.env) {
  return ambiente.CADASTRO_PAUSADO === "sim";
}

export function cadastroAberto(
  ambiente: Record<string, string | undefined> = process.env,
  textos = TEXTOS,
): boolean {
  const { CADASTRO_ABERTO, APP_ORIGEM, CABECALHO_DE_REDE } = ambiente;
  if (cadastroPausado(ambiente)) return false;
  if (CADASTRO_ABERTO !== undefined && CADASTRO_ABERTO !== "sim") return false;
  if (emCasa(APP_ORIGEM)) return true;
  const rascunho = Object.values(textos).some((versoes) => versoes.at(-1)?.rascunho);
  const cabecalho = CABECALHO_DE_REDE?.trim() ?? "";
  return (
    CADASTRO_ABERTO === "sim" &&
    !rascunho &&
    pendenciasDePublicacao(textos).length === 0 &&
    responsavelPelosDados(ambiente) !== null &&
    /^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(cabecalho)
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

/** A resposta de cadastro fechado. Quem está fora de `CADASTRO_SO_PARA` recebe a mesma. */
const fechado = () => recusar(404, "nao_encontrado", "Registro não encontrado.");

/** A resposta do que a conta recusa antes de criar o acesso. */
function recusaDaConta(
  resultado: Exclude<ResultadoDoCadastro, { situacao: "entrou" | "email_em_uso" }>,
) {
  if (resultado.situacao === "sem_aceite") {
    return recusar(400, "invalido", MENSAGENS.aceite as string, "aceite");
  }
  if (resultado.situacao === "texto_mudou") {
    return recusar(
      409,
      "texto_mudou",
      "Os textos mudaram. Recarregue a página, leia e marque de novo.",
      "aceite",
    );
  }
  return recusar(400, "invalido", resultado.motivo, "senha");
}

/** A conta que ficou pela metade também passa pela lista, pelo e-mail do acesso dela. */
export async function contaPodeNascer(titular: string): Promise<boolean> {
  if (!process.env.CADASTRO_SO_PARA) return true;
  const { banco } = montagem();
  const email = await enderecoDaContaParaAviso(
    (consulta, parametros) => banco.conexoes.query(consulta, [...parametros]),
    titular,
  );
  return email !== null && emailPodeCriarConta(email);
}

export async function criarContaPelaRota(pedido: Request): Promise<Response> {
  const antigo = recusarPorVersao(pedido, VERSOES_MINIMAS);
  if (antigo) return antigo;
  if (cadastroPausado()) {
    console.log(JSON.stringify({ evento: "cadastro", codigo: "cadastro_pausado" }));
    return recusar(503, "cadastro_pausado", "A criação de contas está temporariamente pausada.");
  }
  if (!cadastroAberto()) return fechado();
  const { identidade, banco, relogio, origem } = montagem();
  // Sem isto, outro site poderia pôr o navegador da pessoa numa conta que ele criou.
  if (pedido.headers.get("origin") !== origem) {
    return recusar(403, "sem_permissao", "Este acesso não permite essa ação.");
  }
  const corpo = await lerCorpo(pedido);
  const lido = cadastro.safeParse(corpo);
  if (!lido.success) {
    const campo = lido.error.issues[0]?.path[0];
    const nome = typeof campo === "string" ? campo : undefined;
    return recusar(400, "invalido", MENSAGENS[nome ?? ""] ?? "Confira os campos.", nome);
  }
  // Antes de contar tentativa ou criar qualquer coisa, e sem dizer que há uma lista.
  // Com lista, o que se recusa sem olhar o e-mail vem antes dela: senão o e-mail da lista, com
  // senha fraca, responderia diferente dos outros e se revelaria.
  if (process.env.CADASTRO_SO_PARA) {
    const recusa = recusaAntesDoAcesso(textosAtuais(), lido.data);
    if (recusa) return recusaDaConta(recusa);
  }
  if (!emailPodeCriarConta(lido.data.email)) return fechado();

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
    let desafioResolvido = false;
    const tentativa =
      corpo && typeof corpo === "object" ? (corpo as Record<string, unknown>).desafio : null;
    if (process.env.ABUSO_LIMITES_ATIVOS === "sim") {
      const limiteRede = Number(process.env.LIMITE_CADASTRO_REDE_HORA ?? "10");
      const limiteGeral = Number(process.env.LIMITE_CADASTRO_GERAL_HORA ?? "1000");
      let contagem: Awaited<ReturnType<typeof contarCadastro>> = "dia_mudou";
      let rede: string | null = null;
      let redeDoDesafio: string | null = null;
      for (let tentativa = 0; tentativa < 2 && contagem === "dia_mudou"; tentativa++) {
        const { dia, chave } = await obterChaveDeRede(banco.conexoes);
        rede = origemDeRede(pedido.headers, process.env.CABECALHO_DE_REDE, chave, dia);
        redeDoDesafio = rede ?? resumoDaOrigemDesconhecida(chave, dia);
        contagem = await contarCadastro(banco.conexoes, dia, rede, limiteRede, limiteGeral);
      }
      if (contagem === "dia_mudou") throw new Error("Contagem de cadastro indisponível.");
      if (contagem === "desafio") {
        const desafio = await conferirDesafio(banco.conexoes, "cadastro", redeDoDesafio, tentativa);
        if (!desafio.aceito) {
          registrar("desafio_necessario");
          return responder(429, {
            error: {
              code: "desafio_necessario",
              message: "Resolva o desafio para continuar.",
              desafio: desafio.desafio,
            },
          });
        }
        desafioResolvido = true;
      }
    }
    const protecao = await limitarSenha(
      banco.conexoes,
      pedido,
      { email: lido.data.email },
      tentativa,
      desafioResolvido,
    );
    if (protecao.situacao === "espera") {
      registrar("limite");
      return recusar(429, "limite", "Muitas tentativas. Aguarde e tente novamente.");
    }
    if (protecao.situacao === "desafio")
      return responder(429, {
        error: {
          code: "desafio_necessario",
          message: "Resolva o desafio para continuar.",
          desafio: protecao.desafio,
        },
      });
    const tentativaDeCadastro = await comPrazoDaCopia(banco, async () => {
      const vaga = await reservarCadastro(banco.conexoes, lido.data.email);
      if (!vaga) return null;
      const resultado = await cadastrar(
        {
          identidade,
          banco,
          agora: relogio.agora(),
          textos: textosAtuais(),
          ...(vaga.titularExistente && { titularExistente: vaga.titularExistente }),
          ...(vaga.titularAcesso && { titularAcesso: vaga.titularAcesso }),
        },
        lido.data,
      );
      await vaga.concluir(resultado.situacao === "entrou" ? resultado.conta : null);
      return resultado;
    });
    if (!tentativaDeCadastro) {
      await protecao.concluir(true);
      registrar("cadastro_teto");
      return recusar(
        503,
        "cadastro_teto",
        "A criação de contas atingiu o limite temporário. Tente novamente mais tarde.",
      );
    }
    const resultado = tentativaDeCadastro;
    await protecao.concluir(resultado.situacao !== "email_em_uso");
    if (resultado.situacao !== "entrou" && resultado.situacao !== "email_em_uso") {
      registrar(resultado.situacao === "texto_mudou" ? "texto_mudou" : "invalido");
      return recusaDaConta(resultado);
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
