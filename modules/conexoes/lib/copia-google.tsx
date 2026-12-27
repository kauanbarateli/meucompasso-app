"use client";

import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { Botao, CampoEscolha, Lista } from "@app/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  EscolhaDaCopiaGoogle,
  type FormatoDaCopiaGoogle,
  type SituacaoDaCopiaGoogle,
} from "./escolha-da-copia-google.tsx";

const metadados = z.discriminatedUnion("disponivel", [
  z.object({ disponivel: z.literal(false), motivo: z.string() }),
  z.object({
    disponivel: z.literal(true),
    nome: z.string(),
    tipo: z.string(),
    nativo: z.boolean(),
    tamanho: z.number().nullable(),
    versao: z.string(),
    pode_baixar: z.boolean(),
    organizacao: z.enum(["sim", "desconhecida"]),
  }),
]);
const copia = z.object({
  id: z.string(),
  estado: z.enum(["copiando", "pronta", "falhou"]),
  versao: z.number().int().positive(),
  motivo: z.string().nullable(),
  formato: z.string(),
  arquivo: z.string().nullable(),
  criada_em: z.string(),
  conexao: z.string(),
  item: z.string(),
  nome: z.string().nullable(),
  destino: z.string().nullable(),
});
const resposta = z.object({ copias: z.array(copia) });
type Copia = z.infer<typeof copia>;
type Origem = {
  conexao: string;
  item: string;
  nome: string;
  conta?: string | undefined;
  destino: string | null;
  acionador: HTMLElement | null;
  vincular?: (() => void) | undefined;
};
type Pastas = {
  items: {
    id: string;
    name: string;
    parent_id: string | null;
    kind: string;
    trash_id: string | null;
    version: number;
  }[];
};

function caminhoDaPasta(item: Pastas["items"][number], itens: Pastas["items"]) {
  const nomes = [item.name];
  const visitados = new Set([item.id]);
  let pai = item.parent_id;
  while (pai && !visitados.has(pai) && nomes.length < 16) {
    visitados.add(pai);
    const pasta = itens.find((entrada) => entrada.id === pai && entrada.kind === "folder");
    if (!pasta) break;
    nomes.unshift(pasta.name);
    pai = pasta.parent_id;
  }
  return nomes.join(" / ");
}

const mensagens: Record<string, string> = {
  origem_indisponivel: "A origem não está disponível. Escolha o arquivo novamente.",
  origem_mudou: "O arquivo mudou desde a escolha. Confira e tente de novo.",
  acesso_revogado: "O acesso à conta conectada foi retirado. Reconecte e tente de novo.",
  download_proibido: "O dono deste arquivo não permite baixá-lo. Você pode vinculá-lo.",
  formato_indisponivel: "Este formato não está disponível. Você pode vincular o original.",
  exportacao_grande: "A exportação do Google ultrapassa 10 MB. Você pode vincular o original.",
  arquivo_grande: "O arquivo ultrapassa o tamanho permitido. Você pode vincular o original.",
  destino_indisponivel: "A pasta escolhida não está disponível. Escolha outra pasta.",
  destino_invalido: "A pasta escolhida não está disponível. Escolha outra pasta.",
  pasta_cheia: "Esta pasta atingiu o limite de itens. Escolha outra pasta.",
  profundidade: "Esta pasta ultrapassa o limite de níveis. Escolha outra pasta.",
  conteudo_invalido: "Não foi possível conferir o conteúdo do arquivo.",
  aceite_pendente: "Leia e aceite os textos pendentes para continuar.",
  cancelada: "A cópia foi cancelada.",
  cota_conta_nova:
    "O limite de arquivos da conta nova foi atingido. Exclua arquivos ou tente mais tarde.",
  sem_acesso: "A conta não tem acesso a este arquivo. Peça acesso ao dono ou escolha outro.",
  nome_longo: "O nome do arquivo passa de 255 caracteres. Encurte-o no Google Drive.",
  limite_copias: "Você já tem 20 cópias em andamento. Espere uma terminar.",
  sem_permissao: "A conta não permite copiar este arquivo. Confira a conexão.",
  confirmacao_necessaria: "Confirme que pode guardar o arquivo na sua área pessoal.",
};

/** O pedido ainda sem resposta permanece em memória para ser reenviado igual. */
export function CopiasDoGoogle({
  escolha,
  aoFechar,
  vincular,
  verPasta,
}: {
  escolha: Origem | null;
  aoFechar: () => void;
  vincular?: ((id: string, nome: string, acionador: HTMLElement) => void) | undefined;
  verPasta?: ((pasta: string | null) => void) | undefined;
}) {
  const cliente = useCliente();
  const { dados } = cliente;
  const pastas = useConsulta<Pastas>("drive", { mudaComDia: false });
  const [copias, definirCopias] = useState<Copia[]>([]);
  const [falhaDaLista, falharLista] = useState(false);
  const [revisao, revisar] = useState(0);
  const [retentativa, definirRetentativa] = useState<Origem | null>(null);
  const pendentes = useRef(new Map<string, Operacao>());
  const cancelamentos = useRef(new Map<string, Operacao>());
  const [cancelando, definirCancelando] = useState<string | null>(null);
  const [erroCancelamento, falharCancelamento] = useState<string | null>(null);
  const origem = retentativa ?? escolha;
  const andamento = useRef<string | null>(null);
  const relerDrive = useRef(pastas.revalidar);
  relerDrive.current = pastas.revalidar;
  useEffect(() => {
    void dados.conta;
    pendentes.current.clear();
    cancelamentos.current.clear();
    andamento.current = null;
    definirCopias([]);
  }, [dados.conta]);
  useEffect(() => {
    void revisao;
    let ativa = true;
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    let haviaCopia = false;
    async function ler() {
      try {
        const valor = resposta.parse(
          await dados.consultar("copiasDoGoogle", {}, { somenteServico: true }),
        );
        if (!ativa) return;
        definirCopias(valor.copias);
        // O trabalho cria e, na falha, tira a entrada; a retirada não passa pelo diário.
        const agora = valor.copias
          .map((item) => `${item.id}:${item.estado}:${item.arquivo}`)
          .join();
        if (andamento.current !== null && andamento.current !== agora) void relerDrive.current();
        andamento.current = agora;
        falharLista(false);
        haviaCopia = valor.copias.some((item) => item.estado === "copiando");
      } catch {
        if (!ativa) return;
        falharLista(true);
      }
      if (haviaCopia) temporizador = setTimeout(() => void ler(), 3000);
    }
    void ler();
    return () => {
      ativa = false;
      if (temporizador) clearTimeout(temporizador);
    };
  }, [dados, revisao]);
  function fechar() {
    definirRetentativa(null);
    aoFechar();
  }
  function refazer(item: Copia, acionador: HTMLElement) {
    definirRetentativa({
      conexao: item.conexao,
      item: item.item,
      nome: item.nome ?? "Arquivo escolhido",
      destino: item.destino,
      acionador,
      ...(vincular && {
        vincular: () => vincular(item.item, item.nome ?? "Arquivo escolhido", acionador),
      }),
    });
  }
  async function cancelar(item: Copia) {
    if (cancelando) return;
    definirCancelando(item.id);
    falharCancelamento(null);
    try {
      let op = cancelamentos.current.get(item.id);
      if (!op) {
        op = criarOperacao(
          {
            command: "cancelarCopiaDoGoogle",
            entity_id: item.id,
            observed_version: item.versao,
            changes: { estado: { seen: "copiando", next: "falhou" } },
          },
          cliente,
        );
        cancelamentos.current.set(item.id, op);
      }
      const recibo = await dados.enviar(op);
      cancelamentos.current.delete(item.id);
      if (recibo.result === "conflict" || recibo.code === "copia_pronta") {
        falharCancelamento("A cópia ficou pronta e continua no Drive.");
      } else if (recibo.result !== "applied") {
        falharCancelamento("Não foi possível cancelar a cópia. Tente de novo.");
      }
      atualizar();
      void pastas.revalidar();
    } catch {
      falharCancelamento("Não foi possível confirmar o cancelamento. Tente de novo.");
    } finally {
      definirCancelando(null);
    }
  }
  const atualizar = useCallback(() => revisar((valor) => valor + 1), []);
  return (
    <>
      {(falhaDaLista || copias.length > 0) && (
        <section aria-label="Cópias do Google Drive">
          <h3>Cópias do Google Drive</h3>
          {erroCancelamento && <p role="alert">{erroCancelamento}</p>}
          {falhaDaLista && (
            <p role="alert">
              Não foi possível atualizar as cópias.{" "}
              <Botao variante="texto" onClick={atualizar}>
                Tentar de novo
              </Botao>
            </p>
          )}
          {copias.length > 0 && (
            <Lista>
              {copias.map((item) => (
                <li key={item.id}>
                  <span>
                    {item.nome ?? "Arquivo escolhido"}:{" "}
                    {item.estado === "copiando"
                      ? "Copiando"
                      : item.estado === "pronta"
                        ? "Cópia pronta"
                        : "Falhou"}
                  </span>
                  {item.estado === "copiando" && (
                    <Botao
                      variante="texto"
                      carregando={cancelando === item.id}
                      onClick={() => void cancelar(item)}
                    >
                      Cancelar cópia
                    </Botao>
                  )}
                  {item.estado === "falhou" && (
                    <>
                      <p>{mensagens[item.motivo ?? ""] ?? "Não foi possível copiar o arquivo."}</p>
                      <Botao
                        variante="texto"
                        onClick={(evento) => refazer(item, evento.currentTarget)}
                      >
                        Tentar de novo
                      </Botao>
                    </>
                  )}
                </li>
              ))}
            </Lista>
          )}
        </section>
      )}
      {origem && (
        <PedidoDeCopia
          key={`${dados.conta}:${origem.conexao}:${origem.item}`}
          origem={origem}
          copias={copias}
          pastas={pastas.dados?.items ?? []}
          pastasCarregadas={Boolean(pastas.dados)}
          pendentes={pendentes.current}
          fechar={fechar}
          atualizar={atualizar}
          verPasta={verPasta}
        />
      )}
    </>
  );
}

function PedidoDeCopia({
  origem,
  copias,
  pastas,
  pastasCarregadas,
  pendentes,
  fechar,
  atualizar,
  verPasta,
}: {
  origem: Origem;
  copias: Copia[];
  pastas: Pastas["items"];
  pastasCarregadas: boolean;
  pendentes: Map<string, Operacao>;
  fechar: () => void;
  atualizar: () => void;
  verPasta?: ((pasta: string | null) => void) | undefined;
}) {
  const cliente = useCliente();
  const { dados } = cliente;
  const [situacao, situar] = useState<SituacaoDaCopiaGoogle>({ tipo: "carregando" });
  const [versao, guardarVersao] = useState("");
  const [nome, definirNome] = useState(origem.nome);
  const [nativo, definirNativo] = useState(false);
  const [destino, escolherDestino] = useState(origem.destino ?? "");
  const [pedido, definirPedido] = useState<string | null>(null);
  const operacao = useRef<Operacao | null>(null);
  const [tentativa, tentar] = useState(0);
  const atual = copias.find((item) => item.id === pedido);
  useEffect(() => {
    void tentativa;
    let ativa = true;
    situar({ tipo: "carregando" });
    void dados
      .consultar(
        "metadadosDaCopiaDoGoogle",
        { conexao: origem.conexao, item: origem.item },
        { somenteServico: true },
      )
      .then((valor) => {
        const resultado = metadados.parse(valor);
        if (!ativa) return;
        if (!resultado.disponivel) {
          situar({
            tipo: "falhou",
            motivo: resultado.motivo,
            mensagem:
              mensagens[resultado.motivo] ??
              "Não foi possível consultar este arquivo. Escolha o arquivo novamente.",
          });
          return;
        }
        definirNome(resultado.nome);
        guardarVersao(resultado.versao);
        definirNativo(resultado.nativo);
        situar({
          tipo: "escolha",
          podeBaixar: resultado.pode_baixar,
          documentoGoogle: resultado.nativo,
        });
      })
      .catch((erro: unknown) => {
        if (!ativa) return;
        const mensagem = erro instanceof FalhaDeDados ? mensagens[erro.codigo] : undefined;
        situar(mensagem ? { tipo: "erro", mensagem } : { tipo: "erro" });
      });
    return () => {
      ativa = false;
    };
  }, [dados, origem.conexao, origem.item, tentativa]);
  async function enviar(op: Operacao, chave: string) {
    situar({ tipo: "enviando" });
    try {
      const recibo = await dados.enviar(op);
      pendentes.delete(chave);
      operacao.current = null;
      if (recibo.result !== "applied") {
        situar({
          tipo: "erro",
          mensagem:
            mensagens[recibo.code ?? ""] ?? "Não foi possível solicitar a cópia. Tente de novo.",
        });
        return;
      }
      definirPedido(op.entity_id);
      situar({ tipo: "copiando" });
      atualizar();
    } catch (erro) {
      if (erro instanceof FalhaDeDados && erro.codigo === "aceite_pendente") {
        pendentes.delete(chave);
        operacao.current = null;
        situar({
          tipo: "falhou",
          motivo: "aceite_pendente",
          mensagem: "Leia e aceite os textos pendentes para continuar.",
        });
        return;
      }
      situar({
        tipo: "erro",
        mensagem:
          "Não foi possível confirmar o pedido. Tente de novo para consultar a mesma solicitação.",
      });
    }
  }
  function copiar({ formato }: { formato: FormatoDaCopiaGoogle; confirmouOrganizacao: true }) {
    const escolhido = nativo ? formato : "original";
    const chave = JSON.stringify([origem.conexao, origem.item, escolhido, destino, versao]);
    const op =
      pendentes.get(chave) ??
      criarOperacao(
        {
          command: "copiarDoGoogle",
          entity_id: cliente.ids.novo(),
          observed_version: null,
          changes: {
            connection_id: { next: origem.conexao },
            item_id: { next: origem.item },
            formato: { next: escolhido },
            versao_origem: { next: versao },
            destino: { next: destino || null },
            confirmou_organizacao: { next: true },
          },
        },
        cliente,
      );
    pendentes.set(chave, op);
    operacao.current = op;
    void enviar(op, chave);
  }
  function tentarNovamente() {
    if (operacao.current) {
      const achada = [...pendentes].find(
        ([, valor]) => valor.operation_id === operacao.current?.operation_id,
      );
      if (achada) {
        void enviar(achada[1], achada[0]);
        return;
      }
    }
    definirPedido(null);
    tentar((valor) => valor + 1);
  }
  const visivel: SituacaoDaCopiaGoogle =
    atual?.estado === "pronta"
      ? { tipo: "pronta" }
      : atual?.estado === "falhou"
        ? {
            tipo: "falhou",
            motivo: atual.motivo ?? "outra",
            mensagem:
              mensagens[atual.motivo ?? ""] ?? "Não foi possível copiar o arquivo. Tente de novo.",
          }
        : situacao;
  return (
    <EscolhaDaCopiaGoogle
      key={tentativa}
      escolhaInicial={tentativa === 0}
      nome={nome}
      conta={origem.conta}
      pasta={
        atual?.destino ? pastas.find((item) => item.id === atual.destino)?.name : "Raiz do Drive"
      }
      situacao={visivel}
      acionador={origem.acionador}
      fechar={fechar}
      vincular={origem.vincular}
      copiar={copiar}
      tentarNovamente={tentarNovamente}
      verPasta={
        verPasta
          ? () => {
              fechar();
              verPasta(atual?.destino ?? null);
            }
          : undefined
      }
      destinoInvalido={
        !pastasCarregadas ||
        Boolean(
          destino &&
            !pastas.some((item) => item.id === destino && item.kind === "folder" && !item.trash_id),
        )
      }
      destinos={
        <>
          <CampoEscolha
            id="conexoes-copia-destino"
            rotulo="Salvar na pasta"
            value={destino}
            onChange={(evento) => escolherDestino(evento.currentTarget.value)}
          >
            <option value="">Raiz do Drive</option>
            {destino &&
              !pastas.some(
                (item) => item.id === destino && item.kind === "folder" && !item.trash_id,
              ) && (
                <option value={destino} disabled>
                  Pasta indisponível — escolha outra
                </option>
              )}
            {pastas
              .filter((item) => item.kind === "folder" && !item.trash_id)
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {caminhoDaPasta(item, pastas)}
                </option>
              ))}
          </CampoEscolha>
          {!pastasCarregadas && <p role="status">Carregando pastas…</p>}
        </>
      }
    />
  );
}
