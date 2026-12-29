import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cofreLiberado } from "../servidor/montagem.ts";
import { consultarNaPagina } from "../servidor/pagina.ts";
import { PaginaComConta } from "../telas/cobertura.tsx";
import { gerarMetadados, PaginaPublica } from "../telas/conheca/pagina-publica.tsx";
import { PainelIndisponivel, PainelWeb } from "../telas/painel-sob-demanda.tsx";

/** O `after` que roda a fila vive a duração desta rota: a mesma do agendador. */
export const maxDuration = 210;

/** Com sessão a descrição não aparece em lugar nenhum: a conta não é indexada. */
export const generateMetadata = gerarMetadados;

export default async function Pagina() {
  const pagina = await consultarNaPagina(
    "tarefasDeHoje",
    (await headers()).get("cookie"),
    undefined,
    "painel",
  );
  if (pagina.situacao === "sem_sessao") return <PaginaPublica />;
  if (pagina.situacao === "aceite_pendente") redirect("/aceite");
  if (pagina.situacao === "conta_suspensa") redirect("/conta-suspensa");
  if (pagina.situacao === "indisponivel") return <PainelIndisponivel />;
  const numero = (await headers()).get("x-nonce") ?? undefined;
  return (
    <PaginaComConta numero={numero}>
      <PainelWeb
        conta={pagina.conta}
        agora={pagina.agora}
        tarefasDeHoje={pagina.dados}
        minhaConta={pagina.minhaConta}
        fusoDaConta={pagina.fusoDaConta}
        preferenciaDoMenu={pagina.preferenciaDoMenu}
        perfisDoPainel={pagina.perfisDoPainel}
        exclusaoDisponivel={pagina.exclusaoDisponivel}
        {...(cofreLiberado(pagina.conta) && { cofreLiberado: true })}
      />
    </PaginaComConta>
  );
}
