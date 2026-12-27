import { criarGeradorDeIds, type GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Relogio, type RelogioControlado, relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { type Armazem, criarMotor, type Motor, type Transporte, type Visto } from "@app/sync/motor";
import type { Campos, Catalogo } from "@app/sync/protocolo";
import { criarServidorEmMemoria, type ServidorEmMemoria } from "@app/sync/servidor";

export const DIA = 24 * 60 * 60 * 1000;

export const CATALOGO: Catalogo = {
  criarTarefa: { type: "tarefa", acao: "criar", campos: ["title", "description", "due_on"] },
  editarTarefa: { type: "tarefa", acao: "editar" },
  excluirTarefa: { type: "tarefa", acao: "excluir" },
};

const PADROES: Campos = { description: "", due_on: null };
const ACEITA: Record<string, (valor: unknown) => boolean> = {
  title: (valor) => typeof valor === "string" && valor.trim().length > 0 && valor.length <= 200,
  description: (valor) => typeof valor === "string" && valor.length <= 10_000,
  due_on: (valor) => valor === null || /^\d{4}-\d{2}-\d{2}$/.test(String(valor)),
};

/**
 * A leitura que o módulo faz dos valores de um comando: recusa o campo que não conhece e o
 * valor fora da regra, e preenche na criação o que tem padrão. A regra de verdade é do módulo,
 * e a comparação com ela é de `modules/tarefas`.
 */
export function lerTarefa(command: string, valores: Campos): Campos | null {
  const campos: Campos = command === "criarTarefa" ? { ...PADROES, ...valores } : valores;
  if (command === "criarTarefa" && campos.title === undefined) return null;
  const aceitos = Object.entries(campos).every(([campo, valor]) => ACEITA[campo]?.(valor));
  return aceitos ? campos : null;
}

/** Os campos de uma tarefa nova, como a tela os manda: todos. */
export const tarefaNova = (titulo: string): Campos => ({
  title: titulo,
  description: "",
  due_on: null,
});

/** Aleatório repetível: a mesma semente dá a mesma sequência. */
export function sorteador(semente: number) {
  let estado = semente >>> 0;
  return () => {
    estado = (estado + 0x6d2b79f5) >>> 0;
    let t = estado;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function geradorRepetivel(relogio: Relogio, semente: number): GeradorDeIds {
  const sortear = sorteador(semente);
  return criarGeradorDeIds({
    relogio,
    preencherComAleatorios: (bytes) => {
      for (let posicao = 0; posicao < bytes.length; posicao++) {
        bytes[posicao] = Math.floor(sortear() * 256);
      }
    },
  });
}

export interface Cenario {
  relogio: RelogioControlado;
  servidor: ServidorEmMemoria;
  aparelho(titular: string, opcoes?: OpcoesDeAparelho): Aparelho;
}

export interface OpcoesDeAparelho {
  /** Quanto o relógio do aparelho difere do relógio do servidor. */
  desvio?: number;
}

export interface Aparelho {
  motor: Motor;
  relogio: RelogioControlado;
  token: string;
  /** Falhas programadas para as próximas chamadas. */
  rede: {
    fora: boolean;
    /** O servidor recebe o envio, mas a resposta não volta. */
    perderEnvios: number;
  };
  /** Fecha o processo e abre outro sobre o mesmo armazém, com a sessão dada. */
  reiniciar(token?: string): void;
  titulos(): Promise<string[]>;
}

export function cenario({ tamanhoDaPagina = 500, diasDeRetencao = 90 } = {}): Cenario {
  const relogio = relogioControlado(instante("2026-03-01T12:00:00.000Z"));
  const servidor = criarServidorEmMemoria({
    relogio,
    catalogo: CATALOGO,
    ler: lerTarefa,
    tamanhoDaPagina,
    diasDeRetencao,
  });
  let aparelhos = 0;

  return {
    relogio,
    servidor,
    aparelho(titular, { desvio = 0 } = {}) {
      const semente = ++aparelhos;
      const doAparelho: RelogioControlado = {
        agora: () => instante(new Date(Date.parse(relogio.agora()) + desvio).toISOString()),
        avancar: (milissegundos) => {
          desvio += milissegundos;
        },
      };
      const ids = geradorRepetivel(doAparelho, semente);
      const armazem = armazemEmMemoria(titular);
      const rede = { fora: false, perderEnvios: 0 };

      const transporte = (token: string): Transporte => {
        const direto = transporteEmMemoria(servidor, token, titular);
        return {
          titular,
          async enviar(pedido) {
            if (rede.fora) throw new Error("sem rede");
            const resposta = await direto.enviar(pedido);
            if (rede.perderEnvios > 0) {
              rede.perderEnvios--;
              throw new Error("resposta perdida");
            }
            return resposta;
          },
          async receber(pedido) {
            if (rede.fora) throw new Error("sem rede");
            return direto.receber(pedido);
          },
        };
      };

      const abrir = (token: string) =>
        criarMotor({
          armazem,
          transporte: transporte(token),
          relogio: doAparelho,
          ids,
          catalogo: CATALOGO,
        });

      const token = servidor.abrirSessao(titular);
      const aparelho: Aparelho = {
        motor: abrir(token),
        relogio: doAparelho,
        token,
        rede,
        reiniciar(novo = aparelho.token) {
          aparelho.token = novo;
          aparelho.motor = abrir(novo);
        },
        async titulos() {
          const { registros } = await aparelho.motor.visao();
          return registros.map((registro) => String(registro.fields.title)).sort();
        },
      };
      return aparelho;
    },
  };
}

/** Um motor sobre o cenário, com o transporte que o teste quiser adulterar. */
export function motorCom(
  mundo: Cenario,
  adulterar: (direto: Transporte) => Partial<Transporte> = () => ({}),
  {
    armazem = armazemEmMemoria("conta-a"),
    relogio = mundo.relogio as Relogio,
  }: { armazem?: Armazem; relogio?: Relogio } = {},
): Motor {
  const token = mundo.servidor.abrirSessao(armazem.titular);
  const direto = transporteEmMemoria(mundo.servidor, token, armazem.titular);
  return criarMotor({
    armazem,
    transporte: { ...direto, ...adulterar(direto) },
    relogio,
    ids: geradorRepetivel(relogio, ++motoresAbertos * 1009),
    catalogo: CATALOGO,
  });
}
let motoresAbertos = 0;

export async function criarTarefa(aparelho: Aparelho, titulo: string) {
  const { entityId } = await aparelho.motor.registrar({
    command: "criarTarefa",
    changes: tarefaNova(titulo),
  });
  return entityId;
}

/** O que a tela mostra de um registro agora. */
export async function tela(motor: Motor, entityId: string): Promise<Visto> {
  const { registros } = await motor.visao();
  const registro = registros.find((r) => r.entity_id === entityId.toLowerCase());
  if (!registro) throw new Error("A tela não mostra este registro.");
  return registro;
}

/** Sem `visto`, a pessoa acabou de abrir a tela. */
export async function editar(
  aparelho: Aparelho | Motor,
  entityId: string,
  changes: Campos,
  visto?: Visto,
) {
  const motor = "motor" in aparelho ? aparelho.motor : aparelho;
  return motor.registrar({
    command: "editarTarefa",
    entityId,
    changes,
    visto: visto ?? (await tela(motor, entityId)),
  });
}

export async function excluir(aparelho: Aparelho | Motor, entityId: string, visto?: Visto) {
  const motor = "motor" in aparelho ? aparelho.motor : aparelho;
  return motor.registrar({
    command: "excluirTarefa",
    entityId,
    visto: visto ?? (await tela(motor, entityId)),
  });
}

/** O outro lado, como o cartão da pendência o mostra. */
export async function outroLado(motor: Motor, entityId: string) {
  const { pendencias } = await motor.visao();
  return pendencias.find((p) => p.entityId === entityId.toLowerCase())?.atual ?? null;
}

/** A pessoa olha o cartão e manda enviar o que é dela. */
export async function enviarAMinha(
  aparelho: Aparelho | Motor,
  entityId: string,
  correcoes?: Campos,
) {
  const motor = "motor" in aparelho ? aparelho.motor : aparelho;
  const visto = await outroLado(motor, entityId);
  return motor.resolver(entityId, {
    tipo: "enviar",
    visto,
    ...(correcoes ? { correcoes } : {}),
  });
}

export function titulosNoServidor(servidor: ServidorEmMemoria, titular: string): string[] {
  return servidor
    .registros(titular)
    .map((registro) => String(registro.fields.title))
    .sort();
}
