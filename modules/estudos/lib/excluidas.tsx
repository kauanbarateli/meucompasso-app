import { useCliente, useConsulta } from "@app/cliente/interface";
import {
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
} from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { estadoDoCurso } from "../contrato.ts";
import { useEnvioEstudos } from "./envio.tsx";

const deleted = z.object({
  items: z.array(
    z
      .object({
        id: z.uuid(),
        version: z.number().int().positive(),
        deleted: z.literal(true),
        state: z.string(),
      })
      .transform((row) => ({ ...row, name: estadoDoCurso.parse(JSON.parse(row.state)).name })),
  ),
});

export function CursosExcluidos({
  back,
  refresh,
}: {
  back: () => void;
  refresh: () => Promise<unknown>;
}) {
  const { dados: store } = useCliente();
  const list = useConsulta("cursosExcluidos", {
    mudaComDia: false,
    validar: (value) => deleted.parse(value),
  });
  const { enviar, ocupado, erro, setErro } = useEnvioEstudos();
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const [notice, announce] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const items = list.dados?.items ?? [];
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (trigger) dialog.current?.showModal();
  }, [trigger]);
  async function restore({ id, version, name }: (typeof items)[number]) {
    announce("");
    if (
      await enviar({
        command: "restaurarCurso",
        entity_id: id,
        observed_version: version,
        changes: { deleted: { seen: true, next: false } },
      })
    ) {
      list.alterar(({ items }) => ({ items: items.filter((item) => item.id !== id) }));
      announce(`Curso restaurado. ${name}`);
      heading.current?.focus();
      await Promise.all([list.revalidar(), refresh()]);
    }
  }
  function cancelEmpty() {
    if (ocupado) return;
    // O evento close é assíncrono. Libere o acionador já no Esc para que um
    // novo Enter abra outra janela, com foco seguro em Cancelar.
    dialog.current?.close();
    setTrigger(null);
    setErro(null);
    trigger?.focus();
  }
  async function empty() {
    if (!dialog.current?.open) return;
    if (
      await enviar({
        command: "esvaziarCursosExcluidos",
        entity_id: store.conta,
        observed_version: null,
        changes: {},
      })
    ) {
      list.alterar(() => ({ items: [] }));
      dialog.current?.close();
      announce("Cursos apagados de vez.");
      await list.revalidar();
    }
  }
  return (
    <main className="estudos casca-conteudo" id="estudos">
      <header className="estudos-cabecalho">
        <div className="estudos-titulo">
          <Botao variante="texto" onClick={back} disabled={ocupado}>
            <Icone nome="voltar" /> Estudos
          </Botao>
          <h1 tabIndex={-1} ref={heading}>
            Excluídas
          </h1>
        </div>
        {items.length > 0 && (
          <Botao
            variante="contorno"
            disabled={ocupado || !!list.erro}
            onClick={(event) => {
              setErro(null);
              announce("");
              setTrigger(event.currentTarget);
            }}
          >
            Esvaziar
          </Botao>
        )}
      </header>
      {list.erro ? (
        <p role="alert">
          Não foi possível ler os cursos excluídos.{" "}
          <Botao variante="texto" onClick={list.tentarDeNovo}>
            Tentar novamente
          </Botao>
        </p>
      ) : !list.dados ? (
        <Esqueleto rotulo="Lendo cursos excluídos…" />
      ) : items.length === 0 ? (
        <p>Nenhum curso excluído.</p>
      ) : (
        <ul className="estudos-excluidas" aria-label="Cursos excluídos">
          {items.map((item) => (
            <li key={item.id}>
              <Icone nome="capelo" />
              <span>{item.name}</span>
              <Botao
                variante="suave"
                aria-label={`Restaurar ${item.name}`}
                disabled={ocupado}
                onClick={() => void restore(item)}
              >
                Restaurar
              </Botao>
            </li>
          ))}
        </ul>
      )}
      {notice && <p role="status">{notice}</p>}
      {erro && !trigger && <p role="alert">{erro}</p>}
      {trigger && (
        <Dialogo
          ref={dialog}
          aria-labelledby="estudos-apagar"
          aria-describedby="estudos-efeito"
          acionador={trigger}
          focoInicialRef={cancel}
          focoAlternativoRef={heading}
          onClose={(event) => {
            if (event.currentTarget !== dialog.current) return;
            setTrigger(null);
            setErro(null);
          }}
          onCancel={(event) => {
            event.preventDefault();
            cancelEmpty();
          }}
        >
          <DialogoCabecalho>
            <h2 id="estudos-apagar">Esvaziar Excluídas?</h2>
          </DialogoCabecalho>
          <DialogoCorpo>
            <p id="estudos-efeito">
              {items.length === 1
                ? "O curso será apagado de vez."
                : `Os ${items.length} cursos serão apagados de vez.`}{" "}
              Isso não tem volta. As sessões registradas e as marcas nos hábitos ficam guardadas.
            </p>
            {erro && <p role="alert">{erro}</p>}
          </DialogoCorpo>
          <DialogoRodape>
            <Botao ref={cancel} variante="texto" disabled={ocupado} onClick={cancelEmpty}>
              Cancelar
            </Botao>
            <Botao variante="perigo" carregando={ocupado} onClick={() => void empty()}>
              Esvaziar
            </Botao>
          </DialogoRodape>
        </Dialogo>
      )}
    </main>
  );
}
