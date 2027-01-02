import { useCliente, useConsulta } from "@app/cliente/interface";
import { Botao, Grupo } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { type CapasAchadas, type LivroLido, respostaCapas } from "../contrato.ts";
import { CapaImpressa, imagemDaCapa, useCapasDisponiveis } from "./capa-impressa.tsx";
import { type Escolha, usePortaDaFoto } from "./foto-livro.tsx";
import { abrirArquivo, type Fonte, liberar, RecortarFoto } from "./recortar-foto.tsx";

type Opcao = CapasAchadas["capas"][number];

function OpcaoDeCapa({
  item,
  escolher,
  ocupado,
}: {
  item: Opcao;
  escolher: () => void;
  ocupado: boolean;
}) {
  const [estado, carregar] = useState<"espera" | "pronta" | "erro">("espera");
  const foto = imagemDaCapa(item.cover_id, item.preview);
  const nome = [item.title, item.author, item.year].filter(Boolean).join(" · ");
  if (!foto || estado === "erro") return <span>{nome} · Imagem indisponível</span>;
  return (
    <Botao
      variante="contorno"
      aria-label={`Escolher capa de ${nome}`}
      disabled={ocupado || estado !== "pronta"}
      onClick={escolher}
    >
      <img src={foto} alt="" onLoad={() => carregar("pronta")} onError={() => carregar("erro")} />
      <span>{nome}</span>
    </Botao>
  );
}

export function EscolhaDeCapa({
  titulo,
  autor,
  escolha,
  mudar,
  busca,
  livro,
  owner,
  ocupado = false,
}: {
  titulo: string;
  autor: string;
  escolha: Escolha | undefined;
  mudar: (escolha: Escolha) => void;
  busca: boolean;
  livro?: LivroLido;
  owner?: string;
  ocupado?: boolean;
}) {
  const { dados, semInternet } = useCliente();
  const porta = usePortaDaFoto();
  const armazenamento = useConsulta<{ photo_available?: unknown } | null>("capaDoPainel", {
    somenteServico: true,
    mudaComDia: false,
  });
  const [abrindo, abrir] = useState(false);
  const [erro, avisar] = useState("");
  const [fonte, recortar] = useState<Fonte>();
  const original = useRef<Fonte | undefined>(undefined);
  const arquivo = useRef<HTMLInputElement>(null);
  const enviar = useRef<HTMLButtonElement>(null);
  const buscaBotao = useRef<HTMLButtonElement>(null);
  const sequencia = useRef(0);
  const [buscando, buscar] = useState(false);
  const [lenta, demorar] = useState(false);
  const [opcoes, mostrar] = useState<{ chave: string; resposta: CapasAchadas }>();
  const title = titulo.trim(),
    author = autor.trim();
  const chave = JSON.stringify([title, author]);
  const resultado = opcoes?.chave === chave ? opcoes.resposta : undefined;
  const online = useCapasDisponiveis() && busca && opcoes?.resposta.situacao !== "desligada";
  const foto = Boolean(
    porta &&
      (porta.local ||
        (!semInternet &&
          !porta.nativa?.semInternet &&
          !armazenamento.erro &&
          armazenamento.dados?.photo_available === true)),
  );
  const numero = escolha
    ? escolha.tipo === "internet"
      ? escolha.numero
      : null
    : (livro?.cover_id ?? null);
  const privada = escolha ? null : (livro?.photo_id ?? null);
  const previa = escolha?.tipo === "foto" ? escolha.foto.previa : undefined;
  const nome = previa || privada ? "Foto própria" : numero ? "Capa da internet" : "Capa ilustrada";
  const bloqueado = ocupado || abrindo;

  useEffect(
    () => () => {
      sequencia.current++;
      if (original.current) liberar(original.current);
    },
    [],
  );
  useEffect(() => {
    if (!buscando) return;
    const tempo = setTimeout(() => demorar(true), 2500);
    return () => clearTimeout(tempo);
  }, [buscando]);

  function escolher(valor: Escolha) {
    sequencia.current++;
    buscar(false);
    mostrar(undefined);
    avisar("");
    mudar(valor);
  }
  async function carregar(entrada?: File) {
    const pedido = ++sequencia.current;
    avisar("");
    abrir(true);
    buscar(false);
    mostrar(undefined);
    try {
      let lida: Fonte;
      if (entrada) lida = await abrirArquivo(entrada);
      else if (porta?.nativa) {
        const imagem = await porta.nativa.escolher(livro?.id ?? owner);
        if (!imagem) return;
        lida = {
          largura: imagem.width,
          altura: imagem.height,
          miniatura: imagem.thumbnail,
          nativa: { porta: porta.nativa, id: imagem.id },
        };
      } else return;
      if (pedido !== sequencia.current) {
        liberar(lida);
        return;
      }
      original.current = lida;
      recortar(lida);
    } catch (falha) {
      if (pedido === sequencia.current)
        avisar(
          falha instanceof Error && !(falha instanceof DOMException)
            ? falha.message
            : "Não foi possível abrir a imagem. Escolha outra foto.",
        );
    } finally {
      if (pedido === sequencia.current) abrir(false);
    }
  }
  async function procurar() {
    if (!title || buscando) return;
    const pedido = ++sequencia.current;
    buscar(true);
    demorar(false);
    avisar("");
    mostrar(undefined);
    try {
      const resposta = respostaCapas.parse(
        await dados.consultar("procurarCapas", { title, ...(author ? { author } : {}) }),
      );
      if (pedido === sequencia.current) mostrar({ chave, resposta });
    } catch {
      if (pedido === sequencia.current)
        mostrar({ chave, resposta: { situacao: "indisponivel", capas: [] } });
    } finally {
      if (pedido === sequencia.current) buscar(false);
    }
  }
  const dica = porta?.local
    ? " A capa ilustrada continua disponível."
    : foto
      ? " Você pode enviar uma foto."
      : " Você pode usar a capa ilustrada.";
  const estado = buscando
    ? lenta
      ? `A busca está demorando.${dica}`
      : "Buscando capas…"
    : resultado?.situacao === "indisponivel"
      ? `A busca está indisponível. Tente de novo.${dica}`
      : resultado?.situacao === "ok" && !resultado.capas.length
        ? `Nenhuma capa encontrada.${dica}`
        : resultado?.capas.length
          ? "Escolha uma das capas encontradas."
          : null;
  if (!online && !foto && !fonte) return null;
  return (
    <Grupo className="biblioteca-escolha-capa">
      <legend>Capa</legend>
      <div className="biblioteca-capa-escolhida">
        <div className="biblioteca-previa-capa">
          <CapaImpressa
            livro={{
              title: title || "Título",
              author: author || null,
              cover_id: numero,
              capa: numero ? `/api/v1/capas/${numero}` : null,
              photo_id: privada,
            }}
            previa={previa}
          />
          <small role="status">{nome}</small>
        </div>
        <div className="biblioteca-acoes-capa">
          {foto && (
            <>
              <input
                hidden
                type="file"
                aria-label="Escolher imagem JPEG ou PNG"
                accept="image/jpeg,image/png"
                ref={arquivo}
                onChange={(e) => {
                  const entrada = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (entrada) void carregar(entrada);
                }}
              />
              <Botao
                ref={enviar}
                variante="contorno"
                carregando={abrindo}
                disabled={ocupado}
                onClick={() => (porta?.nativa ? void carregar() : arquivo.current?.click())}
              >
                {porta?.local ? "Escolher foto" : "Enviar uma foto"}
              </Botao>
            </>
          )}
          {online && (
            <Botao
              ref={buscaBotao}
              variante="contorno"
              carregando={buscando}
              disabled={bloqueado || !title}
              onClick={() => void procurar()}
            >
              Buscar na internet
            </Botao>
          )}
          <Botao
            variante="texto"
            disabled={bloqueado}
            onClick={() => escolher({ tipo: "ilustrada" })}
          >
            Usar capa ilustrada
          </Botao>
        </div>
      </div>
      {online && (
        <p className="biblioteca-credito">
          {title ? "A busca envia título e autor à " : "Preencha o título para buscar na "}
          {porta?.local ? (
            "Open Library"
          ) : (
            <a href="https://openlibrary.org/" target="_blank" rel="noopener noreferrer">
              Open Library
            </a>
          )}
          .
        </p>
      )}
      {livro?.photo_id && escolha && <p>Ao salvar, a foto anterior será apagada.</p>}
      {erro && <p role="alert">{erro}</p>}
      <div role="status">{estado}</div>
      {online &&
        resultado?.capas.map((item) => (
          <OpcaoDeCapa
            key={item.cover_id}
            item={item}
            ocupado={bloqueado}
            escolher={() => {
              escolher({ tipo: "internet", numero: item.cover_id });
              buscaBotao.current?.focus();
            }}
          />
        ))}
      {fonte && enviar.current && (
        <RecortarFoto
          fonte={fonte}
          acionador={enviar.current}
          escolher={escolher}
          fechar={(aplicada) => {
            if (!aplicada || !fonte.nativa) liberar(fonte);
            original.current = undefined;
            recortar(undefined);
            enviar.current?.focus();
          }}
        />
      )}
    </Grupo>
  );
}
