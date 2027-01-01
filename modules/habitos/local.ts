/** Hábitos sobre a cópia do titular, com a mesma montagem do servidor, e a fila das marcas. */
import { type Id, identificador } from "@app/base/identificadores";
import { type DiaCivil, diaCivil, diaCivilDe, type Fuso, type Instante } from "@app/base/tempo";
import type { RegistroLocal, Visao } from "@app/sync/motor";
import type { Campos, Catalogo } from "@app/sync/protocolo";
import { diaDoCampo } from "./contrato.ts";
import {
  APARENCIA_INICIAL_DO_PERSONAGEM,
  diasEm,
  type HabitoGuardado,
  ICONES,
  type IconeDoHabito,
  type LinhasDaRotina,
  type Meta,
  metaEm,
  type Parada,
} from "./dominio.ts";

/**
 * O que funciona sem internet: marcar e desfazer. Cada dia anda sozinho na fila: uma marca que o
 * serviço recusa não segura as dos outros dias.
 */
export const catalogoLocalDeHabitos: Catalogo = {
  marcarDia: { type: "habito", acao: "editar", porCampo: true },
  desmarcarDia: { type: "habito", acao: "editar", porCampo: true },
};

/**
 * O personagem também muda sem internet, cada opção por si. Catálogo à parte: a fila das marcas
 * lê o de cima como marcas de dias (ADR 0144).
 */
export const catalogoLocalDoPersonagem: Catalogo = {
  mudarPersonagemDeHabitos: { type: "personagem_de_habitos", acao: "editar", porCampo: true },
};

/** A conta que nunca salvou não tem linha na cópia: vale o padrão, na versão 1. */
export function personagemInicialDeHabitos(titular: string): RegistroLocal {
  return {
    type: "personagem_de_habitos",
    entity_id: titular,
    version: 1,
    fields: { ...APARENCIA_INICIAL_DO_PERSONAGEM },
  };
}

/** O personagem como a cópia o vê, com o que ainda está na fila por cima. */
export function personagemDeHabitos(visao: Visao, titular: string) {
  const linha = visao.registros.find(
    (registro) => registro.type === "personagem_de_habitos" && registro.entity_id === titular,
  );
  return linha ? { id: linha.entity_id, version: linha.version, ...linha.fields } : null;
}

const PRESAS = new Set(["conflito", "corrigir", "atencao", "conferir", "defeito"]);

type Pendencia = Visao["pendencias"][number];

export interface MarcaNaFila {
  operacao: string;
  id: string;
  dia: DiaCivil;
  marcado: boolean;
  /** Parou e espera a pessoa. O que está só por enviar não é presa. */
  presa: boolean;
  estado: Pendencia["estado"];
}

function marcaDe(pendencia: Pendencia): MarcaNaFila | null {
  if (!Object.hasOwn(catalogoLocalDeHabitos, pendencia.command)) return null;
  const [campo] = Object.keys(pendencia.changes);
  if (!campo) return null;
  return {
    operacao: pendencia.operationId,
    id: pendencia.entityId,
    dia: diaDoCampo(campo),
    marcado: pendencia.command === "marcarDia",
    presa: PRESAS.has(pendencia.estado),
    estado: pendencia.estado,
  };
}

/** As marcas e os desfazeres que ainda estão na fila, na ordem em que foram feitos. */
export function marcasNaFila(visao: Visao): MarcaNaFila[] {
  return visao.pendencias.flatMap((pendencia) => marcaDe(pendencia) ?? []);
}

/** Por que a marca parou, na frase da tela. `hoje` é o dia da conta. */
export function motivoDaMarcaPresa(visao: Visao, operacao: string, hoje: DiaCivil): string | null {
  const pendencia = visao.pendencias.find((outra) => outra.operationId === operacao);
  const marca = pendencia && marcaDe(pendencia);
  if (!pendencia || !marca?.presa) return null;
  if (pendencia.estado === "conferir") return "Esta mudança espera há tempo demais para sair só.";
  if (pendencia.estado !== "conflito") {
    return (
      pendencia.recibo?.message ?? pendencia.recusa?.message ?? "O serviço não aceitou esta marca."
    );
  }
  const [conflito] = pendencia.recibo?.conflicts ?? [];
  if (conflito?.current === "paused") return "Este dia está pausado e não recebe marca.";
  // Sem valor atual, o dia não existe no serviço: é o que um relógio adiantado produz.
  if (conflito && conflito.current === undefined) {
    return marca.dia > hoje
      ? "Este dia ainda não chegou na sua conta."
      : "Este dia não recebe marca.";
  }
  return pendencia.recibo?.message ?? "Este hábito mudou em outro lugar.";
}

/** Leitura já aberta na cópia do titular. O armazém entrega as linhas decifradas. */
export interface LeituraLocalDeHabitos {
  listar(): Promise<readonly HabitoGuardado[]>;
}

const diaDoFim = (campo: string) =>
  diaCivil(campo.slice(campo.indexOf("_") + 1).replaceAll("_", "-"));

function habitoDaCopia(id: string, versao: number, campos: Campos): HabitoGuardado | null {
  const { name, icon, started_on } = campos;
  if (typeof name !== "string" || typeof started_on !== "string") return null;
  const marcas: DiaCivil[] = [];
  const estudo: DiaCivil[] = [];
  const metas: Meta[] = [];
  const escolhidos = new Map<DiaCivil, number>();
  const paradas: Parada[] = [];
  for (const [campo, valor] of Object.entries(campos)) {
    if (campo.startsWith("day_")) {
      if (valor === true) marcas.push(diaDoFim(campo));
    } else if (campo.startsWith("study_")) {
      if (valor === true) estudo.push(diaDoFim(campo));
    } else if (campo.startsWith("weekdays_")) {
      if (typeof valor === "number") escolhidos.set(diaDoFim(campo), valor);
    } else if (campo.startsWith("goal_")) {
      if (typeof valor === "number") metas.push({ desde: diaDoFim(campo), vezes: valor });
    } else if (campo.startsWith("pause_") || campo.startsWith("archive_")) {
      paradas.push({
        motivo: campo.startsWith("pause_") ? "pausa" : "arquivo",
        de: diaDoFim(campo),
        ate: typeof valor === "string" ? diaCivil(valor) : null,
      });
    }
  }
  return {
    id: identificador(id),
    version: Math.max(1, versao),
    nome: name,
    icone: ICONES.includes(icon as IconeDoHabito) ? (icon as IconeDoHabito) : "target",
    inicio: diaCivil(started_on),
    metas: metas
      .map((meta) => {
        const dias = escolhidos.get(meta.desde);
        return dias ? { ...meta, escolhidos: dias } : meta;
      })
      .sort((a, b) => a.desde.localeCompare(b.desde)),
    paradas: paradas.sort((a, b) => a.de.localeCompare(b.de)),
    marcas: marcas.sort(),
    ...(estudo.length > 0 && { estudo: estudo.sort() }),
  };
}

/**
 * O que a pessoa vê: a cópia com as marcas da fila por cima. O dia de uma marca presa volta ao
 * que o serviço tem, e a tela diz à parte o que não passou.
 */
export function leituraDosHabitosDoMotor(visao: Visao): LeituraLocalDeHabitos {
  const presas = marcasNaFila(visao).filter((marca) => marca.presa);
  const habitos = visao.registros.flatMap(({ entity_id, type, version, fields }) => {
    if (type !== "habito") return [];
    const campos = { ...fields };
    for (const { id, operacao } of presas) {
      if (id !== entity_id) continue;
      const pendencia = visao.pendencias.find((outra) => outra.operationId === operacao);
      for (const campo of Object.keys(pendencia?.changes ?? {})) {
        campos[campo] = pendencia?.atual?.fields[campo] === true;
      }
    }
    return habitoDaCopia(entity_id, version, campos) ?? [];
  });
  habitos.sort((a, b) => a.id.localeCompare(b.id));
  return { listar: async () => habitos };
}

interface Agora {
  agora: Instante;
  fuso: Fuso;
}

export async function rotinaDeHabitos(
  leitura: LeituraLocalDeHabitos,
  { agora, fuso }: Agora,
): Promise<LinhasDaRotina> {
  return { hoje: diaCivilDe(agora, fuso), fuso, habitos: await leitura.listar() };
}

export async function listaDeHabitos(leitura: LeituraLocalDeHabitos) {
  const habitos = await leitura.listar();
  return {
    habitos: habitos.map(({ id, version, nome, icone }) => ({
      id,
      version,
      name: nome,
      icon: icone,
    })),
  };
}

export async function detalheDoHabito(
  leitura: LeituraLocalDeHabitos,
  { id }: { id: Id },
  { agora, fuso }: Agora,
) {
  const lido = (await leitura.listar()).find((habito) => habito.id === id);
  if (!lido) return null;
  const aberta = (motivo: Parada["motivo"]) =>
    lido.paradas.some((parada) => parada.motivo === motivo && parada.ate === null);
  return {
    id,
    version: lido.version,
    name: lido.nome,
    icon: lido.icone,
    weekly_target: metaEm(lido, diaCivilDe(agora, fuso)),
    week_days: diasEm(lido, diaCivilDe(agora, fuso)),
    paused: aberta("pausa"),
    archived: aberta("arquivo"),
  };
}
