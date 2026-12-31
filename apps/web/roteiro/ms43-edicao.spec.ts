import { mesDaAgenda, leituraDaAgendaDoMotor } from "@app/agenda/local";
import { fuso, instante } from "@app/base/tempo";
import { test, expect } from "./casca.ts";

test("o pacote relê o mês da cópia depois de cada mudança do compromisso", async ({
  app,
  page,
}) => {
  const agora = instante("2026-04-22T12:00:00.000Z");
  await page.clock.setFixedTime(new Date(agora));
  await app.abrir("America/Sao_Paulo");
  // O serviço em memória da ponte só monta semanas. Projeta os registros salvos por ele
  // com a mesma função que o pacote usa para ler o mês da cópia.
  await page.exposeFunction("projetarMesDaCopia", async (eventos: any[], params: any) => {
    const registros = eventos
      .filter((e) => !e.excluido)
      .map((e) => ({
        type: "evento",
        entity_id: e.id,
        version: e.version,
        epoca: null,
        apos: null,
        situacao: "em_dia" as const,
        fields: {
          title: e.title,
          category: e.category,
          location: "",
          description: "",
          quando: JSON.stringify({ schedule: e.schedule, recurrence: e.recurrence }),
          exceptions_version: e.exceptions_version,
          excluido: false,
        },
      }));
    return mesDaAgenda(leituraDaAgendaDoMotor({ registros, pendencias: [] }), params, {
      agora,
      fuso: fuso("America/Sao_Paulo"),
      copiadoEm: agora,
    });
  });
  await page.evaluate(() => {
    const w = window as any;
    const bridge = w.webkit.messageHandlers.ponte;
    const previous = bridge.postMessage.bind(bridge);
    bridge.postMessage = async (p: any) => {
      if (p.type === "consultar" && p.name === "mesDaAgenda") {
        const { eventos = [] } = JSON.parse(sessionStorage.getItem("roteiro") ?? "{}");
        const data = await w.projetarMesDaCopia(eventos, p.params);
        return { contract: "ponte-mac/v1", ok: true, data };
      }
      return previous(p);
    };
  });
  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  const botao = (name: string) => page.getByRole("button", { name, exact: true });
  const mes = page.getByRole("region", { name: "Calendário mensal" });
  const dia = (data: string) => mes.locator(`button:has(time[datetime="${data}"])`);
  const lista = page.locator(".agenda-resumo-do-mes");
  await botao("Mês").click();
  await expect(dia("2026-04-08")).toHaveAccessibleName(/0 compromissos/);
  await botao("Novo evento").click();
  const nova = page.getByRole("dialog", { name: "Novo evento" });
  await nova.getByLabel("Título", { exact: true }).fill("Oficina de desenho");
  await nova.getByLabel("Data", { exact: true }).fill("2026-04-08");
  await botao("Salvar compromisso").click();
  await expect(dia("2026-04-08")).toContainText("Oficina de desenho");
  await dia("2026-04-08").click();
  await lista.getByRole("button", { name: /^Oficina de desenho/ }).click();
  const editar = page.getByRole("dialog", { name: "Editar evento" });
  await editar.getByLabel("Título", { exact: true }).fill("Oficina de pintura");
  await editar.getByLabel("Data", { exact: true }).fill("2026-04-27");
  await botao("Salvar compromisso").click();
  await expect(dia("2026-04-27")).toContainText("Oficina de pintura");
  await expect(dia("2026-04-08")).toHaveAccessibleName(/0 compromissos/);
  await botao("Próximo mês").click();
  await expect(dia("2026-05-25")).toHaveAccessibleName(/0 compromissos/);
  await botao("Mês anterior").click();
  await expect(dia("2026-04-27")).toContainText("Oficina de pintura");
  await dia("2026-04-27").click();
  await lista.getByRole("button", { name: /^Oficina de pintura/ }).click();
  await editar.getByRole("button", { name: "Excluir", exact: true }).click();
  await botao("Excluir compromisso").click();
  await expect(editar).toBeHidden();
  await expect(dia("2026-04-27")).toHaveAccessibleName(/0 compromissos/);
  await dia("2026-04-08").click();
  await expect(dia("2026-04-08")).toHaveAttribute("aria-pressed", "true");
  await expect(dia("2026-04-27")).toHaveAccessibleName(/0 compromissos/);
});
