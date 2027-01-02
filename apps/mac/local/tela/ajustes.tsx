import { criarOperacao, type Operacao, type PortaDeDados } from "@app/cliente/dados";
import {
  alteracaoDoPerfil,
  LIMITES,
  respostaDaCapa,
  respostaDaPreferenciaDoMenu,
  respostaDoPerfil,
  respostaMinhaConta,
} from "@app/conta/contrato";
import { cenasDoTopo, formatosDoMenu, nomesDasCenas } from "@app/conta/dominio";
import { aplicarAparencia, gravuraDaConta } from "@app/conta/interface";
import { Botao, Campo, CampoEscolha, Grupo, Radio } from "@app/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { ids, relogio } from "../pagina/dados.ts";
import { AcessoDaCopia, Copias } from "./copia.tsx";
import type { Controle, PortaDeCopia } from "./copia-local.tsx";
import "../../../web/telas/menu-lateral.css";
import "./ajustes.css";

async function ler(porta: PortaDeDados) {
  const [perfil, conta, menu, capa] = await Promise.all([
    porta.consultar("perfilDaConta"),
    porta.consultar("minhaConta"),
    porta.consultar("preferenciaDoMenu"),
    porta.consultar("capaDoPainel"),
  ]);
  return {
    perfil: respostaDoPerfil.parse(perfil),
    aparencia: respostaMinhaConta.parse(conta).aparencia,
    menu: respostaDaPreferenciaDoMenu.parse(menu),
    capa: respostaDaCapa.parse(capa),
  };
}

type Ajustes = Awaited<ReturnType<typeof ler>>;
const comandos = {
  perfil: ["editarPerfil", "name"],
  aparencia: ["mudarAparencia", "theme"],
  menu: ["mudarPreferenciaDoMenu", "format"],
  capa: ["escolherCapaDoPainel", "choice"],
} as const;
type Secao = keyof typeof comandos;
type Pedido = { secao: Secao; operacao: Operacao };

export function useAjustes(porta: PortaDeDados) {
  const [valor, definir] = useState<Ajustes>();
  const [nome, escrever] = useState<string | null>(null);
  const [aviso, avisar] = useState("");
  const [falha, falhou] = useState<Pedido | null>(null);
  const [ocupado, ocupar] = useState(false);
  const pendente = useRef(false);
  const [tentativa, tentar] = useState(0);

  const aplicar = useCallback((lidos: Ajustes) => {
    const { theme, transparency, reduce_motion } = lidos.aparencia;
    aplicarAparencia(document.documentElement, {
      tema: theme,
      transparencia: transparency,
      reduzirMovimento: reduce_motion,
    });
    definir(lidos);
  }, []);

  useEffect(() => {
    let ativo = true;
    void tentativa;
    avisar("");
    void ler(porta)
      .then((lidos) => {
        if (ativo) aplicar(lidos);
      })
      .catch(() => {
        if (ativo) avisar("Não foi possível abrir os ajustes.");
      });
    return () => {
      ativo = false;
    };
  }, [aplicar, porta, tentativa]);

  async function salvar({ secao, operacao }: Pedido) {
    if (pendente.current || !valor) return;
    pendente.current = true;
    ocupar(true);
    avisar("");
    falhou(null);
    try {
      const recibo = await porta.enviar(operacao);
      if (recibo.result !== "applied") {
        aplicar(await ler(porta));
        avisar("Não foi salvo. Confira os ajustes e tente de novo.");
        return;
      }
      const campo = comandos[secao][1];
      const anterior = valor[secao];
      aplicar({
        ...valor,
        [secao]: {
          ...anterior,
          [campo]: operacao.changes[campo]?.next,
          version: recibo.version ?? anterior.version,
        },
      });
      if (secao === "perfil") escrever(null);
    } catch {
      falhou({ secao, operacao });
      avisar("Não foi salvo neste Mac.");
    } finally {
      pendente.current = false;
      ocupar(false);
    }
  }

  function mudar(secao: Secao, next: string) {
    if (!valor || pendente.current) return;
    const [command, campo] = comandos[secao];
    const origem = valor[secao];
    const seen = Reflect.get(origem, campo);
    if (seen === next) return;
    const operacao = criarOperacao(
      {
        command,
        entity_id: porta.conta,
        observed_version: origem.version,
        changes: { [campo]: { seen, next } },
      },
      { ids, relogio },
    );
    void salvar({ secao, operacao });
  }

  function editar(texto: string | null) {
    escrever(texto);
    if (falha?.secao === "perfil") {
      falhou(null);
      avisar("");
    }
  }

  return {
    valor,
    nome,
    editar,
    mudar,
    aviso,
    ocupado,
    repetir: falha ? () => void salvar(falha) : !valor ? () => tentar((n) => n + 1) : null,
  };
}

const formatos = { indice: "Índice", capsula: "Cápsula", veleiro: "Veleiro", borda: "Borda" };
const capas = {
  gravura_1: "Gravura 1",
  gravura_2: "Gravura 2",
  ...nomesDasCenas,
  sem_imagem: "Sem imagem",
};
const opcoes = ["gravura_1", "gravura_2", ...cenasDoTopo, "sem_imagem"] as const;

export function AjustesLocais({
  valor,
  nome,
  editar,
  mudar,
  aviso,
  ocupado,
  repetir,
  copia,
  controle,
}: ReturnType<typeof useAjustes> & { copia: PortaDeCopia | undefined; controle: Controle }) {
  const [aberta, abrir] = useState(false);
  const voltar = useRef(false);
  if (aberta && copia)
    return (
      <Copias
        porta={copia}
        controle={controle}
        sair={() => {
          voltar.current = true;
          abrir(false);
        }}
      />
    );
  const texto = nome ?? valor?.perfil.name ?? "";
  const alterado = texto.trim() !== valor?.perfil.name;
  const invalido = alterado && !alteracaoDoPerfil.safeParse({ name: texto }).success;
  return (
    <section className="ajustes-locais">
      <h1 tabIndex={-1}>Ajustes</h1>
      {copia && <AcessoDaCopia controle={controle} voltar={voltar} abrir={() => abrir(true)} />}
      {aviso && (
        <div className="aviso-local" role="alert">
          {aviso}
          {repetir && (
            <Botao variante="texto" onClick={repetir}>
              Tentar de novo
            </Botao>
          )}
        </div>
      )}
      {!valor && !aviso && <p role="status">Lendo ajustes…</p>}
      {valor && (
        <>
          <div className="ajustes-linha">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (alterado && !invalido) mudar("perfil", texto.trim());
              }}
            >
              <Campo
                id="nome-local"
                rotulo="Nome"
                placeholder="Seu nome"
                autoComplete="off"
                readOnly={ocupado}
                value={texto}
                onChange={(e) => editar(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") editar(null);
                }}
                erro={invalido ? `Use um nome de até ${LIMITES.nome} caracteres.` : undefined}
              />
              <Botao
                type="submit"
                variante="contorno"
                aria-disabled={!alterado || invalido || ocupado}
              >
                Salvar
              </Botao>
            </form>
            <CampoEscolha
              rotulo="Tema"
              id="tema-local"
              aria-disabled={ocupado}
              value={valor.aparencia.theme}
              onChange={(e) => mudar("aparencia", e.currentTarget.value)}
            >
              <option value="sistema">Igual ao sistema</option>
              <option value="claro">Claro</option>
              <option value="grafite">Grafite</option>
            </CampoEscolha>
          </div>
          <Grupo aria-busy={ocupado}>
            <legend>Menu lateral</legend>
            <div className="menu-opcoes">
              {formatosDoMenu.map((formato) => (
                <Radio
                  key={formato}
                  name="menu-local"
                  aria-label={formatos[formato]}
                  superficie="janela"
                  checked={valor.menu.format === formato}
                  aria-disabled={ocupado}
                  onChange={() => mudar("menu", formato)}
                  rotulo={
                    <>
                      <span className="menu-amostra" data-tipo={formato} aria-hidden="true">
                        <i>
                          <b />
                          <b />
                          <b />
                        </i>
                        <span>
                          <b />
                          <b />
                          <b />
                        </span>
                      </span>
                      <strong>{formatos[formato]}</strong>
                    </>
                  }
                />
              ))}
            </div>
          </Grupo>
          <div className="capa-local">
            <CampoEscolha
              rotulo="Capa do Painel"
              id="capa-local"
              aria-disabled={ocupado}
              value={valor.capa.choice}
              onChange={(e) => mudar("capa", e.currentTarget.value)}
            >
              {opcoes.map((codigo) => (
                <option key={codigo} value={codigo}>
                  {capas[codigo]}
                </option>
              ))}
            </CampoEscolha>
            {valor.capa.choice !== "sem_imagem" && (
              <img alt="" src={gravuraDaConta(valor.capa.choice)} />
            )}
          </div>
        </>
      )}
    </section>
  );
}
