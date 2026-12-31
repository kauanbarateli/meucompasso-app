// capturas: mc30-01ms43rolagem --project=next
import { resolve } from "node:path";
import { expect, test } from "./casca.ts";
import { subirComCofre } from "./servico-com-cofre.ts";
test.use({
  baseURL: async ({ baseURL }, use, info) => {
    if (process.env.CAPTURAS !== "1" || info.project.name !== "next") return use(baseURL);
    const server = await subirComCofre("start", crypto.randomUUID());
    try {
      await use(server.origem);
    } finally {
      await server.parar();
    }
  },
});
import { diaCivil, fuso, somarDias } from "@app/base/tempo";
import { inicioDaSemana } from "@app/agenda/dominio";
import { COMANDOS } from "./envios.ts";
const PESSOAL = "00000000-0000-4000-8000-00000000a001";
const TRABALHO = "00000000-0000-4000-8000-00000000a002";

interface Filtro {
  own_visible: boolean;
  hidden_connections: string[];
}

function compromisso(dia: string, conexao: string, conta: string, titulo: string, hora: number) {
  const id = `00000000-0000-4000-8000-0000000000${hora}`;
  const inicio = `${String(hora).padStart(2, "0")}:00`;
  return {
    event_id: id,
    original_date: dia,
    title: titulo,
    category: "meetings",
    external: {
      original: null,
      category_key: `chave-${hora}`,
      category_override: null,
      response: "aceito",
      sources: [
        {
          connection_id: conexao,
          connection_label: conta,
          event_id: id,
          calendar_id: "00000000-0000-4000-8000-00000000ca01",
          occurrence_key: JSON.stringify([`evento-${hora}`, "unico"]),
          title: titulo,
          location: "Sala sintética",
          meeting_url: null,
          self_response: "accepted",
          attendees_incomplete: true,
          attendees: [
            { name: "Pessoa Sintética", email: "pessoa@exemplo.invalid", response: "tentative" },
          ],
        },
      ],
    },
    // São Paulo está três horas atrás.
    starts_at: `${dia}T${String(hora + 3).padStart(2, "0")}:00:00.000Z`,
    ends_at: `${dia}T${String(hora + 4).padStart(2, "0")}:00:00.000Z`,
    schedule: { date: dia, time_zone: "America/Sao_Paulo", time: inicio, duration_minutes: 60 },
  };
}

test("Mês conectado, Hoje fixo, duas contas, falta de rede e retomada", async ({
  app,
  page,
}, info) => {
  test.setTimeout(142000);
  const mac = info.project.name.startsWith("mac-");
  const hoje = "2026-04-22";
  const zona = "America/Sao_Paulo";
  const agora = "2026-04-22T12:00:00.000Z";
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date(agora));
  await app.abrir(zona);
  const frames = [
    [1440, 900],
    [1024, 768],
    [900, 600],
  ] as const;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const month = page.getByRole("region", { name: "Calendário mensal" });
  const side = page.getByRole("complementary", { name: "Calendários" });
  const today = side.locator(".agenda-hoje");
  const date = (day: string) => month.locator('button:has(time[datetime="' + day + '"])');
  const work = side.getByRole("checkbox", { name: "Conta de trabalho" });
  const size = async () => page.setViewportSize({ width: 1440, height: 900 });
  const events = [
    ["03-30", "Pauta", 10],
    ["04-01", "Aquarela", 14],
    ["04-02", "Mentoria", 16],
    ["04-04", "Feira", 10],
    ["04-06", "Oficina", 11],
    ["04-07", "Estúdio", 14],
    ["04-09", "Jardim", 10],
    ["04-10", "Reunião", 15],
    ["04-12", "Museu", 11],
    ["04-13", "Aula", 10],
    ["04-15", "Revisão", 14],
    ["04-15", "Trilha", 11],
    ["04-16", "Roteiro", 16],
    ["04-17", "Leitura", 10],
    ["04-18", "Ensaio", 11],
    ["04-20", "Esboço", 15],
    ["04-22", "Desenho", 10],
    ["04-22", "Planejamento", 14],
    ["04-23", "Pintura", 11],
    ["04-24", "Entrega", 14],
    ["04-26", "Pedal", 10],
    ["04-27", "Pesquisa", 14],
    ["04-28", "Parque", 11],
    ["04-29", "Ateliê", 10],
    ["04-30", "Equipe", 14],
    ["05-02", "Cinema", 11],
    ["05-08", "Gravura", 10],
    ["05-13", "Estudos", 11],
    ["05-22", "Escola", 10],
    ["06-22", "Projeto", 14],
    ["06-23", "Teatro", 10],
    ["06-26", "Galeria", 11],
  ] as const;
  const all = events
    .map(([day, title, h]) => {
      const v = compromisso(
        "2026-" + day,
        h >= 14 ? TRABALHO : PESSOAL,
        h >= 14 ? "Conta de trabalho" : "Conta pessoal",
        title,
        h,
      );
      v.event_id = crypto.randomUUID();
      for (const source of v.external.sources) source.event_id = v.event_id;
      v.category = h >= 14 ? "meetings" : h === 11 ? "study" : "personal";
      return v;
    })
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  let filtro: Filtro = { own_visible: true, hidden_connections: [] },
    version = 1,
    offline = false,
    semMes = false;
  const dados = (nome: string, params?: { date?: string }) => {
    const data = diaCivil(params?.date ?? hoje);
    const range = (a: string, b: string) => ({
      starts_on: a,
      ends_before: b,
      time_zone: zona,
      limited: false,
      occurrences: [
        ...all.filter(
          (v) =>
            v.original_date >= a &&
            v.original_date < b &&
            v.external.sources.every(
              (source) => !filtro.hidden_connections.includes(source.connection_id),
            ),
        ),
        ...(a <= hoje && hoje < b
          ? [
              {
                busy: true,
                starts_at: "2026-04-22T20:00:00.000Z",
                ends_at: "2026-04-22T21:00:00.000Z",
              },
            ]
          : []),
      ],
    });
    if (nome === "semanaDaAgenda") {
      const a = inicioDaSemana(data);
      return {
        ...range(a, somarDias(a, 7)),
        today: hoje,
        google: {
          version,
          filter: filtro,
          retention_start: "2026-01-01T00:00:00.000Z",
          accounts: [
            [PESSOAL, "Conta pessoal"],
            [TRABALHO, "Conta de trabalho"],
          ].map(([id, label]) => ({
            id,
            label,
            status: "active",
            reason: null,
            updated_at: agora,
            delayed_since: null,
          })),
        },
      };
    }
    const first = diaCivil(data.slice(0, 7) + "-01"),
      following = diaCivil(somarDias(first, 31).slice(0, 7) + "-01");
    return {
      today: hoje,
      time_zone: zona,
      hoje: range(hoje, "2026-04-23"),
      mes: range(inicioDaSemana(first), somarDias(inicioDaSemana(somarDias(following, -1)), 7)),
    };
  };
  const ask = (p: any) => {
    const prefix = { contract: "ponte-mac/v1", ok: true };
    if (offline || (p.name === "mesDaAgenda" && semMes))
      return { ...prefix, ok: false, error: { code: "sem_internet", message: "Sem internet." } };
    if (p.type === "enviar") {
      const op = p.operation;
      filtro = op.changes.filter.next;
      version++;
      return {
        ...prefix,
        receipt: {
          operation_id: op.operation_id,
          entity_id: op.entity_id,
          result: "applied",
          version,
        },
      };
    }
    return { ...prefix, data: dados(p.name, p.params) };
  };
  if (mac) {
    await page.exposeFunction("agendaMS43", ask);
    await page.evaluate(() => {
      const w = window as any;
      const bridge = w.webkit.messageHandlers.ponte;
      const previous = bridge.postMessage.bind(bridge);
      bridge.postMessage = async (p: any) => {
        if (
          (p.type === "consultar" && ["semanaDaAgenda", "mesDaAgenda"].includes(p.name)) ||
          (p.type === "enviar" && p.operation.command === "alterarPreferenciaGoogle")
        ) {
          if (!w.ponteSimulada.semInternet) return w.agendaMS43(p);
        }
        return previous(p);
      };
    });
    await page.getByRole("link", { name: "Agenda", exact: true }).click();
  } else {
    for (const name of ["semanaDaAgenda", "mesDaAgenda"]) {
      await page.route("**/api/v1/consultas/" + name + "*", async (route) => {
        const params = Object.fromEntries(new URL(route.request().url()).searchParams);
        const r = ask({ type: "consultar", params, name });
        if (!("data" in r)) return route.abort("internetdisconnected");
        return route.fulfill({
          json: { data: r.data },
          headers: { date: new Date(agora).toUTCString() },
        });
      });
    }
    await page.route(COMANDOS, async (route) => {
      const operation = route.request().postDataJSON();
      if (operation.command !== "alterarPreferenciaGoogle") return route.fallback();
      const r = ask({ type: "enviar", operation });
      if (!("receipt" in r)) return route.abort("internetdisconnected");
      return route.fulfill({ json: { receipt: r.receipt } });
    });
    await page.goto("/agenda?semana=2026-04-20");
  }
  await size();
  await expect(page.getByRole("region", { name: "Grade semanal" })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await button("Mês").click();
  const shot = async (name: string) => {
    for (const theme of ["claro", "grafite"]) {
      await page.emulateMedia({
        colorScheme: theme === "claro" ? "light" : "dark",
        reducedMotion: "reduce",
      });
      await page.evaluate(async (t) => {
        document.documentElement.dataset.mcTheme = t;
        await document.fonts.ready;
      }, theme);
      for (const [width, height] of frames) {
        await page.setViewportSize({ width, height });
        const snap = async (label: string) => {
          await page.evaluate(
            () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
          );
          await page.screenshot({
            path: resolve(
              process.cwd(),
              "../../test-results/fidelidade/MS-43",
              mac ? "Mac" : "Site",
              label + "-" + theme + "-" + width + ".png",
            ),
            animations: "disabled",
          });
        };
        if (name === "outro-mes") {
          if (width < 1160) await page.locator(".agenda-mostrar-calendarios").click();
          await expect(today).toBeVisible();
          await expect(today).toContainText("Desenho");
          await expect(today).toContainText("Planejamento");
          await today.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
          await today
            .getByRole("button", { name: "Ver dia" })
            .click({ trial: true, timeout: 4000 });
          await snap("hoje");
          if (width < 1160) await page.locator(".agenda-mostrar-calendarios").click();
          continue;
        }
        if (name === "filtro") {
          await expect(date("2026-04-15")).toHaveAccessibleName(/1 compromisso/);
          await expect(month).not.toContainText("Revisão");
          await date("2026-04-15").evaluate((el) =>
            el.scrollIntoView({ block: "center", behavior: "instant" }),
          );
          await snap("filtro");
          continue;
        }
        const middle = date(name === "mes" ? "2026-04-15" : "2026-06-24");
        await middle.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
        await middle.click({ trial: true, timeout: 4000 });
        await snap(name + "-rolagem");
        if (name === "mes") {
          for (const d of ["2026-04-02", "2026-04-08", "2026-04-15", "2026-04-23", "2026-04-30"]) {
            await date(d).evaluate((el) =>
              el.scrollIntoView({ block: "center", behavior: "instant" }),
            );
            await date(d).click({ timeout: 4000 });
            await expect(date(d)).toHaveAttribute("aria-pressed", "true");
            await expect(date("2026-04-15")).toContainText("Revisão");
          }
        } else {
          await button("Tentar novamente").evaluate((el) =>
            el.scrollIntoView({ block: "center", behavior: "instant" }),
          );
          await button("Tentar novamente").click({ trial: true, timeout: 4000 });
          await snap("retomar");
        }
      }
    }
    await size();
    await page.evaluate(() => window.scrollTo(0, 0));
  };
  for (const v of all.filter((v) => v.original_date < "2026-05-04"))
    await expect(date(v.original_date)).toContainText(v.title);
  await expect(month.locator(".agenda-cobertura")).toHaveCount(0);
  await expect(today).toContainText("Desenho");
  await expect(today).toContainText("Planejamento");
  await expect(today).not.toContainText("Ocupado");
  await expect(date(hoje)).toHaveAccessibleName(/2 compromissos/);
  await shot("mes");
  await date("2026-04-08").click();
  await expect(date("2026-04-08")).toHaveAttribute("aria-pressed", "true");
  await expect(today).toContainText("Planejamento");
  for (const view of ["Semana", "Dia", "Mês"]) {
    await button(view).click();
    await expect(today).toContainText("Planejamento");
    if (view === "Mês") await expect(today).not.toContainText("Ocupado");
    else await expect(today).toContainText("Ocupado");
  }
  await work.press("Space");
  await expect.poll(() => version).toBe(2);
  await expect(work).not.toBeChecked();
  await expect(date("2026-04-15")).toHaveAccessibleName(/1 compromisso/);
  await expect(date("2026-04-15")).toContainText("Trilha");
  await expect(month).not.toContainText("Revisão");
  await expect(today).not.toContainText("Planejamento");
  await expect(today).toContainText("Desenho");
  await shot("filtro");
  await work.press("Space");
  await expect.poll(() => version).toBe(3);
  await expect(date("2026-04-15")).toHaveAccessibleName(/2 compromissos/);
  await expect(today).toContainText("Planejamento");
  await button("Próximo mês").click();
  await expect(date("2026-05-22")).toContainText("Escola");
  await expect(date("2026-05-08")).toContainText("Gravura");
  await expect(today).toContainText("Desenho");
  await expect(today).toContainText("Planejamento");
  await expect(month).not.toContainText("Desenho");
  await shot("outro-mes");
  await date("2026-05-22").click();
  await expect(date("2026-05-22")).toHaveAttribute("aria-pressed", "true");
  semMes = true;
  await button("Próximo mês").click();
  await expect(date("2026-06-22")).toContainText("Projeto");
  await expect(date("2026-06-08")).toHaveAccessibleName(/Sem dados/);
  offline = true;
  if (mac)
    await page.evaluate(() => {
      (window as unknown as { ponteSimulada: { semInternet: boolean } }).ponteSimulada.semInternet =
        true;
    });
  else await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page
      .locator(".agenda-aviso")
      .filter({ hasText: /internet|atualizar a semana/i })
      .first(),
  ).toBeVisible();
  await expect(date("2026-06-08")).not.toHaveAccessibleName(/0 compromissos/);
  await expect(month.locator("button[title*='Sem dados']")).toHaveCount(28);
  await expect(date("2026-06-25")).toHaveAccessibleName(/0 compromissos/);
  await shot("sem-internet");
  semMes = offline = false;
  if (mac)
    await page.evaluate(() => {
      (window as unknown as { ponteSimulada: { semInternet: boolean } }).ponteSimulada.semInternet =
        false;
    });
  else await page.context().setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(date("2026-06-08")).toHaveAccessibleName(/0 compromissos/);
  await expect(month.locator(".agenda-cobertura")).toHaveCount(0);
  await button("Hoje").click();
  await expect(date(hoje)).toHaveAttribute("aria-pressed", "true");
  await expect(date("2026-04-15")).toContainText("Revisão");
});
