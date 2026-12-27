import { criarApiDaExclusao } from "../../../servidor/exclusao.ts";
import { montagem } from "../../../servidor/montagem.ts";

const tratar = (pedido: Request) => criarApiDaExclusao(montagem())(pedido);
export const POST = tratar;
export const DELETE = tratar;
