import { expect, test } from "@playwright/test";

type Mensagem = { type: string; name?: string };
type Ponte = { postMessage(mensagem: Mensagem): Promise<unknown> };

for (const caso of [
  { nome: "como está", atraso: 0, espera: false },
  { nome: "Agenda lenta", atraso: 1500, espera: false },
  { nome: "Agenda lenta, com a espera certa", atraso: 1500, espera: true },
]) {
  test(`Seu dia sem internet: ${caso.nome}`, async ({ browser, baseURL }) => {
    test.setTimeout(280_000);
    const linhas: string[] = [];
    const total = caso.atraso ? 5 : 25;
    for (let vez = 1; vez <= total; vez++) {
      const contexto = await browser.newContext({ ...(baseURL && { baseURL }) });
      const page = await contexto.newPage();
      if (caso.atraso) {
        await page.addInitScript((atraso) => {
          let instalada: unknown;
          Object.defineProperty(window, "webkit", {
            configurable: true,
            get: () => instalada,
            set: (valor: { messageHandlers: { ponte: Ponte } }) => {
              instalada = valor;
              const ponte = valor.messageHandlers.ponte;
              const original = ponte.postMessage.bind(ponte);
              ponte.postMessage = async (m) => {
                const r = await original(m);
                if (m.type === "consultar" && m.name === "agendaDoSeuDia")
                  await new Promise((f) => setTimeout(f, atraso));
                return r;
              };
            },
          });
        }, caso.atraso);
      }
      await page.goto("/");
      await expect(page.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
      if (caso.espera) await expect(page.getByText("Nenhuma prioridade para hoje.")).toBeVisible();
      const carregando = await page.evaluate(() => {
        const ponte = (window as unknown as { webkit: { messageHandlers: { ponte: Ponte } } }).webkit
          .messageHandlers.ponte;
        const enviar = ponte.postMessage.bind(ponte);
        ponte.postMessage = (m) =>
          m.type === "consultar" && m.name === "agendaDoSeuDia"
            ? Promise.resolve({
                contract: "ponte-mac/v1",
                ok: false,
                error: { code: "sem_internet", message: "Sem internet." },
              })
            : enviar(m);
        const ainda = document.body.innerText.includes("Carregando prioridades");
        window.dispatchEvent(new Event("focus"));
        return ainda;
      });
      const viu = await page
        .getByText("A Agenda precisa de internet para carregar os compromissos.")
        .first()
        .waitFor({ timeout: 5000 })
        .then(() => true, () => false);
      linhas.push(`${carregando ? "em voo" : "lida"}:${viu ? "avisou" : "NAO AVISOU"}`);
      await contexto.close();
    }
    const conta: Record<string, number> = {};
    for (const l of linhas) conta[l] = (conta[l] ?? 0) + 1;
    // Sempre vermelho, para o resultado aparecer no registro.
    expect(`SONDA ${JSON.stringify(conta)}`).toBe("");
  });
}
