/** Armazém cifrado: a chave é entregue pela sessão e nunca é gravada aqui. */
export type TelaDeRascunho = "primeira-tarefa" | "nova-tarefa" | "detalhe-tarefa";
export interface RascunhoProtegido {
  tela: TelaDeRascunho;
  registro: string | null;
  versao: number | null;
  titulo: string;
  descricao: string;
  prazo: string | null;
  hora: string | null;
}

type Armazenamento = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Entrada = { rascunho: RascunhoProtegido; vence: number };
export interface TravaDeRascunhos {
  request<T>(nome: string, trabalho: () => Promise<T>): Promise<T>;
}
const CHAVE = "rascunhos";
const GERACAO = "rascunhos-geracao";
const PRAZO = 30 * 24 * 60 * 60 * 1000;
const CAMPOS = ["tela", "registro", "versao", "titulo", "descricao", "prazo", "hora"];

function valido(valor: unknown): valor is RascunhoProtegido {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return false;
  const dado = valor as Record<string, unknown>;
  const chaves = Object.keys(dado);
  if (chaves.length !== CAMPOS.length || chaves.some((chave) => !CAMPOS.includes(chave)))
    return false;
  if (!["primeira-tarefa", "nova-tarefa", "detalhe-tarefa"].includes(String(dado.tela)))
    return false;
  if (typeof dado.titulo !== "string" || dado.titulo.length > 200) return false;
  if (typeof dado.descricao !== "string" || dado.descricao.length > 10_000) return false;
  if (dado.prazo !== null && (typeof dado.prazo !== "string" || dado.prazo.length > 10))
    return false;
  if (dado.hora !== null && (typeof dado.hora !== "string" || dado.hora.length > 5)) return false;
  if (dado.tela === "detalhe-tarefa") {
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

function base64(dados: Uint8Array): string {
  return btoa(Array.from(dados, (byte) => String.fromCharCode(byte)).join(""));
}
function bytes(texto: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(texto), (letra) => letra.charCodeAt(0));
}

/** Sem autorização, nenhum método grava. A chave não é exportada nem guardada no navegador. */
export function criarDepositoDeRascunhos({
  armazenamento,
  chave,
  autorizado = false,
  cifra,
  trava,
  agora,
}: {
  armazenamento: Armazenamento;
  chave: CryptoKey;
  autorizado?: boolean;
  cifra: Crypto;
  trava: TravaDeRascunhos;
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
  let geracao: string | null = null;
  const novaGeracao = () => base64(cifra.getRandomValues(new Uint8Array(16)));
  // A inscrição é pedida na criação: a saída posterior pode invalidar até uma aba ainda sem texto.
  const inicializacao = permitido
    ? trava.request(CHAVE, async () => {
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
    if (salvo.length > 1_000_000) return null;
    try {
      const envelope = JSON.parse(salvo) as { versao?: unknown; iv?: unknown; dados?: unknown };
      if (
        envelope.versao !== 1 ||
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
      const entradas: unknown = JSON.parse(new TextDecoder().decode(plano));
      if (
        !Array.isArray(entradas) ||
        entradas.length > 64 ||
        entradas.some(
          (entrada) =>
            !entrada ||
            typeof entrada !== "object" ||
            !valido(entrada.rascunho) ||
            typeof entrada.vence !== "number" ||
            !Number.isSafeInteger(entrada.vence),
        )
      )
        return null;
      const ativas = (entradas as Entrada[]).filter((entrada) => entrada.vence > agora());
      if (ativas.length !== entradas.length && permitido) {
        if (ativas.length) await escrever(ativas);
        else armazenamento.removeItem(CHAVE);
      }
      return ativas;
    } catch {
      // Chave de outra sessão e dado corrompido não revelam conteúdo nem sua origem.
      return null;
    }
  }
  async function escrever(entradas: Entrada[]) {
    const iv = cifra.getRandomValues(new Uint8Array(12));
    const dados = new TextEncoder().encode(JSON.stringify(entradas));
    const selado = await cifra.subtle.encrypt({ name: "AES-GCM", iv }, chave, dados);
    if (permitido)
      armazenamento.setItem(
        CHAVE,
        JSON.stringify({ versao: 1, iv: base64(iv), dados: base64(new Uint8Array(selado)) }),
      );
    return permitido;
  }
  return {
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
        };
        const entradas = await lerTudo();
        if (!entradas) return false;
        const demais = entradas.filter(
          ({ rascunho: anterior }) =>
            anterior.tela !== copia.tela || anterior.registro !== copia.registro,
        );
        if (demais.length >= 64) return false;
        return escrever([...demais, { rascunho: copia, vence: agora() + PRAZO }]);
      });
    },
    ler(tela: TelaDeRascunho, registro: string | null): Promise<RascunhoProtegido | null> {
      return serializar(async () => {
        if (!permitido) return null;
        const entradas = await lerTudo();
        return (
          entradas?.find(({ rascunho }) => rascunho.tela === tela && rascunho.registro === registro)
            ?.rascunho ?? null
        );
      });
    },
    remover(tela: TelaDeRascunho, registro: string | null): Promise<void> {
      return serializar(async () => {
        if (!permitido) return;
        const entradas = await lerTudo();
        if (!entradas) return;
        const demais = entradas.filter(
          ({ rascunho }) => rascunho.tela !== tela || rascunho.registro !== registro,
        );
        if (demais.length) await escrever(demais);
        else armazenamento.removeItem(CHAVE);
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
