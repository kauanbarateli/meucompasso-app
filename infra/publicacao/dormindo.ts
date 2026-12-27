/**
 * Um banco que dorme, na frente de um Postgres de verdade: adormecido, derruba as conexões e
 * segura a primeira que chegar pelo tempo de acordar. O padrão é o pior primeiro pedido medido
 * no Neon em PR-03 (2,17 s), arredondado para cima.
 */
import { connect, createServer, type Socket } from "node:net";

export const ACORDAR_MS = 2200;

export async function bancoDormindo(
  { porta: destino, escutar = 0 }: { porta: number; escutar?: number },
  atrasoMs = ACORDAR_MS,
) {
  const abertas = new Set<Socket>();
  let acordado = Promise.resolve();
  let dormindo = false;

  const servidor = createServer((cliente) => {
    if (dormindo) {
      dormindo = false;
      acordado = new Promise((pronto) => setTimeout(pronto, atrasoMs));
    }
    abertas.add(cliente);
    cliente.on("error", () => cliente.destroy());
    cliente.on("close", () => abertas.delete(cliente));
    acordado.then(() => {
      if (cliente.destroyed) return;
      const banco = connect(destino, "127.0.0.1");
      banco.on("error", () => cliente.destroy());
      cliente.on("close", () => banco.destroy());
      banco.on("close", () => cliente.destroy());
      cliente.pipe(banco).pipe(cliente);
    });
  });
  await new Promise<void>((pronto) => servidor.listen(escutar, "127.0.0.1", pronto));
  const endereco = servidor.address();

  return {
    porta: typeof endereco === "object" ? (endereco?.port ?? 0) : 0,
    /** Como o Neon ao suspender: as conexões abertas caem. */
    adormecer() {
      dormindo = true;
      for (const conexao of abertas) conexao.destroy();
    },
    /** Falso desde a primeira conexão que chegou depois de adormecer. */
    dorme: () => dormindo,
    async fechar() {
      for (const conexao of abertas) conexao.destroy();
      await new Promise<void>((pronto) => servidor.close(() => pronto()));
    },
  };
}
