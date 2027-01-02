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

const RECUSAS: Record<string, string> = {
  no_permission: "A conexão não permite mais alterar.",
  list_changed: "A lista mudou no ClickUp. Confira os campos e os responsáveis.",
  rejected: "O que foi enviado não foi aceito. Confira o texto e os campos.",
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
      const desejado: unknown = JSON.parse(after ?? "[]");
      const delta =
        !Array.isArray(desejado) && desejado && typeof desejado === "object"
          ? (desejado as { add: string[]; rem: string[] })
          : null;
      const depois = delta
        ? [...new Set([...antes.filter((id) => !delta.rem.includes(id)), ...delta.add])]
        : (desejado as string[]);
      const troca = trocaDeResponsaveis(antes, depois, "");
      const nomes = (ids: string[]) =>
        ids.map((id) => pessoas.find((p) => p.id === id)?.nome ?? `Pessoa ${id}`).join(", ") ||
        "Ninguém";
      return [
        ...(previous !== undefined
          ? [
              {
                campo: "Responsáveis na revisão anterior",
                antes: "",
                depois: nomes(JSON.parse(previous ?? "[]") as string[]),
              },
            ]
          : []),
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

export function consequenciaDe({ status, content, reason }: Operacional) {
  if (reason === "account_disconnected") return "A conta foi desligada antes de confirmarmos.";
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
    /** Só onde há formulário para voltar, depois de uma recusa. */
    corrigir?(): void;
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
        motivo: RECUSAS[operacao.reason ?? ""],
        ...(acoes.corrigir && { aoCorrigir: acoes.corrigir }),
      };
    case "manual_review":
      return {
        tipo: "a_conferir",
        enviando: acoes.ocupado,
        aoEncerrar: acoes.encerrar,
        aoProporDeNovo:
          operacao.can_repropose && operacao.reason !== "account_disconnected"
            ? acoes.repropor
            : undefined,
        podeProporAPartirDe:
          operacao.repropose_from && operacao.reason !== "account_disconnected"
            ? `das ${paredeDe(instante(operacao.repropose_from), acoes.fuso).slice(11)}`
            : undefined,
      };
    case "done":
      // Encerrar à mão não prova que o ClickUp fez.
      return { tipo: operacao.reason === "closed_by_person" ? "encerrada" : "feita" };
    case "canceled":
      return { tipo: "cancelada" };
    case "proposed":
      // A releitura está em andamento: nada se confirma até ela terminar. Cancelar continua valendo.
      if (operacao.checking)
        return { ...proposta, enviando: true, vencida: true, motivo: "conferindo" };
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
                : operacao.reason === "no_response"
                  ? "sem_resposta"
                  : undefined,
      };
  }
}

/**
 * Escreve para leitura o que chega como texto do serviço. A desconexão apaga os nomes da proposta
 * anterior: o vazio continua vazio, sem ser interpretado.
 */
export function formatada(
  mudanca: MudancaDaConfirmacao,
  formato: (bruto: string) => string,
): MudancaDaConfirmacao {
  return {
    ...mudanca,
    depois: formato(mudanca.depois),
    ...(mudanca.anterior && { anterior: formato(mudanca.anterior) }),
  };
}

/** Um campo obrigatório como vai na proposta: o rótulo só existe nas escolhas. */
export interface CampoEnviado {
  id: string;
  value: string | number | boolean | string[];
  name?: string;
  /** Texto na escolha única; nas etiquetas, um nome por identificador de `value`, na ordem. */
  label?: string | string[];
}

/** A escolha aparece pelo rótulo que a pessoa viu, e não pelo identificador dela. */
export function resumoDosCampos(
  bruto: string,
  campos: readonly { id: string; nome: string; tipo: string }[],
  fuso: string,
) {
  return (
    (JSON.parse(bruto) as CampoEnviado[])
      .map((enviado) => {
        const campo = campos.find((item) => item.id === enviado.id);
        const rotulo = Array.isArray(enviado.label) ? enviado.label.join(", ") : enviado.label;
        let valor = rotulo ?? String(enviado.value);
        if (typeof enviado.value === "boolean") valor = enviado.value ? "Sim" : "Não";
        if (campo?.tipo === "date" && typeof enviado.value === "number")
          valor = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: fuso }).format(
            new Date(enviado.value),
          );
        if (campo?.tipo === "currency" && typeof enviado.value === "number")
          valor = new Intl.NumberFormat("pt-BR", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          }).format(enviado.value);
        return `${enviado.name ?? campo?.nome ?? enviado.id}: ${valor}`;
      })
      .join("; ") || "Nenhum"
  );
}

export function resumoDosAvisados(bruto: string) {
  const lidos = JSON.parse(bruto) as {
    responsaveis: string[] | null;
    acompanhantes: string[] | null;
    responsaveis_da_lista_conhecidos?: boolean;
  };
  const nomes = (itens: string[] | null) =>
    itens === null ? "A origem não informou os nomes" : itens.join(", ") || "Nenhum informado";
  const demais =
    lidos.responsaveis_da_lista_conhecidos === false
      ? " A origem não informou os demais responsáveis da lista."
      : "";
  return `Responsáveis: ${nomes(lidos.responsaveis)}.${demais} Acompanhantes: ${nomes(lidos.acompanhantes)}.`;
}

/** Os nomes novos, quando quem será avisado mudou depois da proposta. */
export function pessoasNovas({ content }: Operacional) {
  return (
    content?.changes.find(
      (mudanca) => mudanca.field === "avisados" && mudanca.previous !== undefined,
    )?.after ?? null
  );
}

/** Pessoas que mudaram exigem olhar de novo antes de o botão que publica valer. */
export function comPessoasMudadas(
  situacao: SituacaoDaConfirmacao,
  operacao: Operacional,
  olhadas: string | null,
): SituacaoDaConfirmacao {
  const novas = pessoasNovas(operacao);
  if (situacao.tipo !== "proposta" || !novas || operacao.checking) return situacao;
  if (operacao.reason === "version_changed" && novas !== olhadas)
    return { ...situacao, motivo: "pessoas_mudaram", vencida: true };
  // O aviso de que o item mudou na origem não vale: só os nomes mudaram, e já foram olhados.
  return situacao.motivo === "versao_mudou" ? { ...situacao, motivo: undefined } : situacao;
}
