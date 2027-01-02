/** Ligar e desligar blocos do perfil escolhido, para quem está fora do Painel. */
import { criarOperacao, FalhaGuardadaNaFila } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import {
  alterarBloco,
  blocosVisiveis,
  type EstadoDosPerfis,
  ID_DO_ESTADO_DO_PAINEL,
  panoramaInicial,
  type RegistroDeBloco,
  usarDesenhoNovo,
  visaoGeral,
} from "../dominio.ts";
import { escreverPerfis, lerPerfis } from "./perfis-gravados.ts";

type Dados = { version: number; state: string | null };

export function useBlocosDoPainel(registros: readonly RegistroDeBloco[]) {
  const cliente = useCliente();
  const consulta = useConsulta<Dados>("perfisDoPainel", { mudaComDia: false });

  /** Nulo quando o que está guardado não dá para ler: nada é gravado por cima. */
  function estado(dados: Dados): EstadoDosPerfis | null {
    const geral = visaoGeral(registros);
    if (!dados.state) return { selecionado: geral.id, perfis: [geral] };
    try {
      return lerPerfis(dados.state);
    } catch {
      return null;
    }
  }
  const atual = consulta.dados ? estado(consulta.dados) : null;
  const ilegivel = Boolean(consulta.dados) && !atual;
  const perfil = atual?.perfis.find((item) => item.id === atual.selecionado) ?? atual?.perfis[0];

  async function salvar(escolhas: ReadonlyMap<string, boolean>): Promise<void> {
    const dados = consulta.ler() ?? consulta.dados;
    if (!dados) throw new Error("Os blocos ainda estão carregando. Tente de novo.");
    const antes = estado(dados);
    if (!antes) throw new Error("Não foi possível ler os blocos do seu Painel.");
    // As escolhas do primeiro acesso também conservam o panorama e a Visão geral.
    const base = dados.state === null ? usarDesenhoNovo(antes) : antes;
    if (!base) throw new Error("Não foi possível abrir o desenho novo.");
    const depois: EstadoDosPerfis = {
      ...base,
      perfis: base.perfis.map((item) =>
        item.id !== base.selecionado
          ? item
          : [...escolhas].reduce(
              (perfil, [id, visivel]) => alterarBloco(perfil, registros, id, { visivel }),
              dados.state === null ? { ...item, blocos: panoramaInicial(item).blocos } : item,
            ),
      ),
    };
    const state = escreverPerfis(depois);
    if (state === dados.state) return;
    const operacao = criarOperacao(
      {
        command: "mudarPainel",
        entity_id: ID_DO_ESTADO_DO_PAINEL,
        observed_version: dados.version,
        changes: { state: { seen: dados.state, next: state } },
      },
      cliente,
    );
    try {
      const recibo = await cliente.dados.enviar(operacao);
      if (recibo.result !== "applied") {
        await consulta.revalidar();
        throw new Error(
          recibo.result === "conflict"
            ? "Seu Painel mudou em outro aparelho. Confira e continue."
            : (recibo.message ?? "Não foi possível guardar os blocos."),
        );
      }
      consulta.alterar(() => ({ version: recibo.version ?? dados.version, state }));
    } catch (falha) {
      if (!(falha instanceof FalhaGuardadaNaFila)) throw falha;
      consulta.alterar(() => ({ version: dados.version, state }));
    }
  }

  return {
    /** O nome do perfil escolhido. */
    perfil: perfil?.nome,
    visiveis: perfil ? new Set(blocosVisiveis(perfil, registros).map(({ id }) => id)) : null,
    erro: consulta.erro ?? (ilegivel ? new Error("Perfis ilegíveis.") : null),
    tentarDeNovo: consulta.tentarDeNovo,
    salvar,
  };
}
