/** Cenário sintético para a sonda COR6-MC02-04, pela tela e pelo motor reais. */
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { instante } from "@app/base/tempo";
import { FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { ProvedorDoCliente } from "@app/cliente/interface";
import type { CanalDaPonte, PortaDeDadosDoMac } from "@app/cliente/mac";
import type { AlteracaoDoArmazem, LinhaDoArmazem } from "@app/sync/armazem";
import type { Comando, PedidoDeRecebimento } from "@app/sync/protocolo";
import { criarServidorEmMemoria } from "@app/sync/servidor";
import { ListaDeTarefas, ProvedorDeTarefas, TarefasDeHoje } from "@app/tarefas/interface";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import { useState } from "react";
import { ligarTarefasAoMotor } from "../pacote/tarefas-do-motor.ts";

const relogio = { agora: () => instante("2026-12-27T12:00:00.000Z") };
const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => crypto.getRandomValues(bytes),
});
const servidor = criarServidorEmMemoria({
  relogio,
  catalogo: catalogoLocalDeTarefas,
  ler: (_comando, campos) => campos,
});
const token = servidor.abrirSessao("conta-a");
const linhas = new Map<string, LinhaDoArmazem["valor"]>();
let revisao = crypto.randomUUID();
let contaAtual = "conta-a";
function inverter(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(inverter);
  if (valor === null || typeof valor !== "object") return valor;
  return Object.fromEntries(
    Object.entries(valor)
      .reverse()
      .map(([chave, item]) => [chave, inverter(item)]),
  );
}
let avisarRede = (_boa: boolean) => {};
const controle = {
  falhas: [] as string[],
  mudarRede(boa: boolean) {
    controle.redeBoa = boa;
    avisarRede(boa);
    window.dispatchEvent(new Event("focus"));
  },
  prepararTarefa() {
    const id = ids.novo();
    servidor.enviar(token, {
      contract: "sync/v1",
      request_id: ids.novo(),
      epoch: "1",
      commands: [
        {
          contract: "sync/v1",
          operation_id: ids.novo(),
          entity_id: id,
          command: "criarTarefa",
          created_at: relogio.agora(),
          observed_version: null,
          after: null,
          changes: {
            title: { next: "Tarefa para editar" },
            description: { next: "Original" },
            due_on: { next: null },
          },
        },
      ],
    });
    controle.redeBoa = true;
    ligacao.retomar();
  },
  redeBoa: false,
  falharGravacao: false,
  gravacoes: 0,
  mudancasDoMotor: [] as AlteracaoDoArmazem[],
  falharNaGravacao: 0,
  perderRespostaDaGravacao: false,
  perderNaGravacao: 0,
  trocarOrdem: false,
  envios: [] as Operacao[],
  registros: () => servidor.registros("conta-a"),
  fila: () => [...linhas].filter(([id]) => id.startsWith("fila.")).map(([, valor]) => valor),
  retomar() {
    ligacao.retomar();
  },
  copia() {
    return [...linhas].filter(([id]) => id.startsWith("copia.")).map(([, valor]) => valor);
  },
  outroAparelho() {
    const registro = servidor.registros("conta-a")[0];
    if (!registro) throw new Error("Tarefa ausente.");
    return servidor.enviar(token, {
      contract: "sync/v1",
      request_id: ids.novo(),
      epoch: "1",
      commands: [
        {
          contract: "sync/v1",
          operation_id: ids.novo(),
          entity_id: registro.entity_id,
          command: "editarTarefa",
          created_at: relogio.agora(),
          observed_version: registro.version,
          after: null,
          changes: {
            description: { seen: "", next: "nota do telefone" },
            due_on: { seen: registro.fields.due_on ?? null, next: "2026-12-31" },
          },
        },
      ],
    });
  },
  async confirmar() {
    controle.redeBoa = true;
    const ultima = controle.envios.at(-1);
    if (!ultima) throw new Error("Nenhum envio para confirmar.");
    await ligacao.escrita.confirmarReenvio(ultima.entity_id, ultima.operation_id);
  },
};
declare global {
  interface Window {
    cor6: typeof controle;
  }
}
window.cor6 = controle;

const canal: CanalDaPonte = {
  async postMessage(mensagem) {
    const pedido = mensagem as {
      action: string;
      mudancas?: AlteracaoDoArmazem[];
      revisao?: string;
    };
    const certo = (data: unknown) => ({ contract: "ponte-mac/v1", ok: true, data });
    if (pedido.action === "motorLer")
      return certo({
        revisao,
        linhas: [...linhas].map(([id, valor]) => ({ id, valor })),
        proxima: null,
        fuso: "America/Sao_Paulo",
      });
    if (pedido.action !== "motorGravar") throw new Error("Pedido inesperado da ponte.");
    controle.gravacoes++;
    if (controle.falharGravacao || controle.falharNaGravacao === controle.gravacoes) {
      controle.falharGravacao = false;
      return {
        contract: "ponte-mac/v1",
        ok: false,
        error: { code: "falha_local", message: "Falha sintética no disco." },
      };
    }
    if (pedido.revisao !== revisao)
      return {
        contract: "ponte-mac/v1",
        ok: false,
        error: { code: "copia_mudou", message: "Revisão mudou." },
      };
    controle.mudancasDoMotor.push(...structuredClone(pedido.mudancas ?? []));
    for (const mudanca of pedido.mudancas ?? []) {
      if (mudanca.tipo === "gravar")
        linhas.set(
          mudanca.id,
          (controle.trocarOrdem
            ? inverter(mudanca.valor)
            : structuredClone(mudanca.valor)) as LinhaDoArmazem["valor"],
        );
      else if (mudanca.tipo === "apagar") linhas.delete(mudanca.id);
      else if (mudanca.tipo === "descartar_carga") {
        for (const id of linhas.keys()) if (id.startsWith("carga.")) linhas.delete(id);
      } else {
        for (const id of linhas.keys()) if (id.startsWith("copia.")) linhas.delete(id);
        for (const [id, valor] of [...linhas])
          if (id.startsWith("carga.")) {
            linhas.set(`copia.${id.slice(6)}`, valor);
            linhas.delete(id);
          }
      }
    }
    revisao = crypto.randomUUID();
    if (controle.perderRespostaDaGravacao || controle.perderNaGravacao === controle.gravacoes) {
      controle.perderRespostaDaGravacao = false;
      return null;
    }
    return certo({ revisao });
  },
};
const base: PortaDeDadosDoMac = {
  get conta() {
    return contaAtual;
  },
  async situacaoDaCopia() {
    return {};
  },
  async consultar(nome) {
    if (nome === "listaDeTarefas") {
      return {
        tarefas: servidor.registros("conta-a").map((linha) => ({
          id: linha.entity_id,
          version: linha.version,
          title: linha.fields.title,
          description: linha.fields.description,
          due_on: linha.fields.due_on,
          due_time: linha.fields.due_time ?? null,
          status: linha.fields.status ?? "open",
          completed_at: null,
        })),
      };
    }
    if (nome === "tarefasDeHoje")
      return {
        hoje: "2026-12-27",
        fuso: "America/Sao_Paulo",
        tarefas: [],
        abertas: 0,
        concluidas: 0,
      };
    throw new FalhaDeDados("nao_encontrado", "Não encontrado.");
  },
  async receberParaSincronizacao(recebimento) {
    if (!controle.redeBoa) throw new FalhaDeDados("sem_resposta", "Serviço fora.");
    return servidor.receber(token, recebimento as PedidoDeRecebimento);
  },
  async enviar(operacao) {
    controle.envios.push(structuredClone(operacao));
    const falha = controle.falhas.shift();
    if (falha === "troca") {
      contaAtual = "conta-b";
      throw new FalhaDeDados("sem_resposta", "Conta trocada.");
    }
    if (falha && falha !== "resposta_perdida" && !falha.startsWith("+"))
      throw new FalhaDeDados(falha, "Falha sintética.");
    const resposta = servidor.enviar(token, {
      contract: "sync/v1",
      request_id: ids.novo(),
      epoch: "1",
      commands: [operacao as unknown as Comando],
    });
    if (falha === "resposta_perdida") throw new FalhaDeDados("sem_resposta", "Resposta perdida.");
    if (falha?.startsWith("+")) throw new FalhaDeDados(falha.slice(1), "Falha sintética.");
    const primeiro = "results" in resposta ? resposta.results[0] : undefined;
    if (!primeiro || !("receipt" in primeiro)) throw new Error("Recibo ausente.");
    return primeiro.receipt;
  },
};
const ligacao = ligarTarefasAoMotor(
  canal,
  base,
  { ids, relogio },
  () => true,
  () => new URLSearchParams(location.search).get("cor6") === "lista" && !controle.redeBoa,
  () => null,
);
const navegacao = { endereco: "/", irPara() {} };
export function Cor6Harness() {
  return (
    <ProvedorDoCliente dados={ligacao.dados} ids={ids} relogio={relogio} navegacao={navegacao}>
      <ProvedorDeTarefas retomar={false} escrita={ligacao.escrita}>
        <TarefasDeHoje />
      </ProvedorDeTarefas>
    </ProvedorDoCliente>
  );
}

/** A lista real usa a mesma ponte e o mesmo motor do cenário de criação. */
export function Mc06Harness() {
  const [redeBoa, setRedeBoa] = useState(true);
  avisarRede = setRedeBoa;
  return (
    <ProvedorDoCliente dados={ligacao.dados} ids={ids} relogio={relogio} navegacao={navegacao}>
      <div data-rede-do-ensaio={redeBoa ? "online" : "offline"}>
        <ProvedorDeTarefas
          retomar={false}
          somenteLeitura={!redeBoa}
          escrita={
            new URLSearchParams(location.search).get("semFila") === "sim"
              ? undefined
              : ligacao.escrita
          }
        >
          <ListaDeTarefas />
        </ProvedorDeTarefas>
      </div>
    </ProvedorDoCliente>
  );
}
