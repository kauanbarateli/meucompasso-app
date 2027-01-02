/**
 * O que Finanças pede ao app além das consultas e dos comandos: a repetição que nasce ao abrir e a
 * prévia do extrato, que no serviço é uma rota própria.
 */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Relogio } from "@app/base/relogio";
import { diaCivilDe, type Fuso } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";

/** As consultas que leem as ocorrências: esperam a repetição estar em dia. */
const LEEM_CONTAS = new Set([
  "contasDoMes",
  "contasDoPainel",
  "detalheDaConta",
  "previsaoDoMes",
  // O aviso de conta repetida precisa da ocorrência já gerada.
  "avisosPendentes",
]);

interface Ambiente {
  ids: GeradorDeIds;
  relogio: Relogio;
  fuso: () => Fuso;
  /** A conta deste Mac. */
  titular: string;
}

export function comFinancas(porta: PortaDeDados, ambiente: Ambiente): PortaDeDados {
  const { ids, relogio, fuso, titular } = ambiente;
  let emDia = "";
  let andando = Promise.resolve();

  async function gerar() {
    const { pendente } = (await porta.consultar("repeticoesPendentes")) as { pendente: boolean };
    if (!pendente) return;
    const recibo = await porta.enviar(
      criarOperacao(
        { command: "gerarRepeticoes", entity_id: titular, observed_version: null, changes: {} },
        { ids, relogio },
      ),
    );
    if (recibo.result !== "applied") emDia = "";
  }

  /**
   * Uma vez por dia: ao abrir, e de novo se o dia virar com o app aberto. Falhando, a tela lê o que
   * já existe e a próxima consulta tenta outra vez.
   */
  function porEmDia() {
    const hoje = diaCivilDe(relogio.agora(), fuso());
    if (hoje !== emDia) {
      emDia = hoje;
      andando = andando.then(gerar).catch(() => {
        emDia = "";
      });
    }
    return andando;
  }

  void porEmDia();

  return {
    ...porta,
    async consultar(nome, parametros, opcoes) {
      if (LEEM_CONTAS.has(nome)) await porEmDia();
      return porta.consultar(nome, parametros, opcoes);
    },
    async consultarComCorpo(nome, entrada) {
      if (nome !== "extratos/previa")
        throw new FalhaDeDados("invalido", "Não foi possível fazer este pedido.");
      await porEmDia();
      const resposta = (await porta.consultar(
        "previaDeExtrato",
        entrada as Record<string, string>,
      )) as { recusa?: { code: string; message: string } };
      // Os mesmos códigos com que o serviço recusa o arquivo.
      if (resposta.recusa) throw new FalhaDeDados(resposta.recusa.code, resposta.recusa.message);
      return resposta;
    },
  };
}
