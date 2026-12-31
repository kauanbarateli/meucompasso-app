/** O bloco "Hábitos" do Painel: só o dia de hoje muda nele. */
import { useCliente } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone } from "@app/ui";
import { useId } from "react";
import { PRECISA_DE_INTERNET, useHabitosNoMac } from "./escrita-no-mac.tsx";
import { NovoHabito, useAbertura } from "./janelas.tsx";
import {
  Avisos,
  CaixaDoDia,
  ENDERECO,
  IconeDoHabito,
  Pendencias,
  SemLeitura,
  TITULO,
} from "./pecas.tsx";
import { comecaEm } from "./textos.ts";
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
      <Bloco titulo={TITULO} icone="alvo" className="habitos-do-painel" acao={verHabitos}>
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
          <div className="habitos-panorama">
            <p className="habitos-andamento">
              <svg viewBox="0 0 40 40" width="38" height="38" aria-hidden="true">
                <title>Semana</title>
                <circle
                  cx="20"
                  cy="20"
                  r="17"
                  fill="none"
                  stroke="var(--mc-superficie-divisor)"
                  strokeWidth="var(--mc-traco-trilha-semana)"
                />
                <circle
                  cx="20"
                  cy="20"
                  r="17"
                  fill="none"
                  stroke="var(--mc-acao-horizonte)"
                  strokeWidth="var(--mc-traco-progresso-semana)"
                  strokeLinecap="round"
                  pathLength="100"
                  strokeDasharray={`${total ? Math.min(100, (feitos * 100) / total) : 0} 100`}
                  transform="rotate(-90 20 20)"
                />
              </svg>
              {total ? `${feitos} de ${total} na semana` : "Sem meta nesta semana"}
            </p>
            <ul aria-label={TITULO}>
              {rotina.habitos.map((habito) => {
                const hoje = habito.dias.find((d) => d.dia === rotina.hoje);
                const feito = hoje?.situacao === "marcado";
                return (
                  <li key={habito.id} data-feito={feito}>
                    <IconeDoHabito habito={habito} />
                    <div className="habitos-lista-habito">
                      <strong>{habito.nome}</strong>
                      <span>
                        {habito.pausado
                          ? "Pausado"
                          : habito.comecaEm
                            ? comecaEm(habito.comecaEm)
                            : feito
                              ? "Feito hoje"
                              : hoje?.fora
                                ? "Folga hoje"
                                : "Hoje"}{" "}
                        · {habito.feitas} de {habito.meta} na semana
                      </span>
                    </div>
                    {hoje && (
                      <CaixaDoDia
                        habito={habito}
                        dia={hoje}
                        hoje={rotina.hoje}
                        podeMudar
                        marcar={marcar}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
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
