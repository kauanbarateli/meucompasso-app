/**
 * O alcance dos papéis que atravessam contas, em listas fechadas: entrar nelas é uma decisão
 * escrita, e não um efeito de migração ou de atalho no serviço (LG-02, ADR 0070).
 */
import { readdirSync, readFileSync } from "node:fs";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

/**
 * Só `SECURITY DEFINER` passa das permissões do próprio executor: o resto roda com elas.
 * Gatilho fica de fora, porque ninguém o chama.
 */
it("o executor só ultrapassa as próprias permissões por estas funções", async () => {
  const funcoes = await ambiente.comoAdmin<{ funcao: string }>(`
    SELECT n.nspname || '.' || p.proname AS funcao
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.prosecdef AND p.prorettype <> 'trigger'::regtype
       AND left(n.nspname, 3) <> 'pg_' AND n.nspname <> 'information_schema'
       AND has_schema_privilege('app_worker', n.oid, 'USAGE')
       AND has_function_privilege('app_worker', p.oid, 'EXECUTE')`);
  expect(funcoes.map(({ funcao }) => funcao).sort()).toEqual([
    "activity_private.purge_useful_activity",
    "activity_private.roll_up_active_people",
    // Sem argumento: só apaga a chave diária de rede já vencida, e não devolve nada dela.
    "identity.discard_expired_network_keys",
    "identity.discard_rotation_copies",
    "identity.mark_expired_separated",
    "identity.separadas_vencidas",
    "public.adiar_exclusao",
    "public.conta_ativa_para_limpeza",
    "public.correio_pendente",
    "public.em_revogacao",
    "public.ha_exclusao_a_fazer",
    "public.iniciar_exclusoes_vencidas",
    "public.tomar_exclusao",
    "recovery.copy_backlog",
    "recovery.observe_copy",
    "recovery.write_blocked",
    "storage_private.adiar_remocao_sem_titular",
    "storage_private.chaves_vencidas",
    "storage_private.chaves_vencidas_com_prazo",
    "storage_private.confirmar_remocao_sem_titular",
    "storage_private.reclamar_remocao_sem_titular",
  ]);
});

/** O papel que apaga só é assumido onde a exclusão acontece. */
it("o papel da exclusão só é assumido onde a exclusão acontece", () => {
  const raiz = new URL("../../../", import.meta.url);
  const fora = new Set(["node_modules", ".next", "tests", "testes", "dist"]);
  const assume = /set_config\(\s*'role',\s*'app_eraser'|SET\s+(LOCAL\s+)?ROLE\s+app_eraser/gi;
  const achados: string[] = [];
  const varrer = (pasta: string) => {
    for (const item of readdirSync(new URL(pasta, raiz), { withFileTypes: true })) {
      const caminho = `${pasta}${item.name}`;
      if (item.isDirectory()) {
        if (!fora.has(item.name)) varrer(`${caminho}/`);
      } else if (/\.(ts|tsx|mjs)$/.test(item.name)) {
        const vezes = readFileSync(new URL(caminho, raiz), "utf8").match(assume)?.length ?? 0;
        for (let i = 0; i < vezes; i++) achados.push(caminho);
      }
    }
  };
  for (const pasta of ["apps/web/", "packages/", "modules/"]) varrer(pasta);
  expect(achados.sort()).toEqual([
    // A transação da conta em exclusão.
    "packages/servidor/banco.ts",
    // A abertura sem os sete dias, e a retomada na última etapa: anotar os códigos da identidade
    // exige o papel do serviço, na mesma transação em que a conta sai em seguida.
    "packages/servidor/eliminacao.ts",
    "packages/servidor/eliminacao.ts",
  ]);
});
