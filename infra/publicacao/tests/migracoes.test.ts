import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { conferirMigracoes, funcoesDaMigracao, recusasDaMigracao } from "../migracoes.ts";

const linhas = (texto: string) => recusasDaMigracao(texto).map(({ linha }) => linha);

describe("o que não é aditivo é recusado, com a linha", () => {
  it.each([
    ["apagar tabela", "DROP TABLE tasks;"],
    ["apagar coluna", "ALTER TABLE tasks DROP COLUMN title;"],
    ["apagar coluna sem a palavra COLUMN", "ALTER TABLE tasks DROP title;"],
    ["apagar índice", "DROP INDEX tasks_por_dia;"],
    ["tirar o valor padrão", "ALTER TABLE tasks ALTER COLUMN done DROP DEFAULT;"],
    ["apagar política sem outra no lugar", "DROP POLICY titular ON tasks;"],
    ["renomear coluna", "ALTER TABLE tasks RENAME COLUMN title TO name;"],
    ["renomear tabela", "ALTER TABLE tasks RENAME TO items;"],
    ["esvaziar tabela", "TRUNCATE tasks;"],
    ["apagar linhas", "DELETE FROM tasks WHERE done;"],
    ["trocar o tipo", "ALTER TABLE tasks ALTER COLUMN title TYPE varchar(20);"],
    ["trocar o tipo, forma longa", "ALTER TABLE tasks ALTER title SET DATA TYPE bytea;"],
    ["passar a exigir valor", "ALTER TABLE tasks ALTER COLUMN title SET NOT NULL;"],
    ["coluna obrigatória sem padrão", "ALTER TABLE tasks ADD COLUMN cor text NOT NULL;"],
    ["regra nova", "ALTER TABLE tasks ADD CONSTRAINT curto CHECK (length(title) < 9);"],
    ["chave estrangeira nova", "ALTER TABLE tasks ADD FOREIGN KEY (x) REFERENCES y (id);"],
    ["unicidade nova", "ALTER TABLE tasks ADD CONSTRAINT um UNIQUE (title);"],
    ["índice único novo", "CREATE UNIQUE INDEX um ON tasks (title);"],
    ["unicidade em coluna nova com padrão", "ALTER TABLE t ADD c int DEFAULT 1 UNIQUE;"],
    ["retirar permissão do serviço", "REVOKE SELECT ON tasks FROM app_person;"],
    ["retirar um papel", "REVOKE app_person FROM app_service;"],
    ["dentro de um bloco DO", "DO $$ BEGIN\n ALTER TABLE tasks DROP COLUMN title; END $$;"],
  ])("%s", (_caso, comando) => {
    const antes = "-- cabeçalho\nSELECT 1;\n";

    expect(recusasDaMigracao(antes + comando)).toHaveLength(1);
    expect(linhas(antes + comando)).toEqual([comando.includes("DO $$") ? 4 : 3]);
  });

  it("aponta cada linha de um comando com várias ações", () => {
    const texto = "ALTER TABLE tasks\n  ADD COLUMN a text,\n  DROP COLUMN b,\n  DROP COLUMN c;";

    expect(linhas(texto)).toEqual([3, 4]);
  });
});

describe("SQL montado em texto não dá para conferir, e é recusado", () => {
  const RECUSA = [{ motivo: "executa SQL montado em texto, que não dá para conferir" }];

  it.each([
    ["literal", "DO $$ BEGIN\n EXECUTE 'DROP TABLE tasks'; END $$;"],
    ["montado", "DO $$ BEGIN\n EXECUTE format('DROP TABLE %I', 'tasks'); END $$;"],
    ["de uma variável", "DO $$ DECLARE c text := 'x'; BEGIN\n EXECUTE c; END $$;"],
    [
      "dentro de um laço",
      "DO $$ DECLARE r record; BEGIN FOR r IN\n EXECUTE q LOOP END LOOP; END $$;",
    ],
    ["depois de uma condição", "DO $$ BEGIN IF true THEN\n EXECUTE q; END IF; END $$;"],
    ["com DO e a linguagem escrita", "DO LANGUAGE plpgsql $x$ BEGIN\n EXECUTE q; END $x$;"],
  ])("EXECUTE %s dentro de um bloco DO", (_caso, texto) => {
    expect(recusasDaMigracao(texto)).toMatchObject(RECUSA);
    expect(linhas(texto)).toEqual([2]);
  });

  it.each([
    ["aspas simples", "DO 'BEGIN DROP TABLE tasks; END';"],
    ["texto com escape", "DO E'BEGIN DROP TABLE tasks; END';"],
    ["a linguagem antes", "DO LANGUAGE plpgsql 'BEGIN DROP TABLE tasks; END';"],
  ])("o bloco DO escrito entre %s", (_caso, texto) => {
    expect(recusasDaMigracao(`SELECT 1;\n${texto}`)).toMatchObject([
      { linha: 2, motivo: "bloco DO escrito entre aspas, que não é conferido" },
    ]);
  });

  it.each([
    ["dar permissão de executar", "GRANT EXECUTE ON FUNCTION f() TO app_person;"],
    ["retirar do público", "REVOKE EXECUTE ON FUNCTION f() FROM PUBLIC;"],
    ["padrão de permissões", "ALTER DEFAULT PRIVILEGES GRANT EXECUTE ON FUNCTIONS TO app_person;"],
    [
      "gatilho com função",
      "CREATE TRIGGER g BEFORE UPDATE ON t FOR EACH ROW EXECUTE FUNCTION f();",
    ],
    [
      "gatilho com procedimento",
      "CREATE OR REPLACE TRIGGER g AFTER INSERT ON t EXECUTE PROCEDURE f('a');",
    ],
    [
      "permissão dentro de um bloco DO",
      "DO $$ BEGIN GRANT EXECUTE ON FUNCTION f() TO app_person; END $$;",
    ],
    ["a palavra em um nome entre aspas", 'ALTER TABLE t ADD COLUMN "execute" text;'],
  ])("%s passa", (_caso, texto) => {
    expect(recusasDaMigracao(texto)).toEqual([]);
  });
});

describe("o que é aditivo passa", () => {
  it.each([
    ["comentário de linha", "-- DROP TABLE tasks;\nSELECT 1;"],
    ["comentário de bloco", "/* DROP /* aninhado */ TABLE t; */ SELECT 1;"],
    ["texto entre aspas", "INSERT INTO t VALUES ('DROP TABLE x; RENAME');"],
    ["texto com aspa dobrada", "SELECT 'não é d''agora: drop';"],
    ["nome entre aspas", 'ALTER TABLE t ADD COLUMN "drop" text;'],
    ["texto entre cifrões", "SELECT $x$ DROP TABLE t; $x$;"],
    ["corpo de função", "CREATE FUNCTION f() RETURNS void AS $$ DELETE FROM t $$ LANGUAGE sql;"],
    ["coluna com padrão", "ALTER TABLE t ADD COLUMN c boolean NOT NULL DEFAULT false;"],
    ["coluna opcional", "ALTER TABLE t ADD COLUMN c text;"],
    [
      "coluna de identidade única",
      "ALTER TABLE t ADD c bigint GENERATED ALWAYS AS IDENTITY UNIQUE;",
    ],
    ["regra em duas etapas", "ALTER TABLE t ADD CONSTRAINT r CHECK (c > 0) NOT VALID;"],
    ["segunda etapa", "ALTER TABLE t VALIDATE CONSTRAINT r;"],
    ["regra na tabela que nasce agora", "CREATE TABLE t (c int);\nCREATE UNIQUE INDEX u ON t (c);"],
    [
      "política trocada",
      "DROP POLICY p ON t;\nCREATE POLICY q ON t FOR SELECT TO app_worker USING (true);",
    ],
    ["soltar uma exigência", "ALTER TABLE t ALTER COLUMN c DROP NOT NULL;"],
    ["apagar em cascata declarado", "CREATE TABLE f (t uuid REFERENCES t ON DELETE CASCADE);"],
    ["permissão de apagar", "GRANT SELECT, DELETE, TRUNCATE ON t TO app_person;"],
    ["retirar do público", "REVOKE ALL ON SCHEMA public FROM PUBLIC;"],
  ])("%s", (_caso, texto) => {
    expect(recusasDaMigracao(texto)).toEqual([]);
  });
});

describe("as migrações do repositório", () => {
  const pasta = fileURLToPath(new URL("../../banco/migracoes/", import.meta.url));

  it("passam como estão", () => {
    expect(readdirSync(pasta).length).toBeGreaterThanOrEqual(9);
    expect(conferirMigracoes(pasta)).toEqual([]);
  });

  it("com a lista fechada, o que só passava por ela é recusado", () => {
    const aceita = ["202612260405_posse_arquivos.sql"];
    expect(conferirMigracoes(pasta, aceita)).toEqual([]);
    expect(conferirMigracoes(pasta, aceita, { listaFechada: true })).not.toEqual([]);
  });

  it("o comando recusa dizendo arquivo e linha, e o caminho em duas etapas", () => {
    const outra = mkdtempSync(join(tmpdir(), "migracoes-"));
    try {
      writeFileSync(join(outra, "202701010000_ruim.sql"), "SELECT 1;\nDROP TABLE tasks;\n");
      const comando = fileURLToPath(new URL("../migracoes.ts", import.meta.url));
      const saida = spawnSync(process.execPath, [comando, outra], { encoding: "utf8" });

      expect(saida.status).toBe(1);
      expect(saida.stderr).toContain("202701010000_ruim.sql:2");
      expect(saida.stderr).toContain("202612260405_posse_arquivos.sql");
      expect(saida.stderr).toContain("202612260406_validar_posse.sql");
    } finally {
      rmSync(outra, { recursive: true, force: true });
    }
  });

  it("a exceção vale para o conteúdo exato: arquivo alterado volta a ser julgado", () => {
    const outra = mkdtempSync(join(tmpdir(), "migracoes-"));
    try {
      writeFileSync(join(outra, "202612252110_trabalhos.sql"), "DROP TABLE jobs;\n");

      expect(conferirMigracoes(outra)).toMatchObject([{ linha: 1 }]);
    } finally {
      rmSync(outra, { recursive: true, force: true });
    }
  });
});

describe("a exceção é do arquivo, pelo nome e pelo conteúdo juntos", () => {
  it.each(["202612252110_trabalhos.sql", "202612252141_situacao_da_tarefa.sql"])(
    "o conteúdo de %s com outro nome é julgado como qualquer um",
    (aceito) => {
      const outra = mkdtempSync(join(tmpdir(), "migracoes-"));
      try {
        const texto = readFileSync(new URL(`../../banco/migracoes/${aceito}`, import.meta.url));
        writeFileSync(join(outra, aceito), texto);
        expect(conferirMigracoes(outra)).toEqual([]);

        writeFileSync(join(outra, "202701010000_copia.sql"), texto);
        const recusadas = conferirMigracoes(outra).map(({ arquivo }) => arquivo);

        expect(recusadas).toEqual(["202701010000_copia.sql"]);
      } finally {
        rmSync(outra, { recursive: true, force: true });
      }
    },
  );
});

describe("duas migrações com o mesmo horário", () => {
  const PAR = ["202612252110_autorizacao.sql", "202612252110_trabalhos.sql"];
  const comArquivos = (nomes: string[], fazer: (pasta: string) => void) => {
    const pasta = mkdtempSync(join(tmpdir(), "migracoes-"));
    try {
      for (const nome of nomes) writeFileSync(join(pasta, nome), "SELECT 1;\n");
      fazer(pasta);
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
  };

  it("são recusadas, dizendo com qual se repete", () => {
    comArquivos(["202701010000_a.sql", "202701010000_b.sql"], (pasta) => {
      expect(conferirMigracoes(pasta)).toEqual([
        {
          arquivo: "202701010000_b.sql",
          linha: 0,
          motivo: "repete o horário de 202701010000_a.sql",
        },
      ]);
    });
  });

  it("a nova é recusada mesmo quando só ela está sendo julgada", () => {
    comArquivos(["202701010000_antiga.sql", "202701010000_nova.sql"], (pasta) => {
      expect(conferirMigracoes(pasta, ["202701010000_nova.sql"])).toHaveLength(1);
    });
  });

  it("a exceção é aquele par, e não o horário dele", () => {
    comArquivos(PAR, (pasta) => expect(conferirMigracoes(pasta)).toEqual([]));
    comArquivos([...PAR, "202612252110_mais_uma.sql"], (pasta) => {
      expect(conferirMigracoes(pasta)).not.toEqual([]);
    });
  });
});

describe("o corpo de função não é lido, e o comando diz quais são", () => {
  const nomes = (texto: string) =>
    funcoesDaMigracao(texto).map(({ tipo, nome }) => `${tipo} ${nome}`);

  it.each([
    [
      "criada",
      "CREATE FUNCTION somar(a int) RETURNS int LANGUAGE sql AS $$ SELECT a $$;",
      "função somar",
    ],
    [
      "trocada, com o esquema",
      "create or replace function auth.titular() returns uuid as 'x' language sql;",
      "função auth.titular",
    ],
    [
      "procedimento",
      "CREATE OR REPLACE PROCEDURE limpar() LANGUAGE sql AS $$ SELECT 1 $$;",
      "procedimento limpar",
    ],
    [
      "nome entre aspas",
      'CREATE FUNCTION public."Somar Tudo"() RETURNS int RETURN 1;',
      "função public.Somar Tudo",
    ],
    [
      "dentro de um bloco DO",
      "DO $$ BEGIN\n CREATE FUNCTION g() RETURNS int RETURN 1; END $$;",
      "função g",
    ],
  ])("%s", (_caso, texto, esperado) => {
    expect(nomes(texto)).toEqual([esperado]);
  });

  it("gatilho, comentário, texto e permissão não são função criada", () => {
    const texto = [
      "-- create function no_comentario()",
      "SELECT 'create function no_texto()';",
      "CREATE TRIGGER t BEFORE UPDATE ON x FOR EACH ROW EXECUTE FUNCTION tocar();",
      "GRANT EXECUTE ON FUNCTION tocar() TO app_person;",
    ].join("\n");

    expect(nomes(texto)).toEqual([]);
  });

  it("o comando lista cada uma, com arquivo e linha, e repete no resumo do workflow", () => {
    const pasta = mkdtempSync(join(tmpdir(), "funcoes-"));
    const resumo = join(pasta, "resumo.md");
    writeFileSync(
      join(pasta, "202601010000_a.sql"),
      "SELECT 1;\nCREATE FUNCTION primeira() RETURNS int RETURN 1;\nCREATE FUNCTION segunda() RETURNS int RETURN 2;\n",
    );

    const rodado = spawnSync(
      process.execPath,
      [fileURLToPath(new URL("../migracoes.ts", import.meta.url)), pasta],
      { encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: resumo } },
    );
    const noResumo = readFileSync(resumo, "utf8");
    rmSync(pasta, { recursive: true, force: true });

    expect(rodado.status).toBe(0);
    for (const saida of [rodado.stdout, noResumo]) {
      expect(saida).toContain("202601010000_a.sql:2 função primeira");
      expect(saida).toContain("202601010000_a.sql:3 função segunda");
      expect(saida).toContain("o corpo não foi lido e precisa de revisão de gente");
    }
  });
});
