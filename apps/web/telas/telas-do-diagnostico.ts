export const CAMINHOS_DO_DIAGNOSTICO = {
  "/": "painel",
  "/tarefas": "tarefas",
  "/habitos": "habitos",
  "/agenda": "agenda",
  "/biblioteca": "biblioteca",
  "/capturas": "capturas",
  "/drive": "drive",
  "/financas": "financas",
  "/ajustes": "ajustes",
  "/ajustes/perfil": "perfil",
  "/ajustes/aparencia": "aparencia",
  "/ajustes/conexoes": "conexoes",
  "/ajustes/baixar-dados": "baixar_dados",
  "/ajustes/avisos": "avisos",
  "/ajustes/inteligencia-artificial": "inteligencia_artificial",
  "/entrar": "entrada",
  "/primeiro-acesso": "primeiro_acesso",
  "/criar-conta": "cadastro",
  "/recuperar-senha": "recuperar_senha",
  "/nova-senha": "nova_senha",
  "/conheca": "conheca",
  "/contato": "contato",
  "/aceite": "aceite",
  "/aceite/baixar-dados": "baixar_dados",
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
  habitos: "habitos",
  agenda: "agenda",
  biblioteca: "biblioteca",
  capturas: "captura",
  drive: "arquivos",
  financas: "financas",
  avisos: "avisos",
  ajustes: null,
  perfil: "conta",
  aparencia: "conta",
  conexoes: "conexoes",
  baixar_dados: "conta",
  inteligencia_artificial: "assistente",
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
