import { MENSAGENS_DO_RECIBO } from "@app/base/recibo";
import { LIMITES } from "./limites.ts";

/** Recusa sem recibo: nada foi gravado, e quem a lança desfaz a transação. */
const RECUSAS = {
  invalido: [400, MENSAGENS_DO_RECIBO.invalido],
  imagem_grande: [
    400,
    "Reduza as dimensões, a profundidade de cor ou os metadados da imagem. Cada lado aceita até 16.384 pixels; imagens complexas têm limite menor.",
  ],
  sem_sessao: [401, "Entre de novo para continuar."],
  conta_suspensa: [403, "A conta está suspensa enquanto aguarda a exclusão."],
  conta_excluida: [410, "A conta foi excluída."],
  sem_permissao: [403, "Este acesso não permite essa ação."],
  aceite_pendente: [
    403,
    "Há um texto novo para aceitar. Abra /aceite, leia, aceite e tente de novo.",
  ],
  nao_encontrado: [404, MENSAGENS_DO_RECIBO.nao_encontrado],
  conflito_de_recibo: [409, MENSAGENS_DO_RECIBO.conflito_de_recibo],
  em_andamento: [409, "A conferência está em andamento. Tente de novo."],
  envio_vencido: [409, "O prazo deste envio venceu. Peça outro envio."],
  envio_cancelado: [409, "Este envio foi cancelado."],
  versao_preterida: [409, "Uma versão mais recente já foi salva."],
  operacao_anterior_desconhecida: [409, MENSAGENS_DO_RECIBO.operacao_anterior_desconhecida],
  app_desatualizado: [426, "Atualize o app para continuar."],
  limite_gravacoes_conta_nova: [
    429,
    "O limite diário de gravações desta conta foi atingido. Tente novamente amanhã.",
  ],
  limite_arquivos_conta_nova: [
    429,
    "O limite de arquivos desta conta foi atingido. Exclua arquivos ou tente mais tarde.",
  ],
  limite_envios: [
    429,
    `Você já tem ${LIMITES.arquivos.enviosAbertos} envios abertos. Conclua um deles ou espere vencer.`,
  ],
  indisponivel: [503, "Não foi possível concluir agora. Tente de novo."],
  modulo_desligado: [
    503,
    "Esta área está fora do ar por um tempo. O que estava salvo continua salvo.",
  ],
  // Escolha da pessoa em Ajustes (ADR 0095): o aparelho guarda o comando até o módulo voltar.
  modulo_desativado: [
    409,
    "Você desativou esta área. Reative em Ajustes para voltar a usar. O que estava salvo continua salvo.",
  ],
} as const;

export type CodigoSemRecibo = keyof typeof RECUSAS;

export function codigoSemRecibo(codigo: string): codigo is CodigoSemRecibo {
  return Object.hasOwn(RECUSAS, codigo);
}

export class Recusa extends Error {
  readonly codigo: CodigoSemRecibo;
  readonly status: number;

  constructor(codigo: CodigoSemRecibo, mensagemPropria?: string) {
    const [status, mensagem] = RECUSAS[codigo];
    super(mensagemPropria ?? mensagem);
    this.name = "Recusa";
    this.codigo = codigo;
    this.status = status;
  }
}

/** Recusa por interruptor: quem enfileirou tenta depois, e a fila não gasta tentativa. */
export class Desligado extends Recusa {
  constructor(mensagem?: string) {
    super("modulo_desligado", mensagem);
    this.name = "Desligado";
  }
}

/** Recusa pela escolha da pessoa: o comando espera, e o trabalho do módulo é cancelado. */
export class Desativado extends Recusa {
  constructor() {
    super("modulo_desativado");
    this.name = "Desativado";
  }
}
