/**
 * Os fusos como a pessoa os lê e os procura: a cidade em português e a diferença de agora. O que
 * se guarda é o identificador, nunca a diferença.
 */
import { type Fuso, type Instante, nomeDoFuso, opcoesDeFuso } from "@app/base/tempo";

/**
 * Cidades de fora do Brasil que têm nome próprio em português ou que se procuram muito. O sistema
 * só entrega o identificador em inglês; as do Brasil vêm de `@app/base`, e as demais ficam com o
 * nome do identificador. São nomes de lugares, escritos aqui: nenhuma base de terceiro.
 */
const EM_PORTUGUES: Record<string, string> = {
  "Africa/Algiers": "Argel",
  "Africa/Cairo": "Cairo",
  "Africa/Johannesburg": "Joanesburgo",
  "Africa/Maputo": "Maputo",
  "Africa/Nairobi": "Nairóbi",
  "America/Argentina/Buenos_Aires": "Buenos Aires",
  "America/Asuncion": "Assunção",
  "America/Bogota": "Bogotá",
  "America/Buenos_Aires": "Buenos Aires",
  "America/Havana": "Havana",
  "America/Mexico_City": "Cidade do México",
  "America/Montevideo": "Montevidéu",
  "America/New_York": "Nova York",
  "America/Panama": "Cidade do Panamá",
  "Asia/Bangkok": "Bangcoc",
  "Asia/Calcutta": "Calcutá e Nova Délhi",
  "Asia/Dili": "Díli",
  "Asia/Jerusalem": "Jerusalém",
  "Asia/Kolkata": "Calcutá e Nova Délhi",
  "Asia/Seoul": "Seul",
  "Asia/Shanghai": "Xangai e Pequim",
  "Asia/Singapore": "Singapura",
  "Asia/Tehran": "Teerã",
  "Asia/Tokyo": "Tóquio",
  "Atlantic/Azores": "Açores",
  "Atlantic/Cape_Verde": "Cabo Verde",
  "Atlantic/Madeira": "Ilha da Madeira",
  "Europe/Amsterdam": "Amsterdã",
  "Europe/Athens": "Atenas",
  "Europe/Berlin": "Berlim",
  "Europe/Brussels": "Bruxelas",
  "Europe/Bucharest": "Bucareste",
  "Europe/Budapest": "Budapeste",
  "Europe/Copenhagen": "Copenhague",
  "Europe/Helsinki": "Helsinque",
  "Europe/Istanbul": "Istambul",
  "Europe/Kiev": "Kiev",
  "Europe/Kyiv": "Kiev",
  "Europe/Lisbon": "Lisboa",
  "Europe/London": "Londres",
  "Europe/Madrid": "Madri",
  "Europe/Moscow": "Moscou",
  "Europe/Prague": "Praga",
  "Europe/Rome": "Roma",
  "Europe/Stockholm": "Estocolmo",
  "Europe/Vienna": "Viena",
  "Europe/Warsaw": "Varsóvia",
  "Europe/Zurich": "Zurique",
  "Pacific/Honolulu": "Honolulu",
};

/** "Lisboa (UTC+1)": a cidade e a diferença no instante pedido, também quando ela é zero. */
export function rotuloDoFuso(regiao: Fuso, momento: Instante): string {
  const nome = nomeDoFuso(regiao, momento);
  const corte = nome.lastIndexOf(" (");
  const cidade = EM_PORTUGUES[regiao] ?? nome.slice(0, corte);
  return `${cidade}${nome.slice(corte).replace("(GMT)", "(UTC+0)").replace("GMT", "UTC")}`;
}

const semAcento = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replaceAll("_", " ");

/**
 * Os fusos cujo nome em português ou identificador contém o que foi escrito, sem depender de
 * acento nem de maiúscula. As cidades do Brasil vêm primeiro. Sem nada escrito, o fuso de
 * `manter` abre a lista quando ficaria de fora do corte.
 */
export function buscarFusos(
  termo: string,
  regioes: readonly Fuso[],
  momento: Instante,
  { limite = 40, manter }: { limite?: number; manter?: Fuso | null | undefined } = {},
): { fuso: Fuso; nome: string }[] {
  const procurado = semAcento(termo.trim());
  const achados = opcoesDeFuso(regioes, momento, rotuloDoFuso)
    .filter(({ fuso, nome }) => semAcento(`${nome} ${fuso}`).includes(procurado))
    .slice(0, limite);
  if (!manter || procurado || achados.some(({ fuso }) => fuso === manter)) return achados;
  return [{ fuso: manter, nome: rotuloDoFuso(manter, momento) }, ...achados];
}
