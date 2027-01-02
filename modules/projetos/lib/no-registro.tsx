/** Do lado do registro: em que projetos ele está, e vincular ou desvincular por ali. */
import { useCliente } from "@app/cliente/interface";
import { Botao, CampoEscolha, Esqueleto } from "@app/ui";
import { useId, useRef, useState } from "react";
import { useAbrirDestino } from "./abrir.ts";
import { useProjetosDoRegistro } from "./consultar.ts";
import { useEnvio } from "./envio.ts";
import { Moldura } from "./janelas.tsx";
import { useProjetosNoMac } from "./no-mac.tsx";
import { AvisoDeFalha } from "./pecas.tsx";

export function ProjetosDoRegistro({ tipo, id }: { tipo: string; id: string }) {
  const base = useId();
  const { ids } = useCliente();
  const { lido, erro, reler } = useProjetosDoRegistro(tipo, id);
  const [escolhido, setEscolhido] = useState("");
  const [desligado, setDesligado] = useState<{ id: string; version: number } | null>(null);
  const { enviar, enviando, falha } = useEnvio();
  const local = useProjetosNoMac();
  const abrir = useAbrirDestino();

  // O que o serviço não conhece, como a nota que ainda não saiu deste aparelho, não se vincula.
  if (erro === "ausente" || lido === null) return null;
  if (erro === "falha")
    return <AvisoDeFalha texto="Não foi possível ler os projetos." tentar={reler} />;
  if (!lido) return <Esqueleto rotulo="Lendo os projetos…" anunciar={false} />;

  const ligados = lido.projetos.filter((projeto) => projeto.ligacao);
  const livres = lido.projetos.filter((projeto) => !projeto.ligacao);

  async function ligar() {
    if (!escolhido) return;
    const recibo = await enviar({
      command: "vincularRegistro",
      entity_id: ids.novo(),
      observed_version: null,
      changes: { project: { next: escolhido }, kind: { next: tipo }, target: { next: id } },
    });
    if (recibo) setEscolhido("");
    reler();
  }
  async function desligar({ id: vinculo, version }: { id: string; version: number }) {
    const recibo = await enviar({
      command: "desvincularRegistro",
      entity_id: vinculo,
      observed_version: version,
      changes: {},
    });
    if (recibo?.version) setDesligado({ id: vinculo, version: recibo.version });
    reler();
  }
  async function refazer() {
    if (!desligado) return;
    const recibo = await enviar({
      command: "refazerVinculo",
      entity_id: desligado.id,
      observed_version: desligado.version,
      changes: { removed: { seen: true, next: false } },
    });
    if (recibo) setDesligado(null);
    reler();
  }

  return (
    <section className="projetos-do-registro" aria-label="Projetos">
      {ligados.length > 0 && (
        <ul className="projetos-arquivados">
          {ligados.map((projeto) => (
            <li key={projeto.id}>
              <a
                href={`/projetos?projeto=${projeto.id}`}
                onClick={
                  local
                    ? (event) => {
                        event.preventDefault();
                        local.abrir(projeto.id, tipo === "nota" ? { nota: id } : undefined);
                      }
                    : abrir(`/projetos?projeto=${projeto.id}`)
                }
              >
                {projeto.nome}
              </a>
              <Botao
                variante="texto"
                disabled={enviando}
                aria-label={`Desvincular de ${projeto.nome}`}
                onClick={() => projeto.ligacao && void desligar(projeto.ligacao)}
              >
                Desvincular
              </Botao>
            </li>
          ))}
        </ul>
      )}
      {livres.length > 0 ? (
        <div className="projetos-vincular">
          <CampoEscolha
            id={`${base}-projeto`}
            rotulo="Vincular a um projeto"
            value={escolhido}
            disabled={enviando}
            onChange={(evento) => setEscolhido(evento.currentTarget.value)}
          >
            <option value="">Escolha um projeto</option>
            {livres.map((projeto) => (
              <option key={projeto.id} value={projeto.id}>
                {projeto.nome}
              </option>
            ))}
          </CampoEscolha>
          <Botao variante="suave" disabled={!escolhido || enviando} onClick={() => void ligar()}>
            Vincular
          </Botao>
        </div>
      ) : (
        ligados.length === 0 && <p className="projetos-vazio">Nenhum projeto disponível.</p>
      )}
      <div className="projetos-desfazer">
        {desligado && (
          <>
            <span role="status">Vínculo removido. O original continua.</span>
            <Botao variante="suave" disabled={enviando} onClick={() => void refazer()}>
              Desfazer
            </Botao>
          </>
        )}
      </div>
      {falha && (
        <p role="alert" className="erro">
          {falha}
        </p>
      )}
    </section>
  );
}

/** Para as telas sem detalhe próprio do registro, como a lista do Drive. */
export function JanelaDoRegistro({
  tipo,
  id,
  nome,
  acionador,
  aoFechar,
}: {
  tipo: string;
  id: string;
  nome: string;
  acionador: HTMLElement;
  aoFechar: () => void;
}) {
  const noAr = useRef(false);
  return (
    <Moldura
      titulo="Projetos"
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={() => {}}
      rodape={(fechar) => (
        <Botao variante="suave" onClick={fechar}>
          Fechar
        </Botao>
      )}
    >
      <p>{nome}</p>
      <ProjetosDoRegistro tipo={tipo} id={id} />
    </Moldura>
  );
}
