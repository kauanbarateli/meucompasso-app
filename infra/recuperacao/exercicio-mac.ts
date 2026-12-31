/**
 * O Mac do exercício: o motor de sincronização que o aplicativo usa, contra a API do produto
 * ligada a um banco. A API troca quando a base restaurada entra no lugar da antiga, e a fila do
 * aparelho atravessa a troca.
 *
 * Limite: a entrada é a sessão da conta, e não a autorização OAuth do aparelho instalado. A
 * restauração derruba as duas; o exercício no ambiente de ensaio real cobre a do Mac.
 */
import { randomFillSync } from "node:crypto";
import { exigidos } from "../../apps/web/legal/textos.ts";
import { contaNoServidor } from "../../modules/conta/servidor.ts";
import { catalogoLocalDeTarefas } from "../../modules/tarefas/local.ts";
import { criarGeradorDeIds } from "../../packages/base/gerador-de-ids.ts";
import { instante } from "../../packages/base/tempo.ts";
import { criarApi } from "../../packages/servidor/api.ts";
import { criarBanco } from "../../packages/servidor/banco.ts";
import { criarIdentidade } from "../../packages/servidor/identidade.ts";
import type { ModuloNoServidor } from "../../packages/servidor/modulo.ts";
import { armazemEmMemoria } from "../../packages/sync/memoria.ts";
import { criarMotor } from "../../packages/sync/motor.ts";
import type { RespostaDeEnvio, RespostaDeRecebimento } from "../../packages/sync/protocolo.ts";
import type { BancoLocal } from "../../packages/testes/banco-local.ts";
import { SENHA_SINTETICA } from "../banco/sementes.ts";

const ORIGEM = "http://localhost:3000";

export const relogio = { agora: () => instante(new Date().toISOString()) };
export const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });

/** O serviço sobre um banco, com o papel do serviço. */
export function servicoSobre(
  banco: BancoLocal,
  modulos: readonly ModuloNoServidor[],
  chave: string,
) {
  const conexao = criarBanco({
    host: banco.host,
    port: banco.porta,
    user: "app_service",
    password: banco.senha,
    database: banco.banco,
  });
  const identidade = criarIdentidade({
    conexoes: conexao.conexoes,
    segredo: chave,
    origem: ORIGEM,
  });
  const api = criarApi({
    banco: conexao,
    sessoes: identidade,
    conta: contaNoServidor,
    aceitesExigidos: exigidos(),
    modulos,
    relogio,
    ids,
    origem: ORIGEM,
    chave,
    registrar: () => {},
  });

  /** Entra com a senha, como a pessoa faria, e devolve o que a tela dela manda em cada pedido. */
  async function entrar(email: string, titular: string) {
    const cookie = await identidade.entrar({ email, senha: SENHA_SINTETICA });
    const cabecalhos = {
      cookie,
      "x-app-account": titular,
      origin: ORIGEM,
      "content-type": "application/json",
    };
    const chamar = async <T>(caminho: string, corpo?: unknown) => {
      const resposta = await api.tratar(
        new Request(`${ORIGEM}${caminho}`, {
          headers: cabecalhos,
          ...(corpo !== undefined && { method: "POST", body: JSON.stringify(corpo) }),
        }),
      );
      return (await resposta.json()) as T;
    };
    return { titular, chamar };
  }

  return { banco: conexao, entrar, fechar: () => conexao.fechar() };
}

export type Sessao = Awaited<ReturnType<ReturnType<typeof servicoSobre>["entrar"]>>;

export function criarMacDoExercicio(inicial: Sessao) {
  let sessao = inicial;
  /** Depois de um envio, a rede cai antes de o aparelho receber o que o servidor gravou. */
  let cairDepoisDoEnvio = false;
  let semRede = false;
  const enviados: string[] = [];
  const queda = { error: { code: "indisponivel", message: "Sem rede." } } as const;

  const motor = criarMotor({
    catalogo: catalogoLocalDeTarefas,
    armazem: armazemEmMemoria(sessao.titular),
    ids,
    relogio,
    transporte: {
      titular: sessao.titular,
      async receber(pedido) {
        if (semRede) return queda as unknown as RespostaDeRecebimento;
        return sessao.chamar<RespostaDeRecebimento>("/api/v1/sync/recebimento", pedido);
      },
      async enviar(pedido) {
        if (semRede) return queda as unknown as RespostaDeEnvio;
        const results: Extract<RespostaDeEnvio, { results: unknown }>["results"] = [];
        for (const comando of pedido.commands) {
          enviados.push(comando.operation_id);
          const corpo = await sessao.chamar<{ receipt?: never; error?: never }>(
            "/api/v1/comandos",
            comando,
          );
          results.push(
            corpo.receipt
              ? { operation_id: comando.operation_id, receipt: corpo.receipt }
              : { operation_id: comando.operation_id, error: corpo.error as never },
          );
        }
        if (cairDepoisDoEnvio) semRede = true;
        return {
          contract: pedido.contract,
          epoch: pedido.epoch,
          request_id: pedido.request_id,
          server_time: relogio.agora(),
          results,
        };
      },
    },
  });

  return {
    motor,
    /** Cada operação que saiu do aparelho, na ordem, com as repetições. */
    enviados,
    criarTarefa: (titulo: string) =>
      motor.registrar({
        command: "criarTarefa",
        changes: { title: titulo, description: "", due_on: null },
      }),
    perderARedeDepoisDeEnviar() {
      cairDepoisDoEnvio = true;
    },
    desconectar() {
      semRede = true;
    },
    reconectar(nova: Sessao) {
      sessao = nova;
      semRede = false;
      cairDepoisDoEnvio = false;
    },
  };
}
