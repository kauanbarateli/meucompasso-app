/** A proposta só nasce pela operação confirmada; o texto anterior nunca é persistido. */
import type { Id } from "@app/base/identificadores";
import { agendasGoogleParaCriacao, eventoGoogleParaAlteracao } from "@app/conexoes/servidor";
import { Recusa } from "@app/servidor/api";
import {
  type Campos,
  type ComandoComImpedimento,
  consultaDeFora,
  type Ler,
} from "@app/servidor/modulo";
import type { Operacoes } from "@app/servidor/operacoes";
import { z } from "zod";

const pedido = z.strictObject({
  evento: z.uuid(),
  alcance: z.enum(["este", "todos"]),
  original: z.string().max(64).optional(),
});
const mudanca = z.strictObject({
  field: z.enum(["title", "start", "end", "all_day", "location", "description"]),
  before: z.string().max(50_000).nullable(),
  after: z.string().max(50_000).nullable(),
});
const proposta = z.strictObject({
  evento: z.uuid(),
  etag: z.string().min(1).max(200),
  selo: z.string().min(1).max(4096),
  avisar: z.boolean(),
  alcance: z.enum(["este", "todos"]),
  acao: z.enum(["alterar", "excluir"]).optional(),
  original: z.string().max(64).nullable().optional(),
  changes: z.array(mudanca).min(1).max(6),
});

export interface PortasDaAgendaExterna {
  escritaDisponivel: boolean;
  operacoes: Pick<Operacoes, "propor" | "emAberto" | "proporSemCampo">;
  lerEvento(
    ler: Ler,
    evento: string,
    alcance: "este" | "todos",
    original?: string,
    gravar?: Ler,
  ): Promise<unknown>;
  verificarLeitura(
    token: string,
    esperado: {
      titular: string;
      conexao: string;
      idLocal: string;
      calendario: string;
      alcance: "este" | "todos";
      original: string | null;
      etag: string;
      agora: string;
    },
  ): { evento: string } | null;
  resumirDescricao(titular: string, conexao: string, alvo: string, texto: string): string;
}

export function consultaDaAgendaExterna(portas?: PortasDaAgendaExterna) {
  return consultaDeFora({
    soNoAplicativo: true,
    capacidadeDoAplicativo: "agenda.detalhes",
    entrada: pedido,
    async deFora(ler, entrada, contar, gravar) {
      if (!portas?.escritaDisponivel) return null;
      const resultado = await portas.lerEvento(
        ler,
        entrada.evento,
        entrada.alcance,
        entrada.original,
        gravar,
      );
      contar(resultado ? 1 : 0);
      return resultado;
    },
  });
}

export function comandoDePropostaDaAgenda(portas?: PortasDaAgendaExterna): ComandoComImpedimento {
  async function montar(
    contexto: Parameters<NonNullable<ComandoComImpedimento["impedimento"]>>[0],
    campos: Campos,
  ) {
    const entrada = proposta.parse(campos);
    const local = await eventoGoogleParaAlteracao(contexto, entrada.evento as Id);
    if (!portas?.escritaDisponivel || !local?.podeEscrever)
      return {
        impedimento: { code: "sem_permissao", message: "Autorize a alteração na conta Google." },
      };
    if (!local.agendaPropria)
      return { impedimento: { code: "sem_permissao", message: "Esta agenda é de outra pessoa." } };
    if (!local.organiza && !local.convidadosPodemMudar)
      return { impedimento: { code: "sem_permissao", message: "Só quem organiza pode mudar." } };
    const leitura = portas.verificarLeitura(entrada.selo, {
      titular: contexto.titular,
      conexao: local.conexao,
      idLocal: entrada.evento,
      calendario: local.calendarioExterno,
      alcance: entrada.alcance,
      original: entrada.original ?? null,
      etag: entrada.etag,
      agora: contexto.agora,
    });
    if (!leitura)
      return { impedimento: { code: "invalido", message: "Confira o evento antes de salvar." } };
    const evento = leitura.evento;
    const alvo = JSON.stringify({
      calendario: local.calendarioExterno,
      evento,
      conexao: local.conexao,
      id_local: entrada.evento,
      alcance: entrada.alcance,
      original: entrada.original ?? null,
      avisar: entrada.avisar,
    });
    if (new Set(entrada.changes.map((item) => item.field)).size !== entrada.changes.length)
      return { impedimento: { code: "invalido", message: "Cada campo aparece uma vez." } };
    if (
      entrada.acao === "excluir" &&
      (entrada.changes.length !== 1 ||
        entrada.changes[0]?.field !== "title" ||
        entrada.changes[0]?.after !== null)
    )
      return { impedimento: { code: "invalido", message: "Confira o evento antes de excluir." } };
    const descricao = entrada.changes.find((item) => item.field === "description");
    if (
      descricao &&
      (!descricao.before ||
        !/^hmac:[A-Za-z0-9_-]{43}$/.test(descricao.before) ||
        descricao.after === null)
    )
      return { impedimento: { code: "invalido", message: "Confira a descrição antes de salvar." } };
    const diaInteiro = entrada.changes.find((item) => item.field === "all_day");
    if (
      diaInteiro &&
      diaInteiro.before !== diaInteiro.after &&
      (!entrada.changes.some((item) => item.field === "start" && item.before !== item.after) ||
        !entrada.changes.some((item) => item.field === "end" && item.before !== item.after))
    )
      return {
        impedimento: { code: "invalido", message: "Informe início e fim para mudar dia inteiro." },
      };
    const ativas = portas;
    const mudancas = entrada.changes.filter((item) => {
      if (item.field === "description") {
        if (!item.before || item.after === null) return false;
        return (
          ativas.resumirDescricao(contexto.titular, local.conexao, alvo, item.after) !== item.before
        );
      }
      return item.before !== item.after;
    });
    if (!mudancas.length)
      return { impedimento: { code: "invalido", message: "Nada foi alterado." } };
    const abertas = [
      ...(await portas.operacoes.emAberto(contexto, "agenda.editar")),
      ...(await portas.operacoes.emAberto(contexto, "agenda.excluir")),
    ];
    if (
      abertas.some((item) => {
        if (item.situacao === "proposed") return false;
        try {
          const anterior = JSON.parse(item.alvo) as {
            calendario?: unknown;
            evento?: unknown;
            conexao?: unknown;
          };
          return (
            anterior.conexao === local.conexao &&
            anterior.calendario === local.calendarioExterno &&
            anterior.evento === evento
          );
        } catch {
          return false;
        }
      })
    )
      return {
        impedimento: { code: "indisponivel", message: "Já existe uma alteração em andamento." },
      };
    return { local, alvo, mudancas, entrada };
  }
  return {
    operacao: "criar",
    soNoAplicativo: true,
    capacidadeDoAplicativo: "agenda.detalhes",
    campos: proposta,
    sigilosos: ["changes"],
    async impedimento(contexto, _id, campos) {
      const lido = await montar(contexto, campos);
      return "impedimento" in lido ? lido.impedimento : null;
    },
    entidade: {
      tipo: "alteracaoAgendaGoogle",
      async ler() {
        return null;
      },
      async inserir(contexto, id, { campos }) {
        const lido = await montar(contexto, campos);
        if (!portas || "impedimento" in lido) throw new Error("Proposta indisponível.");
        await portas.operacoes.propor(contexto, {
          id,
          tipo: lido.entrada.acao === "excluir" ? "agenda.excluir" : "agenda.editar",
          provedor: "google_agenda",
          conta: lido.local.conexao,
          conteudo: {
            service: "Google",
            title: lido.local.titulo,
            action: lido.entrada.acao === "excluir" ? "Excluir evento" : "Confirmar alteração",
            account: lido.local.conta,
            target: lido.alvo,
            destination: lido.local.nomeDoCalendario,
            changes: lido.mudancas,
            consequence: lido.entrada.avisar
              ? "Os convidados do evento serão avisados."
              : "Os convidados não serão avisados.",
            undoable: lido.entrada.acao !== "excluir",
            observed_version: lido.entrada.etag,
          },
        });
      },
      async atualizar() {
        throw new Error("A proposta não é editada.");
      },
      async remover() {
        throw new Error("A proposta não é excluída.");
      },
    },
  };
}

const criacao = z.strictObject({
  calendario: z.uuid(),
  evento_google: z.string().regex(/^[a-v0-9]{5,1024}$/),
  avisar: z.boolean(),
  changes: z.array(mudanca).min(3).max(5),
});

export function consultaDeAgendasGoogle(portas?: PortasDaAgendaExterna) {
  return {
    soNoAplicativo: true as const,
    capacidadeDoAplicativo: "agenda.detalhes",
    entrada: z.strictObject({}),
    async carregar(contexto: import("@app/servidor/modulo").Contexto) {
      if (!portas?.escritaDisponivel) return [];
      const abertas = await portas.operacoes.emAberto(contexto, "agenda.criar");
      return (await agendasGoogleParaCriacao(contexto)).map(({ externo, ...visivel }) => {
        const pendente = abertas.find((item) => {
          try {
            const alvo = JSON.parse(item.alvo) as { conexao?: unknown; calendario?: unknown };
            return alvo.conexao === visivel.conexao && alvo.calendario === externo;
          } catch {
            return false;
          }
        });
        return {
          ...visivel,
          operacao: pendente ? { id: pendente.id, situacao: pendente.situacao } : null,
        };
      });
    },
    montar: (
      linhas: (Omit<Awaited<ReturnType<typeof agendasGoogleParaCriacao>>[number], "externo"> & {
        operacao: { id: string; situacao: string } | null;
      })[],
    ) => linhas,
  };
}

export function comandoDeCriacaoDaAgenda(portas?: PortasDaAgendaExterna): ComandoComImpedimento {
  async function montar(
    contexto: Parameters<NonNullable<ComandoComImpedimento["impedimento"]>>[0],
    campos: Campos,
  ) {
    const entrada = criacao.parse(campos);
    const calendario = (await agendasGoogleParaCriacao(contexto)).find(
      (item) => item.id === entrada.calendario,
    );
    if (!portas?.escritaDisponivel || !calendario?.podeEscrever)
      return {
        impedimento: { code: "sem_permissao", message: "Autorize a escrita em sua agenda." },
      };
    const camposPermitidos = new Set(["title", "start", "end", "location", "description"]);
    if (
      entrada.changes.some((item) => !camposPermitidos.has(item.field) || item.before !== null) ||
      new Set(entrada.changes.map((item) => item.field)).size !== entrada.changes.length ||
      ["title", "start", "end"].some(
        (campo) => !entrada.changes.find((item) => item.field === campo)?.after,
      )
    )
      return { impedimento: { code: "invalido", message: "Confira título, início e fim." } };
    const inicio = entrada.changes.find((item) => item.field === "start")?.after;
    const fim = entrada.changes.find((item) => item.field === "end")?.after;
    const horarioValido = (valor: string) =>
      (/^\d{4}-\d{2}-\d{2}$/.test(valor) &&
        Number.isFinite(Date.parse(valor)) &&
        new Date(valor).toISOString().slice(0, 10) === valor) ||
      (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(
        valor,
      ) &&
        Number.isFinite(Date.parse(valor)));
    if (
      !inicio ||
      !fim ||
      !horarioValido(inicio) ||
      !horarioValido(fim) ||
      (inicio.length === 10) !== (fim.length === 10) ||
      Date.parse(inicio) >= Date.parse(fim)
    )
      return { impedimento: { code: "invalido", message: "Confira início e fim do evento." } };
    const alvo = JSON.stringify({
      calendario: calendario.externo,
      evento: entrada.evento_google,
      conexao: calendario.conexao,
      avisar: entrada.avisar,
    });
    const abertas = await portas.operacoes.emAberto(contexto, "agenda.criar");
    if (
      abertas.some((item) => {
        try {
          const anterior = JSON.parse(item.alvo) as {
            calendario?: unknown;
            evento?: unknown;
            conexao?: unknown;
          };
          return (
            anterior.conexao === calendario.conexao &&
            anterior.calendario === calendario.externo &&
            anterior.evento === entrada.evento_google
          );
        } catch {
          return false;
        }
      })
    )
      return {
        impedimento: { code: "indisponivel", message: "Esta criação já está em andamento." },
      };
    return { entrada, calendario, alvo };
  }
  return {
    operacao: "criar",
    soNoAplicativo: true,
    capacidadeDoAplicativo: "agenda.detalhes",
    campos: criacao,
    sigilosos: ["changes"],
    async impedimento(contexto, _id, campos) {
      const lido = await montar(contexto, campos);
      return "impedimento" in lido ? lido.impedimento : null;
    },
    entidade: {
      tipo: "criacaoAgendaGoogle",
      async ler() {
        return null;
      },
      async inserir(contexto, id, { campos }) {
        const lido = await montar(contexto, campos);
        if (!portas || "impedimento" in lido) throw new Error("Proposta indisponível.");
        await portas.operacoes.propor(contexto, {
          id,
          tipo: "agenda.criar",
          provedor: "google_agenda",
          conta: lido.calendario.conexao,
          conteudo: {
            service: "Google",
            title:
              lido.entrada.changes.find((item) => item.field === "title")?.after ?? "Novo evento",
            action: "Criar evento",
            account: lido.calendario.conta,
            target: lido.alvo,
            destination: lido.calendario.calendario,
            changes: lido.entrada.changes,
            consequence: lido.entrada.avisar
              ? "Os convidados do evento serão avisados."
              : "Os convidados não serão avisados.",
            undoable: true,
            observed_version: null,
          },
        });
      },
      async atualizar() {
        throw new Error("A proposta não é editada.");
      },
      async remover() {
        throw new Error("A proposta não é excluída.");
      },
    },
  };
}

/** A operação pode ser retomada mesmo se a origem estiver muda. */
export function consultaDePendenciasDaAgenda(portas?: PortasDaAgendaExterna) {
  return {
    soNoAplicativo: true as const,
    capacidadeDoAplicativo: "agenda.detalhes",
    entrada: pedido,
    async carregar(
      contexto: import("@app/servidor/modulo").Contexto,
      entrada: z.infer<typeof pedido>,
    ) {
      const local = await eventoGoogleParaAlteracao(contexto, entrada.evento as Id);
      if (!portas || !local?.agendaPropria) return null;
      const abertas = [
        ...(await portas.operacoes.emAberto(contexto, "agenda.editar")),
        ...(await portas.operacoes.emAberto(contexto, "agenda.excluir")),
      ];
      const achada = abertas.find((item) => {
        try {
          const alvo = JSON.parse(item.alvo) as {
            conexao?: unknown;
            id_local?: unknown;
            alcance?: unknown;
            original?: unknown;
          };
          return (
            alvo.conexao === local.conexao &&
            alvo.id_local === entrada.evento &&
            alvo.alcance === entrada.alcance &&
            alvo.original === (entrada.original ?? null)
          );
        } catch {
          return false;
        }
      });
      return achada ? { id: achada.id, situacao: achada.situacao } : null;
    },
    montar: (linha: { id: Id; situacao: string } | null) => linha,
  };
}

/** A retirada é uma escolha da pessoa e volta à etapa de confirmação, nunca ao envio. */
export function comandoDePropostaSemDescricao(
  portas?: PortasDaAgendaExterna,
): ComandoComImpedimento {
  const campos = z.strictObject({ original: z.uuid(), versao: z.number().int().positive() });
  return {
    operacao: "criar",
    soNoAplicativo: true,
    capacidadeDoAplicativo: "agenda.detalhes",
    campos,
    async impedimento() {
      return portas ? null : { code: "indisponivel", message: "Operação indisponível." };
    },
    entidade: {
      tipo: "alteracaoAgendaSemDescricao",
      async ler() {
        return null;
      },
      async inserir(contexto, id, alteracao) {
        const entrada = campos.parse(alteracao.campos);
        const feita =
          portas &&
          (await portas.operacoes.proporSemCampo(contexto, {
            original: entrada.original as Id,
            versao: entrada.versao,
            nova: id,
            tipo: "agenda.editar",
            campo: "description",
            canal: alteracao.canal,
          }));
        if (!feita) throw new Recusa("invalido");
      },
      async atualizar() {
        throw new Error("A proposta não é editada.");
      },
      async remover() {
        throw new Error("A proposta não é excluída.");
      },
    },
  };
}
