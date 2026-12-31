/** A porta da Agenda para os planos de estudo (ADR 0124). Só dados sintéticos. */
import {
  criarSessoesDeEstudo,
  horariosOcupados,
  retirarSessoesDeEstudo,
  sessoesNaAgenda,
} from "@app/agenda/servidor";
import { diaCivil, fuso } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

const ZONA = "America/Sao_Paulo";
let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  a = await ambiente.pessoa({ fuso: ZONA });
  b = await ambiente.pessoa({ fuso: ZONA });
});
afterAll(() => ambiente?.fechar());

/** Como o comando de outro módulo chama a porta: na conta, sem a capacidade de ver detalhes. */
function naConta<T>(pessoa: Pessoa, fazer: (contexto: Contexto) => Promise<T>) {
  return ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    fazer({
      banco,
      titular: pessoa.titular,
      fuso: fuso(ZONA),
      agora: ambiente.relogio.agora(),
    }),
  );
}
const ocupados = (pessoa: Pessoa, sem?: string[]) =>
  naConta(pessoa, (c) =>
    horariosOcupados(c, diaCivil("2026-03-17"), diaCivil("2026-03-19"), new Set(sem)),
  );

const sessao = (inicio: number, data = "2026-03-17") => ({
  id: ambiente.novoId(),
  titulo: "Aula sintética",
  data: diaCivil(data),
  inicio,
  minutos: 30,
});

const noDiario = (pessoa: Pessoa, id: string) =>
  ambiente.comoAdmin<{ entity_type: string; entity_version: number }>(
    `SELECT entity_type, entity_version FROM change_log
     WHERE owner_id = $1 AND entity_id = $2 ORDER BY change_number`,
    [pessoa.titular, id],
  );

async function google(pessoa: Pessoa) {
  const [conexao, calendario] = [ambiente.novoId(), ambiente.novoId()];
  await ambiente.comoAdmin(
    `INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel)
     VALUES ($1,$2,'google','origem','Conta',now(),now(),'web')`,
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission,granted) VALUES ($1,$2,'consultar_eventos',true)",
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    `INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel)
     VALUES ($1,$2,$3,'calendario','Agenda',true,now(),'web')`,
    [pessoa.titular, calendario, conexao],
  );
  const hora = (externo: string, dia: string, resposta: string | null) =>
    ambiente.comoAdmin(
      `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,start_zone,end_zone,ical_uid,self_response,recurrence,changed_at)
       VALUES ($1,$2,$3,$4,'Encontro sintético',$5,$6,$7,$7,$4,$8,'{}',now())`,
      [
        pessoa.titular,
        ambiente.novoId(),
        calendario,
        externo,
        `${dia}T13:00:00Z`,
        `${dia}T14:00:00Z`,
        ZONA,
        resposta,
      ],
    );
  await hora("aceito", "2026-03-17", "accepted");
  await hora("recusado", "2026-03-18", "declined");
  await ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_day,end_day,ical_uid,recurrence,changed_at)
     VALUES ($1,$2,$3,'aniversario','Dia inteiro','2026-03-18','2026-03-19','aniversario','{}',now())`,
    [pessoa.titular, ambiente.novoId(), calendario],
  );
}

it("toma o horário do compromisso e do Google, menos o dia inteiro e o convite recusado", async () => {
  await naConta(a, (c) => criarSessoesDeEstudo(c, [sessao(8 * 60)], "web"));
  await google(a);
  await google(b);
  expect(await ocupados(a)).toEqual([
    { data: "2026-03-17", inicio: 8 * 60, fim: 8 * 60 + 30 },
    { data: "2026-03-17", inicio: 10 * 60, fim: 11 * 60 },
  ]);
  expect(await ocupados(b)).toEqual([{ data: "2026-03-17", inicio: 10 * 60, fim: 11 * 60 }]);
});

it("grava a sessão como compromisso de estudo, conta no diário e deixa de fora quem se pede", async () => {
  const nova = sessao(9 * 60);
  await naConta(a, (c) => criarSessoesDeEstudo(c, [nova], "web"));
  const semana = await a.consulta("semanaDaAgenda", { date: "2026-03-17" });
  expect(semana.corpo.data.occurrences).toMatchObject([
    { event_id: nova.id, title: "Aula sintética", category: "study" },
  ]);
  expect(await noDiario(a, nova.id)).toEqual([{ entity_type: "evento", entity_version: 1 }]);
  expect(await ocupados(a, [nova.id])).toEqual([]);
});

it("diz onde a sessão está agora e retira só a da própria conta", async () => {
  const nova = sessao(9 * 60);
  await naConta(a, (c) => criarSessoesDeEstudo(c, [nova], "web"));
  const onde = (pessoa: Pessoa) => naConta(pessoa, (c) => sessoesNaAgenda(c, [nova.id]));
  expect([...(await onde(a))]).toEqual([
    [nova.id, { data: "2026-03-17", inicio: 9 * 60, minutos: 30 }],
  ]);
  expect((await onde(b)).size).toBe(0);

  await naConta(b, (c) => retirarSessoesDeEstudo(c, [nova.id], "web"));
  expect((await onde(a)).size).toBe(1);
  expect(await noDiario(b, nova.id)).toEqual([]);

  await naConta(a, (c) => retirarSessoesDeEstudo(c, [nova.id], "web"));
  expect((await onde(a)).size).toBe(0);
  expect(await noDiario(a, nova.id)).toEqual([
    { entity_type: "evento", entity_version: 1 },
    { entity_type: "evento", entity_version: 2 },
  ]);
  const semana = await a.consulta("semanaDaAgenda", { date: "2026-03-17" });
  expect(semana.corpo.data.occurrences).toEqual([]);
});
