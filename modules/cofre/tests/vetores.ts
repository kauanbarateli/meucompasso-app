import vetores from "../../../docs/provas/PR-08/vetores/cofre-v1.json" with { type: "json" };
import { criptografiaDoCofre } from "../interface.tsx";

const { a, b } = vetores.cofres;
const vetorDoPasse = {
  // Resposta independente montada com HKDF do OpenSSL sobre o Cofre A do PR-08.
  prova: "47xmR0bue6_8Kr-dg1JdZSi29vwpX3P6Y2XeV8P57fk",
  resumo: "d51hZOCXp3K0LrgaFfGtPTXAODGxDqxq3Ic8tvq0yHU",
};
const metadados = {
  format: vetores.format,
  vault_id: a.vault_id,
  kdf: vetores.kdf,
  password_salt: a.senha.salt,
};

function lerBytes(texto: string) {
  return Uint8Array.from(atob(texto.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

function escreverBytes(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function contextoDoItem(id: string, versao: number) {
  const utf8 = new TextEncoder();
  const partes = ["cofre/1/item", a.account_id, a.vault_id, id, String(versao)].map((texto) =>
    utf8.encode(texto),
  );
  const saida = new Uint8Array(8 + partes.reduce((total, parte) => total + 8 + parte.length, 0));
  const vista = new DataView(saida.buffer);
  vista.setBigUint64(0, BigInt(partes.length), true);
  let posicao = 8;
  for (const parte of partes) {
    vista.setBigUint64(posicao, BigInt(parte.length), true);
    saida.set(parte, posicao + 8);
    posicao += 8 + parte.length;
  }
  return saida;
}

async function conferir() {
  const cofre = criptografiaDoCofre(a.account_id);
  let passou = 0;
  const falhou: string[] = [];
  async function prova(nome: string, executar: () => boolean | Promise<boolean>) {
    try {
      if (await executar()) passou++;
      else falhou.push(nome);
    } catch {
      falhou.push(nome);
    }
  }
  async function recusa(nome: string, executar: () => Promise<unknown>, codigo: string) {
    await prova(nome, async () => {
      try {
        await executar();
        return false;
      } catch (erro) {
        return erro instanceof Error && erro.message === codigo;
      }
    });
  }
  await prova("via da senha, envelope autenticado e prova do passe", async () => {
    const via = await cofre.porSenha(metadados, a.senha.password);
    if (via.verificador !== a.senha.verifier) return false;
    const aberto = await via.abrir(a.senha.envelope, { provaDeTroca: true });
    return (
      aberto.itens.algorithm.name === "AES-GCM" &&
      !aberto.itens.extractable &&
      aberto.provaDaChave === a.key_proof &&
      aberto.provaDoPasse === vetorDoPasse.prova &&
      aberto.resumoDoPasse === vetorDoPasse.resumo
    );
  });
  await prova("via de recuperação e envelope autenticado", async () => {
    const via = await cofre.porChave(metadados, a.recuperacao.written.toLowerCase());
    const aberto = await via.abrir(a.recuperacao.envelope, { provaDeTroca: true });
    return via.verificador === a.recuperacao.verifier && aberto.provaDaChave === a.key_proof;
  });
  await prova("a chave derivada abre o item sintético do PR-08", async () => {
    const item = a.itens[0];
    if (!item) return false;
    const via = await cofre.porChave(metadados, a.recuperacao.written);
    const aberto = await via.abrir(a.recuperacao.envelope);
    const envelope = lerBytes(item.envelope);
    const claro = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: envelope.subarray(1, 13),
        additionalData: contextoDoItem(item.item_id, item.version),
      },
      aberto.itens,
      envelope.subarray(13),
    );
    return (
      !("provaDaChave" in aberto) && new TextDecoder().decode(claro).startsWith(item.plaintext_utf8)
    );
  });
  await recusa(
    "chave de outra conta",
    () => cofre.porChave(metadados, b.recuperacao.written),
    "conferencia_nao_bate",
  );
  await recusa(
    "formato fora da lista",
    () => cofre.porSenha({ ...metadados, format: 2 }, a.senha.password),
    "versao_desconhecida",
  );
  await recusa(
    "custo fora da lista",
    () => cofre.porSenha({ ...metadados, kdf: {} }, a.senha.password),
    "custo_recusado",
  );
  await recusa(
    "envelope de outra via",
    async () => {
      const via = await cofre.porChave(metadados, a.recuperacao.written);
      return via.abrir(a.senha.envelope);
    },
    "nao_autentico",
  );
  await prova("troca preserva a chave dos itens e gera outra chave de recuperação", async () => {
    const troca = await cofre.prepararTroca(
      metadados,
      "recuperacao",
      a.recuperacao.written,
      a.recuperacao.envelope,
      "Frase sintética para troca ☁",
    );
    const nova = { ...metadados, password_salt: troca.configuracao.password_salt };
    const via = await cofre.porChave(nova, troca.chave);
    const aberta = await via.abrir(troca.configuracao.recovery_envelope);
    const item = a.itens[0];
    if (!item) return false;
    const claro = await cofre.decifrarItem(
      a.vault_id,
      aberta.itens,
      item.item_id,
      item.version,
      item.envelope,
    );
    return (
      troca.verificadorAtual === a.recuperacao.verifier &&
      troca.provaDaChave === a.key_proof &&
      troca.chave !== a.recuperacao.written &&
      JSON.stringify(claro) === JSON.stringify(JSON.parse(item.plaintext_utf8))
    );
  });
  await prova("uma configuração nova gera duas vias e uma chave nova", async () => {
    const primeira = await cofre.preparar("Frase sintética para guardar ☁");
    const segunda = await cofre.preparar("Frase sintética para guardar ☁");
    const metadadosNovos = { ...segunda.configuracao, vault_id: segunda.cofre };
    const via = await cofre.porChave(metadadosNovos, segunda.chave);
    const aberto = await via.abrir(segunda.configuracao.recovery_envelope);
    return (
      primeira.chave !== segunda.chave &&
      primeira.cofre !== segunda.cofre &&
      /^([A-Z0-9]{4}-){8}[A-Z0-9]{4}$/.test(segunda.chave) &&
      aberto.resumoDoPasse === segunda.configuracao.pass_proof_hash
    );
  });
  await prova("nonces variam, enviam-se resumos e a chave do Cofre é zerada", async () => {
    const sorteios: Uint8Array[] = [];
    const original = crypto.getRandomValues;
    crypto.getRandomValues = ((bytes: Uint8Array) => {
      const valor = original.call(crypto, bytes);
      if (bytes instanceof Uint8Array) sorteios.push(bytes);
      return valor as typeof bytes;
    }) as typeof crypto.getRandomValues;
    const senha = "Frase sintética para guardar ☁";
    try {
      const primeira = await cofre.preparar(senha);
      const segunda = await cofre.preparar(senha);
      const nonces = [primeira, segunda].flatMap(({ configuracao }) =>
        [configuracao.password_envelope, configuracao.recovery_envelope].map((texto) =>
          escreverBytes(lerBytes(texto).subarray(1, 13)),
        ),
      );
      const meta = { ...segunda.configuracao, vault_id: segunda.cofre };
      const via = await cofre.porSenha(meta, senha);
      const resumo = new Uint8Array(
        await crypto.subtle.digest("SHA-256", lerBytes(via.verificador)),
      );
      const chaves = sorteios.filter((bytes) => bytes.length === 32);
      return (
        new Set(nonces).size === 4 &&
        segunda.configuracao.password_verifier_hash === escreverBytes(resumo) &&
        chaves.length === 2 &&
        chaves.every((bytes) => bytes.every((byte) => byte === 0))
      );
    } finally {
      crypto.getRandomValues = original;
    }
  });
  return { passou, falhou };
}

Object.assign(window, {
  prova: {
    ambiente: () => ({ contextoSeguro: isSecureContext, temSubtle: Boolean(crypto.subtle) }),
    conferir,
  },
});
