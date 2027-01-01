import "../../pacote/tema-da-janela.ts";
import { criarOperacao, FalhaDeDados } from "@app/cliente/dados";
import { Botao } from "@app/ui";
import "@app/ui/estilos.css";
import "./pagina.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { abrirDadosDoMac, ids, relogio } from "./dados.ts";

const EXEMPLO = "Regar a samambaia";

let motivo = "";
const dados = abrirDadosDoMac((lido) => {
  motivo = ` (${lido})`;
});

async function ler() {
  const { tarefas } = (await dados.consultar("listaDeTarefas")) as {
    tarefas: { title: string }[];
  };
  return tarefas[0]?.title ?? "";
}

async function gravar() {
  const recibo = await dados.enviar(
    criarOperacao(
      {
        command: "criarTarefa",
        entity_id: ids.novo(),
        observed_version: null,
        changes: {
          title: { next: EXEMPLO },
          description: { next: "" },
          due_on: { next: null },
        },
      },
      { ids, relogio },
    ),
  );
  if (recibo.result !== "applied")
    throw new FalhaDeDados("invalido", recibo.message ?? "Não foi salvo.");
}

const textoDa = (erro: unknown) =>
  (erro instanceof FalhaDeDados ? erro.message : "Não foi possível ler os dados deste Mac.") +
  motivo;

function Exemplo() {
  const [estado, setEstado] = useState({ ocupado: true, titulo: "", erro: "" });

  async function rodar(antes?: () => Promise<void>) {
    try {
      await antes?.();
      setEstado({ ocupado: false, titulo: await ler(), erro: "" });
    } catch (erro) {
      setEstado({ ocupado: false, titulo: "", erro: textoDa(erro) });
    }
  }
  function pedir(antes?: () => Promise<void>) {
    setEstado({ ...estado, ocupado: true, erro: "" });
    void rodar(antes);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: a primeira leitura acontece uma vez.
  useEffect(() => {
    void rodar();
  }, []);

  return (
    <main className="prova-local">
      <h1>Teste local</h1>
      {estado.erro ? (
        <p role="alert">{estado.erro}</p>
      ) : (
        <p role="status">{estado.ocupado ? "Lendo…" : estado.titulo || "Nenhum exemplo salvo."}</p>
      )}
      <div>
        <Botao disabled={estado.ocupado || !!estado.erro} onClick={() => pedir(gravar)}>
          Gravar exemplo
        </Botao>
        <Botao variante="contorno" disabled={estado.ocupado} onClick={() => pedir()}>
          Ler de novo
        </Botao>
      </div>
    </main>
  );
}

const raiz = document.getElementById("app-local");
if (raiz) createRoot(raiz).render(<Exemplo />);
