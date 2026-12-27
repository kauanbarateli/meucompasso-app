/**
 * Com o serviço no próprio computador (o app do Mac ligado ao ambiente dele), não o alcançar não é
 * falta de internet: é o serviço parado, e a tela diz como ligar. A casca do Mac marca a página
 * antes de ela carregar; na web, e no Mac ligado a um endereço de fora, vale o texto de sempre.
 */
export const servicoDesteMac = () =>
  (globalThis as { __servicoDesteMac?: boolean }).__servicoDesteMac === true;

export const SERVICO_PARADO = "Serviço deste Mac parado";

export const COMO_LIGAR =
  "Abra “Ligar o serviço”, na pasta Aplicativos do seu usuário, e espere aparecer que está no ar.";

/** A frase inteira. A ponte do Mac responde esta mesma (`Ponte.servicoParado`). */
const FRASE = `${SERVICO_PARADO}. ${COMO_LIGAR}`;

/** Um aviso de falta de conexão. `depois` é o que só esta tela tem a acrescentar à frase. */
export const avisoSemServico = (deSempre: string, depois?: string) =>
  servicoDesteMac() ? [FRASE, depois].filter(Boolean).join(" ") : deSempre;

/** O mesmo, para título e rótulo curto. */
export const tituloSemServico = (deSempre: string) =>
  servicoDesteMac() ? SERVICO_PARADO : deSempre;
