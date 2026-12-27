import { limparNomeDeArquivo } from "@app/base/nome-de-arquivo";
import { z } from "zod";

export const LIMITE_ENVIO = 50_000_000;
export const LIMITE_IMAGEM = 10_000_000;
export const PRAZO_LIXEIRA = 30;
export const ORIGEM_ENVIO = "upload";
export const FINALIDADES_DRIVE = {
  drive_pdf: { tamanhoMaximo: LIMITE_ENVIO, imagem: false, tipos: ["application/pdf"] },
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
