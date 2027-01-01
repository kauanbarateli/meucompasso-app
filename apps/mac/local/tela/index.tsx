import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { lerProduto } from "@app/base/produto";
import { instante } from "@app/base/tempo";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { ProvedorDoCliente } from "@app/cliente/interface";
import { ListaDeTarefas, ProvedorDeTarefas } from "@app/tarefas/interface";
import { Icone, type LinkNavegacao, MenuLateral } from "@app/ui";
import { useMemo } from "react";
import "@app/ui/estilos.css";
import "./tela.css";

const problemas = {
  chave_perdida: "A chave que abre os dados deste Mac não foi encontrada.",
  banco_ilegivel: "Não foi possível ler os dados deste Mac.",
  versao_mais_nova: "Atualize o app para abrir estes dados.",
};

type Entrada =
  { dados: PortaDeDados; falha?: never } | { falha: keyof typeof problemas; dados?: never };

const relogio = { agora: () => instante(new Date().toISOString()) };
const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => crypto.getRandomValues(bytes),
});
function focarTarefas() {
  document.querySelector<HTMLElement>("#tarefas h1")?.focus();
}
const navegacao = { endereco: "tarefas", irPara: focarTarefas };

const Link: LinkNavegacao = ({ destino, children, ...props }) => (
  <a
    {...props}
    href={destino}
    onClick={(evento) => {
      evento.preventDefault();
      focarTarefas();
    }}
  >
    {children}
  </a>
);

// Não expõe uma mensagem técnica da ponte nem oferece recursos da casca com conta.
function portaLocal(porta: PortaDeDados): PortaDeDados {
  return {
    conta: porta.conta,
    consultar: (nome, parametros, opcoes) => porta.consultar(nome, parametros, opcoes),
    async enviar(operacao) {
      try {
        const recibo = await porta.enviar(operacao);
        if (recibo.result === "applied") return recibo;
        return { ...recibo, message: "Não foi salvo. Confira a tarefa atualizada." };
      } catch {
        throw new FalhaDeDados("gravacao_local", "Não foi salvo. Tente de novo.");
      }
    },
  };
}

function Tarefas({ porta }: { porta: PortaDeDados }) {
  const dados = useMemo(() => portaLocal(porta), [porta]);
  return (
    <ProvedorDoCliente dados={dados} ids={ids} relogio={relogio} navegacao={navegacao}>
      <ProvedorDeTarefas semConta>
        <div className="tarefas-locais">
          <MenuLateral
            titulo={lerProduto().nomeCurto}
            navegacao={Link}
            itens={[{ href: "#tarefas", rotulo: "Tarefas", icone: "tarefas", atual: true }]}
          />
          <main id="tarefas" className="casca-conteudo">
            <ListaDeTarefas />
          </main>
        </div>
      </ProvedorDeTarefas>
    </ProvedorDoCliente>
  );
}

export function TelaLocal(entrada: Entrada) {
  if (entrada.falha)
    return (
      <main className="falha-local">
        <div role="alert">
          <Icone nome={entrada.falha === "chave_perdida" ? "chave" : "aviso"} />
          <h1>Não foi possível abrir {lerProduto().nomeCurto}</h1>
          <p>{problemas[entrada.falha]}</p>
        </div>
      </main>
    );
  return <Tarefas porta={entrada.dados} />;
}
