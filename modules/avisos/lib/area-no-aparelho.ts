/**
 * Avisos gravados no aparelho, sem serviço, fila nem e-mail: as consultas e os comandos com os
 * nomes e os formatos do serviço, e a lista que o app entrega ao sistema para tocar. As regras são
 * as do domínio.
 */
import {
  type DiaCivil,
  diaCivilDe,
  type Fuso,
  fuso,
  type Instante,
  instante,
  instanteDaParede,
  paredeDe,
} from "@app/base/tempo";
import type {
  AlteracaoDaArea,
  AreaLocal,
  CamposDaArea,
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  EscritaDaArea,
  Impedimento,
  LeituraDaArea,
  Momento,
} from "@app/sync/area";
import type { RegistroLocal } from "@app/sync/motor";
import {
  adiamento,
  escolhaEditada,
  escolhaNova,
  fusoPedido,
  itemPedido,
  preferenciaEditada,
  preferenciaNova,
  semEntrada,
  vista,
} from "../contrato.ts";
import {
  type Adiamento,
  ANTECEDENCIAS,
  ANTECEDENCIAS_DE_COMPROMISSO,
  type Antecedencia,
  type AntecedenciaGravada,
  adiar,
  atrasado,
  central,
  comecoDaMarca,
  devidoEm,
  horarioDaMarca,
  jaTocou,
  marcaDoAviso,
  previaDoFuso,
} from "../dominio.ts";
import type { FonteNoAparelho, FontesNoAparelho, ItemNoAparelho } from "./fontes-no-aparelho.ts";
import { itemDoCompromisso } from "./ids-no-aparelho.ts";
import { planoDosAvisos } from "./plano-no-aparelho.ts";
import {
  type AvisoNoAparelho,
  avisoDoRegistro,
  avisosGuardados,
  type CamposDaEscolha,
  type CamposDaPreferencia,
  type CamposDoAvisoGuardado,
  escolhaDe,
  preferenciaDe,
  TIPOS,
} from "./registros-no-aparelho.ts";
import { quando, tituloDoAviso } from "./textos.ts";

/**
 * Quantas notificações a lista leva. A Apple só documenta o teto de 64 pendentes no
 * `UILocalNotification`, que é antigo e não vale para o macOS; nada diz do `UNUserNotificationCenter`.
 * Vão as mais próximas, e o app refaz a lista sempre que abre ou algo muda.
 */
export const LIMITE_DE_NOTIFICACOES = 64;
/** A ponte recusa mensagem grande: a conta se grava em lotes. */
const AVISOS_POR_LOTE = 500;

const recusa = (
  code:
    | "tipo_sem_aviso"
    | "item_indisponivel"
    | "sem_prazo"
    | "item_parado"
    | "horario_passado"
    | "ainda_nao_tocou"
    | "ja_existe",
  message: string,
): Impedimento => ({ code, message });
const SEM_AVISO = recusa("tipo_sem_aviso", "Este tipo de item não tem aviso.");
const INDISPONIVEL = recusa("item_indisponivel", "Este item não está mais disponível.");

const semRemocao = () => {
  throw new Error("Aviso não se exclui por comando.");
};

const registro = <T extends object>(
  tipo: string,
  id: string,
  versao: number,
  campos: T,
): RegistroLocal => ({
  type: tipo,
  entity_id: id,
  version: versao,
  fields: campos as unknown as RegistroLocal["fields"],
});

export function montarAreaDeAvisos(ligadas: FontesNoAparelho): AreaLocal {
  const { compromissos } = ligadas;
  const porTipo = new Map(ligadas.fontes.map((fonte) => [fonte.tipo, fonte]));

  /** Na mesma gravação da escolha ou da preferência, o aviso já fica como deve. */
  function acertar(escrita: EscritaDaArea, { agora, fuso: zona }: AlteracaoDaArea) {
    const plano = planoDosAvisos(escrita, { agora, fuso: zona }, ligadas);
    for (const linha of plano.slice(0, AVISOS_POR_LOTE)) escrita.gravar(linha);
  }

  /** Os itens dos avisos, por tipo: o nome e o prazo vêm de quem é dono. */
  function itensDos(leitura: LeituraDaArea, momento: Momento, avisos: readonly AvisoNoAparelho[]) {
    const itens = new Map<string, ItemNoAparelho>();
    for (const fonte of ligadas.fontes) {
      const ids = avisos.filter((aviso) => aviso.tipo === fonte.tipo).map((aviso) => aviso.item);
      if (!ids.length) continue;
      for (const [id, item] of fonte.ler(leitura, [...new Set(ids)], momento)) itens.set(id, item);
    }
    return itens;
  }

  /** O nome e o evento de cada compromisso avisado, pelo identificador do aviso. */
  function nomesDosCompromissos(
    leitura: LeituraDaArea,
    momento: Momento,
    avisos: readonly AvisoNoAparelho[],
  ) {
    const nomes = new Map<string, string>();
    const eventos = new Map<string, string>();
    const dela = avisos.filter((aviso) => aviso.tipo === compromissos.tipo);
    if (!dela.length) return { nomes, eventos };
    const comecos = dela.map((aviso) => comecoDaMarca(aviso.marca)).sort();
    const lidos = compromissos.entre(
      leitura,
      instante(new Date(Date.parse(comecos[0] as Instante) - 1).toISOString()),
      comecos.at(-1) as Instante,
      momento,
    );
    const porItem = new Map(
      lidos.map((lido) => [`${itemDoCompromisso(lido.chave)}|${lido.inicio}`, lido]),
    );
    for (const aviso of dela) {
      const inicio = comecoDaMarca(aviso.marca);
      const lido = porItem.get(`${aviso.item}|${inicio}`);
      if (!lido) continue;
      if (lido.proprio) eventos.set(aviso.id, lido.proprio);
      if (lido.titulo === null) nomes.set(aviso.id, "Compromisso sem título");
      else if (lido.titulo) nomes.set(aviso.id, lido.titulo);
      else {
        const [hora = "", minuto = ""] = paredeDe(inicio, momento.fuso).slice(11, 16).split(":");
        nomes.set(aviso.id, `Compromisso às ${Number(hora)}h${minuto === "00" ? "" : minuto}`);
      }
    }
    return { nomes, eventos };
  }

  function nomesDos(leitura: LeituraDaArea, momento: Momento, avisos: readonly AvisoNoAparelho[]) {
    const itens = itensDos(leitura, momento, avisos);
    const { nomes, eventos } = nomesDosCompromissos(leitura, momento, avisos);
    for (const aviso of avisos) {
      const titulo = itens.get(aviso.item)?.titulo;
      if (aviso.tipo !== compromissos.tipo && titulo != null) nomes.set(aviso.id, titulo);
    }
    return { itens, nomes, eventos };
  }

  const tiposAVista = (leitura: LeituraDaArea) =>
    new Set(
      ligadas.fontes.filter((fonte) => fonte.valoresAVista?.(leitura)).map((fonte) => fonte.tipo),
    );

  function preferencias(leitura: LeituraDaArea) {
    const linha = (tipo: string, rotulo: string) => {
      const { id, version, desligado } = preferenciaDe(leitura, tipo);
      return { tipo, rotulo, ligado: !desligado, emailLigado: false, id, version };
    };
    const { tipo, rotulo } = compromissos;
    return [
      ...ligadas.fontes.map((fonte) => linha(fonte.tipo, fonte.rotulo)),
      {
        ...linha(tipo, rotulo),
        antecedencia: preferenciaDe(leitura, tipo).antecedencia,
        atualizadoEm: null,
      },
    ];
  }

  const avisosPendentes: ConsultaLocal<object, { pendente: boolean }> = {
    entrada: semEntrada,
    carregar: (leitura, _entrada, momento) => ({
      pendente: planoDosAvisos(leitura, momento, ligadas).length > 0,
    }),
    montar: (linhas) => linhas,
  };

  const centralDeAvisos: ConsultaLocal<object, unknown> = {
    entrada: semEntrada,
    carregar(leitura, _entrada, momento) {
      const { agora } = momento;
      const lida = central(avisosGuardados(leitura), agora);
      // Aqui se marca compromisso semanas à frente para o sistema; a central mostra o que o
      // serviço mostraria, que são os próximos dois dias.
      const limite = instante(
        new Date(Date.parse(agora) + 48 * 60 * 60_000).toISOString(),
      ) as string;
      const proximos = lida.proximos.filter(
        (aviso) => aviso.tipo !== compromissos.tipo || comecoDaMarca(aviso.marca) <= limite,
      );
      const { nomes } = nomesDos(leitura, momento, [...proximos, ...lida.historico]);
      const aVista = tiposAVista(leitura);
      const linha = (aviso: AvisoNoAparelho) => ({
        id: aviso.id,
        version: aviso.version,
        tipo: aviso.tipo,
        item: aviso.item,
        titulo: nomes.get(aviso.id) ?? null,
        horario: aviso.horario,
        devido: devidoEm(aviso),
        adiado: aviso.adiadoAte !== null,
        atrasado: atrasado(aviso, agora),
        visto: aviso.vistoEm !== null,
        ...(aviso.tipo === compromissos.tipo && {
          dia: diaCivilDe(comecoDaMarca(aviso.marca), momento.fuso),
        }),
        ...(aVista.has(aviso.tipo) && { valoresAVista: true }),
      });
      return {
        agora,
        fuso: momento.fuso,
        proximos: proximos.map(linha),
        historico: lida.historico.map(linha),
        naoVistos: lida.naoVistos,
        tipos: preferencias(leitura).map(({ tipo, rotulo, ligado }) => ({ tipo, rotulo, ligado })),
      };
    },
    montar: (linhas) => linhas,
  };

  const avisoDoItem: ConsultaLocal<{ tipo: string; id: string }, unknown> = {
    entrada: itemPedido,
    carregar(leitura, { tipo, id }, momento) {
      const escolha = escolhaDe(leitura, id);
      const { desligado, antecedencia } = preferenciaDe(leitura, tipo);
      if (tipo === compromissos.tipo) {
        return {
          escolha: escolha
            ? { version: escolha.version, antecedencia: escolha.antecedencia, hora: null }
            : null,
          item: compromissos.eventoProprio(leitura, id)
            ? { temPrazo: true, temHora: true, ativo: true }
            : null,
          proximo: null,
          ligado: !desligado,
          fuso: momento.fuso,
          geral: antecedencia,
        };
      }
      const fonte = porTipo.get(tipo);
      if (!fonte) return undefined;
      const item = fonte.ler(leitura, [id], momento).get(id);
      const [proximo] = central(
        avisosGuardados(leitura).filter((aviso) => aviso.item === id),
        momento.agora,
      ).proximos;
      return {
        escolha: escolha
          ? { version: escolha.version, antecedencia: escolha.antecedencia, hora: escolha.hora }
          : null,
        item: item
          ? { temPrazo: item.prazo !== null, temHora: item.hora !== null, ativo: item.ativo }
          : null,
        proximo: proximo ? devidoEm(proximo) : null,
        ligado: !desligado,
        fuso: momento.fuso,
      };
    },
    montar: (linhas) => linhas ?? null,
  };

  const preferenciasDeAvisos: ConsultaLocal<object, unknown> = {
    entrada: semEntrada,
    carregar: (leitura, _entrada, momento) => ({
      fuso: momento.fuso,
      tipos: preferencias(leitura),
      emailDisponivel: false,
      emailConfirmado: false,
    }),
    montar: (linhas) => linhas,
  };

  const previaDosAvisos: ConsultaLocal<{ fuso: string }, unknown> = {
    entrada: fusoPedido,
    carregar(leitura, entrada, momento) {
      const novo: Fuso = fuso(entrada.fuso);
      const linhas = previaDoFuso(
        // O compromisso não muda de instante com o fuso: não entra na prévia.
        avisosGuardados(leitura).filter((aviso) => aviso.tipo !== compromissos.tipo),
        novo,
        momento.agora,
      );
      const { nomes } = nomesDos(
        leitura,
        momento,
        linhas.map(({ aviso }) => aviso),
      );
      return {
        avisos: linhas.map(({ aviso, antes, depois }) => ({
          titulo: nomes.get(aviso.id) ?? null,
          antes,
          depois,
        })),
      };
    },
    montar: (linhas) => linhas,
  };

  /** "hoje", "amanhã", "ontem" ou "5 mar", para quem lê na hora em que toca. */
  function diaLido(dia: DiaCivil, zona: Fuso, toque: Instante) {
    const meioDia = instanteDaParede(`${dia}T12:00`, zona) as Instante;
    return (quando(meioDia, zona, toque).split(" às ")[0] ?? "").toLowerCase();
  }

  /** O que a notificação diz embaixo do nome. Nunca leva valor. */
  function corpo(
    aviso: AvisoNoAparelho,
    fonte: FonteNoAparelho | undefined,
    item: ItemNoAparelho | undefined,
    zona: Fuso,
  ) {
    const toque = devidoEm(aviso);
    if (aviso.tipo === compromissos.tipo) {
      const inicio = comecoDaMarca(aviso.marca);
      const lido = quando(inicio, zona, toque);
      const verbo = inicio <= toque ? "Começou" : "Começa";
      return `${verbo} ${lido.charAt(0).toLowerCase()}${lido.slice(1)}`;
    }
    if (!item?.prazo) return "";
    const dia = diaLido(item.prazo, zona, toque);
    if (!fonte?.vencimento) return `Prazo: ${dia}${item.hora ? ` às ${item.hora}` : ""}`;
    const passou = item.prazo < diaCivilDe(toque, zona);
    const emData = /^\d/.test(dia) ? "em " : "";
    return `${passou ? "Venceu" : "Vence"} ${emData}${dia}`;
  }

  /**
   * O que o sistema deve ter marcado agora, do mais próximo em diante. Quem liga troca tudo o que
   * estava pendente por esta lista: o que saiu dela não toca, e o que já tocou não volta.
   */
  const proximasNotificacoes: ConsultaLocal<object, unknown> = {
    entrada: semEntrada,
    carregar(leitura, _entrada, momento) {
      const { agora } = momento;
      const proximos = avisosGuardados(leitura)
        .filter((aviso) => !aviso.cancelado && !jaTocou(aviso, agora))
        .sort((a, b) => devidoEm(a).localeCompare(devidoEm(b)) || a.id.localeCompare(b.id))
        .slice(0, LIMITE_DE_NOTIFICACOES);
      const { itens, nomes, eventos } = nomesDos(leitura, momento, proximos);
      const aVista = tiposAVista(leitura);
      return {
        agora,
        notificacoes: proximos.map((aviso) => ({
          id: aviso.id,
          tipo: aviso.tipo,
          item: aviso.item,
          ...(aviso.tipo === compromissos.tipo && {
            dia: diaCivilDe(comecoDaMarca(aviso.marca), momento.fuso),
          }),
          // O item do compromisso é o do aviso: para abrir o evento, vai o identificador dele.
          ...(eventos.has(aviso.id) && { evento: eventos.get(aviso.id) }),
          disparo: devidoEm(aviso),
          titulo: tituloDoAviso(nomes.get(aviso.id) ?? null, aviso.tipo, aVista.has(aviso.tipo)),
          corpo: corpo(aviso, porTipo.get(aviso.tipo), itens.get(aviso.item), momento.fuso),
        })),
      };
    },
    montar: (linhas) => linhas,
  };

  const escolha: EntidadeLocal = {
    tipo: TIPOS.escolha,
    ler(leitura, id) {
      const linha = leitura.registro(TIPOS.escolha, id);
      if (!linha) return null;
      const { item_type, lead, hour, chosen_at, changed_channel } =
        linha.fields as unknown as CamposDaEscolha;
      return {
        versao: linha.version,
        campos: { item_type, lead, hour },
        alteradoEm: chosen_at,
        canal: changed_channel,
      };
    },
    inserir(escrita, id, alteracao) {
      const { item_type, lead, hour } = alteracao.campos as unknown as CamposDaEscolha;
      const campos: CamposDaEscolha = {
        item_type,
        lead,
        hour,
        chosen_at: alteracao.agora,
        changed_channel: alteracao.canal,
      };
      escrita.gravar(registro(TIPOS.escolha, id, alteracao.versao, campos));
      acertar(escrita, alteracao);
    },
    atualizar(escrita, id, alteracao) {
      const antes = escrita.registro(TIPOS.escolha, id) as RegistroLocal;
      const { lead, hour } = alteracao.campos as Partial<CamposDaEscolha>;
      const campos: CamposDaEscolha = {
        ...(antes.fields as unknown as CamposDaEscolha),
        ...(lead !== undefined && { lead }),
        ...(hour !== undefined && { hour }),
        chosen_at: alteracao.agora,
        changed_channel: alteracao.canal,
      };
      escrita.gravar(registro(TIPOS.escolha, id, alteracao.versao, campos));
      acertar(escrita, alteracao);
    },
    remover: semRemocao,
  };

  /** Não se marca aviso para o que não dá para avisar, e a pessoa fica sabendo o motivo. */
  function impedimentoDaEscolha(
    leitura: LeituraDaArea,
    id: string,
    campos: CamposDaArea,
    momento: Momento,
  ): Impedimento | null {
    const antes = escolhaDe(leitura, id);
    const tipo = (campos.item_type as string | undefined) ?? antes?.tipo ?? "";
    const antecedencia =
      campos.lead === undefined ? antes?.antecedencia : (campos.lead as AntecedenciaGravada | null);
    if (tipo === compromissos.tipo) {
      if (!compromissos.eventoProprio(leitura, id)) return INDISPONIVEL;
      const aceita =
        !antecedencia ||
        antecedencia === "padrao" ||
        (ANTECEDENCIAS_DE_COMPROMISSO as readonly string[]).includes(antecedencia);
      return aceita ? null : SEM_AVISO;
    }
    if (antecedencia && !(ANTECEDENCIAS as readonly string[]).includes(antecedencia)) {
      return SEM_AVISO;
    }
    const fonte = porTipo.get(tipo);
    // Quem leva a hora do aviso no próprio item não recebe pedido à parte.
    if (!fonte || fonte.horaNoItem) return SEM_AVISO;
    // Tirar o aviso vale mesmo para o item que já saiu.
    if (!antecedencia) return null;
    const item = fonte.ler(leitura, [id], momento).get(id);
    if (!item) return INDISPONIVEL;
    if (!item.prazo) return recusa("sem_prazo", "Defina um prazo para marcar o aviso.");
    if (!item.ativo) return recusa("item_parado", "Este item não está em andamento.");
    const hora = campos.hour === undefined ? (antes?.hora ?? null) : (campos.hour as string | null);
    const marca = marcaDoAviso(item, {
      antecedencia: antecedencia as Antecedencia,
      hora,
      definidaEm: momento.agora,
    });
    if (marca && horarioDaMarca(marca, momento.fuso) < momento.agora) {
      return recusa("horario_passado", "Esse horário já passou. Escolha outro.");
    }
    return null;
  }

  const aviso: EntidadeLocal = {
    tipo: TIPOS.aviso,
    ler(leitura, id) {
      const linha = leitura.registro(TIPOS.aviso, id);
      if (!linha) return null;
      const guardado = linha.fields as unknown as CamposDoAvisoGuardado;
      if (guardado.canceled) return null;
      return {
        versao: linha.version,
        // O adiamento é um pedido, e não um valor guardado: o campo está sempre vazio.
        campos: { seen: guardado.seen_at !== null, snooze: null },
        alteradoEm: guardado.changed_at,
        canal: guardado.changed_channel,
      };
    },
    inserir: semRemocao,
    atualizar(escrita, id, { versao, campos, agora, fuso: zona, canal }) {
      const antes = escrita.registro(TIPOS.aviso, id) as RegistroLocal;
      const guardado = antes.fields as unknown as CamposDoAvisoGuardado;
      const { seen, snooze } = campos as { seen?: boolean; snooze?: Adiamento };
      const ate = snooze ? adiar(snooze, agora, zona) : null;
      const depois: CamposDoAvisoGuardado = {
        ...guardado,
        changed_at: agora,
        changed_channel: canal,
        // Adiar muda a mesma ocorrência: ela volta a tocar, e o horário original fica.
        ...(ate && { snoozed_until: ate, rang_at: null, seen_at: null }),
        ...(seen && { seen_at: guardado.seen_at ?? agora }),
      };
      escrita.gravar(registro(TIPOS.aviso, id, versao, depois));
    },
    remover: semRemocao,
  };

  function impedimentoDoAviso(
    leitura: LeituraDaArea,
    id: string,
    _campos: CamposDaArea,
    { agora }: Momento,
  ): Impedimento | null {
    const linha = leitura.registro(TIPOS.aviso, id);
    if (!linha || jaTocou(avisoDoRegistro(linha), agora)) return null;
    return recusa("ainda_nao_tocou", "Este aviso ainda não chegou.");
  }

  const preferencia: EntidadeLocal = {
    tipo: TIPOS.preferencia,
    ler(leitura, id) {
      const linha = leitura.registro(TIPOS.preferencia, id);
      if (!linha) return null;
      const { item_type, enabled, email_enabled, lead, changed_at, changed_channel } =
        linha.fields as unknown as CamposDaPreferencia;
      return {
        versao: linha.version,
        campos: { item_type, enabled, email_enabled, lead },
        alteradoEm: changed_at,
        canal: changed_channel,
      };
    },
    inserir(escrita, id, alteracao) {
      const { item_type, enabled, email_enabled, lead } =
        alteracao.campos as Partial<CamposDaPreferencia>;
      const campos: CamposDaPreferencia = {
        item_type: item_type as string,
        enabled: enabled as boolean,
        email_enabled: email_enabled ?? false,
        lead: lead ?? null,
        changed_at: alteracao.agora,
        changed_channel: alteracao.canal,
      };
      escrita.gravar(registro(TIPOS.preferencia, id, alteracao.versao, campos));
      acertar(escrita, alteracao);
    },
    atualizar(escrita, id, alteracao) {
      const antes = escrita.registro(TIPOS.preferencia, id) as RegistroLocal;
      const { enabled, email_enabled, lead } = alteracao.campos as Partial<CamposDaPreferencia>;
      const campos: CamposDaPreferencia = {
        ...(antes.fields as unknown as CamposDaPreferencia),
        ...(enabled !== undefined && { enabled }),
        ...(email_enabled !== undefined && { email_enabled }),
        ...(lead !== undefined && { lead }),
        changed_at: alteracao.agora,
        changed_channel: alteracao.canal,
      };
      escrita.gravar(registro(TIPOS.preferencia, id, alteracao.versao, campos));
      acertar(escrita, alteracao);
    },
    remover: semRemocao,
  };

  /** Um registro por tipo: a segunda criação, de outra tela, não vira linha dupla. */
  function impedimentoDaPreferencia(
    leitura: LeituraDaArea,
    id: string,
    campos: CamposDaArea,
  ): Impedimento | null {
    const tipo = campos.item_type as string | undefined;
    if (tipo === undefined) return null;
    if (!porTipo.has(tipo) && tipo !== compromissos.tipo) return SEM_AVISO;
    const outra = preferenciaDe(leitura, tipo).id;
    return outra && outra !== id
      ? recusa("ja_existe", "Este tipo já tem a preferência gravada. Atualize a tela.")
      : null;
  }

  const escolher = (operacao: "criar" | "editar"): ComandoLocal => ({
    operacao,
    entidade: escolha,
    campos: operacao === "criar" ? escolhaNova : escolhaEditada,
    impedimento: impedimentoDaEscolha,
  });
  const noAviso = (campos: ComandoLocal["campos"]): ComandoLocal => ({
    operacao: "editar",
    entidade: aviso,
    ...(campos && { campos }),
    impedimento: impedimentoDoAviso,
  });
  const preferir = (operacao: "criar" | "editar"): ComandoLocal => ({
    operacao,
    entidade: preferencia,
    campos: operacao === "criar" ? preferenciaNova : preferenciaEditada,
    impedimento: impedimentoDaPreferencia,
  });

  /** Grava o que falta, sem ação da pessoa: depois de uma mudança ou quando o tempo passou. */
  const conferirAvisos: ComandoLocal = {
    operacao: "esvaziar",
    entidade: aviso,
    esvaziar(escrita, momento) {
      const plano = planoDosAvisos(escrita, momento, ligadas);
      for (const linha of plano.slice(0, AVISOS_POR_LOTE)) escrita.gravar(linha);
      return plano.length > AVISOS_POR_LOTE;
    },
  };

  return {
    consultas: {
      avisosPendentes,
      centralDeAvisos,
      avisoDoItem,
      preferenciasDeAvisos,
      previaDosAvisos,
      proximasNotificacoes,
    } as AreaLocal["consultas"],
    comandos: {
      marcarAviso: escolher("criar"),
      mudarAviso: escolher("editar"),
      adiarAviso: noAviso(adiamento),
      marcarAvisoVisto: noAviso(vista),
      criarPreferenciaDeAviso: preferir("criar"),
      editarPreferenciaDeAviso: preferir("editar"),
      conferirAvisos,
    },
  };
}
