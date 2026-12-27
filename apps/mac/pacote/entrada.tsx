/**
 * A entrada pelo navegador do sistema, e o que aparece enquanto ela não vale.
 */
import type { acessoDoMac } from "@app/cliente/mac";
import { Botao, TelaEstado } from "@app/ui";
import { type ComponentProps, useEffect } from "react";
import { useFocoNoTitulo } from "./foco.ts";
import { COMO_LIGAR, SERVICO_PARADO, servicoDesteMac } from "./servico-local.ts";

type PortaDoAcesso = ReturnType<typeof acessoDoMac>;
type Acesso = Awaited<ReturnType<PortaDoAcesso["situacao"]>>;

export const noPainel = ({ situacao }: Acesso) =>
  situacao === "conectado" || situacao === "automatico";

function Situacao(props: ComponentProps<typeof TelaEstado>) {
  const tela = useFocoNoTitulo(props.titulo);
  return (
    <main className="casca-situacao" ref={tela}>
      <TelaEstado {...props} />
    </main>
  );
}

const AVISOS: Record<NonNullable<Acesso["aviso"]>, string> = {
  recusada: "Você não autorizou o acesso. Nada mudou.",
  vencida: "O pedido de entrada venceu.",
  sem_internet: "Sem internet. Confira a conexão e tente de novo.",
  falhou: "Não foi possível entrar. Tente de novo.",
};

/** Com o serviço neste Mac, a falha de rede é o serviço parado. */
export const avisoDe = (nome: NonNullable<Acesso["aviso"]>) =>
  servicoDesteMac() && nome === "sem_internet" ? `${SERVICO_PARADO}. ${COMO_LIGAR}` : AVISOS[nome];

/** A entrada pelo navegador do sistema, e o que acontece enquanto ela não vale. */
export function Entrada({
  acesso: atual,
  aoMudar,
  porta,
}: {
  acesso: Acesso;
  aoMudar: (novo: Acesso) => void;
  porta: PortaDoAcesso;
}) {
  const esperando = atual.situacao === "entrando";
  // A volta do navegador acontece fora da página: ela pergunta até saber.
  useEffect(() => {
    if (!esperando) return;
    const relogio = setInterval(() => {
      void porta.situacao().then(
        (lido) => (noPainel(lido) ? location.reload() : aoMudar(lido)),
        () => {},
      );
    }, 1_000);
    return () => clearInterval(relogio);
  }, [esperando, aoMudar, porta]);
  const local = servicoDesteMac();
  const criarConta = (
    <Botao variante="contorno" onClick={pedir(porta.abrirCriacaoDeConta)}>
      Criar conta
    </Botao>
  );
  function pedir(pedido: () => Promise<Acesso>) {
    return () => {
      void pedido().then(aoMudar, () => {});
    };
  }

  if (atual.situacao === "indisponivel") {
    return (
      <Situacao
        titulo="Entrada ainda não disponível"
        descricao="O endereço do serviço ainda não foi publicado. A entrada vem numa próxima versão do app."
      />
    );
  }
  if (esperando) {
    return (
      <Situacao
        titulo="Continue no navegador"
        descricao={
          local
            ? `Termine a entrada na janela que abriu. Se a página não carregar, o serviço deste Mac está parado. ${COMO_LIGAR}`
            : "Termine a entrada na janela que abriu. Se você a fechou, tente de novo."
        }
        icone="sincronizando"
        andamento
      >
        <Botao variante="contorno" onClick={pedir(porta.entrar)}>
          Tentar de novo
        </Botao>
        <Botao variante="contorno" onClick={pedir(porta.cancelar)}>
          Cancelar
        </Botao>
        {criarConta}
      </Situacao>
    );
  }
  // O diálogo do Chaveiro só aparece depois deste botão.
  if (atual.situacao === "trancado") {
    const explicacao =
      "O macOS não entregou o acesso deste Mac. Ao continuar, ele pode pedir a sua senha; se não abrir, você entra de novo pelo navegador. Nada foi apagado.";
    return (
      <Situacao
        titulo="O acesso guardado não abriu"
        descricao={atual.aviso ? `${avisoDe(atual.aviso)} ${explicacao}` : explicacao}
        icone={atual.aviso ? "aviso" : "permissao"}
      >
        <Botao
          onClick={() => {
            void porta.entrar().then(
              (lido) => (noPainel(lido) ? location.reload() : aoMudar(lido)),
              () => {},
            );
          }}
        >
          Continuar
        </Botao>
      </Situacao>
    );
  }
  const pausado = atual.situacao === "pausado";
  const porque = atual.aviso
    ? avisoDe(atual.aviso)
    : pausado
      ? "O acesso deste Mac venceu ou foi encerrado."
      : "A entrada abre no navegador do Mac. Ao terminar, volte para o app.";
  return (
    <Situacao
      titulo={pausado ? "Pausado até entrar de novo" : "Entre na sua conta"}
      descricao={pausado ? `${porque} Nada foi apagado.` : porque}
      icone={atual.aviso === "sem_internet" ? "offline" : atual.aviso ? "aviso" : "permissao"}
    >
      <Botao onClick={pedir(porta.entrar)}>{atual.aviso ? "Tentar de novo" : "Entrar"}</Botao>
      {!pausado && criarConta}
    </Situacao>
  );
}
