/** Formato validado dos comandos e das consultas, com os limites do módulo. */
import { identificador } from "@app/base/identificadores";
import { type DiaCivil, diaCivil, fuso } from "@app/base/tempo";
import { z } from "zod";
import {
  CAMISETAS,
  CORES_DE_CABELO,
  CORTES,
  type HabitoGuardado,
  ICONES,
  OCULOS,
  TODOS_OS_DIAS,
  TONS,
  valoresDosDias,
} from "./dominio.ts";

export const LIMITES = { nome: 200, metaMinima: 1, metaMaxima: 7 } as const;

/** Por onde a marca chegou. O estudo entra depois, com a própria origem. */
export const ORIGENS = ["manual"] as const;

/** Cada dia é um campo: duas marcas de dias diferentes não disputam o mesmo valor. */
export const campoDoDia = (dia: string) => `day_${dia.replaceAll("-", "_")}`;
export const diaDoCampo = (campo: string) => campo.slice(4).replaceAll("_", "-") as DiaCivil;

/** Os dias do hábito como o comando os compara, um campo por dia. */
export const camposDosDias = (habito: HabitoGuardado, hoje: DiaCivil) =>
  Object.fromEntries(
    [...valoresDosDias(habito, hoje)].map(([dia, valor]) => [campoDoDia(dia), valor]),
  );

// Conta caracteres como o banco: um emoji vale um. O Postgres não guarda o nulo.
const nome = z
  .string()
  .refine((valor) => !valor.includes("\u0000") && [...valor].length <= LIMITES.nome);
const meta = z.number().int().min(LIMITES.metaMinima).max(LIMITES.metaMaxima);
const icone = z.enum(ICONES);
/** Um bit por dia, segunda é 1. Zero é "vezes por semana". */
const diasDoHabito = z.number().int().min(0).max(TODOS_OS_DIAS);

/**
 * Sem valor padrão: quem cria manda tudo, e criação incompleta é recusada. Os dias são a exceção:
 * quem não os conhece, ou usa "vezes por semana", não os manda.
 */
export const novoHabito = z.object({
  name: nome,
  weekly_target: meta,
  icon: icone,
  week_days: diasDoHabito.optional(),
});
export const edicaoDeHabito = novoHabito.partial();

/** Parar e voltar têm comando próprio e um só destino. */
export const pausaDeHabito = z.object({ paused: z.literal(true) });
export const retomadaDeHabito = z.object({ paused: z.literal(false) });
export const arquivamentoDeHabito = z.object({ archived: z.literal(true) });
export const desarquivamentoDeHabito = z.object({ archived: z.literal(false) });

const umDia = (marcado: boolean) =>
  z
    .record(z.string().regex(/^day_\d{4}_\d{2}_\d{2}$/), z.literal(marcado))
    .refine((campos) => Object.keys(campos).length === 1);
export const marcaDoDia = umDia(true);
export const desmarcaDoDia = umDia(false);

/** A aparência do personagem, em listas fechadas. Chave fora da lista é pedido inválido. */
export const aparenciaDoPersonagem = z.strictObject({
  haircut: z.enum(CORTES),
  hair_color: z.enum(CORES_DE_CABELO),
  glasses: z.enum(OCULOS),
  tone: z.enum(TONS),
  shirt: z.enum(CAMISETAS),
  visible: z.boolean(),
});
/** Formato da leitura do personagem. A versão 1 é o padrão: a conta nunca salvou. */
export const respostaPersonagem = aparenciaDoPersonagem.extend({
  id: z.uuid(),
  version: z.number().int().positive(),
});

export const semEntrada = z.object({});
export const habitoPedido = z.object({ id: z.uuid().toLowerCase() });

const reconhecido = (ler: (texto: string) => unknown) => (texto: string) => {
  try {
    ler(texto);
    return true;
  } catch {
    return false;
  }
};
const diaLido = z.string().refine(reconhecido(diaCivil)).transform(diaCivil);

/** Formato da leitura que alimenta a tela e o bloco do Painel. */
export const respostaRotina = z.object({
  hoje: diaLido,
  fuso: z.string().refine(reconhecido(fuso)).transform(fuso),
  habitos: z.array(
    z.object({
      id: z.uuid().transform(identificador),
      version: z.number().int().positive(),
      nome,
      icone,
      inicio: diaLido,
      metas: z.array(
        z.object({
          desde: diaLido,
          vezes: meta,
          escolhidos: diasDoHabito.min(1).optional(),
        }),
      ),
      paradas: z.array(
        z.object({ motivo: z.enum(["pausa", "arquivo"]), de: diaLido, ate: diaLido.nullable() }),
      ),
      marcas: z.array(diaLido),
      estudo: z.array(diaLido).default([]),
    }),
  ),
});
