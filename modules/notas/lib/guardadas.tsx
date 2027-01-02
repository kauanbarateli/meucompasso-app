/** As que saíram da lista: arquivadas, que abrem como as outras, e Excluídas, por 30 dias. */
import { useCliente, useConsulta, useRevalidar } from "@app/cliente/interface";
import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape, Esqueleto } from "@app/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type NotaNaLista, respostaExcluidas, respostaNotas, respostaSobras } from "../contrato.ts";
import { escolherVersao, restaurarNota, useComando } from "./comandos.ts";
import { quando, tituloNaLista } from "./textos.ts";

/** `marca` muda quando a lista comum muda: é quando vale ler de novo. */
export function Arquivadas({
  marca,
  cartao,
}: {
  marca: unknown;
  cartao: (nota: NotaNaLista) => ReactNode;
}) {
  const { dados: porta } = useCliente();
  const [notas, setNotas] = useState<NotaNaLista[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a marca é o aviso de releitura.
  useEffect(() => {
    let vigente = true;
    void porta
      .consultar("notas", { archived: "true" })
      .then((valor) => {
        if (!vigente) return;
        setNotas(respostaNotas.parse(valor).items);
        setFalhou(false);
      })
      .catch(() => vigente && setFalhou(true));
    return () => {
      vigente = false;
    };
  }, [porta, marca]);

  if (falhou) return <p role="alert">Não foi possível ler as arquivadas.</p>;
  if (!notas) return <Esqueleto rotulo="Carregando arquivadas" />;
  if (!notas.length) return <p>Nenhuma nota arquivada.</p>;
  return (
    <ul className="notas-cartoes" aria-label="Notas arquivadas">
      {notas.map(cartao)}
    </ul>
  );
}

export function Excluidas({
  local = false,
  agora,
  fuso,
  aoRestaurar,
}: {
  agora: () => string;
  fuso: string | undefined;
  local?: boolean;
  aoRestaurar: (aviso: string) => void;
}) {
  const revalidar = useRevalidar();
  const { dados, erro, tentarDeNovo } = useConsulta("notasExcluidas", {
    mudaComDia: false,
    validar: (valor) => respostaExcluidas.parse(valor),
  });
  const { enviar, enviando } = useComando();
  const { ids } = useCliente();
  const [acionador, abrir] = useState<HTMLElement | null>(null);
  const [falha, avisar] = useState(false);
  const cancelar = useRef<HTMLButtonElement>(null);
  const dialogo = useRef<HTMLDialogElement>(null);
  const emCurso = useRef(false);
  useEffect(() => {
    if (acionador && !dialogo.current?.open) dialogo.current?.showModal();
  }, [acionador]);
  async function esvaziar() {
    if (emCurso.current || !dialogo.current?.open) return;
    emCurso.current = true;
    const motivo = await enviar({
      command: "esvaziarNotasExcluidas",
      entity_id: ids.novo(),
      observed_version: null,
      changes: {},
    });
    emCurso.current = false;
    revalidar(["notasExcluidas", "cadernos", "notas"]);
    if (motivo) {
      avisar(true);
      return;
    }
    dialogo.current?.close();
    aoRestaurar("Exclusão concluída.");
    requestAnimationFrame(() => document.getElementById("notas-recentes")?.focus());
  }

  if (!dados) {
    return erro ? (
      <>
        <p role="alert">Não foi possível ler as excluídas.</p>
        <Botao variante="contorno" onClick={tentarDeNovo}>
          Tentar de novo
        </Botao>
      </>
    ) : (
      <Esqueleto rotulo="Carregando excluídas" />
    );
  }

  return (
    <>
      {!local && <p>Ficam aqui por 30 dias e depois são apagadas.</p>}
      {local && dados.items.length > 0 && (
        <Botao
          className="notas-esvaziar"
          variante="contorno"
          onClick={(evento) => {
            avisar(false);
            abrir(evento.currentTarget);
          }}
        >
          Esvaziar
        </Botao>
      )}
      {local && acionador && (
        <Dialogo
          ref={dialogo}
          focoInicialRef={cancelar}
          acionador={acionador}
          aria-labelledby="notas-esvaziar"
          aria-describedby="notas-efeito"
          onCancel={(evento) => {
            if (emCurso.current) evento.preventDefault();
          }}
          onClose={() => abrir(null)}
        >
          <DialogoCabecalho>
            <h2 id="notas-esvaziar">Esvaziar Excluídas?</h2>
          </DialogoCabecalho>
          <DialogoCorpo>
            <p id="notas-efeito">
              {dados.mais
                ? "Todas as notas excluídas serão apagadas de vez."
                : dados.items.length === 1
                  ? "A nota será apagada de vez."
                  : `As ${dados.items.length} notas serão apagadas de vez.`}{" "}
              Isso não tem volta.
            </p>
            {falha && (
              <p role="alert">
                Não foi possível concluir. Confira as notas que restaram e tente de novo.
              </p>
            )}
          </DialogoCorpo>
          <DialogoRodape>
            <Botao
              ref={cancelar}
              variante="texto"
              className="dialogo-cancelar"
              disabled={enviando}
              onClick={() => dialogo.current?.close()}
            >
              Cancelar
            </Botao>
            <Botao variante="perigo" carregando={enviando} onClick={esvaziar}>
              {falha ? "Tentar de novo" : "Esvaziar"}
            </Botao>
          </DialogoRodape>
        </Dialogo>
      )}
      {!dados.items.length && <p>Nada em Excluídas.</p>}
      <ul className="notas-cartoes" aria-label="Notas excluídas">
        {dados.items.map((nota) => {
          const titulo = tituloNaLista(nota.title, nota.first_line);
          return (
            <li key={nota.id} className="notas-excluida">
              <span className="notas-cartao-titulo">{titulo}</span>
              <span className="notas-cartao-caderno">
                {nota.notebook_name ?? "Notas rápidas"} · excluída{" "}
                {quando(nota.deleted_at, agora(), fuso)}
              </span>
              <Botao
                variante="contorno"
                aria-label={`Restaurar ${titulo}`}
                carregando={enviando}
                onClick={() => {
                  void enviar(restaurarNota(nota.id, nota.version)).then((motivo) => {
                    revalidar(["cadernos", "notas", "notasExcluidas"]);
                    aoRestaurar(
                      motivo ??
                        (nota.notebook_deleted
                          ? "Nota restaurada em Notas rápidas: o caderno não existe mais."
                          : "Nota restaurada."),
                    );
                  });
                }}
              >
                Restaurar
              </Botao>
            </li>
          );
        })}
      </ul>
      {dados.mais && <p>Aparecem as excluídas há menos tempo.</p>}
      {!local && <Sobras agora={agora} fuso={fuso} aoRecuperar={aoRestaurar} />}
    </>
  );
}

/** O que não ficou de uma escolha entre duas versões: volta como nota, por 30 dias. */
function Sobras({
  agora,
  fuso,
  aoRecuperar,
}: {
  agora: () => string;
  fuso: string | undefined;
  aoRecuperar: (aviso: string) => void;
}) {
  const { ids } = useCliente();
  const revalidar = useRevalidar();
  const { dados, erro, tentarDeNovo } = useConsulta("sobrasDeVersoes", {
    mudaComDia: false,
    validar: (valor) => respostaSobras.parse(valor),
  });
  const { enviar, enviando } = useComando();
  /** Uma nota nova por versão: repetir o pedido sem resposta não cria duas. */
  const novas = useRef(new Map<string, string>());

  if (erro && !dados) {
    return (
      <>
        <p role="alert">Não foi possível ler as versões que sobraram.</p>
        <Botao variante="contorno" onClick={tentarDeNovo}>
          Tentar de novo
        </Botao>
      </>
    );
  }
  if (!dados?.items.length) return null;
  return (
    <>
      <h3>Versões que não ficaram</h3>
      <ul className="notas-cartoes" aria-label="Versões que não ficaram">
        {dados.items.map((versao) => {
          const titulo = tituloNaLista(versao.title, versao.first_line);
          return (
            <li key={versao.id} className="notas-excluida">
              <span className="notas-cartao-titulo">{titulo}</span>
              <span className="notas-cartao-caderno">
                escolhida {quando(versao.resolved_at, agora(), fuso)}
              </span>
              <Botao
                variante="contorno"
                aria-label={`Salvar ${titulo} como nota`}
                carregando={enviando}
                onClick={() => {
                  const nova = novas.current.get(versao.id) ?? ids.novo();
                  novas.current.set(versao.id, nova);
                  void enviar(escolherVersao(versao, "duas", null, nova)).then((motivo) => {
                    revalidar(["cadernos", "notas", "sobrasDeVersoes"]);
                    aoRecuperar(motivo ?? "A versão voltou como nota.");
                  });
                }}
              >
                Salvar como nota
              </Botao>
            </li>
          );
        })}
      </ul>
    </>
  );
}
