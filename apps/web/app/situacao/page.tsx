import { lerProduto } from "@app/base/produto";
import { montagem, NOMES_DOS_ALVOS } from "../../servidor/montagem.ts";
import { PaginaDeSituacao } from "../../telas/situacao.tsx";

export const metadata = { title: `Situação do serviço · ${lerProduto().nome}` };

export const dynamic = "force-dynamic";

export default async function Pagina() {
  // A leitura fica guardada por segundos: recarregar a página não vira consulta a cada vez.
  const desligados = await Promise.resolve()
    .then(() => montagem().fontes.interruptores?.desligados() ?? null)
    .catch(() => null);
  return (
    <PaginaDeSituacao
      desligados={desligados}
      nomes={NOMES_DOS_ALVOS}
      agora={new Date().toISOString()}
    />
  );
}
