import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Canal, ComandoComImpedimento, Contexto, Entidade } from "@app/servidor/modulo";
import { alterarFonte, autorizarFonte, fonteDoFormato } from "../contrato.ts";
import { chaveDaFonte } from "../dominio.ts";
import { corresponde, fontesDisponiveis, permissoesDaIa, porFonte } from "./fontes.ts";
import type { PoliticaDaIa } from "./politica.ts";

const tipo = "permissaoDaIa";
const indisponivel = { code: "fonte_indisponivel", message: "Esta fonte está indisponível." };
const desatualizada = {
  code: "politica_desatualizada",
  message: "As informações sobre o uso mudaram. Atualize os Ajustes para conferir.",
};

function daConta({ banco, titular }: Contexto, id: Id) {
  return banco
    .selectFrom("ai_permissions")
    .selectAll()
    .where("owner_id", "=", titular)
    .where("id", "=", id);
}

export function comandosDaIa(
  politica: PoliticaDaIa,
  /** As regras pessoais que dependem da fonte param junto com a autorização. */
  aoRetirar?: (contexto: Contexto, fonte: string) => Promise<void>,
) {
  const entidade: Entidade = {
    tipo,
    async ler(contexto, id) {
      const linha = await daConta(contexto, id).executeTakeFirst();
      return linha
        ? {
            versao: linha.version as number,
            campos: { enabled: linha.enabled, policy: linha.policy },
            canal: linha.changed_channel as Canal,
            alteradoEm: instante((linha.changed_at as Date).toISOString()),
          }
        : null;
    },
    async inserir(contexto, id, { campos, agora, versao, canal }) {
      const { source, policy } = autorizarFonte.parse(campos);
      const fonte = fonteDoFormato(source);
      const fontes = porFonte(await fontesDisponiveis(politica, contexto, true));
      const disponivel = fontes.get(chaveDaFonte(fonte));
      if (!disponivel) throw new Error("Fonte indisponível.");
      await contexto.banco
        .insertInto("ai_permissions")
        .values({
          id,
          owner_id: contexto.titular,
          enabled: true,
          policy,
          version: versao,
          source_module: "modulo" in fonte ? fonte.modulo : null,
          connection_id: "conexao" in fonte ? fonte.conexao : null,
          connection_generation: disponivel.geracao,
          changed_at: agora,
          changed_channel: canal,
        })
        .execute();
    },
    async atualizar(contexto, id, { campos, agora, versao, canal }) {
      const pedido = alterarFonte.parse(campos);
      const { enabled } = pedido;
      const linha = (await permissoesDaIa(contexto)).find((permissao) => permissao.id === id);
      if (!linha) throw new Error("Permissão indisponível.");
      const disponivel = enabled
        ? (await fontesDisponiveis(politica, contexto, true)).find((fonte) =>
            corresponde(linha, fonte),
          )
        : undefined;
      if (enabled && !disponivel) throw new Error("Fonte indisponível.");
      await contexto.banco
        .updateTable("ai_permissions")
        .set({
          enabled,
          version: versao,
          changed_at: agora,
          changed_channel: canal,
          ...(pedido.enabled && {
            policy: pedido.policy,
            connection_generation: disponivel?.geracao,
          }),
        })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .execute();
      if (!enabled && linha.source_module) await aoRetirar?.(contexto, linha.source_module);
    },
    async remover() {
      throw new Error("Use os Ajustes para retirar a autorização.");
    },
  };

  const autorizarFonteDaIa: ComandoComImpedimento = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.escrever",
    operacao: "criar",
    campos: autorizarFonte,
    entidade,
    async impedimento(contexto, _id, campos) {
      const pedido = autorizarFonte.parse(campos);
      if (pedido.policy !== politica.configuracao?.politica) return desatualizada;
      const fontes = porFonte(await fontesDisponiveis(politica, contexto, true));
      const disponivel = fontes.get(chaveDaFonte(fonteDoFormato(pedido.source)));
      if (!disponivel?.ler) return indisponivel;
      return (await permissoesDaIa(contexto)).some((linha) => corresponde(linha, disponivel))
        ? { code: "fonte_existente", message: "Esta fonte já está nos Ajustes. Atualize a tela." }
        : null;
    },
  };

  const alterarFonteDaIa: ComandoComImpedimento = {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "assistente.escrever",
    operacao: "editar",
    campos: alterarFonte,
    entidade,
    async impedimento(contexto, id, campos) {
      const pedido = alterarFonte.parse(campos);
      if (!pedido.enabled) return null;
      if (!pedido.policy || pedido.policy !== politica.configuracao?.politica) return desatualizada;
      const linha = (await permissoesDaIa(contexto)).find((permissao) => permissao.id === id);
      const fontes = await fontesDisponiveis(politica, contexto, true);
      return linha && fontes.some((fonte) => fonte.ler && corresponde(linha, fonte))
        ? null
        : indisponivel;
    },
  };

  return { autorizarFonteDaIa, alterarFonteDaIa };
}
