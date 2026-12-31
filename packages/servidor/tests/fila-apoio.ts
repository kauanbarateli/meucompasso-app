/** Ambiente das suítes da fila: a API de sempre, com um módulo cujo trabalho o teste escolhe. */
import { type Ambiente, abrirAmbiente, type Pessoa } from "../../testes/ambiente.ts";
import type { Banco } from "../banco.ts";
import { agendar, type ModuloNoServidor } from "../modulo.ts";
import { criarExecutor, type FontesDoExecutor } from "../trabalhos.ts";
import { anotacoes, contaDeTeste } from "./apoio.ts";
import { TABELAS_DA_FILA } from "./fila-de-teste.ts";

export async function abrirFila(modulos: readonly ModuloNoServidor[]): Promise<Ambiente> {
  const ambiente = await abrirAmbiente({
    modulos: [anotacoes, ...modulos],
    conta: contaDeTeste,
  });
  await ambiente.comoAdmin(`
    CREATE TABLE test_notes (
      owner_id uuid NOT NULL, id uuid NOT NULL, version integer NOT NULL, label text NOT NULL,
      secret text NOT NULL DEFAULT '', changed_at timestamptz NOT NULL,
      changed_channel text NOT NULL, PRIMARY KEY (owner_id, id)
    );
    ALTER TABLE test_notes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY titular ON test_notes TO app_person
      USING (owner_id = (SELECT current_owner_id()))
      WITH CHECK (owner_id = (SELECT current_owner_id()));
    GRANT SELECT, INSERT, UPDATE, DELETE ON test_notes TO app_person;
    ${TABELAS_DA_FILA}
  `);
  return ambiente;
}

export const executorDe = (ambiente: Ambiente, outras: Partial<FontesDoExecutor> = {}) =>
  criarExecutor({ ...ambiente.fontes, ...outras });

/** Um trabalho avulso, como o de hora marcada: não nasce de mudança nenhuma. */
export async function semear(
  ambiente: Ambiente,
  pessoa: Pessoa,
  modulo: string,
  dados: { para?: string; conta?: string; criadoEm?: string } = {},
) {
  const id = ambiente.novoId();
  const entidade = ambiente.novoId();
  await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    agendar(
      {
        banco,
        titular: pessoa.titular,
        fuso: "UTC" as never,
        agora: (dados.criadoEm ?? ambiente.relogio.agora()) as never,
      },
      {
        id,
        modulo,
        tipo: "avulso",
        entidade,
        ...(dados.para && { para: dados.para as never }),
        ...(dados.conta && { conta: dados.conta as never }),
      },
    ),
  );
  return { id, entidade };
}

export const situacao = async (ambiente: Ambiente, id: string) =>
  (
    await ambiente.comoAdmin<{
      status: string;
      attempts: number;
      run_at: Date | null;
      lease_until: Date | null;
      error_type: string | null;
      error_code: string | null;
    }>("SELECT * FROM jobs WHERE id = $1", [id])
  )[0];

export const contar = async (ambiente: Ambiente, tabela: string, onde = "true") =>
  (
    await ambiente.comoAdmin<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${tabela} WHERE ${onde}`,
    )
  )[0]?.n;

/** Um ponto de parada: `esperar` só volta depois de `abrir`. */
export function portao() {
  let abrir = () => {};
  const esperar = new Promise<void>((resolver) => {
    abrir = resolver;
  });
  return { esperar, abrir };
}

/** Um banco em que a n-ésima transação da pessoa só começa depois do portão. */
export function bancoAtrasado(banco: Banco, ordem: number, ate: Promise<void>): Banco {
  let pedidas = 0;
  return {
    ...banco,
    async comoPessoa(titular, trabalho) {
      pedidas += 1;
      if (pedidas === ordem) await ate;
      return banco.comoPessoa(titular, trabalho);
    },
  };
}
