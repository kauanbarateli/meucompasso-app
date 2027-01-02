/**
 * A configuração inicial sintética das cascas de memória. Sem pedido no endereço, a conta já
 * concluiu, como as contas que existem. `?configuracao=nova` começa do zero;
 * `?configuracao=conflito` recusa a primeira gravação como se outro aparelho tivesse andado.
 * `?cofre=vazio`, `lento` (responde depois do andamento) ou `mudo` (não responde),
 * `?desativado=<módulo>` e `?contas=nenhuma`, `uma`, `duas`, `parada` ou
 * `sem_servico` montam os estados.
 */
import type { PortaDeDados, Recibo } from "@app/cliente/dados";

const CHAVE = "memoria.configuracao";
const ID = "00000000-0000-4000-8000-000000000001";

const PERMISSOES = [
  { id: "consultar_eventos", nome: "Ver eventos", concedida: true },
  { id: "consultar_gmail", nome: "Ver e-mails", concedida: false },
  { id: "consultar_drive", nome: "Consultar arquivos escolhidos", concedida: false },
];
const GOOGLE = {
  servico: "google",
  nome: "Google",
  descricao: "Agenda, Gmail e Drive, cada um quando você permitir.",
  icone: "calendar-days" as const,
};
const CLICKUP = {
  servico: "clickup",
  nome: "ClickUp",
  descricao: "Suas tarefas do ClickUp, com a sua chave.",
  entrada: "chave" as const,
};

function contas(pedido: string) {
  const conta = (indice: number, rotulo: string, situacao: string) => ({
    ...GOOGLE,
    id: `00000000-0000-4000-8000-00000000010${indice}`,
    version: 1,
    rotulo,
    situacao,
    motivo: situacao === "precisa_reconectar" ? "expirada" : null,
    acesso: "consultar",
    permissoes: PERMISSOES,
    conectadaEm: "2027-01-01T12:00:00.000Z",
    atualizadaEm: "2027-01-01T12:00:00.000Z",
  });
  const conexoes =
    pedido === "uma"
      ? [conta(1, "clara@exemplo.invalid", "conectado")]
      : pedido === "duas"
        ? [
            conta(1, "clara@exemplo.invalid", "conectado"),
            conta(2, "trabalho@exemplo.invalid", "conectado"),
          ]
        : pedido === "parada"
          ? [conta(1, "clara@exemplo.invalid", "precisa_reconectar")]
          : [];
  return { servicos: pedido === "sem_servico" ? [] : [GOOGLE, CLICKUP], conexoes, conectando: [] };
}

export function comConfiguracaoSintetica(porta: PortaDeDados): PortaDeDados {
  const pedido = new URLSearchParams(location.search);
  const guardada = sessionStorage.getItem(CHAVE);
  const nova = pedido.has("configuracao");
  let configuracao = guardada
    ? (JSON.parse(guardada) as Record<string, unknown>)
    : {
        id: ID,
        version: 1,
        current_step: nova ? "boas_vindas" : "revisao",
        completed_steps: [] as string[],
        skipped_steps: [] as string[],
        finished: !nova,
        finished_at: nova ? null : "2027-01-01T00:00:00.000Z",
        resume_seen: false,
      };
  let conflito = pedido.get("configuracao") === "conflito";
  const guardar = () => sessionStorage.setItem(CHAVE, JSON.stringify(configuracao));
  if (nova) guardar();
  return {
    ...porta,
    consultar(nome, parametros) {
      if (nome === "onboarding") return Promise.resolve(structuredClone(configuracao));
      const cofre = pedido.get("cofre");
      if (nome === "situacaoDoCofre" && cofre === "vazio")
        return Promise.resolve({ state: "empty" });
      if (nome === "situacaoDoCofre" && cofre === "mudo") return new Promise(() => {});
      if (nome === "situacaoDoCofre" && cofre === "lento")
        return new Promise((resolve) => setTimeout(resolve, 800, { state: "empty" }));
      const conexoes = pedido.get("contas");
      if (nome === "contasConectadas" && conexoes) return Promise.resolve(contas(conexoes));
      const desativado = pedido.get("desativado");
      if (nome === "escolhasDeModulos" && desativado)
        return porta.consultar(nome, parametros).then((valor) => {
          const { modulos } = valor as { modulos: { modulo: string }[] };
          const outros = modulos.filter((area) => area.modulo !== desativado);
          return {
            ...(valor as object),
            modulos: [...outros, { ...outros[0], modulo: desativado, desativado: true }],
          };
        });
      // Com Cofre no ensaio, a conta o tem na lista das áreas, como no serviço.
      if (nome === "escolhasDeModulos" && cofre)
        return porta.consultar(nome, parametros).then((valor) => {
          const { modulos } = valor as { modulos: { modulo: string }[] };
          return {
            ...(valor as object),
            modulos: [...modulos, { ...modulos[0], modulo: "cofre", nome: "Cofre" }],
          };
        });
      return porta.consultar(nome, parametros);
    },
    async enviar(operacao) {
      if (operacao.command !== "salvarOnboarding") return porta.enviar(operacao);
      const recibo: Recibo = {
        operation_id: operacao.operation_id,
        entity_id: operacao.entity_id,
        result: conflito ? "conflict" : "applied",
        code: conflito ? "versao_antiga" : null,
        message: null,
        version: Number(configuracao.version) + 1,
      };
      const mudancas = conflito
        ? { current_step: "contas" }
        : Object.fromEntries(
            Object.entries(operacao.changes).map(([campo, mudanca]) => [campo, mudanca.next]),
          );
      conflito = false;
      configuracao = { ...configuracao, ...mudancas, version: recibo.version };
      guardar();
      return recibo;
    },
  };
}
