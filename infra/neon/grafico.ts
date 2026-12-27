/**
 * O gráfico de consumo do relatório: a projeção de `consumo.ts`, sem rede.
 * `node infra/neon/grafico.ts` grava `docs/provas/PR-03/consumo.svg` e mostra a tabela.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CU, cabemNaFranquia, FRANQUIA_CU_HORAS, planejar, projetar } from "./consumo.ts";

const DIAS = 28;
const SEMENTE = 1;
const cabem = cabemNaFranquia({ dias: DIAS, semente: SEMENTE });
const GRUPOS = [0, 1, 5, ...(cabem ? [cabem] : []), 10, 100];
/** Horas por dia que gastam a franquia do mês inteira. */
const LIMITE = FRANQUIA_CU_HORAS / CU / (365 / 12);

const pontos = GRUPOS.map((pessoas) => ({
  pessoas,
  ...projetar(
    planejar({ pessoas, dias: DIAS, semente: SEMENTE }).map((a) => a.em),
    DIAS,
  ),
}));

const br = (n: number, casas = 1) => n.toFixed(casas).replace(".", ",");
const [L, T, W, H] = [56, 72, 560, 260];
const TOPO = 20;
const y = (horas: number) => T + H - (horas / TOPO) * H;
const faixa = W / pontos.length;

const barras = pontos.map(({ pessoas, horasPorDia }, n) => {
  const x = L + faixa * n + faixa / 2 - 12;
  const topo = y(horasPorDia);
  const barra = `M${x} ${T + H}V${topo + 4}q0 -4 4 -4h16q4 0 4 4V${T + H}z`;
  const nome = pessoas === 0 ? "só a fila" : pessoas === 1 ? "1 pessoa" : `${pessoas} pessoas`;
  return [
    `<path d="${barra}" fill="#257de0"/>`,
    `<text x="${x + 12}" y="${topo - 6}" text-anchor="middle" fill="#191919">${br(horasPorDia)} h</text>`,
    `<text x="${x + 12}" y="${T + H + 18}" text-anchor="middle">${nome}</text>`,
  ].join("");
});
const grade = [0, 5, 10, 15, 20].map(
  (horas) =>
    `<path d="M${L} ${y(horas)}h${W}" stroke="${horas ? "#e7e7e7" : "#c2c2c2"}"/>` +
    `<text x="${L - 8}" y="${y(horas) + 4}" text-anchor="end">${horas}</text>`,
);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 372" width="640" height="372" font-family="system-ui, sans-serif" font-size="12" fill="#666666">
<title>Projeção de horas de banco acordado por dia, por tamanho do grupo</title>
<rect width="640" height="372" fill="#ffffff"/>
<text x="16" y="24" font-size="15" font-weight="600" fill="#191919">Horas de banco acordado por dia (projeção, não medida)</text>
<text x="16" y="44">Perfil suposto de uso, máquina de ${br(CU, 2)} CU, média de ${DIAS} dias</text>
${grade.join("\n")}
${barras.join("\n")}
<path d="M${L} ${y(LIMITE)}h${W}" stroke="#666666" stroke-width="1.5" stroke-dasharray="6 4"/>
<text x="${L + 4}" y="${y(LIMITE) - 6}" fill="#191919">franquia do mês: ${br(LIMITE)} h por dia</text>
</svg>
`;

const pasta = fileURLToPath(new URL("../../docs/provas/PR-03/", import.meta.url));
mkdirSync(pasta, { recursive: true });
writeFileSync(`${pasta}consumo.svg`, svg);

for (const p of pontos) {
  console.log(
    `| ${p.pessoas} | ${br(p.horasPorDia)} | ${br(p.cuHorasPorMes, 0)} | ${br(p.daFranquia * 100, 0)}% |`,
  );
}
console.log(`cabem: ${cabem}; limite: ${br(LIMITE, 2)} h por dia`);
