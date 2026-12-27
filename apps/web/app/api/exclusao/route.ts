import { criarApiDaExclusao } from "../../../servidor/exclusao.ts";
import { montagem } from "../../../servidor/montagem.ts";

const tratar = (pedido: Request) => {
  const servico = montagem();
  return criarApiDaExclusao({ ...servico, aceite: servico.fontes })(pedido);
};
export const POST = tratar;
export const DELETE = tratar;
