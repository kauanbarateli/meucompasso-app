/**
 * A hospedagem de mentira, nesta máquina: cada versão é um `next start` sobre a sua cópia
 * compilada, e um roteador no endereço do ambiente aponta para a que está no ar. Instalar liga o
 * servidor em uma porta própria, sem o roteador; promover aponta para ele. A anterior fica
 * ligada, para o retorno ser só trocar o destino.
 *
 * Quem manda é o estado gravado. Uma troca anota a intenção, muda o destino e só vale depois
 * de o estado ser gravado; parada no meio, o conserto volta a apontar para o que ele diz. Se
 * ele não diz versão nenhuma, a primeira publicação parou no meio e o que sobrou sai da rota.
 */

import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Hospedagem, NadaPedido, type Publicacao } from "./hospedagem.ts";
import {
  ambienteLimpo,
  desligar,
  escuta,
  ligar,
  portaLivre,
  temNoComando,
  trabalhaEm,
} from "./processos.ts";
import { alguemResponde } from "./saude.ts";

const ROTEADOR = fileURLToPath(new URL("./roteador.ts", import.meta.url));

interface Servidor {
  /** A identidade da implantação: religar com a mesma configuração não a muda. */
  id: string;
  /** Resumo da configuração com que foi ligado. Os valores não ficam gravados. */
  resumo: string;
  pid: number;
  porta: number;
  pasta: string;
  conferida: boolean;
}

interface Estado {
  atual: string | null;
  anterior: string | null;
  servidores: Record<string, Servidor>;
  /**
   * Publicando de novo a que atendia, a implantação de antes, guardada até a promoção seguinte:
   * é a imediatamente anterior, como na Vercel. A saúde ainda pode reprovar depois de aprovada.
   */
  substituida?: Servidor;
  /** A última troca que valeu, como o fornecedor de verdade conta a dele. */
  ultima?: { tipo: "promover" | "voltar"; origem: string | null; marca: string };
}

const resumir = (variaveis: Record<string, string>) =>
  createHash("sha256")
    .update(JSON.stringify(Object.entries(variaveis).sort()))
    .digest("hex");

/** O endereço precisa responder, com o código que for: a versão antiga pode não ter a rota. */
async function esperarNoAr(porta: number) {
  for (let tentativa = 0; tentativa < 300; tentativa += 1) {
    try {
      await fetch(`http://127.0.0.1:${porta}/api/saude`, { signal: AbortSignal.timeout(1000) });
      return;
    } catch {
      await new Promise((pronto) => setTimeout(pronto, 100));
    }
  }
  throw new Error("O servidor não respondeu em 30 s.");
}

export function hospedagemLocal({ pasta, origem }: { pasta: string; origem: string }) {
  mkdirSync(pasta, { recursive: true });
  const arquivo = join(pasta, "estado.json");
  const destino = join(pasta, "destino");
  const ligados = join(pasta, "ligados.jsonl");
  const intencao = join(pasta, "intencao.json");
  /** Fora do estado: o roteador precisa ser achado mesmo se o estado não gravar. */
  const doRoteador = join(pasta, "roteador.pid");

  const ler = (): Estado =>
    existsSync(arquivo)
      ? JSON.parse(readFileSync(arquivo, "utf8"))
      : { atual: null, anterior: null, servidores: {} };
  /** Escreve ao lado e troca: quem lê nunca vê pela metade. */
  const trocar = (caminho: string, texto: string) => {
    writeFileSync(`${caminho}.novo`, texto);
    renameSync(`${caminho}.novo`, caminho);
  };
  const gravar = (estado: Estado) => trocar(arquivo, JSON.stringify(estado, null, 2));

  const vivo = (servidor: Servidor) => escuta(servidor.pid, servidor.porta);
  const encerrar = (servidor: Servidor) => {
    if (vivo(servidor)) desligar(servidor.pid);
  };

  async function subir(
    versao: string,
    copia: string,
    variaveis: Record<string, string>,
    /** Religando. Com outra configuração é outra implantação, sem a aprovação de antes. */
    antigo?: Servidor,
  ): Promise<Servidor> {
    const resumo = resumir(variaveis);
    const igual = antigo?.resumo === resumo ? antigo : undefined;
    const id = igual?.id ?? randomUUID();
    const porta = await portaLivre();
    const web = join(copia, "apps/web");
    const pid = ligar(
      [join(web, "node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", `${porta}`],
      {
        pasta: web,
        ambiente: ambienteLimpo({
          ...variaveis,
          NODE_ENV: "production",
          APP_VERSAO: versao,
          APP_IMPLANTACAO: id,
        }),
        registro: join(pasta, `${versao}.log`),
      },
    );
    // Anotado antes de esperar: se o comando cair agora, o servidor ainda é reconhecido.
    appendFileSync(ligados, `${JSON.stringify({ pid, pasta: web })}\n`);
    await esperarNoAr(porta);
    return { id, resumo, pid, porta, pasta: copia, conferida: igual?.conferida ?? false };
  }

  const roteador = () => (existsSync(doRoteador) ? Number(readFileSync(doRoteador, "utf8")) : null);
  const roteadorVivo = () => {
    const pid = roteador();
    return pid !== null && temNoComando(pid, destino);
  };
  const apontado = () => (existsSync(destino) ? Number(readFileSync(destino, "utf8")) : null);

  async function rotear(porta: number) {
    trocar(destino, `${porta}`);
    if (roteadorVivo()) return;
    const { port } = new URL(origem);
    ligar([ROTEADOR, port, destino, doRoteador], {
      pasta,
      ambiente: ambienteLimpo(),
      registro: join(pasta, "roteador.log"),
    });
    await esperarNoAr(Number(port));
  }

  /** Desliga os servidores que esta hospedagem ligou e que o estado não conhece. */
  function desligarOsSoltos({ servidores, substituida }: Estado) {
    const guardados = [...Object.values(servidores), ...(substituida ? [substituida] : [])];
    const conhecidos = new Set(guardados.map(({ pid }) => pid));
    const linhas = existsSync(ligados) ? readFileSync(ligados, "utf8").trim().split("\n") : [];
    for (const linha of linhas) {
      const { pid, pasta: web } = JSON.parse(linha);
      if (conhecidos.has(pid)) continue;
      if (existsSync(web) && trabalhaEm(pid, realpathSync(web))) desligar(pid);
    }
  }

  /** Intenção, destino e estado, nesta ordem. Sem o estado gravado, o destino volta. */
  async function trocarPara(antes: Estado, depois: Estado) {
    trocar(intencao, JSON.stringify({ de: antes.atual, para: depois.atual }));
    const porta = (depois.servidores[depois.atual as string] as Servidor).porta;
    const anterior = apontado();
    await rotear(porta);
    try {
      gravar(depois);
    } catch (erro) {
      // Na primeira publicação não há para onde voltar: a nova sai da rota.
      if (anterior === null) rmSync(destino, { force: true });
      else await rotear(anterior);
      rmSync(intencao, { force: true });
      throw erro;
    }
    rmSync(intencao, { force: true });
  }

  const descrever = (estado: Estado, versao: string | null): Publicacao | null => {
    const servidor = versao ? estado.servidores[versao] : undefined;
    return versao && servidor ? { versao, implantacao: servidor.id } : null;
  };

  const hospedagem: Hospedagem & { desligar(): void; pid(versao: string): number | undefined } = {
    // Aqui não há variável guardada: o servidor recebe só as que cada publicação passa.
    nomesDasVariaveis: async () => [],
    async atual() {
      const estado = ler();
      return descrever(estado, estado.atual);
    },
    async aprovacao(versao) {
      const servidor = ler().servidores[versao];
      return servidor?.conferida ? servidor.id : null;
    },

    async revogarConferencia(versao) {
      const estado = ler();
      const servidor = estado.servidores[versao];
      if (!servidor?.conferida) return;
      servidor.conferida = false;
      gravar(estado);
    },

    async publicar({ versao, pasta: copia }, variaveis) {
      const novo = await subir(versao, copia, variaveis);
      let promovida = false;
      return {
        endereco: `http://127.0.0.1:${novo.porta}`,
        cabecalhos: {},
        async promover() {
          const estado = ler();
          // Repetir a publicação troca o servidor: as variáveis podem ter mudado.
          const substituido = estado.servidores[versao];
          const repetida = estado.atual === versao ? substituido : undefined;
          const depois: Estado = {
            atual: versao,
            anterior: estado.atual === versao ? estado.anterior : estado.atual,
            servidores: { ...estado.servidores, [versao]: novo },
            ultima: { tipo: "promover", origem: estado.atual, marca: randomUUID() },
            ...(repetida && { substituida: repetida }),
          };
          try {
            await trocarPara(estado, depois);
          } catch (erro) {
            encerrar(novo);
            throw erro;
          }
          promovida = true;
          if (substituido && !repetida) encerrar(substituido);
          if (estado.substituida) encerrar(estado.substituida);
          for (const [nome, servidor] of Object.entries(depois.servidores)) {
            if (nome !== depois.atual && nome !== depois.anterior) encerrar(servidor);
          }
        },
        descartar() {
          if (!promovida) encerrar(novo);
        },
      };
    },

    async marcarConferida({ versao, implantacao }) {
      const estado = ler();
      const servidor = estado.servidores[versao];
      if (estado.atual !== versao || servidor?.id !== implantacao) {
        throw new NadaPedido("O domínio não atende essa implantação: sem aprovação.");
      }
      servidor.conferida = true;
      gravar(estado);
    },

    async anterior() {
      const { atual, anterior, substituida } = ler();
      return substituida ? atual : anterior;
    },

    async voltar(variaveis) {
      const { substituida, ...estado } = ler();
      const versao = substituida ? estado.atual : estado.anterior;
      let servidor = substituida ?? (versao ? estado.servidores[versao] : undefined);
      if (!versao || !servidor) throw new NadaPedido("Não há versão anterior para voltar.");
      const deixada = substituida && estado.servidores[versao];
      if (!vivo(servidor)) servidor = await subir(versao, servidor.pasta, variaveis, servidor);
      await trocarPara(estado, {
        atual: versao,
        // Não se volta de novo para a versão que acabou de ser recusada.
        anterior: null,
        servidores: { ...estado.servidores, [versao]: servidor },
        ultima: { tipo: "voltar", origem: estado.atual, marca: randomUUID() },
      });
      if (deixada) encerrar(deixada);
      return { versao, implantacao: servidor.id };
    },

    async consertar(variaveis) {
      const estado = ler();
      const versao = estado.atual;
      let servidor = versao ? estado.servidores[versao] : undefined;
      if (!versao || !servidor) {
        if (!existsSync(intencao) && !existsSync(destino)) return null;
        rmSync(destino, { force: true });
        desligarOsSoltos(estado);
        gravar({ atual: null, anterior: null, servidores: {} });
        rmSync(intencao, { force: true });
        return "a primeira publicação parou no meio: nada no ar";
      }
      const religar = !vivo(servidor);
      // Religar o que caiu não é troca pela metade: só o destino diferente do registrado é.
      const pelaMetade = existsSync(intencao) || apontado() !== servidor.porta;
      if (!religar && !pelaMetade && roteadorVivo()) return null;
      if (religar) {
        servidor = await subir(versao, servidor.pasta, variaveis, servidor);
        gravar({ ...estado, servidores: { ...estado.servidores, [versao]: servidor } });
      }
      await rotear(servidor.porta);
      rmSync(intencao, { force: true });
      return pelaMetade
        ? `uma troca ficou pela metade: continua no ar ${versao}, que é o registrado`
        : null;
    },

    async retirar() {
      const estado = ler();
      trocar(intencao, JSON.stringify({ de: estado.atual, para: null }));
      rmSync(destino, { force: true });
      gravar({ atual: null, anterior: null, servidores: {} });
      desligarOsSoltos({ atual: null, anterior: null, servidores: {} });
      rmSync(intencao, { force: true });
    },

    responde: () => alguemResponde(origem),

    // Aqui a troca é deste processo: ou está pela metade no disco, ou acabou.
    semEfeitoAtrasado: true,
    async ultimaTroca() {
      const { atual, servidores, ultima } = ler();
      const servidor = atual ? servidores[atual] : undefined;
      const pelaMetade =
        existsSync(intencao) || (servidor ? apontado() !== servidor.porta : existsSync(destino));
      return {
        emAndamento: pelaMetade,
        falhou: false,
        marca: ultima?.marca ?? "disco",
        tipo: ultima?.tipo ?? "promover",
        destino: atual,
        origem: ultima?.origem ?? null,
      };
    },

    pid: (versao) => ler().servidores[versao]?.pid,

    /** Fim do ensaio: para tudo o que este ambiente ligou. */
    desligar() {
      desligarOsSoltos({ atual: null, anterior: null, servidores: {} });
      const pid = roteador();
      if (pid !== null && roteadorVivo()) desligar(pid);
    },
  };
  return hospedagem;
}
