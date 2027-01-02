/** Somente o roteiro em memória ativa estes cenários. Nenhum arquivo sai do navegador. */
import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";

export function comPanorama(porta: PortaDeDados): PortaDeDados {
  const opcoes = new URLSearchParams(location.search);
  const estado = opcoes.get("panorama");
  if (!estado) return porta;
  const id = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a41";
  const idDeFoto = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a43";
  let foto = estado === "fila" ? { image_id: idDeFoto, focus_x: 5000, focus_y: 5000 } : null;
  let escolha = "gravura_1";
  let versao = 1;
  let oculto = false;
  const fuso = "America/Sao_Paulo";
  const hoje = "2026-03-18";
  const modelo = {
    version: 1,
    arquivado: false,
    capa_id: null,
    capa_pendente_id: null,
    proxima: null,
  };
  const projetos = ["Pomar comunitário", "Oficina de cerâmica", "Mapa das nascentes"].map(
    (nome, i) => ({
      ...modelo,
      id: id.slice(0, -1) + i,
      nome,
      folhas: ["Escolher materiais", "Rever o desenho", "Agendar a visita"]
        .slice(0, 3 - i)
        .map((title, j) => ({ id: id.slice(0, -2) + i + j, title })),
      progresso: { concluidas: 2 + i, contam: 5, canceladas: 0, porcentagem: 40 + i * 20 },
    }),
  );
  return {
    ...porta,
    async consultar(nome, params) {
      if (nome === "capaDoPainel")
        return {
          id,
          version: versao,
          choice: escolha,
          photo: foto,
          photo_available: estado !== "desligado",
          cover:
            escolha === "foto_propria" ? foto : { image_id: null, focus_x: 5000, focus_y: 5000 },
        };
      if (nome === "projetos") return { hoje, entregas: [], projetos };
      if (nome === "leituraAtual") {
        if (estado === "lento") return new Promise<never>(() => {});
        if (estado === "erro" || estado === "permissao")
          throw new FalhaDeDados(
            estado === "erro" ? "servico_indisponivel" : "sem_permissao",
            "Leitura de teste indisponível.",
          );
        return {
          fuso,
          livro: {
            id,
            version: 1,
            title: "O jardim dos ventos",
            author: "Eva Nunes",
            edition: null,
            page_count: 320,
            progresso: { pagina: 128, percentual: 40, minutos: 80, lido: false },
          },
        };
      }
      const comum = { hoje, fuso, oculto, versaoDaPreferencia: oculto ? 2 : 1 };
      if (nome === "contasDoPainel")
        return {
          ...comum,
          temContasBancarias: true,
          saldo: 345678,
          faltam: 0,
          linhas: [
            {
              id,
              version: 1,
              nome: "Oficina",
              valor: 12345,
              vencimento: hoje,
              horaDoAviso: null,
              pagaEm: null,
            },
            {
              id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a58",
              version: 1,
              nome: "Materiais",
              valor: 5600,
              vencimento: "2026-03-20",
              horaDoAviso: null,
              pagaEm: null,
            },
          ],
        };
      if (nome === "orcamentoDoMes")
        return {
          ...comum,
          mes: "2026-03",
          orcamento: {
            registro: { id, version: 1 },
            limites: {},
            anterior: {},
            limite: 100000,
            gasto: 37000,
            porcentagem: 37,
            linhas: [],
          },
        };
      return porta.consultar(nome, params);
    },
    async enviar(op) {
      let conflito = false;
      switch (op.command) {
        case "mudarValoresOcultos":
          oculto = op.changes.hidden?.next === true;
          break;
        case "escolherCapaDoPainel":
          conflito = estado === "conflito" && versao === 1;
          escolha = conflito ? "sem_imagem" : String(op.changes.choice?.next);
          versao++;
          break;
        case "alterarCapaDoPainel":
          foto = op.changes.cover?.next as NonNullable<typeof foto>;
          escolha = "foto_propria";
          versao++;
          break;
        case "apagarFotoDaCapa":
          if (escolha === "foto_propria") escolha = "gravura_1";
          foto = null;
          versao++;
          break;
        default:
          return porta.enviar(op);
      }
      if (
        estado === "fila" &&
        (op.command === "escolherCapaDoPainel" || op.command === "apagarFotoDaCapa")
      )
        throw new FalhaGuardadaNaFila(op.entity_id);
      return {
        operation_id: op.operation_id,
        entity_id: op.entity_id,
        result: conflito ? "conflict" : "applied",
        version: versao,
        code: null,
        message: null,
      };
    },
  };
}
