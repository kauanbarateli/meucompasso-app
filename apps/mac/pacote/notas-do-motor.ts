/** Cadernos e notas sem rede no Mac: o envio guardado e a leitura sobre a cópia. */
import { FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import { cadernoDeCursoPorSair, comCadernosDeCursosPendentes } from "@app/estudos/local";
import type { AvisoDeVersaoGuardada } from "@app/notas/contrato";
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
  recusaPorMudanca,
  textoRecusado,
  versoesDaNota,
  versoesRecusadas,
} from "@app/notas/local";
import type { Comando } from "@app/sync/protocolo";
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
/**
 * O identificador de um comando refeito. Muda outro dígito: refeito sobre um já derivado, o da
 * versão voltaria a ser o da operação de origem, que o serviço já conhece.
 */
const refeito = (id: string) =>
  `${id.slice(0, 9)}${((Number.parseInt(id[9] as string, 16) + 1) % 16).toString(16)}${id.slice(10)}`;
const outroDe = (id: string) =>
  `${id.slice(0, -1)}${(Number.parseInt(id.slice(-1), 16) ^ 1).toString(16)}`;

export function ligarNotasAoMotor<Porta extends PortaDeDados>(
  base: Porta,
  motor: MotorDoEnvio & { temLeituraConferida(): Promise<boolean> },
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
): PortaDeDados & AvisoDeVersaoGuardada & { retomar(): Promise<void> } {
  /** Quem está com cada nota aberta, para saber em que versão o texto dele ficou. */
  const abertas = new Map<
    string,
    Parameters<NonNullable<AvisoDeVersaoGuardada["aoGuardarVersao"]>>[1]
  >();
  const { retomar, tentarSoltar, soltar, enviar } = criarEnvioGuardado({
    base,
    motor,
    aceitaDadosLocais,
    comandos: catalogoLocalDeNotas,
    temTexto: (changes) =>
      ["content", "title", "name"].some((campo) => Object.hasOwn(changes, campo)),
    textoParado: "Há um texto desta nota esperando você em Envio deste Mac. Resolva lá primeiro.",
    emOrdem: true,
    espera: (p, visao) => cadernoDeCursoPorSair(visao, p.changes.notebook_id?.next),
    async aoRecusar(operacao, recibo) {
      if (operacao.command !== "salvarNota" || !recusaPorMudanca(recibo.code)) return null;
      return (await separar(operacao.entity_id)) ? { ...recibo, code: GUARDADA_A_PARTE } : null;
    },
  });

  /**
   * O segundo comando na fila, com identificadores derivados da operação recusada. Depois de uma
   * queda no meio, ele já está lá.
   */
  async function guardarNaFila(
    nota: string,
    id: string,
    texto: { title: string; content: string; criadaEm: string },
  ) {
    const operacao = outroDe(id);
    const { pendencias } = await motor.visao();
    if (!pendencias.some(({ operationId }) => operationId === operacao)) {
      await motor.adotar(base.conta, {
        contract: "sync/v1",
        command: GUARDAR_VERSAO,
        operation_id: operacao,
        entity_id: id,
        observed_version: null,
        after: null,
        changes: {
          note_id: { next: nota },
          title: { next: texto.title },
          content: { next: texto.content },
        },
        created_at: texto.criadaEm,
      } as Parameters<typeof motor.adotar>[1]);
    }
    return id;
  }

  /** A versão sai nesta ou na próxima retomada, e a nota aberta fica sabendo onde escrever. */
  async function entregar(
    nota: string,
    versao: string,
    { title, content }: { title: string; content: string },
  ) {
    await soltar(versao).catch(() => {});
    abertas.get(nota)?.(versao, { title, content });
    void motor.retomar();
  }

  /**
   * O texto recusado vira um comando próprio, guardado na fila antes de o recusado sair dela: o
   * texto só deixa este Mac depois do recibo do segundo (ADR 0093). Mover e arquivar que estavam
   * na mesma fila saem depois, sobre a nota como está; não entrando, aparecem em Envio deste Mac.
   */
  async function separar(noteId: string) {
    const texto = textoRecusado(await motor.visao(), noteId);
    if (!texto) return false;
    const versao = await guardarNaFila(noteId, identificadorDaVersao(texto.operacao), texto);
    await motor.resolver(noteId, { tipo: "descartar" });
    let anterior: string | null = null;
    for (const organizacao of texto.organizacoes) {
      const operacao = refeito(organizacao.operationId);
      await motor.adotar(base.conta, {
        contract: "sync/v1",
        command: "organizarNota",
        operation_id: operacao,
        entity_id: noteId,
        observed_version: Math.max(1, texto.versaoNaCopia ?? 1),
        after: anterior,
        changes: organizacao.changes,
        created_at: organizacao.criadaEm,
      } as Parameters<typeof motor.adotar>[1]);
      anterior = operacao;
    }
    if (anterior) await soltar(noteId).catch(() => {});
    await entregar(noteId, versao, texto);
    return true;
  }

  /** A outra versão em que se gravava já tinha sido escolhida: o texto ganha uma nova. */
  async function guardarDeNovo(recusada: ReturnType<typeof versoesRecusadas>[number]) {
    const versao = await guardarNaFila(recusada.nota, refeito(recusada.operacao), recusada);
    await motor.resolver(recusada.versao, { tipo: "descartar" });
    await entregar(recusada.nota, versao, recusada);
  }

  let separando: Promise<void> | null = null;
  /** O que a fila levou sozinha e voltou recusado. Uma que falha não segura as outras. */
  function separarAsRecusadas() {
    separando ??= (async () => {
      if (!aceitaDadosLocais()) return;
      for (const id of notasRecusadas(await motor.visao())) await separar(id).catch(() => false);
      for (const recusada of versoesRecusadas(await motor.visao())) {
        await guardarDeNovo(recusada).catch(() => {});
      }
    })().finally(() => {
      separando = null;
    });
    return separando;
  }

  async function lerLocal(nome: Nome, parametros?: Record<string, string>) {
    if (!aceitaDadosLocais()) return;
    const visao = await motor.visao();
    const linhas = notasDoMotor(comCadernosDeCursosPendentes(visao));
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
    let somada = haNotaPorSair(visao) ? comAsPorSair(nome, resposta, visao, parametros) : resposta;
    if (nome === "cadernos") {
      const lidos = somada as ReturnType<typeof cadernos>;
      const conhecidos = new Set(lidos.items.map((item) => item.id));
      const locais = cadernos(notasDoMotor(comCadernosDeCursosPendentes(visao)));
      somada = {
        ...lidos,
        items: [...lidos.items, ...locais.items.filter((item) => !conhecidos.has(item.id))],
      };
    }
    return nome === "nota" ? comFila(somada, visao) : somada;
  }

  return {
    ...base,
    aoGuardarVersao(nota, avisar) {
      abertas.set(nota, avisar);
    },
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
    async enviar(operacao) {
      if (aceitaDadosLocais() && catalogoLocalDeNotas[operacao.command]) {
        const visao = await motor.visao().catch(() => null);
        if (visao && cadernoDeCursoPorSair(visao, operacao.changes.notebook_id?.next)) {
          await motor.adotar(base.conta, operacao as Comando);
          void motor.retomar();
          throw new FalhaGuardadaNaFila(operacao.entity_id);
        }
      }
      return enviar(operacao);
    },
  };
}
