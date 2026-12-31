/** Cenas originais do MindSail. Como na Enseada, os vetores ficam em imagens
 * isoladas. As referências dos gradientes são locais a cada uma. Nenhum texto da
 * conta entra na arte. Os seis desenhos compartilham céu, costa, mar e barcos. */
import type { IconeDoHabito } from "../dominio.ts";

const CENAS = {
  book: 0,
  flame: 1,
  graduation: 2,
  steps: 3,
  target: 4,
  sprout: 5,
} as const satisfies Record<IconeDoHabito, number>;

export function estagio(feitas: number, meta: number) {
  return feitas === 0 ? 0 : feitas >= meta ? 3 : feitas * 2 >= meta ? 2 : 1;
}
type Estagio = ReturnType<typeof estagio>;
export interface Gesto {
  de: Estagio;
  duracao: number;
}

function poses(t: Estagio) {
  const fim = Number(t === 3),
    meio = Number(t >= 2),
    inicio = Number(t >= 1);
  return {
    sun: [fim, 0, 22 - 22 * fim],
    glow: [fim * 0.52],
    birds: [0.4 + 0.2 * t, t * 3, -t],
    stars: [0.68 - 0.55 * fim],
    sail: [1, -21 + t * 14],
    sheet: [1],
    blaze: [1, 0, 0, 0.22 + 0.25 * t, 112, 73],
    ember: [inicio, 0, 7 - 5 * t],
    beam: [fim],
    pane1: [inicio],
    pane2: [meio],
    pane3: [fim],
    one: [inicio],
    two: [meio],
    three: [fim],
    ship: [1, t * 17],
    palm: [1, 0, 0, 0.38 + 0.21 * t, 102, 80],
  } as const;
}
type Camada = keyof ReturnType<typeof poses>;

const sky0 = ["#1f305f", "#2c3d68", "#273862", "#263761", "#243664", "#243c69"] as const,
  sky1 = ["#829ff1", "#e9ac9a", "#afaddb", "#91b8ef", "#93bce3", "#83cacc"] as const;
const rect = (w: number, h: number, r = 0, c = "white", x = 0, y = 0) =>
  '<rect x="' +
  x +
  '" y="' +
  y +
  '" width="' +
  w +
  '" height="' +
  h +
  '" rx="' +
  r +
  '" fill="' +
  c +
  '"/>';
export function paisagem(icone: IconeDoHabito, night: boolean, nivel: Estagio, gesto?: Gesto) {
  const i = CENAS[icone],
    id = "h" + i;
  const destino = poses(nivel);
  const origem = gesto && gesto.de !== nivel ? poses(gesto.de) : null;
  // Interpola só as camadas que mudaram neste toque. Sem gesto, gera apenas o quadro final.
  function part(k: Camada, body: string) {
    const [opacidade = 1, x = 0, y = 0, escala = 1, cx = 0, cy = 0]: readonly number[] = destino[k];
    const [antes = 1, dx = 0, dy = 0, tamanho = 1]: readonly number[] = origem?.[k] ?? destino[k];
    const tempo = 'dur="' + gesto?.duracao + 'ms"';
    const luz =
      antes === opacidade
        ? ""
        : '<animate attributeName="opacity" from="' +
          antes +
          '" to="' +
          opacidade +
          '" ' +
          tempo +
          "/>";
    const mover = (tipo: string, de: string, para: string) =>
      de === para
        ? ""
        : '<animateTransform attributeName="transform" type="' +
          tipo +
          '" from="' +
          de +
          '" to="' +
          para +
          '" ' +
          tempo +
          "/>";
    let desenho = body;
    if (escala !== 1 || tamanho !== 1)
      desenho =
        '<g transform="translate(' +
        cx +
        " " +
        cy +
        ')"><g transform="scale(' +
        escala +
        ')">' +
        mover("scale", String(tamanho), String(escala)) +
        '<g transform="translate(' +
        -cx +
        " " +
        -cy +
        ')">' +
        body +
        "</g></g></g>";
    return (
      '<g opacity="' +
      opacidade +
      '" transform="translate(' +
      x +
      " " +
      y +
      ')">' +
      luz +
      mover("translate", dx + " " + dy, x + " " + y) +
      desenho +
      "</g>"
    );
  }

  const c = (x: number, y: number, r: number, col: string, o = 1) =>
      '<circle cx="' +
      x +
      '" cy="' +
      y +
      '" r="' +
      r +
      '" fill="' +
      col +
      '" opacity="' +
      o +
      '"/>',
    e = (x: number, y: number, rx: number, ry: number, col: string, o = 1) =>
      '<ellipse cx="' +
      x +
      '" cy="' +
      y +
      '" rx="' +
      rx +
      '" ry="' +
      ry +
      '" fill="' +
      col +
      '" opacity="' +
      o +
      '"/>';
  const p = (a: string, f: string, o = 1) =>
      '<path d="' + a + '" fill="' + f + '" opacity="' + o + '"/>',
    l = (a: string, s: string, w = 1, o = 1) =>
      '<path d="' +
      a +
      '" stroke="' +
      s +
      '" stroke-width="' +
      w +
      '" opacity="' +
      o +
      '" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
  const ref = (tag: string) => "url(#" + id + "-" + tag + ")";
  const grad = (tag: string, a: string, b: string, x = "0", y = "1", mid = "") =>
    '<linearGradient id="' +
    id +
    "-" +
    tag +
    '" x2="' +
    x +
    '" y2="' +
    y +
    '"><stop stop-color="' +
    a +
    '"/>' +
    mid +
    '<stop offset="1" stop-color="' +
    b +
    '"/></linearGradient>';
  const star = (x: number, y: number, f: number) =>
    '<path transform="translate(' +
    x +
    " " +
    y +
    ") scale(" +
    f +
    ')" fill="#fff5cf" d="M0-4Q.3-.4 3 0Q.3.4 0 4Q-.3.4-3 0Q-.3-.4 0-4"/>';
  const ink = "#17294c",
    cream = "#fff6dd",
    blue = night ? "#405b9d" : "#6a8dc7",
    haze = night ? "#b6ccf6" : "#deeaff",
    sea = night ? "#4864a0" : "#7aa9d1",
    deep = night ? "#182a52" : "#365b88",
    sunX = ([151, 69, 71, 93, 92, 150] as const)[i];
  let art =
    "<defs>" +
    grad(
      "sky",
      night
        ? sky0[i]
        : (["#83a7ea", "#c8b9d6", "#86b2e1", "#92bbf3", "#92b9e7", "#9ad2df"] as const)[i],
      night
        ? sky1[i]
        : (["#ffedd5", "#ffdea6", "#ffe9bd", "#ffecd0", "#ffecd1", "#ffebc6"] as const)[i],
      "0",
      ".72",
    ) +
    grad("sea", sea, deep) +
    grad("heat", "#f65536", "#ffd074") +
    grad("paper", "#fffdf1", "#e3d6b7", "1", "0") +
    grad("gold", "#ffac59", "#ffeabe") +
    '<radialGradient id="' +
    id +
    '-glow"><stop stop-color="#ffca76"/><stop offset="1" stop-color="#ffb172" stop-opacity="0"/></radialGradient>' +
    '<linearGradient id="' +
    id +
    '-beam"><stop stop-color="#ffe4a0" stop-opacity="0"/><stop offset="1" stop-color="#fff3be"/></linearGradient></defs>';
  art += rect(240, 96, 0, ref("sky")) + part("glow", c(sunX, 49, 70, ref("glow")));
  if (night)
    art += part(
      "stars",
      (
        [
          [24, 29, 0.7],
          [56, 24, 1],
          [93, 11, 0.72],
          [169, 26, 0.92],
          [149, 11, 0.44],
          [79, 32, 0.6],
          [133, 37, 0.7],
          [185, 17, 0.65],
          [112, 20, 0.56],
          [201, 42, 0.62],
        ] as const
      )
        .map(([x, y, k]) => star(x, y, k))
        .join("") +
        Array.from({ length: 26 }, (_, j) =>
          c((j * 37 + 41) % 223, 6 + ((j * 31 + 13) % 43), 0.65, cream),
        ).join(""),
    );
  art += part("sun", c(sunX, 51, 17, "#ffdf96", 0.35) + c(sunX, 51, 14, "#fff2c6"));
  art += p(
    "M0 37 Q20 36 27 41 Q40 39 49 44 H0ZM129 35 Q141 30 151 32 Q160 26 174 29 Q185 26 198 35Z",
    cream,
    0.25,
  );
  art += part(
    "birds",
    l(
      "M48 32q4-1 6 3q1-4 6-5 M63 24q3-1 4 2q2-3 5-4 M154 17q4 0 5 3q2-4 6-4",
      night ? cream : ink,
      1.2,
    ),
  );
  art +=
    p(
      "M0 53L24 41 36 45 49 44 71 54 114 56 137 53 154 47 166 48 181 39 196 41 220 35 240 32V62H0Z",
      blue,
      0.6,
    ) + p("M0 43Q41 49 55 55L97 60 150 58Q174 55 188 49L214 51 240 41V65H0Z", deep, 0.72);
  art += rect(240, 38, 0, ref("sea"), 0, 58) + l("M0 58H240", cream, 0.7, 0.45);
  let claros = "",
    escuros = "";
  for (let j = 0; j < 44; j++) {
    const risco =
      "M" + ((j * 121 + 19) % 239) + " " + (60 + ((j * 53) % 32)) + "h" + (3 + ((j * 11) % 17));
    if (j % 3 === 0) claros += risco;
    else escuros += risco;
  }
  art += l(claros, haze, 0.6, 0.55) + l(escuros, haze, 0.6, 0.26);
  art += part(
    "three",
    Array.from({ length: 9 }, (_, j) =>
      l(
        "M" + (sunX - ((j * 4) % 7) - 3) + " " + (59 + j * 2.7) + "h" + (5 + ((j * 31) % 11)),
        "#ffdfa6",
        1.35,
        0.78,
      ),
    ).join(""),
  );
  const yacht = (x: number, y: number, k: number) =>
    '<g transform="translate(' +
    x +
    " " +
    y +
    ") scale(" +
    k +
    ')">' +
    p("M-19 1H19L12 7H-13Z", ink) +
    l("M-18 1H18", "#ffb45d", 2) +
    p("M0-35V-2H-17Q-4-14 0-35", cream) +
    p("M3-28L16-2H3Z", "#fc965c") +
    l("M1-36V1", ink, 1.25) +
    p("M1-36H11L1-32Z", "#f7774c") +
    "</g>";
  function tower(x: number, y: number, k: number) {
    return (
      '<g transform="translate(' +
      x +
      " " +
      y +
      ") scale(" +
      k +
      ')">' +
      p("M-12 0L-6-42H6L12 0Z", cream) +
      p("M0-42H6L12 0H0Z", "#bacad9") +
      p("M-7-33H7L8-25H-8ZM-9-16H9L10-8H-10Z", "#dc593a") +
      p("M-7-33H0V-25H-8ZM-9-16H0V-8H-10Z", "#ff8257") +
      l("M-11-43H11M-8-45V-55H8V-45M0-62V-65", ink, 2.5) +
      p("M-11-55L0-63 11-55Z", ink) +
      rect(13, 9, 0, ink, -6.5, -54.5) +
      rect(5, 9, 1, ink, -2.5, -9) +
      rect(4, 6, 1, ink, -2, -24) +
      part("pane1", rect(4, 8, 1, "#ffd471", -2, -8)) +
      part("pane2", rect(4, 6, 1, "#ffda72", -2, -24)) +
      part("pane3", rect(13, 9, 0, "#ffe696", -6.5, -54.5) + c(0, -50, 23, ref("glow"))) +
      l("M0-54V-45", ink, 1) +
      "</g>"
    );
  }
  if (i === 0) {
    art +=
      e(112, 83, 64, 6, ink, 0.45) +
      p("M53 74Q78 68 111 81Q140 68 172 74L172 80Q138 76 116 86H107Q77 76 53 80Z", "#eb7451");
    art += p("M57 65Q82 60 112 73Q135 60 167 65L170 77Q136 73 112 84Q83 73 54 77Z", "#cbbf9b");
    art +=
      p("M62 57Q92 56 112 72L112 81Q85 70 56 75Z", ref("paper")) +
      p("M162 57Q132 56 112 72V81Q140 70 168 75Z", "#fff9e8");
    art += part(
      "sheet",
      p("M112 78Q96 60 68 58L71 50Q98 54 112 71Z", "#fffbed") +
        p("M112 78Q108 66 101 61L112 71Z", "#cbc8c4"),
    );
    art += p("M112 79Q129 59 158 57L155 50Q126 54 112 71Z", "#f8eed3");
    art += l(
      "M61 71Q82 68 103 76 M121 76Q143 68 163 71 M74 58Q91 61 101 68 M124 67Q135 61 152 57",
      "#998b78",
      0.8,
      0.65,
    );
    art += p("M135 74L142 73V89L138 85L135 90Z", "#ea5c39");
    art += part("sail", yacht(112, 57, 1.08) + l("M88 65H108M116 65H136", ink, 1, 0.6));
  } else if (i === 1) {
    art +=
      p("M0 69Q48 59 92 74Q158 80 240 62V96H0Z", night ? "#5f5974" : "#ffdcad") +
      p("M0 82Q83 70 142 82T240 72V96H0Z", night ? "#393a5a" : "#d7a37c");
    art += part("glow", e(112, 76, 82, 24, ref("glow"))) + e(112, 83, 47, 5, ink, 0.37);
    for (const sign of [-1, 1])
      art +=
        '<g transform="translate(112 74) rotate(' +
        sign * 12 +
        ')">' +
        rect(64, 10, 4, "#59302f", -32, -4) +
        rect(57, 3, 1.5, "#ad583d", -31, -4) +
        c(sign * 29, 1, 5, "#eda263") +
        c(sign * 29, 1, 3, "#95543d") +
        "</g>";
    art += part(
      "blaze",
      c(112, 53, 45, ref("glow"), 0.68) +
        p(
          "M108 73C78 67 93 44 88 37Q101 42 101 50C96 30 117 29 111 9Q134 22 123 48Q131 46 135 35C144 54 135 75 116 74Z",
          ref("heat"),
        ) +
        p(
          "M114 73C90 65 115 48 109 37C128 46 110 56 123 57Q129 55 129 51C133 66 122 74 114 73Z",
          "#fff2b4",
        ),
    );
    art += part(
      "ember",
      star(86, 43, 1.3) +
        star(130, 25, 1) +
        star(99, 31, 0.7) +
        star(143, 57, 0.7) +
        c(124, 23, 1.7, "#ffd680"),
    );
    art += p(
      "M0 96V63L20 82 17 61 31 78 42 53 40 80 54 72 49 85 79 96ZM240 96V54L201 72 184 60 194 81 169 77 180 88 154 96Z",
      deep,
    );
  } else if (i === 2) {
    art +=
      p("M30 96L46 81 78 77 83 71 110 68 147 66 168 75 183 78 216 96Z", ink) +
      p("M38 91L49 81 82 76 83 71 145 64 161 71 139 74 134 81 93 79 98 85 66 83Z", blue) +
      p("M97 80L110 68 144 66 135 72Z", cream, 0.38);
    art += part(
      "beam",
      p("M0 12L122 25V29L0 55Z", ref("beam"), 0.85) +
        p("M240 9L125 25V29L240 50Z", ref("beam"), 0.55),
    );
    art +=
      tower(122, 70, 0.86) +
      p("M134 55H153V68H134Z", cream) +
      p("M132 56L141 47H152L157 56Z", "#c95736") +
      rect(4, 6, 0, ink, 140, 59) +
      part("two", rect(4, 6, 0, "#ffcd65", 140, 59)) +
      yacht(63, 69, 0.48);
  } else if (i === 3) {
    art +=
      p("M0 51Q65 48 108 67T240 65V96H0Z", night ? "#7186bb" : "#ffe8bf") + tower(143, 62, 0.57);
    art +=
      p("M0 95Q64 68 140 59Q201 50 240 28V96H0Z", night ? "#4c6097" : "#e8b286") +
      p("M0 96V73Q47 58 98 71T240 82V96Z", night ? "#a4b1d2" : "#ffefd1") +
      p("M0 78Q47 67 75 77T126 96H0Z", blue);
    (
      [
        [92, 92, 1, 1],
        [106, 88, 0.93, -1],
        [106, 81, 0.82, 1],
        [118, 77, 0.75, -1],
        [120, 71, 0.59, 1],
        [130, 67, 0.48, -1],
      ] as const
    ).forEach(([x, y, k, dir], j) => {
      art += part(
        j < 2 ? "one" : j < 4 ? "two" : "three",
        '<g transform="translate(' +
          x +
          " " +
          y +
          ") scale(" +
          k +
          ') rotate(30)">' +
          e(dir * 2, -3, 2.2, 3, ink) +
          e(dir * 2, 2, 1.75, 1.5, ink) +
          "</g>",
      );
    });
    art += p(
      "M0 94Q26 90 36 65L33 85 48 68 42 85 56 79 50 96ZM170 96L183 82 180 65 190 74 200 50 198 73 240 55V96Z",
      deep,
    );
  } else if (i === 4) {
    art += part("ship", yacht(63, 63, 0.95));
    art +=
      e(150, 78, 18, 2.7, ink, 0.5) +
      l("M150 75V41", ink, 2) +
      c(150, 39, 5, ink) +
      part("three", c(150, 39, 5, "#fff0a4") + c(150, 39, 17, ref("glow")));
    art +=
      p("M136 70L145 55H155L164 70 158 77H142Z", "#e45646") +
      p("M141 61H159L162 66H138Z", cream) +
      p("M150 55H155L164 70 158 77H150Z", ink, 0.29) +
      l("M134 70H166", ink, 3);
    art +=
      p("M0 83Q34 74 61 83T128 84Q177 74 240 82V96H0Z", deep) +
      l("M50 89q20-3 29 0M112 84q14-3 26 0M160 84H178", haze, 1, 0.75);
  } else {
    art +=
      p("M0 92Q65 68 106 69T240 90V96H0Z", night ? "#819abc" : "#ffe4b3") +
      p("M0 96Q79 73 121 83T240 91V96Z", night ? "#446896" : "#dac19b");
    art +=
      e(108, 81, 25, 3, ink, 0.25) +
      part(
        "palm",
        p("M97 80Q122 53 106 27L112 25Q131 50 111 80Z", "#543a3b") +
          l("M101 78Q122 49 108 28", "#db935d", 3) +
          [
            [0, 1],
            [-33, 0.88],
            [32, 1.04],
            [72, 0.72],
            [-68, 0.77],
          ]
            .map(
              ([a, k], j) =>
                '<g transform="translate(110 29) rotate(' +
                a +
                ") scale(" +
                k +
                ')">' +
                p(
                  "M0 0Q-21-20-45 12L-35 8-34 3-33 8-24 5-20-3-21 4-10 0Z",
                  j % 2 ? "#215d59" : "#173954",
                ) +
                p(
                  "M0 0Q21-19 40 12L32 9 31 2 30 8 22 5 21-1 20 5Z",
                  j % 2 ? "#317969" : "#172e4b",
                ) +
                "</g>",
            )
            .join("") +
          c(108, 32, 4, "#e7a367") +
          c(115, 32, 3, "#cb6b36"),
      );
    art += p(
      "M0 96V70L36 85 28 64Q51 68 55 83Q65 73 73 76L67 89 84 96ZM240 96V67Q198 63 184 86L171 74 175 85 155 96Z",
      ink,
    );
  }
  return (
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="96" viewBox="0 0 240 96">' +
        art +
        "</svg>",
    )
  );
}
