import { identificador } from "@app/base/identificadores";
import { cadastroPorDisputa } from "@app/conta/contrato";
import { aceitar, validarSenhaDaConta } from "@app/conta/servidor";
import { recusarPorVersao } from "@app/servidor/api";
import { textosAtuais } from "../legal/textos.ts";
import { cadastroAberto, cadastroPausado } from "./cadastro.ts";
import { lerCorpo, temCorpoJson } from "./corpo-json.ts";
import { responder } from "./entrada.ts";
import { montagem, VERSOES_MINIMAS } from "./montagem.ts";

const recusa = () =>
  responder(400, {
    error: {
      code: "link_invalido",
      message: "Não foi possível continuar com este link. Peça outro.",
    },
  });

export async function comecarOutraConta(pedido: Request) {
  const antigo = recusarPorVersao(pedido, VERSOES_MINIMAS);
  if (antigo) return antigo;
  if (cadastroPausado())
    return responder(503, {
      error: {
        code: "cadastro_pausado",
        message: "A criação de contas está temporariamente pausada.",
      },
    });
  if (!cadastroAberto())
    return responder(404, {
      error: { code: "nao_encontrado", message: "Registro não encontrado." },
    });
  const inicio = performance.now();
  try {
    const servico = montagem();
    if (pedido.headers.get("origin") !== servico.origem || !temCorpoJson(pedido)) return recusa();
    const lido = cadastroPorDisputa.safeParse(await lerCorpo(pedido));
    if (!lido.success) return recusa();
    const textos = textosAtuais();
    if (
      Object.keys(textos).some((documento) => lido.data.aceite[documento] !== textos[documento]) ||
      Object.entries(lido.data.aceite).some(([documento, versao]) => textos[documento] !== versao)
    )
      return recusa();
    const agora = servico.relogio.agora();
    const resultado = await servico.identidade.disputa.comecarOutra(
      { token: lido.data.token, nome: lido.data.nome, senha: lido.data.senha, agora },
      (email) => validarSenhaDaConta(lido.data.senha, email),
    );
    if (resultado.situacao === "senha_recusada")
      return responder(400, { error: { code: "senha_recusada", message: resultado.motivo } });
    if (resultado.situacao !== "criada") return recusa();
    const conta = identificador(resultado.titular);
    await aceitar(servico.banco, conta, textos, { fuso: lido.data.fuso, agora });
    const headers = new Headers();
    headers.append("set-cookie", resultado.cookie);
    return responder(200, { data: { conta } }, headers);
  } catch {
    console.error(
      JSON.stringify({
        evento: "disputa",
        codigo: "indisponivel",
        duracao_ms: Math.round(performance.now() - inicio),
        contagem: 1,
      }),
    );
    return responder(503, {
      error: {
        code: "indisponivel",
        message:
          "Não foi possível concluir. Tente entrar com o endereço e a senha que escolheu; se não conseguir, tente o cadastro com os mesmos dados.",
      },
    });
  }
}
