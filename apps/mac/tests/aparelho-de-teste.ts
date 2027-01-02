/** O banco e a pasta das notas atrás da mesma ponte, como a janela do app local os vê. */
import { type Comando, criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { vi } from "vitest";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { ponteEmMemoria } from "../../../modules/notas/tests/ponte-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { abrirDadosDoMac, ids, relogio } from "../local/pagina/dados.ts";

const contract = "ponte-mac/v1";

export function aparelho(iniciais?: Parameters<typeof armazemDoMac>[0]) {
  const disco = armazemDoMac(iniciais);
  const pasta = pastaEmMemoria();
  // Os avisos da pasta chegam pela janela, que o teste não tem.
  const janela = new EventTarget();
  vi.stubGlobal("addEventListener", janela.addEventListener.bind(janela));
  vi.stubGlobal("removeEventListener", janela.removeEventListener.bind(janela));
  const notas = ponteEmMemoria(pasta, janela);
  let derrubar: string | null = null;
  const postMessage = async (mensagem: unknown) => {
    const pedido = mensagem as {
      type?: string;
      action: string;
      revisao: string;
      mudancas: Parameters<typeof disco.porta.gravar>[1];
    };
    if (pedido.type === "notas") return notas.canal.postMessage(mensagem);
    if (pedido.action === "motorGravar") {
      if (derrubar && pedido.mudancas.some((m) => "id" in m && m.id.startsWith(derrubar ?? ""))) {
        derrubar = null;
        disco.falharNaProximaGravacao("antes");
      }
      const revisao = await disco.porta.gravar(pedido.revisao, pedido.mudancas);
      return { contract, ok: true, data: { revisao } };
    }
    const { revisao, linhas } = await disco.porta.carregar();
    return { contract, ok: true, data: { revisao, linhas, proxima: null } };
  };
  return {
    disco,
    pasta,
    abrir: () => abrirDadosDoMac(undefined, { postMessage }),
    /** A próxima gravação que levar uma linha começada assim não entra no disco. */
    falharAoGravar(comeco: string) {
      derrubar = comeco;
    },
  };
}

export const operacao = (
  command: string,
  entity_id: string,
  observed_version: number | null,
  changes: Comando["changes"],
) => criarOperacao({ command, entity_id, observed_version, changes }, { ids, relogio });

export const enviar = (dados: PortaDeDados, ...pedido: Parameters<typeof operacao>) =>
  dados.enviar(operacao(...pedido));

/** Manda um comando montado pelas telas. */
export const mandar = (dados: PortaDeDados, comando: Comando) =>
  dados.enviar(criarOperacao(comando, { ids, relogio }));
