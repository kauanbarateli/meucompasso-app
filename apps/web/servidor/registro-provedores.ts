import { apagarCopiaDaConexao } from "@app/clickup/servidor";
import type { criarServicoDeAvisosSimulado } from "@app/conectores/clickup/simulador-de-avisos";
import type { TransporteClickUp } from "@app/conectores/clickup/tarefas";
import { criarTransporteClickUp } from "@app/conectores/clickup/transporte";
import { criarAutorizadorGoogle } from "@app/conectores/google/autorizacao";
import type { TransporteDeEnvioGmail } from "@app/conectores/google/envio-gmail";
import {
  ESCOPO_DE_CONTATOS_GOOGLE,
  fotosDosContatosDoGoogle,
} from "@app/conectores/google/fotos-api";
import type { TransporteDoGmail } from "@app/conectores/google/gmail";
import type { ProvedorSimulado } from "@app/conectores/simulador-autorizacao";
import { type Provedor, provedorDoClickUp, provedorDoGoogle } from "@app/conexoes/servidor";

export type ProvedorDeDesenvolvimento = Provedor & {
  autorizador: ProvedorSimulado;
  transportarClickUp?: TransporteClickUp;
  transportarGoogle?: (pedido: Request) => Promise<Response>;
  avisosClickUp?: ReturnType<typeof criarServicoDeAvisosSimulado>;
  transporteGmail?: TransporteDoGmail;
  envioGmail?: TransporteDeEnvioGmail;
};

type CadastroDeDesenvolvimento = (origem: string) => readonly ProvedorDeDesenvolvimento[];

// O ponto de entrada de desenvolvimento e as rotas podem sair em arquivos compilados distintos.
const chave = Symbol.for("@app/web/registro-provedores");
const servidor = globalThis as typeof globalThis & { [chave]?: CadastroDeDesenvolvimento };

export function instalarProvedoresDeDesenvolvimento(cadastrar: CadastroDeDesenvolvimento) {
  const porOrigem = new Map<string, readonly ProvedorDeDesenvolvimento[]>();
  servidor[chave] = (origem) => {
    const existentes = porOrigem.get(origem);
    if (existentes) return existentes;
    const provedores = cadastrar(origem);
    porOrigem.set(origem, provedores);
    return provedores;
  };
}

export function provedoresDeDesenvolvimento(origem: string): readonly ProvedorDeDesenvolvimento[] {
  return servidor[chave]?.(origem) ?? [];
}

/** O ClickUp não depende de credencial nossa: a chave é de cada pessoa. */
function clickUpDeVerdade(
  transportar: (pedido: Request) => Promise<Response>,
  agora: () => number,
): Provedor & { transportarClickUp: TransporteClickUp } {
  const transporte = criarTransporteClickUp({ buscar: transportar, agora });
  return {
    ...provedorDoClickUp(transporte),
    transportarClickUp: transporte,
    async apagarConteudo(contexto, { conexao, permissoes, avisar }) {
      if (permissoes === null || permissoes.includes("consultar_tarefas"))
        await apagarCopiaDaConexao(contexto, conexao, avisar);
    },
  };
}

type Transporte = (pedido: Request) => Promise<Response>;

const chaveDaGuarda = Symbol.for("@app/web/guarda-do-google");
const guardado = globalThis as typeof globalThis & {
  [chaveDaGuarda]?: (transportar: Transporte) => Transporte;
};

export function instalarGuardaDoGoogle(guarda: (transportar: Transporte) => Transporte) {
  guardado[chaveDaGuarda] = guarda;
}

/** O caminho até o Google de verdade. Onde há simulador, o pedido passa antes pela guarda dele. */
export const transporteDoGoogle =
  (transportar: Transporte): Transporte =>
  (pedido) =>
    (guardado[chaveDaGuarda]?.(transportar) ?? transportar)(pedido);

function fotosDoGoogle(transportar: Transporte, agora: () => number) {
  const buscar = fotosDosContatosDoGoogle(transportar, agora);
  return { escopo: ESCOPO_DE_CONTATOS_GOOGLE, buscar, esquecer: buscar.esquecer };
}

export function provedoresConfigurados(
  ambiente: Readonly<Record<string, string | undefined>>,
  transportar: (pedido: Request) => Promise<Response>,
  agora: () => number,
): readonly (Provedor & { transportarClickUp?: TransporteClickUp })[] {
  // Em desenvolvimento e nos testes quem responde pelo ClickUp é o simulador, também com o
  // ambiente de uso ligado. O uso de verdade nesta máquina é a versão de produção.
  const doClickUp =
    ambiente.NODE_ENV === "production" ? [clickUpDeVerdade(transportar, agora)] : [];
  const cliente = ambiente.GOOGLE_CLIENT_ID;
  const segredo = ambiente.GOOGLE_CLIENT_SECRET;
  if (!cliente || !segredo) return doClickUp;
  return [
    ...doClickUp,
    provedorDoGoogle(
      criarAutorizadorGoogle({ cliente, segredo, agora, transportar }),
      transportar,
      ambiente.APP_ORIGEM
        ? {
            cliente,
            segredo,
            retorno: new URL("/api/conexoes/google/seletor/retorno", ambiente.APP_ORIGEM).href,
          }
        : undefined,
      ambiente.GOOGLE_DRIVE_AMPLO === "sim",
      ambiente.GOOGLE_GMAIL_LEITURA === "sim",
      ambiente.GOOGLE_AGENDA_ESCRITA === "sim",
      // Enviar tem chave própria, e pede a leitura: é lendo que se confere um envio sem resposta.
      ambiente.GOOGLE_GMAIL_LEITURA === "sim" && ambiente.GOOGLE_GMAIL_ENVIO === "sim",
      ambiente.GOOGLE_CONTATOS_FOTOS === "sim" ? fotosDoGoogle(transportar, agora) : undefined,
    ),
  ];
}
