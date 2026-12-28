/**
 * Prazo vezes quatro, num lugar só. O prazo padrão, o dos ganchos e o escrito no próprio teste
 * passam todos por `withTimeout`, dentro do Vitest, e não há opção pública que alargue o último.
 * Carregado por `vitest.config.ts` só com `VERIFICAR_COM_FOLGA=1`.
 *
 * Depende do texto de uma função do Vitest: se uma versão nova a mudar, a folga deixa de valer e
 * `infra/publicacao/tests/folga.test.ts` cai.
 */
import { registerHooks } from "node:module";

const ALVO = "function withTimeout(fn, timeout, isHook = false, stackTraceError, onTimeout) {";

registerHooks({
  load(url, contexto, seguinte) {
    const carregado = seguinte(url, contexto);
    if (!url.includes("/vitest/dist/chunks/")) return carregado;
    const fonte = String(carregado.source);
    if (!fonte.includes(ALVO)) return carregado;
    Reflect.set(globalThis, "folgaDePrazoAplicada", true);
    return { ...carregado, source: fonte.replace(ALVO, `${ALVO}\n\ttimeout *= 4;`) };
  },
});
