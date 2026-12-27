/** As que saíram da lista: arquivadas, que abrem como as outras, e Excluídas, por 30 dias. */
import { useCliente, useConsulta, useRevalidar } from "@app/cliente/interface";
import { Botao, Esqueleto } from "@app/ui";
import { type ReactNode, useEffect, useState } from "react";
import { type NotaNaLista, respostaExcluidas, respostaNotas } from "../contrato.ts";
import { restaurarNota, useComando } from "./comandos.ts";
import { quando, tituloNaLista } from "./textos.ts";

/** `marca` muda quando a lista comum muda: é quando vale ler de novo. */
export function Arquivadas({
  marca,
  cartao,
}: {
  marca: unknown;
  cartao: (nota: NotaNaLista) => ReactNode;
}) {
  const { dados: porta } = useCliente();
  const [notas, setNotas] = useState<NotaNaLista[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a marca é o aviso de releitura.
  useEffect(() => {
    let vigente = true;
    void porta
      .consultar("notas", { archived: "true" })
      .then((valor) => {
        if (!vigente) return;
        setNotas(respostaNotas.parse(valor).items);
        setFalhou(false);
      })
      .catch(() => vigente && setFalhou(true));
    return () => {
      vigente = false;
    };
  }, [porta, marca]);

  if (falhou) return <p role="alert">Não foi possível ler as arquivadas.</p>;
  if (!notas) return <Esqueleto rotulo="Carregando arquivadas" />;
  if (!notas.length) return <p>Nenhuma nota arquivada.</p>;
  return (
    <ul className="notas-cartoes" aria-label="Notas arquivadas">
      {notas.map(cartao)}
    </ul>
  );
}

export function Excluidas({
  agora,
  fuso,
  aoRestaurar,
}: {
  agora: () => string;
  fuso: string | undefined;
  aoRestaurar: (aviso: string) => void;
}) {
  const revalidar = useRevalidar();
  const { dados, erro, tentarDeNovo } = useConsulta("notasExcluidas", {
    mudaComDia: false,
    validar: (valor) => respostaExcluidas.parse(valor),
  });
  const { enviar, enviando } = useComando();

  if (!dados) {
    return erro ? (
      <>
        <p role="alert">Não foi possível ler as excluídas.</p>
        <Botao variante="contorno" onClick={tentarDeNovo}>
          Tentar de novo
        </Botao>
      </>
    ) : (
      <Esqueleto rotulo="Carregando excluídas" />
    );
  }

  return (
    <>
      <p>Ficam aqui por 30 dias e depois são apagadas.</p>
      {!dados.items.length && <p>Nada em Excluídas.</p>}
      <ul className="notas-cartoes" aria-label="Notas excluídas">
        {dados.items.map((nota) => {
          const titulo = tituloNaLista(nota.title, nota.first_line);
          return (
            <li key={nota.id} className="notas-excluida">
              <span className="notas-cartao-titulo">{titulo}</span>
              <span className="notas-cartao-caderno">
                {nota.notebook_name ?? "Notas rápidas"} · excluída{" "}
                {quando(nota.deleted_at, agora(), fuso)}
              </span>
              <Botao
                variante="contorno"
                aria-label={`Restaurar ${titulo}`}
                carregando={enviando}
                onClick={() => {
                  void enviar(restaurarNota(nota.id, nota.version)).then((motivo) => {
                    revalidar(["cadernos", "notas", "notasExcluidas"]);
                    aoRestaurar(
                      motivo ??
                        (nota.notebook_deleted
                          ? "Nota restaurada em Notas rápidas: o caderno não existe mais."
                          : "Nota restaurada."),
                    );
                  });
                }}
              >
                Restaurar
              </Botao>
            </li>
          );
        })}
      </ul>
      {dados.mais && <p>Aparecem as excluídas há menos tempo.</p>}
    </>
  );
}
