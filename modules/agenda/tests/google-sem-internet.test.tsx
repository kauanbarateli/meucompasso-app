/** O compromisso do Google sem internet: o campo fica desabilitado, com a explicação à vista. */
import { fuso } from "@app/base/tempo";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CategoriaDoGoogle } from "../lib/categoria-google.tsx";
import {
  type EscritaDaAgendaNoMac,
  GOOGLE_SEM_INTERNET,
  ProvedorDaAgendaNoMac,
} from "../lib/no-mac.tsx";

const estado = { revisao: 1, copiadoEm: "2026-03-16T13:00:00.000Z", presas: [] };
const escrita: EscritaDaAgendaNoMac = {
  estado: () => estado,
  observar: () => () => {},
  tentar: async () => {},
  descartar: async () => {},
};

const tela = (semInternet: boolean) =>
  renderToStaticMarkup(
    <ProvedorDaAgendaNoMac escrita={escrita} semInternet={semInternet}>
      <CategoriaDoGoogle
        id="categoria"
        categoria="work"
        ocupada={false}
        fuso={fuso("America/Sao_Paulo")}
        aoMudar={() => {}}
      />
    </ProvedorDaAgendaNoMac>,
  );

it("sem internet, mudar o compromisso do Google fica indisponível, com explicação", () => {
  const semRede = tela(true);
  expect(semRede).toMatch(/<select[^>]*disabled/);
  expect(semRede).toContain('aria-describedby="categoria-leitura"');
  expect(semRede).toContain(GOOGLE_SEM_INTERNET);
  expect(semRede).toContain("Cópia de 16 de março de 2026");
});

it("com internet, o campo abre sem aviso", () => {
  const comRede = tela(false);
  expect(comRede).not.toMatch(/<select[^>]*disabled/);
  expect(comRede).not.toContain(GOOGLE_SEM_INTERNET);
});
