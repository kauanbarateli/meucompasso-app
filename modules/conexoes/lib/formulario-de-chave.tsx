"use client";

import { FalhaDeDados } from "@app/cliente/dados";
import { avisoSemServico, Botao, Campo, Grupo, Icone, Selecao } from "@app/ui";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";

/** O que a casca faz com a chave colada. Ela viaja só no corpo do pedido ao serviço. */
export type ConectarPorChave = (pedido: {
  servico: string;
  chave: string;
  permissoes: string[];
  reconectar?: string | undefined;
  /** O clique que conecta também é a escolha de tudo o que a conta acessa, e o conteúdo já vem. */
  trazer?: true | undefined;
}) => Promise<{ conexao: string | null }>;

export interface Recusa {
  texto: string;
  /** A recusa fala do que foi colado: fica junto do campo. */
  noCampo: boolean;
}

/** Cada recusa diz o que fazer, sem repetir texto que veio do serviço de origem. */
export function fraseDaRecusa(erro: unknown, nome: string): Recusa {
  const codigo = erro instanceof FalhaDeDados ? erro.codigo : null;
  const noCampo = (texto: string) => ({ texto, noCampo: true });
  const geral = (texto: string) => ({ texto, noCampo: false });
  switch (codigo) {
    case "chave_invalida":
      return noCampo(
        `Isto não tem o formato de uma chave do ${nome}. Copie a chave inteira e cole de novo.`,
      );
    case "chave_recusada":
      return noCampo(`O ${nome} não aceitou esta chave. Gere outra lá e cole aqui.`);
    case "chave_sem_acesso":
      return noCampo(`O ${nome} não deixou esta chave ler a sua conta. Confira o seu acesso lá.`);
    case "outra_conta":
      return noCampo(
        `Esta chave é de outra pessoa no ${nome}. Cole uma chave da mesma conta, ou desconecte para ligar a outra.`,
      );
    case "limite_de_contas":
      return geral(
        `Você chegou ao limite de contas do ${nome}. Desconecte uma para adicionar outra.`,
      );
    case "muitas_tentativas":
      return geral("Foram muitas tentativas. Espere alguns minutos e tente de novo.");
    case "servico_indisponivel":
      return geral(`O ${nome} não respondeu. Tente de novo daqui a pouco.`);
    // No app do Mac, a casca diz `sem_internet` quando já sabe que não há rede.
    case "sem_internet":
    case "sem_resposta":
      return geral(
        avisoSemServico("Sem resposta. Confira a conexão com a internet e tente de novo."),
      );
    case "sem_sessao":
      return geral("Entre de novo para continuar.");
    default:
      return geral("Não foi possível conectar. Tente de novo.");
  }
}

/** Sem a máscara do navegador, o campo volta a ser de senha: a chave nunca fica à vista sozinha. */
const temMascara = () =>
  typeof CSS !== "undefined" && CSS.supports("-webkit-text-security", "disc");

export function FormularioDeChave({
  id,
  nome,
  permissoes,
  marcadasNoInicio,
  ajuda,
  ocupado,
  recusa,
  aoEnviar,
}: {
  /** O botão do rodapé envia este formulário por ele. */
  id: string;
  nome: string;
  permissoes: readonly { id: string; nome: string }[];
  marcadasNoInicio: readonly string[];
  ajuda?: ReactNode;
  ocupado: boolean;
  recusa: Recusa | null;
  aoEnviar: (chave: string, permissoes: string[]) => void;
}) {
  const [chave, escrever] = useState("");
  const [visivel, mostrar] = useState(false);
  const [marcadas, marcar] = useState(() => new Set(marcadasNoInicio));
  const [falta, apontar] = useState<Recusa | null>(null);
  const campo = useRef<HTMLInputElement>(null);
  const campoId = useId();
  const ajudaId = useId();
  const tituloDasPermissoes = useId();
  const avisada = falta ?? recusa;

  useEffect(() => campo.current?.focus(), []);
  useEffect(() => {
    if (recusa?.noCampo) campo.current?.focus();
  }, [recusa]);

  function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (ocupado) return;
    const colada = chave.trim();
    if (!colada) {
      apontar({ texto: "Cole a chave para continuar.", noCampo: true });
      campo.current?.focus();
      return;
    }
    const escolhidas = permissoes.filter(({ id }) => marcadas.has(id)).map(({ id }) => id);
    if (permissoes.length && !escolhidas.length) {
      apontar({ texto: "Escolha ao menos uma permissão.", noCampo: false });
      return;
    }
    apontar(null);
    aoEnviar(colada, escolhidas);
  }

  const mascara = temMascara();
  return (
    <form id={id} className="conexoes-chave" autoComplete="off" noValidate onSubmit={enviar}>
      {ajuda && (
        <div id={ajudaId} className="conexoes-ajuda">
          {ajuda}
        </div>
      )}
      {/* Sem `name` e sem tipo de senha: navegador e gerenciador não oferecem guardar a chave. */}
      <Campo
        ref={campo}
        id={campoId}
        rotulo={`Chave do ${nome}`}
        type={visivel || mascara ? "text" : "password"}
        className={!visivel && mascara ? "conexoes-chave-oculta" : undefined}
        value={chave}
        onChange={(evento) => {
          escrever(evento.currentTarget.value);
          apontar(null);
        }}
        readOnly={ocupado}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        data-1p-ignore=""
        data-lpignore="true"
        data-bwignore="true"
        data-form-type="other"
        aria-describedby={ajuda ? ajudaId : undefined}
        erro={avisada?.noCampo ? avisada.texto : undefined}
        acao={
          <Botao
            type="button"
            variante="texto"
            className="campo-senha-revelar"
            aria-label={visivel ? "Ocultar chave" : "Mostrar chave"}
            aria-controls={campoId}
            onClick={() => mostrar(!visivel)}
          >
            <Icone nome={visivel ? "eye-off" : "eye"} tamanho={18} />
          </Botao>
        }
      />
      {permissoes.length > 0 && (
        <Grupo className="conexoes-escolhas" aria-labelledby={tituloDasPermissoes}>
          <h3 id={tituloDasPermissoes} className="conexoes-subtitulo">
            Permissões da conexão
          </h3>
          {permissoes.map((permissao) => (
            <Selecao
              key={permissao.id}
              superficie="janela"
              rotulo={permissao.nome}
              checked={marcadas.has(permissao.id)}
              disabled={ocupado}
              onChange={(evento) => {
                const proximas = new Set(marcadas);
                if (evento.currentTarget.checked) proximas.add(permissao.id);
                else proximas.delete(permissao.id);
                marcar(proximas);
                apontar(null);
              }}
            />
          ))}
        </Grupo>
      )}
      {avisada && !avisada.noCampo && <p role="alert">{avisada.texto}</p>}
    </form>
  );
}
