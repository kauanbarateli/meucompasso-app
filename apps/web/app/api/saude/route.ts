/**
 * "O serviço está de pé". Não toca no banco: quem vigia pode perguntar à vontade sem acordá-lo,
 * porque a franquia do banco é de horas acordado.
 */
import { responder, versao } from "./versao.ts";

export const dynamic = "force-dynamic";

export const GET = () => responder({ versao: versao(), servico: "ok" });
