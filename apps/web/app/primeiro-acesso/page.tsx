import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cofreLiberado } from "../../servidor/montagem.ts";
import { consultarNaPagina } from "../../servidor/pagina.ts";
import { PainelIndisponivel, PrimeiroAcessoWeb } from "../../telas/casca-web.tsx";
import { PaginaComConta } from "../../telas/cobertura.tsx";

/** O `after` que roda a fila vive a duração desta rota: a mesma do agendador. */
export const maxDuration = 210;

export default async function Pagina({
  searchParams,
}: {
  searchParams?: Promise<{ origem?: string }>;
} = {}) {
  const pagina = await consultarNaPagina("tarefasDeHoje", (await headers()).get("cookie"));
  if (pagina.situacao === "sem_sessao") redirect("/entrar");
  if (pagina.situacao === "aceite_pendente") redirect("/aceite");
  if (pagina.situacao === "conta_suspensa") redirect("/conta-suspensa");
  if (pagina.situacao === "indisponivel") return <PainelIndisponivel />;
  const numero = (await headers()).get("x-nonce") ?? undefined;
  // A marca só escolhe o que a tela diz ao terminar: nada é levado nem devolvido por ela.
  const doAplicativo = (await searchParams)?.origem === "app";
  return (
    <PaginaComConta numero={numero}>
      <PrimeiroAcessoWeb
        conta={pagina.conta}
        agora={pagina.agora}
        tarefasDeHoje={pagina.dados}
        minhaConta={pagina.minhaConta}
        fusoDaConta={pagina.fusoDaConta}
        exclusaoDisponivel={pagina.exclusaoDisponivel}
        doAplicativo={doAplicativo}
        {...(cofreLiberado(pagina.conta) && { cofreLiberado: true })}
      />
    </PaginaComConta>
  );
}
