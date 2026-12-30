/** Arte vetorial de Hábitos. Só as paletas e os traços da ilustração
 * entram nas imagens. Nenhum texto livre da conta faz parte do SVG. */
import type { IconeDoHabito, AparenciaDoPersonagem as Visual } from "../dominio.ts";

export const peles = { tom_1: "#fffaf1", tom_2: "#f4bf97", tom_3: "#bb7756", tom_4: "#704334" };
export const cabelos = {
  preto: "#151720",
  castanho: "#58301f",
  ruivo: "#c86c37",
  prata: "#e8dfcf",
};
export const camisetas = {
  preta: "#171923",
  anil: "#354bb1",
  terracota: "#9a4538",
  verde: "#24594e",
};
const cortes = {
  ondas:
    "M102 53C91 45 96 33 102 30C90 23 101 10 113 14C116 3 132 5 138 10C149 14 161 3 168 12C174 19 169 23 174 26Q181 32 169 40L167 58L162 62L159 34C143 39 128 30 111 37L109 58L103 57Z",
  cachos:
    "M99 66Q86 52 92 34Q87 24 97 23Q96 10 109 14Q115 4 127 9Q136 -1 147 9Q160 6 164 15Q177 13 176 25Q189 34 180 43Q187 53 170 64L161 60L159 34Q148 41 142 32Q136 41 124 34Q116 42 109 36L109 64Z",
  curto:
    "M103 65C93 43 96 21 115 15Q132 5 151 14Q177 22 168 64L161 60L159 36Q130 43 110 36L109 62Z",
  longo:
    "M104 58Q84 29 116 14C138 0 176 11 173 47L169 64L161 59L158 34Q148 30 142 23Q138 38 110 43L109 60Z",
};
const armacoes = {
  sem: "",
  redondos: '<circle cx="120" cy="62" r="14"/><circle cx="152" cy="62" r="14"/>',
  retos:
    '<rect x="105" y="51" width="29" height="22" rx="7"/><rect x="138" y="51" width="29" height="22" rx="7"/>',
};
export type Expressao = 0 | 1 | 2 | 3;
const descricao = [
  "Personagem acenando",
  "Personagem sorrindo",
  "Personagem radiante",
  "Personagem comemorando com os braços erguidos",
];
const imagem = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
export const amostra = (cor: string) =>
  imagem(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="${cor}"/></svg>`,
  );

function retrato(v: Visual, nivel: Expressao) {
  const tinta = v.tone === "tom_4" ? "#140d11" : "#151720";
  const cabelo = cabelos[v.hair_color];
  const inicio = `<svg xmlns="http://www.w3.org/2000/svg" width="544" height="416" viewBox="0 0 272 208" fill="${peles[v.tone]}" stroke="#151720" stroke-width="2.45" stroke-linecap="round" stroke-linejoin="round">`;
  const braco = imagem(
    inicio +
      `<g><path d="M65 176L49 191Q38 196 34 185L23 123Q21 119 15 114Q10 110 7 101L3 90Q4 85 8 89L16 101L11 81Q12 75 16 79L23 98L20 76Q22 70 25 75L30 97L30 80Q33 75 35 80L37 102Q40 92 44 93Q48 94 44 101L41 113Q40 118 36 122L49 167L55 163Z"/>
<path d="M26 113Q27 105 36 103M23 124L33 122" stroke-width="1.5" fill="none"/><path d="M7 67L3 61M15 62L12 52M45 73Q52 78 53 85" stroke="#354ca8" fill="none"/></g>` +
      "</svg>",
  );
  const segundo =
    nivel === 3
      ? `<g><path d="M198 163L226 174L237 124L231 111L229 96Q232 90 237 102L239 107L241 82Q245 76 246 84L246 98L252 77Q257 73 257 80L253 100L261 84Q267 81 266 88L258 105L267 94Q271 94 269 100Q264 117 251 126L241 188Q237 199 226 195L193 182Z"/><path fill="none" d="M239 108Q245 110 245 117M237 125L248 126"/></g>`
      : "";
  const nuca =
    v.haircut === "longo"
      ? `<path fill="${cabelo}" d="M98 45Q76 100 96 145H181Q191 107 173 40Z"/>`
      : "";
  const camisa =
    nivel === 3
      ? `<path fill="${camisetas[v.shirt]}" d="M81 211L81 176L61 193L41 162Q79 128 97 123Q118 118 131 118Q161 116 180 127L224 158L207 190L186 178L190 211Z"/>`
      : `<path fill="${camisetas[v.shirt]}" d="M81 211L81 176L61 193L41 162Q79 128 97 123Q118 118 131 118Q161 116 180 127Q208 141 216 210Z"/>`;
  const olhos = [
    `<path stroke-width="3.5" stroke="${tinta}" fill="none" d="M112 45Q119 40 125 44M147 44Q154 40 160 45"/>
<g fill="${tinta}" stroke="none"><ellipse cx="120" cy="62" rx="2.5" ry="3.6"/><ellipse cx="152" cy="62" rx="2.5" ry="3.6"/></g>`,
    `<path stroke-width="3.5" stroke="${tinta}" fill="none" d="M112 45Q119 37 125 44M147 44Q154 36 160 45"/>
<g stroke="${tinta}" stroke-width="2.9" fill="none"><path d="M115 63Q120 56 125 63M147 63Q152 56 157 63"/></g>`,
    `<path stroke-width="3.5" stroke="${tinta}" fill="none" d="M112 45Q119 37 125 44M147 44Q154 36 160 45"/>
<g stroke="${tinta}" stroke-width="2.9" fill="none"><path d="M115 63Q120 52 125 63M147 63Q152 52 157 63"/></g>`,
  ][Math.max(0, nivel - 1)];
  const oculos =
    v.glasses === "sem"
      ? ""
      : `<g stroke="${tinta}" stroke-width="2.3" fill="none">${armacoes[v.glasses]}<path d="M134 60Q136 58 138 60"/></g>`;
  const sorriso = [
    `<g opacity="0" fill="#ed806b" stroke="none"><ellipse cx="116" cy="78" rx="6" ry="3.5"/><ellipse cx="155" cy="78" rx="6" ry="3.5"/></g>
<path d="M130 84Q136 87 142 84" fill="none"/>`,
    `<g opacity="0.32" fill="#ed806b" stroke="none"><ellipse cx="116" cy="78" rx="6" ry="3.5"/><ellipse cx="155" cy="78" rx="6" ry="3.5"/></g>
<path d="M126 82Q135 93 146 82" fill="none"/>`,
    `<g opacity="0.54" fill="#ed806b" stroke="none"><ellipse cx="116" cy="78" rx="6" ry="3.5"/><ellipse cx="155" cy="78" rx="6" ry="3.5"/></g>
<path d="M125 81Q136 99 147 81Q136 84 125 81Z" fill="#151720"/>`,
    `<g opacity="0.78" fill="#ed806b" stroke="none"><ellipse cx="116" cy="78" rx="6" ry="3.5"/><ellipse cx="155" cy="78" rx="6" ry="3.5"/></g>
<path d="M123 80C128 100 145 99 149 80Q135 84 123 80Z" fill="#151720"/>
<path fill="#ff9284" stroke="none" d="M130 90Q136 86 142 90Q136 95 130 90Z"/>`,
  ][nivel];
  const corpo = imagem(`${inicio}${segundo}${nuca}${camisa}
<path d="M115 121Q136 157 157 121M179 169L185 211" stroke="#fff" stroke-opacity=".38" stroke-width="1.5" fill="none"/>
<path d="M124 94L123 123Q135 142 149 123L148 92Z"/>
<path d="M125 99L148 101L148 108Q141 113 125 109Z" fill="#151720"/>
<g transform="rotate(${[0, -3, 4, -6][nivel]} 136 106)">
<path d="M102 68Q96 12 135 17Q172 15 168 68L166 79C162 113 112 115 105 83Z"/>
<path fill="${cabelo}" d="${cortes[v.haircut]}"/>
<path d="M105 65C91 50 87 79 105 76M166 65C181 51 185 77 166 76"/>
<path stroke-width="1.7" fill="none" d="M97 67L101 70M174 67L170 70M135 63L132 73Q134 75 138 74"/>
${olhos}${oculos}${sorriso}
</g><path fill="#fffefa" stroke="none" d="M148 171L158 155V171ZM161 152L170 171H161ZM145 174H173L169 178H149Z"/>
<path stroke="#fffefa" stroke-width="1.5" fill="none" d="M148 182Q153 179 159 182T170 182"/></svg>`);
  return { braco, corpo };
}

export function Personagem({
  visual,
  nivel,
  aceno = 0,
  decorativo = false,
}: {
  visual: Visual;
  nivel: Expressao;
  aceno?: number;
  decorativo?: boolean;
}) {
  const { braco, corpo } = retrato(visual, nivel);
  return (
    <span className="habito-retrato">
      <img key={aceno} className={aceno ? "habito-aceno" : undefined} src={braco} alt="" />
      <img src={corpo} alt={decorativo ? "" : descricao[nivel]} />
    </span>
  );
}

const aves = [
  "M74 60q10 -3 15 8q3 -9 13 -12",
  "M114 38q5 -2 10 4q2 -7 8 -8",
  "M464 55q6 -3 14 5q3 -8 12 -8",
  "M483 75q6 -1 10 4q3 -6 10 -6",
];
// Paletas impressas da coleção. Os demais ícones usam as cores da enseada.
const impressoes: Partial<Record<IconeDoHabito, readonly string[]>> = {
  book: ["#ffb562", "#774428", "#e0b394", "#fffbec", "#ffedd4"],
  steps: ["#ffcf83", "#653c86", "#c6a7ef", "#fffbec", "#ebdef5"],
  graduation: ["#ffcf83", "#204e84", "#afc3ee", "#fffbec", "#b3d9ef"],
};
function paisagem(nivel: Expressao, escuro: boolean, postal?: IconeDoHabito) {
  const [sol, linha, areia, farol, papel] =
    (postal && impressoes[postal]) ??
    (escuro
      ? ["#e8b881", "#a7bdf8", "#354f86", "#b3c4ed"]
      : ["#ffcf83", "#354e8d", "#afc3ee", "#fffbec"]);
  const estrelas =
    nivel === 3
      ? `<path d="M181 36l4 -12 4 12 10 4 -10 4 -4 11 -4 -11 -11 -4ZM375 20l4 -11 3 11 10 4 -10 4 -3 12 -4 -12 -9 -4Z" fill="${linha}"/>`
      : "";
  return imagem(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 620 200" preserveAspectRatio="none" fill="none">
${papel ? `<rect width="620" height="200" fill="${papel}"/>` : ""}
<circle cx="410" cy="82" r="58" fill="${sol}"/>
<g stroke="${linha}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
${aves
  .slice(0, nivel + 1)
  .map((d) => `<path d="${d}"/>`)
  .join("")}
<path opacity=".45" d="M2 121h63q5 -10 14 -8q12 -21 32 0q10 -4 14 8h33M386 110h53q10 -12 18 -6q15 -24 32 0q6 -2 10 6h20"/>
<g opacity=".65"><path fill="${areia}" d="M373 166q62 -21 94 -20l22 -8 17 -3 11 -12 14 1 21 -6 11 6 18 -5 9 9 20 4 23 8v26Z"/>
<path fill="${farol}" d="M538 120l5 -44h14l5 44ZM541 73h18v4h-18zM544 73v-9h12v9zM540 64l10 -8 10 8Z"/>
<path fill="${linha}" d="M543 87l15 -6 1 8 -17 7ZM541 104l19 -8 1 9 -21 8Z"/><path d="M550 56v-7M546 125l-6 -3 -21 9 -12 1 -9 9M584 134l16 7M572 130l10 6M563 143l23 7M550 132l12 4"/>
<path d="M36 153H621M424 161H610M399 169H451M369 177H474M506 174H557M573 167H620M453 186H572M476 181h66M406 195h37M591 183h25M171 167H71M91 176h31M111 190h49M94 184h-51M43 162h86M19 169h45" stroke-width="1"/>
<path d="M95 147h37l-5 5h-27ZM114 144v-31l-16 31ZM118 144v-20l11 20Z" fill="${farol}"/></g></g>
${estrelas}</svg>`);
}
export function Enseada({
  nivel,
  postal,
}: {
  nivel: Expressao;
  postal?: IconeDoHabito | undefined;
}) {
  return (
    <span aria-hidden="true" className="habito-enseada">
      <img src={paisagem(nivel, false, postal)} alt="" />
      <img src={paisagem(nivel, true, postal)} alt="" />
    </span>
  );
}
