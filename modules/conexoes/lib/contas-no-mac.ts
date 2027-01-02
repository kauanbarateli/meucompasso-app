/**
 * As contas por chave no app local. A chave só passa por `conectarPorChave`, a caminho do aparelho,
 * que a testa na origem e a guarda. Daí em diante a conta é reconhecida pelo número dela na origem:
 * nenhum comando, registro ou recibo leva a chave.
 */
import type { Instante } from "@app/base/tempo";
import {
  type AreaDeFora,
  type AreaLocal,
  type ComandoDeFora,
  type ConsultaLocal,
  type DecisaoDeFora,
  type EscritaDaArea,
  FalhaDaArea,
  type LeituraDaArea,
} from "@app/sync/area";
import type { RegistroLocal } from "@app/sync/motor";
import type { Comando, Recibo } from "@app/sync/protocolo";
import { z } from "zod";
import { type Contas, desconexao, LIMITES, type RecusaDaChave, semEntrada } from "../contrato.ts";
import {
  acessoConcedido,
  type Conexao,
  type Motivo,
  type Passagem,
  type Permissao,
  passar,
  situacaoNaTela,
} from "../dominio.ts";

/** Por que o aparelho não guardou a chave. */
export type RecusaNoAparelho = RecusaDaChave | "sem_internet" | "sem_resposta";

export type ChaveNoAparelho =
  | { situacao: "guardada"; conta: string; rotulo: string }
  | { situacao: "recusada"; codigo: RecusaNoAparelho };

/** Um serviço que se conecta por chave neste Mac. */
export interface ProvedorNoMac {
  servico: string;
  nome: string;
  descricao: string;
  icone?: "plug" | "calendar-days" | "mail";
  permissoes: readonly Permissao[];
  formato: RegExp;
  /** Testa a chave na origem e, valendo, o aparelho a guarda sob o número da conta. */
  conectar(chave: string): Promise<ChaveNoAparelho>;
  /** Apaga a chave guardada da conta. */
  desconectar(conta: string): Promise<void>;
}

export interface PedidoDeConexao {
  servico: string;
  chave: string;
  permissoes: string[];
  reconectar?: string | undefined;
  trazer?: true | undefined;
}

/** O que `conectarPorChave` usa da porta de dados. */
export interface PortaDasContas {
  consultar(nome: string, parametros?: Record<string, string>): Promise<unknown>;
  enviar(operacao: Comando & { created_at: Instante }): Promise<Pick<Recibo, RespostaDoEnvio>>;
}
type RespostaDoEnvio = "result" | "code" | "message" | "entity_id";

/** A conta como a área que a usa a enxerga. */
export interface ContaDoServico {
  id: string;
  /** O número da conta na origem. */
  conta: string;
  rotulo: string;
  situacao: "conectado" | "precisa_reconectar" | "desconectada";
  permissoes: string[];
}

interface ContaNoMac extends Conexao {
  servico: string;
  conta: string;
  rotulo: string;
  permissoes: string[];
  conectadaEm: Instante;
}

const TIPO = "conta_conectada";

const registro = z.strictObject({
  servico: z.string().max(40),
  conta: z.string().min(1).max(100),
  rotulo: z.string().min(1).max(254),
  permissoes: z.array(z.string().max(100)).min(1).max(10),
  reconectar: z.uuid().nullable(),
});

const identidade = z.strictObject({
  servico: z.string().max(40),
  conta: z.string().min(1).max(100),
});

const contaExistente = z.object({
  id: z.uuid().nullable(),
  version: z.number().nullable(),
});

const MENSAGENS: Readonly<Record<string, string>> = {
  invalido: "Confira o que foi informado.",
  nao_encontrado: "Essa conta não existe mais.",
  chave_invalida: "Isto não tem o formato de uma chave.",
  chave_recusada: "A chave não foi aceita.",
  chave_sem_acesso: "A chave não deixa ler a conta.",
  outra_conta: "Esta chave é de outra conta.",
  limite_de_contas: "Você chegou ao limite de contas.",
  muitas_tentativas: "Foram muitas tentativas. Espere alguns minutos.",
  servico_indisponivel: "O serviço não respondeu.",
  sem_internet: "Sem internet.",
  sem_resposta: "Sem resposta.",
};

const falha = (codigo: string) =>
  new FalhaDaArea(codigo, MENSAGENS[codigo] ?? "Não foi possível conectar.");

const aplicado = (version: number, mudou = true): DecisaoDeFora => ({
  result: "applied",
  code: null,
  message: null,
  version,
  mudou,
});

const recusado = (code: string, message = MENSAGENS[code] ?? null): DecisaoDeFora => ({
  result: "rejected",
  code,
  message,
  version: null,
});

const campos = (gravado: RegistroLocal) => gravado.fields as unknown as ContaNoMac;

function gravar(escrita: EscritaDaArea, id: string, conta: ContaNoMac): number {
  const version = (escrita.registro(TIPO, id)?.version ?? 0) + 1;
  escrita.gravar({
    type: TIPO,
    entity_id: id,
    version,
    fields: conta as unknown as RegistroLocal["fields"],
  });
  return version;
}

const doServico = (leitura: LeituraDaArea, servico: string) =>
  leitura.registros(TIPO).filter((gravado) => campos(gravado).servico === servico);

const ativa = (gravado: RegistroLocal) => campos(gravado).situacao !== "desconectada";

export function montarContasNoMac({
  provedores: lista,
  novoId,
  agora,
  aoDesconectar,
}: {
  provedores: readonly ProvedorNoMac[];
  novoId: () => string;
  agora: () => Instante;
  /** Quem usa a conta larga o que estava em curso, na mesma gravação da desconexão. */
  aoDesconectar?: (escrita: EscritaDaArea, servico: string, id: string) => void;
}) {
  const provedores = new Map(lista.map((provedor) => [provedor.servico, provedor]));

  const apresentar = (servico: string) => {
    const provedor = provedores.get(servico);
    return {
      servico,
      nome: provedor?.nome ?? servico,
      descricao: provedor?.descricao ?? "",
      ...(provedor?.icone && { icone: provedor.icone }),
    };
  };

  const contasConectadas: ConsultaLocal<object, RegistroLocal[]> = {
    entrada: semEntrada,
    carregar: (leitura) => leitura.registros(TIPO).filter(ativa),
    montar: (gravados): Contas => ({
      servicos: lista.map((provedor) => ({
        ...apresentar(provedor.servico),
        entrada: "chave" as const,
        permissoes: provedor.permissoes.map(({ id, nome }) => ({ id, nome })),
      })),
      conexoes: [...gravados]
        .sort((a, b) => campos(a).conectadaEm.localeCompare(campos(b).conectadaEm))
        .map((gravado) => {
          const conta = campos(gravado);
          const doProvedor = provedores.get(conta.servico)?.permissoes ?? [];
          const permissoes = doProvedor.map(({ id, nome }) => ({
            id,
            nome,
            concedida: conta.permissoes.includes(id),
          }));
          const faltando = doProvedor.filter(
            ({ id, opcional }) => !opcional && !conta.permissoes.includes(id),
          ).length;
          return {
            id: gravado.entity_id,
            version: gravado.version,
            ...apresentar(conta.servico),
            rotulo: conta.rotulo,
            situacao: situacaoNaTela(conta, { autorizando: false, faltando }),
            motivo: conta.motivo,
            acesso: acessoConcedido(doProvedor, conta.permissoes),
            permissoes,
            conectadaEm: conta.conectadaEm,
            atualizadaEm: conta.atualizadaEm,
          };
        }),
      conectando: [],
    }),
  };

  /** Qual registro é desta conta na origem: reconectar grava sobre ele. */
  const contaPorIdentidade: ConsultaLocal<z.infer<typeof identidade>, RegistroLocal | null> = {
    entrada: identidade,
    carregar: (leitura, { servico, conta }) =>
      doServico(leitura, servico).find((gravado) => campos(gravado).conta === conta) ?? null,
    montar: (gravado) => ({ id: gravado?.entity_id ?? null, version: gravado?.version ?? null }),
  };

  function registrar(
    escrita: EscritaDaArea,
    id: string,
    { servico, conta, rotulo, permissoes, reconectar }: z.infer<typeof registro>,
    momento: Instante,
  ): DecisaoDeFora {
    const daqui = doServico(escrita, servico);
    const mesma = daqui.find((gravado) => campos(gravado).conta === conta);
    if (reconectar) {
      const alvo = daqui.find((gravado) => gravado.entity_id === reconectar);
      if (!alvo || !ativa(alvo)) return recusado("nao_encontrado");
      if (campos(alvo).conta !== conta) return recusado("outra_conta");
    }
    if (mesma ? mesma.entity_id !== id : escrita.registro(TIPO, id)) return recusado("invalido");
    const nova = !mesma || !ativa(mesma);
    if (nova && daqui.filter(ativa).length >= LIMITES.contasPorChave)
      return recusado("limite_de_contas");
    const anterior: Conexao = mesma
      ? campos(mesma)
      : {
          situacao: "desconectada",
          motivo: null,
          geracao: 0,
          precisaDesde: null,
          atualizadaEm: null,
          falhouEm: null,
        };
    const autorizada = passar(anterior, { tipo: "autorizada" }, momento) ?? anterior;
    return aplicado(
      gravar(escrita, id, {
        ...autorizada,
        servico,
        conta,
        rotulo,
        permissoes,
        conectadaEm: mesma && !nova ? campos(mesma).conectadaEm : momento,
      }),
    );
  }

  const registrarContaPorChave: ComandoDeFora = {
    tipo: TIPO,
    async executar(acesso, { entity_id, changes }, momento) {
      const lido = registro.safeParse(
        Object.fromEntries(Object.entries(changes).map(([nome, { next }]) => [nome, next])),
      );
      if (!lido.success || !provedores.has(lido.data.servico)) return recusado("invalido");
      return acesso.transacao((escrita) => registrar(escrita, entity_id, lido.data, momento.agora));
    },
  };

  const desconectarServico: ComandoDeFora = {
    tipo: TIPO,
    async executar(acesso, { entity_id, observed_version, changes }) {
      const pedido = desconexao.safeParse({ connected: changes.connected?.next });
      if (!pedido.success || observed_version === null) return recusado("invalido");
      const atual = await acesso.transacao((leitura) => leitura.registro(TIPO, entity_id));
      if (!atual) return recusado("nao_encontrado");
      if (!ativa(atual)) return aplicado(atual.version, false);
      const { servico, conta } = campos(atual);
      try {
        await provedores.get(servico)?.desconectar(conta);
      } catch {
        return recusado(
          "servico_indisponivel",
          "Não foi possível apagar a chave deste Mac. Tente de novo.",
        );
      }
      return acesso.transacao((escrita) => {
        const gravado = escrita.registro(TIPO, entity_id) ?? atual;
        const desligada = passar(campos(gravado), { tipo: "desconectada" }, agora());
        if (!desligada) return aplicado(gravado.version, false);
        const versao = gravar(escrita, entity_id, { ...campos(gravado), ...desligada });
        aoDesconectar?.(escrita, servico, entity_id);
        return aplicado(versao);
      });
    },
  };

  async function conectarPorChave(
    porta: PortaDasContas,
    { servico, chave, permissoes, reconectar }: PedidoDeConexao,
  ): Promise<{ conexao: string }> {
    const provedor = provedores.get(servico);
    if (!provedor) throw falha("nao_encontrado");
    const oferecidas = new Set(provedor.permissoes.map(({ id }) => id));
    if (!permissoes.length || permissoes.some((id) => !oferecidas.has(id))) throw falha("invalido");
    const colada = chave.trim();
    if (!provedor.formato.test(colada)) throw falha("chave_invalida");
    const guardada = await provedor.conectar(colada);
    if (guardada.situacao !== "guardada") throw falha(guardada.codigo);
    const { conta, rotulo } = guardada;
    const existente = async () =>
      contaExistente.parse(await porta.consultar("contaPorIdentidade", { servico, conta }));
    /** Nenhuma conta ligada usa a chave que acabou de ser guardada. */
    const semUso = async () => {
      const { id } = await existente();
      if (id === null) return true;
      const contas = (await porta.consultar("contasConectadas")) as Contas;
      return !contas.conexoes.some((ligada) => ligada.id === id);
    };
    try {
      const { id, version } = await existente();
      const valores = {
        servico,
        conta,
        rotulo: rotulo.slice(0, 254),
        permissoes: [...new Set(permissoes)],
        reconectar: reconectar ?? null,
      };
      const recibo = await porta.enviar({
        contract: "sync/v1",
        command: "registrarContaPorChave",
        operation_id: novoId(),
        entity_id: id ?? novoId(),
        observed_version: version,
        after: null,
        changes: Object.fromEntries(
          Object.entries(valores).map(([nome, next]) => [nome, { next }]),
        ),
        created_at: agora(),
      });
      if (recibo.result !== "applied") {
        const codigo = recibo.code ?? "invalido";
        throw new FalhaDaArea(codigo, recibo.message ?? "Não foi possível conectar.");
      }
      return { conexao: recibo.entity_id };
    } catch (erro) {
      // Sem conta para ela, a chave sai do aparelho. Se não der para saber, fica onde está.
      if (await semUso().catch(() => false))
        await provedor.desconectar(conta).catch(() => undefined);
      throw erro;
    }
  }

  /** O que a área dona do serviço lê e anota sobre as contas dele. */
  function contasDo(servico: string) {
    const passagem = (escrita: EscritaDaArea, id: string, qual: Passagem, momento: Instante) => {
      const gravado = escrita.registro(TIPO, id);
      if (!gravado || campos(gravado).servico !== servico) return null;
      const depois = passar(campos(gravado), qual, momento);
      return depois && { ...campos(gravado), ...depois };
    };
    return {
      listar: (leitura: LeituraDaArea): ContaDoServico[] =>
        doServico(leitura, servico).map((gravado) => {
          const { conta, rotulo, situacao, permissoes } = campos(gravado);
          return {
            id: gravado.entity_id,
            conta,
            rotulo,
            situacao: situacao === "ativa" ? "conectado" : situacao,
            permissoes,
          };
        }),
      precisaReconectar(
        escrita: EscritaDaArea,
        id: string,
        motivo: Motivo | null,
        momento: Instante,
      ) {
        const perdida = { tipo: "perdeu_autorizacao", motivo: motivo ?? "recusada" } as const;
        const depois = passagem(escrita, id, perdida, momento);
        // Sem a chave neste Mac não houve recusa da origem: a tela não diz por quê.
        if (depois) gravar(escrita, id, { ...depois, motivo });
      },
      atualizou(escrita: EscritaDaArea, id: string, momento: Instante) {
        const depois = passagem(escrita, id, { tipo: "atualizada" }, momento);
        if (depois) gravar(escrita, id, depois);
      },
    };
  }

  const area: AreaLocal = {
    consultas: {
      contasConectadas: contasConectadas as ConsultaLocal,
      contaPorIdentidade: contaPorIdentidade as ConsultaLocal,
    },
    comandos: {},
  };
  const deFora: AreaDeFora = {
    consultas: {},
    comandos: { registrarContaPorChave, desconectarServico },
  };
  return { area, deFora, conectarPorChave, contasDo };
}
export type ContasNoMac = ReturnType<typeof montarContasNoMac>;
