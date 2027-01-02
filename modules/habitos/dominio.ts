/** Regras puras de hábitos: a semana, a meta que vale nela, a sequência e o que a rotina mostra. */
import type { ComandoDeTeclado } from "@app/base/comandos";
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, type Fuso, somarDias } from "@app/base/tempo";

/** A primeira é a de quem acabou de criar. As outras se escolhem na edição. */
export const ICONES = ["target", "steps", "book", "graduation", "sprout", "flame"] as const;
export type IconeDoHabito = (typeof ICONES)[number];

/**
 * O personagem da pessoa. Os códigos são fixos: estão gravados no banco e nos aparelhos. O tom é só
 * a cor da pele do desenho, sem nome de raça ou origem, e nada se conclui dele (ADR 0144).
 */
export const CORTES = ["ondas", "cachos", "curto", "longo"] as const;
export const CORES_DE_CABELO = ["preto", "castanho", "ruivo", "prata"] as const;
export const OCULOS = ["sem", "redondos", "retos"] as const;
export const TONS = ["tom_1", "tom_2", "tom_3", "tom_4"] as const;
export const CAMISETAS = ["preta", "anil", "terracota", "verde"] as const;

export interface AparenciaDoPersonagem {
  haircut: (typeof CORTES)[number];
  hair_color: (typeof CORES_DE_CABELO)[number];
  glasses: (typeof OCULOS)[number];
  tone: (typeof TONS)[number];
  shirt: (typeof CAMISETAS)[number];
  /** "Mostrar personagem e postais". Desligada, esconde, e não apaga nada. */
  visible: boolean;
}

/** O que vale para quem nunca salvou: nada disso fica gravado até a pessoa salvar. */
export const APARENCIA_INICIAL_DO_PERSONAGEM: Readonly<AparenciaDoPersonagem> = {
  haircut: "ondas",
  hair_color: "preto",
  glasses: "redondos",
  tone: "tom_1",
  shirt: "preta",
  visible: true,
};

/** A meta vale da segunda `desde` em diante, até a próxima. */
export interface Meta {
  desde: DiaCivil;
  vezes: number;
  /**
   * Os dias combinados, um bit por dia: segunda é 1, domingo é 64. Zero ou ausente é "vezes por
   * semana". Só valem quando são exatamente `vezes` dias (ADR 0146).
   */
  escolhidos?: number | undefined;
}

/** Os sete bits de `escolhidos` ligados. */
export const TODOS_OS_DIAS = 127;

/** `posicao` é o dia da semana: 0 é a segunda. */
export const temODia = (escolhidos: number, posicao: number) => (escolhidos & (1 << posicao)) !== 0;

export function quantosDias(escolhidos: number): number {
  return Array.from({ length: 7 }, (_, posicao) => posicao).filter((posicao) =>
    temODia(escolhidos, posicao),
  ).length;
}

/** Parado de `de` até a véspera de `ate`. Sem `ate`, segue parado. Arquivar para do mesmo jeito. */
export interface Parada {
  motivo: "pausa" | "arquivo";
  de: DiaCivil;
  ate: DiaCivil | null;
}

export interface Habito {
  /** O dia em que foi criado, no fuso da conta. */
  inicio: DiaCivil;
  metas: readonly Meta[];
  paradas: readonly Parada[];
  marcas: ReadonlySet<DiaCivil>;
}

/** `antes`: anterior à semana em que o hábito nasceu. */
export type Situacao = "marcado" | "livre" | "pausado" | "futuro" | "antes";

/** De onde veio o dia marcado: a marca à mão, o estudo ou os dois. */
export type OrigemDoDia = "manual" | "estudo" | "ambos";

export interface Dia {
  dia: DiaCivil;
  situacao: Situacao;
  /** Só no dia marcado. */
  origem?: OrigemDoDia;
  /** Fora dos dias escolhidos: pode ser marcado, e não conta para a meta nem contra ela. */
  fora?: true;
}

export type Resultado =
  | "cumprida"
  | "em_andamento"
  | "nao_cumprida"
  | "pausada"
  /** Semana anterior à da estreia: nela nada conta. */
  | "por_comecar";

export interface Semana {
  /** A segunda-feira que a identifica. */
  segunda: DiaCivil;
  meta: number;
  /** As marcas que contam para a meta: com dias escolhidos, só as feitas neles. */
  feitas: number;
  /** O que passou da meta, ou foi marcado fora dos dias escolhidos. */
  extras: number;
  resultado: Resultado;
  dias: Dia[];
}

export interface Sequencia {
  primeiraSemana: boolean;
  /** Semanas seguidas com a meta cumprida. */
  semanas: number;
}

export function diaDaSemana(dia: DiaCivil): number {
  const [ano = 0, mes = 0, diaDoMes = 0] = dia.split("-").map(Number);
  // Dia civil não tem fuso: a conta em UTC só descobre o dia da semana. 0 é a segunda.
  return (new Date(Date.UTC(ano, mes - 1, diaDoMes)).getUTCDay() + 6) % 7;
}

/** Segunda é o primeiro dia da semana, para todas as contas. */
export function segundaDaSemana(dia: DiaCivil): DiaCivil {
  return somarDias(dia, -diaDaSemana(dia));
}

export function diasDaSemana(segunda: DiaCivil): DiaCivil[] {
  return Array.from({ length: 7 }, (_, posicao) => somarDias(segunda, posicao));
}

const parado = (habito: Habito, dia: DiaCivil) =>
  habito.paradas.some(({ de, ate }) => dia >= de && (ate === null || dia < ate));

export const paradoPor = (habito: Pick<Habito, "paradas">, motivo: Parada["motivo"]) =>
  habito.paradas.some((parada) => parada.motivo === motivo && parada.ate === null);

/** A marca feita continua valendo, mesmo que o hábito pare depois, no mesmo dia. */
export function situacaoDoDia(habito: Habito, dia: DiaCivil, hoje: DiaCivil): Situacao {
  if (habito.marcas.has(dia)) return "marcado";
  if (dia > hoje) return "futuro";
  // Enquanto a estreia não chega no fuso da conta, nenhum dia recebe marca, nem os da semana dela.
  if (hoje < habito.inicio || dia < segundaDaSemana(habito.inicio)) return "antes";
  return parado(habito, dia) ? "pausado" : "livre";
}

/**
 * A semana que vale para o hábito num dia: a do próprio dia, e nunca uma anterior à da estreia.
 * A conta pode mudar de fuso e voltar à véspera de ter criado o hábito.
 */
export function semanaAplicavel(inicio: DiaCivil, dia: DiaCivil): DiaCivil {
  // Os dois são textos "AAAA-MM-DD", que se comparam na ordem do calendário.
  return segundaDaSemana(dia < inicio ? inicio : dia);
}

/** A meta em vigor num dia. Antes da estreia, é a dela. */
export function metaEm({ inicio, metas }: Pick<Habito, "inicio" | "metas">, dia: DiaCivil): number {
  return metaDaSemana(metas, semanaAplicavel(inicio, dia)).vezes;
}

/** Os dias escolhidos em vigor num dia. Zero é "vezes por semana". */
export function diasEm({ inicio, metas }: Pick<Habito, "inicio" | "metas">, dia: DiaCivil): number {
  return metaDaSemana(metas, semanaAplicavel(inicio, dia)).escolhidos;
}

function metaDaSemana(metas: readonly Meta[], segunda: DiaCivil) {
  let vigente: Meta | undefined;
  for (const meta of metas) {
    if (meta.desde <= segunda && (!vigente || meta.desde > vigente.desde)) vigente = meta;
  }
  const vezes = vigente?.vezes ?? 0;
  const escolhidos = vigente?.escolhidos ?? 0;
  // A versão que não conhece os dias muda só o número: os dias antigos deixam de valer.
  return { vezes, escolhidos: quantosDias(escolhidos) === vezes ? escolhidos : 0 };
}

/**
 * A pausa nunca tira a meta já cumprida e nunca deixa a semana virar falha: com um dia parado e a
 * meta por cumprir, a semana é pausada. Só enquanto ela corre com o hábito de volta, segue aberta.
 */
export function montarSemana(habito: Habito, segunda: DiaCivil, hoje: DiaCivil): Semana {
  const datas = diasDaSemana(segunda);
  if (semanaAplicavel(habito.inicio, segunda) !== segunda) {
    const dias = datas.map((dia) => ({ dia, situacao: "antes" as const }));
    return { segunda, meta: 0, feitas: 0, extras: 0, resultado: "por_comecar", dias };
  }
  const { vezes: meta, escolhidos } = metaDaSemana(habito.metas, segunda);
  const combinado = (posicao: number) => !escolhidos || temODia(escolhidos, posicao);
  const dias = datas.map((dia, posicao): Dia => {
    const lido = { dia, situacao: situacaoDoDia(habito, dia, hoje) };
    return combinado(posicao) ? lido : { ...lido, fora: true };
  });
  const marcadas = datas.filter((dia) => habito.marcas.has(dia)).length;
  const feitas = datas.filter(
    (dia, posicao) => combinado(posicao) && habito.marcas.has(dia),
  ).length;
  const extras = escolhidos ? marcadas - feitas : Math.max(0, marcadas - meta);
  const corre = somarDias(segunda, 6) >= hoje;
  const resultado: Resultado =
    feitas >= meta
      ? "cumprida"
      : corre && !parado(habito, hoje)
        ? "em_andamento"
        : datas.some((dia) => parado(habito, dia))
          ? "pausada"
          : corre
            ? "em_andamento"
            : "nao_cumprida";
  return { segunda, meta, feitas, extras, resultado, dias };
}

/** A semana que corre só soma quando cumpre; a pausada não soma nem quebra. */
export function sequencia(habito: Habito, hoje: DiaCivil): Sequencia {
  const primeira = segundaDaSemana(habito.inicio);
  const atual = segundaDaSemana(hoje);
  let semanas = 0;
  for (let segunda = atual; segunda >= primeira; segunda = somarDias(segunda, -7)) {
    const { resultado } = montarSemana(habito, segunda, hoje);
    if (resultado === "cumprida") semanas++;
    else if (resultado === "nao_cumprida") break;
  }
  return { primeiraSemana: atual === primeira, semanas };
}

export const SEMANAS_DO_POSTAL = 4;

/**
 * O dia em que o hábito fechou quatro semanas seguidas pela primeira vez: a marca que completou a
 * meta da quarta. Sai do histórico e não se guarda. Corrigir um dia o corrige, e quebrar a sequência
 * depois não o tira. A semana pausada não soma nem quebra.
 */
export function diaDoPostal(habito: Habito, hoje: DiaCivil): DiaCivil | null {
  // A volta de fuso pode deixar a última marca num dia que aqui ainda não chegou: ela conta.
  const ultima = [...habito.marcas].reduce((maior, dia) => (dia > maior ? dia : maior), hoje);
  const fim = segundaDaSemana(ultima);
  let seguidas = 0;
  const primeira = segundaDaSemana(habito.inicio);
  for (let segunda = primeira; segunda <= fim; segunda = somarDias(segunda, 7)) {
    const { resultado, meta, dias } = montarSemana(habito, segunda, hoje);
    if (resultado === "nao_cumprida") seguidas = 0;
    else if (resultado === "cumprida" && ++seguidas === SEMANAS_DO_POSTAL) {
      const contam = dias.filter(({ situacao, fora }) => situacao === "marcado" && !fora);
      return contam[meta - 1]?.dia ?? null;
    }
  }
  return null;
}

export interface HabitoGuardado extends Omit<Habito, "marcas"> {
  id: Id;
  version: number;
  nome: string;
  icone: IconeDoHabito;
  /** Só as marcas feitas à mão: é sobre elas que marcar e desfazer agem. */
  marcas: readonly DiaCivil[];
  /** Os dias que o estudo contou, à parte (ADR 0133). */
  estudo?: readonly DiaCivil[];
}

/** O dia do hábito é a união das duas origens, uma vez por dia. */
export function origemDoDia(
  manual: ReadonlySet<DiaCivil>,
  estudo: ReadonlySet<DiaCivil>,
  dia: DiaCivil,
): OrigemDoDia | undefined {
  if (manual.has(dia)) return estudo.has(dia) ? "ambos" : "manual";
  return estudo.has(dia) ? "estudo" : undefined;
}

/** O que este aparelho gravou num dia, com a versão do hábito que o serviço respondeu. */
export interface DiaConfirmado {
  id: string;
  dia: DiaCivil;
  marcado: boolean;
  versao: number;
}

/**
 * Os dias que este aparelho gravou e que outro mudou depois. Vale a última ação que o serviço
 * recebeu, e isto só avisa. A leitura que não passou da versão confirmada é atrasada e não conta.
 */
export function mudadosEmOutroLugar(
  confirmados: Iterable<DiaConfirmado>,
  habitos: readonly Pick<HabitoGuardado, "id" | "version" | "marcas">[],
): DiaConfirmado[] {
  return [...confirmados].filter(({ id, dia, marcado, versao }) => {
    const habito = habitos.find((outro) => outro.id === id);
    return (
      habito !== undefined && habito.version > versao && habito.marcas.includes(dia) !== marcado
    );
  });
}

export interface LinhasDaRotina {
  /** O dia da conta no momento em que as linhas foram lidas. */
  hoje: DiaCivil;
  fuso: Fuso;
  habitos: readonly HabitoGuardado[];
}

export interface HabitoNaRotina {
  id: Id;
  version: number;
  nome: string;
  icone: IconeDoHabito;
  pausado: boolean;
  /** O dia da estreia, enquanto ele não chega no fuso da conta. */
  comecaEm: DiaCivil | null;
  meta: number;
  /** Os dias escolhidos que valem hoje, um bit por dia. Zero é "vezes por semana". */
  escolhidos: number;
  feitas: number;
  extras: number;
  resultado: Resultado;
  dias: Dia[];
  sequencia: Sequencia;
}

/** Um por hábito, o arquivado também. */
export interface Postal {
  habito: Id;
  nome: string;
  icone: IconeDoHabito;
  dia: DiaCivil;
}

export interface Rotina {
  hoje: DiaCivil;
  fuso: Fuso;
  segunda: DiaCivil;
  habitos: HabitoNaRotina[];
  arquivados: Pick<HabitoNaRotina, "id" | "version" | "nome" | "icone">[];
  /** Do mais antigo para o mais novo. */
  postais: Postal[];
  marcadosHoje: number;
  /** Os de hoje: o parado, e o que não tem hoje entre os dias dele, só entram se marcados. */
  habitosHoje: number;
  /** A semana corrente, sem as pausadas. Passar da meta não infla. */
  meta: { feitos: number; total: number; percentual: number | null };
  /** O mês de hoje. Arquivar não apaga o que já foi registrado. */
  mes: { registros: number; dias: { dia: DiaCivil; registros: number; futuro: boolean }[] };
}

function diasDoMes(hoje: DiaCivil): DiaCivil[] {
  const primeiro = `${hoje.slice(0, 8)}01` as DiaCivil;
  const dias: DiaCivil[] = [];
  for (let dia = primeiro; dia.slice(0, 7) === hoje.slice(0, 7); dia = somarDias(dia, 1)) {
    dias.push(dia);
  }
  return dias;
}

/** Uma fonte só para a rotina, o mês, a meta e o Painel. */
export function montarRotina({ hoje, fuso, habitos }: LinhasDaRotina): Rotina {
  const segunda = segundaDaSemana(hoje);
  const comConjunto = habitos.map((guardado) => {
    const manuais = new Set(guardado.marcas);
    const estudados = new Set(guardado.estudo);
    return {
      ...guardado,
      manuais,
      estudados,
      marcas: new Set([...manuais, ...estudados]),
    };
  });
  const naRotina = comConjunto
    .filter((habito) => !paradoPor(habito, "arquivo"))
    .map((habito): HabitoNaRotina => {
      const { feitas, extras, resultado, dias } = montarSemana(habito, segunda, hoje);
      const { id, version, nome, icone } = habito;
      const pausado = paradoPor(habito, "pausa");
      const seguidas = sequencia(habito, hoje);
      return {
        id,
        version,
        nome,
        icone,
        pausado,
        comecaEm: hoje < habito.inicio ? habito.inicio : null,
        meta: metaEm(habito, hoje),
        escolhidos: diasEm(habito, hoje),
        feitas,
        extras,
        resultado,
        dias: dias.map((item) => {
          const origem = origemDoDia(habito.manuais, habito.estudados, item.dia);
          return origem ? { ...item, origem } : item;
        }),
        sequencia: seguidas,
      };
    });

  const marcado = ({ dias }: HabitoNaRotina) =>
    dias.some(({ dia, situacao }) => dia === hoje && situacao === "marcado");
  const deHoje = ({ pausado, dias }: HabitoNaRotina) =>
    !pausado && !dias.some(({ dia, fora }) => dia === hoje && fora);
  // O que ainda não começou fica fora da conta de hoje.
  const comecados = naRotina.filter((habito) => !habito.comecaEm);
  const marcadosHoje = comecados.filter(marcado).length;
  const avaliados = naRotina.filter(
    ({ resultado }) => resultado !== "pausada" && resultado !== "por_comecar",
  );
  const feitos = avaliados.reduce((soma, { feitas, meta }) => soma + Math.min(feitas, meta), 0);
  const total = avaliados.reduce((soma, { meta }) => soma + meta, 0);

  const dias = diasDoMes(hoje).map((dia) => ({
    dia,
    registros: comConjunto.filter((habito) => habito.marcas.has(dia)).length,
    futuro: dia > hoje,
  }));

  return {
    hoje,
    fuso,
    segunda,
    habitos: naRotina,
    arquivados: comConjunto
      .filter((habito) => paradoPor(habito, "arquivo"))
      .map(({ id, version, nome, icone }) => ({ id, version, nome, icone })),
    postais: comConjunto
      .flatMap((habito) => {
        const dia = diaDoPostal(habito, hoje);
        const { id, nome, icone } = habito;
        return dia ? [{ habito: id, nome, icone, dia }] : [];
      })
      .sort((um, outro) => um.dia.localeCompare(outro.dia)),
    marcadosHoje,
    habitosHoje: comecados.filter((habito) => deHoje(habito) || marcado(habito)).length,
    meta: { feitos, total, percentual: total ? Math.round((feitos / total) * 100) : null },
    mes: { registros: dias.reduce((soma, dia) => soma + dia.registros, 0), dias },
  };
}

/** O que um comando lê e muda num hábito, sobre o dia de hoje. */
export function estadoDoHabito(habito: HabitoGuardado, hoje: DiaCivil) {
  return {
    name: habito.nome,
    icon: habito.icone,
    weekly_target: metaEm(habito, hoje),
    week_days: diasEm(habito, hoje),
    paused: paradoPor(habito, "pausa"),
    archived: paradoPor(habito, "arquivo"),
  };
}

const comMarcas = (habito: HabitoGuardado): Habito => ({
  ...habito,
  marcas: new Set(habito.marcas),
});

/**
 * Cada dia que a pessoa pode ter visto: da semana da estreia até hoje, e toda marca já gravada,
 * mesmo a que ficou no futuro porque a conta mudou de fuso. O parado vale "paused". O futuro e o
 * anterior ao hábito sem marca não entram. Quem recusa a marca nova é `recusaDaMarca`.
 */
export function valoresDosDias(habito: HabitoGuardado, hoje: DiaCivil) {
  const lido = comMarcas(habito);
  const valores = new Map<DiaCivil, boolean | "paused">();
  for (let dia = segundaDaSemana(habito.inicio); dia <= hoje; dia = somarDias(dia, 1)) {
    const situacao = situacaoDoDia(lido, dia, hoje);
    valores.set(dia, situacao === "pausado" ? "paused" : situacao === "marcado");
  }
  for (const dia of habito.marcas) valores.set(dia, true);
  return valores;
}

const SEM_MARCA = {
  pausado: "Este dia está pausado e não recebe marca.",
  futuro: "Este dia ainda não chegou.",
  antes: "Este dia é anterior ao hábito.",
} as const;

/**
 * Só dia livre recebe marca nova, mesmo que o comando tenha visto outra situação. Tirar uma marca
 * continua permitido, e marcar o que já está marcado não muda nada.
 */
export function recusaDaMarca(habito: HabitoGuardado, dias: readonly DiaCivil[], hoje: DiaCivil) {
  const lido = comMarcas(habito);
  for (const dia of dias) {
    const situacao = situacaoDoDia(lido, dia, hoje);
    if (situacao === "livre" || situacao === "marcado") continue;
    return { code: "dia_sem_marca", message: SEM_MARCA[situacao] };
  }
  return null;
}

/**
 * A meta que um pedido deixa, sobre a que vale hoje, e a segunda de que ela passa a valer: a semana
 * corrente inteira já conta com ela, e as passadas ficam como estavam. Com dias escolhidos, o
 * número é o de dias. Só o número, sem os dias, vem de quem não os conhece ou escolheu "vezes por
 * semana": os dias saem.
 */
export function metaPedida(
  pedido: { weekly_target?: number | undefined; week_days?: number | undefined },
  habito: Pick<Habito, "inicio" | "metas">,
  hoje: DiaCivil,
): Meta & { escolhidos: number } {
  const { weekly_target, week_days } = pedido;
  const escolhidos = week_days ?? (weekly_target === undefined ? diasEm(habito, hoje) : 0);
  return {
    desde: semanaAplicavel(habito.inicio, hoje),
    vezes: escolhidos ? quantosDias(escolhidos) : (weekly_target ?? metaEm(habito, hoje)),
    escolhidos,
  };
}

/** O que muda nos períodos parados de um motivo. Cada um se identifica pelo dia em que começou. */
export interface MudancaDeParada {
  /** Começa hoje um período sem fim. */
  abre: boolean;
  apaga: DiaCivil[];
  /** Os que terminam hoje. */
  encerra: DiaCivil[];
}

/** Já parado pelo motivo, o período aberto continua. Parar e voltar no mesmo dia não deixa período. */
export function mudancaDeParada(
  paradas: readonly Parada[],
  motivo: Parada["motivo"],
  parar: boolean,
  hoje: DiaCivil,
): MudancaDeParada {
  const doMotivo = paradas.filter((parada) => parada.motivo === motivo);
  const abertas = doMotivo.filter((parada) => parada.ate === null);
  if (parar) {
    const abre = abertas.length === 0 && !doMotivo.some(({ de }) => de === hoje);
    return { abre, apaga: [], encerra: [] };
  }
  return {
    abre: false,
    apaga: abertas.filter(({ de }) => de >= hoje).map(({ de }) => de),
    encerra: abertas.filter(({ de }) => de < hoje).map(({ de }) => de),
  };
}

/** Recebe só os campos que o comando traz. O motivo nunca repete o que a pessoa escreveu. */
export function recusaDoHabito(campos: {
  name?: string;
  weekly_target?: number;
  week_days?: number;
}): string | null {
  const { name, weekly_target, week_days } = campos;
  if (name !== undefined && !name.trim()) return "O nome não pode ficar em branco.";
  if (week_days && weekly_target !== undefined && quantosDias(week_days) !== weekly_target) {
    return "A meta não bate com os dias escolhidos.";
  }
  return null;
}

/** Os comandos pelo teclado desta área. Sem combinação de fábrica: a pessoa escolhe. */
export const COMANDOS_DOS_HABITOS: readonly ComandoDeTeclado[] = [
  {
    id: "habitos.novo",
    modulo: "habitos",
    nome: "Novo hábito",
    icone: "alvo",
    tela: "/habitos",
  },
];
