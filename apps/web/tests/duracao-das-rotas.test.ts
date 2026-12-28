/**
 * O `after` vive a duração da rota que o chamou. Toda rota que pode disparar a fila declara a mesma
 * do agendador, e uma rota nova que use o serviço montado tem de entrar numa das duas listas.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

/** Disparam a fila: pela API, pela primeira pintura, pelos agentes, por um retorno ou um aviso. */
const COM_FILA = [
  "[...destino]/page.tsx",
  "api/conexoes/[servico]/retorno/route.ts",
  "api/conexoes/google/seletor/retorno/route.ts",
  "api/mcp/route.ts",
  "api/trabalhos/route.ts",
  "api/v1/comandos/route.ts",
  "api/v1/consultas/[nome]/route.ts",
  "api/v1/exportacao/[[...parte]]/route.ts",
  "api/v1/lote-de-consultas/route.ts",
  "api/v1/privadas/[nome]/route.ts",
  "api/v1/sync/recebimento/route.ts",
  "api/webhooks/clickup/[canal]/route.ts",
  "page.tsx",
  "primeiro-acesso/page.tsx",
];
/** Usam o serviço montado sem passar pela fila. */
const SEM_FILA = [
  "api/cancelar-avisos/route.ts",
  "api/conexoes/[servico]/autorizar/route.ts",
  "api/conexoes/[servico]/chave/route.ts",
  "api/conexoes/google/seletor/autorizar/route.ts",
  "api/exclusao/route.ts",
  "api/operacao/diagnostico/route.ts",
  "api/v1/arquivos/[...caminho]/route.ts",
  "api/v1/extratos/previa/route.ts",
  "api/v1/rascunhos/chave/route.ts",
  "api/v1/timbro/[...caminho]/route.ts",
  "conta-suspensa/page.tsx",
  "criar-conta/page.tsx",
  "entrar/page.tsx",
  "layout.tsx",
  "oauth/[...caminho]/route.ts",
  "simulacao-conexoes/[servico]/route.desenvolvimento.ts",
  "situacao/page.tsx",
];
const DISPARA =
  /\bapi\(\)|consultarNaPagina|\.agentes\(|apiDeExportacao|rotasDeConexao\.retorno|receberAvisoClickUp|atenderAgendador/;

const app = fileURLToPath(new URL("../app", import.meta.url));
const fonte = (caminho: string) => readFileSync(join(app, caminho), "utf8");
const montadas = readdirSync(app, { recursive: true, encoding: "utf8" })
  .map((caminho) => caminho.replaceAll("\\", "/"))
  .filter((caminho) => /(^|\/)(route|page|layout)(\.desenvolvimento)?\.tsx?$/.test(caminho))
  .filter((caminho) => /servidor\/(montagem|pagina|arquivos)\.ts"/.test(fonte(caminho)));
const duracao = (caminho: string) =>
  /^export const maxDuration = (\d+);$/m.exec(fonte(caminho))?.[1];

it("toda rota que usa o serviço montado está numa das duas listas", () => {
  expect([...montadas].sort()).toEqual([...COM_FILA, ...SEM_FILA].sort());
  expect(
    montadas.filter((caminho) => DISPARA.test(fonte(caminho)) && !COM_FILA.includes(caminho)),
  ).toEqual([]);
});

it("toda rota que dispara a fila vive o mesmo que a do agendador", () => {
  const agendador = duracao("api/trabalhos/route.ts");

  expect(agendador).toBeDefined();
  expect(COM_FILA.map((caminho) => [caminho, duracao(caminho)])).toEqual(
    COM_FILA.map((caminho) => [caminho, agendador]),
  );
});
