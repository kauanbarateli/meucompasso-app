import {
  avancarGeracaoDeRascunhos,
  capturarGeracaoDeRascunhos,
  confirmarNavegadorAutorizado,
  criarDepositoDeRascunhos,
  limparRascunhosDoNavegador,
  navegadorAutorizado,
  reservarGeracaoDeRascunhos,
  type TravaDeRascunhos,
} from "@app/cliente/rascunho";
import type { PortaDeRascunhos } from "@app/cliente/rascunhos-interface";
import { telaDoDiagnostico } from "./telas-do-diagnostico.ts";

/**
 * Depois de uma falha passageira, com uma tela de rascunho aberta, a chave é pedida de novo com
 * estas esperas. Passada a última, ficam os gatilhos de sempre.
 */
const ESPERAS_DA_CHAVE = [2_000, 8_000, 30_000] as const;

class RecusaDaEscolha extends Error {
  /** O serviço falhou, e não recusou: o mesmo pedido pode passar daqui a pouco. */
  readonly passageira: boolean;
  constructor(mensagem: string, passageira: boolean) {
    super(mensagem);
    this.passageira = passageira;
  }
}

/** O titular vive só nesta instância; o navegador persiste apenas geração aleatória e cifra. */
export function criarGerenciadorDeRascunhos(
  conta: string,
): PortaDeRascunhos & { iniciar(): void; fechar(): void } {
  const trava: TravaDeRascunhos = {
    request: (nome, trabalho) =>
      navigator.locks.request(nome, { signal: AbortSignal.timeout(1000) }, trabalho),
  };
  let estado: ReturnType<PortaDeRascunhos["estado"]> = "indisponivel";
  let motivo: string | null = null;
  let revisao = 0;
  let deposito: ReturnType<typeof criarDepositoDeRascunhos> | null = null;
  let geracao: string | null = null;
  let canal: BroadcastChannel | null = null;
  let ultimaAcao = 0;
  let inicio: Promise<boolean> | null = null;
  let telasAbertas = 0;
  let falhaPassageira = false;
  let tentativas = 0;
  let espera: ReturnType<typeof setTimeout> | null = null;
  const ouvintes = new Set<() => void>();
  const conhecidos = new Set<string>();
  const fontes = () => ({ armazenamento: localStorage, trava, cifra: crypto });
  const mudou = () => {
    revisao++;
    for (const ouvinte of ouvintes) ouvinte();
  };
  const disponivel = () => Boolean(globalThis.crypto?.subtle && navigator.locks);
  const reconectar = () => {
    if (!disponivel() || estado === "ligado") return;
    try {
      if (navegadorAutorizado(localStorage)) inicio = atualizar(false, false);
    } catch {
      /* O armazenamento continua indisponível; a tela não promete proteção. */
    }
  };
  const cancelarEspera = () => {
    if (espera !== null) clearTimeout(espera);
    espera = null;
  };
  /** Sem falha, com a aba oculta ou sem tela que use rascunho, nada é pedido. */
  const agendar = () => {
    const prazo = ESPERAS_DA_CHAVE[tentativas];
    if (espera !== null || prazo === undefined || !falhaPassageira || !telasAbertas) return;
    if (estado === "ligado" || document.visibilityState !== "visible") return;
    espera = setTimeout(() => {
      espera = null;
      tentativas++;
      reconectar();
    }, prazo);
  };
  /** A chave veio, a escolha é outra ou a porta fechou: não há o que repetir. */
  const esquecerFalha = () => {
    cancelarEspera();
    falhaPassageira = false;
    tentativas = 0;
  };
  const aoConectar = () => {
    // A rede voltou: a contagem recomeça.
    tentativas = 0;
    reconectar();
  };
  const aoVoltar = () => {
    if (document.visibilityState === "visible") reconectar();
    else cancelarEspera();
  };

  async function pedir(autorizar = false, desativar = false) {
    const resposta = await fetch("/api/v1/rascunhos/chave", {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
      headers: { "x-app-account": conta, "content-type": "application/json" },
      body: JSON.stringify({ autorizar, desativar }),
    });
    if (!resposta.ok) {
      const mensagem =
        resposta.status === 401
          ? "Sua sessão terminou. Entre de novo para mudar a escolha."
          : resposta.status === 403
            ? "O serviço não autorizou a mudança. Confira o aceite e tente de novo."
            : "O serviço de rascunhos está indisponível. Tente de novo.";
      throw new RecusaDaEscolha(mensagem, resposta.status >= 500);
    }
    const corpo: unknown = await resposta.json();
    if (
      !corpo ||
      typeof corpo !== "object" ||
      !("data" in corpo) ||
      !corpo.data ||
      typeof corpo.data !== "object" ||
      !("autorizado" in corpo.data)
    )
      throw new Error("Resposta inválida.");
    if (corpo.data.autorizado === false) return null;
    if (
      corpo.data.autorizado !== true ||
      !("chave" in corpo.data) ||
      typeof corpo.data.chave !== "string"
    )
      throw new Error("Resposta inválida.");
    const bytes = Uint8Array.from(atob(corpo.data.chave), (letra) => letra.charCodeAt(0));
    if (bytes.length !== 32) throw new Error("Chave inválida.");
    try {
      return await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
    } finally {
      bytes.fill(0);
    }
  }

  async function atualizar(autorizar: boolean, avisar: boolean): Promise<boolean> {
    const vez = ++ultimaAcao;
    const estadoAnterior = estado;
    motivo = null;
    cancelarEspera();
    if (!disponivel()) {
      motivo = "Este navegador não oferece a proteção necessária para rascunhos.";
      estado = "indisponivel";
      mudou();
      return false;
    }
    try {
      const f = fontes();
      const anterior = deposito;
      const geracaoAnterior = geracao;
      const reservada = await reservarGeracaoDeRascunhos({ ...f, autorizado: true });
      if (!reservada) return false;
      const chave = await pedir(autorizar);
      if (vez !== ultimaAcao || (await capturarGeracaoDeRascunhos(f)) !== reservada) return false;
      if (!chave) {
        esquecerFalha();
        estado = "desligado";
        deposito = null;
        mudou();
        return false;
      }
      if (anterior && geracaoAnterior === reservada) {
        const trocou = await anterior.trocarChave(chave);
        if (!trocou) return false;
      } else if (autorizar) {
        const avancada = await avancarGeracaoDeRascunhos({ ...f, geracaoEsperada: reservada });
        if (!avancada) return false;
      }
      const atual = await capturarGeracaoDeRascunhos(f);
      if (!atual || vez !== ultimaAcao) return false;
      if (!(await confirmarNavegadorAutorizado({ ...f, geracaoEsperada: atual }))) return false;
      deposito = criarDepositoDeRascunhos({
        ...f,
        chave,
        autorizado: true,
        geracaoEsperada: atual,
        observacoesIniciais: anterior?.observacoes() ?? [],
        agora: Date.now,
      });
      geracao = atual;
      esquecerFalha();
      estado = "ligado";
      mudou();
      if (avisar) canal?.postMessage("chave-atualizada");
      return true;
    } catch (erro) {
      // Um pedido mais novo já saiu: a falha deste não desfaz o que aquele trouxer.
      if (vez !== ultimaAcao) return false;
      motivo =
        erro instanceof RecusaDaEscolha
          ? erro.message
          : "Não foi possível confirmar a escolha. Confira a conexão e tente de novo.";
      estado = erro instanceof RecusaDaEscolha ? estadoAnterior : "indisponivel";
      falhaPassageira = !(erro instanceof RecusaDaEscolha) || erro.passageira;
      mudou();
      agendar();
      return false;
    }
  }
  const porta: PortaDeRascunhos & { iniciar(): void; fechar(): void } = {
    estado: () => estado,
    motivo: () => motivo,
    versao: () => revisao,
    usar() {
      // O limite é por abertura: a tela que volta a precisar da chave tem a contagem inteira.
      if (telasAbertas++ === 0) tentativas = 0;
      agendar();
      return () => {
        if (--telasAbertas === 0) cancelarEspera();
      };
    },
    observar(ouvinte) {
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },
    iniciar() {
      if (!disponivel()) {
        estado = "indisponivel";
        mudou();
        return;
      }
      window.addEventListener("online", aoConectar);
      document.addEventListener("visibilitychange", aoVoltar);
      canal = new BroadcastChannel("rascunhos-chave");
      canal.onmessage = () => {
        void atualizar(false, false);
      };
      if (navegadorAutorizado(localStorage)) inicio = atualizar(false, false);
      else {
        estado = "desligado";
        mudou();
      }
    },
    fechar() {
      ultimaAcao++;
      esquecerFalha();
      window.removeEventListener("online", aoConectar);
      document.removeEventListener("visibilitychange", aoVoltar);
      canal?.close();
      canal = null;
    },
    ligar: () => atualizar(true, true),
    async desligar() {
      ++ultimaAcao;
      // Quem está desligando não quer a chave pedida de novo.
      esquecerFalha();
      const estadoAnterior = estado;
      motivo = null;
      try {
        const f = fontes();
        const esperada = await capturarGeracaoDeRascunhos(f);
        await pedir(false, true);
        if (!(await limparRascunhosDoNavegador({ ...f, geracaoEsperada: esperada }))) return false;
        deposito = null;
        geracao = null;
        estado = "desligado";
        mudou();
        canal?.postMessage("chave-atualizada");
        return true;
      } catch (erro) {
        motivo =
          erro instanceof RecusaDaEscolha
            ? erro.message
            : "Não foi possível confirmar a escolha. Confira a conexão e tente de novo.";
        estado = erro instanceof RecusaDaEscolha ? estadoAnterior : "indisponivel";
        mudou();
        return false;
      }
    },
    async ler(tela, registro) {
      const valor = (await deposito?.ler(tela, registro)) ?? null;
      if (valor) conhecidos.add(JSON.stringify([tela, registro]));
      return valor;
    },
    async gravar(rascunho) {
      const ok = (await deposito?.gravar(rascunho)) ?? false;
      const local = JSON.stringify([rascunho.tela, rascunho.registro]);
      if (ok && !conhecidos.has(local)) {
        conhecidos.add(local);
        porta.registrar("criado");
      }
      return ok;
    },
    async remover(tela, registro) {
      const ok = (await deposito?.remover(tela, registro)) ?? false;
      if (ok) conhecidos.delete(JSON.stringify([tela, registro]));
      return ok;
    },
    registrar(evento) {
      void fetch("/api/operacao/diagnostico", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: `rascunho_${evento}`,
          screen: telaDoDiagnostico(window.location.pathname),
        }),
        credentials: "omit",
        keepalive: true,
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(2000),
      }).catch(() => {});
    },
    async prepararTrocaDeSenha() {
      if (!disponivel()) return true;
      try {
        if (!navegadorAutorizado(localStorage)) return true;
        if (inicio) await inicio;
        // Renovada a geração por outra aba, o depósito daqui já não regrava nada.
        const emDia = async () => (await capturarGeracaoDeRascunhos(fontes())) === geracao;
        if (estado !== "ligado" || deposito === null || !(await emDia())) {
          inicio = atualizar(false, false);
          await inicio;
        }
        return estado === "ligado" && deposito !== null && (await emDia());
      } catch {
        return false;
      }
    },
    async atualizarDepoisDaSenha() {
      if (!deposito) return estado === "desligado";
      // Renovada a geração por outra aba, o gravado aqui não é regravado com a chave nova.
      // A senha já mudou: armazenamento ou serviço que lancem contam como texto não regravado.
      const emDia = await capturarGeracaoDeRascunhos(fontes()).then(
        (atual) => atual === geracao,
        () => false,
      );
      const vez = ultimaAcao + 1;
      const ok = await atualizar(false, true).catch(() => false);
      // Sem a chave nova, o gravado com a antiga pode não abrir depois: deixa de prometer.
      if (!ok && vez === ultimaAcao && estado === "ligado") {
        estado = "indisponivel";
        mudou();
      }
      return ok && emDia;
    },
  };
  return porta;
}
