import type { RegrasPessoaisNaTela } from "@app/assistente/contrato";
import type { Operacao } from "@app/cliente/dados";
import type { SugestoesDaReuniao } from "@app/reunioes/contrato";

/** Serviço sintético do roteiro: registra o pedido e devolve estados escolhidos pela prova. */
export interface SugestoesDeProva {
  resposta: SugestoesDaReuniao;
  encontradas: SugestoesDaReuniao["items"];
  falharProximaProcura: boolean;
  operacoes: Operacao[];
  regras?: RegrasPessoaisNaTela;
}

export function aplicarSugestaoDeProva(prova: SugestoesDeProva, operacao: Operacao): number | null {
  if (
    ![
      "procurarTarefasNaReuniao",
      "aceitarSugestao",
      "recusarSugestao",
      "criarTarefaDaFala",
      "desfazerItemDaRegra",
    ].includes(operacao.command)
  )
    return null;
  prova.operacoes.push(structuredClone(operacao));
  const resposta = prova.resposta;
  if (operacao.command === "desfazerItemDaRegra") {
    const itemDaRegra = prova.regras?.rules
      .flatMap((regra) => regra.runs.flatMap((execucao) => execucao.items))
      .find((item) => item.id === operacao.entity_id);
    const sugestao = prova.encontradas.find((item) => item.tarefa === itemDaRegra?.record_id);
    if (!itemDaRegra || !sugestao) return null;
    itemDaRegra.status = "desfeita";
    resposta.cadastradas = resposta.cadastradas.filter((item) => item.tarefa !== sugestao.tarefa);
    resposta.items.push({ ...sugestao, situacao: "desfeita", version: 2 });
    return ++itemDaRegra.version;
  }
  if (operacao.command === "procurarTarefasNaReuniao") {
    resposta.version = (resposta.version ?? 0) + 1;
    resposta.status = prova.falharProximaProcura ? "falhou" : "pronto";
    if (
      !prova.falharProximaProcura &&
      resposta.items.length === 0 &&
      resposta.cadastradas.length === 0
    )
      resposta.items = structuredClone(prova.encontradas);
    prova.falharProximaProcura = false;
    return resposta.version;
  }
  if (operacao.command === "criarTarefaDaFala") return 1;
  const item = resposta.items.find((um) => um.tarefa === operacao.entity_id);
  if (!item) return null;
  resposta.items = resposta.items.filter((um) => um.tarefa !== item.tarefa);
  if (operacao.command === "aceitarSugestao") {
    resposta.cadastradas.push({
      tarefa: item.tarefa,
      titulo: String(operacao.changes.title?.next ?? item.titulo),
      fala: item.fala,
      mudou: false,
    });
  }
  return item.version + 1;
}
