import { RegrasPessoais } from "@app/assistente/interface";
import { fuso } from "@app/base/tempo";
import { blocoDeLeituraAtual } from "@app/biblioteca/interface";
import { useConsulta, useDiaDeHoje } from "@app/cliente/interface";
import { Painel, type SecaoDeAjustes, type TelaRegistrada } from "@app/painel/interface";
import { blocoDeTarefasDeHoje, ContadorDeTarefas } from "@app/tarefas/interface";
import { Bloco } from "@app/ui";
import { useState } from "react";
import { SECOES, TELAS } from "../../telas/painel.ts";

const leituraDeProva = () => ({
  disponivel: false,
  fuso: null,
  demorado: false,
  atualizadoEm: null,
  tentarDeNovo: () => {},
});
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
          {
            id: "bom",
            titulo: "Bloco saudável",
            Bloco: Saudavel,
            lugar: { coluna: "larga", ordem: 1 },
            acompanhamento: { consulta: "exemploOutra", useLeitura: leituraDeProva },
          },
          {
            id: "ruim",
            titulo: "Bloco defeituoso",
            Bloco: Defeituoso,
            lugar: { coluna: "larga", ordem: 2 },
            acompanhamento: { consulta: "tarefasDeHoje", useLeitura: leituraDeProva },
          },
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
          {
            id: "bom",
            titulo: "Bloco saudável",
            Bloco: Saudavel,
            lugar: { coluna: "larga", ordem: 1 },
            acompanhamento: { consulta: "exemploOutra", useLeitura: leituraDeProva },
          },
          {
            id: "lento",
            titulo: "Bloco lento",
            Bloco: Lento,
            lugar: { coluna: "larga", ordem: 2 },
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
    id: "disposicao",
    titulo: "Disposição",
    endereco: "/disposicao",
    icone: "lista",
    Tela: TelaDeDisposicao,
  },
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
function DadosDeProva() {
  return (
    <section className="bloco">
      <h2>Dados de prova</h2>
    </section>
  );
}

// O editor saiu de Ajustes. Só a casca de prova o monta para exercitar histórico e rascunho.
export const SECOES_DE_PROVA: readonly SecaoDeAjustes[] = [
  {
    id: "regras-de-prova",
    modulo: "prova",
    titulo: "Regras de prova",
    icone: "lista",
    endereco: "/ajustes/regras-de-prova",
    lugar: { coluna: "larga", ordem: 3 },
    precisaDeInternet: false,
    Secao: RegrasPessoais,
  },
  {
    id: "dados-de-prova",
    modulo: "prova",
    titulo: "Dados de prova",
    icone: "lista",
    endereco: "/ajustes/dados-de-prova",
    lugar: { coluna: "larga", ordem: 2 },
    precisaDeInternet: false,
    Secao: DadosDeProva,
  },
  ...SECOES.filter(({ id }) => id !== "conexoes"),
  {
    id: "defeituosa",
    modulo: "prova",
    titulo: "Seção defeituosa",
    icone: "erro",
    endereco: "/ajustes/defeituosa",
    lugar: { coluna: "larga", ordem: 1 },
    precisaDeInternet: true,
    Secao: SecaoDefeituosa,
  },
];

function useLeituraDeDisposicao() {
  const leitura = useConsulta("exemploOutra");
  return {
    disponivel: Boolean(leitura.dados),
    fuso: fuso("America/Sao_Paulo"),
    demorado: leitura.demorado,
    atualizadoEm: leitura.atualizadoEm,
    tentarDeNovo: leitura.tentarDeNovo,
  };
}
function BlocoLargo() {
  return (
    <section>
      <h2>Bloco largo</h2>
    </section>
  );
}
function BlocoLeitura() {
  return (
    <section>
      <h2>Bloco leitura</h2>
    </section>
  );
}
function BlocoHabitos() {
  return (
    <section>
      <h2>Bloco hábitos</h2>
    </section>
  );
}
const acompanhamentoDeProva = { consulta: "exemploOutra", useLeitura: useLeituraDeDisposicao };
function BlocoHabitosParaBiblioteca() {
  return (
    <Bloco titulo="Hábitos" icone="tarefas">
      <p>Composição de prova</p>
    </Bloco>
  );
}

function TelaDeDisposicao() {
  const parametros = new URLSearchParams(location.search);
  const estreitaSozinha = parametros.has("estreitaSozinha");
  if (parametros.has("bibliotecaComHabitos")) {
    return (
      <>
        <h1>Painel</h1>
        <Painel
          blocos={[
            blocoDeTarefasDeHoje,
            blocoDeLeituraAtual,
            {
              id: "habitos-de-prova",
              titulo: "Hábitos",
              Bloco: BlocoHabitosParaBiblioteca,
              acompanhamento: acompanhamentoDeProva,
              lugar: { coluna: "estreita", ordem: 3 },
            },
          ]}
        />
      </>
    );
  }
  return (
    <>
      <h1>Disposição</h1>
      <Painel
        blocos={
          [
            ...(estreitaSozinha
              ? []
              : [
                  {
                    id: "largo",
                    titulo: "Largo",
                    Bloco: BlocoLargo,
                    acompanhamento: acompanhamentoDeProva,
                    lugar: { coluna: "larga", ordem: 1 },
                  },
                ]),
            {
              id: "habitos",
              titulo: "Hábitos",
              Bloco: BlocoHabitos,
              acompanhamento: acompanhamentoDeProva,
              lugar: { coluna: "estreita", ordem: 3 },
            },
            {
              id: "leitura",
              titulo: "Leitura",
              Bloco: BlocoLeitura,
              acompanhamento: acompanhamentoDeProva,
              lugar: { coluna: "estreita", ordem: 2 },
            },
          ] as unknown as import("@app/painel/interface").BlocoDoPainel[]
        }
      />
    </>
  );
}
