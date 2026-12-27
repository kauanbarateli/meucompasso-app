"use client";

/** O sino com a Central, o aviso da tarefa, os Ajustes e a prévia da troca de fuso. */
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone, Selecao, TelaEstado } from "@app/ui";
import { useEffect, useState } from "react";
import { respostaCentral, respostaPreferencias, respostaPrevia } from "./contrato.ts";
import { Central, type EnderecoDoItem } from "./lib/central.tsx";
import { useEnvio } from "./lib/envio.ts";
import { AvisoNaTarefa } from "./lib/na-tarefa.tsx";
import { quando, SEM_TITULO } from "./lib/textos.ts";
import "./lib/avisos.css";

export type { EnderecoDoItem } from "./lib/central.tsx";

function validar<Saida>(
  formato: { safeParse(valor: unknown): { success: boolean; data?: Saida } },
  mensagem: string,
) {
  return (valor: unknown): Saida => {
    const lido = formato.safeParse(valor);
    if (!lido.success) throw new FalhaDeDados("formato_invalido", mensagem);
    return lido.data as Saida;
  };
}
const lerCentral = validar(respostaCentral, "Não foi possível ler os avisos.");
const lerPreferencias = validar(respostaPreferencias, "Não foi possível ler os avisos.");

const semPermissao = (erro: unknown) =>
  erro instanceof FalhaDeDados && erro.codigo === "sem_permissao";

export function SinoDeAvisos({ enderecoDoItem }: { enderecoDoItem: EnderecoDoItem }) {
  const consulta = useConsulta("centralDeAvisos", { validar: lerCentral });
  const { revalidar } = consulta;
  const [aberta, setAberta] = useState<HTMLElement | null>(null);
  // A hora de um aviso chega com a tela parada: a contagem se confere a cada minuto.
  useEffect(() => {
    const relogio = setInterval(() => void revalidar(), 60_000);
    return () => clearInterval(relogio);
  }, [revalidar]);
  const naoVistos = consulta.dados?.naoVistos ?? 0;
  return (
    <>
      <Botao
        variante="texto"
        className="botao-icone avisos-sino"
        aria-label={
          naoVistos
            ? `Avisos, ${naoVistos} ${naoVistos === 1 ? "não visto" : "não vistos"}`
            : "Avisos"
        }
        onClick={(evento) => {
          void revalidar();
          setAberta(evento.currentTarget);
        }}
      >
        <Icone nome="sino" />
        {naoVistos > 0 && (
          <span aria-hidden="true" className="avisos-numero">
            {naoVistos > 99 ? "99+" : naoVistos}
          </span>
        )}
      </Botao>
      {aberta && (
        <Central
          acionador={aberta}
          consulta={{ ...consulta, semPermissao: semPermissao(consulta.erro) }}
          enderecoDoItem={enderecoDoItem}
          aoFechar={() => setAberta(null)}
        />
      )}
    </>
  );
}

/** Desligar um tipo cancela os próximos dele e mantém o histórico. */
export function AjustesDeAvisos() {
  const { ids } = useCliente();
  const { dados, erro, tentarDeNovo, revalidar } = useConsulta("preferenciasDeAvisos", {
    validar: lerPreferencias,
  });
  const { enviar, enviando, falha } = useEnvio();

  async function mudar(tipo: NonNullable<typeof dados>["tipos"][number], ligado: boolean) {
    const feito = await enviar(
      tipo.id && tipo.version
        ? {
            command: "editarPreferenciaDeAviso",
            entity_id: tipo.id,
            observed_version: tipo.version,
            changes: { enabled: { seen: tipo.ligado, next: ligado } },
          }
        : {
            command: "criarPreferenciaDeAviso",
            entity_id: ids.novo(),
            observed_version: null,
            changes: { item_type: { next: tipo.tipo }, enabled: { next: ligado } },
          },
    );
    if (feito) await revalidar();
  }

  if (!dados && erro) {
    return (
      <TelaEstado
        titulo="Avisos"
        descricao={
          semPermissao(erro)
            ? "Você não tem permissão para ver os avisos."
            : "Não foi possível carregar os avisos."
        }
        icone="erro"
      >
        <Botao variante="contorno" onClick={tentarDeNovo}>
          Tentar de novo
        </Botao>
      </TelaEstado>
    );
  }
  return (
    <Bloco titulo="Avisos" icone="sino">
      {dados ? (
        <>
          {dados.tipos.map((tipo) => (
            <Selecao
              key={tipo.tipo}
              rotulo={`Avisos de ${tipo.rotulo.toLowerCase()}`}
              checked={tipo.ligado}
              disabled={enviando}
              onChange={(evento) => void mudar(tipo, evento.currentTarget.checked)}
            />
          ))}
          <p>Desligar cancela os próximos avisos do tipo e mantém o histórico.</p>
        </>
      ) : (
        <Esqueleto rotulo="Carregando…" />
      )}
      {falha && (
        <p role="alert" className="erro">
          {falha}
        </p>
      )}
    </Bloco>
  );
}

/** Na troca de fuso, os próximos avisos com o instante de agora e o de depois. */
export function PreviaDosAvisos({ novo, atual }: { novo: string; atual: string }) {
  const { dados: porta, relogio } = useCliente();
  const [linhas, setLinhas] = useState<{ titulo: string | null; antes: string; depois: string }[]>(
    [],
  );
  useEffect(() => {
    let vale = true;
    porta
      .consultar("previaDosAvisos", { fuso: novo })
      .then((valor) => {
        if (vale) setLinhas(respostaPrevia.parse(valor).avisos.slice(0, 5));
      })
      // A prévia é um acréscimo: sem ela, a troca de fuso segue.
      .catch(() => {
        if (vale) setLinhas([]);
      });
    return () => {
      vale = false;
    };
  }, [porta, novo]);
  if (!linhas.length) return null;
  const agora = relogio.agora();
  return (
    <ul aria-label="Próximos avisos, antes e depois da troca">
      {linhas.map(({ titulo, antes, depois }) => (
        <li key={`${titulo}${antes}`}>
          {titulo ?? SEM_TITULO}: {quando(antes, atual, agora)} passa a{" "}
          {quando(depois, novo, agora)}
        </li>
      ))}
    </ul>
  );
}

/** Para o registro de ações da folha da tarefa. */
export const avisoDaTarefa = { id: "aviso", Acao: AvisoNaTarefa };
