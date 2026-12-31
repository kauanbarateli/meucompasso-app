/** "Capturar", "Editar captura" e "Converter captura": uma janela só, sem abrir outra por cima. */
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useHistoricoDoDialogo, useProtegerRascunho } from "@app/cliente/interface";
import { AvisoDeRascunho, useRascunhoProtegido } from "@app/cliente/rascunhos-interface";
import {
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
} from "@app/ui";
import {
  type FormEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useImperativeHandle,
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
import { capturaGuardada, useEnvio } from "./envio.ts";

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
  /** O texto que a captura já tinha antes desta janela. Ausente, ela nasceu aqui. */
  jaHavia?: string | undefined;
  /** O informado no destino que o serviço não gravou, porque a captura já tinha virado algo. */
  naoGravado?: Record<string, string | number | null> | undefined;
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
  janelaRef,
  modo,
  destinos,
  acionador,
  aoFeito,
  aoFechar,
}: {
  /** Quem monta sabe por ela se a janela ainda está aberta. */
  janelaRef: RefObject<HTMLDialogElement | null>;
  modo: Modo;
  destinos: readonly DestinoNaTela[];
  acionador: HTMLElement | null;
  aoFeito: (feito: Feito) => void;
  aoFechar: () => void;
}) {
  const { ids, dados: porta } = useCliente();
  const base = useId();
  const original = modo.tipo === "nova" ? "" : modo.captura.text;
  const [texto, setTexto] = useState(original);
  const [destino, setDestino] = useState<{ tipo: DestinoNaTela; id: string } | null>(null);
  const [valores, setValores] = useState<ValoresDoDestino>({});
  // Só durante esta janela. Mudar de destino e voltar preserva os campos editados.
  const camposPorDestino = useRef(new Map<string, ValoresDoDestino>());
  const [escolhendo, setEscolhendo] = useState(modo.tipo === "converter");
  const [perguntando, setPerguntando] = useState(false);
  const [copiado, setCopiado] = useState<string | null>(null);
  const [erro, setErro] = useState<{ campo: string; mensagem: string } | null>(null);
  const [dadosDasOpcoes, setDadosDasOpcoes] = useState<Record<string, unknown>>({});
  const [erroDasOpcoes, setErroDasOpcoes] = useState(false);
  useEffect(() => {
    const consultas = [
      ...new Set(
        (destino?.tipo.campos ?? []).flatMap((campo) =>
          campo.opcoes?.consulta ? [campo.opcoes.consulta] : [],
        ),
      ),
    ];
    if (!consultas.length) {
      setDadosDasOpcoes({});
      setErroDasOpcoes(false);
      return;
    }
    let vale = true;
    setDadosDasOpcoes({});
    setErroDasOpcoes(false);
    void Promise.all(
      consultas.map(async (consulta) => [consulta, await porta.consultar(consulta)] as const),
    )
      .then((lidas) => {
        if (vale) setDadosDasOpcoes(Object.fromEntries(lidas));
      })
      .catch(() => {
        if (vale) setErroDasOpcoes(true);
      });
    return () => {
      vale = false;
    };
  }, [destino?.tipo, porta]);
  const campo = useRef<HTMLTextAreaElement>(null);
  const linhaDoDestino = useRef<HTMLButtonElement>(null);
  const primeiroDestino = useRef<HTMLButtonElement>(null);
  const continuar = useRef<HTMLButtonElement>(null);
  const feito = useRef<Feito | null>(null);
  // Sorteados uma vez por janela, e guardados com o rascunho: salvar de novo, até depois de
  // recarregar, fala da mesma captura e do mesmo destino, e não cria outro.
  const sorteados = useRef<{ captura: string; destino: string } | null>(null);
  const identificadores = () => {
    sorteados.current ??= { captura: ids.novo(), destino: ids.novo() };
    return sorteados.current;
  };
  /** O texto que já saiu para criar a captura, e se ela pode ter saído antes desta janela. */
  const enviado = useRef<string | null>(null);
  const retomado = useRef(false);
  /** Os textos que esta janela já mandou gravar: um deles na captura guardada é obra daqui. */
  const enviados = useRef(new Set<string>());
  const jaHavia = useRef<string | null>(null);
  /** Lendo a captura guardada: o que se digitasse agora ficaria fora do que vai ser gravado. */
  const conferindo = useRef(false);
  const [aConferir, setAConferir] = useState(false);
  const [, redesenhar] = useState(0);
  /** Deixa como está a captura destes identificadores: o texto daqui vira outra. */
  const outraCaptura = () => {
    const novos = { captura: ids.novo(), destino: ids.novo() };
    sorteados.current = novos;
    enviado.current = null;
    retomado.current = false;
    enviados.current.clear();
    jaHavia.current = null;
    setDestino((antes) => antes && { ...antes, id: novos.destino });
    // O rascunho guardado passa a levar os identificadores novos.
    redesenhar((vez) => vez + 1);
  };
  const { emOrdem, enviando, noAr } = useEnvio();

  const textoMudou =
    modo.tipo !== "converter" &&
    texto !== original &&
    (modo.tipo === "editar" || texto.trim() !== "");
  const camposMudaram =
    destino !== null &&
    Object.entries(valoresIniciais(destino.tipo, texto)).some(
      ([nome, valor]) => valores[nome] !== valor,
    );
  const sujo = textoMudou || camposMudaram || camposPorDestino.current.size > 0;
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
      textoMudou && !versaoMudou
        ? {
            tela: modo.tipo === "editar" ? "detalhe-captura" : "nova-captura",
            registro: modo.tipo === "editar" ? modo.captura.id : null,
            versao: modo.tipo === "editar" ? modo.captura.version : null,
            titulo: "",
            descricao: texto,
            prazo: null,
            hora: null,
            ...(modo.tipo === "nova" && { envio: identificadores() }),
          }
        : null,
    aoContinuar: (guardado) => {
      const { envio } = guardado;
      if (envio && "captura" in envio) {
        sorteados.current = envio;
        retomado.current = true;
        setDestino((antes) => antes && { ...antes, id: envio.destino });
      }
      setTexto(guardado.descricao);
      if (modo.tipo === "editar" && modo.captura.version !== guardado.versao) setVersaoMudou(true);
      return true;
    },
  });

  const dialogoRef = useRef<HTMLDialogElement>(null);
  useImperativeHandle(janelaRef, () => dialogoRef.current as HTMLDialogElement, []);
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
    segurar: () => noAr.current || conferindo.current || (sujoAgora.current && !feito.current),
    // Com texto por salvar, o Esc e o Voltar do navegador chegam aqui, e não à tecla da janela.
    aoImpedirVolta: () => voltar(),
    aoFechar() {
      if (feito.current) aoFeito(feito.current);
      aoFechar();
    },
  });
  const pedirFechamento = () => {
    if (noAr.current || conferindo.current) return;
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
    if (noAr.current || conferindo.current) return;
    if (perguntando) setPerguntando(false);
    else if (escolhendo && modo.tipo !== "converter") setEscolhendo(false);
    else if (escolhendo && destino) setEscolhendo(false);
    else pedirFechamento();
  }

  function lembrarCampos() {
    if (!destino) return;
    if (camposMudaram) camposPorDestino.current.set(destino.tipo.tipo, valores);
    else camposPorDestino.current.delete(destino.tipo.tipo);
  }

  function escolher(tipo: DestinoNaTela) {
    lembrarCampos();
    setDestino({ tipo, id: identificadores().destino });
    setValores(camposPorDestino.current.get(tipo.tipo) ?? valoresIniciais(tipo, texto));
    camposPorDestino.current.delete(tipo.tipo);
    setErro(null);
    setEscolhendo(false);
  }

  async function salvar() {
    if (feito.current || versaoMudou || conferindo.current) return;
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
    let guardada: Awaited<ReturnType<typeof capturaGuardada>>;
    /** Lida, e não está entre as que existem. */
    let ausente = false;
    if (modo.tipo === "nova") {
      // O mesmo texto repete as mesmas operações. Outro texto, ou o rascunho retomado, pode achar
      // a captura já criada, e criar de novo seria recusado.
      if (enviado.current !== texto && (retomado.current || enviado.current !== null)) {
        conferindo.current = true;
        setAConferir(true);
        try {
          guardada = await capturaGuardada(porta, identificadores().captura);
          ausente = !guardada;
        } catch (falha) {
          // Sem ter enviado nada daqui, criar às cegas poderia passar por cima do que há lá.
          if (enviado.current === null) {
            setQuedaDeRede(true);
            setErro({
              campo: "envio",
              mensagem:
                falha instanceof FalhaDeDados
                  ? falha.message
                  : "Não foi possível conferir a captura. Tente de novo.",
            });
            return;
          }
        } finally {
          conferindo.current = false;
          setAConferir(false);
        }
      }
      if (guardada && enviado.current === null) jaHavia.current ??= guardada.text;
      // Mudada depois por outra mão: nunca se grava por cima.
      if (
        guardada &&
        !guardada.convertida &&
        guardada.version > 1 &&
        guardada.text !== texto &&
        !enviados.current.has(guardada.text)
      ) {
        outraCaptura();
        guardada = undefined;
      }
      const id = identificadores().captura;
      captura = { id, version: guardada?.version ?? 1, text: guardada?.text ?? texto };
    } else captura = modo.captura;
    // Lido dos identificadores: podem ter acabado de ser trocados.
    const alvo = destino && { ...destino, id: identificadores().destino };

    const comandos = [];
    if (modo.tipo === "nova" && !guardada) {
      enviado.current = texto;
      comandos.push(criar(captura.id, texto));
    }
    // Já convertida, o serviço recusa o texto novo, e a janela fica com ele.
    const antes = modo.tipo === "editar" ? original : guardada?.text;
    if (antes !== undefined && texto !== antes) {
      comandos.push(editar(captura, { text: { seen: antes, next: texto } }));
    }
    if (alvo && lidos) {
      comandos.push(converter(captura, alvo.tipo.tipo, alvo.id, lidos.campos));
    }
    enviados.current.add(texto);
    const resultado = comandos.length
      ? await emOrdem(comandos)
      : { tipo: "aplicado" as const, semGravar: false };
    if (!resultado) return;
    // Excluída, o identificador dela não volta a servir.
    if (
      ausente &&
      resultado.tipo === "nao_entrou" &&
      !resultado.semResposta &&
      comandos[resultado.passo]?.command === "criarCaptura"
    ) {
      outraCaptura();
      return salvar();
    }
    // Sem resposta a janela fica: salvar de novo repete as mesmas operações.
    // Recusado o destino, a captura já está guardada, e a janela fecha dizendo isso.
    const guardou =
      resultado.tipo !== "nao_entrou" ||
      (modo.tipo === "nova" &&
        comandos[resultado.passo]?.command === "converterCaptura" &&
        !resultado.semResposta);
    if (!guardou) {
      if (resultado.tipo === "nao_entrou" && resultado.semResposta) setQuedaDeRede(true);
      setErro({ campo: "envio", mensagem: resultado.mensagem });
      return;
    }
    const recusaDoServico = resultado.tipo === "nao_entrou" ? resultado.mensagem : null;
    void protegido.finalizar();
    // Editada a que já existia, o Desfazer parte da versão depois da edição.
    const editada = guardada !== undefined && texto !== guardada.text;
    feito.current = {
      captura: { ...captura, version: captura.version + (editada ? 1 : 0), text: texto },
      destino: recusaDoServico ? null : alvo,
      modo: modo.tipo,
      nesteAparelho: resultado.tipo === "neste_aparelho",
      recusa: recusaDoServico,
      ...(jaHavia.current !== null && { jaHavia: jaHavia.current }),
      naoGravado: resultado.tipo === "aplicado" && resultado.semGravar ? lidos?.campos : undefined,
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
        } else if (
          evento.key === "Enter" &&
          (evento.metaKey || evento.ctrlKey) &&
          !perguntando &&
          !escolhendo
        ) {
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
                onClick={() => {
                  void protegido.finalizar();
                  sujoAgora.current = false;
                  fechar();
                }}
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
          {modo.tipo !== "converter" && protegido.porta && (
            <AvisoDeRascunho estado={protegido} Botao={Botao} />
          )}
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
                readOnly={aConferir}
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
              <Botao
                variante="texto"
                ref={linhaDoDestino}
                disabled={aConferir}
                onClick={() => setEscolhendo(true)}
              >
                {destino ? `Destino: ${destino.tipo.rotulo}` : "Escolher destino"}
              </Botao>
              {destino && modo.tipo === "nova" && (
                <Botao
                  variante="texto"
                  disabled={aConferir}
                  onClick={() => {
                    lembrarCampos();
                    setDestino(null);
                    setErro(null);
                    linhaDoDestino.current?.focus();
                  }}
                >
                  Sem destino
                </Botao>
              )}
            </div>
          )}
          {destino && destino.tipo.campos.length > 0 && (
            <fieldset className="captura-campos" disabled={aConferir}>
              <legend>{destino.tipo.rotulo}</legend>
              <p>O texto fica guardado na captura.</p>
              {erroDasOpcoes && (
                <p role="alert">Não foi possível carregar as opções. Tente novamente.</p>
              )}
              {destino.tipo.campos
                .filter((definicao) => !definicao.aparece || definicao.aparece(valores))
                .map((definicao) => {
                  const mudar = (valor: string) => {
                    setValores((atual) => {
                      const proximo = { ...atual, [definicao.nome]: valor };
                      for (const campo of destino.tipo.campos)
                        if (campo.dependeDe === definicao.nome) proximo[campo.nome] = "";
                      return proximo;
                    });
                    if (erro) setErro(null);
                  };
                  return definicao.tipo === "escolha" ? (
                    <CampoEscolha
                      key={definicao.nome}
                      id={`${base}-${definicao.nome}`}
                      rotulo={definicao.rotulo}
                      erro={erro?.campo === definicao.nome ? erro.mensagem : undefined}
                      value={valores[definicao.nome] ?? ""}
                      onChange={(evento) => mudar(evento.currentTarget.value)}
                    >
                      <option value="">Selecione</option>
                      {(
                        definicao.opcoes?.montar(
                          dadosDasOpcoes[definicao.opcoes.consulta ?? ""],
                          valores,
                        ) ?? []
                      ).map((opcao) => (
                        <option key={opcao.valor} value={opcao.valor}>
                          {opcao.rotulo}
                        </option>
                      ))}
                    </CampoEscolha>
                  ) : (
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
                      onChange={(evento) => mudar(evento.currentTarget.value)}
                    />
                  );
                })}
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
            carregando={enviando || aConferir}
            disabled={modo.tipo === "converter" && !destino}
          >
            {modo.tipo === "converter" ? "Converter" : "Salvar"}
          </Botao>
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}
