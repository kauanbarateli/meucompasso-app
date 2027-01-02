import {
  type Comando,
  criarOperacao,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import { useCliente, useJanelaAberta } from "@app/cliente/interface";
import {
  avisoSemConcluir,
  avisoSemServico,
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  Icone,
} from "@app/ui";
import { tipoDeGravura } from "@app/ui/gravuras";
import { type CoordenadasDoRecorte, calcularRecorte } from "@app/ui/recorte-de-imagem";
import { useEffect, useRef, useState } from "react";
import { escolherCapa } from "../dominio.ts";
import "./topo.css";

const nomes = {
  gravura_1: "Gravura 1",
  gravura_2: "Gravura 2",
  farol: "Farol",
  dunas: "Dunas",
  aurora: "Aurora",
  trem: "Trem",
  garca: "Garça",
  baloes: "Balões",
  casario: "Casario",
  baleia: "Baleia",
  sem_imagem: "Sem imagem",
  foto_propria: "Foto própria",
};
type Escolha = keyof typeof nomes;
type Foco = { focus_x: number; focus_y: number };
type Leitura = {
  id: string;
  version: number;
  choice: Escolha;
  photo_available: boolean;
  cover: Foco & { image_id: string | null };
  photo: (Foco & { image_id: string }) | null;
};
type Consulta = {
  dados: Leitura | undefined;
  erro: unknown;
  ler(): Leitura | undefined;
  revalidar(): Promise<void>;
  tentarDeNovo(): void;
};
type Nativa = { id: string; width: number; height: number; thumbnail: string };
type Recorte = {
  semInternet: boolean;
  escolher(): Promise<Nativa | null>;
  descartar(id: string): Promise<void>;
  enviar(
    id: string,
    area: CoordenadasDoRecorte,
    sinal: AbortSignal,
    avisar: (texto: string) => void,
  ): Promise<{ id: string; transferencia: string }>;
};
// O Painel não importa o módulo de conta. A casca entrega o bloco já ligado à conta atual.
export type CapaDoTopo = {
  imagem: string | null;
  gravura?: (escolha: Escolha) => string;
  foco: Foco;
  consulta?: Consulta;
  porta?: {
    enviar?(arquivo: File): Promise<string>;
    ler(id: string, sinal: AbortSignal): Promise<string>;
    recorteNativo?: Recorte;
    guardarMiniatura?(
      id: string,
      transferencia: string,
      versao: number,
      foco: { x: number; y: number },
    ): Promise<void>;
  } | null;
};

export function gravuraDoTopo(capa: CapaDoTopo | undefined, escolha: Escolha) {
  return capa?.gravura?.(escolha) ?? tipoDeGravura(escolha === "gravura_2" ? escolha : "gravura_1");
}

export function EditorDoTopo({ capa, consulta }: { capa: CapaDoTopo; consulta: Consulta }) {
  const janela = useJanelaAberta<{ acionador: HTMLElement; lido: Leitura }>();
  const [aviso, avisar] = useState("");
  const lido = consulta.dados;
  const titulo = consulta.erro ? "Tentar ler a imagem do topo novamente" : "Imagem do topo";
  return (
    <>
      <Botao
        variante="suave"
        className="botao-icone topo-abrir"
        title={titulo}
        aria-label={titulo}
        disabled={!lido && !consulta.erro}
        onClick={(e) => {
          if (consulta.erro) {
            consulta.tentarDeNovo();
            return;
          }
          if (lido) {
            avisar("");
            janela.abrir({ acionador: e.currentTarget, lido });
          }
        }}
      >
        <svg
          aria-hidden="true"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="var(--mc-traco-imagem-topo)"
          strokeLinejoin="round"
        >
          <title>Imagem do topo</title>
          <rect x="3" y="3" width="18" height="18" rx="3" />
          <circle cx="9" cy="9" r="2" />
          <path d="M3 18l5-5 3 3 5-6 5 5" />
        </svg>
      </Botao>
      {aviso && (
        <span role="status" className="topo-aviso">
          {aviso}
        </span>
      )}
      {consulta.erro != null && (
        <span role="alert" className="leitor">
          Não foi possível carregar a imagem do topo.
        </span>
      )}
      {janela.montar(({ acionador, lido }, fechar) => (
        <JanelaDoTopo {...{ acionador, lido, capa, consulta, fechar, avisar }} />
      ))}
    </>
  );
}

const limitar = (n: number) => Math.min(1, Math.max(0, n));
const centro = { x: 0.5, y: 0.5 };
const proporcao = 1224 / 198;
type ImagemLocal = {
  width: number;
  height: number;
  thumbnail: string;
  id?: string;
  arquivo?: File;
};

// O site só mostra imagem `data:` ou do armazenamento: um endereço `blob:` ficaria em branco.
function reduzirParaPrevia(bitmap: ImageBitmap) {
  const escala = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
  const tela = document.createElement("canvas");
  tela.width = Math.max(1, Math.round(bitmap.width * escala));
  tela.height = Math.max(1, Math.round(bitmap.height * escala));
  const desenho = tela.getContext("2d");
  if (!desenho) throw new Error("Não foi possível preparar a imagem.");
  desenho.fillStyle = "white";
  desenho.fillRect(0, 0, tela.width, tela.height);
  desenho.drawImage(bitmap, 0, 0, tela.width, tela.height);
  return tela.toDataURL("image/jpeg", 0.9);
}

// O serviço guarda foco, não ampliação. Com zoom, o recorte escolhido vira o novo arquivo.
async function prepararArquivo(imagem: ImagemLocal, area: CoordenadasDoRecorte, zoom: number) {
  if (!imagem.arquivo) throw new Error("Escolha uma foto.");
  if (zoom === 1) return imagem.arquivo;
  const bitmap = await createImageBitmap(imagem.arquivo);
  const tela = document.createElement("canvas");
  tela.width = 2448;
  tela.height = 396;
  try {
    const desenho = tela.getContext("2d");
    if (!desenho) throw new Error("Não foi possível preparar a imagem.");
    desenho.fillStyle = "white";
    desenho.fillRect(0, 0, tela.width, tela.height);
    desenho.drawImage(
      bitmap,
      area.x * bitmap.width,
      area.y * bitmap.height,
      area.width * bitmap.width,
      area.height * bitmap.height,
      0,
      0,
      tela.width,
      tela.height,
    );
  } finally {
    bitmap.close();
  }
  const dados = await new Promise<Blob | null>((resolve) =>
    tela.toBlob(resolve, "image/jpeg", 0.94),
  );
  if (!dados) throw new Error("Não foi possível preparar a imagem.");
  return new File([dados], "topo.jpg", { type: "image/jpeg" });
}

function JanelaDoTopo({
  acionador,
  lido,
  capa,
  consulta,
  fechar,
  avisar,
}: {
  acionador: HTMLElement;
  lido: Leitura;
  capa: CapaDoTopo;
  consulta: Consulta;
  fechar(): void;
  avisar: (texto: string) => void;
}) {
  const cliente = useCliente();
  const dialogo = useRef<HTMLDialogElement>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const porta = capa.porta;
  const nativa = porta?.recorteNativo;
  const offline = !!nativa?.semInternet;
  const [base, definirBase] = useState(lido);
  const [escolha, escolher] = useState<Escolha>(escolherCapa(lido).escolha);
  const [amostra, definirAmostra] = useState<ImagemLocal | null>(null);
  const [guardada, definirGuardada] = useState<string | null>(capa.imagem);
  const [medida, medir] = useState({ width: 1224, height: 198 });
  const [zoom, ampliar] = useState(1);
  const [posicao, mover] = useState(centro);
  const [ocupado, ocupar] = useState(false);
  const [confirmando, confirmar] = useState(false);
  const [erro, falhou] = useState("");
  const [progresso, informar] = useState("");
  const arraste = useRef<{ x: number; y: number; inicio: typeof centro } | null>(null);
  const controle = useRef<AbortController | null>(null);
  const pendente = useRef<Operacao | null>(null);
  const envio = useRef<{ id: string; transferencia?: string } | null>(null);
  const foto = escolha === "foto_propria";
  const previa = amostra?.thumbnail ?? guardada;
  const dimensao = amostra ?? medida;
  const area = calcularRecorte(
    dimensao.width,
    dimensao.height,
    proporcao,
    zoom,
    posicao.x,
    posicao.y,
  );
  const novoFoco = () => ({
    focus_x: Math.round((area.x + area.width / 2) * 10000),
    focus_y: Math.round((area.y + area.height / 2) * 10000),
  });
  const mudouFoco = useRef(false);
  const propria = base.photo_available && consulta.dados?.photo_available;
  useEffect(() => {
    dialogo.current?.showModal();
    const sinal = new AbortController();
    controle.current = sinal;
    return () => sinal.abort();
  }, []);
  const idGuardado = base.photo?.image_id;
  useEffect(() => {
    if (!idGuardado || !propria || !porta || !foto || amostra) return;
    if (
      capa.imagem &&
      capa.foco &&
      base.cover.image_id === idGuardado &&
      consulta.dados?.cover.image_id === idGuardado
    ) {
      definirGuardada(capa.imagem);
      return;
    }
    const cancelamento = new AbortController();
    void porta
      .ler(idGuardado, cancelamento.signal)
      .then((dados) => {
        if (!cancelamento.signal.aborted) definirGuardada(dados);
      })
      .catch(() => {
        if (!cancelamento.signal.aborted)
          falhou("Não foi possível mostrar a prévia da foto guardada.");
      });
    return () => cancelamento.abort();
  }, [
    idGuardado,
    propria,
    porta,
    foto,
    amostra,
    base.cover.image_id,
    capa.imagem,
    capa.foco,
    consulta.dados?.cover.image_id,
  ]);
  useEffect(() => {
    if (amostra || !base.photo) return;
    const original = calcularRecorte(medida.width, medida.height, proporcao, 1, 0, 0);
    const eixo = (f: number, tamanho: number) =>
      tamanho >= 1 ? 0.5 : limitar((f / 10000 - tamanho / 2) / (1 - tamanho));
    mover({
      x: eixo(base.photo.focus_x, original.width),
      y: eixo(base.photo.focus_y, original.height),
    });
  }, [base.photo, medida, amostra]);
  const portaAtual = useRef(nativa);
  portaAtual.current = nativa;
  useEffect(
    () => () => {
      if (amostra?.id) void portaAtual.current?.descartar(amostra.id).catch(() => {});
    },
    [amostra],
  );

  async function selecionar(arquivo?: File) {
    if (offline || ocupado) return;
    ocupar(true);
    falhou("");
    try {
      let nova: ImagemLocal | null = null;
      if (nativa) nova = await nativa.escolher();
      else if (arquivo) {
        if (
          !["image/jpeg", "image/png"].includes(arquivo.type) ||
          arquivo.size < 1 ||
          arquivo.size > 10_000_000
        )
          throw new Error("Escolha uma imagem JPEG ou PNG de até 10 MB.");
        const bitmap = await createImageBitmap(arquivo);
        try {
          const { width, height } = bitmap;
          if (width < 1224) throw new Error("Use uma imagem com pelo menos 1.224 px de largura.");
          if (width > 16384 || height > 16384 || width * height > 50_000_000)
            throw new Error("Escolha uma imagem menor.");
          nova = { width, height, arquivo, thumbnail: reduzirParaPrevia(bitmap) };
        } finally {
          bitmap.close();
        }
      }
      if (!nova) return;
      if (controle.current?.signal.aborted) {
        if (nova.id) await nativa?.descartar(nova.id);
        return;
      }
      envio.current = null;
      definirAmostra(nova);
      ampliar(1);
      mover(centro);
      escolher("foto_propria");
    } catch (e) {
      falhou(e instanceof Error ? e.message : "Não foi possível abrir a foto.");
    } finally {
      ocupar(false);
    }
  }
  function procurar() {
    if (nativa) void selecionar();
    else entrada.current?.click();
  }
  async function salvar(apagar = false) {
    if (ocupado) return;
    ocupar(true);
    falhou("");
    informar("");
    try {
      let mudanca: Pick<Comando, "command" | "changes">;
      if (apagar && idGuardado) {
        mudanca = {
          command: "apagarFotoDaCapa",
          changes: { photo_id: { seen: idGuardado, next: null } },
        };
      } else if (foto && (amostra || mudouFoco.current)) {
        if (!propria) throw new Error("A foto própria não está disponível nesta conta.");
        if (offline)
          throw new Error(
            avisoSemConcluir("Conecte-se à internet para enviar ou reposicionar a foto."),
          );
        const sinal = controle.current?.signal;
        if (!sinal) return;
        if (amostra && !envio.current) {
          if (amostra.id && nativa)
            envio.current = await nativa.enviar(amostra.id, area, sinal, informar);
          else if (porta?.enviar)
            envio.current = { id: await porta.enviar(await prepararArquivo(amostra, area, zoom)) };
        }
        if (sinal.aborted) return;
        const id = envio.current?.id ?? idGuardado;
        if (!id || (amostra && !envio.current)) throw new Error("Escolha uma foto para enviar.");
        const foco =
          amostra && (zoom > 1 || nativa) ? { focus_x: 5000, focus_y: 5000 } : novoFoco();
        mudanca = {
          command: "alterarCapaDoPainel",
          changes: { cover: { seen: base.cover, next: { image_id: id, ...foco } } },
        };
      } else {
        if (foto && (!idGuardado || !propria)) throw new Error("Escolha uma foto para enviar.");
        mudanca = {
          command: "escolherCapaDoPainel",
          changes: { choice: { seen: base.choice, next: escolha } },
        };
      }
      const comando = { ...mudanca, entity_id: base.id, observed_version: base.version };
      const anterior = pendente.current;
      const op =
        anterior &&
        anterior.observed_version === base.version &&
        anterior.command === comando.command &&
        JSON.stringify(anterior.changes) === JSON.stringify(comando.changes)
          ? anterior
          : criarOperacao(comando, cliente);
      pendente.current = op;
      let aviso = "";
      let conflito = false;
      try {
        const recibo = await cliente.dados.enviar(op);
        pendente.current = null;
        if (recibo.result === "conflict") conflito = true;
        else if (recibo.result !== "applied")
          throw new Error(recibo.message ?? "Não foi possível salvar.");
      } catch (e) {
        if (!(e instanceof FalhaGuardadaNaFila)) throw e;
        aviso = "Salvo neste Mac. A conta será atualizada quando houver internet.";
      } finally {
        await consulta.revalidar();
      }
      const atual = consulta.ler();
      if (conflito) {
        if (atual) {
          definirBase(atual);
          escolher(escolherCapa(atual).escolha);
        }
        definirAmostra(null);
        definirGuardada(null);
        envio.current = null;
        mudouFoco.current = false;
        confirmar(false);
        ampliar(1);
        throw new Error(
          "A imagem mudou em outro aparelho. Confira a escolha atual antes de aplicar.",
        );
      }
      const arquivo = envio.current;
      if (foto && !apagar && arquivo?.transferencia && atual?.cover.image_id === arquivo.id) {
        try {
          await porta?.guardarMiniatura?.(arquivo.id, arquivo.transferencia, atual.version, {
            x: 5000,
            y: 5000,
          });
        } catch {
          aviso = "Foto salva. A miniatura ainda não está disponível sem internet.";
        }
      }
      avisar(aviso);
      dialogo.current?.close();
    } catch (e) {
      falhou(e instanceof Error ? e.message : "Não foi possível salvar a imagem. Tente de novo.");
    } finally {
      ocupar(false);
      informar("");
    }
  }
  function ajustar(x: number, y: number) {
    if (ocupado || offline) return;
    mudouFoco.current = true;
    envio.current = null;
    mover({ x: limitar(x), y: limitar(y) });
  }
  return (
    <Dialogo
      ref={dialogo}
      acionador={acionador}
      aria-label="Imagem do topo"
      className="topo-janela"
      onClose={fechar}
      onCancel={(e) => {
        if (ocupado) e.preventDefault();
      }}
    >
      <DialogoCabecalho>
        <h2>Imagem do topo</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        {confirmando ? (
          <div className="topo-edicao">
            <h3>Apagar a foto da conta?</h3>
            <p>
              Você perderá a foto guardada. Se estiver em uso, a primeira gravura ocupará o lugar
              dela.
            </p>
            <div className="topo-acoes">
              <Botao variante="contorno" disabled={ocupado} onClick={() => confirmar(false)}>
                Voltar
              </Botao>
              <Botao variante="horizonte" disabled={ocupado} onClick={() => void salvar(true)}>
                Confirmar exclusão
              </Botao>
            </div>
          </div>
        ) : (
          <div className="topo-edicao">
            {propria && (
              <>
                {" "}
                {!nativa && (
                  <input
                    hidden
                    ref={entrada}
                    type="file"
                    accept="image/jpeg,image/png"
                    aria-label="Escolher imagem JPEG ou PNG"
                    onChange={(e) => {
                      const arquivo = e.currentTarget.files?.[0];
                      e.currentTarget.value = "";
                      if (arquivo) void selecionar(arquivo);
                    }}
                  />
                )}
              </>
            )}
            <div className="topo-opcoes">
              {(Object.keys(nomes) as Escolha[])
                .filter((op) => op !== "foto_propria" || propria)
                .map((op) => (
                  <button
                    type="button"
                    key={op}
                    aria-pressed={escolha === op}
                    disabled={ocupado}
                    onClick={() => {
                      escolher(op);
                      falhou("");
                      if (op === "foto_propria" && !idGuardado && !amostra) procurar();
                    }}
                  >
                    {op !== "sem_imagem" && op !== "foto_propria" ? (
                      <img alt="" src={gravuraDoTopo(capa, op)} />
                    ) : (
                      <span aria-hidden="true">{op === "sem_imagem" ? "∅" : "+"}</span>
                    )}
                    {escolha === op && <Icone nome="concluido" tamanho={16} />}
                    {nomes[op]}
                  </button>
                ))}
            </div>
            {propria && foto ? (
              <>
                <p>JPEG ou PNG de até 10 MB e pelo menos 1.224 px de largura.</p>
                {previa && (
                  <button
                    type="button"
                    className="topo-previa"
                    disabled={ocupado || offline}
                    aria-label="Reposicionar foto com as setas"
                    aria-describedby="instrucoes-topo"
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture(e.pointerId);
                      arraste.current = { x: e.clientX, y: e.clientY, inicio: posicao };
                    }}
                    onLostPointerCapture={() => {
                      arraste.current = null;
                    }}
                    onPointerMove={(e) => {
                      const a = arraste.current;
                      if (!a || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                      const caixa = e.currentTarget.getBoundingClientRect();
                      ajustar(
                        area.width >= 1
                          ? 0.5
                          : a.inicio.x -
                              ((e.clientX - a.x) * area.width) / caixa.width / (1 - area.width),
                        area.height >= 1
                          ? 0.5
                          : a.inicio.y -
                              ((e.clientY - a.y) * area.height) / caixa.height / (1 - area.height),
                      );
                    }}
                    onKeyDown={(e) => {
                      const passo = e.shiftKey ? 0.1 : 0.02;
                      if (!["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown"].includes(e.key))
                        return;
                      e.preventDefault();
                      ajustar(
                        posicao.x +
                          (e.key === "ArrowRight" ? passo : e.key === "ArrowLeft" ? -passo : 0),
                        posicao.y +
                          (e.key === "ArrowDown" ? passo : e.key === "ArrowUp" ? -passo : 0),
                      );
                    }}
                  >
                    <img
                      src={previa}
                      draggable={false}
                      alt=""
                      onLoad={(e) =>
                        medir({
                          width: e.currentTarget.naturalWidth,
                          height: e.currentTarget.naturalHeight,
                        })
                      }
                      style={{
                        "--recorte-largura": 100 / area.width,
                        "--recorte-altura": 100 / area.height,
                        "--recorte-esquerda": (100 * area.x) / area.width,
                        "--recorte-topo": (100 * area.y) / area.height,
                      }}
                    />
                  </button>
                )}
                {previa && (
                  <p id="instrucoes-topo">
                    {offline
                      ? avisoSemServico("Conecte-se para mudar o enquadramento.")
                      : "Arraste ou use as setas. Segure Shift para mover mais."}
                  </p>
                )}
                {amostra && (
                  <label>
                    Zoom · {Math.round(zoom * 100)}%
                    <input
                      type="range"
                      min="1"
                      max="3"
                      step=".05"
                      disabled={ocupado || offline}
                      value={zoom}
                      onChange={(e) => {
                        envio.current = null;
                        ampliar(e.currentTarget.valueAsNumber);
                      }}
                    />
                  </label>
                )}
                <Botao
                  variante="contorno"
                  disabled={ocupado || offline || (!nativa && !porta?.enviar)}
                  onClick={procurar}
                >
                  {idGuardado || amostra ? "Escolher outra foto" : "Escolher imagem"}
                </Botao>
                {idGuardado && (
                  <p>
                    {amostra
                      ? "Aplicar substitui a foto guardada."
                      : "Para ampliar, escolha o arquivo original novamente."}
                  </p>
                )}
                {offline && (
                  <p>{avisoSemServico("O envio de uma nova foto precisa de internet.")}</p>
                )}
              </>
            ) : (
              <div className="topo-amostra">
                {escolha !== "sem_imagem" && !foto && (
                  <img alt="" src={gravuraDoTopo(capa, escolha)} />
                )}
              </div>
            )}
            <div className="topo-acoes">
              {propria && idGuardado && (
                <Botao variante="texto" disabled={ocupado} onClick={() => confirmar(true)}>
                  Apagar foto
                </Botao>
              )}
              <Botao variante="texto" disabled={ocupado} onClick={() => dialogo.current?.close()}>
                Cancelar
              </Botao>
              <Botao
                variante="principal"
                disabled={ocupado || (foto && (!propria || (!amostra && !idGuardado)))}
                onClick={() => void salvar()}
              >
                Aplicar
              </Botao>
            </div>
          </div>
        )}
        {erro && <p role="alert">{erro}</p>}
        {ocupado && <p role="status">{progresso || "Aguarde…"}</p>}
      </DialogoCorpo>
    </Dialogo>
  );
}
