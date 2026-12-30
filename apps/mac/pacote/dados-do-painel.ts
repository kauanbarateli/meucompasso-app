import { identificador } from "@app/base/identificadores";
import { diaCivil, fuso, type Instante, instante } from "@app/base/tempo";
import {
  type CanalDaPonte,
  canalDoApp,
  type PortaDeDadosDoMac,
  recusaDoPedido,
} from "@app/cliente/mac";
import {
  type DesenhoDoMenu,
  preferenciaDoMenuDoServico,
  respostaDaCapaDeAntes,
} from "@app/conta/contrato";
import { filtroDeTarefas, respostaTarefasDeHoje, tarefaPedida } from "@app/tarefas/contrato";
import type { TarefaDoDia } from "@app/tarefas/dominio";
import {
  detalheDaTarefa,
  listaDeTarefas,
  TarefasExcluidasPrecisamDeInternet,
  tarefasDeHoje,
  tarefasDoSeuDia,
} from "@app/tarefas/local";
import { avisoSemServico } from "@app/ui";
import { useEffect, useRef, useState } from "react";

/** Só no diagnóstico do MS-27: a ordem do que a página fez. Não vai para a construcao. */
const anotarMs27 = (nota: string) => {
  const global = globalThis as { __ms27?: string[] };
  global.__ms27 ??= [];
  if (global.__ms27.at(-1) !== nota) global.__ms27.push(nota);
};
const temMs27 = (valor: unknown) => (JSON.stringify(valor) ?? "").includes("Tarefa MS27");

const CONTRATO = "ponte-mac/v1";

const objeto = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor);
const linhaDaCopia = respostaTarefasDeHoje.shape.tarefas.element.omit({ atrasada: true });

function lerTarefa(valor: unknown): TarefaDoDia {
  const { source, ...linha } = linhaDaCopia.parse(valor);
  return {
    ...linha,
    ...(source && { source }),
    id: identificador(linha.id),
    due_on: linha.due_on ? diaCivil(linha.due_on) : null,
    due_time: linha.due_time ?? null,
    completed_at: linha.completed_at ? instante(linha.completed_at) : null,
  };
}

async function pedir(canal: CanalDaPonte, acao: string, campos = {}): Promise<unknown> {
  const pedido = { contract: CONTRATO, type: "copia", action: acao, ...campos };
  if (recusaDoPedido(pedido)) throw new Error("Pedido de cópia inválido.");
  const resposta = await canal.postMessage(pedido);
  if (!objeto(resposta) || resposta.contract !== CONTRATO || resposta.ok !== true) {
    throw new Error("A cópia do Mac não está disponível.");
  }
  return resposta.data;
}

async function lerCopia(canal: CanalDaPonte) {
  const tarefas: TarefaDoDia[] = [];
  let id: string | undefined;
  let hora: Instante | undefined;
  let pagina = 0;
  for (let pedidos = 0; pedidos < 1_000; pedidos++) {
    const resposta = await pedir(canal, "ler", id ? { leitura: id, pagina } : {});
    if (
      !objeto(resposta) ||
      typeof resposta.leitura !== "string" ||
      typeof resposta.hora !== "string" ||
      typeof resposta.fuso !== "string" ||
      !Array.isArray(resposta.tarefas)
    ) {
      throw new Error("O formato da cópia mudou.");
    }
    const dataDaCopia = instante(resposta.hora);
    if (id !== undefined && (id !== resposta.leitura || hora !== dataDaCopia)) {
      throw new Error("A cópia mudou durante a leitura.");
    }
    id = resposta.leitura;
    hora = dataDaCopia;
    tarefas.push(...resposta.tarefas.map(lerTarefa));
    if (resposta.proxima == null) return { tarefas, hora, fuso: fuso(resposta.fuso) };
    if (
      typeof resposta.proxima !== "number" ||
      !Number.isSafeInteger(resposta.proxima) ||
      resposta.proxima <= pagina
    ) {
      throw new Error("A página da cópia não avançou.");
    }
    pagina = resposta.proxima;
  }
  throw new Error("A cópia não coube nesta leitura.");
}

export async function guardarCapaNativa(
  canal: CanalDaPonte,
  image_id: string,
  transfer_id: string,
  version: number,
  focus_x: number,
  focus_y: number,
): Promise<void> {
  const resultado = await pedir(canal, "capaGuardar", {
    image_id,
    transfer_id,
    version,
    focus_x,
    focus_y,
  });
  if (resultado !== null) throw new Error("Não foi possível guardar a miniatura da capa.");
}

export async function lerCapaDaCopia(canal: CanalDaPonte, conta: string) {
  const dado = await pedir(canal, "capaLer");
  if (
    !objeto(dado) ||
    dado.account !== conta ||
    typeof dado.image_id !== "string" ||
    typeof dado.type !== "string" ||
    !["image/jpeg", "image/png"].includes(dado.type) ||
    typeof dado.bytes !== "string" ||
    dado.bytes.length > 682_668 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(dado.bytes)
  )
    throw new Error("A miniatura não está disponível.");
  // A miniatura diz só a imagem que apareceu; a escolha vem do registro deste Mac (ADR 0143).
  const resposta = respostaDaCapaDeAntes.parse({
    id: conta,
    version: dado.version,
    cover: { image_id: dado.image_id, focus_x: dado.focus_x, focus_y: dado.focus_y },
  });
  return { resposta, imagem: `data:${dado.type};base64,${dado.bytes}` };
}

/** As áreas desativadas como o serviço disse por último; o app as guarda cifradas na cópia. */
export async function lerAreasDaCopia(canal: CanalDaPonte): Promise<string[]> {
  const dado = await pedir(canal, "areasLer");
  if (!objeto(dado) || !Array.isArray(dado.desativadas))
    throw new Error("A lista de áreas não está disponível.");
  return dado.desativadas.filter((modulo): modulo is string => typeof modulo === "string");
}

/** O menu que a tela mostrou por último, para desenhar antes de o serviço responder (ADR 0142). */
export async function lerMenuDaCopia(canal: CanalDaPonte): Promise<DesenhoDoMenu | null> {
  const lido = preferenciaDoMenuDoServico.safeParse(await pedir(canal, "menuLer"));
  return lido.success ? lido.data : null;
}

export async function guardarMenuNaCopia(canal: CanalDaPonte, menu: DesenhoDoMenu): Promise<void> {
  const { format, menu_shortcuts, collapsed_groups, summaries } = menu;
  await pedir(canal, "menuGuardar", {
    preferencia: { format, menu_shortcuts, collapsed_groups, summaries },
  });
}

const CONSULTAS_LOCAIS = new Set([
  "tarefasDeHoje",
  "tarefasDoSeuDia",
  "listaDeTarefas",
  "detalheDaTarefa",
]);

/** A API nativa vem primeiro. Só o aviso explícito de falta de rede permite pedir dados à cópia. */
export function canalComCopia(
  canal: CanalDaPonte,
  agora: () => Date,
  podeLerCopia: () => boolean = () => true,
): CanalDaPonte {
  const respostasLocais = new WeakMap<object, { codigo: string; mensagem: string }>();
  let emCurso: ReturnType<typeof lerCopia> | undefined;
  let contaAtual: string | null = null;
  return {
    falhaOriginal: (resposta) => (objeto(resposta) ? respostasLocais.get(resposta) : undefined),
    preservarSemInternet: (pedido) =>
      (objeto(pedido) && pedido.type === "consultar" && pedido.name === "agendaDoSeuDia") ||
      canal.preservarSemInternet?.(pedido) === true,
    async postMessage(pedido, opcoes) {
      // O sinal de quem deixou de olhar segue até a ponte.
      const ms27 = objeto(pedido) && pedido.type === "consultar" && pedido.name === "tarefasDeHoje";
      if (ms27) anotarMs27("C?");
      const resposta = await canal.postMessage(pedido, opcoes);
      if (ms27 && objeto(resposta))
        anotarMs27(
          resposta.ok === true
            ? `Csrv${temMs27(resposta.data) ? "+" : "-"}`
            : `Cerr:${objeto(resposta.error) ? String(resposta.error.code) : "?"}`,
        );
      if (objeto(pedido) && pedido.type === "conta") {
        contaAtual =
          objeto(resposta) && resposta.ok === true && typeof resposta.account === "string"
            ? resposta.account
            : null;
      }
      if (opcoes?.somenteServico) return resposta;
      if (
        objeto(pedido) &&
        pedido.type === "consultar" &&
        pedido.name === "capaDoPainel" &&
        objeto(resposta) &&
        resposta.contract === CONTRATO &&
        resposta.ok === false &&
        objeto(resposta.error) &&
        resposta.error.code === "sem_internet" &&
        contaAtual &&
        podeLerCopia()
      ) {
        try {
          const conta = contaAtual;
          const capa = await lerCapaDaCopia(canal, conta);
          if (!podeLerCopia() || contaAtual !== conta) return resposta;
          const local = { contract: CONTRATO, ok: true, data: capa.resposta };
          respostasLocais.set(local, {
            codigo: "sem_internet",
            mensagem: avisoSemServico("Sem internet."),
          });
          return local;
        } catch {
          return resposta;
        }
      }
      if (
        !objeto(pedido) ||
        pedido.type !== "consultar" ||
        typeof pedido.name !== "string" ||
        !CONSULTAS_LOCAIS.has(pedido.name) ||
        !objeto(resposta) ||
        resposta.contract !== CONTRATO ||
        resposta.ok !== false ||
        !objeto(resposta.error) ||
        resposta.error.code !== "sem_internet" ||
        !podeLerCopia()
      )
        return resposta;

      try {
        emCurso ??= lerCopia(canal).finally(() => {
          emCurso = undefined;
        });
        const copia = await emCurso;
        const leitura = {
          listar: async () => copia.tarefas,
          procurar: async (id: string) => copia.tarefas.find((tarefa) => tarefa.id === id) ?? null,
        };
        const data = await (pedido.name === "tarefasDeHoje"
          ? tarefasDeHoje(leitura, { agora: instante(agora().toISOString()), fuso: copia.fuso })
          : pedido.name === "tarefasDoSeuDia"
            ? tarefasDoSeuDia(leitura, { agora: instante(agora().toISOString()), fuso: copia.fuso })
            : pedido.name === "listaDeTarefas"
              ? listaDeTarefas(leitura, filtroDeTarefas.parse(pedido.params ?? {}))
              : detalheDaTarefa(leitura, {
                  id: identificador(tarefaPedida.parse(pedido.params).id),
                }));
        if (!podeLerCopia()) return resposta;
        if (ms27) anotarMs27(`Ccop${temMs27(data) ? "+" : "-"}`);
        const local = { contract: CONTRATO, ok: true, data };
        respostasLocais.set(local, {
          codigo: "sem_internet",
          mensagem:
            typeof resposta.error.message === "string"
              ? resposta.error.message
              : avisoSemServico("Sem internet."),
        });
        return local;
      } catch (erro) {
        if (erro instanceof TarefasExcluidasPrecisamDeInternet) {
          return {
            contract: CONTRATO,
            ok: false,
            error: { code: "sem_internet", message: erro.message },
          };
        }
        return resposta;
      }
    },
  };
}

export type SituacaoDaCopia =
  | { situacao: "ao_vivo" }
  | { situacao: "carregando"; aviso?: "copia_perdida" | "nova_copia" }
  | { situacao: "dados_de"; hora: Instante; fuso?: string }
  | { situacao: "chave_bloqueada" }
  | { situacao: "sem_espaco" }
  | { situacao: "precisa_decisao"; pendencias: number | null; recusada?: boolean };

function lerSituacao(valor: unknown): SituacaoDaCopia {
  if (!objeto(valor)) return { situacao: "ao_vivo" };
  switch (valor.situacao) {
    case "sem_espaco":
    case "chave_bloqueada":
      return { situacao: valor.situacao };
    case "carregando":
      return {
        situacao: "carregando",
        ...((valor.aviso === "copia_perdida" || valor.aviso === "nova_copia") && {
          aviso: valor.aviso,
        }),
      };
    case "dados_de":
      if (typeof valor.hora === "string")
        return {
          situacao: "dados_de",
          hora: instante(valor.hora),
          ...(typeof valor.fuso === "string" && { fuso: fuso(valor.fuso) }),
        };
      break;
    case "precisa_decisao":
      if (
        valor.pendencias === null ||
        (typeof valor.pendencias === "number" &&
          Number.isSafeInteger(valor.pendencias) &&
          valor.pendencias >= 0)
      ) {
        return {
          situacao: "precisa_decisao",
          pendencias: valor.pendencias,
          ...(valor.recusada === true && { recusada: true }),
        };
      }
      break;
  }
  return { situacao: "ao_vivo" };
}

/** A consulta de sessão só chega ao serviço. A cópia pode estar indisponível por outro motivo. */
export function sondarVoltaDaRede(consultar: () => Promise<unknown>, revalidar: () => void) {
  let parada = false;
  let espera = 2_000;
  let relogio = setTimeout(conferir, espera);

  async function conferir() {
    try {
      await consultar();
    } catch {
      if (!parada) {
        espera = Math.min(espera * 2, 30_000);
        relogio = setTimeout(conferir, espera);
      }
      return;
    }
    if (!parada) revalidar();
  }

  return () => {
    parada = true;
    clearTimeout(relogio);
  };
}

export function useSituacaoDaCopia(dados: PortaDeDadosDoMac | undefined, semRede: boolean) {
  const faltaReler = useRef(false);
  useEffect(() => {
    if (!dados) return;
    const reler = () => {
      faltaReler.current = false;
      window.dispatchEvent(new Event("focus"));
    };
    if (semRede) {
      faltaReler.current = true;
      return sondarVoltaDaRede(() => dados.consultar("minhaConta"), reler);
    }
    // Outra resposta chegou antes da sonda: o que falhou ainda precisa ser lido de novo.
    if (!faltaReler.current) return;
    const relogio = setTimeout(reler, 2_000);
    return () => clearTimeout(relogio);
  }, [dados, semRede]);
  const [situacao, guardar] = useState<SituacaoDaCopia>({ situacao: "ao_vivo" });
  useEffect(() => {
    if (!dados) return;
    let montado = true;
    let relogio: ReturnType<typeof setTimeout>;
    const conferir = async () => {
      try {
        const lida = lerSituacao(await dados.situacaoDaCopia());
        // A pergunta repete a cada segundo: resposta igual não redesenha a casca.
        if (montado) {
          guardar((antes) => (JSON.stringify(antes) === JSON.stringify(lida) ? antes : lida));
        }
      } catch {
        // A casca ainda pode mostrar o aviso da rede, mesmo sem resposta sobre a cópia.
      }
      if (montado) relogio = setTimeout(conferir, 1_000);
    };
    void conferir();
    return () => {
      montado = false;
      clearTimeout(relogio);
    };
  }, [dados]);
  return situacao;
}

export async function recuperarCopia() {
  await pedir(canalDoApp(), "recuperar");
  window.dispatchEvent(new Event("focus"));
}
