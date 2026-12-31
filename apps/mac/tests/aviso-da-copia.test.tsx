import { instante } from "@app/base/tempo";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AvisoDaCopia } from "../pacote/aviso-da-copia.tsx";

describe("aviso da cópia no Mac", () => {
  it("mostra o selo e a data só para uma cópia cuja leitura foi conferida", () => {
    const pronta = renderToStaticMarkup(
      <AvisoDaCopia
        estado={{
          situacao: "dados_de",
          hora: instante("2026-03-16T14:00:00.000Z"),
          fuso: "America/Sao_Paulo",
        }}
      />,
    );
    expect(pronta).toContain("Sem internet");
    expect(pronta).toContain("Disponível sem internet");
    expect(pronta).toContain(
      "Você pode consultar as tarefas. Para criar ou editar, conecte-se à internet.",
    );
    expect(
      renderToStaticMarkup(<AvisoDaCopia estado={{ situacao: "carregando" }} />),
    ).not.toContain("Disponível sem internet");
    expect(renderToStaticMarkup(<AvisoDaCopia estado={{ situacao: "ao_vivo" }} />)).not.toContain(
      "Disponível sem internet",
    );
  });

  it("dá instrução própria quando a cópia para por falta de espaço", () => {
    const aviso = renderToStaticMarkup(<AvisoDaCopia estado={{ situacao: "sem_espaco" }} />);
    expect(aviso).toContain("Sem espaço no Mac");
    expect(aviso).toContain("Libere espaço neste Mac para preparar a cópia das tarefas.");
  });

  it("pede acesso ao Chaveiro antes de oferecer outra cópia", () => {
    const bloqueada = renderToStaticMarkup(
      <AvisoDaCopia estado={{ situacao: "chave_bloqueada" }} />,
    );
    expect(bloqueada).toContain("Abrir a chave");
    expect(bloqueada).not.toContain("Preparar outra cópia");
    const recusada = renderToStaticMarkup(
      <AvisoDaCopia estado={{ situacao: "precisa_decisao", pendencias: 1, recusada: true }} />,
    );
    expect(recusada).toContain("O macOS não liberou a chave.");
    expect(recusada).toContain("Preparar outra cópia");
  });

  it.each([
    [1, "1 alteração ficou neste Mac e não foi enviada."],
    [2, "2 alterações ficaram neste Mac e não foram enviadas."],
    [null, "Não foi possível verificar quantas alterações ficaram sem envio."],
  ])("explica o destino das alterações quando a chave some (%s)", (pendencias, contagem) => {
    const aviso = renderToStaticMarkup(
      <AvisoDaCopia estado={{ situacao: "precisa_decisao", pendencias }} />,
    );
    expect(aviso).toContain(contagem);
    expect(aviso).toContain("Sem a chave, não é possível ler essas alterações.");
    expect(aviso).toContain("Preparar outra cópia não as envia.");
  });
});
