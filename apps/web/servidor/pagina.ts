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
      exclusaoDisponivel: boolean;
    };

export async function consultarNaPagina(
  nome: string,
  cookie: string | null,
  permitir?: (titular: string) => boolean,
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
    resposta = await api.tratar(pedido(), {
      consultasAdicionais: nome === "tarefasDeHoje" ? ["minhaConta", "fusoDaConta"] : [],
    });
    // Se o perfil falhar, a tela ainda pode receber as tarefas e tentar o perfil separadamente.
    if (!resposta.ok && resposta.status !== 401 && nome === "tarefasDeHoje") {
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
        adicionais?: { minhaConta?: unknown; fusoDaConta?: unknown };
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
  };
}
