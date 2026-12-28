import { limparNomeDeArquivo } from "@app/base/nome-de-arquivo";
import { z } from "zod";

export const LIMITE_ENVIO = 50_000_000;
export const LIMITE_IMAGEM = 10_000_000;
export const PRAZO_LIXEIRA = 30;
export const ORIGEM_ENVIO = "upload";
export const FINALIDADES_DRIVE = {
  drive_pdf: { tamanhoMaximo: LIMITE_ENVIO, imagem: false, tipos: ["application/pdf"] },
  drive_comum: {
    tamanhoMaximo: LIMITE_ENVIO,
    imagem: false,
    tipos: ["application/zip", "application/octet-stream"],
  },
  drive_imagem: { tamanhoMaximo: LIMITE_IMAGEM, imagem: true, tipos: ["image/jpeg", "image/png"] },
} as const;

export const idDoDrive = z.uuid();
export const nomeDoDrive = z
  .string()
  .refine((s) => !/[\\/\p{Cc}]/u.test(s))
  .transform(limparNomeDeArquivo)
  .pipe(z.string().min(1).max(255));
export const dadosDeEntrada = z.strictObject({
  name: nomeDoDrive,
  parent_id: idDoDrive.nullable(),
});
export const mudancaDeEntrada = z
  .strictObject({
    name: nomeDoDrive.optional(),
    parent_id: idDoDrive.nullable().optional(),
    trashed: z.literal(false).optional(),
  })
  .refine((item) => item.trashed === undefined || Object.keys(item).length === 1);
export const semParametros = z.strictObject({});

/** Formatos da cópia do Google: documento do Google sai em PDF ou editável; o resto, como está. */
export const FORMATOS_DE_COPIA = ["pdf", "editavel", "original"] as const;
export type FormatoDaCopia = (typeof FORMATOS_DE_COPIA)[number];
/**
 * Quanto o trabalho da cópia espera pelos bytes. A rota que roda a fila vive o bastante para um
 * download começado no fim da tomada, e menos que a posse do trabalho.
 */
export const PRAZO_DO_DOWNLOAD_DA_COPIA_MS = 90_000;

export const MOTIVOS_DA_COPIA = [
  "origem_indisponivel",
  "origem_mudou",
  "acesso_revogado",
  "download_proibido",
  "formato_indisponivel",
  "exportacao_grande",
  "arquivo_grande",
  "destino_indisponivel",
  "conteudo_invalido",
  "aceite_pendente",
  "cota_conta_nova",
  "sem_acesso",
  "nome_longo",
  "cancelada",
] as const;
export type MotivoDaFalhaDaCopia = (typeof MOTIVOS_DA_COPIA)[number];

export const dadosDaCopiaDoGoogle = z.strictObject({
  connection_id: z.uuid(),
  item_id: z.uuid(),
  formato: z.enum(FORMATOS_DE_COPIA),
  versao_origem: z.string().regex(/^[0-9]{1,30}$/),
  destino: z.uuid().nullable(),
  confirmou_organizacao: z.boolean(),
});
export const pedidoDeMetadadosDaCopia = z.strictObject({ conexao: z.uuid(), item: z.uuid() });

export type MetadadosDaCopiaDoDrive =
  | { disponivel: false; motivo: MotivoDaFalhaDaCopia }
  | {
      disponivel: true;
      nome: string;
      tipo: string;
      nativo: boolean;
      tamanho: number | null;
      versao: string;
      pode_baixar: boolean;
      /** Sem como saber, vale o mesmo aviso: nenhuma resposta dispensa a confirmação. */
      organizacao: "sim" | "desconhecida";
    };

export const cancelamentoDaCopia = z.strictObject({ estado: z.literal("falhou") });

export interface CopiaDoDrive {
  id: string;
  versao: number;
  estado: "copiando" | "pronta" | "falhou";
  motivo: MotivoDaFalhaDaCopia | null;
  formato: FormatoDaCopia;
  /** A entrada no Drive; nula até o download terminar, e depois de uma falha. */
  arquivo: string | null;
  criada_em: string;
  conexao: string;
  item: string;
  nome: string | null;
  destino: string | null;
}

export interface ItemDoDrive {
  id: string;
  parent_id: string | null;
  name: string;
  kind: "folder" | "file";
  version: number;
  origin: string | null;
  media_type: string | null;
  status: "ready" | "pending";
  modified_at: string;
  trash_id: string | null;
  deleted_at: string | null;
  expires_at: string | null;
}

export interface ConsultaDoDrive {
  items: ItemDoDrive[];
  uploads_available?: boolean;
  total_bytes: number;
  trash_bytes: number;
}

/** Como este registro aparece quando ligado a outro (ADR 0099). O Mac sem rede usa o mesmo. */
export const TIPO_VINCULAVEL = {
  tipo: "arquivo",
  titulo: "Arquivos do Drive",
  icone: "arquivo",
} as const;

/** A pesquisa é entregue em POST, não vai ao endereço nem ao armazenamento local. */
const listaDeContasGmail = z.string().regex(/^[0-9a-f-]{36}(?:,[0-9a-f-]{36}){0,2}$/);
export const pedidoDePesquisaGmail = z.strictObject({
  texto: z.string().min(1).max(200).optional(),
  remetente: z.string().min(1).max(254).optional(),
  depois: z.iso.date().optional(),
  antes: z.iso.date().optional(),
  comAnexo: z.enum(["true", "false"]).optional(),
  listar: z.literal("true").optional(),
  contas: listaDeContasGmail.optional(),
});
export const pedidoDeMensagemGmail = z.strictObject({
  conta: z.uuid(),
  mensagem: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
});
