import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cofreLiberado } from "../../servidor/montagem.ts";
import { consultarNaPagina } from "../../servidor/pagina.ts";
import { comVolta, voltaPara } from "../../servidor/volta.ts";
import { PainelIndisponivel, PainelWeb } from "../../telas/casca-web.tsx";
import { PaginaComConta } from "../../telas/cobertura.tsx";
import { ENDERECOS_REGISTRADOS } from "../../telas/enderecos.ts";
import { SECOES } from "../../telas/painel.ts";

/** O `after` que roda a fila vive a duração desta rota: a mesma do agendador. */
export const maxDuration = 210;

/** A casca entrega o endereço já na primeira pintura da tela registrada. */
export default async function PaginaRegistrada(props: {
  params: Promise<{ destino: string[] }>;
  searchParams?: Promise<{ conectar?: string | string[] }>;
}) {
  const enderecoInicial = `/${(await props.params).destino.join("/")}`;
  const cofre = enderecoInicial === "/cofre";
  if (
    !cofre &&
    !ENDERECOS_REGISTRADOS.includes(enderecoInicial) &&
    !SECOES.some(({ endereco }) => endereco === enderecoInicial)
  ) {
    notFound();
  }
  const cabecalhos = await headers();
  const nonceDoCofre = cabecalhos.get("x-cofre-nonce");
  const politica = cabecalhos.get("content-security-policy") ?? "";
  const numero = cofre
    ? nonceDoCofre &&
      /^[A-Za-z0-9+/]{24}$/.test(nonceDoCofre) &&
      politica.includes(`'nonce-${nonceDoCofre}'`)
      ? nonceDoCofre
      : undefined
    : (cabecalhos.get("x-nonce") ?? undefined);
  if (cofre && !numero) notFound();

  const pagina = await consultarNaPagina(
    cofre ? "situacaoDoCofre" : "tarefasDeHoje",
    cabecalhos.get("cookie"),
    cofre ? cofreLiberado : undefined,
  );
  if (
    cofre &&
    (pagina.situacao === "sem_sessao" ||
      pagina.situacao === "indisponivel" ||
      (pagina.situacao === "pronta" && !pagina.dados))
  ) {
    notFound();
  }
  const volta = voltaPara(enderecoInicial, (await props.searchParams)?.conectar);
  if (pagina.situacao === "sem_sessao") redirect(comVolta("/entrar", volta));
  if (pagina.situacao === "aceite_pendente") redirect(comVolta("/aceite", volta));
  if (pagina.situacao === "conta_suspensa") redirect("/conta-suspensa");
  if (pagina.situacao === "indisponivel") return <PainelIndisponivel />;
  return (
    <PaginaComConta {...(numero ? { numero } : {})}>
      <PainelWeb
        conta={pagina.conta}
        agora={pagina.agora}
        tarefasDeHoje={cofre ? undefined : pagina.dados}
        {...(cofre && { cofre: pagina.dados })}
        exclusaoDisponivel={pagina.exclusaoDisponivel}
        {...(cofreLiberado(pagina.conta) && { cofreLiberado: true })}
        minhaConta={pagina.minhaConta}
        fusoDaConta={pagina.fusoDaConta}
        preferenciaDoMenu={pagina.preferenciaDoMenu}
        enderecoInicial={enderecoInicial}
      />
    </PaginaComConta>
  );
}
