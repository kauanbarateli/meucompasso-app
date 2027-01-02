"use client";

/** O sino com a Central, o aviso da tarefa, os Ajustes e a prévia da troca de fuso. */
import { FalhaDeDados } from "@app/cliente/dados";
import {
  useCliente,
  useConsulta,
  useDepoisDeEnviar,
  useJanelaAberta,
} from "@app/cliente/interface";
import {
  Bloco,
  Botao,
  CampoEscolha,
  Esqueleto,
  Icone,
  Selecao,
  TelaEstado,
  useCliqueAntesDaCarga,
} from "@app/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { respostaCentral, respostaPreferencias, respostaPrevia } from "./contrato.ts";
import { ANTECEDENCIAS_DE_COMPROMISSO, type AntecedenciaDeCompromisso } from "./dominio.ts";
import { Central, type EnderecoDoItem } from "./lib/central.tsx";
import { useEnvio } from "./lib/envio.ts";
import { AvisoNaTarefa } from "./lib/na-tarefa.tsx";
import { SEM_INTERNET, semInternet } from "./lib/sem-internet.ts";
import { quando, tituloDoAviso } from "./lib/textos.ts";
import "./lib/avisos.css";

export type { EnderecoDoItem } from "./lib/central.tsx";
export { Central };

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

/** A fila marca e toca o aviso logo depois da resposta: a leitura espera um pouco por ela. */
const FOLGA_DA_FILA_MS = 3_000;
const CONFERIR_O_RELOGIO_EM_MS = 60_000;

/** Com a tela parada não há consulta: ela fica marcada para a hora do próximo aviso. */
function useLerNaHora(proximo: number | null, revalidar: () => Promise<void>) {
  const { relogio } = useCliente();
  useEffect(() => {
    if (proximo === null) return;
    let temporizador: ReturnType<typeof setTimeout>;
    // O temporizador não conta o tempo de repouso: confere o relógio sem perguntar ao serviço.
    const conferir = () => {
      const falta = proximo + FOLGA_DA_FILA_MS - Date.parse(relogio.agora());
      if (falta <= 0) void revalidar();
      temporizador = setTimeout(
        conferir,
        falta <= 0 ? CONFERIR_O_RELOGIO_EM_MS : Math.min(falta, CONFERIR_O_RELOGIO_EM_MS),
      );
    };
    conferir();
    return () => clearTimeout(temporizador);
  }, [proximo, relogio, revalidar]);

  // Um comando pode marcar ou tirar um aviso, e a hora do próximo muda.
  const depois = useRef<ReturnType<typeof setTimeout>>(undefined);
  useDepoisDeEnviar(
    useCallback(() => {
      clearTimeout(depois.current);
      depois.current = setTimeout(() => void revalidar(), FOLGA_DA_FILA_MS);
    }, [revalidar]),
  );
  useEffect(() => () => clearTimeout(depois.current), []);
}

export function SinoDeAvisos({ enderecoDoItem }: { enderecoDoItem: EnderecoDoItem }) {
  // A virada do dia não muda a contagem: a Central relê ao abrir.
  const consulta = useConsulta("centralDeAvisos", { validar: lerCentral, mudaComDia: false });
  const { revalidar } = consulta;
  const central = useJanelaAberta<HTMLElement>();
  const sino = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(sino, "avisos");
  const horas = (consulta.dados?.proximos ?? []).map(({ devido }) => Date.parse(devido));
  useLerNaHora(horas.length ? Math.min(...horas) : null, revalidar);
  const naoVistos = semPermissao(consulta.erro) ? 0 : (consulta.dados?.naoVistos ?? 0);
  return (
    <>
      <Botao
        ref={sino}
        {...antesDaCarga}
        variante="texto"
        className="botao-icone avisos-sino"
        aria-label={
          naoVistos
            ? `Avisos, ${naoVistos} ${naoVistos === 1 ? "não visto" : "não vistos"}`
            : "Avisos"
        }
        onClick={(evento) => {
          if (document.querySelector("dialog[open]")) return;
          void revalidar();
          central.abrir(evento.currentTarget);
        }}
      >
        <Icone nome="sino" />
        {naoVistos > 0 && (
          <span aria-hidden="true" className="avisos-numero">
            {naoVistos > 99 ? "99+" : naoVistos}
          </span>
        )}
      </Botao>
      {central.montar((acionador, fechar) => (
        <Central
          acionador={acionador}
          consulta={{ ...consulta, semPermissao: semPermissao(consulta.erro) }}
          enderecoDoItem={enderecoDoItem}
          aoFechar={fechar}
        />
      ))}
    </>
  );
}

/** Desligar um tipo cancela os próximos dele e mantém o histórico. */
export function AjustesDeAvisos({ local = false }: { local?: boolean } = {}) {
  const { ids, relogio } = useCliente();
  const { dados, erro, tentarDeNovo, revalidar } = useConsulta("preferenciasDeAvisos", {
    validar: lerPreferencias,
  });
  const { enviar, enviando, falha } = useEnvio();
  // Um por tipo enquanto a seção está aberta: repetir depois de uma resposta perdida não cria outra.
  const novas = useRef(new Map<string, ReturnType<typeof ids.novo>>());
  const idDaNova = (tipo: string) => {
    const id = novas.current.get(tipo) ?? ids.novo();
    novas.current.set(tipo, id);
    return id;
  };

  // A tela mostra a escolha na hora, e não a última leitura; recusada, volta ao que valia.
  const [escolhas, setEscolhas] = useState<Record<string, boolean | string>>({});
  async function gravar(
    chaveDaEscolha: string,
    escolha: boolean | string,
    comando: Parameters<typeof enviar>[0],
  ) {
    setEscolhas((atuais) => ({ ...atuais, [chaveDaEscolha]: escolha }));
    if (await enviar(comando)) await revalidar();
    setEscolhas(({ [chaveDaEscolha]: _, ...demais }) => demais);
  }

  async function mudar(tipo: NonNullable<typeof dados>["tipos"][number], ligado: boolean) {
    await gravar(
      tipo.tipo,
      ligado,
      tipo.id && tipo.version
        ? {
            command: "editarPreferenciaDeAviso",
            entity_id: tipo.id,
            observed_version: tipo.version,
            changes: { enabled: { seen: tipo.ligado, next: ligado } },
          }
        : {
            command: "criarPreferenciaDeAviso",
            entity_id: idDaNova(tipo.tipo),
            observed_version: null,
            changes: { item_type: { next: tipo.tipo }, enabled: { next: ligado } },
          },
    );
  }

  /** Desligado ou uma antecedência: uma escolha só, gravada nos dois campos. */
  async function mudarCompromisso(tipo: NonNullable<typeof dados>["tipos"][number], valor: string) {
    const ligado = valor !== "desligado";
    const antecedencia = ligado
      ? (valor as AntecedenciaDeCompromisso)
      : (tipo.antecedencia as AntecedenciaDeCompromisso);
    await gravar(
      tipo.tipo,
      valor,
      tipo.id && tipo.version
        ? {
            command: "editarPreferenciaDeAviso",
            entity_id: tipo.id,
            observed_version: tipo.version,
            changes: {
              enabled: { seen: tipo.ligado, next: ligado },
              ...(ligado && { lead: { next: antecedencia } }),
            },
          }
        : {
            command: "criarPreferenciaDeAviso",
            entity_id: idDaNova(tipo.tipo),
            observed_version: null,
            changes: {
              item_type: { next: tipo.tipo },
              enabled: { next: ligado },
              lead: { next: antecedencia },
            },
          },
    );
  }

  async function mudarEmail(tipo: NonNullable<typeof dados>["tipos"][number], ligado: boolean) {
    await gravar(
      `${tipo.tipo}:email`,
      ligado,
      tipo.id && tipo.version
        ? {
            command: "editarPreferenciaDeAviso",
            entity_id: tipo.id,
            observed_version: tipo.version,
            changes: { email_enabled: { seen: tipo.emailLigado, next: ligado } },
          }
        : {
            command: "criarPreferenciaDeAviso",
            entity_id: idDaNova(tipo.tipo),
            observed_version: null,
            changes: {
              item_type: { next: tipo.tipo },
              enabled: { next: tipo.ligado },
              email_enabled: { next: ligado },
            },
          },
    );
  }

  if (!dados && erro) {
    return (
      <TelaEstado
        titulo="Avisos"
        descricao={
          semPermissao(erro)
            ? "Você não tem permissão para ver os avisos."
            : semInternet(erro)
              ? SEM_INTERNET
              : "Não foi possível carregar os avisos."
        }
        icone={semInternet(erro) ? "offline" : "erro"}
      >
        <Botao variante="contorno" onClick={tentarDeNovo}>
          Tentar de novo
        </Botao>
      </TelaEstado>
    );
  }
  return (
    <Bloco titulo="Avisos" icone="sino" className="avisos-ajustes">
      {dados ? (
        <>
          {dados.tipos
            .filter((tipo) => tipo.antecedencia)
            .map((tipo) => (
              <div key={tipo.tipo}>
                <CampoEscolha
                  id="avisos-antes-do-compromisso"
                  rotulo="Aviso antes de compromisso"
                  value={String(
                    escolhas[tipo.tipo] ?? (tipo.ligado ? tipo.antecedencia : "desligado"),
                  )}
                  disabled={enviando}
                  onChange={(evento) => void mudarCompromisso(tipo, evento.currentTarget.value)}
                >
                  <option value="desligado">Desligado</option>
                  {ANTECEDENCIAS_DE_COMPROMISSO.map((valor) => (
                    <option key={valor} value={valor}>
                      {valor.split("_")[0]} minutos antes
                    </option>
                  ))}
                </CampoEscolha>
                {tipo.atualizadoEm && (
                  <p>
                    Contas conectadas atualizadas:{" "}
                    {quando(tipo.atualizadoEm, dados.fuso, relogio.agora())}. Mudança feita depois
                    disso pode não entrar a tempo.
                  </p>
                )}
              </div>
            ))}
          {dados.tipos
            .filter((tipo) => !tipo.antecedencia)
            .map((tipo) => (
              <Selecao
                key={tipo.tipo}
                rotulo={`Avisos de ${tipo.rotulo.toLowerCase()}`}
                checked={Boolean(escolhas[tipo.tipo] ?? tipo.ligado)}
                disabled={enviando}
                onChange={(evento) => void mudar(tipo, evento.currentTarget.checked)}
              />
            ))}
          {dados.tipos
            .filter((tipo) => !local && tipo.tipo === "contaapagar")
            .map((tipo) =>
              dados.emailDisponivel ? (
                <Selecao
                  key="email-contaapagar"
                  rotulo="Receber avisos de contas a pagar por e-mail"
                  checked={Boolean(escolhas[`${tipo.tipo}:email`] ?? tipo.emailLigado)}
                  disabled={enviando}
                  onChange={(evento) => void mudarEmail(tipo, evento.currentTarget.checked)}
                />
              ) : (
                // A escolha já gravada fica como está: só não há onde mudá-la.
                <p key="email-contaapagar">O envio de e-mail ainda não está disponível.</p>
              ),
            )}
          {!local && dados.emailDisponivel && !dados.emailConfirmado && (
            <p>Confirme seu e-mail para receber avisos por ele.</p>
          )}
          <p>Desligar cancela os próximos avisos e mantém o histórico.</p>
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
          {tituloDoAviso(titulo)}: {quando(antes, atual, agora)} passa a{" "}
          {quando(depois, novo, agora)}
        </li>
      ))}
    </ul>
  );
}

/** Para o registro de ações da folha da tarefa. */
export { AvisoNoEvento } from "./lib/no-evento.tsx";
export const avisoDaTarefa = { id: "aviso", Acao: AvisoNaTarefa };
