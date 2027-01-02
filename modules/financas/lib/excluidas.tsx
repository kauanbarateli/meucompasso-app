import { useCliente } from "@app/cliente/interface";
import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape, Esqueleto } from "@app/ui";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { z } from "zod";
import { useEnvio } from "./envio.ts";
import { Coberto, Quantia } from "./quantia.tsx";
import { dataPorExtenso } from "./textos.ts";

// Mesmos nomes do MS-96 A. Na ligação, a validação vem do contrato compartilhado.
const kinds = {
  contaAPagar: ["Conta", "restaurarContaAPagar"],
  lancamento: ["Lançamento", "restaurarLancamento"],
  compra: ["Compra", "restaurarCompra"],
  itemDaFatura: ["Item de fatura", "restaurarItemDaFatura"],
  meta: ["Meta", "restaurarMeta"],
  aporte: ["Aporte", "restaurarAporte"],
} as const;
const deleted = z.object({
  itens: z.array(
    z.object({
      id: z.string(),
      version: z.number().int(),
      nome: z.string(),
      valor: z.number().int().nullable(),
      data: z.iso.date().nullable(),
      tipo: z.enum(["contaAPagar", "lancamento", "compra", "itemDaFatura", "meta", "aporte"]),
    }),
  ),
});
type Row = z.infer<typeof deleted>["itens"][number];

export function DeletedFinance({
  hidden,
  eye,
  refresh,
}: {
  hidden: boolean;
  eye: ReactNode;
  refresh: () => void;
}) {
  const { dados: store } = useCliente();
  const { enviar, enviando, falha } = useEnvio();
  const [items, setItems] = useState<Row[] | null>(null);
  const [revision, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState("");
  const [trigger, confirm] = useState<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  // Uma lista antiga nunca serve para confirmar a remoção após voltar à janela.
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision solicita nova leitura após uma operação ou erro.
  useEffect(() => {
    let turn = 0;
    function read() {
      const request = ++turn;
      setFailed(false);
      setItems(null);
      confirm(null);
      if (hidden) return;
      void store
        .consultar("financasExcluidas")
        .then((value) => {
          if (turn === request) setItems(deleted.parse(value).itens);
        })
        .catch(() => {
          if (turn === request) setFailed(true);
        });
    }
    read();
    window.addEventListener("focus", read);
    return () => {
      turn++;
      window.removeEventListener("focus", read);
    };
  }, [hidden, store, revision]);
  useLayoutEffect(() => {
    if (trigger && dialog.current && !dialog.current.open) {
      dialog.current.showModal();
      cancel.current?.focus();
    }
  }, [trigger]);

  // O close nativo pode chegar depois do próximo Enter. Termine este pedido já no Esc.
  function dismiss() {
    if (enviando) return;
    dialog.current?.close();
    confirm(null);
    trigger?.focus();
  }

  async function change(row?: Row) {
    if (hidden || !items?.length || (!row && !dialog.current?.open)) return;
    const ok = await enviar(
      row
        ? {
            command: kinds[row.tipo][1],
            entity_id: row.id,
            observed_version: row.version,
            changes: { deleted: { seen: true, next: false } },
          }
        : {
            command: "esvaziarFinancasExcluidas",
            entity_id: store.conta,
            observed_version: null,
            changes: {},
          },
    );
    if (!ok) return;
    dialog.current?.close();
    confirm(null);
    setMessage(row ? "Item restaurado." : "Excluídas de Finanças vazias.");
    heading.current?.focus();
    retry((value) => value + 1);
    refresh();
  }

  return (
    <section className="financas-excluidas" aria-label="Excluídas de Finanças">
      <div className="financas-resumo-titulo">
        <h2 tabIndex={-1} ref={heading}>
          Itens excluídos
        </h2>
        {eye}
        {!hidden && !!items?.length && (
          <Botao
            variante="contorno"
            disabled={enviando}
            onClick={(event) => confirm(event.currentTarget)}
          >
            Esvaziar
          </Botao>
        )}
      </div>
      <span role="status" className="leitor">
        {message}
      </span>
      {!trigger && falha && <p role="alert">{falha}</p>}
      {hidden ? (
        <Coberto />
      ) : failed ? (
        <div role="alert">
          Não foi possível ler os itens.{" "}
          <Botao variante="texto" onClick={() => retry((value) => value + 1)}>
            Tentar de novo
          </Botao>
        </div>
      ) : !items ? (
        <Esqueleto rotulo="Lendo Excluídas…" />
      ) : !items.length ? (
        <p>Nenhum item excluído.</p>
      ) : (
        <ul className="financas-linhas">
          {items.map((row) => (
            <li key={row.tipo + row.id}>
              <div>
                <strong>{row.nome}</strong>
                <span>
                  {kinds[row.tipo][0]}
                  {row.data && ` · ${dataPorExtenso(row.data)}`}
                </span>
              </div>
              <strong>{row.valor !== null && <Quantia valor={row.valor} />}</strong>
              <Botao
                variante="suave"
                disabled={enviando}
                aria-label={`Restaurar ${row.nome}`}
                onClick={() => void change(row)}
              >
                Restaurar
              </Botao>
            </li>
          ))}
        </ul>
      )}
      {!hidden && trigger && !!items?.length && (
        <Dialogo
          ref={dialog}
          role="alertdialog"
          aria-labelledby="financas-esvaziar"
          aria-describedby="financas-aviso"
          acionador={trigger}
          focoInicialRef={cancel}
          focoAlternativoRef={heading}
          onCancel={(event) => {
            event.preventDefault();
            dismiss();
          }}
        >
          <DialogoCabecalho>
            <h2 id="financas-esvaziar">Esvaziar Excluídas de Finanças?</h2>
          </DialogoCabecalho>
          <DialogoCorpo>
            <p id="financas-aviso">
              {items.length === 1
                ? "O item será apagado de vez."
                : `Os ${items.length} itens serão apagados de vez.`}{" "}
              Isso não tem volta.
            </p>
            {falha && <p role="alert">{falha}</p>}
          </DialogoCorpo>
          <DialogoRodape>
            <Botao ref={cancel} variante="texto" disabled={enviando} onClick={dismiss}>
              Cancelar
            </Botao>
            <Botao variante="perigo" carregando={enviando} onClick={() => void change()}>
              Esvaziar
            </Botao>
          </DialogoRodape>
        </Dialogo>
      )}
    </section>
  );
}
