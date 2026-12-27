/** O que a janela de confirmação mostra em cada situação da operação (ADR 0109). */
import { type Fuso, instante, paredeDe } from "@app/base/tempo";
import type { MudancaDaConfirmacao, SituacaoDaConfirmacao } from "@app/ui/confirmacao";
import type { respostaDaOperacao } from "../contrato.ts";
import { trocaDeResponsaveis } from "../dominio.ts";

export type Operacional = ReturnType<typeof respostaDaOperacao.parse>;

const CAMPOS: Record<string, string> = {
  situacao: "Situação",
  prazo: "Prazo",
  descricao: "Descrição",
};

/** O prazo chega como o ClickUp o escreve, em milissegundos; a pessoa o lê no fuso dela. */
function mostrar(campo: string, valor: string | null, fuso: Fuso) {
  if (valor === null) return "";
  if (campo !== "prazo") return valor;
  const parede = paredeDe(instante(new Date(Number(valor)).toISOString()), fuso);
  const [dia = "", hora = ""] = parede.split("T");
  return `${dia.split("-").reverse().join("/")} ${hora}`;
}

export function mudancasDe(
  conteudo: NonNullable<Operacional["content"]>,
  fuso: Fuso,
  pessoas: readonly { id: string; nome: string }[] = [],
): MudancaDaConfirmacao[] {
  return conteudo.changes.flatMap(({ field, before, after, previous }) => {
    if (field === "responsaveis") {
      const antes = JSON.parse(before ?? "[]") as string[];
      const depois = JSON.parse(after ?? "[]") as string[];
      const troca = trocaDeResponsaveis(antes, depois, "");
      const nomes = (ids: string[]) =>
        ids
          .map((id) => pessoas.find((p) => p.id === id)?.nome ?? "Pessoa indisponível")
          .join(", ") || "Ninguém";
      return [
        { campo: "Sai", antes: "", depois: nomes(troca.saem) },
        { campo: "Entra", antes: "", depois: nomes(troca.entram) },
        { campo: "Fica", antes: "", depois: nomes(troca.ficam) },
      ];
    }
    return [
      {
        campo: CAMPOS[field] ?? field,
        antes: mostrar(field, before, fuso),
        depois: mostrar(field, after, fuso),
        ...(previous !== undefined && { anterior: mostrar(field, previous, fuso) }),
      },
    ];
  });
}

export function consequenciaDe({ status, content }: Operacional) {
  if (status === "confirmed" || status === "executing") {
    return "Pendente: esperando o ClickUp confirmar.";
  }
  // A origem mudou e ficou como a pessoa queria: ela vê isso antes de decidir.
  if (content?.changes.every((mudanca) => mudanca.before === mudanca.after)) {
    return "A tarefa já está assim no ClickUp: nada será enviado.";
  }
  return content?.consequence;
}

export function situacaoDe(
  operacao: Operacional,
  acoes: {
    ocupado: boolean;
    fuso: Fuso;
    confirmar(): void;
    cancelar(): void;
    conferirDeNovo(): void;
    encerrar(): void;
    repropor(): void;
  },
): SituacaoDaConfirmacao {
  const proposta = {
    tipo: "proposta" as const,
    verbo: operacao.content?.action ?? "Salvar no ClickUp",
    aoConfirmar: acoes.confirmar,
    aoCancelar: acoes.cancelar,
    aoConferirDeNovo: acoes.conferirDeNovo,
  };
  switch (operacao.status) {
    case "confirmed":
    case "executing":
      // Pendente: nada a decidir até o ClickUp responder.
      return { ...proposta, enviando: true, aoCancelar: () => {} };
    case "uncertain":
      return { tipo: "incerta", conferindo: operacao.checking };
    case "refused":
      return {
        tipo: "recusada",
        motivo:
          operacao.reason === "no_permission" ? "A conexão não permite mais alterar." : undefined,
      };
    case "manual_review":
      return {
        tipo: "a_conferir",
        enviando: acoes.ocupado,
        aoEncerrar: acoes.encerrar,
        aoProporDeNovo: operacao.can_repropose ? acoes.repropor : undefined,
        podeProporAPartirDe: operacao.repropose_from
          ? `das ${paredeDe(instante(operacao.repropose_from), acoes.fuso).slice(11)}`
          : undefined,
      };
    case "done":
    case "canceled":
      return { tipo: "feita" };
    case "proposed":
      return {
        ...proposta,
        enviando: acoes.ocupado,
        vencida: operacao.expired,
        motivo:
          operacao.reason === "version_changed"
            ? "versao_mudou"
            : operacao.reason === "not_applied"
              ? "nao_feita"
              : operacao.reason === "rate_limited"
                ? "esperar"
                : undefined,
      };
  }
}
