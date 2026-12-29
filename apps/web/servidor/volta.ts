/**
 * Quem o app do Mac manda a uma tela, sem sessão no navegador, volta a ela depois de entrar.
 * A lista é fechada: o endereço da entrada e o do aceite levam só o nome, nunca um caminho, e
 * um nome de fora não leva a lugar nenhum além do Painel.
 */
import { ENDERECOS, ENDERECOS_DAS_SECOES } from "../telas/enderecos.ts";

/** Os endereços que o app abre com conta: os mesmos fechados no Swift. */
const DESTINOS = new Map<string, string>([
  ["conexoes", ENDERECOS_DAS_SECOES.conexoes],
  ["chave", `${ENDERECOS_DAS_SECOES.conexoes}?conectar=chave`],
  ["drive", ENDERECOS.drive],
  ["agenda", ENDERECOS.agenda],
  ["perfil", ENDERECOS_DAS_SECOES.perfil],
]);

/** O endereço que o nome vale. Nulo para o que não está na lista. */
export const destinoDaVolta = (nome: unknown): string | null =>
  (typeof nome === "string" && DESTINOS.get(nome)) || null;

/** O nome, só se for da lista. */
export const nomeDaVolta = (nome: unknown): string | null =>
  typeof nome === "string" && DESTINOS.has(nome) ? nome : null;

/** O nome da tela pedida. `conectar` é a marca do app que já abre o campo da chave. */
export function voltaPara(endereco: string, conectar?: unknown): string | null {
  const pedido = conectar === "chave" ? `${endereco}?conectar=chave` : endereco;
  for (const [nome, destino] of DESTINOS) if (destino === pedido) return nome;
  return null;
}

/** A entrada ou o aceite levando o nome; sem nome, o endereço como está. */
export const comVolta = (caminho: "/entrar" | "/aceite", nome: string | null) =>
  nome ? `${caminho}?volta=${nome}` : caminho;
