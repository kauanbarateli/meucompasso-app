"use client";

/**
 * As áreas que a pessoa tirou do menu ou desativou (MC04-03, ADR 0095): quem monta o aplicativo
 * lê daqui o que mostrar, e a seção dos Ajustes muda. Ocultar e desativar não se confundem.
 */
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import {
  Bloco,
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
  TelaEstado,
} from "@app/ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import "./areas.css";

export interface Area {
  modulo: string;
  nome: string;
  id: string | null;
  version: number | null;
  oculto: boolean;
  desativado: boolean;
  desativavel: boolean;
  motivo: string | null;
  para: { conexoes: string[]; avisos: string[]; trabalhos: string[] } | null;
  antes: string | null;
}

interface Areas {
  modulos: Area[];
}

export const CONSULTA_DAS_AREAS = "escolhasDeModulos";

/** Sem resposta, nada some: o menu e o Painel ficam como se a pessoa não tivesse escolhido. */
export function useAreas({ relerAoMontar = true } = {}) {
  const { dados, erro } = useConsulta<Areas>(CONSULTA_DAS_AREAS, {
    mudaComDia: false,
    relerAoMontar,
  });
  const modulos = dados?.modulos;
  const semLista = !modulos && Boolean(erro);
  return useMemo(() => {
    const desativadas = new Set(modulos?.filter((a) => a.desativado).map((a) => a.modulo));
    const foraDoMenu = new Set([
      ...desativadas,
      ...(modulos?.filter((a) => a.oculto).map((a) => a.modulo) ?? []),
    ]);
    /**
     * Se a área existe e está ligada nesta conta. Sem a lista, `undefined`; se ela falhou, vale
     * como ligada, e quem pergunta por conta própria ouve a recusa do serviço.
     */
    const ligada = (modulo: string) =>
      modulos ? modulos.some((a) => a.modulo === modulo && !a.desativado) : semLista || undefined;
    return { desativadas, foraDoMenu, ligada };
  }, [modulos, semLista]);
}

/** O que só faz sentido com a área ligada, como o botão de capturar. */
export function SeAtiva({ modulo, children }: { modulo: string; children?: ReactNode }) {
  return useAreas().desativadas.has(modulo) ? null : children;
}

/** As áreas que têm item no menu desta casca: só elas podem ser ocultadas. */
export const AreasDoMenu = createContext<ReadonlySet<string>>(new Set());

function useGravacao() {
  const { dados: porta, ids, relogio } = useCliente();
  const anterior = useRef<{ conteudo: string; operacao: Operacao } | null>(null);
  const noAr = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);

  /** Sem resposta, o mesmo pedido sai de novo como a mesma operação. */
  async function enviar(comando: Parameters<typeof criarOperacao>[0]): Promise<boolean> {
    if (noAr.current) return false;
    noAr.current = true;
    setEnviando(true);
    setFalha(null);
    const conteudo = JSON.stringify(comando);
    const operacao =
      anterior.current?.conteudo === conteudo
        ? anterior.current.operacao
        : criarOperacao(comando, { ids, relogio });
    anterior.current = { conteudo, operacao };
    try {
      const recibo = await porta.enviar(operacao);
      anterior.current = null;
      if (recibo.result === "applied") return true;
      setFalha(recibo.message ?? "Isto mudou em outro lugar. Confira e tente de novo.");
    } catch (erro) {
      setFalha(
        erro instanceof FalhaDeDados ? erro.message : "Não foi possível salvar. Tente de novo.",
      );
    } finally {
      noAr.current = false;
      setEnviando(false);
    }
    return false;
  }
  return { enviar, enviando, falha, ids };
}

function Confirmacao({
  area,
  ocupada,
  aoCancelar,
  aoConfirmar,
}: {
  area: Area;
  ocupada: boolean;
  aoCancelar: () => void;
  aoConfirmar: () => void;
}) {
  const nome = useId();
  const dialogo = useRef<HTMLDialogElement>(null);
  const cancelar = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
  }, []);
  const grupos = [
    { titulo: "Conexões que param", itens: area.para?.conexoes ?? [] },
    { titulo: "Avisos que param", itens: area.para?.avisos ?? [] },
    { titulo: "Trabalhos que param", itens: area.para?.trabalhos ?? [] },
  ].filter((grupo) => grupo.itens.length);
  return (
    <Dialogo
      ref={dialogo}
      aria-labelledby={nome}
      className="areas-confirmacao"
      focoInicialRef={cancelar}
      onCancel={(evento) => {
        evento.preventDefault();
        aoCancelar();
      }}
    >
      <DialogoCabecalho>
        <h2 id={nome}>Desativar {area.nome}?</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        {area.antes && <p>{area.antes}</p>}
        <p>
          Os comandos e os blocos desta área param. O que chegar de outro aparelho fica guardado até
          você reativar.
        </p>
        {grupos.map((grupo) => (
          <div key={grupo.titulo}>
            <h3>{grupo.titulo}</h3>
            <ul>
              {grupo.itens.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
        <p>Nada é apagado. Você continua podendo ler e baixar os seus dados.</p>
      </DialogoCorpo>
      <DialogoRodape>
        <Botao ref={cancelar} variante="contorno" onClick={aoCancelar}>
          Cancelar
        </Botao>
        <Botao carregando={ocupada} onClick={aoConfirmar}>
          Desativar
        </Botao>
      </DialogoRodape>
    </Dialogo>
  );
}

export function AjustesDeAreas() {
  const { dados, erro, tentarDeNovo, revalidar } = useConsulta<Areas>(CONSULTA_DAS_AREAS, {
    mudaComDia: false,
  });
  const noMenu = useContext(AreasDoMenu);
  const { enviar, enviando, falha, ids } = useGravacao();
  // Uma por área enquanto a seção está aberta: repetir depois de resposta perdida não cria outra.
  const novas = useRef(new Map<string, ReturnType<typeof ids.novo>>());
  const [confirmando, setConfirmando] = useState<Area | null>(null);

  async function mudar(area: Area, campo: "oculto" | "desativado", valor: boolean) {
    const nome = campo === "oculto" ? "hidden" : "disabled";
    let id = novas.current.get(area.modulo);
    if (!area.id && !id) {
      id = ids.novo();
      novas.current.set(area.modulo, id);
    }
    const feito = await enviar(
      area.id && area.version
        ? {
            command: "mudarEscolhaDeModulo",
            entity_id: area.id as ReturnType<typeof ids.novo>,
            observed_version: area.version,
            changes: { [nome]: { seen: area[campo], next: valor } },
          }
        : {
            command: "criarEscolhaDeModulo",
            entity_id: id as ReturnType<typeof ids.novo>,
            observed_version: null,
            changes: {
              module: { next: area.modulo },
              hidden: { next: campo === "oculto" && valor },
              disabled: { next: campo === "desativado" && valor },
            },
          },
    );
    setConfirmando(null);
    if (feito) await revalidar();
  }

  if (!dados && erro) {
    const codigo = erro instanceof FalhaDeDados ? erro.codigo : null;
    return (
      <TelaEstado
        titulo="Áreas"
        descricao={
          codigo === "sem_permissao"
            ? "Você não tem permissão para mudar as áreas."
            : codigo === "sem_resposta"
              ? "As áreas precisam de internet."
              : "Não foi possível carregar as áreas."
        }
        icone={codigo === "sem_resposta" ? "offline" : "erro"}
      >
        <Botao variante="contorno" onClick={tentarDeNovo}>
          Tentar de novo
        </Botao>
      </TelaEstado>
    );
  }
  return (
    <Bloco titulo="Áreas" icone="lista">
      {!dados ? (
        <Esqueleto rotulo="Carregando áreas…" />
      ) : !dados.modulos.length ? (
        <p>Nenhuma área para ajustar.</p>
      ) : (
        <>
          <p className="areas-explicacao">
            Ocultar só remove a área do menu. Desativar interrompe os comandos, avisos, conexões e
            tarefas em segundo plano da área.
          </p>
          <ul className="areas">
            {dados.modulos.map((area) => (
              <li key={area.modulo} className="areas-linha">
                <div className="areas-nome">
                  <strong>{area.nome}</strong>
                  {area.desativado && <span>Desativada</span>}
                  {!area.desativado && area.oculto && <span>Fora do menu</span>}
                  {!area.desativavel && <span>{area.motivo}</span>}
                </div>
                <div className="areas-acoes">
                  {noMenu.has(area.modulo) && area.modulo !== "painel" && !area.desativado && (
                    <Botao
                      variante="texto"
                      disabled={enviando}
                      aria-label={`${area.oculto ? "Mostrar no menu" : "Ocultar do menu"}: ${area.nome}`}
                      onClick={() => void mudar(area, "oculto", !area.oculto)}
                    >
                      {area.oculto ? "Mostrar no menu" : "Ocultar do menu"}
                    </Botao>
                  )}
                  {area.desativavel && (
                    <Botao
                      variante="contorno"
                      disabled={enviando}
                      aria-label={`${area.desativado ? "Reativar" : "Desativar"}: ${area.nome}`}
                      onClick={() =>
                        area.desativado
                          ? void mudar(area, "desativado", false)
                          : setConfirmando(area)
                      }
                    >
                      {area.desativado ? "Reativar" : "Desativar"}
                    </Botao>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {falha && (
        <p role="alert" className="areas-falha">
          <Icone nome="aviso" tamanho={20} />
          <span>{falha}</span>
        </p>
      )}
      {confirmando && (
        <Confirmacao
          area={confirmando}
          ocupada={enviando}
          aoCancelar={() => setConfirmando(null)}
          aoConfirmar={() => void mudar(confirmando, "desativado", true)}
        />
      )}
    </Bloco>
  );
}
