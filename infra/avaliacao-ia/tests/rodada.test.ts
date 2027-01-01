import { strict as assert } from "node:assert";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { reunioes } from "../reunioes.ts";
import { estimarPedido, rodar } from "../rodada.ts";

const comando = fileURLToPath(new URL("../comando.ts", import.meta.url));

test("recusa rodada sem teto antes de chamar fornecedor", async () => {
  let chamadas = 0;
  await assert.rejects(
    () =>
      rodar({
        teto: 0,
        chaves: { openai: "falsa", anthropic: "falsa" },
        chamar: async () => {
          chamadas++;
          return { texto: "{}", entrada: 0, saida: 0, cortada: false };
        },
      }),
    /teto/,
  );
  assert.equal(chamadas, 0);
});

test("mede tarefas e duração sem guardar chave ou texto", async () => {
  const chave = "CHAVE_FALSA_TESTE_9312";
  assert.ok(reunioes[0]);
  const r = await rodar({
    teto: estimarPedido("claude-haiku-5-5", reunioes[0]).reserva,
    chaves: { openai: chave, anthropic: chave },
    chamar: async () => ({ texto: '{"tarefas":[]}', entrada: 42, saida: 7, cortada: false }),
  });
  assert.equal(r.resultados.length, 1);
  assert.equal(r.parou, true);
  assert.equal(r.resultados[0]?.entrada, 42);
  assert.ok(!JSON.stringify(r).includes(chave));
});

test("reserva persistente impede ultrapassar o teto entre processos", async () => {
  const { mkdtempSync, rmSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const limites = new URL("../limites.ts", import.meta.url).href;
  const pasta = mkdtempSync(join(tmpdir(), "ensaio-ia-"));
  const caminho = join(pasta, "registro");
  const emOutroProcesso = (teto: number, id: string) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { registrar } = await import(${JSON.stringify(limites)});
         console.log(registrar(${JSON.stringify(caminho)}, ${teto}, ${JSON.stringify(id)}, 10));`,
      ],
      { encoding: "utf8" },
    );
  try {
    assert.equal(emOutroProcesso(20, "a").stdout.trim(), "true");
    assert.equal(emOutroProcesso(20, "b").stdout.trim(), "true");
    assert.equal(emOutroProcesso(20, "c").stdout.trim(), "false");
    assert.match(emOutroProcesso(30, "d").stderr, /teto diferente/);
    for (const sobra of ["../orcamento.ts", "../registro.ts"])
      assert.ok(!existsSync(new URL(sobra, import.meta.url)), sobra);
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
});

test("comando com chave falsa não imprime a chave ao recusar configuração", async () => {
  const { spawnSync } = await import("node:child_process");
  const chave = "CHAVE_FALSA_COMANDO_91234";
  const r = spawnSync(process.execPath, [comando, "inexistente", "curta", "1", "registro"], {
    env: { ...process.env, OPENAI_API_KEY: chave, ANTHROPIC_API_KEY: chave },
    encoding: "utf8",
  });
  assert.notEqual(r.status, 0);
  assert.ok(!(r.stdout + r.stderr).includes(chave));
});

test("entrada além do limite é recusada antes da chamada ao fornecedor", async () => {
  let chamadas = 0;
  const caso = {
    modelo: "claude-haiku-5-5",
    reuniao: { id: "grande", transcricao: "a".repeat(2000), tarefas: [] },
  };
  await assert.rejects(
    () =>
      rodar({
        teto: 1000000,
        limiteBytes: 1000,
        chaves: { anthropic: "falsa" },
        casos: [caso],
        chamar: async () => {
          chamadas++;
          return { texto: '{"tarefas":[]}', entrada: 1, saida: 1, cortada: false };
        },
      }),
    /limite/,
  );
  assert.equal(chamadas, 0);
});

test("os quatro modelos recebem o mesmo esforço explícito e folga de saída", async () => {
  const { preparar } = await import("../adaptadores.ts");
  const { modelos } = await import("../custo.ts");
  const { maxSaida, prazoRespostaMs } = await import("../rodada.ts");
  assert.equal(maxSaida, 25_000);
  assert.equal(prazoRespostaMs, 300_000);
  for (const [modelo, { fornecedor }] of Object.entries(modelos)) {
    const pedido = preparar({ fornecedor, modelo, texto: "x", chave: "falsa", maxSaida });
    const corpo = JSON.parse(pedido.corpo);
    assert.equal(corpo.max_output_tokens ?? corpo.max_tokens, 25_000, modelo);
    assert.equal(corpo.reasoning?.effort ?? corpo.output_config.effort, "medium", modelo);
  }
});
