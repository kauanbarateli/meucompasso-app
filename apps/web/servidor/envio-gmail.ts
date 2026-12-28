import { createHash } from "node:crypto";
import { arquivosNoServidor } from "@app/arquivos/servidor";
import { identificador } from "@app/base/identificadores";
import { fuso, type Instante } from "@app/base/tempo";
import type { ArmazenamentoDeArquivos } from "@app/conectores/armazenamento";
import {
  criarConectorDeEnvioGmail,
  type TransporteDeEnvioGmail,
} from "@app/conectores/google/envio-gmail";
import { conexoesParaIa, type criarConexoes } from "@app/conexoes/servidor";
import type { Banco } from "@app/servidor/banco";
import { Desativado, exigirModuloLigado, type Interruptores } from "@app/servidor/interruptores";
import type { Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";

/** O transporte é o simulado ou o do Gmail. O conteúdo não é registrado nem volta em erros. */
export function ligarEnvioGmail(fontes: {
  banco: Pick<Banco, "lerComoPessoa" | "comoPessoa">;
  conexoes: Pick<ReturnType<typeof criarConexoes>, "comAcessoDoConector">;
  transporte: TransporteDeEnvioGmail;
  appMinimo?: string | undefined;
  /** Renova o acesso vencido antes da chamada; ausente, vale o que está guardado. */
  emDia?: ReturnType<typeof criarConexoes>["acessoGoogleEmDia"];
  armazenamento?: ArmazenamentoDeArquivos;
  agora(): Instante;
  interruptores?: Pick<Interruptores, "exigirModulo">;
}) {
  const lerPessoa = <T>(titular: string, consulta: (contexto: Contexto) => Promise<T>) => {
    const dono = identificador(titular);
    return fontes.banco.lerComoPessoa(dono, (banco) =>
      consulta({ banco, titular: dono, fuso: fuso("UTC"), agora: fontes.agora() }),
    );
  };
  const gravarPessoa = <T>(titular: string, consulta: (contexto: Contexto) => Promise<T>) => {
    const dono = identificador(titular);
    return fontes.banco.comoPessoa(dono, (banco) =>
      consulta({ banco, titular: dono, fuso: fuso("UTC"), agora: fontes.agora() }),
    );
  };
  return criarConectorDeEnvioGmail({
    transporte: fontes.transporte,
    appMinimo: fontes.appMinimo,
    enderecoDaConta: (titular, conexao) =>
      lerPessoa(titular, (contexto) => contaQueEnviaGmail(contexto, conexao)),
    async comAcesso(titular, conexao, permissao, usar) {
      const ler = <T>(consulta: (contexto: Contexto) => Promise<T>) => lerPessoa(titular, consulta);
      try {
        await ler((contexto) =>
          exigirModuloLigado(fontes.interruptores, arquivosNoServidor, contexto),
        );
      } catch (erro) {
        // Só a escolha da pessoa é falta de permissão. O resto passa, e não se perde o texto.
        if (erro instanceof Desativado) return false;
        throw erro;
      }
      await fontes.emDia?.(
        ler,
        (consulta) => gravarPessoa(titular, consulta),
        identificador(conexao),
      );
      return fontes.conexoes.comAcessoDoConector(
        ler,
        { conexao: identificador(conexao), permissao },
        (acesso) => usar(acesso),
      );
    },
    async resolverAnexos(titular, anexos, sinal) {
      if (!fontes.armazenamento) throw new Error("Armazenamento indisponível.");
      const resultado = [];
      for (const item of anexos) {
        sinal.throwIfAborted();
        const chave = await lerPessoa(titular, async ({ banco, titular: dono }) => {
          const { rows } = await sql<{ chave: string }>`SELECT v.final_key AS chave
            FROM drive_entries e JOIN stored_objects o ON o.owner_id = e.owner_id AND o.id = e.object_id
            JOIN stored_versions v ON v.owner_id = o.owner_id AND v.id = o.current_version_id AND v.object_id = o.id
            WHERE e.owner_id = ${dono} AND e.id = ${item.id} AND e.trash_id IS NULL AND e.name = ${item.nome}
              AND v.id = ${item.versao} AND v.status = 'ready' AND v.stored_size = ${item.tamanho}
              AND v.media_type = ${item.tipo} AND encode(v.stored_sha256, 'hex') = ${item.sha256}`.execute(
            banco,
          );
          return rows[0]?.chave ?? null;
        });
        if (!chave) throw new Error("Anexo indisponível.");
        const fluxo = await fontes.armazenamento.ler(chave);
        if (!fluxo) throw new Error("Anexo indisponível.");
        const leitor = fluxo.getReader();
        const partes: Uint8Array[] = [];
        let total = 0;
        try {
          for (;;) {
            sinal.throwIfAborted();
            const parte = await leitor.read();
            if (parte.done) break;
            total += parte.value.length;
            if (total > item.tamanho || total > 15_000_000) throw new Error("Anexo inválido.");
            partes.push(parte.value);
          }
        } finally {
          await leitor.cancel().catch(() => {});
        }
        const bytes = Buffer.concat(partes, total);
        if (
          total !== item.tamanho ||
          createHash("sha256").update(bytes).digest("hex") !== item.sha256
        )
          throw new Error("Anexo inválido.");
        resultado.push({ metadados: item, bytes });
      }
      return resultado;
    },
  });
}
export async function contaQueEnviaGmail(contexto: Contexto, conexao: string) {
  const conta = (await conexoesParaIa(contexto)).find((item) => item.id === conexao);
  return conta?.servico === "google" && conta.permissoes.includes("enviar_gmail")
    ? conta.rotulo
    : null;
}
