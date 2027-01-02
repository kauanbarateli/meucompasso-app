import { Botao, Campo, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape } from "@app/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  type Controle,
  codigoDaFalha,
  orientar,
  type PortaDeCopia,
  type Previa,
  quando,
} from "./copia-local.tsx";

export type AcaoDaChave = "mostrar" | "confirmar" | "restaurar";

function Resumo({ previa, primeira }: { previa: Previa; primeira: boolean }) {
  const contagens = [
    ["Registros", previa.registros],
    ["Tarefas", previa.tarefas],
    ["Fotos", previa.fotos],
    ["Notas", previa.notas],
    ["Arquivos", previa.arquivos],
    ["Pastas", previa.pastas],
  ] as const;
  return (
    <>
      <div className="copia-data">
        <strong>{quando(previa.data)}</strong>Formato {previa.versao}
      </div>
      <dl>
        {contagens.map(([titulo, valor]) => (
          <div key={titulo}>
            <dt>{titulo}</dt>
            <dd>{valor.toLocaleString("pt-BR")}</dd>
          </div>
        ))}
      </dl>
      {previa.temPastaDeNotas ? (
        <p>
          As notas incluem as Excluídas. Escolha no Mac onde criar a nova pasta de notas. A antiga
          fica onde está.
        </p>
      ) : (
        <p>Esta cópia não inclui a pasta de notas.</p>
      )}
      {primeira && <p>O Mac também vai pedir uma pasta para as próximas cópias.</p>}
      <p className="copia-troca">
        Os dados atuais ficam guardados numa pasta ao lado. Depois da troca, encerre e reabra o app.
      </p>
    </>
  );
}

export function JanelaDaChave({
  acao,
  origem,
  controle,
  porta,
  fechar,
}: {
  acao: AcaoDaChave;
  origem: HTMLElement;
  controle: Controle;
  porta: PortaDeCopia;
  fechar: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const texto = useRef<HTMLElement>(null);
  const cancelar = useRef<HTMLButtonElement>(null);
  const ativo = useRef(false);
  const enviando = useRef(false);
  const [etapa, mudar] = useState(acao);
  const [erro, avisar] = useState<string>();
  const [espera, aguardar] = useState(acao === "mostrar");
  const [previa, apresentar] = useState<Previa>();
  const { suspender, encerrar, atualizar } = controle;
  const mostrar = etapa === "mostrar";
  const restaurar = etapa === "restaurar";
  const titulo = mostrar
    ? "Chave de recuperação"
    : !restaurar
      ? "Confirmar chave"
      : previa
        ? "Restaurar esta cópia?"
        : "Restaurar cópia";
  const limpar = useCallback(() => {
    if (texto.current) texto.current.textContent = "";
    if (campo.current) campo.current.value = "";
  }, []);
  const sair = useCallback(() => {
    limpar();
    if (enviando.current) return;
    ativo.current = false;
    dialogo.current?.close();
  }, [limpar]);

  useLayoutEffect(() => {
    ativo.current = true;
    dialogo.current?.showModal();
    function proteger() {
      limpar();
      if (texto.current) sair();
    }
    function visibilidade() {
      if (document.hidden) proteger();
    }
    window.addEventListener("blur", proteger);
    window.addEventListener("pagehide", proteger);
    document.addEventListener("visibilitychange", visibilidade);
    return () => {
      ativo.current = false;
      limpar();
      window.removeEventListener("blur", proteger);
      window.removeEventListener("pagehide", proteger);
      document.removeEventListener("visibilitychange", visibilidade);
    };
  }, [limpar, sair]);

  // Só o gesto "Mostrar chave" monta esta etapa. A resposta vai direto para
  // o texto efêmero, sem passar por estado React nem por campos de formulário.
  useEffect(() => {
    if (!mostrar || !ativo.current) return;
    let vigente = true;
    void porta
      .mostrarChave()
      .then(
        (valor) => {
          if (vigente && ativo.current && texto.current) texto.current.textContent = valor;
        },
        (falha) => {
          if (!vigente || !ativo.current) return;
          const codigo = codigoDaFalha(falha);
          if (codigo === "reabrir_app") encerrar(codigo);
          avisar(codigo);
          if (codigo === "sem_resposta") void atualizar();
        },
      )
      .finally(() => {
        if (vigente) aguardar(false);
      });
    return () => {
      vigente = false;
    };
  }, [porta, mostrar, encerrar, atualizar]);

  useLayoutEffect(() => {
    if (espera) return;
    if (previa || mostrar) cancelar.current?.focus();
    else campo.current?.focus();
  }, [previa, mostrar, espera]);

  useEffect(() => {
    if (!previa) return;
    const timer = window.setTimeout(
      () => {
        if (enviando.current) return;
        apresentar(undefined);
        avisar("confirmacao_invalida");
      },
      15 * 60 * 1000,
    );
    return () => window.clearTimeout(timer);
  }, [previa]);

  async function enviar() {
    if (espera || enviando.current || !ativo.current || controle.ocupado) return;
    if (mostrar) {
      limpar();
      mudar("confirmar");
      return;
    }
    if (!previa && !campo.current?.value.trim()) {
      avisar("chave_invalida");
      campo.current?.focus();
      return;
    }
    enviando.current = true;
    suspender(true);
    aguardar(true);
    avisar(undefined);
    let concluir = false;
    try {
      if (previa) {
        // Só a autorização da conferência pode ser usada. Até um cancelamento
        // nativo consome essa autorização. Nunca repetimos a troca sozinhos.
        const recibo = await porta.restaurar(previa.id, true);
        if (recibo) encerrar(recibo);
        concluir = true;
      } else if (campo.current) {
        const entrada = campo.current.value;
        limpar();
        if (restaurar) {
          const resumo = await porta.conferir(entrada);
          if (resumo) apresentar(resumo);
          else concluir = true;
        } else {
          await porta.confirmarChave(entrada);
          controle.confirmar();
          concluir = true;
        }
      }
    } catch (falha) {
      const codigo = codigoDaFalha(falha);
      if (codigo === "reabrir_app" || (previa && codigo === "sem_resposta")) {
        encerrar(codigo);
        concluir = true;
      } else {
        apresentar(undefined);
        avisar(codigo);
      }
    } finally {
      enviando.current = false;
      suspender(false);
      aguardar(false);
      if (concluir) sair();
      if (!previa || !concluir) void atualizar();
    }
  }

  return (
    <Dialogo
      ref={dialogo}
      className="copia-dialogo"
      aria-labelledby="copia-titulo"
      acionador={origem}
      onCancel={(e) => {
        e.preventDefault();
        sair();
      }}
      onClose={fechar}
    >
      <DialogoCabecalho>
        <h2 id="copia-titulo">{titulo}</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        {mostrar ? (
          <>
            <p>
              Sem a chave, a cópia não abre em outro Mac. Anote e guarde a chave longe do disco das
              cópias.
            </p>
            <code ref={texto} hidden={!!erro} />
          </>
        ) : previa ? (
          <Resumo previa={previa} primeira={!controle.estado?.pasta} />
        ) : (
          <>
            <p>
              {restaurar
                ? "Digite a chave e escolha o arquivo no Mac. Você poderá conferir a cópia antes de trocar os dados."
                : "Digite a chave que você anotou. Os hifens são opcionais."}
            </p>
            <Campo
              ref={campo}
              id="entrada-recuperacao"
              rotulo="Chave de recuperação"
              type="password"
              maxLength={128}
              readOnly={espera}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.repeat && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void enviar();
                }
              }}
            />
          </>
        )}
        {erro && (
          <p className="copia-erro" role="alert">
            {orientar(erro)}
          </p>
        )}
        {espera && (
          <p role="status">
            {mostrar
              ? "Consultando a chave…"
              : previa
                ? "Aguardando a restauração…"
                : restaurar
                  ? "Conferindo a cópia…"
                  : "Conferindo a chave…"}
          </p>
        )}
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="contorno" ref={cancelar} disabled={espera && !mostrar} onClick={sair}>
          {mostrar ? "Fechar" : "Cancelar"}
        </Botao>
        {!(mostrar && erro) && (
          <Botao disabled={espera || controle.ocupado} onClick={enviar}>
            {mostrar
              ? "Já anotei"
              : !restaurar
                ? "Confirmar"
                : previa
                  ? "Sim, restaurar"
                  : "Escolher arquivo…"}
          </Botao>
        )}
      </DialogoRodape>
    </Dialogo>
  );
}
