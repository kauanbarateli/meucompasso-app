import { ENDERECOS } from "../telas/enderecos.ts";
import { expect, test } from "./casca.ts";

test("sonda do foco depois de recarregar com a folha aberta", async ({ page, app, casca }) => {
  test.skip(casca !== "next", "A cobertura da recarga é do site.");
  const titulo = "Tarefa da sonda de foco";
  await app.abrir();
  await app.tarefaDeOntem(titulo);
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await page.getByRole("button", { name: titulo, exact: true }).click();
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(titulo);
  await page.addInitScript(() => {
    const eventos: string[] = [];
    (window as unknown as { eventosDoFoco: string[] }).eventosDoFoco = eventos;
    const nome = (alvo: EventTarget | null) => {
      if (!(alvo instanceof Element)) return "nada";
      return `${alvo.tagName.toLowerCase()}:${alvo.getAttribute("aria-label") ?? alvo.id.split("-").at(-1)}`;
    };
    const coberta = () =>
      document.querySelector("[data-com-conta][data-sessao-por-conferir]") ? "coberta" : "à vista";
    const original = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () {
      eventos.push(`abrir ${coberta()}`);
      original.call(this);
      eventos.push(`aberta, ativo ${nome(document.activeElement)}`);
    };
    for (const tipo of ["focusin", "focusout", "input"])
      document.addEventListener(tipo, (evento) => eventos.push(`${tipo} ${nome(evento.target)}`), true);
    let antes = "";
    new MutationObserver(() => {
      const agora = coberta();
      if (agora !== antes) eventos.push(agora);
      antes = agora;
    }).observe(document, { subtree: true, childList: true, attributeFilter: ["data-sessao-por-conferir"] });
  });
  await page.reload();
  await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(titulo);
  await page.evaluate(() => (window as unknown as { eventosDoFoco: string[] }).eventosDoFoco.push("escrever"));
  await detalhe.getByLabel("Descrição").fill("Descrição sintética");
  const eventos = await page.evaluate(
    () => (window as unknown as { eventosDoFoco: string[] }).eventosDoFoco,
  );
  const valor = await detalhe.getByLabel("Descrição").inputValue();
  console.log(JSON.stringify({ valor, eventos }));
  expect(valor).toBe("Descrição sintética");
});
