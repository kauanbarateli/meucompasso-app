/**
 * A situação do serviço, para quem entrou e para quem não entrou: o que a operação desligou e a
 * previsão de volta. Montada no servidor, sem nada no navegador.
 */
import type { Desligamento } from "@app/servidor/interruptores";
import { Pagina } from "./legal/pagina-de-texto.tsx";

const QUANDO = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

export function PaginaDeSituacao({
  desligados,
  nomes,
  agora,
}: {
  /** Nulo: não deu para saber. */
  desligados: readonly Desligamento[] | null;
  nomes: Readonly<Record<string, string>>;
  agora: string;
}) {
  return (
    <Pagina titulo="Situação do serviço">
      <h1>Situação do serviço</h1>
      <section className="bloco">
        <h2>Agora</h2>
        {!desligados ? (
          <p>Não foi possível consultar a situação agora. Tente de novo em alguns minutos.</p>
        ) : !desligados.length ? (
          <p>Não há nada desligado pela operação.</p>
        ) : (
          <ul>
            {desligados.map(({ tipo, alvo, previsao }) => (
              <li key={`${tipo}:${alvo}`}>
                {nomes[alvo] ?? "Uma área do serviço"}: fora do ar.{" "}
                {Date.parse(previsao) > Date.parse(agora)
                  ? `Previsão de volta: ${QUANDO.format(new Date(previsao))}, horário de Brasília.`
                  : "A previsão passou e a volta ainda não tem hora."}
              </li>
            ))}
          </ul>
        )}
        <p>Consultado em {QUANDO.format(new Date(agora))}, horário de Brasília.</p>
      </section>
    </Pagina>
  );
}
