import type { Page } from "@playwright/test";
import { type Fonte, paisagens } from "./imagens-privadas.ts";
import type { catalogoSimulado, Envio } from "./privacidade-imagens.ts";

type Mensagem = {
  type: string;
  name: string;
  action: string;
  operation: Envio & { entity_id: string; operation_id: string };
  params?: Record<string, string>;
  purpose: string;
  object_id: string;
  transfer_id: string;
  selection_id: string;
  x: number;
  y: number;
  width: number;
  height: number;
};
type Ensaio = {
  webkit: { messageHandlers: { ponte: { postMessage(m: Mensagem): Promise<unknown> } } };
  memoria: { armazenamentoDeProva?: string; projetosDeProva: unknown; projetoDeProva: unknown };
  selecionar: Fonte;
  queda: boolean;
  provas: { recortes: string[]; retomadas: number; leituras: string[]; falhas: Fonte[] };
  enviarLivro: (mensagem: Mensagem) => Promise<unknown>;
};
export const selecionar = (page: Page, fonte: Fonte) =>
  page.evaluate((f) => {
    (window as unknown as Ensaio).selecionar = f;
  }, fonte);
export const interromper = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as Ensaio).queda = true;
  });
export const provas = (page: Page) => page.evaluate(() => (window as unknown as Ensaio).provas);

export async function simular(page: Page, ligado = true) {
  await page.addInitScript((ativo) => {
    let memoria: Ensaio["memoria"];
    Object.defineProperty(window, "memoria", {
      configurable: true,
      get: () => memoria,
      set: (m: Ensaio["memoria"]) => {
        memoria = m;
        if (!ativo) memoria.armazenamentoDeProva = "desligado";
      },
    });
  }, ligado);
  await page.goto("/");
  await page.evaluate(
    async ({ imagens, ligado }) => {
      const w = window as unknown as Ensaio;
      const ponte = w.webkit.messageHandlers.ponte;
      const original = ponte.postMessage.bind(ponte);
      const contract = "ponte-mac/v1";
      const ok = (data: unknown) => ({ contract, ok: true, data });
      const projeto = {
        id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0c01",
        version: 1,
        nome: "Projeto sintético",
        arquivado: false,
        capa_id: null as string | null,
        capa_pendente_id: null,
        folhas: [],
        progresso: { concluidas: 0, contam: 0, canceladas: 0, porcentagem: null },
        proxima: null,
      };
      const hoje = "2026-03-16";
      function atualizarProjeto() {
        w.memoria.projetosDeProva = { hoje, projetos: [projeto], entregas: [] };
        w.memoria.projetoDeProva = {
          hoje,
          projeto: { ...projeto, inicio: hoje },
          tarefas: [],
          semProjeto: [],
        };
      }
      atualizarProjeto();
      w.provas = { recortes: [], retomadas: 0, leituras: [], falhas: [] };
      const objetos = new Map<string, string>();
      const semFoto = { image_id: null as string | null, focus_x: 5000, focus_y: 5000 };
      let foto = semFoto;
      let versao = 1;
      let selecao = "";
      let imagem = "";
      let envio = "";
      let destino = "";
      ponte.postMessage = async (p) => {
        if (p.type === "escolherImagem") {
          if (w.selecionar === "grande" || w.selecionar === "formato") {
            w.provas.falhas.push(w.selecionar);
            return {
              contract,
              ok: false,
              error: {
                code: "escolha_recusada",
                message: "Escolha um PDF, JPEG ou PNG dentro do limite.",
              },
            };
          }
          selecao = crypto.randomUUID();
          return ok({ id: selecao, width: 1800, height: 900, thumbnail: imagens[w.selecionar] });
        }
        if (p.type === "recortarImagem") {
          if (
            p.selection_id !== selecao ||
            ![p.x, p.y, p.width, p.height].every(Number.isFinite) ||
            p.width >= 1 ||
            p.height >= 1 ||
            "bytes" in p ||
            "thumbnail" in p
          )
            throw new Error("Recorte inválido.");
          const tela = document.createElement("canvas");
          tela.width = 720;
          tela.height = Math.round((360 * p.height) / p.width);
          const amostra = new Image();
          amostra.src = imagens[w.selecionar as "azul" | "verde"];
          await amostra.decode();
          const c = tela.getContext("2d");
          if (!c) throw new Error("Falta o canvas.");
          c.drawImage(
            amostra,
            p.x * 1800,
            p.y * 900,
            p.width * 1800,
            p.height * 900,
            0,
            0,
            tela.width,
            tela.height,
          );
          imagem = crypto.randomUUID();
          objetos.set(imagem, tela.toDataURL("image/jpeg", 0.85));
          envio = crypto.randomUUID();
          destino = p.purpose;
          w.provas.recortes.push(destino);
          return ok(envio);
        }
        if (p.type === "iniciarEnvio" && p.transfer_id === envio) {
          w.provas.retomadas++;
          w.queda = false;
          return ok(envio);
        }
        if (p.type === "estadoDaTransferencia" && p.transfer_id === envio) {
          if (w.queda)
            return ok({
              stage: "falhou",
              bytes: 1,
              total: 2,
              error: { code: "sem_internet", message: "Sem internet." },
            });
          if (destino === "capa_projeto") {
            projeto.capa_id = imagem;
            projeto.version++;
            atualizarProjeto();
          }
          return ok({ stage: "concluida", bytes: 2, total: 2, object_id: imagem });
        }
        if (p.type === "lerImagem") {
          w.provas.leituras.push(p.object_id);
          return ok(objetos.get(p.object_id));
        }
        if (
          p.type === "descartarImagem" ||
          p.type === "cancelarTransferencia" ||
          p.action === "capaGuardar"
        )
          return ok(null);
        if (p.type === "consultar" && p.name === "capaDoPainel") {
          const base = (await original(p)) as { data: { id: string } };
          return ok({
            id: base.data.id,
            version: versao,
            cover: foto,
            choice: foto.image_id ? "foto_propria" : "gravura_1",
            photo: foto.image_id ? foto : null,
            photo_available: ligado,
          });
        }
        if (p.type === "enviar") {
          const op = p.operation;
          const receipt = (version: number) => ({
            contract,
            ok: true,
            receipt: {
              operation_id: op.operation_id,
              entity_id: op.entity_id,
              result: "applied",
              version,
              code: null,
              message: null,
            },
          });
          if (op.command === "alterarCapaDoPainel") {
            foto = (op.changes.cover as { next: typeof semFoto }).next;
            return receipt(++versao);
          }
          if (op.command === "apagarFotoDaCapa") {
            foto = semFoto;
            return receipt(++versao);
          }
          if (op.command === "alterarCapaDoProjeto") {
            projeto.capa_id = (op.changes.cover_id as { next: string | null }).next;
            projeto.version++;
            atualizarProjeto();
            return receipt(projeto.version);
          }
        }
        return original(p);
      };
    },
    { imagens: await paisagens(page), ligado },
  );
}

// A memória padrão só edita vídeos. Para livros, encaminha o que o pacote pede ao banco descartável.
export async function pedidosDeLivro(
  mac: Page,
  site: Page,
  titular: string,
  catalogo?: ReturnType<typeof catalogoSimulado>,
) {
  const envios: Envio[] = [];
  const origin = new URL(site.url()).origin;
  await mac.exposeFunction("enviarLivro", async (p: Mensagem) => {
    const headers = { "x-app-account": titular, origin };
    const contract = "ponte-mac/v1";
    if (p.type === "enviar") {
      envios.push(p.operation);
      const resposta = await site.request.post("/api/v1/comandos", {
        data: p.operation,
        headers: { ...headers, "x-app-command": p.operation.command },
      });
      const corpo = await resposta.json();
      return { contract, ok: resposta.ok(), ...corpo };
    }
    if (p.name === "procurarCapas" && catalogo)
      return { contract, ok: true, data: catalogo.procurar(p.params) };
    const resposta = await site.request.get(`/api/v1/consultas/${p.name}`, {
      headers,
      params: p.params ?? {},
    });
    const corpo = await resposta.json();
    if (p.name === "resumoDaBiblioteca" && catalogo && resposta.ok())
      corpo.data.busca_de_capas = true;
    return { contract, ok: resposta.ok(), ...corpo };
  });
  await mac.evaluate(() => {
    const w = window as unknown as Ensaio;
    const ponte = w.webkit.messageHandlers.ponte;
    const original = ponte.postMessage.bind(ponte);
    ponte.postMessage = async (p) => {
      if (
        (p.type === "enviar" && ["criarLivro", "alterarObra"].includes(p.operation.command)) ||
        (p.type === "consultar" &&
          [
            "procurarCapas",
            "resumoDaBiblioteca",
            "estanteDaBiblioteca",
            "historicoDeLeitura",
            "leituraAtual",
            "sessaoDeLeitura",
          ].includes(p.name))
      )
        return w.enviarLivro(p);
      return original(p);
    };
  });
  return envios;
}
