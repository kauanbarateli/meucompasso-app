/** Plano por família de rota: a classificação não é uma prova A/B. */
import { expect, it } from "vitest";

type Grupo = { motivo: string; pedido: string; rotas: readonly string[] };
const GRUPOS: readonly Grupo[] = [
  {
    motivo: "Metadados públicos, sem identificador nem conteúdo de conta.",
    pedido: "GET sem sessão; conferir campos públicos e ausência de dados de pessoa.",
    rotas: [
      "/.well-known/oauth-authorization-server/oauth",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/api/mcp",
      "/api/operacao/vivo",
      "/api/saude",
    ],
  },
  {
    motivo: "Operação ou caminho inexistente; credenciais de pessoa não autorizam a operação.",
    pedido: "Chamar com as duas sessões e sem credencial de operação; não deve expor dados.",
    rotas: ["/api", "/api/[...caminho]", "/api/operacao", "/api/saude/banco", "/api/trabalhos"],
  },
  {
    motivo:
      "O diagnóstico aceita eventos limitados da interface quando ativo, sem exigir credencial operacional.",
    pedido:
      "Enviar o mesmo evento permitido com sessões diferentes e conferir resposta e registro sem dados de conta.",
    rotas: ["/api/operacao/diagnostico"],
  },
  {
    motivo:
      "Sessão, cadastro ou recuperação podem receber dados pessoais ou códigos; não tratá-los como dados públicos.",
    pedido:
      "Montar pedido válido com credencial ou código de B sob sessão A; comparar com código inexistente e preservar B.",
    rotas: [
      "/api/aceite",
      "/api/aplicativo/criar-conta",
      "/api/aplicativo/entrada",
      "/api/aplicativo/entrar",
      "/api/aplicativo/recuperar-senha",
      "/api/cancelar-avisos",
      "/api/comecar-outra-conta",
      "/api/conferir-recuperacao",
      "/api/confirmar-email",
      "/api/conta",
      "/api/entrar",
      "/api/exclusao",
      "/api/nova-senha",
      "/api/recuperar-senha",
      "/api/reenviar-confirmacao",
      "/api/sair",
      "/api/trocar-email",
      "/api/trocar-senha",
    ],
  },
  {
    motivo: "Autorização e retorno externos carregam estado ou credencial ligada a uma pessoa.",
    pedido:
      "Criar autorização de B no simulador; tentar concluir sob A e comparar com estado ausente.",
    rotas: [
      "/api/conexoes/[servico]/autorizar",
      "/api/conexoes/[servico]/chave",
      "/api/conexoes/[servico]/retorno",
      "/api/conexoes/google/seletor/autorizar",
      "/api/conexoes/google/seletor/retorno",
      "/oauth/[...caminho]",
    ],
  },
  {
    motivo: "Agente ou webhook usam credencial própria, não a sessão do navegador.",
    pedido: "Criar credenciais e dados de A e B; trocar identificador e comparar com ausente.",
    rotas: ["/api/mcp", "/api/webhooks/clickup/[canal]"],
  },
  {
    motivo:
      "Imagem pública de capa servida só a quem tem sessão; o número é do serviço de capas, não de registro de conta.",
    pedido: "Pedir o mesmo número sem sessão, com cookie inventado e com sessão.",
    rotas: ["/api/v1/capas/[coverId]"],
  },
  {
    motivo: "Operações de conta ou de entidade recebem dados identificáveis.",
    pedido:
      "Semear B; chamar com sessão A e id de B, depois id inexistente; comparar resposta e estado de B.",
    rotas: [
      "/api/v1/arquivos/[...caminho]",
      "/api/v1/comandos",
      "/api/v1/consultas/[nome]",
      "/api/v1/exportacao/[[...parte]]",
      "/api/v1/extratos/previa",
      "/api/v1/lote-de-consultas",
      "/api/v1/privadas/[nome]",
      "/api/v1/rascunhos/chave",
      "/api/v1/sync/recebimento",
      "/api/v1/timbro/[...caminho]",
    ],
  },
];

it("classifica cada rota existente uma vez e documenta como montar seu pedido", () => {
  const plano = new Map<string, Grupo>();
  for (const grupo of GRUPOS) {
    expect(grupo.motivo).not.toBe("");
    expect(grupo.pedido).not.toBe("");
    for (const rota of grupo.rotas) {
      expect(plano.has(rota), rota).toBe(false);
      plano.set(rota, grupo);
    }
  }
  const existentes = Object.keys(
    import.meta.glob(["../app/**/route.ts", "../app/.well-known/**/route.ts"]),
  ).map((arquivo) => arquivo.replace("../app", "").replace(/\/route\.ts$/, ""));
  expect(existentes.length).toBeGreaterThan(30);
  expect(existentes.filter((rota) => !plano.has(rota))).toEqual([]);
});
