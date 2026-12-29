// Conflitos resolvidos pelas funções da tela do MC02-05 (escolhasDaFila + resolverConflito).
// Motor real; serviço em memória com os contratos reais das tarefas e as passagens de situação do módulo.
import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import type { Campos, Comando, EntradaDoCatalogo } from "@app/sync/protocolo";
import { criarServidorEmMemoria } from "@app/sync/servidor";
import * as contrato from "@app/tarefas/contrato";
import {
  type AcaoDaTarefa,
  SITUACOES,
  type Situacao,
  transicaoDaTarefa,
} from "@app/tarefas/dominio";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import { expect, test } from "vitest";
import { DIA, geradorRepetivel } from "../../../packages/sync/tests/apoio.ts";
import { criarEnvioNaTela } from "../pacote/envio.ts";

const E: EntradaDoCatalogo = { type: "tarefa", acao: "editar" };
const SITUACAO: Record<string, [AcaoDaTarefa, Situacao]> = {
  iniciarTarefa: ["iniciar", "in_progress"],
  pausarTarefa: ["pausar", "paused"],
  cancelarTarefa: ["cancelar", "cancelled"],
  concluirTarefa: ["concluir", "done"],
  reabrirTarefa: ["reabrir", "open"],
};
const FORMA: Record<
  string,
  { safeParse(entrada: unknown): { success: true; data: unknown } | { success: false } }
> = {
  editarTarefa: contrato.edicaoDeTarefa,
  iniciarTarefa: contrato.inicioDeTarefa,
  pausarTarefa: contrato.pausaDeTarefa,
  cancelarTarefa: contrato.cancelamentoDeTarefa,
  concluirTarefa: contrato.conclusaoDeTarefa,
  reabrirTarefa: contrato.reaberturaDeTarefa,
};
const DE = {
  status: "open",
  title: "A",
  description: "",
  due_on: "2026-12-27",
  due_time: null,
} satisfies Campos;
let n = 0;
async function mundo() {
  const relogio = relogioControlado(instante("2026-12-27T12:00:00.000Z"));
  const ids = geradorRepetivel(relogio, 40_000 + n++);
  let atual: string | null = null;
  const recusas: string[] = [];
  const servidor = criarServidorEmMemoria({
    relogio,
    catalogo: {
      ...catalogoLocalDeTarefas,
      editarTarefa: E,
      iniciarTarefa: E,
      pausarTarefa: E,
      cancelarTarefa: E,
      concluirTarefa: E,
      reabrirTarefa: E,
    },
    ler(command, campos) {
      if (command === "criarTarefa") return { due_time: null, ...campos, status: "open" };
      const forma = FORMA[command];
      if (!forma) throw new Error(`Comando sem contrato: ${command}`);
      const lido = forma.safeParse(campos);
      if (
        !lido.success ||
        typeof lido.data !== "object" ||
        lido.data === null ||
        Object.keys(campos).some((c) => !Object.hasOwn(lido.data as object, c))
      ) {
        recusas.push(`${command}${JSON.stringify(campos)}`);
        return null;
      }
      const s = SITUACAO[command];
      const era = servidor.registros("conta-a").find((r) => r.entity_id === atual)?.fields.status;
      if (
        s &&
        (!(SITUACOES as readonly unknown[]).includes(era) ||
          (era !== s[1] && transicaoDaTarefa(era as Situacao, s[0]) !== s[1]))
      ) {
        recusas.push(`${command} de ${era}`);
        return null;
      }
      return lido.data as Campos;
    },
  });
  const mac = servidor.abrirSessao("conta-a"),
    web = servidor.abrirSessao("conta-a");
  const enviados: Comando[] = [];
  const est = { boa: true, perder: false };
  const direto = transporteEmMemoria(servidor, mac, "conta-a");
  const motor = criarMotor({
    catalogo: catalogoLocalDeTarefas,
    armazem: armazemEmMemoria("conta-a"),
    ids,
    relogio,
    transporte: {
      titular: "conta-a",
      async receber(p) {
        if (!est.boa) throw new Error("fora");
        return direto.receber(p);
      },
      async enviar(p) {
        if (!est.boa) throw new Error("fora");
        enviados.push(...structuredClone(p.commands));
        const r = await direto.enviar(p);
        if (est.perder) throw new Error("perdida");
        return r;
      },
    },
  });
  const sinc = async () => {
    await motor.sincronizar().catch(() => null);
  };
  const envio = criarEnvioNaTela(
    {
      visao: motor.visao,
      registrar: motor.registrar,
      resolver: motor.resolver,
      retomar: sinc,
      emCurso: () => false,
      proximaTentativa: () => null,
      ultimaLeitura: async () => null,
    },
    () => false,
  );
  await sinc();
  const { entityId } = await motor.registrar({
    command: "criarTarefa",
    changes: { title: DE.title, description: DE.description, due_on: DE.due_on },
  });
  atual = entityId;
  await sinc();
  await sinc();
  const reg = () => {
    const registro = servidor.registros("conta-a").find((r) => r.entity_id === entityId);
    if (!registro) throw new Error("Tarefa ausente.");
    return registro;
  };
  async function local(command: string, changes: Campos) {
    const v = (await motor.visao()).registros.find((r) => r.entity_id === entityId);
    if (!v) throw new Error("Tarefa ausente na cópia.");
    await motor.registrar({ command, entityId, visto: v, changes });
  }
  function outro(command: string, next: Campos) {
    const r = reg();
    servidor.enviar(web, {
      contract: "sync/v1",
      request_id: ids.novo(),
      epoch: "1",
      commands: [
        {
          contract: "sync/v1",
          operation_id: ids.novo(),
          entity_id: entityId,
          command,
          created_at: relogio.agora(),
          observed_version: r.version,
          after: null,
          changes: Object.fromEntries(
            Object.entries(next).map(([c, v]) => [c, { seen: r.fields[c] ?? null, next: v }]),
          ),
        },
      ],
    });
  }
  return {
    motor,
    envio,
    sinc,
    reg,
    local,
    outro,
    enviados,
    recusas,
    est,
    relogio,
    servidor,
    entityId,
    fila: async () =>
      (await motor.visao()).pendencias.map(
        (p) =>
          `${p.command}${JSON.stringify(Object.fromEntries(Object.entries(p.changes).map(([c, m]) => [c, m.next])))}:${p.estado}`,
      ),
  };
}
const LOCAL: Record<string, [string, Campos]> = {
  B: ["editarTarefa", { title: "B" }],
  C: ["editarTarefa", { title: "C" }],
  D: ["editarTarefa", { description: "d" }],
  P: ["editarTarefa", { due_on: "2026-12-28", due_time: "10:00" }],
  Q: ["editarTarefa", { due_on: "2026-12-29" }],
  H: ["editarTarefa", { due_on: "2026-12-27", due_time: "11:00" }],
  concluir: ["concluirTarefa", { status: "done" }],
  reabrir: ["reabrirTarefa", { status: "open" }],
};
const OUTRO: Record<string, [string, Campos]> = {
  "título X": ["editarTarefa", { title: "X" }],
  iniciar: ["iniciarTarefa", { status: "in_progress" }],
  cancelar: ["cancelarTarefa", { status: "cancelled" }],
  "prazo 30": ["editarTarefa", { due_on: "2026-12-30" }],
  "hora 12": ["editarTarefa", { due_on: "2026-12-27", due_time: "12:00" }],
};
function acao(tabela: Record<string, [string, Campos]>, nome: string): [string, Campos] {
  const encontrada = tabela[nome];
  if (!encontrada) throw new Error(`Ação ausente no cenário: ${nome}`);
  return encontrada;
}
const cadeias: string[][] = [];
const nomes = Object.keys(LOCAL);
(function gerar(c: string[]) {
  if (c.length) cadeias.push(c);
  if (c.length === 3) return;
  const fez = c.filter((x) => x === "concluir" || x === "reabrir").at(-1);
  for (const x of nomes) {
    if (x === c.at(-1)) continue;
    if (x === "concluir" && fez === "concluir") continue;
    if (x === "reabrir" && fez !== "concluir") continue;
    gerar([...c, x]);
  }
})([]);
const placar: Record<string, number> = {};
const ex: Record<string, string> = {};
const conta = (t: string, d: string) => {
  placar[t] = (placar[t] ?? 0) + 1;
  ex[t] ??= d;
};
test("as escolhas dos conflitos preservam o resultado medido", async () => {
  const primeiras = { conflitos: 0, recusas: 0 };
  for (const c of cadeias)
    for (const o of Object.keys(OUTRO))
      for (const lado of ["meu", "outro"] as const) {
        const m = await mundo();
        m.est.boa = false;
        for (const x of c) {
          const [comando, campos] = acao(LOCAL, x);
          await m.local(comando, campos);
        }
        const [comandoOutro, camposOutro] = acao(OUTRO, o);
        m.outro(comandoOutro, camposOutro);
        m.est.boa = true;
        await m.sinc();
        await m.sinc();
        await m.envio.atualizar();
        const quero: Campos = { ...m.reg().fields };
        let conflitos = 0;
        const locais: Campos = Object.assign({}, ...c.map((x) => acao(LOCAL, x)[1]));
        Object.assign(quero, { ...DE, ...camposOutro, ...locais });
        const antes = m.enviados.length;
        const passos: string[] = [];
        let primeira: "conflito" | "recusa" | null = null;
        for (let i = 0; i < 4; i++) {
          const k = m.envio.resumo()?.conflitos[0];
          if (!k) break;
          conflitos++;
          primeira ??= k.acaoDaFila === "recusa" ? "recusa" : "conflito";
          const escolhas: Record<string, "meu" | "outro"> = {};
          if (k.acaoDaFila === "recusa") {
            const pendencias = (await m.motor.visao()).pendencias;
            const indice = pendencias.findIndex((p) => p.operationId === k.operacao);
            const recusada = pendencias[indice];
            if (!recusada) throw new Error("A ação recusada saiu da fila.");
            for (const campo of Object.keys(recusada.changes)) {
              if (!pendencias.slice(indice + 1).some((p) => Object.hasOwn(p.changes, campo)))
                quero[campo] = m.reg().fields[campo] ?? null;
            }
            escolhas.acao = "outro";
            passos.push("descartar ação recusada");
          } else {
            for (const f of k.campos) {
              const escolhido = f.meuIndisponivel ? "outro" : lado;
              escolhas[f.campo] = escolhido;
              quero[f.campo] = escolhido === "meu" ? f.meu : f.outro;
            }
            passos.push(
              k.campos.map((f) => `${f.campo}: meu ${f.meu} / outro ${f.outro}`).join(", "),
            );
          }
          await m.envio
            .resolverConflito(k, escolhas)
            .catch((e: unknown) =>
              passos.push(`erro ${e instanceof Error ? e.message : String(e)}`),
            );
          await m.sinc();
          await m.sinc();
          await m.envio.atualizar();
        }
        if (!conflitos) {
          conta("sem conflito", "");
          continue;
        }
        if (primeira === "recusa") primeiras.recusas++;
        else primeiras.conflitos++;
        const fim = m.reg().fields;
        const erra = Object.keys(DE).filter((f) => fim[f] !== quero[f]);
        const fila = await m.fila();
        const dup =
          new Set(m.servidor.efeitos("conta-a")).size !== m.servidor.efeitos("conta-a").length;
        const saiu = m.enviados
          .slice(antes)
          .map(
            (x) =>
              `${x.command}${JSON.stringify(Object.fromEntries(Object.entries(x.changes).map(([k, v]) => [k, v.next])))}`,
          );
        const d = `Mac [${c}] · outro aparelho: ${o} · escolhe "${lado}" (${passos.join(" | ")})\n     saiu: ${saiu.join(" > ") || "nada"}\n     recusas: ${m.recusas.join("; ") || "nenhuma"}\n     fila: ${fila.join(" > ") || "vazia"} · serviço: ${JSON.stringify(fim)} · esperado diferente em: ${erra}`;
        const tipo = dup
          ? "efeito repetido"
          : fila.length
            ? `${lado}: preso na fila`
            : erra.length
              ? `${lado}: valor errado em ${erra}`
              : "certo";
        conta(tipo, d);
      }
  const conflitos = Object.entries(placar)
    .filter(([tipo]) => tipo !== "sem conflito")
    .reduce((n, [, quantidade]) => n + quantidade, 0);
  expect(primeiras, JSON.stringify({ placar, exemplos: ex })).toEqual({
    conflitos: 1568,
    recusas: 258,
  });
  expect(conflitos).toBe(primeiras.conflitos + primeiras.recusas);
  expect(placar.certo, JSON.stringify({ placar, exemplos: ex })).toBe(conflitos);
  expect(placar["efeito repetido"] ?? 0).toBe(0);
}, 90000);

test.each(["meu", "outro"] as const)(
  "dois campos mudados no outro aparelho aparecem na mesma escolha (%s)",
  async (lado) => {
    const m = await mundo();
    m.est.boa = false;
    await m.local("editarTarefa", { title: "Mac" });
    await m.local("editarTarefa", { description: "Descrição do Mac" });
    m.outro("editarTarefa", { title: "Web", description: "Descrição da web" });
    m.est.boa = true;
    await m.sinc();
    await m.envio.atualizar();
    const conflito = m.envio.resumo()?.conflitos[0];
    if (!conflito) throw new Error("Faltou o conflito de dois campos.");
    expect(conflito.campos.map(({ campo }) => campo).sort()).toEqual(["description", "title"]);
    await m.envio.resolverConflito(conflito, { title: lado, description: lado });
    await m.sinc();
    expect(m.reg().fields).toMatchObject({
      title: lado === "meu" ? "Mac" : "Web",
      description: lado === "meu" ? "Descrição do Mac" : "Descrição da web",
    });
  },
);

// Cenário C da sonda COR7: o recibo expirou depois de o serviço aplicar toda a cadeia.
test.each([
  [["concluir"]],
  [["concluir", "reabrir"]],
  [["concluir", "reabrir", "concluir"]],
  [["editar", "concluir"]],
])("recibo vencido não repete efeitos: %s", async (cadeia) => {
  const m = await mundo();
  m.est.perder = true;
  m.est.boa = false;
  for (const acao of cadeia)
    await m.local(
      acao === "editar" ? "editarTarefa" : `${acao}Tarefa`,
      acao === "editar" ? { title: "B" } : { status: acao === "concluir" ? "done" : "open" },
    );
  m.est.boa = true;
  for (let i = 0; i < 5; i++) await m.sinc();
  const efeitos = m.servidor.efeitos("conta-a").length;
  const versao = m.reg().version;
  m.relogio.avancar(91 * DIA);
  m.servidor.limpar();
  m.est.perder = false;
  await m.sinc();
  const presa = (await m.motor.visao()).pendencias.find((p) => p.estado === "conferir");
  if (presa) await m.motor.resolver(m.entityId, { tipo: "enviar", visto: presa.atual });
  await m.sinc();
  await m.sinc();
  expect(m.servidor.efeitos("conta-a")).toHaveLength(efeitos);
  expect(m.reg().version).toBe(versao);
  expect(await m.fila()).toEqual([]);
});
