import "../../pacote/tema-da-janela.ts";
import { FalhaDeDados } from "@app/cliente/dados";
import { Botao } from "@app/ui";
import "@app/ui/estilos.css";
import "./pagina.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { localStore } from "./armazem.ts";

const store = localStore();
const entity = "01990000-0000-7000-8000-000000000011";
const row = `copia.prova~${entity}`;
const example = "Regar a samambaia";

async function read() {
  try {
    const { revisao, linhas } = await store.carregar();
    const value = linhas.find((line) => line.id === row)?.valor;
    const title = value && "fields" in value ? value.fields.title : "";
    return { busy: false, revision: revisao, title: String(title), error: "" };
  } catch (error) {
    return failed(error);
  }
}

function failed(error: unknown) {
  const message =
    error instanceof FalhaDeDados ? error.message : "Não foi possível ler os dados deste Mac.";
  return { busy: false, revision: "", title: "", error: message };
}

function Example() {
  const [state, setState] = useState({ busy: true, revision: "", title: "", error: "" });

  useEffect(() => {
    void read().then(setState);
  }, []);

  async function run(write: boolean) {
    if (state.busy) return;
    setState({ ...state, busy: true, error: "" });
    if (write) {
      try {
        await store.gravar(state.revision, [
          {
            tipo: "gravar",
            id: row,
            valor: { type: "prova", entity_id: entity, version: 1, fields: { title: example } },
          },
        ]);
      } catch (error) {
        setState(failed(error));
        return;
      }
    }
    setState(await read());
  }

  return (
    <main className="prova-local">
      <h1>Teste local</h1>
      {state.error ? (
        <p role="alert">{state.error}</p>
      ) : (
        <p role="status">{state.busy ? "Lendo…" : state.title || "Nenhum exemplo salvo."}</p>
      )}
      <div>
        <Botao disabled={!state.revision || state.busy} onClick={() => run(true)}>
          Gravar exemplo
        </Botao>
        <Botao variante="contorno" disabled={state.busy} onClick={() => run(false)}>
          Ler de novo
        </Botao>
      </div>
    </main>
  );
}

const root = document.getElementById("app-local");
if (root) createRoot(root).render(<Example />);
