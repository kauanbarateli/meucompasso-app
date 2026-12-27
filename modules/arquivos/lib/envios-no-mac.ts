import { FalhaDeDados } from "@app/cliente/dados";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Envio } from "./envios.ts";

export interface PortaNativaDeArquivos {
  modo: "mac";
  escolher(varios: boolean): Promise<{ id: string; name: string }[]>;
  iniciar(
    pedido:
      | { selection_id: string; parent_id: string | null; object_id?: string }
      | { transfer_id: string; name?: string },
  ): Promise<string>;
  estado(id: string): Promise<{
    stage:
      | "aguardando"
      | "copiando"
      | "enviando"
      | "finalizando"
      | "concluida"
      | "falhou"
      | "cancelada";
    total: number;
    bytes: number;
    object_id?: string;
    error?: { code: string; message: string };
  }>;
  cancelar(id: string): Promise<void>;
  abrir(id: string): Promise<void>;
}

export function useEnviosNoMac(porta: PortaNativaDeArquivos | null, reler: () => void) {
  const [envios, definir] = useState<Envio[]>([]);
  const consultas = useRef(new Set<string>());
  const relerAtual = useRef(reler);
  relerAtual.current = reler;

  const atualizar = useCallback(
    (chave: string, mudanca: Partial<Envio>, retirar?: "mensagem" | "falha") => {
      definir((anteriores) =>
        anteriores.map((linha) => {
          if (linha.chave !== chave) return linha;
          const atualizada = { ...linha, ...mudanca };
          if (retirar) delete atualizada[retirar];
          return atualizada;
        }),
      );
    },
    [],
  );

  useEffect(() => {
    if (!porta) return;
    let parou = false;
    let consultando = false;
    const intervalo = globalThis.setInterval(async () => {
      const chave = consultas.current.values().next().value;
      if (!chave || consultando) return;
      consultando = true;
      consultas.current.delete(chave);
      consultas.current.add(chave);
      try {
        const estado = await porta.estado(chave);
        if (parou || !consultas.current.has(chave)) return;
        if (estado.stage === "concluida") {
          consultas.current.delete(chave);
          definir((anteriores) => anteriores.filter((linha) => linha.chave !== chave));
          relerAtual.current();
        } else if (estado.stage === "falhou") {
          consultas.current.delete(chave);
          atualizar(chave, {
            falha: estado.error?.message ?? "Não foi possível concluir o envio.",
            nomeRepetido: estado.error?.code === "nome_repetido",
            podeTentarDeNovo: [
              "sem_resposta",
              "sem_internet",
              "envio_vencido",
              "em_andamento",
              "limite_envios",
              "versao_preterida",
              "espaco_insuficiente",
              "copia_sem_resposta",
              "indisponivel",
            ].includes(estado.error?.code ?? ""),
            ...(estado.object_id !== undefined && { item: estado.object_id }),
          });
          if (estado.object_id) relerAtual.current();
        } else {
          const aguarda = estado.stage === "aguardando";
          atualizar(
            chave,
            {
              progresso: estado.total ? Math.floor((estado.bytes / estado.total) * 100) : 0,
              ...(aguarda && {
                mensagem: "Aguardando vaga de cópia. O disco pode demorar a responder.",
              }),
              ...(estado.object_id !== undefined && { item: estado.object_id }),
            },
            aguarda ? undefined : "mensagem",
          );
        }
      } catch (erro) {
        if (!parou && erro instanceof FalhaDeDados && erro.codigo !== "aguarde") {
          consultas.current.delete(chave);
          atualizar(chave, { falha: erro.message });
        }
      } finally {
        consultando = false;
      }
    }, 300);
    return () => {
      parou = true;
      globalThis.clearInterval(intervalo);
    };
  }, [porta, atualizar]);

  return {
    envios,
    async escolher(pasta: string | null, item?: string) {
      if (!porta) return;
      const arquivos = await porta.escolher(!item);
      for (const arquivo of arquivos) {
        const chave = await porta.iniciar({
          selection_id: arquivo.id,
          parent_id: pasta,
          ...(item && { object_id: item }),
        });
        definir((anteriores) => [
          { chave, nome: arquivo.name, pasta, progresso: 0, ...(item !== undefined && { item }) },
          ...anteriores,
        ]);
        consultas.current.add(chave);
      }
    },
    async tentarDeNovo(chave: string, nome?: string) {
      if (!porta) return;
      try {
        await porta.iniciar({ transfer_id: chave, ...(nome && { name: nome }) });
        atualizar(
          chave,
          {
            ...(nome && { nome }),
            nomeRepetido: false,
            progresso: 0,
          },
          "falha",
        );
        consultas.current.add(chave);
      } catch (erro) {
        atualizar(chave, {
          falha: erro instanceof Error ? erro.message : "Não foi possível retomar.",
        });
      }
    },
    async cancelar(chave: string) {
      if (!porta) return;
      consultas.current.delete(chave);
      try {
        await porta.cancelar(chave);
        definir((anteriores) => anteriores.filter((linha) => linha.chave !== chave));
        relerAtual.current();
      } catch (erro) {
        atualizar(chave, {
          falha: erro instanceof Error ? erro.message : "Não foi possível cancelar.",
        });
      }
    },
  };
}

export const ContextoDeEnviosNoMac = createContext<ReturnType<typeof useEnviosNoMac> | null>(null);

export function useEnviosNativosCompartilhados() {
  return useContext(ContextoDeEnviosNoMac);
}
