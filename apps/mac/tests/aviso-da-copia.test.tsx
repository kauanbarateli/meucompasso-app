import { instante } from "@app/base/tempo";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AvisoDaCopia } from "../pacote/aviso-da-copia.tsx";
import { SalvarImpedido } from "../pacote/salvar-impedido.tsx";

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
      <AvisoDaCopia estado={{ situacao: "chave_bloqueada", pendencias: 0 }} />,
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
    [0, "Autorize o acesso no Chaveiro para abrir a cópia deste Mac.</p>"],
    [1, "1 alteração está guardada neste Mac e ainda não foi enviada."],
    [3, "3 alterações estão guardadas neste Mac e ainda não foram enviadas."],
    [null, "Pode haver alterações guardadas neste Mac que ainda não foram enviadas."],
  ])("com a chave trancada, avisa do que ainda não saiu (%s)", (pendencias, texto) => {
    const aviso = renderToStaticMarkup(
      <AvisoDaCopia estado={{ situacao: "chave_bloqueada", pendencias }} />,
    );
    expect(aviso).toContain(texto);
  });

  it("o salvar que não saiu abre por cima, com o motivo e o botão da chave", () => {
    const janela = renderToStaticMarkup(
      <SalvarImpedido
        motivo="Não foi salvo: há alterações guardadas."
        estado={{ situacao: "chave_bloqueada", pendencias: 1 }}
        fechar={() => {}}
      />,
    );
    expect(janela).toContain('aria-label="Não foi salvo"');
    expect(janela).toContain("Não foi salvo: há alterações guardadas.");
    expect(janela).toContain("Abrir a chave");
    expect(janela).toContain("Voltar ao texto");
  });

  it("sem resposta do serviço, o nome da janela não afirma que não salvou", () => {
    const janela = renderToStaticMarkup(
      <SalvarImpedido
        motivo="Não deu para confirmar se foi salvo."
        semConfirmacao
        estado={{ situacao: "chave_bloqueada", pendencias: 0 }}
        fechar={() => {}}
      />,
    );
    expect(janela).toContain('aria-label="Sem confirmação"');
    expect(janela).not.toContain("Não foi salvo");
    expect(janela).toContain("Voltar ao texto");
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
