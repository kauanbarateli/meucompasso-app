// Conflitos resolvidos pelas funções da tela do MC02-05 (escolhasDaFila + resolverConflito).
// Motor real; serviço em memória com os contratos reais das tarefas e as passagens de situação do módulo.
import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { armazemEmMemoria, transporteEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { criarServidorEmMemoria } from "@app/sync/servidor";
import * as contrato from "@app/tarefas/contrato";
import { transicaoDaTarefa } from "@app/tarefas/dominio";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import { expect, test } from "vitest";
import { DIA, geradorRepetivel } from "../../../packages/sync/tests/apoio.ts";
import { criarEnvioNaTela } from "../pacote/envio.ts";

const E: any = { type: "tarefa", acao: "editar" };
const SITUACAO: any = {
  iniciarTarefa: ["iniciar", "in_progress"],
  pausarTarefa: ["pausar", "paused"],
  cancelarTarefa: ["cancelar", "cancelled"],
  concluirTarefa: ["concluir", "done"],
  reabrirTarefa: ["reabrir", "open"],
};
const FORMA: any = {
  editarTarefa: contrato.edicaoDeTarefa,
  iniciarTarefa: contrato.inicioDeTarefa,
  pausarTarefa: contrato.pausaDeTarefa,
  cancelarTarefa: contrato.cancelamentoDeTarefa,
  concluirTarefa: contrato.conclusaoDeTarefa,
  reabrirTarefa: contrato.reaberturaDeTarefa,
};
const DE: any = {
  status: "open",
  title: "A",
  description: "",
  due_on: "2026-12-27",
  due_time: null,
};
let n = 0;
async function mundo() {
  const relogio = relogioControlado(instante("2026-12-27T12:00:00.000Z"));
  const ids = geradorRepetivel(relogio, 40_000 + n++);
  let atual: any = null;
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
    } as any,
    ler(command: string, campos: any) {
      if (command === "criarTarefa") return { due_time: null, ...campos, status: "open" };
      const lido = FORMA[command].safeParse(campos);
      if (!lido.success || Object.keys(campos).some((c) => !Object.hasOwn(lido.data, c))) {
        recusas.push(`${command}${JSON.stringify(campos)}`);
        return null;
      }
      const s = SITUACAO[command];
      const era = servidor.registros("conta-a").find((r: any) => r.entity_id === atual)!.fields
        .status as any;
      if (s && era !== s[1] && transicaoDaTarefa(era, s[0]) !== s[1]) {
        recusas.push(`${command} de ${era}`);
        return null;
      }
      return lido.data;
    },
  } as any);
  const mac = servidor.abrirSessao("conta-a"),
    web = servidor.abrirSessao("conta-a");
  const enviados: any[] = [];
  const est = { boa: true, perder: false };
  const direto = transporteEmMemoria(servidor, mac, "conta-a");
  const motor = criarMotor({
    catalogo: catalogoLocalDeTarefas,
    armazem: armazemEmMemoria("conta-a"),
    ids,
    relogio,
    transporte: {
      titular: "conta-a",
      async receber(p: any) {
        if (!est.boa) throw new Error("fora");
        return direto.receber(p);
      },
      async enviar(p: any) {
        if (!est.boa) throw new Error("fora");
        enviados.push(...structuredClone(p.commands));
        const r = await direto.enviar(p);
        if (est.perder) throw new Error("perdida");
        return r;
      },
    } as any,
  } as any);
  const sinc = () => motor.sincronizar().catch(() => null) as any;
  const envio = criarEnvioNaTela(
    {
      visao: motor.visao,
      registrar: motor.registrar,
      resolver: motor.resolver,
      retomar: sinc,
      emCurso: () => false,
      proximaTentativa: () => null,
      ultimaLeitura: async () => null,
    } as any,
    () => false,
  );
  await sinc();
  const { entityId } = await motor.registrar({
    command: "criarTarefa",
    changes: { title: DE.title, description: DE.description, due_on: DE.due_on },
  } as any);
  atual = entityId;
  await sinc();
  await sinc();
  const reg = () => servidor.registros("conta-a").find((r: any) => r.entity_id === entityId)!;
  async function local(command: string, changes: any) {
    const v = (await motor.visao()).registros.find((r: any) => r.entity_id === entityId);
    await motor.registrar({ command, entityId, visto: v, changes } as any);
  }
  function outro(command: string, next: any) {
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
    } as any);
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
        (p: any) =>
          `${p.command}${JSON.stringify(Object.fromEntries(Object.entries(p.changes).map(([c, m]: any) => [c, m.next])))}:${p.estado}`,
      ),
  };
}
const LOCAL: any = {
  B: ["editarTarefa", { title: "B" }],
  C: ["editarTarefa", { title: "C" }],
  D: ["editarTarefa", { description: "d" }],
  P: ["editarTarefa", { due_on: "2026-12-28", due_time: "10:00" }],
  Q: ["editarTarefa", { due_on: "2026-12-29" }],
  H: ["editarTarefa", { due_on: "2026-12-27", due_time: "11:00" }],
  concluir: ["concluirTarefa", { status: "done" }],
  reabrir: ["reabrirTarefa", { status: "open" }],
};
const OUTRO: any = {
  "título X": ["editarTarefa", { title: "X" }],
  iniciar: ["iniciarTarefa", { status: "in_progress" }],
  cancelar: ["cancelarTarefa", { status: "cancelled" }],
  "prazo 30": ["editarTarefa", { due_on: "2026-12-30" }],
  "hora 12": ["editarTarefa", { due_on: "2026-12-27", due_time: "12:00" }],
};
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
  for (const c of cadeias)
    for (const o of Object.keys(OUTRO))
      for (const lado of ["meu", "outro"] as const) {
        const m = await mundo();
        m.est.boa = false;
        for (const x of c) await m.local(LOCAL[x][0], LOCAL[x][1]);
        m.outro(OUTRO[o][0], OUTRO[o][1]);
        m.est.boa = true;
        await m.sinc();
        await m.sinc();
        await m.envio.atualizar();
        const quero: any = { ...m.reg().fields };
        let conflitos = 0;
        const locais: any = Object.assign({}, ...c.map((x) => LOCAL[x][1]));
        Object.assign(quero, { ...DE, ...OUTRO[o][1], ...locais });
        const antes = m.enviados.length;
        const passos: string[] = [];
        for (let i = 0; i < 4; i++) {
          const k = m.envio.resumo()!.conflitos[0];
          if (!k) break;
          conflitos++;
          for (const f of k.campos) quero[f.campo] = lado === "meu" ? f.meu : f.outro;
          passos.push(
            k.campos.map((f: any) => `${f.campo}: meu ${f.meu} / outro ${f.outro}`).join(", "),
          );
          await m.envio
            .resolverConflito(k, Object.fromEntries(k.campos.map((f: any) => [f.campo, lado])))
            .catch((e: any) => passos.push("erro " + e.message));
          await m.sinc();
          await m.sinc();
          await m.envio.atualizar();
        }
        if (!conflitos) {
          conta("sem conflito", "");
          continue;
        }
        const fim: any = m.reg().fields;
        const erra = Object.keys(DE).filter((f) => fim[f] !== quero[f]);
        const fila = await m.fila();
        const rep = m.enviados.slice(antes).map((x) => x.operation_id);
        const dup =
          new Set(m.servidor.efeitos("conta-a")).size !== m.servidor.efeitos("conta-a").length;
        const saiu = m.enviados
          .slice(antes)
          .map(
            (x) =>
              `${x.command}${JSON.stringify(Object.fromEntries(Object.entries(x.changes).map(([k, v]: any) => [k, v.next])))}`,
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
  expect(conflitos).toBe(1144);
  expect(placar.certo).toBeGreaterThanOrEqual(1080);
  expect(placar["efeito repetido"] ?? 0).toBe(0);
}, 90000);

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
