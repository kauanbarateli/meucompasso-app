import type { IForbiddenRuleType } from "dependency-cruiser";

/** Cada regra da arquitetura, com o motivo que aparece na falha. */
export const MOTIVOS = {
  "lib-privada": "lib/ só é importado de dentro do próprio módulo ou pacote.",
  "camada-invertida":
    "A ordem é apps → modules → packages, nunca o contrário, e nenhum deles importa infra/.",
  "sem-ciclos": "Dois arquivos não dependem um do outro.",
  "relacao-fora-do-mapa": "Um módulo só usa outro quando a relação está no mapa de módulos.",
  "ciclo-no-mapa": "O mapa de módulos não tem ciclo.",
  "next-so-na-web": "next/* só em apps/web: a tela precisa rodar no pacote do Mac.",
  "interface-sem-servidor": "interface.tsx não alcança servidor.ts, banco nem conectores.",
  "interface-sem-marca":
    'interface.tsx de módulo começa com "use client" na primeira linha: sem isso o site não compila.',
  "dominio-puro": "dominio.ts não usa rede, banco, relógio nem gerador de identificador.",
  "base-impura": "packages/base é puro: sem relógio, fuso da máquina, rede, banco nem acaso.",
  "tabela-de-portas": "Cada porta só importa o que a tabela de portas permite (AGENTS.md).",
  "fora-da-anatomia": "No módulo, só as cinco portas na raiz; o resto fica em lib/ ou tests/.",
  "fora-do-workspace": "Pasta com código precisa de package.json listado no pnpm-workspace.yaml.",
  "alias-de-caminho":
    "Sem paths nem baseUrl: importe pelo nome do pacote (@app/…) ou por caminho relativo.",
  "segredos-fora-do-lugar":
    "process e variável de ambiente só em apps/web, packages/servidor, config/, infra/, testes e raiz.",
  "nome-do-produto": "O nome do produto só aparece em produto.json e na documentação.",
  "consulta-sem-leitura-local":
    "Consulta disponível sem internet precisa de função exportada em local.ts.",
  "contrato-incompativel":
    "Exemplo publicado não muda; mudança em contracts/ que o quebra pede versão nova.",
  "tokens-visuais":
    "Cores e medidas visuais usam tokens semânticos; style só define propriedades personalizadas.",
  "import-nao-resolvido": "Import que não aponta para nada escapa das outras regras.",
  "cofre-isolado":
    "Só as cascas montam o Cofre, que não publica dados para busca, Painel, vínculos ou assistente.",
  "porta-unica-da-ia":
    "O Assistente é o único consumidor do transporte de inteligência artificial.",
} as const;

export type Regra = keyof typeof MOTIVOS;

const BANCO_E_SEGREDO = "(pg|kysely|postgres|better-auth|@neondatabase)";
const EMBUTIDOS =
  "(node:)?(child_process|crypto|dgram|dns|fs|http2?|https|net|os|tls|worker_threads)";
const RELOGIO_E_IDS = "^packages/base/(relogio|gerador-de-ids)\\.ts$";

function regra(
  name: Regra,
  from: IForbiddenRuleType["from"],
  to: Record<string, unknown>,
): IForbiddenRuleType {
  return { name, severity: "error", from, to } as IForbiddenRuleType;
}

/** As regras que se decidem só pelo grafo de imports. */
export const REGRAS_DE_IMPORT: IForbiddenRuleType[] = [
  regra(
    "cofre-isolado",
    { pathNot: "^(apps/|modules/cofre/)" },
    { path: "^(modules/|@app/)cofre(/|$)" },
  ),
  regra("cofre-isolado", { path: "^modules/cofre/(?!tests/)" }, { path: "^modules/cofre/tests/" }),
  regra(
    "lib-privada",
    { pathNot: "^(modules|packages)/" },
    { path: "^((modules|packages)|@app)/[^/]+/lib/" },
  ),
  regra(
    "lib-privada",
    { path: "^((?:modules|packages)/[^/]+)/" },
    { path: "^((modules|packages)|@app)/[^/]+/lib/", pathNot: "^$1/" },
  ),
  regra("camada-invertida", { path: "^packages/" }, { path: "^(modules|apps)/" }),
  regra("camada-invertida", { path: "^modules/" }, { path: "^apps/" }),
  regra("camada-invertida", { path: "^(apps|modules|packages)/" }, { path: "^infra/" }),
  regra("sem-ciclos", {}, { circular: true }),
  regra(
    "next-so-na-web",
    { pathNot: "^apps/web/" },
    { path: "(^|/)node_modules/next/|^next(/|$)" },
  ),
  regra(
    "interface-sem-servidor",
    { path: "^modules/[^/]+/interface\\.tsx?$" },
    {
      reachable: true,
      path: [
        "^modules/[^/]+/servidor\\.ts$",
        "^packages/(servidor|conectores)/",
        "^@app/(servidor|conectores)",
        "^infra/",
        `(^|/)node_modules/${BANCO_E_SEGREDO}/`,
        `^${BANCO_E_SEGREDO}(/|$)`,
      ].join("|"),
    },
  ),
  // O que o próprio dominio.ts pode importar.
  regra(
    "dominio-puro",
    { path: "^modules/[^/]+/dominio\\.ts$" },
    { pathNot: "^packages/base/|^modules/[^/]+/(dominio\\.ts$|lib/)" },
  ),
  regra("dominio-puro", { path: "^modules/[^/]+/dominio\\.ts$" }, { path: RELOGIO_E_IDS }),
  // O que ele alcança passando pelo interior.
  regra(
    "dominio-puro",
    { path: "^modules/[^/]+/dominio\\.ts$" },
    {
      reachable: true,
      path: [
        "^modules/[^/]+/(servidor|contrato|local|interface)\\.tsx?$",
        "^packages/(servidor|conectores|sync|cliente|ui)/",
        "(^|/)node_modules/",
        `^${EMBUTIDOS}(/|$)`,
        RELOGIO_E_IDS,
      ].join("|"),
    },
  ),
  regra(
    "base-impura",
    { path: "^packages/base/", pathNot: "^packages/base/tests/" },
    { pathNot: "^packages/base/|^produto\\.json$" },
  ),
  regra(
    "porta-unica-da-ia",
    { pathNot: "^(modules/assistente/|packages/conectores/simulador-ia\\.ts$)" },
    { path: "^(packages/conectores/ia|@app/conectores/ia)" },
  ),
  regra("import-nao-resolvido", {}, { couldNotResolve: true }),
];
