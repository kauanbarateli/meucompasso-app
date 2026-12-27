/** Cadernos e notas sem rede no Mac: o envio guardado e a leitura sobre a cópia. */
import type { PortaDeDados } from "@app/cliente/dados";
import {
  cadernos,
  catalogoLocalDeNotas,
  comAsPorSair,
  comFila,
  GUARDAR_VERSAO,
  haNotaPorSair,
  nota,
  notas,
  notasDoMotor,
  notasRecusadas,
  textoRecusado,
  versoesDaNota,
} from "@app/notas/local";
import { criarEnvioGuardado, type MotorDoEnvio, semServico } from "./envio-guardado.ts";

type Nome = "cadernos" | "notas" | "nota" | "versoesDaNota";
const LOCAIS = new Set<string>(["cadernos", "notas", "nota", "versoesDaNota"] satisfies Nome[]);

/** O recibo de quem já teve o texto guardado como outra versão. */
const GUARDADA_A_PARTE = "guardada_a_parte";

/**
 * Derivado da operação recusada: refazer a conversão depois de uma queda dá o mesmo comando, e
 * não uma segunda versão. O dígito da versão do identificador muda, e ele continua válido.
 */
function identificadorDaVersao(operacao: string) {
  const digito = operacao[14] === "8" ? "7" : "8";
  return `${operacao.slice(0, 14)}${digito}${operacao.slice(15)}`;
}
const outroDe = (id: string) =>
  `${id.slice(0, -1)}${(Number.parseInt(id.slice(-1), 16) ^ 1).toString(16)}`;

export function ligarNotasAoMotor<Porta extends PortaDeDados>(
  base: Porta,
  motor: MotorDoEnvio & { temLeituraConferida(): Promise<boolean> },
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
): PortaDeDados & { retomar(): Promise<void> } {
  const { retomar, tentarSoltar, soltar, enviar } = criarEnvioGuardado({
    base,
    motor,
    aceitaDadosLocais,
    comandos: catalogoLocalDeNotas,
    temTexto: (changes) =>
      ["content", "title", "name"].some((campo) => Object.hasOwn(changes, campo)),
    textoParado: "Há um texto desta nota esperando você em Envio deste Mac. Resolva lá primeiro.",
    emOrdem: true,
    async aoRecusar(operacao, recibo) {
      if (operacao.command !== "salvarNota" || recibo.code !== "versao_antiga") return null;
      return (await separar(operacao.entity_id)) ? { ...recibo, code: GUARDADA_A_PARTE } : null;
    },
  });

  /**
   * O texto recusado vira um comando próprio, guardado na fila antes de o recusado sair dela: o
   * texto só deixa este Mac depois do recibo do segundo (ADR 0093).
   */
  async function separar(noteId: string) {
    const visao = await motor.visao();
    const texto = textoRecusado(visao, noteId);
    if (!texto) return false;
    const id = identificadorDaVersao(texto.operacao);
    const operacao = outroDe(id);
    // Depois de uma queda no meio, a versão já está na fila e só falta soltar a nota.
    if (!visao.pendencias.some(({ operationId }) => operationId === operacao)) {
      await motor.adotar(base.conta, {
        contract: "sync/v1",
        command: GUARDAR_VERSAO,
        operation_id: operacao,
        entity_id: id,
        observed_version: null,
        after: null,
        changes: {
          note_id: { next: noteId },
          title: { next: texto.title },
          content: { next: texto.content },
        },
        created_at: texto.criadaEm,
      } as Parameters<typeof motor.adotar>[1]);
    }
    await motor.resolver(noteId, { tipo: "descartar" });
    // Já guardada, a versão sai nesta ou na próxima retomada.
    await soltar(id).catch(() => {});
    void motor.retomar();
    return true;
  }

  let separando: Promise<void> | null = null;
  /** O que a fila levou sozinha e voltou recusado. Uma que falha não segura as outras. */
  function separarAsRecusadas() {
    separando ??= (async () => {
      if (!aceitaDadosLocais()) return;
      for (const id of notasRecusadas(await motor.visao())) await separar(id).catch(() => false);
    })().finally(() => {
      separando = null;
    });
    return separando;
  }

  async function lerLocal(nome: Nome, parametros?: Record<string, string>) {
    if (!aceitaDadosLocais()) return;
    const visao = await motor.visao();
    const linhas = notasDoMotor(visao);
    const temAlgo = linhas.notas.length > 0 || linhas.cadernos.length > 0;
    // Sem cópia conferida e sem nada daqui, "nenhuma nota" enganaria.
    if (!temAlgo && !(await motor.temLeituraConferida())) return;
    if (!aceitaDadosLocais()) return;
    if (nome === "cadernos") return { valor: cadernos(linhas) };
    if (nome === "notas") return { valor: notas(linhas, parametros) };
    if (nome === "versoesDaNota") {
      const lidas = versoesDaNota(linhas, { id: parametros?.id ?? "" });
      return lidas.nota ? { valor: lidas } : undefined;
    }
    const achada = nota(linhas, { id: parametros?.id ?? "" });
    // Fora da cópia, quem sabe é o serviço.
    if (achada) return { valor: comFila(achada, visao) };
  }

  /** A resposta do serviço com o que ainda está por sair. */
  async function somar(nome: Nome, resposta: unknown, parametros?: Record<string, string>) {
    if (!aceitaDadosLocais()) return resposta;
    const visao = await motor.visao();
    if (!aceitaDadosLocais()) return resposta;
    const somada = haNotaPorSair(visao)
      ? comAsPorSair(nome, resposta, visao, parametros)
      : resposta;
    return nome === "nota" ? comFila(somada, visao) : somada;
  }

  return {
    ...base,
    async retomar() {
      await separarAsRecusadas().catch(() => {});
      await retomar();
    },
    async consultar(nome, parametros, opcoes) {
      if (!LOCAIS.has(nome) || opcoes?.somenteServico) {
        return base.consultar(nome, parametros, opcoes);
      }
      const daqui = nome as Nome;
      await tentarSoltar();
      await separarAsRecusadas().catch(() => {});
      const local = () => lerLocal(daqui, parametros).catch(() => undefined);
      if (semRede()) {
        const lida = await local();
        if (lida) return lida.valor;
      }
      try {
        const resposta = await base.consultar(nome, parametros);
        // Sem o armazém, a resposta do serviço vale sozinha.
        return await somar(daqui, resposta, parametros).catch(() => resposta);
      } catch (erro) {
        const lida = semRede() || semServico(erro) ? await local() : undefined;
        if (lida) return lida.valor;
        throw erro;
      }
    },
    enviar,
  };
}
