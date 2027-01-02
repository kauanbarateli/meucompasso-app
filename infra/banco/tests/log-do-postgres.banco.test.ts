import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { expect, inject, it, vi } from "vitest";
import { contaNoServidor } from "../../../modules/conta/servidor.ts";
import { tarefasNoServidor } from "../../../modules/tarefas/servidor.ts";
import { abrirAmbiente } from "../../../packages/testes/ambiente.ts";
import { conteiner } from "../conteiner.ts";
import { conectar, criarBase } from "../local.ts";

const admin = () => ({ ...inject("banco"), banco: "postgres" });

/** O que o contêiner escreveu, nas duas saídas. */
function registroDoContainer() {
  const id = conteiner().composicao("ps", "--quiet", "banco").trim();
  const saida = spawnSync("docker", ["logs", "--since", "2m", id], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return saida.stdout + saida.stderr;
}

// Com um banco informado por `DATABASE_URL`, não há saída de contêiner para ler.
it.skipIf(process.env.DATABASE_URL)(
  "violação de restrição não escreve o conteúdo no registro do Postgres",
  async () => {
    const base = `teste_${randomBytes(6).toString("hex")}`;
    const marcador = `marcador-${randomBytes(12).toString("hex")}`;
    // Passa de 200 caracteres: viola a restrição do título.
    const titulo = `${marcador} ${"x".repeat(200)}`;
    await criarBase(admin(), base);
    const conexao = await conectar(admin(), "postgres", base);
    try {
      const inserir = (valor: string) => `
        INSERT INTO tasks (owner_id, id, title, created_at, changed_at, changed_channel)
        VALUES ('${randomUUID()}', '${randomUUID()}', ${valor}, now(), now(), 'web')`;
      // Uma vez com o conteúdo no texto do comando, outra como parâmetro.
      await expect(conexao.query(inserir(`'${titulo}'`))).rejects.toMatchObject({ code: "23514" });
      await expect(conexao.query(inserir("$1"), [titulo])).rejects.toMatchObject({ code: "23514" });
    } finally {
      await conexao.end();
      const fundacao = await conectar(admin());
      await fundacao.query(`DROP DATABASE IF EXISTS ${base} WITH (FORCE)`);
      await fundacao.end();
    }

    // Sem o erro na saída, a ausência do marcador não provaria nada.
    const registro = await vi.waitFor(() => {
      const texto = registroDoContainer();
      expect(texto).toContain("tasks_title_check");
      return texto;
    });
    expect(registro).not.toContain(marcador);
  },
);

it.skipIf(process.env.DATABASE_URL)(
  "prazo que o banco não aceita é recusado antes, e não chega ao registro",
  async () => {
    const ambiente = await abrirAmbiente({
      modulos: [contaNoServidor, tarefasNoServidor],
      conta: contaNoServidor,
    });
    try {
      const a = await ambiente.pessoa();
      const id = ambiente.novoId();
      // Completa, para a recusa ser a do prazo.
      const completa = (title: string, due_on: string | null) => ({
        title: { next: title },
        description: { next: "" },
        due_on: { next: due_on },
      });
      await a.comando("criarTarefa", { entity_id: id, changes: completa("Base", null) });

      const criacao = await a.comando("criarTarefa", { changes: completa("x", "0000-08-19") });
      const edicao = await a.comando("editarTarefa", {
        entity_id: id,
        observed_version: 1,
        changes: { due_on: { seen: null, next: "0000-08-19" } },
      });

      // A saída do contêiner chega com atraso: espera antes de concluir que não veio nada.
      await new Promise((pronto) => setTimeout(pronto, 1_000));
      expect(registroDoContainer()).not.toContain("0000-08-19");
      expect([criacao.status, edicao.status]).toEqual([200, 200]);
    } finally {
      await ambiente.fechar();
    }
  },
);

it.skipIf(process.env.DATABASE_URL)(
  "marcadores de código e token não aparecem no log do Postgres",
  async () => {
    const codigo = `codigo_${randomBytes(16).toString("hex")}`;
    const token = `token_${randomBytes(16).toString("hex")}`;
    const conexao = await conectar(admin());
    try {
      await conexao.query("CREATE TEMP TABLE cor_pr09_marcador (segredo text UNIQUE)");
      for (const valor of [codigo, token]) {
        await conexao.query("INSERT INTO cor_pr09_marcador VALUES ($1)", [valor]);
        await expect(
          conexao.query("INSERT INTO cor_pr09_marcador VALUES ($1)", [valor]),
        ).rejects.toMatchObject({ code: "23505" });
      }
    } finally {
      await conexao.end();
    }
    const registro = await vi.waitFor(() => {
      const texto = registroDoContainer();
      expect(texto).toContain("cor_pr09_marcador_segredo_key");
      return texto;
    });
    expect(registro).not.toContain(codigo);
    expect(registro).not.toContain(token);
  },
);
