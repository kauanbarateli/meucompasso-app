import { useCliente } from "@app/cliente/interface";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { HorarioDaSemana } from "./semana.ts";

const respostaFotoDoParticipante = z.object({
  foto: z
    .object({ tipo: z.enum(["image/png", "image/jpeg"]), dados: z.base64().max(350_000) })
    .nullable(),
});

type Fonte = NonNullable<HorarioDaSemana["external"]>["sources"][number];
let emCurso = 0;
const espera: (() => void)[] = [];
async function reservar() {
  if (emCurso >= 4) {
    await new Promise<void>((resolve) => espera.push(resolve));
    return;
  }
  emCurso += 1;
}
function liberar() {
  const proximo = espera.shift();
  if (proximo) proximo();
  else emCurso -= 1;
}
function iniciais(nome: string | null) {
  const partes = nome?.trim().split(/\s+/).filter(Boolean) ?? [];
  return (
    [partes[0]?.[0], partes.length > 1 ? partes.at(-1)?.[0] : null]
      .filter(Boolean)
      .join("")
      .toUpperCase() || "?"
  );
}

function Pessoa({ fonte, indice, visivel }: { fonte: Fonte; indice: number; visivel: boolean }) {
  const cliente = useCliente();
  const pessoa = fonte.attendees[indice];
  const [revisao, setRevisao] = useState(0);
  const [foto, setFoto] = useState<{
    conta: string;
    conexao: string;
    evento: string;
    indice: number;
    nome: string;
    endereco: string;
    dados: string;
  } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revisão renova a leitura quando a memória expira.
  useEffect(() => {
    setFoto(null);
    if (!visivel || !pessoa?.name || !pessoa.email) return;
    const nome = pessoa.name;
    const endereco = pessoa.email;
    let vigente = true;
    let esgotado = false;
    const controle = new AbortController();
    const apagar = (dados: unknown) => {
      if (
        !dados ||
        typeof dados !== "object" ||
        !("conta" in dados) ||
        !("conexao" in dados) ||
        dados.conta !== cliente.dados.conta ||
        dados.conexao !== fonte.connection_id
      )
        return;
      vigente = false;
      controle.abort();
      setFoto(null);
    };
    const limpar = (evento: Event) => apagar((evento as CustomEvent<unknown>).detail);
    const canal =
      typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("agenda:fotos-limpas");
    if (canal) canal.onmessage = (evento) => apagar(evento.data);
    window.addEventListener("agenda:fotos-limpas", limpar);
    const expirar = window.setTimeout(() => {
      const renovar = vigente;
      esgotado = true;
      vigente = false;
      setFoto(null);
      if (renovar) setRevisao((atual) => atual + 1);
    }, 120_000);
    const prazo = window.setTimeout(() => {
      vigente = false;
      controle.abort();
    }, 2_000);
    void (async () => {
      await reservar();
      try {
        if (!vigente) return;
        const resposta = respostaFotoDoParticipante.safeParse(
          await cliente.dados.consultar(
            "fotoDoParticipante",
            {
              conexao: fonte.connection_id,
              evento: fonte.event_id,
              indice: String(indice),
            },
            { somenteServico: true, sinal: controle.signal },
          ),
        );
        if (vigente && !esgotado && resposta.success && resposta.data.foto)
          setFoto({
            conta: cliente.dados.conta,
            conexao: fonte.connection_id,
            evento: fonte.event_id,
            indice,
            nome,
            endereco,
            dados: `data:${resposta.data.foto.tipo};base64,${resposta.data.foto.dados}`,
          });
      } catch {
        /* Iniciais são a alternativa quando a origem não responde. */
      } finally {
        liberar();
        window.clearTimeout(prazo);
      }
    })();
    return () => {
      vigente = false;
      controle.abort();
      window.clearTimeout(expirar);
      window.clearTimeout(prazo);
      window.removeEventListener("agenda:fotos-limpas", limpar);
      canal?.close();
    };
  }, [
    cliente.dados,
    fonte.connection_id,
    fonte.event_id,
    indice,
    pessoa?.name,
    pessoa?.email,
    revisao,
    visivel,
  ]);
  return (
    <span className="agenda-pessoa" role="img" aria-label={pessoa?.name || "Participante"}>
      {visivel &&
      foto?.conta === cliente.dados.conta &&
      foto.conexao === fonte.connection_id &&
      foto.evento === fonte.event_id &&
      foto.indice === indice &&
      foto.nome === pessoa?.name &&
      foto.endereco === pessoa?.email ? (
        <img src={foto.dados} alt="" onError={() => setFoto(null)} />
      ) : (
        iniciais(pessoa?.name ?? null)
      )}
    </span>
  );
}

export function Participantes({
  ocorrencia,
  limite,
}: {
  ocorrencia: HorarioDaSemana;
  limite: 3 | 4;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visivel, setVisivel] = useState(false);
  const fonte = ocorrencia.external?.sources.find((item) => item.event_id === ocorrencia.event_id);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a origem pode ganhar participantes depois da primeira leitura.
  useEffect(() => {
    const elemento = ref.current;
    if (!elemento) return;
    const observador = new IntersectionObserver(([entrada]) =>
      setVisivel(Boolean(entrada?.isIntersecting)),
    );
    observador.observe(elemento);
    return () => observador.disconnect();
  }, [fonte?.event_id, fonte?.attendees.length]);
  if (!fonte?.attendees.length) return null;
  const numero = Math.max(0, fonte.attendees.length - limite);
  return (
    <span ref={ref} className="agenda-pessoas" data-painel={limite === 3 || undefined}>
      {fonte.attendees.slice(0, limite).map((pessoa, indice) => (
        <Pessoa
          // biome-ignore lint/suspicious/noArrayIndexKey: a posição faz parte do pedido e uma mudança invalida a foto.
          key={`${indice}:${pessoa.name ?? ""}`}
          fonte={fonte}
          indice={indice}
          visivel={visivel}
        />
      ))}
      {fonte.attendees_incomplete ? (
        <span>e outros</span>
      ) : numero > 0 ? (
        <span>+{numero}</span>
      ) : null}
    </span>
  );
}
