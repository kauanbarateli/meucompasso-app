/**
 * O armazenamento de arquivos de faz de conta do ensaio: o simulador S3 do FN-05, com o que a
 * recuperação ainda precisa e a porta não tem, que é listar e perder um arquivo.
 */
import {
  type ArmazenamentoDeArquivos,
  criarArmazenamentoS3,
} from "../../packages/conectores/armazenamento.ts";
import { criarSimuladorS3 } from "../../packages/conectores/simulador-armazenamento.ts";

export function criarArmazenamentoSimulado(agora: () => Date = () => new Date()) {
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  // Um simulador por chave: perder um arquivo é jogar fora o dele, e a chave volta a aceitar.
  const objetos = new Map<string, ReturnType<typeof criarSimuladorS3>>();
  const gravados = new Set<string>();
  const titulares = new Map<string, string>();
  const gravacoes = new Map<string, Date>();

  async function atender(pedido: Request): Promise<Response> {
    const chave = new URL(pedido.url).pathname.split("/").at(-1) as string;
    const objeto = objetos.get(chave) ?? criarSimuladorS3({ acesso, agora });
    objetos.set(chave, objeto);
    const resposta = await objeto.atender(pedido);
    if (pedido.method === "PUT" && resposta.ok) {
      gravados.add(chave);
      gravacoes.set(chave, agora());
    }
    return resposta;
  }

  const s3 = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: atender,
    cabecalhosSeguros: true,
  });
  async function gravar({
    titular,
    ...entrada
  }: Parameters<ArmazenamentoDeArquivos["gravar"]>[0] & { titular?: string }) {
    await s3.gravar(entrada);
    if (titular) titulares.set(entrada.chave, titular);
  }

  return {
    ...s3,
    gravar,
    /** O ensaio identifica a conta separadamente porque as chaves do FN-05 são opacas. */
    paraTitular(titular: string): ArmazenamentoDeArquivos {
      return {
        ...s3,
        async pedirEnvio(entrada) {
          const pedido = await s3.pedirEnvio(entrada);
          titulares.set(entrada.chave, titular);
          return pedido;
        },
        gravar: (entrada) => gravar({ ...entrada, titular }),
      };
    },
    /** O envio que o aparelho faz pelo endereço assinado. */
    atender,
    listar: async () => [...gravados].sort(),
    listarObjetos: async () =>
      [...gravados].sort().map((chave) => ({
        chave,
        titular: titulares.get(chave) ?? null,
        gravadoEm: gravacoes.get(chave),
      })),
    perder(chave: string) {
      objetos.delete(chave);
      gravados.delete(chave);
      titulares.delete(chave);
      gravacoes.delete(chave);
    },
  };
}
