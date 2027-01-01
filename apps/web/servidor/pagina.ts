/** A primeira pintura: a mesma consulta da API, executada no servidor com o cookie do pedido. */
import { instante } from "@app/base/tempo";
import { temCookieDeSessao } from "@app/servidor/identidade";
import { montagem } from "./montagem.ts";

export type Pagina =
  | { situacao: "sem_sessao" }
  | { situacao: "indisponivel" }
  /** Há texto novo para aceitar: a página leva à tela do aceite, sem dado nenhum. */
  | { situacao: "aceite_pendente" }
  | { situacao: "conta_suspensa" }
  /** Sem dado, a tela carrega de novo e mostra o erro com nova tentativa. */
  | {
      situacao: "pronta";
      conta: string;
      agora: string;
      dados: unknown;
      minhaConta?: unknown;
      fusoDaConta?: unknown;
      preferenciaDoMenu?: unknown;
      perfisDoPainel?: unknown;
      exclusaoDisponivel: boolean;
    };

export async function consultarNaPagina(
  nome: string,
  cookie: string | null,
  permitir?: (titular: string) => boolean,
  tela?: "painel",
): Promise<Pagina> {
  // Visitante: nem serviço montado, nem banco.
  if (!temCookieDeSessao(cookie)) return { situacao: "sem_sessao" };
  let conta: string;
  let resposta: Response;
  let exclusaoDisponivel = false;
  try {
    const servico = montagem();
    const { apiDaPintura, identidade, origem } = servico;
    exclusaoDisponivel = servico.exclusaoDisponivel;
    const url = `${origem}/api/v1/consultas/${nome}`;
    const sessao = await identidade.sessaoDe(
      new Request(url, { headers: { cookie } }),
      instante(new Date().toISOString()),
      { renovar: false },
    );
    if (!sessao || (permitir && !permitir(sessao.titular))) return { situacao: "sem_sessao" };
    conta = sessao.titular;
    const api = apiDaPintura(sessao);
    const pedido = () => new Request(url, { headers: { cookie, "x-app-account": conta } });
    // O menu sai no primeiro desenho também na tela do Cofre (ADR 0142). No Painel, `minhaConta`
    // vai antes: ela traz junto o que a do menu leria.
    const adicionais =
      nome === "tarefasDeHoje"
        ? [
            "minhaConta",
            "fusoDaConta",
            "preferenciaDoMenu",
            ...(tela === "painel" ? ["perfisDoPainel"] : []),
          ]
        : nome === "situacaoDoCofre"
          ? ["preferenciaDoMenu"]
          : [];
    resposta = await api.tratar(pedido(), { consultasAdicionais: adicionais });
    // Se um adicional falhar, a tela ainda recebe o principal e busca o resto depois.
    if (!resposta.ok && resposta.status !== 401 && adicionais.length > 0) {
      resposta = await api.tratar(pedido());
    }
  } catch {
    // Serviço fora do ar não é sessão perdida: não manda a pessoa entrar de novo.
    return { situacao: "indisponivel" };
  }
  if (resposta.status === 401) return { situacao: "sem_sessao" };
  if (resposta.status === 403) {
    const { error } = (await resposta.json()) as { error: { code: string } };
    if (error.code === "aceite_pendente") return { situacao: "aceite_pendente" };
    if (error.code === "conta_suspensa") return { situacao: "conta_suspensa" };
  }
  const corpo = resposta.ok
    ? ((await resposta.json()) as {
        data: unknown;
        adicionais?: {
          minhaConta?: unknown;
          fusoDaConta?: unknown;
          preferenciaDoMenu?: unknown;
          perfisDoPainel?: unknown;
        };
      })
    : undefined;
  return {
    situacao: "pronta",
    conta,
    agora: new Date().toISOString(),
    dados: corpo?.data,
    exclusaoDisponivel,
    ...(corpo?.adicionais?.minhaConta != null && { minhaConta: corpo.adicionais.minhaConta }),
    ...(corpo?.adicionais?.fusoDaConta != null && { fusoDaConta: corpo.adicionais.fusoDaConta }),
    // A ordem dos blocos precisa estar certa antes mesmo de o navegador baixar o código.
    ...(corpo?.adicionais?.perfisDoPainel != null && {
      perfisDoPainel: corpo.adicionais.perfisDoPainel,
    }),
    ...(corpo?.adicionais?.preferenciaDoMenu != null && {
      preferenciaDoMenu: corpo.adicionais.preferenciaDoMenu,
    }),
  };
}
