/**
 * A regra das trocas de versão, para publicar, voltar e consertar:
 *
 * - a pendência nasce antes de qualquer mudança fora do banco, e diz o que se pretendia e o que
 *   havia antes;
 * - cada pedido à hospedagem fica anotado até se ver que acabou;
 * - só `liberar` apaga a pendência, e só com prova positiva, lida naquele momento: nenhuma troca
 *   em andamento nem pedido em aberto; a versão no ar é conhecida, aprovada nesta implantação,
 *   passa na saúde pelo domínio e não foi mandada sair, ou nada está no ar e nada responde; e
 *   nenhuma versão recusada ficou aprovada. Faltando uma, a pendência fica, com a frase do que
 *   falta.
 *
 * Quem aprova é `aprovar.ts`, pela regra de `aprovacao.ts`. O que se grava está em `registro.ts`.
 */
import { julgar } from "./aprovacao.ts";
import {
  atendeAprovada,
  type Hospedagem,
  NadaPedido,
  type Publicacao,
  type Troca,
} from "./hospedagem.ts";
import {
  anotacaoVazia,
  type Intencao,
  lerPendencia,
  type Mudanca,
  type Pedido,
  type Pendencia,
  type Registro,
} from "./registro.ts";

/**
 * Quanto uma mudança pedida e não vista ainda pode acontecer. O programa desiste em 5 minutos,
 * a Vercel passa a ignorar um trabalho de troca depois de 3, e não documenta um máximo.
 */
export const PRAZO_MS = 15 * 60_000;

export const CONSERTAR =
  "node infra/publicacao/consertar.ts --alvo <ambiente> --confirmar <ambiente> --hospedagem <local|vercel>";

export function descrever({ operacao, alvo, anterior, ilegivel }: Pendencia): string {
  if (ilegivel) return "uma anotação que não dá para ler";
  const antes = `antes atendia ${anterior ?? "nada"}`;
  if (operacao === "publicar") return `publicar ${alvo ?? "uma versão"}, ${antes}`;
  if (operacao === "voltar") return `voltar de ${alvo ?? "uma versão desconhecida"}`;
  return `conferir o que está no ar, ${antes}`;
}

const ehTroca = (tipo: Mudanca) => tipo === "promover" || tipo === "voltar";

export type Anotacao = Awaited<ReturnType<typeof anotar>>;

/**
 * Abre a pendência, ou soma à que já existe: o que ela ainda espera continua valendo, e a
 * versão recusada antes continua recusada.
 */
export async function anotar(
  registro: Registro,
  hospedagem: Hospedagem,
  intencao: Partial<Intencao> = {},
) {
  const antiga = (await lerPendencia(registro)) ?? anotacaoVazia();
  const pendencia: Pendencia = { ...antiga, ...intencao };
  if (intencao.alvo) pendencia.reprovadas = [...new Set([...pendencia.reprovadas, intencao.alvo])];
  const gravar = () => registro.marcarPendencia(JSON.stringify(pendencia));
  await gravar();

  return {
    pendencia,
    /** O que se aprende depois de nascida, e antes de mudar o que está fora do banco. */
    async mudar(parte: Partial<Pendencia>) {
      Object.assign(pendencia, parte);
      await gravar();
    },
    /**
     * Antes de pedir a mudança. Chame o que volta só depois de ver o efeito. `desfazendo` é a
     * troca que tira do ar o que falhou: ela não espera o banco, que pode ser a causa da falha.
     */
    async vaiPedir(
      tipo: Mudanca,
      destino: string | null,
      { desfazendo = false, implantacao, recusarEmTroca = false }: Opcoes = {},
    ) {
      const pedido: Pedido = { tipo, destino, pedidoEm: await registro.agora() };
      if (implantacao) pedido.implantacao = implantacao;
      if (ehTroca(tipo)) {
        // Uma leitura só: a que vira retrato do pedido é a que decide se ele pode ser feito.
        try {
          const troca = await hospedagem.ultimaTroca();
          if (recusarEmTroca && troca?.emAndamento) {
            throw new NadaPedido(
              "há uma troca em andamento na hospedagem: olhe o painel dela. Nada foi promovido.",
            );
          }
          pedido.retrato = troca?.marca ?? null;
        } catch (erro) {
          // Sem o retrato, o registro da hospedagem não prova o fim deste pedido. Quem não pode
          // ir por cima de uma troca também não vai sem saber se há uma.
          if (recusarEmTroca) throw erro;
        }
      }
      pendencia.pedidos.push(pedido);
      await gravar().catch((erro) => {
        if (!desfazendo) throw erro;
      });
      return async () => {
        pendencia.pedidos.splice(pendencia.pedidos.indexOf(pedido), 1);
        // Não gravando, a espera fica anotada: segura mais do que precisa, e não menos.
        await gravar().catch(() => {});
      };
    },
  };
}

interface Opcoes {
  desfazendo?: boolean;
  /** Com troca em andamento, ou sem poder ler, o pedido nem é anotado nem feito. */
  recusarEmTroca?: boolean;
  implantacao?: string;
  /** Visto o efeito, e antes de dar o pedido por resolvido. */
  aoVer?: () => Promise<void>;
}

/**
 * Pede uma mudança à hospedagem e confere o efeito, porque a resposta pode se perder. Visto o
 * efeito, segue, e devolve o erro que veio. Não visto, lança, e o pedido fica anotado.
 */
export async function pedirMudanca(
  anotacao: Anotacao,
  [tipo, destino]: [Mudanca, string | null],
  pedir: () => Promise<unknown>,
  visto: (erro: Error | null) => Promise<boolean>,
  opcoes: Opcoes = {},
): Promise<Error | null> {
  const confirmar = await anotacao.vaiPedir(tipo, destino, opcoes);
  let erro: Error | null = null;
  try {
    await pedir();
  } catch (falha) {
    erro = falha as Error;
  }
  // Recusado antes de pedir ao fornecedor: não há o que esperar.
  if (erro instanceof NadaPedido) {
    await confirmar();
    throw erro;
  }
  if (await visto(erro).catch(() => false)) {
    await opcoes.aoVer?.();
    await confirmar();
    return erro;
  }
  throw erro ?? new Error("A hospedagem aceitou o pedido, e o efeito não apareceu.");
}

export interface Liberar {
  registro: Registro;
  hospedagem: Hospedagem;
  /** A saúde pelo domínio. Dada a implantação, é ela que tem de responder. */
  conferirSaude: (versao: string, implantacao?: string) => Promise<unknown>;
}

/** Outro registro que não o de antes do pedido, do mesmo tipo e destino, e já final. */
const serve = (pedido: Pedido, troca: Troca | null): boolean =>
  troca !== null &&
  !troca.emAndamento &&
  pedido.retrato !== undefined &&
  troca.marca !== pedido.retrato &&
  troca.tipo === pedido.tipo &&
  troca.destino !== null &&
  troca.destino === pedido.destino;

/** Os que a hospedagem não provou acabados, vencidos ou não: o vencido ainda conta como igual. */
function semProvaDoFim(pedidos: Pedido[], hospedagem: Hospedagem, troca: Troca | null) {
  const servidos = pedidos.filter((pedido) => serve(pedido, troca));
  return pedidos.filter((pedido) => {
    // Aprovação não tem registro de pedido: ou foi vista na hora, ou espera o prazo.
    if (pedido.tipo === "aprovar" || pedido.tipo === "revogar") return true;
    if (hospedagem.semEfeitoAtrasado) return false;
    // Um registro que serve a mais de um pedido não diz qual acabou: não encerra nenhum.
    return !(servidos.length === 1 && servidos[0] === pedido);
  });
}

/** Os pedidos que ainda podem acontecer: nem vistos acabar, nem vencidos. */
export async function emAberto(
  { pedidos }: Pendencia,
  { registro, hospedagem }: Pick<Liberar, "registro" | "hospedagem">,
  troca: Troca | null,
): Promise<Pedido[]> {
  const agora = await registro.agora();
  return semProvaDoFim(pedidos, hospedagem, troca).filter(
    (pedido) => agora < pedido.pedidoEm + PRAZO_MS,
  );
}

const PEDIDO: Record<Mudanca, string> = {
  promover: "a promoção de",
  voltar: "o retorno para",
  retirar: "a retirada do endereço",
  aprovar: "a aprovação de",
  revogar: "a retirada da aprovação de",
};

/** A frase do que ainda se espera, ou `null`. */
export async function oQueEspera(abertos: Pedido[], registro: Registro): Promise<string | null> {
  const [primeiro] = abertos;
  if (!primeiro) return null;
  const ultimo = Math.max(...abertos.map(({ pedidoEm }) => pedidoEm));
  const minutos = Math.ceil((ultimo + PRAZO_MS - (await registro.agora())) / 60_000);
  const qual = `${PEDIDO[primeiro.tipo]} ${primeiro.destino ?? ""}`.trim();
  return `${qual} ainda pode terminar: espere mais ${minutos} minutos`;
}

export const passa = (
  conferirSaude: Liberar["conferirSaude"],
  { versao, implantacao }: Publicacao,
): Promise<boolean> =>
  conferirSaude(versao, implantacao).then(
    () => true,
    () => false,
  );

async function oQueFalta(pendencia: Pendencia, opcoes: Liberar): Promise<string | null> {
  const { registro, hospedagem, conferirSaude } = opcoes;
  try {
    const troca = await hospedagem.ultimaTroca();
    const abertos = await emAberto(pendencia, opcoes, troca);
    // Da lista só sai o que se provou acabado. O vencido fica, e sai junto com a pendência.
    pendencia.pedidos = semProvaDoFim(pendencia.pedidos, hospedagem, troca);
    const noAr = await hospedagem.atual();
    // Aqui não se decide aprovar: a prova é a aprovação dada, conferida logo abaixo.
    const motivo = julgar({
      versao: noAr?.versao ?? "",
      emAndamento: troca?.emAndamento === true,
      aberto: await oQueEspera(abertos, registro),
      tiradas: noAr ? await registro.tiradas() : [],
      provaAqui: true,
      noAnterior: null,
      saudavel: noAr ? await passa(conferirSaude, noAr) : true,
    });
    if (motivo) return motivo.frase;
    if (!noAr) {
      if (await hospedagem.responde()) return "nada consta no ar, e o endereço ainda responde";
    } else {
      if (pendencia.tirarSemNome) {
        return "um retorno mandou tirar o que atendia, e não se soube qual versão era";
      }
      if (!(await atendeAprovada(hospedagem, noAr))) return `${noAr.versao} atende sem aprovação`;
    }
    for (const versao of pendencia.reprovadas) {
      if (versao !== noAr?.versao && (await hospedagem.aprovacao(versao))) {
        return `${versao} continua aprovada sem atender`;
      }
    }
    return null;
  } catch {
    return "não deu para ler na hospedagem o que está no ar, aprovado e em andamento";
  }
}

/** O único lugar que apaga a pendência. Devolve `null` se o caminho ficou livre. */
export async function liberar(opcoes: Liberar): Promise<string | null> {
  try {
    const pendencia = await lerPendencia(opcoes.registro);
    if (!pendencia) return null;
    const falta = await oQueFalta(pendencia, opcoes);
    if (falta === null) await opcoes.registro.limparPendencia();
    else await opcoes.registro.marcarPendencia(JSON.stringify({ ...pendencia, falta }));
    return falta;
  } catch {
    // Não derruba o erro que veio antes: a pendência gravada continua lá.
    return "o banco não respondeu para fechar a anotação";
  }
}
