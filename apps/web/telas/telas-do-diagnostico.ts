export const CAMINHOS_DO_DIAGNOSTICO = {
  "/": "painel",
  "/tarefas": "tarefas",
  "/biblioteca": "biblioteca",
  "/drive": "drive",
  "/ajustes": "ajustes",
  "/ajustes/perfil": "perfil",
  "/ajustes/conexoes": "conexoes",
  "/entrar": "entrada",
  "/primeiro-acesso": "primeiro_acesso",
  "/criar-conta": "cadastro",
  "/recuperar-senha": "recuperar_senha",
  "/nova-senha": "nova_senha",
  "/conheca": "conheca",
  "/contato": "contato",
  "/aceite": "aceite",
  "/termos": "termos",
  "/termos/[versao]": "termos",
  "/privacidade": "privacidade",
  "/privacidade/[versao]": "privacidade",
  "/oauth/[...caminho]": "autorizacao",
  "/vitrine": "vitrine",
  "/isolada": "vitrine",
  "/vitrine/confirmacao": "vitrine",
} as const;

export const TELAS_DO_DIAGNOSTICO = {
  painel: null,
  tarefas: "tarefas",
  biblioteca: "biblioteca",
  drive: "arquivos",
  ajustes: null,
  perfil: "conta",
  conexoes: "conexoes",
  entrada: "conta",
  primeiro_acesso: "conta",
  cadastro: "conta",
  recuperar_senha: "conta",
  nova_senha: "conta",
  conheca: null,
  contato: null,
  aceite: "conta",
  termos: null,
  privacidade: null,
  autorizacao: null,
  vitrine: null,
  nao_encontrado: null,
} as const;

export function telaDoDiagnostico(endereco: string): keyof typeof TELAS_DO_DIAGNOSTICO {
  const caminho = endereco
    .replace(/^\/(termos|privacidade)\/[^/]+$/, "/$1/[versao]")
    .replace(/^\/oauth\/[^/]+(?:\/[^/]+)*$/, "/oauth/[...caminho]");
  return Object.hasOwn(CAMINHOS_DO_DIAGNOSTICO, caminho)
    ? CAMINHOS_DO_DIAGNOSTICO[caminho as keyof typeof CAMINHOS_DO_DIAGNOSTICO]
    : "nao_encontrado";
}
