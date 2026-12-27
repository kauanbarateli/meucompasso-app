/**
 * Pré-carga do serviço no ensaio de carga (`node --import`): enquanto existir o arquivo de
 * `CARGA_MUDO`, o Google e o ClickUp simulados param de responder, como um fornecedor que aceita
 * a conexão e não devolve nada. Envolve o cadastro que o próprio serviço instala: o produto não
 * muda.
 *
 * - **Ameaça:** medir "com o fornecedor fora" sem que chamada nenhuma tenha ficado sem resposta.
 * - **Limite:** chamada de rede é a que leva sinal de prazo; cada uma fica anotada em
 *   `<CARGA_MUDO>.chamadas`, e o ensaio exige que Google e ClickUp apareçam ali.
 */
import { appendFileSync, existsSync } from "node:fs";

const CADASTRO = Symbol.for("@app/web/registro-provedores");
const MUDOS = new Set(["google", "clickup"]);

function sinalDe(argumentos: readonly unknown[]): AbortSignal | null {
  for (const um of argumentos) {
    if (um instanceof AbortSignal) return um;
    if (um instanceof Request) return um.signal;
    const dentro = um && typeof um === "object" && "sinal" in um ? um.sinal : null;
    if (dentro instanceof AbortSignal) return dentro;
  }
  return null;
}

/**
 * O que está calado, à espera do prazo. Sem isto, o `Request` que ninguém mais segura é
 * recolhido da memória, o sinal dele nunca vence e a chamada fica pendurada para sempre. Na
 * rede de verdade, quem o segura é a conexão aberta.
 */
const presos = new Set<readonly unknown[]>();

/** Só termina quando quem chamou desiste. */
const calado = (sinal: AbortSignal, argumentos: readonly unknown[]) =>
  new Promise<never>((_, recusar) => {
    if (sinal.aborted) return recusar(sinal.reason);
    presos.add(argumentos);
    sinal.addEventListener(
      "abort",
      () => {
        presos.delete(argumentos);
        recusar(sinal.reason);
      },
      { once: true },
    );
  });

export function emudecer<T>(
  servico: string,
  alvo: T,
  mudo: () => boolean,
  anotar: (servico: string) => void,
): T {
  if (typeof alvo === "function")
    return new Proxy(alvo, {
      apply(original, proprio, argumentos) {
        const sinal = mudo() ? sinalDe(argumentos) : null;
        if (!sinal) return Reflect.apply(original, proprio, argumentos);
        anotar(servico);
        return calado(sinal, argumentos);
      },
    });
  if (!alvo || typeof alvo !== "object" || Object.getPrototypeOf(alvo) !== Object.prototype)
    return alvo;
  return Object.fromEntries(
    Object.entries(alvo).map(([nome, valor]) => [nome, emudecer(servico, valor, mudo, anotar)]),
  ) as T;
}

type Cadastro = (origem: string) => readonly { servico: string }[];

export function instalar(
  alvo: object,
  mudo: () => boolean,
  anotar: (servico: string) => void,
): void {
  let cadastro: Cadastro | undefined;
  Object.defineProperty(alvo, CADASTRO, {
    get: () => cadastro,
    set: (original: Cadastro) => {
      cadastro = (origem) =>
        original(origem).map((provedor) =>
          MUDOS.has(provedor.servico)
            ? emudecer(provedor.servico, provedor, mudo, anotar)
            : provedor,
        );
    },
  });
}

const chaveDoSilencio = process.env.CARGA_MUDO;
if (chaveDoSilencio) {
  instalar(
    globalThis,
    () => existsSync(chaveDoSilencio),
    (servico) => appendFileSync(`${chaveDoSilencio}.chamadas`, `${servico}\n`),
  );
}
