import { describe, expect, test } from "vitest";
import { type Contagem, simular } from "./simulacao.ts";

/** Número reduzido, para `pnpm verificar`. A bateria completa é `pnpm --filter @app/sync bateria`. */
const SEQUENCIAS = 120;

describe("sequências sorteadas de falhas", () => {
  // Leva um segundo; a folga é para a máquina carregada.
  test(`${SEQUENCIAS} sequências sem violar invariante, passando por cada tipo de falha`, {
    timeout: 30_000,
  }, async () => {
    const contagem: Contagem = {};
    for (let semente = 1; semente <= SEQUENCIAS; semente++) {
      await simular(semente, 120, contagem);
    }

    // Sem isto, uma bateria que não exercita nada passaria calada.
    for (const falha of [
      "pedidos perdidos",
      "respostas perdidas",
      "pedidos repetidos",
      "respostas antigas no lugar da nova",
      "pedidos que chegaram depois da queda",
      "quedas antes de gravar",
      "processos fechados",
      "restaurações",
      "limpezas do servidor",
      "sessões revogadas",
      "trocas de conta",
      "relógio do aparelho mexido",
      "estado conflito",
      "estado corrigir",
      "estado conferir",
      "estado rascunho",
      "escolha enviar",
      "escolha descartar",
      "mudanças diretas pela web",
      "ações por tela antiga",
      "escolhas por cartão antigo",
      "motores encerrados",
      "motores deixados para trás",
      "recusas sem recibo modulo_desativado",
      "recusas sem recibo invalido",
      "recusas sem recibo sem_permissao",
      "recusas sem recibo indisponivel",
      "lotes recusados por limite",
      "recebido que voltou a pendente",
      "estado atencao",
    ]) {
      expect(contagem[falha] ?? 0, falha).toBeGreaterThan(0);
    }
  });
});
