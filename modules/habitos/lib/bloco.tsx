/** O bloco "Hábitos" do Painel: só o dia de hoje muda nele. */
import { useCliente } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone } from "@app/ui";
import { useId } from "react";
import { CartaoDoHabito } from "./cartao.tsx";
import { PRECISA_DE_INTERNET, useHabitosNoMac } from "./escrita-no-mac.tsx";
import { NovoHabito, useAbertura } from "./janelas.tsx";
import { Avisos, ENDERECO, Pendencias, SemLeitura, TITULO } from "./pecas.tsx";
import { CONSULTA, useRotina } from "./usar-rotina.ts";

export function HabitosDoPainel() {
  const {
    aberta: criando,
    abrir: criar,
    encerrar: encerrarCriacao,
  } = useAbertura<{ acionador: HTMLElement }>();
  const {
    rotina,
    erro,
    semPermissao,
    tentarDeNovo,
    revalidar,
    falha,
    marcar,
    pendencias,
    mudancas,
  } = useRotina({ soHoje: true });
  const motivo = useId();
  const { semInternet } = useHabitosNoMac();
  const { navegacao } = useCliente();
  const verHabitos = (
    <a
      href={ENDERECO}
      className="botao botao--suave botao-icone"
      aria-label="Ver hábitos"
      onClick={(evento) => {
        // Com tecla de abrir em outra aba, quem decide é o navegador.
        if (evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey) return;
        evento.preventDefault();
        navegacao.irPara(ENDERECO);
      }}
    >
      <Icone nome="seta-diagonal" tamanho={17} />
    </a>
  );
  if (!rotina || semPermissao) {
    return erro ? (
      <SemLeitura titulo={TITULO} semPermissao={semPermissao} tentarDeNovo={tentarDeNovo} />
    ) : (
      <Bloco titulo={TITULO} icone="alvo" className="habitos-do-painel" acao={verHabitos}>
        <Esqueleto
          rotulo="Carregando hábitos…"
          modelo={
            <div className="habitos-vazio">
              <p>Nenhum hábito ainda.</p>
              <Botao variante="suave">Novo hábito</Botao>
            </div>
          }
        />
      </Bloco>
    );
  }
  const { feitos, total } = rotina.meta;
  return (
    <>
      <Bloco
        titulo={TITULO}
        icone="alvo"
        className="habitos-do-painel"
        acao={
          <>
            {rotina.habitos.length > 0 && (
              <span className="habitos-andamento">
                {total ? `${feitos} de ${total} na semana` : "Sem meta nesta semana"}
              </span>
            )}
            {verHabitos}
          </>
        }
      >
        <Avisos
          falha={falha}
          desatualizado={Boolean(erro)}
          tentarDeNovo={tentarDeNovo}
          mudancas={mudancas}
        />
        <Pendencias {...pendencias} />
        {rotina.habitos.length === 0 ? (
          <div className="habitos-vazio">
            <p>Nenhum hábito ainda.</p>
            {semInternet && <p id={motivo}>{PRECISA_DE_INTERNET}</p>}
            <Botao
              variante="suave"
              aria-describedby={semInternet ? motivo : undefined}
              disabled={semInternet}
              onClick={(evento) => criar({ acionador: evento.currentTarget })}
            >
              Novo hábito
            </Botao>
          </div>
        ) : (
          <ul className="habitos-mosaico" aria-label={TITULO}>
            {rotina.habitos.map((habito, indice) => (
              <CartaoDoHabito
                key={habito.id}
                habito={habito}
                hoje={rotina.hoje}
                ilustrado={indice < 4}
                marcar={marcar}
              />
            ))}
          </ul>
        )}
      </Bloco>
      {criando && (
        <NovoHabito
          key={criando.abertura}
          acionador={criando.acionador}
          aoMudar={() => void revalidar()}
          aoFechar={() => encerrarCriacao(criando.abertura)}
        />
      )}
    </>
  );
}

/** O registro leva a leitura que o Painel acompanha sem conhecer hábitos. */
function useLeituraDoBloco() {
  const { rotina, demorado, tentarDeNovo, atualizadoEm } = useRotina();
  return {
    disponivel: Boolean(rotina),
    fuso: rotina?.fuso ?? null,
    demorado,
    tentarDeNovo,
    atualizadoEm,
  };
}

export const blocoDeHabitos = {
  id: "habitos",
  titulo: TITULO,
  Bloco: HabitosDoPainel,
  // A terceira linha acompanha Projetos na coluna larga.
  lugar: { coluna: "estreita" as const, ordem: 3 },
  acompanhamento: { consulta: CONSULTA, useLeitura: useLeituraDoBloco },
};
