import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { ComandoComImpedimento } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { comAcessoDoConector, geracaoDoConteudo } from "./conteudo.ts";
import {
  type AcessoRecusado,
  acessoEmDia,
  chamarODrive,
  esperaPedida,
  renovarRecusado,
} from "./drive-na-origem.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_DRIVE_AMPLO, GOOGLE } from "./google-constantes.ts";
import { lerConexao, travarContas } from "./linhas.ts";

const campos = z.strictObject({
  connection_id: z.uuid(),
  external_id: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
});
const resposta = z.discriminatedUnion("situacao", [
  z.object({ situacao: z.literal("indisponivel") }),
  z.object({
    situacao: z.literal("disponivel"),
    arquivo: z.object({ id: z.string(), pasta: z.boolean() }),
  }),
]);
export function registrarArquivoGoogle(fontes: FontesDoModulo): ComandoComImpedimento {
  return {
    soNoAplicativo: true,
    operacao: "criar",
    campos,
    sigilosos: ["external_id"],
    /** A origem confirma o arquivo sem transação aberta. O que volta é a autorização usada. */
    async conferirAntes(ler, gravar, _id, valores) {
      const { connection_id, external_id } = campos.parse(valores);
      const conexao = connection_id as Id;
      const provedor = fontes.provedores.get(GOOGLE);
      const lerArquivo = provedor?.lerArquivoDrive;
      if (!provedor || !lerArquivo) return null;
      let conferida: number | null = null;
      const recusadas: AcessoRecusado[] = [];
      let espera = false;
      await acessoEmDia(fontes, ler, gravar, conexao);
      await comAcessoDoConector(
        fontes.segredos,
        ler,
        { conexao, permissao: CONSULTAR_DRIVE_AMPLO },
        async (acesso, geracao) => {
          const chamada = await chamarODrive(
            provedor,
            "conferir_arquivo_drive",
            fontes,
            (sinal) => lerArquivo(acesso, external_id, sinal),
            resposta,
          );
          if (chamada.recusada) recusadas.push({ geracao, acesso });
          espera = chamada.espera;
          const { lido } = chamada;
          if (
            lido?.situacao === "disponivel" &&
            !lido.arquivo.pasta &&
            lido.arquivo.id === external_id
          )
            conferida = geracao;
        },
        fontes.exigirConector,
      );
      for (const usado of recusadas) await renovarRecusado(fontes, gravar, conexao, usado);
      if (espera) throw esperaPedida();
      return conferida;
    },
    async impedimento(contexto, _id, valores, conferido) {
      const entrada = campos.parse(valores);
      const conexao = entrada.connection_id as Id;
      await travarContas(contexto);
      const conta = await lerConexao(contexto, conexao, "escrita");
      const alvo = { conexao, permissao: CONSULTAR_DRIVE_AMPLO };
      const geracao = await geracaoDoConteudo(contexto, alvo);
      const provedor = fontes.provedores.get(GOOGLE);
      if (
        !conta ||
        conta.servico !== GOOGLE ||
        geracao === null ||
        !provedor?.navegarDrive ||
        !provedor.lerArquivoDrive
      )
        return { code: "sem_permissao", message: "A conta não permite consultar este arquivo." };
      const existente = await contexto.banco
        .selectFrom("google_drive_items")
        .select("id")
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", conexao)
        .where("external_id", "=", entrada.external_id)
        .executeTakeFirst();
      if (existente) return { code: "ja_existe", message: "Este arquivo já foi escolhido." };
      // Só vale o que a origem confirmou com a mesma autorização que está gravada agora.
      if (conferido !== geracao)
        return { code: "sem_permissao", message: "A conta não alcança este arquivo." };
      return null;
    },
    entidade: {
      tipo: "arquivoGoogle",
      async ler({ banco, titular }, id) {
        const linha = await banco
          .selectFrom("google_drive_items")
          .select(["version", "changed_at", "changed_channel"])
          .where("owner_id", "=", titular)
          .where("id", "=", id)
          .executeTakeFirst();
        return linha
          ? {
              versao: linha.version as number,
              campos: {},
              alteradoEm: instante(new Date(linha.changed_at).toISOString()),
              canal: linha.changed_channel,
            }
          : null;
      },
      async inserir(contexto, id, alteracao) {
        const entrada = campos.parse(alteracao.campos);
        await sql`INSERT INTO google_drive_items (owner_id,id,connection_id,external_id,created_at,changed_at,changed_channel)
          VALUES (${contexto.titular}::uuid, ${id}::uuid, ${entrada.connection_id}::uuid, ${entrada.external_id}, ${contexto.agora}::timestamptz, ${contexto.agora}::timestamptz, ${alteracao.canal})`.execute(
          contexto.banco,
        );
      },
      async atualizar() {
        throw new Error("A referência não aceita edição.");
      },
      async remover() {
        throw new Error("A referência não aceita exclusão por este caminho.");
      },
    },
  };
}
