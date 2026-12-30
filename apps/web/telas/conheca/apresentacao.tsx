import { Icone } from "@app/ui";
import type { prepararConteudo } from "./conteudo.ts";
import {
  resumo,
  tituloAnotado,
  tituloAtrasado,
  tituloReaberto,
  tituloVizinho,
} from "./demonstracao.ts";
import { imagens } from "./imagens.ts";
import { Imagem } from "./quadro.tsx";
import { ImagemSobDemanda } from "./sob-demanda.tsx";

/** Os textos aprovados do módulo tarefas, em um lugar só. */
const pontos = {
  atraso: {
    titulo: "O que atrasou não some.",
    texto: "Uma tarefa de ontem que ficou aberta continua à vista, marcada como atrasada.",
  },
  anote: {
    titulo: "Anote e siga.",
    texto: "Escreva o que precisa fazer e escolha hoje, amanhã ou sem data.",
  },
  reabra: { titulo: "Concluiu sem querer?", texto: "Reabra a tarefa no mesmo lugar." },
};

const abertas = resumo.total - resumo.feitas;

type Props = { nome: string; frase: string; conteudo: ReturnType<typeof prepararConteudo> };

export function Apresentacao({ nome, frase, conteudo }: Props) {
  const { tarefas, acoes, links, download } = conteudo;
  const principal = acoes.find((acao) => acao.texto === "Criar conta") ?? acoes[0];
  // Com o cadastro aberto, o que não é a principal vai ao lado dela. Sem ele, não há segunda.
  const segunda = acoes.find((acao) => acao !== principal);
  const botao = principal && (
    <a className="conheca-acao" href={principal.href}>
      {principal.texto}
    </a>
  );
  const acaoPrincipal = segunda ? (
    <div className="conheca-acoes">
      {botao}
      <a className="conheca-segunda" href={segunda.href}>
        {segunda.texto}
      </a>
    </div>
  ) : (
    botao
  );
  return (
    <div className="conheca">
      <header className="conheca-cabecalho">
        <div className="conheca-miolo">
          <span>{nome}</span>
          <nav aria-label="Acesso">
            {/* Só "Entrar": criar conta é o botão da abertura. */}
            {acoes
              .filter((acao) => acao.texto !== "Criar conta")
              .map((acao) => (
                <a key={acao.href} href={acao.href}>
                  {acao.texto}
                </a>
              ))}
          </nav>
        </div>
      </header>
      <main id="conteudo">
        <section className="conheca-abertura">
          <div className="conheca-miolo">
            <div className="conheca-texto">
              {tarefas ? (
                <h1>
                  <span>Comece o dia </span>
                  <span>sabendo o que falta.</span>
                </h1>
              ) : (
                <h1>{nome}</h1>
              )}
              {tarefas && (
                <p>As tarefas de hoje e as que ficaram para trás aparecem juntas no Painel.</p>
              )}
              {conteudo.frase && <p>{frase}</p>}
              <p className="conheca-celular">
                O aplicativo é para computador. Abra este endereço no seu para começar.
              </p>
              {acaoPrincipal}
            </div>
            {tarefas && (
              <figure className="conheca-demonstracao">
                <Imagem
                  de={imagens.bloco}
                  abertura
                  alt={`Tarefas de hoje: ${resumo.total} tarefas, ${resumo.atrasadas} atrasada, ${resumo.feitas} feitas e ${abertas} em aberto.`}
                />
                <figcaption>Demonstração com dados fictícios</figcaption>
              </figure>
            )}
          </div>
        </section>
        {tarefas && (
          <>
            <section className="conheca-ponto conheca-atraso">
              <div className="conheca-miolo">
                <div className="conheca-texto">
                  <h2>{pontos.atraso.titulo}</h2>
                  <p>{pontos.atraso.texto}</p>
                </div>
                <Imagem
                  de={imagens.atraso}
                  alt={`A tarefa "${tituloAtrasado}", marcada como Atrasada, acima de "${tituloVizinho}", de Hoje.`}
                />
              </div>
            </section>
            <section className="conheca-ponto conheca-anote">
              <div className="conheca-miolo">
                <div className="conheca-texto">
                  <h2>{pontos.anote.titulo}</h2>
                  <p>{pontos.anote.texto}</p>
                </div>
                <ImagemSobDemanda
                  de={imagens.janela}
                  alt={`Janela Nova tarefa com "${tituloAnotado}" escrito e o prazo Hoje escolhido.`}
                />
              </div>
            </section>
            <section className="conheca-ponto conheca-reabra">
              <div className="conheca-miolo">
                <div className="conheca-texto">
                  <h2>{pontos.reabra.titulo}</h2>
                  <p>{pontos.reabra.texto}</p>
                </div>
                <div className="conheca-par">
                  <figure className="conheca-cartao">
                    <ImagemSobDemanda
                      de={imagens.feita}
                      alt={`A tarefa "${tituloReaberto}" marcada como Feita.`}
                    />
                    <figcaption>Concluída</figcaption>
                  </figure>
                  <Icone nome="avancar" className="conheca-seta" />
                  <figure className="conheca-cartao">
                    <ImagemSobDemanda
                      de={imagens.reaberta}
                      alt="A mesma tarefa reaberta, em aberto e com o prazo Hoje."
                    />
                    <figcaption>Reaberta</figcaption>
                  </figure>
                </div>
              </div>
            </section>
          </>
        )}
        <section className="conheca-acesso">
          <div className="conheca-miolo">
            <div className="conheca-texto">
              <h2>Feito para o computador.</h2>
              <p>Use no navegador do seu computador.</p>
              {download && (
                <p>
                  <a href={download.href}>Baixar para Mac</a> · {download.versao} ·{" "}
                  {download.tamanho} · {download.minimo}
                </p>
              )}
            </div>
            {acaoPrincipal}
          </div>
        </section>
      </main>
      {links.length > 0 && (
        <footer className="conheca-rodape">
          <div className="conheca-miolo">
            <span>{nome}</span>
            <nav aria-label="Informações">
              {links.map((link) => (
                <a key={link.href} href={link.href}>
                  {link.texto}
                </a>
              ))}
            </nav>
          </div>
        </footer>
      )}
    </div>
  );
}
