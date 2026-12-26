/** A janela "Nova tarefa" e a confirmação "Tarefa salva", no mesmo diálogo. */
import { type DiaCivil, diaCivilDe, type Fuso, somarDias } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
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
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import type { EscolhaDePrazo, Tarefa } from "../dominio.ts";
import { terminarEnvio } from "./retomada.ts";
import { SalvamentoRecusado } from "./salvamento.ts";
import { recusaDoTitulo } from "./titulo.ts";
import { useSalvamento } from "./usar-salvamento.ts";

const ROTULOS = { hoje: "Hoje", amanha: "Amanhã", sem_data: "Sem data" } as const;

/** O dia civil não tem fuso: escrevê-lo em UTC devolve o mesmo dia. */
const porExtenso = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
});

const escreverDia = (dia: DiaCivil) => porExtenso.format(new Date(`${dia}T00:00:00Z`));

/** O dia gravado, dito em relação a hoje: depois da meia-noite, o "Hoje" de ontem vira data. */
function rotuloDoDia(dia: DiaCivil | null, hoje: DiaCivil) {
  if (dia === null) return ROTULOS.sem_data;
  if (dia === hoje) return ROTULOS.hoje;
  return dia === somarDias(hoje, 1) ? ROTULOS.amanha : escreverDia(dia);
}

export function NovaTarefa({
  fuso,
  recuperada = null,
  retorno,
  aoSalvar,
  aoMudar,
  aoFechar,
}: {
  fuso: Fuso;
  /** A tarefa de um envio de antes de recarregar: a janela abre confirmando. */
  recuperada?: Tarefa | null;
  /** Um botão que não sai da tela: recebe o foco depois de salvar. */
  retorno: RefObject<HTMLButtonElement | null>;
  /** Entra no bloco já, antes da releitura: quem abriu a janela pode deixar de existir. */
  aoSalvar: (tarefa: Tarefa) => void;
  /** O que está no serviço pode ter mudado: a tela lê de novo. */
  aoMudar: () => void;
  aoFechar: () => void;
}) {
  const { relogio } = useCliente();
  const janela = useRef<HTMLDialogElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const voltar = useRef<HTMLButtonElement>(null);
  const emAndamento = useRef(false);
  const retirarDoHistorico = useRef<() => void>(() => {});
  const nome = useId();

  const [titulo, setTitulo] = useState("");
  const [escolha, setEscolha] = useState<EscolhaDePrazo>("hoje");
  const [erroDoTitulo, setErroDoTitulo] = useState<string | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [salva, setSalva] = useState<Tarefa | null>(recuperada);
  const { salvar, aviso } = useSalvamento(setSalva, () => campo.current?.value ?? "");

  // Serve para escrever a data na tela. A que vai gravada é resolvida no envio.
  const hoje = diaCivilDe(relogio.agora(), fuso);
  const amanha = escreverDia(somarDias(hoje, 1));

  useEffect(() => {
    if (!janela.current?.open) janela.current?.showModal();
  }, []);
  useEffect(() => {
    const marca = crypto.randomUUID();
    const estado = { ...history.state, janelaTarefa: marca };
    history.pushState(estado, "", location.href);
    let fechamentoPedido = false;
    const aoVoltar = () => {
      if (history.state?.janelaTarefa === marca) return;
      if (emAndamento.current && !fechamentoPedido) {
        history.pushState(estado, "", location.href);
        return;
      }
      janela.current?.close();
    };
    retirarDoHistorico.current = () => {
      if (history.state?.janelaTarefa !== marca) {
        janela.current?.close();
      } else if (!fechamentoPedido) {
        fechamentoPedido = true;
        history.back();
      }
    };
    window.addEventListener("popstate", aoVoltar);
    return () => {
      window.removeEventListener("popstate", aoVoltar);
      retirarDoHistorico.current = () => {};
      // Uma desmontagem externa não deve deixar uma volta assíncrona para a próxima tela.
      if (history.state?.janelaTarefa === marca) {
        const estadoSemJanela = { ...history.state };
        delete estadoSemJanela.janelaTarefa;
        history.replaceState(estadoSemJanela, "", location.href);
      }
    };
  }, []);
  useEffect(() => {
    if (salva) voltar.current?.focus();
  }, [salva]);

  const fechar = () => retirarDoHistorico.current();

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    // O segundo clique chega antes de o botão aparecer ocupado.
    if (emAndamento.current) return;
    const recusa = recusaDoTitulo(titulo);
    if (recusa) {
      setErroDoTitulo(recusa);
      campo.current?.focus();
      return;
    }
    emAndamento.current = true;
    setEnviando(true);
    setFalha(null);
    try {
      const tarefa = await salvar({ title: titulo, description: "", escolha }, fuso);
      if (!tarefa) return;
      aoSalvar(tarefa);
      setSalva(tarefa);
      aoMudar();
    } catch (erro) {
      setFalha(
        erro instanceof FalhaDeDados || erro instanceof SalvamentoRecusado
          ? erro.message
          : "Não foi possível salvar. Tente de novo.",
      );
    } finally {
      emAndamento.current = false;
      setEnviando(false);
    }
  }

  const cabecalho = (texto: string) => (
    <DialogoCabecalho>
      <h2 id={nome}>{texto}</h2>
      <Botao
        variante="texto"
        className="botao-icone dialogo-fechar"
        aria-label="Fechar"
        onClick={fechar}
      >
        <Icone nome="fechar" />
      </Botao>
    </DialogoCabecalho>
  );

  return (
    <Dialogo
      ref={janela}
      aria-labelledby={nome}
      focoAlternativoRef={retorno}
      // Enquanto envia, Esc não fecha: a resposta precisa de onde aparecer.
      onCancel={(evento) => {
        evento.preventDefault();
        if (!emAndamento.current) fechar();
      }}
      onClose={() => {
        // Com a tarefa salva, o bloco se redesenha e o botão que abriu a janela pode sumir.
        if (salva) retorno.current?.focus();
        // Fechar é desistir do envio: não sobra nada no navegador.
        terminarEnvio();
        // Sem recibo, a tarefa pode ter sido criada: a tela confere ao fechar.
        aoMudar();
        aoFechar();
      }}
    >
      {salva ? (
        <>
          {cabecalho("Tarefa salva")}
          <DialogoCorpo className="tarefa-salva">
            <p id={`${nome}-resumo`}>
              {salva.title} · {rotuloDoDia(salva.due_on, hoje)}
            </p>
            <Botao
              ref={voltar}
              variante="texto"
              className="tarefa-voltar"
              aria-describedby={`${nome}-resumo`}
              onClick={fechar}
            >
              <Icone nome="marcado" tamanho={19} />
              Voltar ao painel
              <Icone nome="avancar" tamanho={17} className="tarefa-avancar" />
            </Botao>
          </DialogoCorpo>
        </>
      ) : (
        <form noValidate onSubmit={enviar}>
          {cabecalho("Nova tarefa")}
          <DialogoCorpo className="tarefa-nova">
            <Campo
              ref={campo}
              id={`${nome}-titulo`}
              rotulo="O que você precisa fazer?"
              erro={erroDoTitulo ?? undefined}
              aria-describedby={aviso ? `${nome}-aviso` : undefined}
              autoComplete="off"
              value={titulo}
              onChange={(evento) => {
                setTitulo(evento.currentTarget.value);
                setErroDoTitulo(null);
              }}
            />
            {aviso && (
              <span id={`${nome}-aviso`} role="alert" className="tarefa-aviso">
                {aviso}
              </span>
            )}
            <p className="tarefa-contexto">
              <CampoEscolha
                id={`${nome}-prazo`}
                rotulo="Prazo"
                variante="linha"
                value={escolha}
                onChange={(evento) => setEscolha(evento.currentTarget.value as EscolhaDePrazo)}
              >
                <option value="hoje">{ROTULOS.hoje}</option>
                <option value="amanha">
                  {ROTULOS.amanha}, {amanha}
                </option>
                <option value="sem_data">{ROTULOS.sem_data}</option>
              </CampoEscolha>
              <span aria-hidden="true">·</span>
              <span>{escolha === "hoje" ? "Tarefa pessoal" : "Pessoal"}</span>
            </p>
            {falha && (
              <span role="alert" className="erro">
                {falha}
              </span>
            )}
          </DialogoCorpo>
          <DialogoRodape>
            <Botao variante="texto" className="dialogo-cancelar" onClick={fechar}>
              Cancelar
            </Botao>
            <Botao
              type="submit"
              variante="horizonte"
              className="dialogo-salvar"
              carregando={enviando}
            >
              Salvar tarefa
            </Botao>
          </DialogoRodape>
        </form>
      )}
    </Dialogo>
  );
}
