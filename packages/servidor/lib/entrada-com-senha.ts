import { AsyncLocalStorage } from "node:async_hooks";
import { kyselyAdapter } from "@better-auth/kysely-adapter";
import { APIError, type DBAdapter, type DBAdapterInstance } from "better-auth";
import { verifyPassword } from "better-auth/crypto";
import { type Kysely, sql } from "kysely";

const credencialVerificada = new AsyncLocalStorage<{ derivado?: string }>();

export const comProvaDaSenha = <T>(entrar: () => Promise<T>) =>
  credencialVerificada.run({}, entrar);

export async function verificarSenha(dados: { hash: string; password: string }) {
  const certa = await verifyPassword(dados);
  const prova = credencialVerificada.getStore();
  if (certa && prova) prova.derivado = dados.hash;
  return certa;
}

export function bancoComProvaDaSenha(banco: Kysely<unknown>): DBAdapterInstance {
  return (opcoes) => {
    const adaptar = (conexao: Kysely<unknown>) =>
      kyselyAdapter(conexao.withSchema("identity"), { type: "postgres" })(opcoes);
    const ligar = (conexao: Kysely<unknown>, emTransacao = false): DBAdapter => {
      const adapter = adaptar(conexao);
      const create: DBAdapter["create"] = async <T extends Record<string, unknown>, R = T>(
        pedido: Parameters<DBAdapter["create"]>[0] & { data: Omit<T, "id"> },
      ): Promise<R> => {
        const prova = credencialVerificada.getStore();
        if (pedido.model !== "session" || !prova) return adapter.create<T, R>(pedido);

        const gravar = async (tx: Kysely<unknown>, destino: DBAdapter): Promise<R> => {
          const { userId: titular } = pedido.data as { userId?: unknown };
          const atual =
            typeof titular === "string" &&
            prova.derivado &&
            (
              await sql`
            SELECT 1 FROM identity.account
            WHERE "userId" = ${titular} AND "accountId" = ${titular}
              AND "providerId" = 'credential' AND password = ${prova.derivado}
            FOR SHARE
          `.execute(tx)
            ).rows.length;
          if (!atual) {
            throw APIError.from("UNAUTHORIZED", {
              code: "INVALID_EMAIL_OR_PASSWORD",
              message: "Invalid email or password",
            });
          }
          return destino.create<T, R>(pedido);
        };

        // O cálculo da senha fica fora da transação. A trava só cobre conferir o derivado ainda
        // vigente e gravar a sessão. A troca ou observa a sessão pronta ou torna a prova antiga.
        return emTransacao
          ? gravar(conexao, adapter)
          : conexao.transaction().execute((tx) => gravar(tx, adaptar(tx)));
      };
      return {
        ...adapter,
        create,
        transaction: (executar) =>
          emTransacao
            ? executar(ligar(conexao, true))
            : conexao.transaction().execute((tx) => executar(ligar(tx, true))),
      };
    };
    return ligar(banco);
  };
}
