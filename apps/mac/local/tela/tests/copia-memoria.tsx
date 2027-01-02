/** Somente no roteiro. Nenhuma chave, permissão, pasta ou gravação do Mac. */
import { FalhaDeDados } from "@app/cliente/dados";
import type { Copia, Estado, PortaDeCopia } from "../copia-local.tsx";

export function copiaEmMemoria(): PortaDeCopia | undefined {
  if (location.search === "?sem-porta") return;
  const itens: Copia[] = [];
  const estado: Estado = {
    pasta: null,
    ultima: null,
    chaveConfirmada: false,
    erro: null,
    emAndamento: false,
  };
  const amostra = Array.from({ length: 14 }, (_, i) => String.fromCharCode(65 + i).repeat(4)).join(
    "-",
  );
  let token = "";
  let serie = 0;
  let motivo = "";
  let parar = "";
  let cancelar = "";
  let continuar: (() => void) | undefined;
  let liberar: (() => void) | undefined;
  const leitura =
    location.search === "?aguardar"
      ? new Promise<void>((resolve) => {
          liberar = resolve;
        })
      : undefined;
  let semNotas = false;
  let novo = false;
  const chamadas: string[] = [];
  const falhar = (codigo: string): never => {
    throw new FalhaDeDados(codigo, "Mensagem técnica de teste", "pedido-simulado");
  };
  async function receber(nome: keyof PortaDeCopia) {
    chamadas.push(nome);
    if (leitura && nome === "estado") await leitura;
    if (parar === nome) {
      parar = "";
      await new Promise<void>((resolve) => {
        continuar = resolve;
      });
    }
    if (motivo && (nome !== "estado" || motivo.startsWith("estado:"))) {
      const codigo = motivo.replace("estado:", "");
      motivo = "";
      falhar(codigo);
    }
    if (nome === cancelar) {
      cancelar = "";
      return false;
    }
    return true;
  }
  function historico() {
    estado.pasta = "Arquivo do cais";
    itens.length = 0;
    for (let i = 0; i < 4; i++)
      itens.push({
        id: crypto.randomUUID(),
        data: Date.UTC(2027, 0, 12 - i, 21, 15 + i * 3),
        bytes: 19450280 - i * 739203,
        notas: i !== 3,
      });
    estado.ultima = itens[0] ?? null;
  }
  Object.assign(window, {
    simuladorDaCopia: {
      chamadas,
      preparar(modo: string, valor: string) {
        switch (modo) {
          case "pausar":
            parar = valor;
            break;
          case "seguir":
            liberar?.();
            continuar?.();
            break;
          case "cancelar":
            cancelar = valor;
            break;
          case "falhar":
            motivo = valor;
            break;
          case "historico":
            historico();
            break;
          case "novo":
            semNotas = true;
            novo = true;
            break;
          case "retomar":
            estado.anterior = "Dados anteriores 12-01";
            break;
          case "ocupado":
            estado.emAndamento = valor === "sim";
            break;
          case "aviso":
            estado.erro = valor || null;
            break;
        }
      },
      digitar(certa: boolean) {
        const campo = document.querySelector<HTMLInputElement>("#entrada-recuperacao");
        if (!campo) throw new Error("Falta o campo da chave");
        campo.value = certa ? amostra.toLowerCase().replaceAll("-", " ") : "invalida";
      },
      visivel() {
        return document.querySelector("dialog code")?.textContent === amostra;
      },
      sigilo() {
        const dados = [
          document.body.textContent,
          document.documentElement.outerHTML,
          location.href,
          JSON.stringify(localStorage),
          JSON.stringify(sessionStorage),
          document.cookie,
        ]
          .join(" ")
          .toUpperCase()
          .replaceAll(" ", "-");
        return (
          !dados.includes(amostra) &&
          !dados.includes("MENSAGEM-TÉCNICA-DE-TESTE") &&
          !dados.includes("PEDIDO-SIMULADO")
        );
      },
    },
  });
  function conferirEntrada(valor: string) {
    if (valor.toUpperCase().replaceAll(" ", "-") !== amostra) falhar("chave_invalida");
  }
  return {
    async estado() {
      await receber("estado");
      return { ...estado };
    },
    async escolherPasta() {
      if (!(await receber("escolherPasta"))) return null;
      estado.pasta = estado.pasta ? "Maré" : "Arquivo do cais";
      estado.ultima = null;
      estado.erro = null;
      itens.length = 0;
      return { ...estado };
    },
    async copiarAgora() {
      try {
        await receber("copiarAgora");
      } catch (e) {
        if (e instanceof FalhaDeDados) estado.erro = e.codigo;
        throw e;
      }
      const nova = { id: crypto.randomUUID(), data: Date.now(), bytes: 20304081, notas: true };
      itens.unshift(nova);
      estado.ultima = nova;
      estado.erro = null;
      return nova;
    },
    async listar() {
      await receber("listar");
      return itens.slice();
    },
    async mostrarChave() {
      await receber("mostrarChave");
      return amostra;
    },
    async confirmarChave(chave) {
      await receber("confirmarChave");
      conferirEntrada(chave);
      estado.chaveConfirmada = true;
    },
    async conferir(chave) {
      token = "";
      if (!(await receber("conferir"))) return null;
      conferirEntrada(chave);
      token = `previa-${++serie}`;
      return {
        id: token,
        data: Date.UTC(2027, 0, 12, 21, 15),
        versao: 2,
        registros: 4612,
        tarefas: 128,
        fotos: 17,
        notas: semNotas ? 0 : 94,
        arquivos: semNotas ? 0 : 121,
        pastas: semNotas ? 0 : 6,
        temPastaDeNotas: !semNotas,
      };
    },
    async restaurar(id, confirmado) {
      if (!token || token !== id || confirmado !== true) falhar("confirmacao_invalida");
      token = "";
      if (!(await receber("restaurar"))) return null;
      return {
        anterior: novo ? null : "Dados anteriores 13-01",
        pastaNotas: semNotas ? null : "Notas recuperadas",
        reabrir: true,
      };
    },
  };
}
