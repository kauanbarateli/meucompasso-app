import { abrirAmbiente } from "@app/testes/ambiente";
import { expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

it("a versão anterior cria, lê e edita com exemplares das duas colunas novas", async () => {
  const banco = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  try {
    const a = await banco.pessoa();
    const id = banco.novoId();
    expect((await a.comando("criarProjeto", {entity_id:id, changes:{name:{next:"Oficina"}}})).corpo.receipt.result).toBe("applied");
    for (const cena of ["farol","dunas","aurora","trem","garca","baloes","casario","baleia"]) {
      await banco.comoAdmin("UPDATE account_profiles SET panel_cover_choice='gravura_1', panel_cover_scene=$2 WHERE owner_id=$1",[a.titular,cena]);
      await banco.comoAdmin("UPDATE projects SET cover_scene=$2 WHERE owner_id=$1",[a.titular,cena]);
      expect((await a.consulta("capaDoPainel")).corpo.data.choice).toBe("gravura_1");
      expect((await a.consulta("projetos")).corpo.data.projetos[0].nome).toBe("Oficina");
      expect(await banco.comoAdmin("SELECT fields->>'scene' AS cena, fields->>'choice' AS escolha FROM sync_panel_cover WHERE owner_id=$1",[a.titular])).toEqual([{cena,escolha:"gravura_1"}]);
    }
    expect((await a.comando("editarProjeto",{entity_id:id, observed_version:1, changes:{name:{seen:"Oficina",next:"Ateliê"}}})).corpo.receipt.result).toBe("applied");
    expect(await banco.comoAdmin("SELECT name,cover_scene FROM projects WHERE owner_id=$1",[a.titular])).toEqual([{name:"Ateliê",cover_scene:"baleia"}]);
  } finally { await banco.fechar(); }
});
