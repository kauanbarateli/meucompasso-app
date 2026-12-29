/** Armazém cifrado: a chave é entregue pela sessão e nunca é gravada aqui. */
export type TelaDeRascunho =
  | "primeira-tarefa"
  | "nova-tarefa"
  | "detalhe-tarefa"
  | "nova-captura"
  | "detalhe-captura"
  | "novo-compromisso"
  | "detalhe-compromisso"
  | "nova-nota"
  | "detalhe-nota";
/** A nota acima disto não é cortada: fica sem rascunho, e a tela avisa. */
export const LIMITE_DA_NOTA_NO_RASCUNHO = 200_000;
const SEM_REGISTRO: readonly string[] = [
  "primeira-tarefa",
  "nova-tarefa",
  "nova-captura",
  "novo-compromisso",
  "nova-nota",
];
const COM_REGISTRO: readonly string[] = [
  "detalhe-tarefa",
  "detalhe-captura",
  "detalhe-compromisso",
  "detalhe-nota",
];
function limiteDaDescricao(tela: string) {
  if (tela.endsWith("-nota")) return LIMITE_DA_NOTA_NO_RASCUNHO;
  return tela.includes("compromisso") ? 80_000 : 10_000;
}
export interface RascunhoProtegido {
  tela: TelaDeRascunho;
  registro: string | null;
  versao: number | null;
  titulo: string;
  descricao: string;
  prazo: string | null;
  hora: string | null;
  /** Valores vistos antes de editar, para comparar com uma versão mais nova. */
  base?: { titulo: string; descricao: string; prazo: string | null; hora: string | null };
  /**
   * Só da captura nova: os identificadores dela e do destino. Salvar depois de recarregar fala do
   * mesmo registro, e não cria outro.
   */
  envio?: { captura: string; destino: string } | { evento: string };
}

type Armazenamento = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Entrada = {
  tela: string;
  registro: string | null;
  revisao: string;
  rascunho: unknown;
  /** Fora do rascunho: a versão anterior recusa campo que não conhece nele, e ignora aqui. */
  envio?: unknown;
  vence: number;
};
export interface TravaDeRascunhos {
  request<T>(nome: string, trabalho: () => Promise<T>): Promise<T>;
}
const CHAVE = "rascunhos";
const GERACAO = "rascunhos-geracao";
const AUTORIZACAO = "rascunhos-autorizados";
const PRAZO = 30 * 24 * 60 * 60 * 1000;
const CAMPOS = ["tela", "registro", "versao", "titulo", "descricao", "prazo", "hora"];
const TELAS_CONHECIDAS = new Set<string>([...SEM_REGISTRO, ...COM_REGISTRO]);

/** Os identificadores que cada tela de criação guarda, e nenhuma outra. */
const CHAVES_DO_ENVIO: Partial<Record<string, string>> = {
  "nova-captura": "captura,destino",
  "novo-compromisso": "evento",
};

function envioValido(
  tela: unknown,
  valor: unknown,
): valor is NonNullable<RascunhoProtegido["envio"]> {
  if (!valor || typeof valor !== "object") return false;
  const envio = valor as Record<string, unknown>;
  return (
    Object.keys(envio).sort().join(",") === CHAVES_DO_ENVIO[tela as string] &&
    Object.values(envio).every((id) => typeof id === "string" && id.length > 0 && id.length <= 128)
  );
}

const conhecida = (chave: string) =>
  CAMPOS.includes(chave) || chave === "base" || chave === "envio";

/** Só ao ler um campo a mais é tolerado, para uma versão mais nova não travar esta. */
function valido(valor: unknown, lendo = false): valor is RascunhoProtegido {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return false;
  const dado = valor as Record<string, unknown>;
  const chaves = Object.keys(dado);
  if (CAMPOS.some((chave) => !chaves.includes(chave)) || (!lendo && !chaves.every(conhecida)))
    return false;
  if (dado.envio !== undefined && !envioValido(dado.tela, dado.envio)) return false;
  if (dado.base !== undefined) {
    if (
      dado.tela !== "detalhe-tarefa" ||
      !dado.base ||
      typeof dado.base !== "object" ||
      Array.isArray(dado.base)
    )
      return false;
    const base = dado.base as Record<string, unknown>;
    if (
      Object.keys(base).sort().join(",") !== "descricao,hora,prazo,titulo" ||
      typeof base.titulo !== "string" ||
      base.titulo.length > 200 ||
      typeof base.descricao !== "string" ||
      base.descricao.length > 10_000 ||
      (base.prazo !== null && (typeof base.prazo !== "string" || base.prazo.length > 10)) ||
      (base.hora !== null && (typeof base.hora !== "string" || base.hora.length > 5))
    )
      return false;
  }
  if (!SEM_REGISTRO.includes(String(dado.tela)) && !COM_REGISTRO.includes(String(dado.tela)))
    return false;
  if (typeof dado.titulo !== "string" || dado.titulo.length > 200) return false;
  if (
    typeof dado.descricao !== "string" ||
    dado.descricao.length > limiteDaDescricao(String(dado.tela))
  )
    return false;
  if (dado.prazo !== null && (typeof dado.prazo !== "string" || dado.prazo.length > 10))
    return false;
  if (dado.hora !== null && (typeof dado.hora !== "string" || dado.hora.length > 5)) return false;
  if (COM_REGISTRO.includes(String(dado.tela))) {
    return (
      typeof dado.registro === "string" &&
      dado.registro.length > 0 &&
      dado.registro.length <= 128 &&
      typeof dado.versao === "number" &&
      Number.isSafeInteger(dado.versao) &&
      dado.versao >= 0
    );
  }
  return dado.registro === null && dado.versao === null;
}

/** Em blocos: os 700 KB de uma vez, como argumentos, estouram a pilha. */
function base64(dados: Uint8Array): string {
  let binario = "";
  for (let i = 0; i < dados.length; i += 0x8000)
    binario += String.fromCharCode(...dados.subarray(i, i + 0x8000));
  return btoa(binario);
}
function bytes(texto: string): Uint8Array<ArrayBuffer> {
  const binario = atob(texto);
  const dados = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) dados[i] = binario.charCodeAt(i);
  return dados;
}

/** Reserve antes de pedir a chave: a troca de conta invalida a resposta que chegar depois. */
export async function reservarGeracaoDeRascunhos({
  armazenamento,
  trava,
  cifra,
  autorizado = false,
}: {
  armazenamento: Armazenamento;
  trava: TravaDeRascunhos;
  cifra: Crypto;
  autorizado?: boolean;
}): Promise<string | null> {
  if (!autorizado) return null;
  return trava.request(CHAVE, async () => {
    const atual = armazenamento.getItem(GERACAO);
    if (atual) return atual;
    const nova = base64(cifra.getRandomValues(new Uint8Array(16)));
    armazenamento.setItem(GERACAO, nova);
    return nova;
  });
}

/** Sem decisão expressa neste navegador, a escolha permanece desligada. */
export function navegadorAutorizado(armazenamento: Armazenamento): boolean {
  return armazenamento.getItem(AUTORIZACAO) === "sim";
}

/** Confirma só a geração da sessão para a qual a chave foi pedida. */
export async function confirmarNavegadorAutorizado({
  armazenamento,
  trava,
  geracaoEsperada,
}: {
  armazenamento: Armazenamento;
  trava: TravaDeRascunhos;
  geracaoEsperada: string;
}): Promise<boolean> {
  return trava.request(CHAVE, async () => {
    if (!geracaoEsperada || armazenamento.getItem(GERACAO) !== geracaoEsperada) return false;
    armazenamento.setItem(AUTORIZACAO, "sim");
    return true;
  });
}

/** Um pedido de saída leva a geração vista antes da rede, sem identificar a conta. */
export async function capturarGeracaoDeRascunhos({
  armazenamento,
  trava,
}: {
  armazenamento: Armazenamento;
  trava: TravaDeRascunhos;
}): Promise<string | null> {
  return trava.request(CHAVE, async () => armazenamento.getItem(GERACAO));
}

/** Uma entrada invalida abas anteriores, conservando o conteúdo que ainda pode ser retomado. */
export async function avancarGeracaoDeRascunhos({
  armazenamento,
  trava,
  cifra,
  geracaoEsperada,
}: {
  armazenamento: Armazenamento;
  trava: TravaDeRascunhos;
  cifra: Crypto;
  geracaoEsperada?: string | null;
}): Promise<string | null> {
  return trava.request(CHAVE, async () => {
    if (geracaoEsperada !== undefined && armazenamento.getItem(GERACAO) !== geracaoEsperada)
      return null;
    if (
      armazenamento.getItem(GERACAO) === null &&
      armazenamento.getItem(CHAVE) === null &&
      armazenamento.getItem(AUTORIZACAO) === null
    )
      return null;
    const nova = base64(cifra.getRandomValues(new Uint8Array(16)));
    armazenamento.setItem(GERACAO, nova);
    return nova;
  });
}

/** Na troca confirmada de conta, revoga todas as abas e remove o conteúdo cifrado. */
export async function limparRascunhosDoNavegador({
  armazenamento,
  trava,
  cifra,
  geracaoEsperada,
}: {
  armazenamento: Armazenamento;
  trava: TravaDeRascunhos;
  cifra: Crypto;
  /** Quando informada, não apaga o que uma sessão posterior já assumiu. */
  geracaoEsperada?: string | null;
}): Promise<boolean> {
  return trava.request(CHAVE, async () => {
    const atual = armazenamento.getItem(GERACAO);
    if (geracaoEsperada !== undefined && atual !== geracaoEsperada) return false;
    if (
      atual !== null ||
      armazenamento.getItem(CHAVE) !== null ||
      armazenamento.getItem(AUTORIZACAO) !== null
    ) {
      armazenamento.setItem(GERACAO, base64(cifra.getRandomValues(new Uint8Array(16))));
      armazenamento.removeItem(CHAVE);
      armazenamento.removeItem(AUTORIZACAO);
    }
    return true;
  });
}

/** A gaveta, a revisão que a instância viu nela e o texto que gravou ou leu ali. */
type Observacao = readonly [gaveta: string, revisao: string | null, texto?: string | undefined];

/** Sem autorização, nenhum método grava. A chave não é exportada nem guardada no navegador. */
export function criarDepositoDeRascunhos({
  armazenamento,
  chave,
  autorizado = false,
  cifra,
  trava,
  geracaoEsperada,
  observacoesIniciais = [],
  agora,
}: {
  armazenamento: Armazenamento;
  chave: CryptoKey;
  autorizado?: boolean;
  cifra: Crypto;
  trava: TravaDeRascunhos;
  geracaoEsperada?: string;
  observacoesIniciais?: readonly Observacao[];
  agora: () => number;
}) {
  if (
    chave.extractable ||
    chave.algorithm.name !== "AES-GCM" ||
    !chave.usages.includes("encrypt") ||
    !chave.usages.includes("decrypt")
  ) {
    throw new Error("A chave do rascunho precisa ser uma chave de sessão não exportável.");
  }
  let permitido = autorizado;
  const instanciaAte = agora() + PRAZO;
  const observadas = new Map<string, string | null>(
    observacoesIniciais.map(([onde, revisao]): [string, string | null] => [onde, revisao]),
  );
  /** O texto que esta instância gravou ou leu por último em cada gaveta. Só em memória. */
  const vistos = new Map<string, string>(
    observacoesIniciais.flatMap(([onde, , texto]): [string, string][] =>
      texto === undefined ? [] : [[onde, texto]],
    ),
  );
  const textoDe = ({ titulo, descricao, prazo, hora }: RascunhoProtegido) =>
    JSON.stringify([titulo, descricao, prazo, hora]);
  const local = (tela: TelaDeRascunho, registro: string | null) => JSON.stringify([tela, registro]);
  let geracao: string | null = null;
  const novaGeracao = () => base64(cifra.getRandomValues(new Uint8Array(16)));
  // A inscrição é pedida na criação: a saída posterior pode invalidar até uma aba ainda sem texto.
  const inicializacao = permitido
    ? trava.request(CHAVE, async () => {
        // A reserva antecede o pedido de chave; não a substitua se a sessão mudou.
        if (geracaoEsperada !== undefined) {
          geracao = geracaoEsperada;
          return;
        }
        geracao = armazenamento.getItem(GERACAO);
        if (!geracao) {
          geracao = novaGeracao();
          armazenamento.setItem(GERACAO, geracao);
        }
      })
    : Promise.resolve();
  void inicializacao.catch(() => {});
  let fila: Promise<void> = Promise.resolve();
  function serializar<T>(operacao: () => Promise<T>): Promise<T> {
    const resultado = fila.then(async () => {
      await inicializacao;
      return trava.request(CHAVE, async () => {
        if (permitido && (!geracao || armazenamento.getItem(GERACAO) !== geracao)) {
          permitido = false;
        } else if (permitido && agora() >= instanciaAte) {
          // Antes de encerrar a instância, retire os textos cujo prazo venceu.
          await lerTudo();
          permitido = false;
        }
        return operacao();
      });
    });
    fila = resultado.then(
      () => {},
      () => {},
    );
    return resultado;
  }
  async function lerTudo(): Promise<Entrada[] | null> {
    const salvo = armazenamento.getItem(CHAVE);
    if (salvo === null) return [];
    if (salvo.length > 1_000_000) throw new Error("Rascunhos excedem o limite de leitura.");
    const entradas = await decifrar(salvo);
    if (!entradas) return null;
    // Tela futura conserva seu registro até uma versão capaz de interpretá-lo.
    const ativas = entradas.filter(
      (entrada) => !TELAS_CONHECIDAS.has(entrada.tela) || entrada.vence > agora(),
    );
    if (ativas.length !== entradas.length && permitido) {
      if (ativas.length) await escrever(ativas);
      else armazenamento.removeItem(CHAVE);
    }
    return ativas;
  }
  async function decifrar(salvo: string): Promise<Entrada[] | null> {
    try {
      const envelope = JSON.parse(salvo) as { versao?: unknown; iv?: unknown; dados?: unknown };
      if (typeof envelope.versao === "number" && envelope.versao !== 1 && envelope.versao !== 2)
        throw new Error("Versão de rascunhos não reconhecida.");
      if (
        (envelope.versao !== 1 && envelope.versao !== 2) ||
        typeof envelope.iv !== "string" ||
        typeof envelope.dados !== "string"
      )
        return null;
      const iv = bytes(envelope.iv);
      if (iv.length !== 12) return null;
      const plano = await cifra.subtle.decrypt(
        { name: "AES-GCM", iv },
        chave,
        bytes(envelope.dados),
      );
      let bruto: unknown;
      try {
        bruto = JSON.parse(new TextDecoder().decode(plano));
      } catch {
        throw new Error("Conteúdo cifrado não reconhecido.");
      }
      if (!Array.isArray(bruto) || bruto.length > 256)
        throw new Error("Conteúdo cifrado não reconhecido.");
      const entradas: Entrada[] = [];
      for (const item of bruto) {
        if (
          !item ||
          typeof item !== "object" ||
          typeof item.vence !== "number" ||
          !Number.isSafeInteger(item.vence)
        )
          throw new Error("Registro cifrado não reconhecido.");
        if (envelope.versao === 1) {
          if (!valido(item.rascunho, true)) throw new Error("Rascunho legado não reconhecido.");
          entradas.push({
            tela: item.rascunho.tela,
            registro: item.rascunho.registro,
            revisao: "legado",
            rascunho: item.rascunho,
            vence: item.vence,
          });
          continue;
        }
        if (typeof item.revisao !== "string" || !item.revisao || item.revisao.length > 64)
          throw new Error("Revisão cifrada não reconhecida.");
        const tela = item.tela;
        const registro = item.registro;
        if (
          typeof tela !== "string" ||
          !tela ||
          tela.length > 128 ||
          (registro !== null && (typeof registro !== "string" || registro.length > 128))
        )
          throw new Error("Registro de rascunho não reconhecido.");
        if (!TELAS_CONHECIDAS.has(tela)) {
          entradas.push(item as Entrada);
          continue;
        }
        const localValido =
          (COM_REGISTRO.includes(String(tela)) &&
            typeof registro === "string" &&
            registro.length > 0 &&
            registro.length <= 128) ||
          (SEM_REGISTRO.includes(String(tela)) && registro === null);
        if (!localValido) throw new Error("Registro de rascunho não reconhecido.");
        if (
          item.rascunho !== null &&
          (!valido(item.rascunho, true) ||
            item.rascunho.tela !== tela ||
            item.rascunho.registro !== registro)
        )
          throw new Error("Formato de rascunho não reconhecido.");
        entradas.push(item as Entrada);
      }
      return entradas;
    } catch (erro) {
      // Só dados inválidos ou uma chave diferente permitem descartar o conteúdo.
      if (
        erro instanceof Error &&
        ["SyntaxError", "InvalidCharacterError", "OperationError"].includes(erro.name)
      )
        return null;
      throw erro;
    }
  }
  async function escrever(entradas: Entrada[], chaveDeGravacao = chave) {
    const iv = cifra.getRandomValues(new Uint8Array(12));
    const dados = new TextEncoder().encode(JSON.stringify(entradas));
    if (dados.byteLength > 700_000) return false;
    const selado = await cifra.subtle.encrypt({ name: "AES-GCM", iv }, chaveDeGravacao, dados);
    if (permitido)
      armazenamento.setItem(
        CHAVE,
        JSON.stringify({ versao: 2, iv: base64(iv), dados: base64(new Uint8Array(selado)) }),
      );
    return permitido;
  }
  return {
    /** Revisões aleatórias e o texto visto, em memória, para o controle de concorrência. */
    observacoes(): Observacao[] {
      return [...observadas].map(
        ([onde, revisao]): Observacao => [onde, revisao, vistos.get(onde)],
      );
    },
    /** Regrava com a chave nova sob a mesma trava e invalida todas as instâncias anteriores. */
    trocarChave(nova: CryptoKey): Promise<boolean> {
      return serializar(async () => {
        if (
          !permitido ||
          nova.extractable ||
          nova.algorithm.name !== "AES-GCM" ||
          !nova.usages.includes("encrypt") ||
          !nova.usages.includes("decrypt")
        )
          return false;
        const entradas = await lerTudo();
        if (!entradas) return false;
        const anterior = armazenamento.getItem(CHAVE);
        const geracaoAnterior = geracao;
        if (!(await escrever(entradas, nova))) return false;
        try {
          armazenamento.setItem(GERACAO, novaGeracao());
        } catch (erro) {
          // A gravação anterior ainda usa a chave que esta instância tem em memória.
          if (anterior === null) armazenamento.removeItem(CHAVE);
          else armazenamento.setItem(CHAVE, anterior);
          geracao = geracaoAnterior;
          throw erro;
        }
        permitido = false;
        return true;
      });
    },
    limparIlegivel(): Promise<boolean> {
      return serializar(async () => {
        if (!permitido) return false;
        if (armazenamento.getItem(CHAVE) !== null && (await lerTudo()) === null)
          armazenamento.removeItem(CHAVE);
        return true;
      });
    },
    gravar(rascunho: RascunhoProtegido): Promise<boolean> {
      return serializar(async () => {
        if (!permitido) return false;
        if (!valido(rascunho)) throw new Error("Este campo ou tela não pode virar rascunho.");
        const copia: RascunhoProtegido = {
          tela: rascunho.tela,
          registro: rascunho.registro,
          versao: rascunho.versao,
          titulo: rascunho.titulo,
          descricao: rascunho.descricao,
          prazo: rascunho.prazo,
          hora: rascunho.hora,
          ...(rascunho.base ? { base: { ...rascunho.base } } : {}),
        };
        const entradas = await lerTudo();
        if (!entradas) return false;
        const identificador = local(copia.tela, copia.registro);
        const atual = entradas.find(
          (entrada) => entrada.tela === copia.tela && entrada.registro === copia.registro,
        );
        // Outra aba mexeu na gaveta. Só passa quando ela a deixou vazia e o texto não é o que
        // esta já tinha ali: nada é sobrescrito, e o que foi salvo ou descartado não volta.
        const mudou = (atual?.revisao ?? null) !== (observadas.get(identificador) ?? null);
        if (mudou && (atual?.rascunho !== null || vistos.get(identificador) === textoDe(copia)))
          return false;
        const demais = entradas.filter(
          (entrada) => entrada.tela !== copia.tela || entrada.registro !== copia.registro,
        );
        if (demais.length >= 256) {
          // Só marcas sem texto podem sair. Uma geração nova impede abas antigas de recriá-las.
          let maisAntiga = -1;
          for (let i = 0; i < demais.length; i++) {
            const entrada = demais[i];
            if (!entrada || entrada.rascunho !== null) continue;
            if (maisAntiga < 0 || entrada.vence < (demais[maisAntiga]?.vence ?? Infinity))
              maisAntiga = i;
          }
          if (maisAntiga < 0) return false;
          demais.splice(maisAntiga, 1);
          geracao = novaGeracao();
          armazenamento.setItem(GERACAO, geracao);
        }
        const revisao = novaGeracao();
        const gravou = await escrever([
          ...demais,
          {
            tela: copia.tela,
            registro: copia.registro,
            revisao,
            rascunho: copia,
            ...(rascunho.envio ? { envio: { ...rascunho.envio } } : {}),
            vence: agora() + PRAZO,
          },
        ]);
        if (gravou) {
          observadas.set(identificador, revisao);
          vistos.set(identificador, textoDe(copia));
        }
        return gravou;
      });
    },
    ler(tela: TelaDeRascunho, registro: string | null): Promise<RascunhoProtegido | null> {
      return serializar(async () => {
        if (!permitido) return null;
        const entradas = await lerTudo();
        if (!entradas) return null;
        const encontrada = entradas.find(
          (entrada) => entrada.tela === tela && entrada.registro === registro,
        );
        observadas.set(local(tela, registro), encontrada?.revisao ?? null);
        const guardado = encontrada?.rascunho;
        if (!valido(guardado, true)) return null;
        vistos.set(local(tela, registro), textoDe(guardado));
        // Só o que esta versão conhece; o resto fica onde está.
        const lido = Object.fromEntries(
          Object.entries(guardado).filter(([chave]) => conhecida(chave)),
        ) as unknown as RascunhoProtegido;
        return envioValido(tela, encontrada?.envio) ? { ...lido, envio: encontrada.envio } : lido;
      });
    },
    remover(tela: TelaDeRascunho, registro: string | null): Promise<boolean> {
      return serializar(async () => {
        if (!permitido) return false;
        const entradas = await lerTudo();
        if (!entradas) return false;
        const identificador = local(tela, registro);
        const atual = entradas.find(
          (entrada) => entrada.tela === tela && entrada.registro === registro,
        );
        if (!atual) {
          observadas.set(identificador, null);
          return true;
        }
        // Não avance a revisão observada: isso permitiria recriar o texto antigo.
        if (atual.rascunho === null) return true;
        if ((observadas.get(identificador) ?? null) !== atual.revisao) return false;
        const demais = entradas.filter(
          (entrada) => entrada.tela !== tela || entrada.registro !== registro,
        );
        const revisao = novaGeracao();
        // A marca cifrada não guarda o texto: impede uma aba antiga de recriá-lo.
        const apagou = await escrever([
          ...demais,
          { tela, registro, revisao, rascunho: null, vence: agora() + PRAZO },
        ]);
        if (apagou) observadas.set(identificador, revisao);
        return apagou;
      });
    },
    apagar(): Promise<void> {
      permitido = false;
      return serializar(async () => {
        // Uma aba antiga não apaga o que outra sessão gravou depois da saída.
        if (geracao && armazenamento.getItem(GERACAO) === geracao) {
          armazenamento.setItem(GERACAO, novaGeracao());
          armazenamento.removeItem(CHAVE);
        }
      });
    },
  };
}
