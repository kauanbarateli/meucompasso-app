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
import { respostaDosProjetos } from "../contrato.ts";
import { useEnvio } from "./envio.ts";
import { useProjetosNoMac } from "./no-mac.tsx";
import { AvisoDeFalha } from "./pecas.tsx";

const resposta = z.object({
  projetos: z.array(
    z.object({
      id: z.uuid(),
      nome: z.string(),
      version: z.number().int().positive(),
    }),
  ),
});

export function ProjetosExcluidos({ voltar }: { voltar: () => void }) {
  const local = useProjetosNoMac();
  const { dados: porta } = useCliente();
  const { dados, erro, tentarDeNovo, alterar } = useConsulta("projetosExcluidos", {
    mudaComDia: false,
    validar: (valor) => resposta.parse(valor),
  });
  const { enviar, enviando, falha, noAr } = useEnvio();
  const [acionador, confirmar] = useState<HTMLElement | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const dialogo = useRef<HTMLDialogElement>(null);
  const cancelar = useRef<HTMLButtonElement>(null);
  const [aviso, avisar] = useState("");
  const total = dados?.projetos.length ?? 0;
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
      command: "esvaziarProjetosExcluidos",
      entity_id: porta.conta,
      observed_version: null,
      changes: {},
    });
    if (!salvo) return;
    dialogo.current?.close();
    alterar(() => ({ projetos: [] }));
    atualizar("Projetos excluídos apagados de vez.");
    if (!local || !dados) return;
    // Só a exclusão definitiva libera a foto. Não remova a de um projeto
    // restaurado enquanto a lista estava aberta ou ainda no próximo lote.
    try {
      const ativos = respostaDosProjetos.parse(await porta.consultar("projetos"));
      const restantes = resposta.parse(await porta.consultar("projetosExcluidos"));
      const ficam = new Set([...ativos.projetos, ...restantes.projetos].map((item) => item.id));
      let pendente = false;
      for (const { id } of dados.projetos) {
        if (ficam.has(id)) continue;
        try {
          const fotos = local.fotos(id);
          const foto = await fotos.ler();
          if (foto) await fotos.remover(foto.id);
        } catch {
          pendente = true;
        }
      }
      if (pendente) avisar("Projetos apagados. Algumas fotos podem ter ficado no app.");
    } catch {
      avisar("Projetos apagados. Não foi possível conferir as fotos guardadas.");
    }
  }
  async function restaurar(projeto: z.infer<typeof resposta>["projetos"][number]) {
    const salvo = await enviar({
      command: "restaurarProjeto",
      entity_id: projeto.id,
      observed_version: projeto.version,
      changes: { deleted: { seen: true, next: false } },
    });
    if (salvo) {
      alterar(({ projetos }) => ({ projetos: projetos.filter((item) => item.id !== projeto.id) }));
      atualizar(`Projeto “${projeto.nome}” restaurado.`);
    }
  }
  return (
    <>
      <header className="projetos-cabecalho">
        <h1 tabIndex={-1} ref={titulo}>
          Excluídas
        </h1>
        <Botao variante="texto" onClick={voltar}>
          Todos os projetos
        </Botao>
        {total > 0 && (
          <Botao
            variante="contorno"
            disabled={enviando || !!erro}
            onClick={(evento) => confirmar(evento.currentTarget)}
          >
            Esvaziar
          </Botao>
        )}
      </header>
      {erro && (
        <AvisoDeFalha texto="Não foi possível ler os projetos excluídos." tentar={tentarDeNovo} />
      )}
      {!dados && !erro && <Esqueleto rotulo="Lendo projetos excluídos…" />}
      {aviso && <p role="status">{aviso}</p>}
      {falha && !acionador && (
        <p className="erro" role="alert">
          {falha}
        </p>
      )}
      {dados &&
        (total === 0 ? (
          <p className="projetos-vazio">Nenhum projeto excluído.</p>
        ) : (
          <ul className="projetos-arquivados projetos-excluidos" aria-label="Projetos excluídos">
            {dados.projetos.map((projeto) => (
              <li key={projeto.id}>
                <Icone nome="pasta" />
                <span>{projeto.nome}</span>
                <Botao
                  variante="suave"
                  disabled={enviando || !!erro}
                  aria-label={`Restaurar ${projeto.nome}`}
                  onClick={() => void restaurar(projeto)}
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
          aria-labelledby="esvaziar-projetos"
          aria-describedby="efeito-projetos"
          acionador={acionador}
          focoInicialRef={cancelar}
          focoAlternativoRef={titulo}
          onClose={() => confirmar(null)}
          onCancel={(evento) => {
            if (noAr.current) evento.preventDefault();
          }}
        >
          <DialogoCabecalho>
            <h2 id="esvaziar-projetos">Esvaziar Excluídas?</h2>
          </DialogoCabecalho>
          <DialogoCorpo>
            <p id="efeito-projetos">
              {total === 1
                ? "O projeto será apagado de vez."
                : `Os ${total} projetos serão apagados de vez.`}{" "}
              Isso não tem volta. As tarefas e notas ficam guardadas.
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
