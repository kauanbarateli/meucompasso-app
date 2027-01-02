import { lerProduto } from "@app/base/produto";
import { ObrasDaNota } from "@app/biblioteca/interface";
import { useRevalidar } from "@app/cliente/interface";
import { notasDoMac, type PastaDeNotas } from "@app/cliente/mac";
import { type ExtraDaNota, TelaNotas, useEdicoes } from "@app/notas/interface";
import { ProjetosDoRegistro } from "@app/projetos/interface";
import { Botao, Esqueleto, Icone } from "@app/ui";
import {
  Activity,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import "./notas.css";

type Estado = PastaDeNotas["estado"] | "erro" | "lendo";

const book: ExtraDaNota = { id: "biblioteca", Acao: ObrasDaNota };
const extras: ExtraDaNota[] = [
  { id: "projetos", Acao: ({ nota }) => <ProjetosDoRegistro tipo="nota" id={nota.id} /> },
];
export function NotasLocais({
  openBook,
  antesDeSair,
  visivel,
  projetos,
  nota,
  voltar,
}: {
  openBook: ((id: string) => void) | undefined;
  antesDeSair: RefObject<(() => Promise<boolean>) | null>;
  visivel: boolean;
  projetos: boolean;
  nota: string | undefined;
  voltar: (() => void) | undefined;
}) {
  const [pasta] = useState(() => notasDoMac());
  const [estado, definir] = useState<Estado>("lendo");
  const [ocupado, ocupar] = useState(false);
  const [erro, avisar] = useState(false);
  const [revisao, atualizar] = useState(0);
  const geracao = useRef(0);
  const { notas } = useEdicoes();
  const revalidar = useRevalidar();
  const rapida = useRef<(() => Promise<boolean>) | null>(null);
  const [falhouAoSair, bloquear] = useState(false);

  // A janela espera o recibo de todas as edições, inclusive fora da área visível.
  useLayoutEffect(() => {
    async function salvar() {
      try {
        if (rapida.current && !(await rapida.current())) return false;
        for (const { salvamento } of notas.values()) {
          if (salvamento.pendente() || salvamento.situacao() === "salvando")
            await salvamento.salvarJa();
        }
        return [...notas.values()].every(
          ({ salvamento }) => !salvamento.pendente() && salvamento.situacao() !== "salvando",
        );
      } catch {
        return false;
      }
    }
    let fechamento: Promise<boolean> | undefined;
    antesDeSair.current = () => {
      fechamento ??= salvar().then((ok) => {
        fechamento = undefined;
        bloquear(!ok);
        return ok;
      });
      return fechamento;
    };
    const gravar = () => void antesDeSair.current?.();
    window.addEventListener("pagehide", gravar);
    return () => {
      window.removeEventListener("pagehide", gravar);
      antesDeSair.current = null;
    };
  }, [antesDeSair, notas]);

  const conferir = useCallback(
    async (escolher = false) => {
      const vez = ++geracao.current;
      avisar(false);
      if (escolher) ocupar(true);
      try {
        const atual = escolher ? await pasta.escolher() : await pasta.situacao();
        if (geracao.current !== vez || !atual) return;
        // Uma nota rápida ainda existe só no diálogo. Antes de desmontá-lo,
        // leve o texto às edições pendentes mesmo se a pasta estiver fora.
        if (atual.estado !== "disponivel" && rapida.current) {
          const salva = await rapida.current();
          if (geracao.current !== vez) return;
          if (!salva) bloquear(true);
        }
        definir(atual.estado);
        if (atual.estado === "disponivel") {
          revalidar(["cadernos", "notas", "notasExcluidas"]);
          atualizar((v) => v + 1);
        }
      } catch {
        if (geracao.current !== vez) return;
        if (escolher) avisar(true);
        else definir("erro");
      } finally {
        if (escolher) ocupar(false);
      }
    },
    [pasta, revalidar],
  );
  useEffect(() => {
    if (!visivel) return;
    const mudou = () => void conferir();
    mudou();
    const parar = pasta.observar(mudou);
    window.addEventListener("focus", mudou);
    return () => {
      parar();
      window.removeEventListener("focus", mudou);
    };
  }, [conferir, pasta, visivel]);

  const pronta = estado === "disponivel";
  useLayoutEffect(() => {
    if (visivel && estado !== "lendo" && document.activeElement === document.body)
      document.querySelector<HTMLElement>("#notas h1")?.focus();
  }, [estado, visivel]);
  const ausente = estado === "ausente";
  const falha = estado === "erro";
  return (
    <>
      {falhouAoSair && (
        <div role="alert" className="notas-saida">
          Ainda há texto por salvar. A janela continua aberta.
          <Botao variante="contorno" onClick={() => void antesDeSair.current?.()}>
            Tentar salvar
          </Botao>
        </div>
      )}
      <Activity mode={visivel ? "visible" : "hidden"}>
        <main
          className="casca-conteudo"
          id="notas"
          onClickCapture={(event) => {
            if (!openBook || !(event.target instanceof Element)) return;
            const id = event.target.closest("a[data-work]")?.getAttribute("data-work");
            if (!id) return;
            event.preventDefault();
            event.stopPropagation();
            openBook(id);
          }}
        >
          {pronta ? (
            <TelaNotas
              extras={[...(projetos ? extras : []), ...(openBook ? [book] : [])]}
              vinculada={nota}
              voltarAoProjeto={voltar}
              arquivos={{
                revisao,
                rapida,
                mostrar: pasta.mostrar,
                abrirFora: async (caminho) => {
                  if ("abrirFora" in pasta && typeof pasta.abrirFora === "function")
                    return pasta.abrirFora(caminho);
                  throw new Error("Abertura indisponível.");
                },
                indisponivel: () => void conferir(),
              }}
            />
          ) : (
            <div className="notas notas-escolher">
              <header className="notas-topo">
                <h1 tabIndex={-1}>Notas</h1>
                {voltar && (
                  <Botao variante="texto" onClick={voltar}>
                    Voltar ao projeto
                  </Botao>
                )}
              </header>
              {estado === "lendo" ? (
                <Esqueleto rotulo="Procurando a pasta das notas" />
              ) : (
                <section aria-labelledby="escolha-pasta">
                  <Icone nome="pasta" tamanho={20} />
                  <h2 id="escolha-pasta">
                    {ausente
                      ? "A pasta das notas não foi encontrada"
                      : falha
                        ? "Não foi possível acessar a pasta"
                        : "Onde guardar suas notas?"}
                  </h2>
                  <p>
                    {ausente || falha ? (
                      "Reconecte o disco ou escolha a pasta das notas de novo."
                    ) : (
                      <>Escolha uma pasta ou crie “{lerProduto().nomeCurto} Notas”.</>
                    )}
                  </p>
                  <p>Os arquivos .md não são cifrados e abrem em qualquer editor de texto.</p>
                  <div>
                    <Botao carregando={ocupado} onClick={() => void conferir(true)}>
                      Escolher pasta
                    </Botao>
                    {(ausente || falha) && (
                      <Botao variante="texto" disabled={ocupado} onClick={() => void conferir()}>
                        Tentar de novo
                      </Botao>
                    )}
                  </div>
                  {erro && <p role="alert">Não foi possível abrir a pasta. Tente de novo.</p>}
                </section>
              )}
            </div>
          )}
        </main>
      </Activity>
    </>
  );
}
