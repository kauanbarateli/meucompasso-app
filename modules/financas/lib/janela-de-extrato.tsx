/** O arquivo fica só na memória desta janela e viaja no corpo da leitura ao serviço. */
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { avisoSemConcluir, avisoSemServico, Botao, Campo, CampoEscolha, Selecao } from "@app/ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  type ContaBancariaLida,
  type EscolhaDoExtrato,
  type ImportacoesLidas,
  type PreviaDeExtrato,
  respostaDaPreviaDeExtrato,
  respostaDasImportacoes,
} from "../contrato.ts";
import { CATEGORIAS, type Categoria, ROTULOS_DAS_CATEGORIAS } from "../dominio.ts";
import { useEnvio } from "./envio.ts";
import { Moldura } from "./moldura.tsx";
import { Coberto, Quantia } from "./quantia.tsx";
import { mesComAno } from "./textos.ts";
import { useStatementPicker } from "./valores.tsx";

type OpcaoDoExtrato = Extract<
  PreviaDeExtrato["linhas"][number],
  { dia: string }
>["possiveis"][number];

const ERROS = {
  coluna_ausente: "Falta uma coluna escolhida.",
  data_invalida: "Confira a data.",
  descricao_invalida: "Confira a descrição.",
  valor_invalido: "Confira o valor.",
} as const;

function previewSummary(lines: PreviaDeExtrato["linhas"]) {
  const counts = { nova: 0, possivel_vinculo: 0, conhecida: 0, erro: 0 };
  for (const line of lines) counts[line.situacao]++;
  const describe = (n: number, one: string, many: string) =>
    n ? `${n} ${n === 1 ? one : many}` : null;
  return [
    describe(counts.nova, "novo", "novos"),
    describe(counts.possivel_vinculo, "possível repetição", "possíveis repetições"),
    describe(counts.conhecida, "já importado", "já importados"),
    describe(counts.erro, "erro", "erros"),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function JanelaDeExtrato({
  contas,
  oculto,
  mes,
  acionador,
  aoFechar,
  aoMudar,
}: {
  contas: readonly ContaBancariaLida[];
  oculto: boolean;
  mes: string;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const pickStatement = useStatementPicker();
  const { dados, ids } = useCliente();
  const { enviar, enviando, falha, causa, noAr } = useEnvio();
  const base = useId();
  const tituloDaPrevia = useRef<HTMLHeadingElement>(null);
  const sequencia = useRef(0);
  const mapaAlterado = useRef(false);
  const concluido = useRef(false);
  const [contaEscolhida, setConta] = useState(contas[0]?.id ?? "");
  // A janela pode abrir com a leitura anterior vazia, enquanto a conta recém-criada chega.
  const conta = contaEscolhida || contas[0]?.id || "";
  const [arquivo, setArquivo] = useState<File | { name: string; content: string } | null>(null);
  const [conteudo, setConteudo] = useState<string | null>(null);
  const [loteId, setLoteId] = useState(() => ids.novo());
  const [escolhas, setEscolhas] = useState<Record<number, string>>({});
  const [categorias, setCategorias] = useState<Record<number, Categoria | "">>({});
  const [importacoes, setImportacoes] = useState<ImportacoesLidas>(null);
  const [resolvendo, setResolvendo] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const [confirmarReversao, setConfirmarReversao] = useState<string | null>(null);
  const [formato, setFormato] = useState<"csv" | "ofx">("csv");
  const [data, setData] = useState<"dia_mes_ano" | "mes_dia_ano" | "ano_mes_dia">("dia_mes_ano");
  const [decimal, setDecimal] = useState<"," | ".">(",");
  const [sinal, setSinal] = useState<"entrada" | "saida">("entrada");
  const [cabecalho, setCabecalho] = useState(true);
  const [dia, setDia] = useState("1");
  const [descricao, setDescricao] = useState("2");
  const [valor, setValor] = useState("3");
  const [previa, setPrevia] = useState<PreviaDeExtrato | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const invalidar = () => {
    concluido.current = false;
    sequencia.current++;
    setPrevia(null);
    setConteudo(null);
    setEscolhas({});
    setCategorias({});
    setResultado(null);
    setErro(null);
  };
  const carregarImportacoes = useCallback(
    async (id: string) => {
      const lidas = respostaDasImportacoes.parse(
        await dados.consultar("importacoesDeExtrato", { id }, { somenteServico: true }),
      );
      setImportacoes(lidas);
      return lidas;
    },
    [dados],
  );
  useEffect(() => {
    let ativa = true;
    setImportacoes(null);
    if (conta)
      void dados
        .consultar("importacoesDeExtrato", { id: conta }, { somenteServico: true })
        .then((valor) => {
          if (!ativa) return;
          const lidas = respostaDasImportacoes.parse(valor);
          setImportacoes(lidas);
          const mapa = lidas?.formato;
          if (mapa && !mapaAlterado.current) {
            setDia(String(mapa.colunas.dia + 1));
            setDescricao(String(mapa.colunas.descricao + 1));
            setValor(String(mapa.colunas.valor + 1));
            setData(mapa.data);
            setDecimal(mapa.decimal);
            setSinal(mapa.sinalPositivo);
            setCabecalho(mapa.primeiraLinha === "cabecalho");
          }
        })
        .catch(() => {
          if (ativa) setErro("Não foi possível carregar as importações.");
        });
    return () => {
      ativa = false;
    };
  }, [conta, dados]);
  useEffect(
    () => () => {
      sequencia.current++;
    },
    [],
  );
  useEffect(() => {
    if (previa && !oculto) tituloDaPrevia.current?.focus();
  }, [previa, oculto]);
  useEffect(() => {
    if (oculto) {
      sequencia.current++;
      setPrevia(null);
      setConteudo(null);
      setEscolhas({});
      setResultado(null);
      setErro(null);
      setConfirmarReversao(null);
      if (pickStatement) setArquivo(null);
    }
  }, [oculto, pickStatement]);

  async function selectStatement() {
    if (!pickStatement || noAr.current || oculto) return;
    const request = sequencia.current;
    noAr.current = true;
    setCarregando(true);
    try {
      const file = await pickStatement();
      if (!file || request !== sequencia.current) return;
      const size = file.content.length > 2666668 ? Infinity : atob(file.content).length;
      invalidar();
      setArquivo(null);
      if (!/\.(csv|ofx)$/i.test(file.name)) return setErro("Escolha um CSV ou OFX.");
      if (!size) return setErro("O arquivo está vazio.");
      if (size > 2_000_000) return setErro("O arquivo pode ter até 2 MB.");
      setFormato(/\.ofx$/i.test(file.name) ? "ofx" : "csv");
      setArquivo(file);
    } catch (error) {
      if (request === sequencia.current) {
        invalidar();
        setArquivo(null);
        const code = error instanceof FalhaDeDados ? error.codigo : null;
        setErro(
          code === "arquivo_grande"
            ? "O arquivo pode ter até 2 MB."
            : code === "sem_permissao"
              ? "Sem permissão para ler este arquivo. Escolha outro extrato."
              : code === "arquivo_invalido"
                ? "Escolha um CSV ou OFX com conteúdo."
                : "Não foi possível abrir o arquivo. Tente de novo.",
        );
      }
    } finally {
      noAr.current = false;
      setCarregando(false);
    }
  }

  async function conferir() {
    if (noAr.current) return;
    invalidar();
    if (oculto) return setErro("Mostre os valores para conferir o extrato.");
    if (!conta || !arquivo) return setErro("Escolha a conta bancária e o arquivo.");
    if (arquivo instanceof File && arquivo.size > 2_000_000)
      return setErro("O arquivo pode ter até 2 MB.");
    if (!dados.consultarComCorpo)
      return setErro(
        pickStatement
          ? "Prévia indisponível."
          : "A prévia precisa de conexão nesta versão do aplicativo.",
      );
    const colunas = [dia, descricao, valor].map((item) => Number(item) - 1);
    if (
      formato === "csv" &&
      (colunas.some((item) => !Number.isInteger(item) || item < 0 || item > 999) ||
        new Set(colunas).size !== 3)
    )
      return setErro("Escolha três colunas diferentes.");
    const pedido = ++sequencia.current;
    noAr.current = true;
    setCarregando(true);
    try {
      const conteudo =
        "content" in arquivo
          ? arquivo.content
          : await new Promise<string>((resolve, reject) => {
              const leitor = new FileReader();
              leitor.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
              leitor.onload = () => {
                const texto = typeof leitor.result === "string" ? leitor.result : "";
                const virgula = texto.indexOf(",");
                if (virgula < 0) reject(new Error("Não foi possível ler o arquivo."));
                else resolve(texto.slice(virgula + 1));
              };
              leitor.readAsDataURL(arquivo);
            });
      const resposta = await dados.consultarComCorpo("extratos/previa", {
        account_id: conta,
        content: conteudo,
        format: formato,
        ...(formato === "csv" && {
          mapping: {
            colunas: { dia: colunas[0], descricao: colunas[1], valor: colunas[2] },
            data,
            decimal,
            sinalPositivo: sinal,
            primeiraLinha: cabecalho ? "cabecalho" : "dados",
          },
        }),
      });
      if (pedido === sequencia.current) {
        setPrevia(respostaDaPreviaDeExtrato.parse(resposta));
        setConteudo(conteudo);
        setLoteId(ids.novo());
      }
    } catch (falha) {
      if (pedido === sequencia.current) {
        const codigo = falha instanceof FalhaDeDados ? falha.codigo : "invalido";
        setErro(
          codigo === "moeda_ofx_invalida"
            ? "O extrato precisa estar em real brasileiro (BRL)."
            : codigo === "sem_permissao" || codigo === "nao_encontrado"
              ? "Este acesso não permite conferir o extrato desta conta."
              : !pickStatement && (codigo === "sem_resposta" || codigo === "sem_internet")
                ? avisoSemServico("Sem conexão para conferir. Tente novamente quando voltar.")
                : "Não foi possível conferir o arquivo. Confira o formato e tente novamente.",
        );
      }
    } finally {
      noAr.current = false;
      setCarregando(false);
    }
  }

  const pendentes =
    previa?.linhas.filter(
      (linha) => linha.situacao === "possivel_vinculo" && !escolhas[linha.linha],
    ).length ?? 0;
  const importaveis =
    previa?.linhas.some(
      (linha) => linha.situacao === "nova" || linha.situacao === "possivel_vinculo",
    ) ?? false;
  const mapa = {
    colunas: { dia: Number(dia) - 1, descricao: Number(descricao) - 1, valor: Number(valor) - 1 },
    data,
    decimal,
    sinalPositivo: sinal,
    primeiraLinha: cabecalho ? ("cabecalho" as const) : ("dados" as const),
  };
  function textoDaOpcao(alvo: OpcaoDoExtrato) {
    const nomeSelecionado = contas.find((item) => item.id === conta)?.nome ?? "conta do extrato";
    const nomeDaConta = alvo.account_id
      ? (contas.find((item) => item.id === alvo.account_id)?.nome ?? "Conta bancária indisponível")
      : "Sem conta bancária";
    const situacao = {
      conta_em_aberto: `Conta em aberto; será baixada usando ${nomeSelecionado}`,
      conta_paga: alvo.account_id
        ? `Conta paga: ${nomeDaConta}`
        : `Conta paga sem conta bancária; será associada a ${nomeSelecionado}`,
      lancamento: `Lançamento: ${nomeDaConta}`,
      transferencia: `Transferência: conta de origem ${nomeDaConta}`,
      importado: `Lançamento já importado: ${nomeDaConta}`,
    }[alvo.origin];
    return `${alvo.dia.split("-").reverse().join("/")} · ${alvo.description ?? "Sem descrição"} · ${situacao}`;
  }
  function irParaProximaEscolha(depoisDe = 0) {
    const faltam =
      previa?.linhas.filter(
        (linha) => linha.situacao === "possivel_vinculo" && !escolhas[linha.linha],
      ) ?? [];
    const proxima = faltam.find((linha) => linha.linha > depoisDe) ?? faltam[0];
    if (proxima) document.getElementById(`${base}-escolha-${proxima.linha}`)?.focus();
  }
  async function confirmar() {
    if (!previa || !conteudo || oculto || pendentes || !importaveis || noAr.current) return;
    setErro(null);
    const choices: EscolhaDoExtrato[] = [];
    for (const linha of previa.linhas) {
      if (linha.situacao === "erro" || linha.situacao === "conhecida") continue;
      const escolha = escolhas[linha.linha] ?? "criar";
      const category = categorias[linha.linha] || null;
      if (escolha === "ignorar") choices.push({ line: linha.linha, action: "ignorar" });
      else if (escolha === "criar") choices.push({ line: linha.linha, action: "criar", category });
      else {
        const alvo = linha.possiveis.find((item) => item.id === escolha);
        if (!alvo) return setErro("Confira as escolhas de vínculo novamente.");
        choices.push({
          line: linha.linha,
          action: "vincular",
          target_id: alvo.id,
          target_version: alvo.version,
          category,
        });
      }
    }
    const novos = {
      account_id: conta,
      format: formato,
      content: conteudo,
      ...(formato === "csv" && { mapping: mapa }),
      choices,
    };
    const feito = await enviar({
      command: "importarExtrato",
      entity_id: loteId,
      observed_version: null,
      changes: Object.fromEntries(Object.entries(novos).map(([nome, next]) => [nome, { next }])),
    });
    noAr.current = true;
    setResolvendo(true);
    try {
      const atual = await carregarImportacoes(conta);
      const lote = atual?.lotes.find((item) => item.id === loteId);
      if (lote) {
        setResultado(
          feito ? "Importação concluída." : "A resposta se perdeu, mas a importação entrou.",
        );
        setPrevia(null);
        setConteudo(null);
        setArquivo(null);
        concluido.current = true;
        aoMudar();
      } else if (!feito)
        setErro(
          pickStatement
            ? "A importação não apareceu na lista. Confira antes de repetir."
            : avisoSemConcluir(
                "A importação não apareceu na lista. Confira a conexão e tente novamente.",
                causa.current,
              ),
        );
      else
        setErro("A importação foi confirmada, mas ainda não apareceu na lista. Atualize a lista.");
    } catch {
      setErro(
        feito
          ? "A importação foi confirmada, mas não foi possível carregar o resultado."
          : pickStatement
            ? "Não foi possível verificar a importação. Confira a lista antes de repetir."
            : "Sem resposta e sem conexão para conferir se a importação entrou. Tente novamente com o mesmo arquivo.",
      );
    } finally {
      noAr.current = false;
      setResolvendo(false);
    }
  }
  async function reverter(id: string, version: number) {
    if (oculto || noAr.current) return;
    setErro(null);
    const feito = await enviar({
      command: "reverterExtrato",
      entity_id: id,
      observed_version: version,
      changes: { reverted: { seen: false, next: true } },
    });
    noAr.current = true;
    setResolvendo(true);
    try {
      const atual = await carregarImportacoes(conta);
      const lote = atual?.lotes.find((item) => item.id === id);
      if (lote?.revertido) {
        setResultado(
          feito ? "Importação desfeita." : "A resposta se perdeu, mas a importação foi desfeita.",
        );
        setConfirmarReversao(null);
        aoMudar();
      } else if (!feito)
        setErro(
          pickStatement
            ? "Não foi possível confirmar a reversão."
            : avisoSemConcluir(
                "Não foi possível confirmar a reversão. Confira a conexão e tente novamente.",
                causa.current,
              ),
        );
    } catch (causa) {
      setErro(
        pickStatement
          ? "Não foi possível conferir a reversão."
          : avisoSemConcluir("Sem conexão para conferir o resultado da reversão.", causa),
      );
    } finally {
      noAr.current = false;
      setResolvendo(false);
    }
  }

  const columns = (
    <fieldset className="financas-extrato-colunas">
      <legend>Como ler as colunas</legend>
      <Campo
        disabled={enviando || resolvendo || carregando}
        id={`${base}-dia`}
        rotulo="Coluna da data"
        type="number"
        min="1"
        max="1000"
        value={dia}
        onChange={(e) => {
          mapaAlterado.current = true;
          setDia(e.target.value);
          invalidar();
        }}
      />
      <Campo
        disabled={enviando || resolvendo || carregando}
        id={`${base}-descricao`}
        rotulo="Coluna da descrição"
        type="number"
        min="1"
        max="1000"
        value={descricao}
        onChange={(e) => {
          mapaAlterado.current = true;
          setDescricao(e.target.value);
          invalidar();
        }}
      />
      <Campo
        disabled={enviando || resolvendo || carregando}
        id={`${base}-valor`}
        rotulo="Coluna do valor"
        type="number"
        min="1"
        max="1000"
        value={valor}
        onChange={(e) => {
          mapaAlterado.current = true;
          setValor(e.target.value);
          invalidar();
        }}
      />
      <CampoEscolha
        disabled={enviando || resolvendo || carregando}
        id={`${base}-data`}
        rotulo="Formato da data"
        value={data}
        onChange={(e) => {
          mapaAlterado.current = true;
          setData(e.target.value as typeof data);
          invalidar();
        }}
      >
        <option value="dia_mes_ano">Dia/mês/ano</option>
        <option value="mes_dia_ano">Mês/dia/ano</option>
        <option value="ano_mes_dia">Ano/mês/dia</option>
      </CampoEscolha>
      <CampoEscolha
        disabled={enviando || resolvendo || carregando}
        id={`${base}-decimal`}
        rotulo="Separador decimal"
        value={decimal}
        onChange={(e) => {
          mapaAlterado.current = true;
          setDecimal(e.target.value as typeof decimal);
          invalidar();
        }}
      >
        <option value=",">Vírgula</option>
        <option value=".">Ponto</option>
      </CampoEscolha>
      <CampoEscolha
        disabled={enviando || resolvendo || carregando}
        id={`${base}-sinal`}
        rotulo="Valor positivo representa"
        value={sinal}
        onChange={(e) => {
          mapaAlterado.current = true;
          setSinal(e.target.value as typeof sinal);
          invalidar();
        }}
      >
        <option value="entrada">Entrada</option>
        <option value="saida">Saída</option>
      </CampoEscolha>
      <Selecao
        rotulo="A primeira linha tem nomes de colunas"
        superficie="janela"
        disabled={enviando || resolvendo || carregando}
        id={`${base}-cabecalho`}
        checked={cabecalho}
        onChange={(e) => {
          mapaAlterado.current = true;
          setCabecalho(e.target.checked);
          invalidar();
        }}
      />
    </fieldset>
  );
  return (
    <Moldura
      titulo="Importar extrato"
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={() => {
        if (!previa) void conferir();
      }}
      ignorarRascunho={() => concluido.current}
      rodape={(fechar) => (
        <>
          <Botao variante="texto" onClick={fechar}>
            Cancelar
          </Botao>
          {pickStatement && !previa ? (
            <Botao
              type="button"
              variante="principal"
              disabled={!conta || !arquivo || carregando || resolvendo || enviando}
              onClick={() => void conferir()}
            >
              Ver prévia
            </Botao>
          ) : (
            <Botao
              type="button"
              variante="principal"
              disabled={
                !previa ||
                !conteudo ||
                oculto ||
                enviando ||
                resolvendo ||
                pendentes > 0 ||
                !importaveis
              }
              onClick={() => void confirmar()}
            >
              Confirmar importação
            </Botao>
          )}
        </>
      )}
    >
      <div className="financas-campos">
        {pickStatement ? (
          !previa && <p>CSV ou OFX de até 2 MB e 5.000 linhas.</p>
        ) : (
          <p>
            Escolha o arquivo e confira os lançamentos antes de importar. Até 2 MB e 5.000 linhas
            por arquivo. É preciso ter internet.
          </p>
        )}
        {!previa &&
          (contas.length === 0 ? (
            <p>Adicione uma conta bancária para conferir um extrato.</p>
          ) : (
            <>
              <CampoEscolha
                disabled={enviando || resolvendo || carregando}
                id={`${base}-conta`}
                rotulo="Conta bancária"
                value={conta}
                onChange={(e) => {
                  mapaAlterado.current = false;
                  setConta(e.target.value);
                  invalidar();
                }}
              >
                {contas.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.nome}
                  </option>
                ))}
              </CampoEscolha>
              {pickStatement ? (
                <div className="financas-arquivo">
                  <Botao
                    type="button"
                    variante="suave"
                    disabled={enviando || resolvendo || carregando}
                    onClick={() => void selectStatement()}
                  >
                    {arquivo ? "Trocar arquivo" : "Escolher arquivo"}
                  </Botao>
                  <span role="status">{arquivo?.name}</span>
                </div>
              ) : (
                <>
                  <Campo
                    disabled={enviando || resolvendo || carregando}
                    id={`${base}-arquivo`}
                    rotulo="Arquivo do extrato"
                    type="file"
                    accept=".csv,.ofx,text/csv,application/x-ofx"
                    onChange={(e) => {
                      const escolhido = e.currentTarget.files?.[0] ?? null;
                      setArquivo(escolhido);
                      if (escolhido?.name.toLowerCase().endsWith(".ofx")) setFormato("ofx");
                      else setFormato("csv");
                      invalidar();
                    }}
                  />
                  <CampoEscolha
                    disabled={enviando || resolvendo || carregando}
                    id={`${base}-formato`}
                    rotulo="Formato do arquivo"
                    value={formato}
                    onChange={(e) => {
                      setFormato(e.target.value as "csv" | "ofx");
                      invalidar();
                    }}
                  >
                    <option value="csv">CSV</option>
                    <option value="ofx">OFX</option>
                  </CampoEscolha>
                </>
              )}
              {formato === "csv" &&
                (pickStatement ? (
                  <details className="financas-mapa">
                    <summary>Colunas e formato do CSV</summary>
                    {columns}
                  </details>
                ) : (
                  columns
                ))}
              {!pickStatement && (
                <Botao
                  type="button"
                  variante="suave"
                  disabled={carregando || oculto}
                  onClick={() => void conferir()}
                >
                  {carregando ? "Conferindo…" : "Ver prévia"}
                </Botao>
              )}
            </>
          ))}
        {erro && <p role="alert">{erro}</p>}
        {oculto ? (
          <Coberto />
        ) : previa?.oculto ? (
          <Coberto />
        ) : previa ? (
          <section aria-label="Prévia do extrato">
            <p>
              {pickStatement ? (
                <>
                  {contas.find((item) => item.id === conta)?.nome} · {arquivo?.name}
                </>
              ) : (
                <>
                  {mesComAno(mes)} · {formato.toUpperCase()}
                </>
              )}
            </p>
            <h3 ref={tituloDaPrevia} tabIndex={-1}>
              Prévia de {previa.linhas.length}{" "}
              {previa.linhas.length === 1 ? "lançamento" : "lançamentos"}
            </h3>
            {pickStatement && (
              <>
                <p className="financas-conferencia">{previewSummary(previa.linhas)}</p>
                <p>Para reverter, use “Desfazer importação” nesta janela.</p>
                <Botao
                  type="button"
                  variante="texto"
                  disabled={enviando || resolvendo}
                  onClick={invalidar}
                >
                  Voltar ao arquivo
                </Botao>
              </>
            )}
            {previa.identidadeConta === "divergente" && (
              <p role="alert">
                O banco, a agência ou a conta do OFX não corresponde à identidade antes confirmada
                para esta conta bancária. Confira o arquivo antes de continuar.
              </p>
            )}
            {previa.identidadeConta === "nao_confirmada" && (
              <p>
                A identidade deste OFX ainda não foi confirmada. Ela será guardada ao confirmar a
                importação.
              </p>
            )}
            {pendentes > 0 && (
              <div className="financas-extrato-pendentes">
                <p role="status">
                  {pendentes === 1 ? "Falta 1 escolha" : `Faltam ${pendentes} escolhas`} de vínculo.
                </p>
                <Botao type="button" variante="texto" onClick={() => irParaProximaEscolha()}>
                  Ir para próxima escolha
                </Botao>
              </div>
            )}
            {previa.linhas.length === 0 ? (
              <p>O arquivo não tem lançamentos.</p>
            ) : (
              <ul className="financas-linhas">
                {previa.linhas.map((linha) => (
                  <li key={linha.linha} className="financas-extrato-item">
                    {"erro" in linha ? (
                      <span>
                        Linha {linha.linha}: {ERROS[linha.erro]}
                      </span>
                    ) : (
                      <>
                        <span className="financas-extrato-descricao">
                          <strong>{linha.descricao}</strong>
                          <br />
                          {linha.dia.split("-").reverse().join("/")} ·{" "}
                          {linha.situacao === "conhecida"
                            ? "Já importada"
                            : linha.situacao === "possivel_vinculo"
                              ? "Possível vínculo para conferir"
                              : "Novo lançamento"}
                        </span>
                        <span className="financas-extrato-valor">
                          <Quantia valor={linha.centavos} sinal />
                        </span>
                        {linha.situacao !== "conhecida" && (
                          <div className="financas-extrato-escolhas">
                            <CampoEscolha
                              disabled={enviando || resolvendo || carregando}
                              id={`${base}-escolha-${linha.linha}`}
                              className={
                                linha.possiveis.length > 5 ? "financas-opcoes-extrato" : undefined
                              }
                              size={linha.possiveis.length > 5 ? 7 : undefined}
                              rotulo={`O que fazer com a linha ${linha.linha}`}
                              value={
                                escolhas[linha.linha] ?? (linha.situacao === "nova" ? "criar" : "")
                              }
                              onChange={(evento) =>
                                setEscolhas((antes) => ({
                                  ...antes,
                                  [linha.linha]: evento.target.value,
                                }))
                              }
                            >
                              {linha.situacao === "possivel_vinculo" && (
                                <option value="">Escolha uma opção</option>
                              )}
                              <option value="criar">Criar lançamento</option>
                              <option value="ignorar">Ignorar linha</option>
                              {[...linha.possiveis]
                                .sort(
                                  (a, b) =>
                                    Number(b.dia === linha.dia) - Number(a.dia === linha.dia),
                                )
                                .map((alvo) => (
                                  <option key={alvo.id} value={alvo.id}>
                                    {textoDaOpcao(alvo)}
                                  </option>
                                ))}
                            </CampoEscolha>
                            {pendentes > 0 && (
                              <Botao
                                type="button"
                                variante="texto"
                                onClick={() => irParaProximaEscolha(linha.linha)}
                              >
                                Próxima escolha de vínculo
                              </Botao>
                            )}
                            {escolhas[linha.linha] !== "ignorar" && (
                              <CampoEscolha
                                disabled={enviando || resolvendo || carregando}
                                id={`${base}-categoria-${linha.linha}`}
                                rotulo={`Categoria da linha ${linha.linha}`}
                                value={categorias[linha.linha] ?? ""}
                                onChange={(evento) =>
                                  setCategorias((antes) => ({
                                    ...antes,
                                    [linha.linha]: evento.target.value as Categoria | "",
                                  }))
                                }
                              >
                                <option value="">Sem categoria</option>
                                {CATEGORIAS.map((categoria) => (
                                  <option key={categoria} value={categoria}>
                                    {ROTULOS_DAS_CATEGORIAS[categoria]}
                                  </option>
                                ))}
                              </CampoEscolha>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
        {falha && !resultado && <p role="alert">{falha}</p>}
        {resultado && <p role="status">{resultado}</p>}
        {!oculto && importacoes?.oculto && <Coberto />}
        {!oculto && importacoes && !importacoes.oculto && (!pickStatement || !previa) && (
          <section aria-label="Importações desta conta">
            <h3>Importações desta conta</h3>
            {importacoes.lotes.length === 0 ? (
              <p>Nenhuma importação nesta conta.</p>
            ) : (
              <ul>
                {importacoes.lotes.map((lote) => (
                  <li key={lote.id}>
                    <p>
                      Importação em{" "}
                      {new Intl.DateTimeFormat("pt-BR", {
                        dateStyle: "short",
                        timeStyle: "short",
                      }).format(new Date(lote.criadoEm))}
                      {lote.revertido ? " · Desfeita" : ""}
                    </p>
                    <p>
                      {lote.gravados} gravados · {lote.vinculados} vinculados · {lote.conhecidos} já
                      conhecidos · {lote.ignorados} ignorados · {lote.erros} com erro
                    </p>
                    {lote.revertido ? (
                      <>
                        <p>
                          {lote.desfeitos} linhas desfeitas ou desvinculadas. Lançamentos feitos à
                          mão e vínculos anteriores ficam preservados.
                        </p>
                        {lote.mantidos.length > 0 && (
                          <>
                            <p>Estas linhas ficaram porque foram editadas ou usadas depois:</p>
                            <ul>
                              {lote.mantidos.map((item) => (
                                <li key={item.linha}>
                                  Linha {item.linha}: {item.descricao} ·{" "}
                                  {item.dia.split("-").reverse().join("/")} ·{" "}
                                  <Quantia valor={item.centavos} sinal /> ·{" "}
                                  {item.motivo === "alterado"
                                    ? "Alterado depois da importação."
                                    : item.motivo === "fatura"
                                      ? "Usado no pagamento de uma fatura."
                                      : "Usado em outro extrato."}
                                </li>
                              ))}
                            </ul>
                          </>
                        )}
                      </>
                    ) : confirmarReversao === lote.id ? (
                      <div>
                        <p>
                          Desfazer esta importação? O que foi editado depois, feito à mão ou
                          vinculado antes será preservado.
                        </p>
                        <Botao
                          type="button"
                          variante="texto"
                          onClick={() => setConfirmarReversao(null)}
                        >
                          Manter importação
                        </Botao>
                        <Botao
                          type="button"
                          variante="suave"
                          disabled={enviando || resolvendo}
                          onClick={() => void reverter(lote.id, lote.version)}
                        >
                          Confirmar desfazer importação
                        </Botao>
                      </div>
                    ) : (
                      <Botao
                        type="button"
                        variante="suave"
                        disabled={enviando || resolvendo}
                        onClick={() => setConfirmarReversao(lote.id)}
                      >
                        Desfazer importação
                      </Botao>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </Moldura>
  );
}
