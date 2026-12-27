import { instante } from "@app/base/tempo";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { montagem } from "../../servidor/montagem.ts";
import { ContaSuspensa } from "../../telas/excluir-conta.tsx";

export default async function Pagina() {
  const { identidade, origem, relogio } = montagem();
  const cookie = (await headers()).get("cookie") ?? "";
  const sessao = await identidade.sessaoDe(
    new Request(origem, { headers: { cookie } }),
    instante(relogio.agora()),
    { renovar: false },
  );
  if (sessao?.canal !== "web") redirect("/entrar");
  return <ContaSuspensa conta={sessao.titular} />;
}
