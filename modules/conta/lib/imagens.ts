import { apagarObjetosPrivados, type Contexto } from "@app/servidor/modulo";
import { sql } from "kysely";

/**
 * Apaga as imagens prontas desta conta para um uso, menos a que passou a valer. Leva junto o que
 * foi enviado e nunca aplicado: nenhuma tela chega a esses arquivos. Envio ainda em curso fica.
 * Roda na transação que troca a referência, então uma falha desfaz as duas coisas.
 */
export async function apagarImagens(
  { banco, titular }: Pick<Contexto, "banco" | "titular">,
  finalidade: "foto_perfil" | "capa_painel",
  fica: string | null = null,
) {
  const { rows } = await sql<{ id: string }>`SELECT id FROM stored_objects
    WHERE owner_id = ${titular} AND purpose = ${finalidade} AND current_version_id IS NOT NULL
      AND id IS DISTINCT FROM ${fica}::uuid`.execute(banco);
  await apagarObjetosPrivados(
    { banco, titular },
    rows.map(({ id }) => id),
    finalidade,
  );
}
