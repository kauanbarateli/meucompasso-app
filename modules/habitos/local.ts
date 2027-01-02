/**
 * Hábitos sobre a cópia do titular, com a mesma montagem do servidor, e a fila das marcas. No app
 * sem conta, a área que grava no aparelho, com os nomes, os formatos e as regras do serviço.
 */
import { type Id, identificador } from "@app/base/identificadores";
import {
  type DiaCivil,
  diaCivil,
  diaCivilDe,
  type Fuso,
  type Instante,
  instante,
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
  Validador,
} from "@app/sync/area";
import type { RegistroLocal, Visao } from "@app/sync/motor";
import type { Campos, Catalogo } from "@app/sync/protocolo";
import {
  aparenciaDoPersonagem,
  arquivamentoDeHabito,
  camposDosDias,
  desarquivamentoDeHabito,
  desmarcaDoDia,
  diaDoCampo,
  edicaoDeHabito,
  habitoPedido,
  marcaDoDia,
  novoHabito,
  pausaDeHabito,
  retomadaDeHabito,
  semEntrada,
} from "./contrato.ts";
import {
  APARENCIA_INICIAL_DO_PERSONAGEM,
  estadoDoHabito,
  type HabitoGuardado,
  ICONES,
  type IconeDoHabito,
  type LinhasDaRotina,
  type Meta,
  metaPedida,
  mudancaDeParada,
  type Parada,
  paradoPor,
  recusaDaMarca,
  recusaDoHabito,
  situacaoDoDia,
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
  return leituraDe(habitos);
}

/** Na ordem em que o serviço os entrega. */
function leituraDe(habitos: HabitoGuardado[]): LeituraLocalDeHabitos {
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
  return { id, version: lido.version, ...estadoDoHabito(lido, diaCivilDe(agora, fuso)) };
}

/*
 * A área do app sem conta. Cada hábito é um registro com os campos da cópia: um por dia marcado,
 * por semana em que a meta mudou e por período parado.
 */

const HABITO = "habito";
const PERSONAGEM = "personagem_de_habitos";
const MOTIVO_NO_CAMPO = { pausa: "pause", arquivo: "archive" } as const;

const campoNoDia = (prefixo: string, dia: DiaCivil) => `${prefixo}_${dia.replaceAll("-", "_")}`;

function habitoGravado(leitura: LeituraDaArea, id: string) {
  const registro = leitura.registro(HABITO, id);
  const habito = registro && habitoDaCopia(id, registro.version, registro.fields);
  return registro && habito ? { registro, habito } : null;
}

/** Os hábitos que a busca do app olha. O arquivado entra, dito como arquivado. */
export const habitosParaBusca = (leitura: LeituraDaArea) =>
  leitura.registros(HABITO).flatMap((registro) => {
    const habito = habitoDaCopia(registro.entity_id, registro.version, registro.fields);
    if (!habito) return [];
    const arquivado = habito.paradas.some(({ motivo, ate }) => motivo === "arquivo" && !ate);
    return [
      {
        id: registro.entity_id,
        titulo: habito.nome,
        texto: "",
        origem: arquivado ? "Arquivado" : null,
        mudadoEm: String(registro.fields.changed_at),
      },
    ];
  });

/** O que um comando pode pedir sobre a meta, já conferido pelo formato. */
type PedidoDeMeta = { weekly_target?: number; week_days?: number };

function gravarHabito(
  escrita: EscritaDaArea,
  id: string,
  antes: Campos,
  habito: Pick<HabitoGuardado, "inicio" | "metas" | "paradas">,
  { versao, campos, agora, fuso, canal }: AlteracaoDaArea,
) {
  const hoje = diaCivilDe(agora, fuso);
  const { name, icon, weekly_target, week_days, paused, archived, ...dias } = campos;
  const depois: Campos = { ...antes, changed_at: agora, changed_channel: canal };
  if (name !== undefined) depois.name = name as string;
  if (icon !== undefined) depois.icon = icon as string;
  if (weekly_target !== undefined || week_days !== undefined) {
    const meta = metaPedida(campos as PedidoDeMeta, habito, hoje);
    depois[campoNoDia("goal", meta.desde)] = meta.vezes;
    if (meta.escolhidos) depois[campoNoDia("weekdays", meta.desde)] = meta.escolhidos;
    else delete depois[campoNoDia("weekdays", meta.desde)];
  }
  const pedidos = [
    ["pausa", paused],
    ["arquivo", archived],
  ] as const;
  for (const [motivo, parar] of pedidos) {
    if (parar === undefined) continue;
    const campoDe = (de: DiaCivil) => campoNoDia(MOTIVO_NO_CAMPO[motivo], de);
    const { abre, apaga, encerra } = mudancaDeParada(habito.paradas, motivo, parar === true, hoje);
    if (abre) depois[campoDe(hoje)] = null;
    for (const de of apaga) delete depois[campoDe(de)];
    for (const de of encerra) depois[campoDe(de)] = hoje;
  }
  for (const [campo, marcado] of Object.entries(dias)) {
    if (marcado === true) depois[campo] = true;
    else delete depois[campo];
  }
  escrita.gravar({ type: HABITO, entity_id: id, version: versao, fields: depois });
}

const entidadeDoHabito: EntidadeLocal = {
  tipo: HABITO,
  ler(leitura, id, { agora, fuso }) {
    const gravado = habitoGravado(leitura, id);
    if (!gravado) return null;
    const { registro, habito } = gravado;
    const hoje = diaCivilDe(agora, fuso);
    return {
      versao: registro.version,
      // O dia sem marca vale `false`: é o que a tela diz que viu.
      campos: { ...estadoDoHabito(habito, hoje), ...camposDosDias(habito, hoje) },
      alteradoEm: instante(String(registro.fields.changed_at)),
      canal: String(registro.fields.changed_channel),
    };
  },
  inserir(escrita, id, alteracao) {
    const hoje = diaCivilDe(alteracao.agora, alteracao.fuso);
    const novo = { inicio: hoje, metas: [], paradas: [] };
    gravarHabito(escrita, id, { started_on: hoje }, novo, alteracao);
  },
  atualizar(escrita, id, alteracao) {
    const gravado = habitoGravado(escrita, id);
    if (gravado) gravarHabito(escrita, id, gravado.registro.fields, gravado.habito, alteracao);
  },
  remover() {
    throw new Error("Não há comando que exclua um hábito: ele se arquiva.");
  },
};

function impedimentoDaMarca(
  leitura: LeituraDaArea,
  id: string,
  campos: CamposDaArea,
  { agora, fuso }: Momento,
): Impedimento | null {
  const gravado = habitoGravado(leitura, id);
  if (!gravado) return null;
  const dias: DiaCivil[] = [];
  for (const [campo, marcado] of Object.entries(campos)) {
    if (marcado !== true) continue;
    try {
      dias.push(diaCivil(diaDoCampo(campo)));
    } catch {
      // No serviço é o banco que recusa. Aqui o campo gravado impediria a área inteira de ler.
      return { code: "invalido", message: "Este dia não existe no calendário." };
    }
  }
  return recusaDaMarca(gravado.habito, dias, diaCivilDe(agora, fuso));
}

/** O que está gravado ou, para quem nunca escolheu, o padrão na versão 1. */
function personagemGravado(leitura: LeituraDaArea, conta: string) {
  const registro = leitura.registro(PERSONAGEM, conta);
  if (!registro) {
    const aparencia: Campos = { ...APARENCIA_INICIAL_DO_PERSONAGEM };
    return { version: 1, aparencia, alteradoEm: null };
  }
  const { changed_at, ...aparencia } = registro.fields;
  return { version: registro.version, aparencia, alteradoEm: instante(String(changed_at)) };
}

/** Um personagem só, o deste aparelho: não se cria nem se exclui. */
function entidadeDoPersonagem(conta: string): EntidadeLocal {
  const semCiclo = () => {
    throw new Error("O personagem não se cria nem se exclui.");
  };
  return {
    tipo: PERSONAGEM,
    ler(leitura, id, { agora }) {
      if (id !== conta) return null;
      const { version, aparencia, alteradoEm } = personagemGravado(leitura, conta);
      return { versao: version, campos: aparencia, alteradoEm: alteradoEm ?? agora, canal: "mac" };
    },
    inserir: semCiclo,
    atualizar(escrita, id, { versao, campos, agora }) {
      const { aparencia } = personagemGravado(escrita, id);
      const fields: Campos = { ...aparencia, ...(campos as Campos), changed_at: agora };
      escrita.gravar({ type: PERSONAGEM, entity_id: id, version: versao, fields });
    },
    remover: semCiclo,
  };
}

const daCopia = (registros: RegistroLocal[]) =>
  leituraDe(
    registros.flatMap(
      ({ entity_id, version, fields }) => habitoDaCopia(entity_id, version, fields) ?? [],
    ),
  );

const consultaDaRotina: ConsultaLocal<object, RegistroLocal[]> = {
  entrada: semEntrada,
  carregar: (leitura) => leitura.registros(HABITO),
  montar: (registros, _entrada, momento) => rotinaDeHabitos(daCopia(registros), momento),
};

const consultaDaLista: ConsultaLocal<object, RegistroLocal[]> = {
  entrada: semEntrada,
  carregar: (leitura) => leitura.registros(HABITO),
  montar: (registros) => listaDeHabitos(daCopia(registros)),
};

const consultaDoDetalhe: ConsultaLocal<{ id: string }, RegistroLocal[]> = {
  entrada: habitoPedido,
  carregar: (leitura, { id }) => {
    const registro = leitura.registro(HABITO, id);
    return registro ? [registro] : [];
  },
  montar: (registros, { id }, momento) =>
    detalheDoHabito(daCopia(registros), { id: identificador(id) }, momento),
};

function consultaDoPersonagem(
  conta: string,
): ConsultaLocal<object, ReturnType<typeof personagemGravado>> {
  return {
    entrada: semEntrada,
    carregar: (leitura) => personagemGravado(leitura, conta),
    montar: ({ version, aparencia }) => ({ id: conta, version, ...aparencia }),
  };
}

/**
 * As consultas e os comandos que a tela de Hábitos usa. `conta` é o identificador que a porta de
 * dados anuncia: é o do personagem. Nada se apaga sozinho, e não há comando que exclua um hábito.
 */
export function areaDeHabitos(conta: string): AreaLocal {
  const editar = (
    campos: Validador<CamposDaArea>,
    mais: Partial<ComandoLocal> = {},
  ): ComandoLocal => ({ operacao: "editar", entidade: entidadeDoHabito, campos, ...mais });
  return {
    consultas: {
      rotinaDeHabitos: consultaDaRotina,
      listaDeHabitos: consultaDaLista,
      detalheDoHabito: consultaDoDetalhe,
      personagemDeHabitos: consultaDoPersonagem(conta),
    },
    comandos: {
      criarHabito: {
        operacao: "criar",
        entidade: entidadeDoHabito,
        campos: novoHabito,
        regra: recusaDoHabito,
      },
      editarHabito: editar(edicaoDeHabito, { regra: recusaDoHabito }),
      pausarHabito: editar(pausaDeHabito),
      retomarHabito: editar(retomadaDeHabito),
      arquivarHabito: editar(arquivamentoDeHabito),
      desarquivarHabito: editar(desarquivamentoDeHabito),
      marcarDia: editar(marcaDoDia, { impedimento: impedimentoDaMarca }),
      desmarcarDia: editar(desmarcaDoDia),
      mudarPersonagemDeHabitos: {
        operacao: "editar",
        entidade: entidadeDoPersonagem(conta),
        campos: aparenciaDoPersonagem.partial(),
      },
    },
  };
}

/*
 * O que outra área conta no hábito, à parte da marca feita à mão (ADR 0133): o par de
 * `lib/contribuicao.ts` no aparelho. Quem contribui é identificado por uma referência dele.
 */

const CONTRIBUICAO = "contribuicao_de_habito";

function contribuicaoGravada(leitura: LeituraDaArea, referencia: Id) {
  const registro = leitura.registro(CONTRIBUICAO, referencia);
  if (!registro) return null;
  return { habito: registro.fields.habit_id as Id, dia: registro.fields.day as DiaCivil };
}

/** Um dia segue contando enquanto alguma referência apontar para ele. */
function recontarEstudo(escrita: EscritaDaArea, habito: Id, dias: readonly DiaCivil[]) {
  const registro = escrita.registro(HABITO, habito);
  if (!registro) return;
  const contados = new Set(
    escrita
      .registros(CONTRIBUICAO)
      .flatMap(({ fields }) => (fields.habit_id === habito ? [fields.day] : [])),
  );
  const fields: Campos = { ...registro.fields };
  for (const dia of dias) {
    if (contados.has(dia)) fields[campoNoDia("study", dia)] = true;
    else delete fields[campoNoDia("study", dia)];
  }
  escrita.gravar({ ...registro, version: registro.version + 1, fields });
}

function retirarContribuicao(escrita: EscritaDaArea, referencia: Id) {
  const antes = contribuicaoGravada(escrita, referencia);
  if (!antes) return;
  escrita.apagar(CONTRIBUICAO, referencia);
  recontarEstudo(escrita, antes.habito, [antes.dia]);
}

export const contribuicoesNoAparelho = {
  /** Os que podem receber hoje, para a pessoa escolher. */
  opcoes(leitura: LeituraDaArea): { id: Id; nome: string }[] {
    return leitura
      .registros(HABITO)
      .flatMap(({ entity_id, version, fields }) => habitoDaCopia(entity_id, version, fields) ?? [])
      .filter((habito) => !paradoPor(habito, "arquivo"))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ id, nome }) => ({ id, nome }));
  },
  recebe(leitura: LeituraDaArea, habito: Id): boolean {
    const gravado = habitoGravado(leitura, habito);
    return Boolean(gravado && !paradoPor(gravado.habito, "arquivo"));
  },
  contribuicaoDe: contribuicaoGravada,
  /** A mesma regra da marca à mão. Se a referência mudou para um dia que não recebe, ela sai. */
  registrar(
    escrita: EscritaDaArea,
    { referencia, habito, dia }: { referencia: Id; habito: Id; dia: DiaCivil },
    { agora, fuso }: Momento,
  ) {
    const lido = habitoGravado(escrita, habito)?.habito;
    const situacao =
      lido &&
      situacaoDoDia({ ...lido, marcas: new Set(lido.marcas) }, dia, diaCivilDe(agora, fuso));
    if (situacao !== "livre" && situacao !== "marcado") {
      retirarContribuicao(escrita, referencia);
      return;
    }
    const antes = contribuicaoGravada(escrita, referencia);
    escrita.gravar({
      type: CONTRIBUICAO,
      entity_id: referencia,
      version: 1,
      fields: { habit_id: habito, day: dia },
    });
    if (antes && antes.habito !== habito) recontarEstudo(escrita, antes.habito, [antes.dia]);
    const doMesmo = antes?.habito === habito ? [antes.dia] : [];
    recontarEstudo(escrita, habito, [...doMesmo, dia]);
  },
  retirar: retirarContribuicao,
};
