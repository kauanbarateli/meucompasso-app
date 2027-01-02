/**
 * O armazém do Mac em memória: revisão, tudo ou nada, o que a ponte aceita numa mensagem e as
 * falhas que o disco pode dar. Guarda texto, como o banco: nada volta por referência.
 */
import { recusaDoPedido } from "../../cliente/mac.ts";
import type { AlteracaoDoArmazem, PortaDoArmazem } from "../armazem.ts";

/**
 * `antes` não chega a começar, `no_meio` cai com parte das mudanças feitas e `sem_resposta`
 * grava e a confirmação se perde.
 */
export type FalhaDoDisco = "antes" | "no_meio" | "sem_resposta";

const revisaoDe = (numero: number) =>
  `00000000-0000-4000-8000-${numero.toString(16).padStart(12, "0")}`;

function aplicar(linhas: Map<string, string>, mudanca: AlteracaoDoArmazem) {
  if (mudanca.tipo === "gravar") linhas.set(mudanca.id, JSON.stringify(mudanca.valor));
  else if (mudanca.tipo === "apagar") linhas.delete(mudanca.id);
  else {
    const carga = [...linhas].filter(([id]) => id.startsWith("carga."));
    for (const id of [...linhas.keys()]) {
      if (id.startsWith("carga.")) linhas.delete(id);
      else if (mudanca.tipo === "publicar_carga" && id.startsWith("copia.")) linhas.delete(id);
    }
    if (mudanca.tipo === "publicar_carga")
      for (const [id, valor] of carga) linhas.set(id.replace("carga.", "copia."), valor);
  }
}

export function armazemDoMac(iniciais: Iterable<readonly [string, unknown]> = []) {
  let disco = new Map([...iniciais].map(([id, valor]) => [id, JSON.stringify(valor)] as const));
  let revisao = 1;
  let proxima: FalhaDoDisco | null = null;
  let leituraFalha = false;
  const gravacoes: AlteracaoDoArmazem[][] = [];

  const porta: PortaDoArmazem = {
    async carregar() {
      if (leituraFalha) throw new Error("disco indisponível");
      return {
        revisao: revisaoDe(revisao),
        linhas: [...disco].map(([id, valor]) => ({ id, valor: JSON.parse(valor) })),
      };
    },
    async gravar(esperada, mudancas) {
      const falha = proxima;
      proxima = null;
      if (falha === "antes") throw new Error("disco indisponível");
      const recusa = recusaDoPedido({
        contract: "ponte-mac/v1",
        type: "copia",
        action: "motorGravar",
        revisao: esperada,
        mudancas,
      });
      if (recusa) throw new Error(`a ponte recusaria: ${recusa}`);
      if (esperada !== revisaoDe(revisao)) throw new Error("revisão antiga");
      const rascunho = new Map(disco);
      for (const [indice, mudanca] of mudancas.entries()) {
        // Como na transação do banco: quem cai no meio não publica nada.
        if (falha === "no_meio" && indice === mudancas.length - 1) throw new Error("caiu no meio");
        aplicar(rascunho, mudanca);
      }
      disco = rascunho;
      revisao += 1;
      gravacoes.push([...mudancas]);
      if (falha === "sem_resposta") throw new Error("sem resposta");
      return revisaoDe(revisao);
    },
  };

  return {
    porta,
    /** Só as gravações que ficaram no disco. */
    gravacoes,
    falharNaProximaGravacao(falha: FalhaDoDisco) {
      proxima = falha;
    },
    falharAoLer(ligado: boolean) {
      leituraFalha = ligado;
    },
    /** O que está no disco agora, para comparar antes e depois. */
    conteudo: () => [...disco].sort(([a], [b]) => (a < b ? -1 : 1)),
  };
}
