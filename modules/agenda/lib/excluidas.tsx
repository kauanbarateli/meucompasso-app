import { type Comando, criarOperacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import {
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
} from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";

const resposta = z.object({
  eventos: z.array(
    z.object({
      id: z.uuid(),
      nome: z.string(),
      tipo: z.enum(["evento", "reserva"]).optional(),
      version: z.number().int().positive(),
    }),
  ),
});

export function EventosExcluidos({ voltar }: { voltar: () => void }) {
  const cliente = useCliente();
  const porta = cliente.dados;
  const { dados, erro, tentarDeNovo, alterar } = useConsulta("eventosExcluidos", {
    mudaComDia: false,
    validar: (valor) => resposta.parse(valor),
  });
  const [enviando, ocupar] = useState(false);
  const [falha, avisarFalha] = useState("");
  const noAr = useRef(false);
  async function enviar(comando: Comando) {
    if (noAr.current) return false;
    noAr.current = true;
    ocupar(true);
    avisar("");
    avisarFalha("");
    try {
      const resposta = await porta.enviar(criarOperacao(comando, cliente));
      if (resposta.result === "applied") return true;
      avisarFalha("Não foi possível concluir. Confira a lista e tente de novo.");
    } catch {
      avisarFalha("A gravação não foi confirmada. Confira a lista e tente de novo.");
    } finally {
      noAr.current = false;
      ocupar(false);
    }
    tentarDeNovo();
    return false;
  }
  const [acionador, confirmar] = useState<HTMLElement | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const dialogo = useRef<HTMLDialogElement>(null);
  const cancelar = useRef<HTMLButtonElement>(null);
  const [aviso, avisar] = useState("");
  const total = dados?.eventos.length ?? 0;
  useEffect(() => {
    titulo.current?.focus();
  }, []);
  useEffect(() => {
    if (acionador) dialogo.current?.showModal();
  }, [acionador]);
  function atualizar(texto: string) {
    avisar(texto);
    tentarDeNovo();
    requestAnimationFrame(() => titulo.current?.focus());
  }
  async function esvaziar() {
    if (!dialogo.current?.open) return;
    const salvo = await enviar({
      command: "esvaziarEventosExcluidos",
      entity_id: porta.conta,
      observed_version: null,
      changes: {},
    });
    if (!salvo) return;
    dialogo.current?.close();
    alterar(() => ({ eventos: [] }));
    atualizar("Eventos excluídos apagados de vez.");
  }
  async function restaurar(evento: z.infer<typeof resposta>["eventos"][number]) {
    const salvo = await enviar({
      command: evento.tipo === "reserva" ? "restaurarReserva" : "restaurarEvento",
      entity_id: evento.id,
      observed_version: evento.version,
      changes: { deleted_version: { seen: evento.version, next: null } },
    });
    if (salvo) {
      alterar(({ eventos }) => ({ eventos: eventos.filter((item) => item.id !== evento.id) }));
      atualizar(`“${evento.nome}” voltou para a Agenda.`);
    }
  }
  return (
    <>
      <header className="agenda-cabecalho">
        <h1 tabIndex={-1} ref={titulo}>
          Excluídas
        </h1>
        <Botao variante="texto" disabled={enviando} onClick={voltar}>
          Voltar à agenda
        </Botao>
        {total > 0 && (
          <Botao
            variante="contorno"
            disabled={enviando || !!erro}
            onClick={(evento) => {
              avisarFalha("");
              confirmar(evento.currentTarget);
            }}
          >
            Esvaziar
          </Botao>
        )}
      </header>
      {erro && (
        <div className="agenda-aviso">
          <p role="alert">Não foi possível ler os eventos excluídos.</p>
          <Botao variante="texto" onClick={tentarDeNovo}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {!dados && !erro && <Esqueleto rotulo="Lendo eventos excluídos…" />}
      {aviso && <p role="status">{aviso}</p>}
      {falha && !acionador && (
        <p className="erro" role="alert">
          {falha}
        </p>
      )}
      {dados &&
        (total === 0 ? (
          <p className="agenda-semana-vazia">Nenhum evento excluído.</p>
        ) : (
          <ul className="agenda-excluidos" aria-label="Eventos excluídos">
            {dados.eventos.map((evento) => (
              <li key={evento.id}>
                <Icone nome={evento.tipo === "reserva" ? "tarefas" : "calendario"} />
                <span>{evento.nome}</span>
                <Botao
                  variante="suave"
                  disabled={enviando || !!erro}
                  aria-label={`Restaurar ${evento.nome}`}
                  onClick={() => void restaurar(evento)}
                >
                  Restaurar
                </Botao>
              </li>
            ))}
          </ul>
        ))}
      {acionador && (
        <Dialogo
          ref={dialogo}
          aria-labelledby="esvaziar-eventos"
          aria-describedby="efeito-eventos"
          acionador={acionador}
          focoInicialRef={cancelar}
          focoAlternativoRef={titulo}
          onClose={() => confirmar(null)}
          onCancel={(evento) => {
            if (noAr.current) evento.preventDefault();
          }}
        >
          <DialogoCabecalho>
            <h2 id="esvaziar-eventos">Esvaziar Excluídas?</h2>
          </DialogoCabecalho>
          <DialogoCorpo>
            <p id="efeito-eventos">
              {total === 1
                ? "O evento será apagado de vez."
                : `Os ${total} eventos serão apagados de vez.`}{" "}
              Isso não tem volta. As tarefas ficam guardadas.
            </p>
            {falha && (
              <p className="erro" role="alert">
                {falha}
              </p>
            )}
          </DialogoCorpo>
          <DialogoRodape>
            <Botao
              ref={cancelar}
              variante="texto"
              disabled={enviando}
              onClick={() => dialogo.current?.close()}
            >
              Cancelar
            </Botao>
            <Botao variante="perigo" carregando={enviando} onClick={esvaziar}>
              Esvaziar
            </Botao>
          </DialogoRodape>
        </Dialogo>
      )}
    </>
  );
}
