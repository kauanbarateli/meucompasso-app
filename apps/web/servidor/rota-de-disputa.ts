import { identificador } from "@app/base/identificadores";
import { cadastroPorDisputa } from "@app/conta/contrato";
import { aceitar, validarSenhaDaConta } from "@app/conta/servidor";
import { recusarPorVersao } from "@app/servidor/api";
import { comPrazoDaCopia } from "@app/servidor/banco";
import { textosAtuais } from "../legal/textos.ts";
import { cadastroAberto, cadastroPausado } from "./cadastro.ts";
import { lerCorpo, temCorpoJson } from "./corpo-json.ts";
import { responder } from "./entrada.ts";
import { montagem, VERSOES_MINIMAS } from "./montagem.ts";
import { reservarCadastro } from "./teto-de-cadastro.ts";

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
  // Com `CADASTRO_SO_PARA`, este caminho fica fechado: ele depende de um link por e-mail.
  if (!cadastroAberto() || process.env.CADASTRO_SO_PARA)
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
    return await comPrazoDaCopia(servico.banco, async () => {
      const vaga = await reservarCadastro(servico.banco.conexoes);
      if (!vaga)
        return responder(503, {
          error: {
            code: "cadastro_teto",
            message: "A criação de contas atingiu o limite temporário. Tente novamente mais tarde.",
          },
        });
      const agora = servico.relogio.agora();
      const resultado = await servico.identidade.disputa.comecarOutra(
        { token: lido.data.token, nome: lido.data.nome, senha: lido.data.senha, agora },
        (email) => validarSenhaDaConta(lido.data.senha, email),
      );
      if (resultado.situacao !== "criada") {
        await vaga.concluir(null);
        if (resultado.situacao === "senha_recusada")
          return responder(400, { error: { code: "senha_recusada", message: resultado.motivo } });
        return recusa();
      }
      const conta = identificador(resultado.titular);
      await aceitar(servico.banco, conta, textos, { fuso: lido.data.fuso, agora });
      await vaga.concluir(conta);
      const headers = new Headers();
      headers.append("set-cookie", resultado.cookie);
      return responder(200, { data: { conta } }, headers);
    });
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
