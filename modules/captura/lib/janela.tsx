/** "Capturar", "Editar captura" e "Converter captura": uma janela só, sem abrir outra por cima. */
import { useCliente, useHistoricoDoDialogo, useProtegerRascunho } from "@app/cliente/interface";
import { AvisoDeRascunho, useRascunhoProtegido } from "@app/cliente/rascunhos-interface";
import {
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
} from "@app/ui";
import {
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { LIMITES } from "../contrato.ts";
import { converter, criar, editar, type Vista } from "./comandos.ts";
import {
  camposDoDestino,
  type DestinoNaTela,
  type ValoresDoDestino,
  valoresIniciais,
} from "./destinos.ts";
import { useEnvio } from "./envio.ts";

export type Modo =
  { tipo: "nova" } | { tipo: "editar"; captura: Vista } | { tipo: "converter"; captura: Vista };

/** O que aconteceu, para o aviso e para o Desfazer. */
export interface Feito {
  captura: Vista;
  destino: { tipo: DestinoNaTela; id: string } | null;
  modo: Modo["tipo"];
  nesteAparelho: boolean;
  /** Guardada, mas o destino não entrou. */
  recusa: string | null;
  falhaAoLimpar?: boolean;
}

const TITULOS = { nova: "Capturar", editar: "Editar captura", converter: "Converter captura" };

function recusaDoTexto(texto: string) {
  if (!texto.trim()) return "Escreva o que você quer guardar.";
  if (texto.includes("\u0000")) return "O texto tem um caractere que não pode ser guardado.";
  const letras = [...texto].length;
  return letras > LIMITES.texto
    ? `Use até ${LIMITES.texto.toLocaleString("pt-BR")} caracteres. Agora há ${letras.toLocaleString("pt-BR")}.`
    : null;
}

export function JanelaDeCaptura({
  modo,
  destinos,
  acionador,
  aoFeito,
  aoFechar,
}: {
  modo: Modo;
  destinos: readonly DestinoNaTela[];
  acionador: HTMLElement | null;
  aoFeito: (feito: Feito) => void;
  aoFechar: () => void;
}) {
  const { ids } = useCliente();
  const base = useId();
  const original = modo.tipo === "nova" ? "" : modo.captura.text;
  const [texto, setTexto] = useState(original);
  const [destino, setDestino] = useState<{ tipo: DestinoNaTela; id: string } | null>(null);
  const [valores, setValores] = useState<ValoresDoDestino>({});
  const [escolhendo, setEscolhendo] = useState(modo.tipo === "converter");
  const [perguntando, setPerguntando] = useState(false);
  const [copiado, setCopiado] = useState<string | null>(null);
  const [erro, setErro] = useState<{ campo: string; mensagem: string } | null>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const linhaDoDestino = useRef<HTMLButtonElement>(null);
  const primeiroDestino = useRef<HTMLButtonElement>(null);
  const continuar = useRef<HTMLButtonElement>(null);
  const feito = useRef<Feito | null>(null);
  // Um identificador por texto: o reenvio do mesmo não duplica, e texto mudado é outra captura.
  const novaId = useRef<{ texto: string; id: string } | null>(null);
  // Um por destino nesta janela: trocar e voltar não vira um segundo registro no reenvio.
  const idsDoDestino = useRef(new Map<string, string>());
  const { emOrdem, enviando, noAr } = useEnvio();

  const sujo =
    modo.tipo === "converter"
      ? destino !== null &&
        Object.entries(valoresIniciais(destino.tipo, original)).some(
          ([nome, valor]) => valores[nome] !== valor,
        )
      : texto !== original && (modo.tipo === "editar" || texto.trim() !== "");
  const sujoAgora = useRef(sujo);
  sujoAgora.current = sujo;
  useProtegerRascunho(sujo);
  const [versaoMudou, setVersaoMudou] = useState(false);
  const [quedaDeRede, setQuedaDeRede] = useState(false);
  const protegido = useRascunhoProtegido({
    tela: modo.tipo === "editar" ? "detalhe-captura" : "nova-captura",
    registro: modo.tipo === "editar" ? modo.captura.id : null,
    ativo: modo.tipo !== "converter",
    queda: quedaDeRede,
    atual:
      sujo && !versaoMudou && modo.tipo !== "converter"
        ? {
            tela: modo.tipo === "editar" ? "detalhe-captura" : "nova-captura",
            registro: modo.tipo === "editar" ? modo.captura.id : null,
            versao: modo.tipo === "editar" ? modo.captura.version : null,
            titulo: "",
            descricao: texto,
            prazo: null,
            hora: null,
          }
        : null,
    aoContinuar: (guardado) => {
      setTexto(guardado.descricao);
      if (modo.tipo === "editar" && modo.captura.version !== guardado.versao) setVersaoMudou(true);
      return true;
    },
  });

  const dialogoRef = useRef<HTMLDialogElement>(null);
  const convertendo = modo.tipo === "converter";
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
    // O foco é dito aqui: ao abrir, o navegador escolhe o primeiro botão da janela.
    (convertendo ? primeiroDestino : campo).current?.focus();
  }, [convertendo]);

  function perguntar() {
    if (noAr.current || perguntando) return;
    setPerguntando(true);
  }
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef,
    // Lido na hora do pedido: salvo, o fechamento vem antes de a janela se redesenhar.
    segurar: () => noAr.current || (sujoAgora.current && !feito.current),
    // Com texto por salvar, o Esc e o Voltar do navegador chegam aqui, e não à tecla da janela.
    aoImpedirVolta: () => voltar(),
    aoFechar() {
      if (feito.current) aoFeito(feito.current);
      aoFechar();
    },
  });
  const pedirFechamento = () => {
    if (noAr.current) return;
    if (sujoAgora.current) perguntar();
    else fechar();
  };

  // O foco segue o que a janela mostra: a pergunta, a escolha ou o texto.
  const passo = perguntando ? "pergunta" : escolhendo ? "destino" : "texto";
  const passoAnterior = useRef(passo);
  useLayoutEffect(() => {
    const antes = passoAnterior.current;
    passoAnterior.current = passo;
    if (antes === passo) return;
    if (passo === "pergunta") continuar.current?.focus();
    else if (passo === "destino") primeiroDestino.current?.focus();
    // Quem continua volta a escrever; quem volta da escolha, à linha do destino.
    else if (modo.tipo === "converter" || antes === "destino") linhaDoDestino.current?.focus();
    else {
      const alvo = campo.current;
      alvo?.focus();
      alvo?.setSelectionRange(alvo.value.length, alvo.value.length);
    }
  }, [passo, modo.tipo]);

  /** Escape volta um passo; no texto, pede para fechar. */
  function voltar() {
    if (noAr.current) return;
    if (perguntando) setPerguntando(false);
    else if (escolhendo && modo.tipo !== "converter") setEscolhendo(false);
    else if (escolhendo && destino) setEscolhendo(false);
    else pedirFechamento();
  }

  function escolher(tipo: DestinoNaTela) {
    const id = idsDoDestino.current.get(tipo.tipo) ?? ids.novo();
    idsDoDestino.current.set(tipo.tipo, id);
    setDestino({ tipo, id });
    setValores(valoresIniciais(tipo, texto));
    setErro(null);
    setEscolhendo(false);
  }

  async function salvar() {
    if (feito.current || versaoMudou) return;
    const recusa = modo.tipo === "converter" ? null : recusaDoTexto(texto);
    if (recusa) {
      setErro({ campo: "texto", mensagem: recusa });
      campo.current?.focus();
      return;
    }
    if (modo.tipo === "converter" && !destino) return;
    const lidos = destino && camposDoDestino(destino.tipo, valores);
    if (lidos && "erro" in lidos) {
      setErro({ campo: lidos.nome, mensagem: lidos.erro });
      document.getElementById(`${base}-${lidos.nome}`)?.focus();
      return;
    }
    setErro(null);

    let captura: Vista;
    if (modo.tipo === "nova") {
      if (novaId.current?.texto !== texto) novaId.current = { texto, id: ids.novo() };
      captura = { id: novaId.current.id, version: 1, text: texto };
    } else captura = modo.captura;

    const comandos = [];
    if (modo.tipo === "nova") comandos.push(criar(captura.id, texto));
    if (modo.tipo === "editar" && texto !== original) {
      comandos.push(editar(captura, { text: { seen: original, next: texto } }));
    }
    if (destino && lidos) {
      comandos.push(converter(captura, destino.tipo.tipo, destino.id, lidos.campos));
    }
    const resultado = comandos.length ? await emOrdem(comandos) : { tipo: "aplicado" as const };
    if (!resultado) return;
    // Sem resposta a janela fica: salvar de novo repete as mesmas operações.
    // Recusado o destino, a captura já está guardada, e a janela fecha dizendo isso.
    const guardou =
      resultado.tipo !== "nao_entrou" ||
      (modo.tipo === "nova" && resultado.passo > 0 && !resultado.semResposta);
    if (!guardou) {
      if (resultado.tipo === "nao_entrou" && resultado.semResposta) setQuedaDeRede(true);
      setErro({ campo: "envio", mensagem: resultado.mensagem });
      return;
    }
    const recusaDoServico = resultado.tipo === "nao_entrou" ? resultado.mensagem : null;
    const limpouRascunho = await protegido.finalizar();
    feito.current = {
      captura: { ...captura, text: texto },
      destino: recusaDoServico ? null : destino,
      modo: modo.tipo,
      nesteAparelho: resultado.tipo === "neste_aparelho",
      recusa: recusaDoServico,
      falhaAoLimpar: !limpouRascunho,
    };
    fechar();
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado("Texto copiado.");
    } catch {
      campo.current?.select();
      setCopiado("Não foi possível copiar. O texto está selecionado.");
    }
  }

  const titulo = `${base}-titulo`;
  const erroDoEnvio = erro?.campo === "envio" ? erro.mensagem : null;
  return (
    <Dialogo
      ref={dialogoRef}
      aria-labelledby={titulo}
      className="captura-janela"
      acionador={acionador}
      focoInicialRef={modo.tipo === "converter" ? primeiroDestino : campo}
      // O fechamento passa pelo histórico, que também o segura durante o envio.
      onCancel={(evento) => {
        evento.preventDefault();
        voltar();
      }}
      onClose={finalizar}
      // Tratado na tecla: o navegador fecha sozinho no segundo Escape seguido.
      onKeyDown={(evento: KeyboardEvent<HTMLDialogElement>) => {
        if (evento.key === "Escape") {
          evento.preventDefault();
          voltar();
        } else if (evento.key === "Enter" && (evento.metaKey || evento.ctrlKey) && !perguntando) {
          evento.preventDefault();
          void salvar();
        }
      }}
    >
      <form
        noValidate
        onSubmit={(evento: FormEvent) => {
          evento.preventDefault();
          void salvar();
        }}
      >
        <DialogoCabecalho>
          <h2 id={titulo}>{TITULOS[modo.tipo]}</h2>
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            aria-label="Fechar"
            onClick={pedirFechamento}
          >
            <Icone nome="fechar" />
          </Botao>
        </DialogoCabecalho>

        {perguntando && (
          <>
            <DialogoCorpo>
              <p role="alert">Descartar o que você escreveu?</p>
            </DialogoCorpo>
            <DialogoRodape>
              <Botao variante="texto" ref={continuar} onClick={() => setPerguntando(false)}>
                Continuar escrevendo
              </Botao>
              <Botao
                variante="contorno"
                onClick={() =>
                  void (async () => {
                    if (!(await protegido.finalizar())) {
                      setErro({
                        campo: "envio",
                        mensagem:
                          "Não foi possível apagar o rascunho. Tente de novo antes de fechar.",
                      });
                      setPerguntando(false);
                      return;
                    }
                    sujoAgora.current = false;
                    fechar();
                  })()
                }
              >
                Descartar
              </Botao>
            </DialogoRodape>
          </>
        )}

        <DialogoCorpo hidden={perguntando || !escolhendo}>
          {modo.tipo === "converter" && <p className="captura-texto">{original}</p>}
          <ul className="captura-destinos" aria-label="Destinos">
            {destinos.map((opcao, posicao) => (
              <li key={opcao.tipo}>
                <button
                  type="button"
                  ref={posicao === 0 ? primeiroDestino : undefined}
                  onClick={() => escolher(opcao)}
                >
                  <Icone nome={opcao.icone} />
                  <span>{opcao.rotulo}</span>
                  <Icone nome="avancar" />
                </button>
              </li>
            ))}
          </ul>
        </DialogoCorpo>
        {(modo.tipo !== "converter" || destino) && (
          <DialogoRodape hidden={perguntando || !escolhendo}>
            <Botao variante="texto" onClick={() => setEscolhendo(false)}>
              Voltar
            </Botao>
          </DialogoRodape>
        )}

        <DialogoCorpo hidden={perguntando || escolhendo}>
          {modo.tipo !== "converter" && protegido.porta && <AvisoDeRascunho estado={protegido} />}
          {versaoMudou && (
            <section aria-label="Comparar captura">
              <p>A captura mudou desde o rascunho. Texto atual:</p>
              <p>{original}</p>
              <p>Seu rascunho está no campo abaixo. Escolha qual texto manter.</p>
              <Botao type="button" onClick={() => setVersaoMudou(false)}>
                Usar meu texto
              </Botao>
              <Botao
                type="button"
                onClick={() => {
                  setTexto(original);
                  setVersaoMudou(false);
                  void protegido.descartar();
                }}
              >
                Manter texto atual
              </Botao>
            </section>
          )}
          {modo.tipo === "converter" ? (
            <p className="captura-texto">{original}</p>
          ) : (
            <div className="captura-campo">
              <label htmlFor={`${base}-texto`}>O que você quer guardar?</label>
              <textarea
                id={`${base}-texto`}
                ref={campo}
                rows={5}
                value={texto}
                aria-invalid={erro?.campo === "texto" || undefined}
                aria-describedby={erro?.campo === "texto" ? `${base}-texto-erro` : undefined}
                onChange={(evento) => {
                  setTexto(evento.currentTarget.value);
                  if (erro) setErro(null);
                }}
              />
              {erro?.campo === "texto" && (
                <p id={`${base}-texto-erro`} className="captura-erro" role="alert">
                  {erro.mensagem}
                </p>
              )}
            </div>
          )}
          {modo.tipo !== "editar" && destinos.length > 0 && (
            <div className="captura-destino">
              <Botao variante="texto" ref={linhaDoDestino} onClick={() => setEscolhendo(true)}>
                {destino ? `Destino: ${destino.tipo.rotulo}` : "Escolher destino"}
              </Botao>
              {destino && modo.tipo === "nova" && (
                <Botao
                  variante="texto"
                  onClick={() => {
                    setDestino(null);
                    linhaDoDestino.current?.focus();
                  }}
                >
                  Sem destino
                </Botao>
              )}
            </div>
          )}
          {destino && destino.tipo.campos.length > 0 && (
            <fieldset className="captura-campos">
              <legend>{destino.tipo.rotulo}</legend>
              <p>O texto fica guardado na captura.</p>
              {destino.tipo.campos.map((definicao) => (
                <Campo
                  key={definicao.nome}
                  id={`${base}-${definicao.nome}`}
                  rotulo={definicao.rotulo}
                  type={definicao.tipo === "data" ? "date" : undefined}
                  inputMode={
                    definicao.tipo === "numero"
                      ? "numeric"
                      : definicao.tipo === "dinheiro"
                        ? "decimal"
                        : undefined
                  }
                  maxLength={definicao.maximo}
                  autoComplete="off"
                  erro={erro?.campo === definicao.nome ? erro.mensagem : undefined}
                  value={valores[definicao.nome] ?? ""}
                  onChange={(evento) => {
                    const valor = evento.currentTarget.value;
                    setValores((atual) => ({ ...atual, [definicao.nome]: valor }));
                    if (erro) setErro(null);
                  }}
                />
              ))}
            </fieldset>
          )}
          {erroDoEnvio && (
            <p className="captura-erro" role="alert">
              {erroDoEnvio}
            </p>
          )}
          {/* Sem onde guardar e sem rede, copiar é o que leva o texto embora. */}
          {erroDoEnvio && modo.tipo !== "converter" && (
            <div>
              <Botao variante="texto" onClick={() => void copiar()}>
                Copiar texto
              </Botao>
              <p role="status">{copiado}</p>
            </div>
          )}
        </DialogoCorpo>
        <DialogoRodape hidden={perguntando || escolhendo}>
          <Botao variante="texto" onClick={pedirFechamento}>
            Cancelar
          </Botao>
          <Botao
            type="submit"
            variante="principal"
            carregando={enviando}
            disabled={modo.tipo === "converter" && !destino}
          >
            {modo.tipo === "converter" ? "Converter" : "Salvar"}
          </Botao>
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}
