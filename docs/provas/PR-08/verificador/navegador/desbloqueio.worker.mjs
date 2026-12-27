// Um trabalhador novo por desbloqueio: a memória do WebAssembly e a senha não
// sobrevivem a ele.
import * as hashWasm from '/hash-wasm/dist/index.esm.js';
import * as f from '../webcrypto/formato.mjs';
import { comHashWasm } from '../webcrypto/argon2.mjs';

self.onmessage = async ({ data: { senha, sal, custo, dono, envelope, itens } }) => {
  try {
    const antes = performance.now();
    // Argon2id direto, para poder medir custos que o formato recusa.
    const raiz = await comHashWasm(hashWasm)(new TextEncoder().encode(senha), await f.salDaSenha(sal, dono), custo);
    const meio = performance.now();
    await f.verificador('senha', raiz, dono);
    const chaveDoCofre = await f.abrirEnvelope('senha', raiz, dono, envelope);
    const chave = await f.chaveDosItens(chaveDoCofre, dono);
    await f.provaDaChave(chaveDoCofre, dono);
    for (const item of itens) await f.abrirItem(chave, dono, item.id, 1, item.envelope);
    self.postMessage({ argon2: meio - antes, resto: performance.now() - meio });
  } catch (e) {
    self.postMessage({ erro: e.message });
  }
};
