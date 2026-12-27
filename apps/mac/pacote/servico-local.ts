/**
 * Com o serviço neste Mac, "sem internet" é o serviço parado, e a tela diz como ligar. A casca
 * marca a página antes de ela carregar; sem a marca, vale o texto de sempre.
 */
export const servicoDesteMac = () =>
  (globalThis as { __servicoDesteMac?: boolean }).__servicoDesteMac === true;

export const SERVICO_PARADO = "Serviço deste Mac parado";

export const COMO_LIGAR =
  "Abra “Ligar o serviço”, na pasta Aplicativos do seu usuário, e espere aparecer que está no ar.";
