/** Nome IANA, como "America/Sao_Paulo". Nada aqui chama Date.now() nem new Date(). */
export type DiaCivil = string;
// Nem lê process.env.
export const AVISO = "Defina a variável em process.env do servidor.";
