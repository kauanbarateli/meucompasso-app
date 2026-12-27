import { fuso } from "@app/base/tempo";
import { expect, it } from "vitest";
import type { FragmentosDeTar } from "../lib/exportacao-fragmentos.ts";
import { paginaDeLeitura } from "../lib/exportacao-leitura.ts";
import { entradaDeTar, linhaLegivel } from "../lib/exportacao-tar.ts";

it("mantém o texto da pessoa legível sem permitir marcação ativa", () => {
  const entrada = { title: '<img src=x onerror="alert(1)"> & ação' };
  const html = linhaLegivel("tarefas", "tarefas", entrada);
  expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; ação");
  expect(html).not.toContain("<img");
});

it("codifica uma entrada USTAR com tamanho, checksum e alinhamento de bloco", () => {
  const { cabecalho, enchimento } = entradaDeTar("dados/tarefas/1.ndjson", 7);
  expect(cabecalho.length).toBe(512);
  expect(cabecalho.toString("ascii", 257, 265)).toBe("ustar\0" + "00");
  expect(Number.parseInt(cabecalho.toString("ascii", 124, 136), 8)).toBe(7);
  const soma = [...cabecalho].reduce(
    (total, byte, posicao) => total + (posicao >= 148 && posicao < 156 ? 32 : byte),
    0,
  );
  expect(Number.parseInt(cabecalho.toString("ascii", 148, 156), 8)).toBe(soma);
  expect(enchimento).toEqual(Buffer.alloc(505));
});

it("recusa nomes capazes de gravar fora da pasta extraída", () => {
  expect(() => entradaDeTar("../fora", 1)).toThrow();
  expect(() => entradaDeTar("/fora", 1)).toThrow();
});

it("recusa um campo do JSON que o módulo não rotulou para leitura", async () => {
  const escrita = { limiteDaEntrada: 2048 } as FragmentosDeTar;
  const pagina = paginaDeLeitura(
    escrita,
    {
      titulo: "Tarefas",
      arquivo: "tarefas",
      campos: { title: { rotulo: "Título" } },
    },
    fuso("America/Sao_Paulo"),
  );
  await expect(pagina.adicionar({ title: "Sintética", status: "done" })).rejects.toThrow(
    "Campo sem rótulo na cópia: tarefas.status",
  );
});

it("pagina a leitura com rótulos, fuso e dia civil e escapa o texto da pessoa", async () => {
  const paginas = new Map<string, string>();
  const escrita = {
    limiteDaEntrada: 64 * 1024,
    async texto(nome: string, conteudo: string) {
      paginas.set(nome, conteudo);
    },
  } as FragmentosDeTar;
  const pagina = paginaDeLeitura(
    escrita,
    {
      titulo: "Tarefas",
      arquivo: "tarefas",
      campos: {
        title: { rotulo: "Título" },
        status: { rotulo: "Situação", codigos: ["done"], valores: { done: "Concluída" } },
        due_on: { rotulo: "Dia do prazo", formato: "dia" },
        deleted_at: { rotulo: "Exclusão", formato: "instante" },
      },
    },
    fuso("America/Sao_Paulo"),
  );
  for (let ordem = 0; ordem < 51; ordem++) {
    await pagina.adicionar({
      title: ordem === 0 ? "<script>texto</script>" : "",
      status: "done",
      due_on: "2026-03-16",
      deleted_at: "2026-03-16T01:00:00.000Z",
    });
  }
  await pagina.concluir();
  expect([...paginas.keys()]).toEqual(["leitura/tarefas.html", "leitura/tarefas-2.html"]);
  const primeira = paginas.get("leitura/tarefas.html") ?? "";
  const segunda = paginas.get("leitura/tarefas-2.html") ?? "";
  expect(primeira).toContain("Próxima página");
  expect(segunda).toContain("Página anterior");
  expect(primeira).toContain("Concluída");
  expect(primeira).toContain("16/03/2026");
  expect(primeira).toMatch(/Excluída em 15\/03\/2026.*22:00/);
  expect(primeira).toContain("&lt;script&gt;texto&lt;/script&gt;");
  expect(segunda).toContain("—");
});

it("protege texto marcado ao copiar a leitura para uma planilha, preservando o JSON original", async () => {
  const paginas = new Map<string, string>();
  const escrita = {
    limiteDaEntrada: 64 * 1024,
    async texto(nome: string, conteudo: string) {
      paginas.set(nome, conteudo);
    },
  } as FragmentosDeTar;
  const pagina = paginaDeLeitura(
    escrita,
    {
      titulo: "Extrato",
      arquivo: "extrato",
      campos: {
        description: { rotulo: "Descrição", protegerPlanilha: true },
      },
    },
    fuso("UTC"),
  );
  const linha = { description: " =1+1" };
  await pagina.adicionar(linha);
  await pagina.concluir();
  expect(paginas.get("leitura/extrato.html")).toContain("&#39; =1+1");
  expect(linha.description).toBe(" =1+1");
});
