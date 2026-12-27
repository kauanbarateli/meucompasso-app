import { instante } from "@app/base/tempo";
import { exclusaoPendente } from "@app/servidor/banco";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { dataPorExtenso } from "../../servidor/data-por-extenso.ts";
import { montagem } from "../../servidor/montagem.ts";
import { ContaSuspensa } from "../../telas/excluir-conta.tsx";

export default async function Pagina() {
  const { banco, identidade, origem, relogio } = montagem();
  const cookie = (await headers()).get("cookie") ?? "";
  const sessao = await identidade.sessaoDe(
    new Request(origem, { headers: { cookie } }),
    instante(relogio.agora()),
    { renovar: false },
  );
  if (sessao?.canal !== "web") redirect("/entrar");
  const pedido = await exclusaoPendente(banco, sessao.titular);
  if (!pedido) redirect("/");
  return (
    <ContaSuspensa
      conta={sessao.titular}
      prazo={dataPorExtenso(pedido.prazo, pedido.fuso)}
      encerrado={Date.parse(relogio.agora()) > pedido.prazo.getTime()}
    />
  );
}
