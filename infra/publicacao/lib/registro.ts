/**
 * O que fica gravado sobre um ambiente, no banco dele: a pendência, as versões que alguém
 * mandou tirar, as provas e os retornos já levados em conta. O texto da pendência é lido com
 * esquema fechado: o que não couber é ilegível, e ilegível continua sendo pendência.
 *
 * Só se grava o que este programa escreveu: operação, versões, identidades e horas. Resposta de
 * fora não entra, porque pode repetir um segredo e a anotação vai para a cópia do banco.
 */
export type Mudanca = "promover" | "voltar" | "retirar" | "aprovar" | "revogar";

/** Um pedido ainda não visto, resolvido por si: o fim de outro não o encerra. */
export interface Pedido {
  tipo: Mudanca;
  /** A versão a que ele leva, que aprova ou que revoga. */
  destino: string | null;
  /** Na aprovação, a implantação que se pediu aprovar. */
  implantacao?: string;
  /** A marca do último pedido que a hospedagem mostrava antes deste. Sem a chave, não se leu. */
  retrato?: string | null;
  /** No relógio do registro. */
  pedidoEm: number;
}

export interface Intencao {
  operacao: "publicar" | "voltar" | "consertar";
  /** A versão posta à prova: a publicada, ou a que se quer tirar do ar. */
  alvo: string | null;
  /** A que atendia antes. */
  anterior: string | null;
  /** A primeira publicação do ambiente: sem prova, sai do endereço, porque não há para onde voltar. */
  estreia?: string;
}

export interface Pendencia extends Intencao {
  /** Só podem estar aprovadas enquanto atendem. */
  reprovadas: string[];
  pedidos: Pedido[];
  /** Um retorno mandou tirar o que atendia, e não se soube o nome. */
  tirarSemNome?: boolean;
  /** O texto gravado não se deixou ler: não se sabe o que se pretendia. */
  ilegivel?: boolean;
  falta?: string;
}

/** Onde tudo isso mora. O migrador é o do banco do ambiente. */
export interface Registro {
  pendencia(): Promise<string | null>;
  marcarPendencia(detalhe: string): Promise<void>;
  limparPendencia(): Promise<void>;
  /** As versões que um retorno mandou tirar e ninguém aceitou de novo. */
  tiradas(): Promise<string[]>;
  tirar(versao: string): Promise<void>;
  /** A confirmação explícita. A linha fica, com a hora: foi assim que a versão saiu da lista. */
  aceitar(versao: string): Promise<void>;
  /**
   * Leva em conta o retorno desta marca, uma vez só: a versão de que ele saiu entra nas
   * tiradas. Sem versão, é o retorno automático de quem publica, que não tira ninguém.
   */
  retornoVisto(marca: string, origem: string | null): Promise<void>;
  /** Se este comando já aprovou aqui esta versão, nesta implantação. */
  provada(versao: string, implantacao: string): Promise<boolean>;
  provar(versao: string, implantacao: string): Promise<void>;
  /** O relógio que mede os prazos: o do banco, ou a duração desta execução. */
  agora(): Promise<number>;
}

/** Sem o banco, o retorno segue, e a anotação dura só esta execução. */
export function registroNaMemoria(): Registro {
  let detalhe: string | null = null;
  const tiradas = new Set<string>();
  const vistos = new Set<string>();
  const provas = new Set<string>();
  return {
    pendencia: async () => detalhe,
    marcarPendencia: async (novo) => {
      detalhe = novo;
    },
    limparPendencia: async () => {
      detalhe = null;
    },
    tiradas: async () => [...tiradas].sort(),
    tirar: async (versao) => void tiradas.add(versao),
    aceitar: async (versao) => void tiradas.delete(versao),
    retornoVisto: async (marca, origem) => {
      if (origem && !vistos.has(marca)) tiradas.add(origem);
      vistos.add(marca);
    },
    provada: async (versao, implantacao) => provas.has(`${versao} ${implantacao}`),
    provar: async (versao, implantacao) => void provas.add(`${versao} ${implantacao}`),
    agora: async () => performance.now(),
  };
}

/**
 * No retorno, o banco que falha não segura a troca: da primeira falha em diante, a anotação fica
 * só na memória, que acompanha o que se leu e escreveu. O que já estava no banco continua lá e
 * segura a próxima publicação.
 */
export function registroTolerante(registro: Registro, avisar: () => void): Registro {
  const memoria = registroNaMemoria();
  let caiu = false;
  const noBanco = async <T>(trabalho: () => Promise<T>): Promise<{ lido: T } | null> => {
    if (caiu) return null;
    try {
      return { lido: await trabalho() };
    } catch {
      caiu = true;
      avisar();
      return null;
    }
  };
  const escrever = async (no: (onde: Registro) => Promise<void>) => {
    await no(memoria);
    await noBanco(() => no(registro));
  };
  return {
    async pendencia() {
      const banco = await noBanco(() => registro.pendencia());
      if (!banco) return memoria.pendencia();
      if (banco.lido === null) await memoria.limparPendencia();
      else await memoria.marcarPendencia(banco.lido);
      return banco.lido;
    },
    async tiradas() {
      const banco = await noBanco(() => registro.tiradas());
      if (!banco) return memoria.tiradas();
      for (const versao of banco.lido) await memoria.tirar(versao);
      return banco.lido;
    },
    async provada(versao, implantacao) {
      const banco = await noBanco(() => registro.provada(versao, implantacao));
      return banco ? banco.lido : memoria.provada(versao, implantacao);
    },
    marcarPendencia: (detalhe) => escrever((onde) => onde.marcarPendencia(detalhe)),
    limparPendencia: () => escrever((onde) => onde.limparPendencia()),
    tirar: (versao) => escrever((onde) => onde.tirar(versao)),
    aceitar: (versao) => escrever((onde) => onde.aceitar(versao)),
    retornoVisto: (marca, origem) => escrever((onde) => onde.retornoVisto(marca, origem)),
    provar: (versao, implantacao) => escrever((onde) => onde.provar(versao, implantacao)),
    // Lido do banco uma vez, ao pegar a trava: vale com ele caído.
    agora: () => registro.agora(),
  };
}

type Teste = (valor: unknown) => boolean;
const texto: Teste = (valor) => typeof valor === "string";
const textoOuNulo: Teste = (valor) => valor === null || texto(valor);
const numero: Teste = (valor) => Number.isFinite(valor);
const sim: Teste = (valor) => typeof valor === "boolean";
const um =
  (...valores: string[]): Teste =>
  (valor) =>
    valores.includes(valor as string);
const talvez =
  (teste: Teste): Teste =>
  (valor) =>
    valor === undefined || teste(valor);
const lista =
  (teste: Teste): Teste =>
  (valor) =>
    Array.isArray(valor) && valor.every(teste);
/** Nem campo a mais, nem campo de outro tipo. */
const fechado =
  (campos: Record<string, Teste>): Teste =>
  (valor) =>
    typeof valor === "object" &&
    valor !== null &&
    !Array.isArray(valor) &&
    Object.keys(valor).every((nome) => Object.hasOwn(campos, nome)) &&
    Object.entries(campos).every(([nome, teste]) =>
      teste((valor as Record<string, unknown>)[nome]),
    );

const eAnotacao = fechado({
  operacao: um("publicar", "voltar", "consertar"),
  alvo: textoOuNulo,
  anterior: textoOuNulo,
  estreia: talvez(texto),
  reprovadas: lista(texto),
  pedidos: lista(
    fechado({
      tipo: um("promover", "voltar", "retirar", "aprovar", "revogar"),
      destino: textoOuNulo,
      implantacao: talvez(texto),
      retrato: talvez(textoOuNulo),
      pedidoEm: numero,
    }),
  ),
  tirarSemNome: talvez(sim),
  ilegivel: talvez(sim),
  falta: talvez(texto),
});

export const anotacaoVazia = (): Pendencia => ({
  operacao: "consertar",
  alvo: null,
  anterior: null,
  reprovadas: [],
  pedidos: [],
});

export async function lerPendencia(registro: Registro): Promise<Pendencia | null> {
  const detalhe = await registro.pendencia();
  if (detalhe === null) return null;
  try {
    const lida: unknown = JSON.parse(detalhe);
    if (eAnotacao(lida)) return lida as Pendencia;
  } catch {
    // Cai no mesmo lugar do que se leu e não é uma anotação.
  }
  // Continua sendo pendência: bloqueia a publicação, e o conserto exige as mesmas provas.
  return { ...anotacaoVazia(), ilegivel: true };
}
