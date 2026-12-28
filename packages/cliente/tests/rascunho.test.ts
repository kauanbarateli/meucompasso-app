import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  avancarGeracaoDeRascunhos,
  capturarGeracaoDeRascunhos,
  confirmarNavegadorAutorizado,
  criarDepositoDeRascunhos,
  LIMITE_DA_NOTA_NO_RASCUNHO,
  limparRascunhosDoNavegador,
  navegadorAutorizado,
  reservarGeracaoDeRascunhos,
} from "../rascunho.ts";

function armazenamento() {
  const valores = new Map<string, string>();
  return {
    valores,
    getItem: (chave: string) => valores.get(chave) ?? null,
    setItem: (chave: string, valor: string) => void valores.set(chave, valor),
    removeItem: (chave: string) => void valores.delete(chave),
  };
}

const gerarChave = async () =>
  (await webcrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ])) as unknown as CryptoKey;
function criarTrava() {
  let fila: Promise<void> = Promise.resolve();
  return {
    request<T>(_nome: string, operacao: () => Promise<T>): Promise<T> {
      const resultado = fila.then(operacao);
      fila = resultado.then(
        () => {},
        () => {},
      );
      return resultado;
    },
  };
}
/** Regrava a única marca guardada `vezes` vezes, cada uma num registro. */
async function repetirMarca(
  memoria: ReturnType<typeof armazenamento>,
  chave: CryptoKey,
  vezes: number,
) {
  const cifra = webcrypto as unknown as Crypto;
  const de64 = (texto: string) => new Uint8Array(Buffer.from(texto, "base64"));
  const envelope = JSON.parse(memoria.getItem("rascunhos") as string) as {
    versao: number;
    iv: string;
    dados: string;
  };
  const plano = await cifra.subtle.decrypt(
    { name: "AES-GCM", iv: de64(envelope.iv) },
    chave,
    de64(envelope.dados),
  );
  const [marca, ...outras] = JSON.parse(new TextDecoder().decode(plano)) as object[];
  expect(outras).toEqual([]);
  expect(marca).toMatchObject({ registro: "sintetico-0", rascunho: null });
  const marcas = Array.from({ length: vezes }, (_, i) => ({
    ...marca,
    registro: `sintetico-${i}`,
  }));
  const iv = cifra.getRandomValues(new Uint8Array(12));
  const selado = await cifra.subtle.encrypt(
    { name: "AES-GCM", iv },
    chave,
    new TextEncoder().encode(JSON.stringify(marcas)),
  );
  const em64 = (dados: Uint8Array) => Buffer.from(dados).toString("base64");
  memoria.setItem(
    "rascunhos",
    JSON.stringify({ versao: envelope.versao, iv: em64(iv), dados: em64(new Uint8Array(selado)) }),
  );
}

const trava = criarTrava();
const agora = () => 1_000_000;
const rascunho = {
  tela: "nova-tarefa" as const,
  registro: null,
  versao: null,
  titulo: "Texto sintético protegido",
  descricao: "Detalhe sintético protegido",
  prazo: null,
  hora: null,
};

describe("depósito de rascunhos", () => {
  it("guarda a nota nova e a editada, e recusa a grande demais em vez de cortar", async () => {
    const memoria = armazenamento();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava: criarTrava(),
      agora,
    });
    const nova = { ...rascunho, tela: "nova-nota" as const, descricao: "x".repeat(20_000) };
    const editada = {
      ...rascunho,
      tela: "detalhe-nota" as const,
      registro: "nota-sintetica",
      versao: 3,
    };
    expect(await deposito.gravar(nova)).toBe(true);
    expect(await deposito.gravar(editada)).toBe(true);
    expect(await deposito.ler("nova-nota", null)).toEqual(nova);
    expect(await deposito.ler("detalhe-nota", "nota-sintetica")).toEqual(editada);
    expect([...memoria.valores.values()].join()).not.toContain("protegido");

    const grande = { ...editada, descricao: "x".repeat(LIMITE_DA_NOTA_NO_RASCUNHO + 1) };
    await expect(deposito.gravar(grande)).rejects.toThrow("não pode virar rascunho");
    expect(await deposito.ler("detalhe-nota", "nota-sintetica")).toEqual(editada);
  });

  it("abre espaço quando 256 marcas antigas de descarte ocupam o depósito", async () => {
    const memoria = armazenamento();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava: criarTrava(),
      agora,
    });
    for (let i = 0; i < 256; i++) {
      const dado = {
        ...rascunho,
        tela: "detalhe-tarefa" as const,
        registro: `sintetico-${i}`,
        versao: 1,
      };
      expect(await deposito.gravar(dado)).toBe(true);
      expect(await deposito.remover(dado.tela, dado.registro)).toBe(true);
    }
    expect(await deposito.gravar(rascunho)).toBe(true);
    expect(await deposito.ler(rascunho.tela, null)).toEqual(rascunho);
  });

  it("grava um texto grande no mesmo base64 de sempre e o lê de volta", async () => {
    const memoria = armazenamento();
    const chave = await gerarChave();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave,
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava: criarTrava(),
      agora,
    });
    // Passa de vários blocos de 32 KB e usa caracteres de um e de vários bytes.
    const grande = {
      ...rascunho,
      tela: "nova-nota" as const,
      descricao: "ação sintética 😀 ".repeat(8_000),
    };
    expect(await deposito.gravar(grande)).toBe(true);
    const envelope = JSON.parse(memoria.getItem("rascunhos") as string) as {
      iv: string;
      dados: string;
    };
    for (const texto of [envelope.iv, envelope.dados])
      expect(Buffer.from(texto, "base64").toString("base64")).toBe(texto);
    expect(await deposito.ler("nova-nota", null)).toEqual(grande);
  });

  it("invalida uma aba antiga ao retirar uma marca descartada", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const chave = await gerarChave();
    const fontes = {
      armazenamento: memoria,
      chave,
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava: coordenacao,
      agora,
    };
    const principal = criarDepositoDeRascunhos(fontes);
    const antiga = criarDepositoDeRascunhos(fontes);
    const primeiro = {
      ...rascunho,
      tela: "detalhe-tarefa" as const,
      registro: "sintetico-0",
      versao: 1,
    };
    expect(await antiga.ler(primeiro.tela, primeiro.registro)).toBeNull();
    expect(await principal.gravar(primeiro)).toBe(true);
    expect(await principal.remover(primeiro.tela, primeiro.registro)).toBe(true);
    // A marca verdadeira é copiada até encher. Fazer as 256 pela porta cifra a lista inteira
    // centenas de vezes e não cabe no prazo do teste.
    await repetirMarca(memoria, chave, 256);
    expect(await principal.gravar(rascunho)).toBe(true);
    expect(await antiga.gravar(primeiro)).toBe(false);
    expect(await principal.ler(rascunho.tela, null)).toEqual(rascunho);
  });

  it("troca a chave sem perder os textos e invalida abas antigas", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const chaveAntiga = await gerarChave();
    const chaveNova = await gerarChave();
    const fontes = {
      armazenamento: memoria,
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava: coordenacao,
      agora,
    };
    const ativa = criarDepositoDeRascunhos({ ...fontes, chave: chaveAntiga });
    const antiga = criarDepositoDeRascunhos({ ...fontes, chave: chaveAntiga });
    expect(await ativa.gravar(rascunho)).toBe(true);
    expect(await antiga.ler(rascunho.tela, null)).toEqual(rascunho);
    expect(await ativa.trocarChave(chaveNova)).toBe(true);
    expect(await antiga.gravar({ ...rascunho, titulo: "texto antigo" })).toBe(false);
    const nova = criarDepositoDeRascunhos({ ...fontes, chave: chaveNova });
    expect(await nova.ler(rascunho.tela, null)).toEqual(rascunho);
  });

  it("separa captura e compromisso por tela, registro e versão", async () => {
    const memoria = armazenamento();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava: criarTrava(),
      agora,
    });
    const captura = {
      ...rascunho,
      tela: "nova-captura" as const,
      titulo: "",
      descricao: "Captura sintética",
    };
    const evento = {
      ...rascunho,
      tela: "detalhe-compromisso" as const,
      registro: "evento-sintetico",
      versao: 2,
      descricao: "Conteúdo sintético",
    };
    expect(await deposito.gravar(captura)).toBe(true);
    expect(await deposito.gravar(evento)).toBe(true);
    expect(await deposito.ler(captura.tela, null)).toEqual(captura);
    expect(await deposito.ler(evento.tela, evento.registro)).toEqual(evento);
    await expect(
      deposito.gravar({ ...captura, senha: "não guardar" } as typeof captura),
    ).rejects.toThrow();
  });

  it("guarda os identificadores só da captura nova, e abre o rascunho sem eles", async () => {
    const memoria = armazenamento();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava: criarTrava(),
      agora,
    });
    const antigo = {
      ...rascunho,
      tela: "nova-captura" as const,
      titulo: "",
      descricao: "Captura sintética",
    };
    const captura = {
      ...antigo,
      envio: { captura: "captura-sintetica", destino: "destino-sintetico" },
    };
    expect(await deposito.gravar(antigo)).toBe(true);
    expect(await deposito.ler("nova-captura", null)).toEqual(antigo);
    expect(await deposito.gravar(captura)).toBe(true);
    expect(await deposito.ler("nova-captura", null)).toEqual(captura);
    expect([...memoria.valores.values()].join()).not.toContain("destino-sintetico");

    await expect(deposito.gravar({ ...rascunho, envio: captura.envio })).rejects.toThrow();
    await expect(
      deposito.gravar({ ...captura, envio: { captura: "sem o destino" } } as typeof captura),
    ).rejects.toThrow();
  });

  it("guarda o identificador do evento novo, e cada tela só o envio dela", async () => {
    const memoria = armazenamento();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava: criarTrava(),
      agora,
    });
    const evento = {
      ...rascunho,
      tela: "novo-compromisso" as const,
      envio: { evento: "evento-sintetico" },
    };
    expect(await deposito.gravar(evento)).toBe(true);
    expect(await deposito.ler("novo-compromisso", null)).toEqual(evento);
    expect([...memoria.valores.values()].join()).not.toContain("evento-sintetico");

    await expect(
      deposito.gravar({ ...evento, tela: "detalhe-compromisso", registro: "um" }),
    ).rejects.toThrow();
    await expect(deposito.gravar({ ...evento, tela: "nova-captura" })).rejects.toThrow();
    await expect(
      deposito.gravar({ ...evento, envio: { captura: "um", destino: "dois" } }),
    ).rejects.toThrow();
  });

  it("tolera campo que não conhece, sem apagar, e deixa o envio fora do rascunho", async () => {
    const memoria = armazenamento();
    const chave = await gerarChave();
    const cifra = webcrypto as unknown as Crypto;
    const abrir = async () => {
      const { iv, dados } = JSON.parse(memoria.valores.get("rascunhos") as string);
      const bytes = (texto: string) => Uint8Array.from(Buffer.from(texto, "base64"));
      const plano = await cifra.subtle.decrypt(
        { name: "AES-GCM", iv: bytes(iv) },
        chave,
        bytes(dados),
      );
      return JSON.parse(new TextDecoder().decode(plano));
    };
    // Gravado por uma versão mais nova, com um campo que esta não conhece.
    const iv = cifra.getRandomValues(new Uint8Array(12));
    const selado = await cifra.subtle.encrypt(
      { name: "AES-GCM", iv },
      chave,
      new TextEncoder().encode(
        JSON.stringify([
          {
            tela: "nova-tarefa",
            registro: null,
            revisao: "de-outra-versao",
            rascunho: { ...rascunho, novidade: "campo futuro" },
            vence: agora() + 1_000,
          },
        ]),
      ),
    );
    memoria.setItem(
      "rascunhos",
      JSON.stringify({
        versao: 2,
        iv: Buffer.from(iv).toString("base64"),
        dados: Buffer.from(selado).toString("base64"),
      }),
    );
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave,
      autorizado: true,
      cifra,
      trava: criarTrava(),
      agora,
    });
    expect(await deposito.ler("nova-tarefa", null)).toEqual(rascunho);

    const envio = { captura: "captura-sintetica", destino: "destino-sintetico" };
    const captura = { ...rascunho, tela: "nova-captura" as const, titulo: "", envio };
    expect(await deposito.ler("nova-captura", null)).toBeNull();
    expect(await deposito.gravar(captura)).toBe(true);
    const entradas = await abrir();
    expect(entradas[0].rascunho.novidade).toBe("campo futuro");
    // A versão anterior recusa o rascunho com campo a mais, mas ignora o que está na entrada.
    expect(entradas[1].rascunho).not.toHaveProperty("envio");
    expect(entradas[1].envio).toEqual(envio);
    expect(await deposito.ler("nova-captura", null)).toEqual(captura);
  });

  it("entrada atrasada não avança a geração assumida por outra sessão", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const fontes = {
      armazenamento: memoria,
      trava: coordenacao,
      cifra: webcrypto as unknown as Crypto,
    };
    const anterior = await reservarGeracaoDeRascunhos({ ...fontes, autorizado: true });
    const nova = await avancarGeracaoDeRascunhos(fontes);
    expect(nova).not.toBe(anterior);
    expect(await avancarGeracaoDeRascunhos({ ...fontes, geracaoEsperada: anterior })).toBeNull();
    expect(await capturarGeracaoDeRascunhos(fontes)).toBe(nova);
  });

  it("guarda os valores vistos da tarefa para comparar uma alteração posterior", async () => {
    const deposito = criarDepositoDeRascunhos({
      armazenamento: armazenamento(),
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava: criarTrava(),
      agora,
    });
    const detalhe = {
      ...rascunho,
      tela: "detalhe-tarefa" as const,
      registro: "tarefa-sintetica",
      versao: 2,
      base: { titulo: "Original", descricao: "", prazo: null, hora: null },
    };
    expect(await deposito.gravar(detalhe)).toBe(true);
    expect(await deposito.ler(detalhe.tela, detalhe.registro)).toEqual(detalhe);
    await expect(
      deposito.gravar({
        ...detalhe,
        base: { ...detalhe.base, senha: "não guardar" },
      } as typeof detalhe),
    ).rejects.toThrow();
  });

  it("aba reaberta após a troca de chave conserva a revisão observada", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const antiga = await gerarChave();
    const nova = await gerarChave();
    const fontes = {
      armazenamento: memoria,
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava: coordenacao,
      agora,
    };
    const a = criarDepositoDeRascunhos({ ...fontes, chave: antiga });
    const b = criarDepositoDeRascunhos({ ...fontes, chave: antiga });
    expect(await a.gravar(rascunho)).toBe(true);
    expect(await b.ler(rascunho.tela, null)).toEqual(rascunho);
    expect(await a.trocarChave(nova)).toBe(true);
    const retomada = criarDepositoDeRascunhos({
      ...fontes,
      chave: nova,
      observacoesIniciais: b.observacoes(),
    });
    const atualizado = { ...rascunho, titulo: "Texto sintético da outra aba" };
    expect(await retomada.gravar(atualizado)).toBe(true);
    const stale = criarDepositoDeRascunhos({
      ...fontes,
      chave: nova,
      observacoesIniciais: b.observacoes(),
    });
    expect(await stale.gravar({ ...rascunho, titulo: "Edição antiga" })).toBe(false);
    expect(await retomada.ler(rascunho.tela, null)).toEqual(atualizado);
  });

  it("não guarda nada com a autorização desligada por padrão", async () => {
    const memoria = armazenamento();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      cifra: webcrypto as unknown as Crypto,
      trava,
      agora,
    });
    expect(await deposito.gravar(rascunho)).toBe(false);
    expect(memoria.valores.size).toBe(0);
    expect(await deposito.ler("nova-tarefa", null)).toBeNull();
  });

  it("guarda texto cifrado sem identificar a conta e outra conta não vê o rascunho", async () => {
    const memoria = armazenamento();
    const chaveA = await gerarChave();
    const chaveB = await gerarChave();
    const a = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: chaveA,
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava,
      agora,
    });
    const b = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: chaveB,
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava,
      agora,
    });
    expect(await a.gravar(rascunho)).toBe(true);
    expect([...memoria.valores.keys()].sort()).toEqual(["rascunhos", "rascunhos-geracao"]);
    const guardado = JSON.stringify([...memoria.valores]);
    expect(guardado).not.toContain(rascunho.titulo);
    expect(guardado).not.toContain(rascunho.descricao);
    expect(await a.ler("nova-tarefa", null)).toEqual(rascunho);
    expect(await b.ler("nova-tarefa", null)).toBeNull();
    expect(await a.ler("nova-tarefa", null)).toEqual(rascunho);
  });

  it("separa rascunhos por tela e registro e conserva a versão vista", async () => {
    const memoria = armazenamento();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava,
      agora,
    });
    const detalhe = {
      ...rascunho,
      tela: "detalhe-tarefa" as const,
      registro: "tarefa-sintetica",
      versao: 3,
      titulo: "Outro rascunho",
    };
    await deposito.gravar(rascunho);
    await deposito.gravar(detalhe);
    expect(await deposito.ler("nova-tarefa", null)).toEqual(rascunho);
    expect(await deposito.ler("detalhe-tarefa", detalhe.registro)).toEqual(detalhe);
  });

  it("duas abas preservam os rascunhos gravados ao mesmo tempo", async () => {
    const memoria = armazenamento();
    const chave = await gerarChave();
    const coordenacao = criarTrava();
    const criar = () =>
      criarDepositoDeRascunhos({
        armazenamento: memoria,
        chave,
        autorizado: true,
        cifra: webcrypto as unknown as Crypto,
        trava: coordenacao,
        agora,
      });
    const primeira = criar();
    const segunda = criar();
    const detalhe = {
      ...rascunho,
      tela: "detalhe-tarefa" as const,
      registro: "tarefa-sintetica",
      versao: 2,
    };
    expect(await Promise.all([primeira.gravar(rascunho), segunda.gravar(detalhe)])).toEqual([
      true,
      true,
    ]);
    expect(await primeira.ler("nova-tarefa", null)).toEqual(rascunho);
    expect(await primeira.ler("detalhe-tarefa", detalhe.registro)).toEqual(detalhe);
  });

  it("a saída impede que uma aba antiga volte a gravar depois da limpeza", async () => {
    const memoria = armazenamento();
    const chave = await gerarChave();
    const coordenacao = criarTrava();
    const criar = () =>
      criarDepositoDeRascunhos({
        armazenamento: memoria,
        chave,
        autorizado: true,
        cifra: webcrypto as unknown as Crypto,
        trava: coordenacao,
        agora,
      });
    const antiga = criar();
    const saida = criar();
    await antiga.gravar(rascunho);
    await saida.apagar();
    expect(await antiga.gravar(rascunho)).toBe(false);
    expect(await antiga.ler("nova-tarefa", null)).toBeNull();
    expect(memoria.valores.has("rascunhos")).toBe(false);
  });

  it("sair imediatamente após abrir remove um rascunho existente", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const chave = await gerarChave();
    const criar = () =>
      criarDepositoDeRascunhos({
        armazenamento: memoria,
        chave,
        autorizado: true,
        cifra: webcrypto as unknown as Crypto,
        trava: coordenacao,
        agora,
      });
    const anterior = criar();
    await anterior.gravar(rascunho);
    const abrindo = criar();
    await abrindo.apagar();
    expect(memoria.valores.has("rascunhos")).toBe(false);
    expect(await anterior.ler("nova-tarefa", null)).toBeNull();
  });

  it("uma aba antiga não apaga o rascunho criado depois da troca de conta", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const chaveA = await gerarChave();
    const chaveB = await gerarChave();
    const criar = (chave: CryptoKey) =>
      criarDepositoDeRascunhos({
        armazenamento: memoria,
        chave,
        autorizado: true,
        cifra: webcrypto as unknown as Crypto,
        trava: coordenacao,
        agora,
      });
    const saida = criar(chaveA);
    const antiga = criar(chaveA);
    await saida.gravar(rascunho);
    await saida.apagar();
    const nova = criar(chaveB);
    const deB = { ...rascunho, titulo: "Texto sintético de B" };
    expect(await nova.gravar(deB)).toBe(true);
    await antiga.apagar();
    expect(await nova.ler("nova-tarefa", null)).toEqual(deB);
  });

  it("uma aba antiga não recria rascunho salvo ou descartado em outra", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const chave = await gerarChave();
    const criar = () =>
      criarDepositoDeRascunhos({
        armazenamento: memoria,
        chave,
        autorizado: true,
        cifra: webcrypto as unknown as Crypto,
        trava: coordenacao,
        agora,
      });
    const atual = criar();
    const antiga = criar();
    await atual.gravar(rascunho);
    expect(await antiga.ler("nova-tarefa", null)).toEqual(rascunho);
    await atual.remover("nova-tarefa", null);
    expect(await antiga.gravar(rascunho)).toBe(false);
    expect(await atual.ler("nova-tarefa", null)).toBeNull();
    const novo = { ...rascunho, titulo: "Nova edição sintética" };
    expect(await atual.gravar(novo)).toBe(true);
    expect(await atual.ler("nova-tarefa", null)).toEqual(novo);
  });

  it("reconhece a remoção por outra aba sem recriar ou apagar edições posteriores", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const chave = await gerarChave();
    const criar = () =>
      criarDepositoDeRascunhos({
        armazenamento: memoria,
        chave,
        autorizado: true,
        cifra: webcrypto as unknown as Crypto,
        trava: coordenacao,
        agora,
      });
    const atual = criar();
    const antiga = criar();
    expect(await atual.gravar(rascunho)).toBe(true);
    expect(await antiga.ler("nova-tarefa", null)).toEqual(rascunho);
    expect(await atual.remover("nova-tarefa", null)).toBe(true);
    expect(await antiga.remover("nova-tarefa", null)).toBe(true);
    expect(await antiga.gravar(rascunho)).toBe(false);
    expect(await atual.ler("nova-tarefa", null)).toBeNull();
    const novo = { ...rascunho, titulo: "Nova edição sintética" };
    expect(await atual.gravar(novo)).toBe(true);
    expect(await antiga.remover("nova-tarefa", null)).toBe(false);
    expect(await atual.ler("nova-tarefa", null)).toEqual(novo);
  });

  it("texto escrito depois de outra aba salvar a mesma gaveta continua protegido", async () => {
    const memoria = armazenamento();
    const chave = await gerarChave();
    const coordenacao = criarTrava();
    const criar = () =>
      criarDepositoDeRascunhos({
        armazenamento: memoria,
        chave,
        autorizado: true,
        cifra: webcrypto as unknown as Crypto,
        trava: coordenacao,
        agora,
      });
    const primeira = criar();
    const segunda = criar();
    const nota = {
      ...rascunho,
      tela: "detalhe-nota" as const,
      registro: "nota-sintetica",
      versao: 1,
    };
    // A primeira viu a gaveta vazia; a segunda escreveu, salvou e a esvaziou.
    expect(await primeira.ler(nota.tela, nota.registro)).toBeNull();
    expect(await segunda.gravar(nota)).toBe(true);
    expect(await segunda.remover(nota.tela, nota.registro)).toBe(true);
    const depois = { ...nota, descricao: "Texto escrito depois, só na primeira aba" };
    expect(await primeira.gravar(depois)).toBe(true);
    expect(await segunda.ler(nota.tela, nota.registro)).toEqual(depois);

    // O que a primeira já tinha gravado e a outra tirou não volta; o que se escreve depois, sim.
    expect(await segunda.remover(nota.tela, nota.registro)).toBe(true);
    expect(await primeira.gravar(depois)).toBe(false);
    expect(await primeira.gravar({ ...depois, versao: 2 })).toBe(false);
    expect(await segunda.ler(nota.tela, nota.registro)).toBeNull();
    const maisNovo = { ...depois, descricao: "Mais uma frase nova" };
    expect(await primeira.gravar(maisNovo)).toBe(true);
    expect(await segunda.ler(nota.tela, nota.registro)).toEqual(maisNovo);
  });

  it("uma edição antiga não sobrescreve a edição de outra aba", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const chave = await gerarChave();
    const criar = () =>
      criarDepositoDeRascunhos({
        armazenamento: memoria,
        chave,
        autorizado: true,
        cifra: webcrypto as unknown as Crypto,
        trava: coordenacao,
        agora,
      });
    const primeira = criar();
    const segunda = criar();
    await primeira.gravar(rascunho);
    await segunda.ler("nova-tarefa", null);
    const atualizado = { ...rascunho, titulo: "Edição mais recente" };
    expect(await primeira.gravar(atualizado)).toBe(true);
    expect(await segunda.gravar({ ...rascunho, titulo: "Edição antiga" })).toBe(false);
    expect(await primeira.ler("nova-tarefa", null)).toEqual(atualizado);
  });

  it("só autoriza este navegador após confirmação e desliga na limpeza", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const cifra = webcrypto as unknown as Crypto;
    expect(navegadorAutorizado(memoria)).toBe(false);
    const geracao = await reservarGeracaoDeRascunhos({
      armazenamento: memoria,
      trava: coordenacao,
      cifra,
      autorizado: true,
    });
    expect(navegadorAutorizado(memoria)).toBe(false);
    expect(
      await confirmarNavegadorAutorizado({
        armazenamento: memoria,
        trava: coordenacao,
        geracaoEsperada: geracao as string,
      }),
    ).toBe(true);
    expect(navegadorAutorizado(memoria)).toBe(true);
    await limparRascunhosDoNavegador({ armazenamento: memoria, trava: coordenacao, cifra });
    expect(navegadorAutorizado(memoria)).toBe(false);
    expect(
      await confirmarNavegadorAutorizado({
        armazenamento: memoria,
        trava: coordenacao,
        geracaoEsperada: geracao as string,
      }),
    ).toBe(false);
    expect(navegadorAutorizado(memoria)).toBe(false);
  });

  it("uma resposta atrasada da chave não grava depois da troca de conta", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const cifra = webcrypto as unknown as Crypto;
    const geracaoEsperada = await reservarGeracaoDeRascunhos({
      armazenamento: memoria,
      trava: coordenacao,
      cifra,
      autorizado: true,
    });
    expect(geracaoEsperada).not.toBeNull();
    await limparRascunhosDoNavegador({ armazenamento: memoria, trava: coordenacao, cifra });
    const atrasada = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra,
      trava: coordenacao,
      geracaoEsperada: geracaoEsperada as string,
      agora,
    });
    expect(await atrasada.gravar(rascunho)).toBe(false);
    expect(memoria.valores.has("rascunhos")).toBe(false);
  });

  it("sem autorização não reserva nem deixa marcador no navegador", async () => {
    const memoria = armazenamento();
    expect(
      await reservarGeracaoDeRascunhos({
        armazenamento: memoria,
        trava: criarTrava(),
        cifra: webcrypto as unknown as Crypto,
      }),
    ).toBeNull();
    expect(memoria.valores.size).toBe(0);
  });

  it("entrada invalida abas antigas sem apagar rascunho recuperável", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const cifra = webcrypto as unknown as Crypto;
    const chave = await gerarChave();
    const antiga = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave,
      autorizado: true,
      cifra,
      trava: coordenacao,
      agora,
    });
    await antiga.gravar(rascunho);
    const anterior = await capturarGeracaoDeRascunhos({
      armazenamento: memoria,
      trava: coordenacao,
    });
    const nova = await avancarGeracaoDeRascunhos({
      armazenamento: memoria,
      trava: coordenacao,
      cifra,
    });
    expect(nova).not.toBe(anterior);
    expect(await antiga.gravar(rascunho)).toBe(false);
    const reaberta = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave,
      autorizado: true,
      cifra,
      trava: coordenacao,
      geracaoEsperada: nova as string,
      agora,
    });
    expect(await reaberta.ler("nova-tarefa", null)).toEqual(rascunho);
  });

  it("uma resposta tardia de saída não apaga dados da nova sessão", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const cifra = webcrypto as unknown as Crypto;
    const chave = await gerarChave();
    const antiga = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave,
      autorizado: true,
      cifra,
      trava: coordenacao,
      agora,
    });
    await antiga.gravar(rascunho);
    const anterior = await capturarGeracaoDeRascunhos({
      armazenamento: memoria,
      trava: coordenacao,
    });
    const nova = await avancarGeracaoDeRascunhos({
      armazenamento: memoria,
      trava: coordenacao,
      cifra,
    });
    expect(
      await limparRascunhosDoNavegador({
        armazenamento: memoria,
        trava: coordenacao,
        cifra,
        geracaoEsperada: anterior,
      }),
    ).toBe(false);
    const reaberta = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave,
      autorizado: true,
      cifra,
      trava: coordenacao,
      geracaoEsperada: nova as string,
      agora,
    });
    expect(await reaberta.ler("nova-tarefa", null)).toEqual(rascunho);
  });

  it("limpa conteúdo que a chave atual não abre, sem apagar o que ela abre", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const cifra = webcrypto as unknown as Crypto;
    const chaveA = await gerarChave();
    const chaveB = await gerarChave();
    const a = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: chaveA,
      autorizado: true,
      cifra,
      trava: coordenacao,
      agora,
    });
    await a.gravar(rascunho);
    expect(await a.limparIlegivel()).toBe(true);
    expect(await a.ler("nova-tarefa", null)).toEqual(rascunho);
    const b = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: chaveB,
      autorizado: true,
      cifra,
      trava: coordenacao,
      agora,
    });
    expect(await b.limparIlegivel()).toBe(true);
    expect(memoria.valores.has("rascunhos")).toBe(false);
  });

  it("não apaga um rascunho quando a cifra está indisponível", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const chave = await gerarChave();
    const cifra = webcrypto as unknown as Crypto;
    const original = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave,
      autorizado: true,
      cifra,
      trava: coordenacao,
      agora,
    });
    await original.gravar(rascunho);
    const indisponivel = {
      getRandomValues: (dados: Uint8Array<ArrayBuffer>) => webcrypto.getRandomValues(dados),
      subtle: {
        decrypt: async () => {
          throw Object.assign(new Error("indisponível"), { name: "NotSupportedError" });
        },
      },
    } as unknown as Crypto;
    const leitor = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave,
      autorizado: true,
      cifra: indisponivel,
      trava: coordenacao,
      agora,
    });
    await expect(leitor.limparIlegivel()).rejects.toThrow();
    expect(await original.ler("nova-tarefa", null)).toEqual(rascunho);
  });

  it("conserva registro de tela desconhecida ao ler e gravar outras telas", async () => {
    const memoria = armazenamento();
    const cifra = webcrypto as unknown as Crypto;
    const chave = await gerarChave();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave,
      autorizado: true,
      cifra,
      trava: criarTrava(),
      agora,
    });
    expect(await deposito.gravar(rascunho)).toBe(true);
    const envelope = JSON.parse(memoria.getItem("rascunhos") ?? "null");
    const bytes = (texto: string) => Uint8Array.from(atob(texto), (c) => c.charCodeAt(0));
    const base64 = (dados: Uint8Array) =>
      btoa(Array.from(dados, (n) => String.fromCharCode(n)).join(""));
    const anterior = await cifra.subtle.decrypt(
      { name: "AES-GCM", iv: bytes(envelope.iv) },
      chave,
      bytes(envelope.dados),
    );
    const entradas = JSON.parse(new TextDecoder().decode(anterior));
    const futuro = {
      tela: "detalhe-nota-futura",
      registro: "nota-sintetica",
      revisao: "revisao-futura",
      rascunho: { texto: "Nota sintética" },
      vence: agora() - 1,
    };
    entradas.push(futuro);
    const iv = cifra.getRandomValues(new Uint8Array(12));
    const selado = await cifra.subtle.encrypt(
      { name: "AES-GCM", iv },
      chave,
      new TextEncoder().encode(JSON.stringify(entradas)),
    );
    memoria.setItem(
      "rascunhos",
      JSON.stringify({ versao: 2, iv: base64(iv), dados: base64(new Uint8Array(selado)) }),
    );
    expect(await deposito.limparIlegivel()).toBe(true);
    expect(await deposito.ler(rascunho.tela, null)).toEqual(rascunho);
    expect(await deposito.gravar({ ...rascunho, titulo: "Alteração sintética" })).toBe(true);
    const atualizado = JSON.parse(memoria.getItem("rascunhos") ?? "null");
    const plano = await cifra.subtle.decrypt(
      { name: "AES-GCM", iv: bytes(atualizado.iv) },
      chave,
      bytes(atualizado.dados),
    );
    expect(JSON.parse(new TextDecoder().decode(plano))).toContainEqual(futuro);
  });

  it("não apaga um formato futuro que ainda não sabe ler", async () => {
    const memoria = armazenamento();
    const cifra = webcrypto as unknown as Crypto;
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra,
      trava: criarTrava(),
      agora,
    });
    await deposito.gravar(rascunho);
    const anterior = memoria.valores.get("rascunhos");
    if (!anterior) throw new Error("Falta o rascunho sintético.");
    const futuro = { ...JSON.parse(anterior), versao: 3 };
    memoria.valores.set("rascunhos", JSON.stringify(futuro));
    await expect(deposito.limparIlegivel()).rejects.toThrow();
    expect(memoria.valores.get("rascunhos")).toBe(JSON.stringify(futuro));
    memoria.valores.set("rascunhos", anterior);
    expect(await deposito.ler("nova-tarefa", null)).toEqual(rascunho);
  });

  it("uma limpeza tardia de conteúdo ilegível não apaga dados da sessão seguinte", async () => {
    const memoria = armazenamento();
    const coordenacao = criarTrava();
    const cifra = webcrypto as unknown as Crypto;
    const chaveA = await gerarChave();
    const chaveB = await gerarChave();
    const antiga = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: chaveA,
      autorizado: true,
      cifra,
      trava: coordenacao,
      agora,
    });
    await antiga.gravar(rascunho);
    await antiga.apagar();
    const nova = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: chaveB,
      autorizado: true,
      cifra,
      trava: coordenacao,
      agora,
    });
    const deB = { ...rascunho, titulo: "Rascunho sintético novo" };
    await nova.gravar(deB);
    expect(await antiga.limparIlegivel()).toBe(false);
    expect(await nova.ler("nova-tarefa", null)).toEqual(deB);
  });

  it("não retoma um rascunho depois de 30 dias", async () => {
    const memoria = armazenamento();
    let instante = 1_000_000;
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava,
      agora: () => instante,
    });
    await deposito.gravar(rascunho);
    instante += 30 * 24 * 60 * 60 * 1000;
    expect(await deposito.ler("nova-tarefa", null)).toBeNull();
    expect(memoria.valores.has("rascunhos")).toBe(false);
  });

  it("recusa uma chave exportável", async () => {
    const memoria = armazenamento();
    const chave = (await webcrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
      "encrypt",
      "decrypt",
    ])) as unknown as CryptoKey;
    expect(() =>
      criarDepositoDeRascunhos({
        armazenamento: memoria,
        chave,
        cifra: webcrypto as unknown as Crypto,
        trava,
        agora,
      }),
    ).toThrow();
    expect(memoria.valores.size).toBe(0);
  });

  it("só aceita telas e campos explicitamente autorizados e permite apagar", async () => {
    const memoria = armazenamento();
    const deposito = criarDepositoDeRascunhos({
      armazenamento: memoria,
      chave: await gerarChave(),
      autorizado: true,
      cifra: webcrypto as unknown as Crypto,
      trava,
      agora,
    });
    await expect(deposito.gravar({ ...rascunho, tela: "senha" } as never)).rejects.toThrow();
    await expect(deposito.gravar({ ...rascunho, tela: "cofre" } as never)).rejects.toThrow();
    await expect(
      deposito.gravar({ ...rascunho, senha: "segredo sintético" } as never),
    ).rejects.toThrow();
    expect(memoria.valores.has("rascunhos")).toBe(false);
    await deposito.gravar(rascunho);
    await deposito.apagar();
    expect(memoria.valores.has("rascunhos")).toBe(false);
  });
});
