import { describe, expect, it } from "vitest";
import {
  MOTIVOS,
  posicaoNaSerie,
  recusaDaNovaMedida,
  recusaDoEpisodio,
  recusaDoMinuto,
  situacaoDaObra,
} from "../lib/assistir.ts";

describe("série", () => {
  it("avança para o episódio seguinte e conta os vistos da temporada", () => {
    expect(posicaoNaSerie([8, 8], { temporada: 2, episodio: 3 })).toMatchObject({
      vistos: 3,
      total: 8,
      percentual: 37.5,
      proximo: { temporada: 2, episodio: 4 },
    });
    expect(posicaoNaSerie([8, 8], { temporada: 2, episodio: 4 }).proximo).toEqual({
      temporada: 2,
      episodio: 5,
    });
  });

  it("no último episódio passa para a temporada seguinte, e sem ela não conclui sozinha", () => {
    expect(posicaoNaSerie([8, null], { temporada: 1, episodio: 8 })).toMatchObject({
      temporadaConcluida: true,
      proximo: { temporada: 2, episodio: 1 },
    });
    expect(posicaoNaSerie([8], { temporada: 1, episodio: 8 })).toMatchObject({
      temporadaConcluida: true,
      proximo: null,
    });
  });

  it("sem total conhecido não há barra nem limite", () => {
    expect(posicaoNaSerie([null], { temporada: 1, episodio: 30 })).toMatchObject({
      percentual: null,
      temporadaConcluida: false,
      proximo: { temporada: 1, episodio: 31 },
    });
  });

  it("recusa episódio e temporada que não existem, e pede confirmação para voltar", () => {
    const pedir = (temporada: number, episodio: number, confirmouVolta = false) =>
      recusaDoEpisodio({
        temporadas: [8, 8],
        destino: { temporada, episodio },
        anterior: { temporada: 2, episodio: 4 },
        confirmouVolta,
      })?.motivo ?? null;
    expect(pedir(2, 9)).toBe(MOTIVOS.episodioAcima);
    expect(pedir(3, 0)).toBe(MOTIVOS.temporadaInexistente);
    expect(pedir(1, 8)).toBe(MOTIVOS.confirmarVolta);
    expect(pedir(1, 8, true)).toBeNull();
    expect(pedir(2, 5)).toBeNull();
  });
});

describe("filme", () => {
  it("recusa minuto acima da duração, mesmo com a volta confirmada", () => {
    const pedir = (minuto: number, confirmouVolta = false) =>
      recusaDoMinuto({ duracao: 108, minuto, anterior: 42, confirmouVolta })?.motivo ?? null;
    expect(pedir(109, true)).toBe(MOTIVOS.minutoAcima);
    expect(pedir(108)).toBeNull();
    expect(pedir(10)).toBe(MOTIVOS.confirmarVolta);
  });
});

it("mudar a duração ou as temporadas não apaga o que já foi visto", () => {
  const vistos = [{ temporada: null, episodio: null, minuto: 42 }];
  expect(recusaDaNovaMedida({ duracao: 41, vistos })?.motivo).toBe(MOTIVOS.duracaoMenor);
  expect(recusaDaNovaMedida({ duracao: 42, vistos })).toBeNull();
  const serie = [{ temporada: 2, episodio: 4, minuto: null }];
  expect(recusaDaNovaMedida({ temporadas: [8], vistos: serie })?.motivo).toBe(
    MOTIVOS.temporadaMenor,
  );
  expect(recusaDaNovaMedida({ temporadas: [8, 3], vistos: serie })?.motivo).toBe(
    MOTIVOS.temporadaMenor,
  );
  expect(recusaDaNovaMedida({ temporadas: [8, null], vistos: serie })).toBeNull();
});

it("a escolha de situação vale até haver progresso mais novo", () => {
  const abandonou = { escolhida: "abandonado", escolhidaEm: "2026-03-10T10:00:00.000Z" } as const;
  expect(situacaoDaObra({ ...abandonou, progressoEm: "2026-03-09T10:00:00.000Z" })).toBe(
    "abandonado",
  );
  expect(situacaoDaObra({ ...abandonou, progressoEm: "2026-03-11T10:00:00.000Z" })).toBe(
    "em_andamento",
  );
  expect(situacaoDaObra({ escolhida: null, escolhidaEm: null, progressoEm: null })).toBe(
    "quero_ver",
  );
});
