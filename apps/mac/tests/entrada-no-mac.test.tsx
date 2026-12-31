import { instante } from "@app/base/tempo";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { AvisoDaCopia } from "../pacote/aviso-da-copia.tsx";
import { Entrada } from "../pacote/entrada.tsx";
import { fraseDoEnvio } from "../pacote/indicador-do-envio.tsx";

const marcar = (local: boolean) =>
  Object.assign(globalThis, { __servicoDesteMac: local || undefined });
const porta = {} as Parameters<typeof Entrada>[0]["porta"];
const tela = (acesso: Parameters<typeof Entrada>[0]["acesso"]) =>
  renderToStaticMarkup(<Entrada acesso={acesso} aoMudar={() => {}} porta={porta} />);

afterEach(() => marcar(false));

describe("entrada no Mac", () => {
  it("oferece criar conta só a quem ainda não entrou", () => {
    expect(tela({ situacao: "entrada" })).toContain("Criar uma conta");
    // Esperando o navegador, o que há é terminar ou cancelar.
    expect(tela({ situacao: "entrando" })).not.toContain("Criar uma conta");
    // Quem já tem acesso neste Mac volta a ele, e não a uma conta nova.
    expect(tela({ situacao: "pausado" })).not.toContain("Criar uma conta");
    expect(tela({ situacao: "indisponivel" })).not.toContain("Criar uma conta");
  });

  it("com o serviço neste Mac, diz como ligar em vez de só Sem internet", () => {
    const copia = () =>
      renderToStaticMarkup(
        <AvisoDaCopia
          estado={{
            situacao: "dados_de",
            hora: instante("2026-03-16T14:00:00.000Z"),
            fuso: "America/Sao_Paulo",
          }}
        />,
      );
    const falha = () => tela({ situacao: "entrada", aviso: "sem_internet" });
    const resumo = { situacao: "sem_internet", esperando: 2 } as Parameters<typeof fraseDoEnvio>[0];
    const envio = () => fraseDoEnvio(resumo);

    expect([copia(), falha(), envio()].join()).not.toContain("serviço");
    marcar(true);
    for (const texto of [copia(), falha()]) {
      expect(texto).toContain("Ligar o serviço");
      expect(texto).not.toContain("Sem internet");
    }
    expect(envio()).toBe("2 mudanças esperam o serviço deste Mac ligar.");
    // Antes de abrir o navegador, a tela já diz o que fazer se a página não carregar.
    expect(tela({ situacao: "entrando" })).toContain("Ligar o serviço");
  });
});
