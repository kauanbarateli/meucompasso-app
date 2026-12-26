import { fuso } from "@app/base/tempo";
import { useConsulta, useDiaDeHoje } from "@app/cliente/interface";
import { Painel, type SecaoDeAjustes, type TelaRegistrada } from "@app/painel/interface";
import { ContadorDeTarefas } from "@app/tarefas/interface";
import { useState } from "react";
import { SECOES, TELAS } from "../../telas/painel.ts";

let quebrado = true;
declare global {
  interface Window {
    repararBloco(): void;
  }
}
window.repararBloco = () => {
  quebrado = false;
};
function Saudavel() {
  const leitura = useConsulta("exemploOutra");
  return (
    <section>
      <h2>Bloco saudável</h2>
      <p>{leitura.dados ? "Disponível" : "Carregando"}</p>
    </section>
  );
}
function Defeituoso() {
  useConsulta("tarefasDeHoje");
  if (quebrado) throw new Error("Falha sintética do bloco");
  return (
    <section>
      <h2>Bloco reparado</h2>
      <p>Disponível novamente</p>
    </section>
  );
}
function TelaDeProva() {
  return (
    <>
      <h1>Exemplo</h1>
      <Painel
        blocos={[
          { id: "bom", titulo: "Bloco saudável", Bloco: Saudavel },
          { id: "ruim", titulo: "Bloco defeituoso", Bloco: Defeituoso },
        ]}
      />
    </>
  );
}
function useLeituraLenta() {
  const leitura = useConsulta<{ texto: string }>("exemploLento");
  return {
    disponivel: Boolean(leitura.dados),
    fuso: fuso("America/Sao_Paulo"),
    demorado: leitura.demorado,
    atualizadoEm: leitura.atualizadoEm,
    tentarDeNovo: leitura.tentarDeNovo,
  };
}
function Lento() {
  const leitura = useConsulta<{ texto: string }>("exemploLento");
  return (
    <section>
      <h2>Bloco lento</h2>
      {leitura.dados ? <p>{leitura.dados.texto}</p> : <p>Carregando bloco lento</p>}
    </section>
  );
}
function TelaLenta() {
  return (
    <>
      <h1>Tela lenta</h1>
      <Painel
        blocos={[
          { id: "bom", titulo: "Bloco saudável", Bloco: Saudavel },
          {
            id: "lento",
            titulo: "Bloco lento",
            Bloco: Lento,
            acompanhamento: { consulta: "exemploLento", useLeitura: useLeituraLenta },
          },
        ]}
      />
    </>
  );
}
function DiaDeProva() {
  const hoje = useDiaDeHoje(fuso("America/Sao_Paulo"));
  useConsulta("tarefasDeHoje");
  return <span>{hoje}</span>;
}
function TelaDaVirada() {
  return (
    <>
      <h1>Virada</h1>
      <DiaDeProva />
      <DiaDeProva />
    </>
  );
}
function TelaQuebrada(): never {
  throw new Error("Falha sintética da tela");
}
function TelaDeRascunho() {
  const [texto, setTexto] = useState("");
  const leitura = useConsulta("exemploExpiracao");
  return (
    <>
      <h1>Rascunho de prova</h1>
      <label>
        Texto sintético
        <input value={texto} onChange={(evento) => setTexto(evento.currentTarget.value)} />
      </label>
      <button type="button" onClick={leitura.tentarDeNovo}>
        Reler consulta
      </button>
      {leitura.erro && <p role="status">Sessão de prova vencida</p>}
    </>
  );
}
function ContadorDeProva() {
  if (new URLSearchParams(location.search).has("contadorQuebrado"))
    throw new Error("Falha sintética do contador");
  return <ContadorDeTarefas />;
}
export const TELAS_DE_PROVA: readonly TelaRegistrada[] = [
  ...TELAS.map((tela) => (tela.id === "tarefas" ? { ...tela, Contador: ContadorDeProva } : tela)),
  {
    id: "rascunho",
    titulo: "Rascunho",
    endereco: "/rascunho",
    icone: "lista",
    Tela: TelaDeRascunho,
  },
  { id: "exemplo", titulo: "Exemplo", endereco: "/exemplo", icone: "lista", Tela: TelaDeProva },
  { id: "lenta", titulo: "Lenta", endereco: "/lenta", icone: "lista", Tela: TelaLenta },
  { id: "virada", titulo: "Virada", endereco: "/virada", icone: "lista", Tela: TelaDaVirada },
  {
    id: "quebrada",
    titulo: "Tela de exemplo",
    endereco: "/quebrada",
    icone: "lista",
    Tela: TelaQuebrada,
  },
];

let secaoQuebrada = true;
declare global {
  interface Window {
    repararSecao(): void;
  }
}
window.repararSecao = () => {
  secaoQuebrada = false;
};
function SecaoDefeituosa() {
  if (secaoQuebrada) throw new Error("Falha sintética da seção");
  return (
    <section>
      <h2>Seção reparada</h2>
    </section>
  );
}
export const SECOES_DE_PROVA: readonly SecaoDeAjustes[] = [
  ...SECOES,
  { id: "defeituosa", titulo: "Seção defeituosa", Secao: SecaoDefeituosa },
];
