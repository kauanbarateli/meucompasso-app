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

/** Os códigos de quem não teve resposta: os da camada de dados e os da ponte do Mac. */
const SEM_RESPOSTA = new Set<unknown>(["sem_resposta", "sem_internet", "sem_contato"]);

/**
 * A falha foi não haver resposta? Sem falha à mão, é o estado sem internet da própria tela.
 * O `fetch` que não chega lança `TypeError`, e o que estoura o prazo, `TimeoutError`.
 */
export function semResposta(erro?: unknown) {
  if (erro === undefined) return true;
  const falha = erro as { codigo?: unknown; name?: unknown } | null;
  return (
    SEM_RESPOSTA.has(falha?.codigo) ||
    erro instanceof TypeError ||
    falha?.name === "TimeoutError" ||
    falha?.name === "AbortError"
  );
}

/** Houve resposta, e ela foi um erro: a tela não manda olhar internet nem serviço. */
const aviso = (comErro: string) => (deSempre: string, erro?: unknown, depois?: string) => {
  if (!semResposta(erro)) return comErro;
  return servicoDesteMac() ? [FRASE, depois].filter(Boolean).join(" ") : deSempre;
};

/**
 * Um aviso de falta de conexão. `erro` é a falha que a tela pegou: só sem resposta o aviso fala
 * em internet ou em serviço parado. `depois` é o que só esta tela tem a acrescentar à frase.
 */
export const avisoSemServico = aviso("Não foi possível carregar agora. Tente de novo.");

/** O mesmo, onde a ação grava. */
export const avisoSemConcluir = aviso("Não foi possível concluir agora. Tente de novo.");

/** O mesmo, para título e rótulo curto. */
export const tituloSemServico = (deSempre: string) =>
  servicoDesteMac() ? SERVICO_PARADO : deSempre;
