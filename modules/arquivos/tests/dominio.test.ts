import { expect, test } from "vitest";
import {
  type EntradaDaArvore,
  itensParaExcluir,
  itensParaRestaurar,
  somarUso,
  verificarDestino,
} from "../dominio.ts";

function pasta(id: string, parent_id: string | null, name = id): EntradaDaArvore {
  return { id, parent_id, name, kind: "folder", trash_id: null };
}

test("recusa mover uma pasta para ela mesma ou para uma descendente", () => {
  const avó = pasta("avó", null);
  const arvore = [avó, pasta("mãe", "avó"), pasta("filha", "mãe")];

  expect(verificarDestino(arvore, { ...avó, parent_id: "avó" })).toBe("ciclo");
  expect(verificarDestino(arvore, { ...avó, parent_id: "filha" })).toBe("ciclo");
  expect(verificarDestino(arvore, { ...avó, parent_id: null })).toBeNull();
});

test("considera nomes iguais sem distinção de caixa e aplica os tetos de árvore", () => {
  const raiz = pasta("raiz", null, "Café");
  expect(verificarDestino([raiz], pasta("nova", null, "CAFE\u0301"))).toBe("nome_repetido");

  const cheia = Array.from({ length: 500 }, (_, i) => pasta(String(i), raiz.id));
  expect(verificarDestino([raiz, ...cheia], pasta("nova", raiz.id))).toBe("pasta_cheia");

  const alta = Array.from({ length: 16 }, (_, i) =>
    pasta(String(i), i === 0 ? null : String(i - 1)),
  );
  expect(verificarDestino(alta, pasta("nova", "15"))).toBe("profundidade");
});

test("restaura o caminho mesmo se a pasta superior foi excluída separadamente", () => {
  const avo = pasta("avó", null);
  const mae = pasta("mãe", avo.id);
  const filha = pasta("filha", mae.id);
  const anterior = { ...pasta("anterior", mae.id), trash_id: "gesto-anterior" };
  const arvore = [avo, mae, filha, anterior];
  expect(itensParaExcluir(arvore, mae.id)).toEqual([mae.id, filha.id]);
  expect(
    itensParaRestaurar(
      [
        { ...avo, trash_id: "gesto-maior" },
        { ...mae, trash_id: "gesto-menor" },
        { ...filha, trash_id: "gesto-menor" },
        anterior,
      ],
      mae.id,
    ),
  ).toEqual([avo.id, mae.id, filha.id]);
});

test("soma apenas os bytes informados como guardados, incluindo lixeira no total", () => {
  expect(
    somarUso([
      { stored_size: 3_000_000, trash_id: null },
      { stored_size: 124, trash_id: "gesto" },
    ]),
  ).toEqual({ total_bytes: 3_000_124, trash_bytes: 124 });
});
