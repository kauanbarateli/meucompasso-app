// Página de prova: confere os vetores e mede o desbloqueio dentro de um motor de
// navegador. Quem a abre chama window.prova.conferir() ou window.prova.medir().
import * as hashWasm from '/hash-wasm/dist/index.esm.js';
import * as f from '../webcrypto/formato.mjs';
import { comHashWasm } from '../webcrypto/argon2.mjs';
import { conferir } from '../webcrypto/conferir.mjs';

const argon2id = comHashWasm(hashWasm);
const sorteio = (n) => crypto.getRandomValues(new Uint8Array(n));
const ler = async (caminho) => (await fetch(caminho)).json();

async function preparar(custo, quantos) {
  const dono = { conta: '0198c3a0-0000-7000-8000-0000000000aa', cofre: '0198c3a0-0000-7000-8000-0000000000ab' };
  const senha = 'senha sintetica de medida';
  const sal = sorteio(16);
  const chaveDoCofre = sorteio(32);
  const raiz = await argon2id(new TextEncoder().encode(senha), await f.salDaSenha(sal, dono), custo);
  const envelope = await f.fecharEnvelope('senha', raiz, dono, sorteio(12), chaveDoCofre);
  const chave = await f.chaveDosItens(chaveDoCofre, dono);
  const claro = new TextEncoder().encode(JSON.stringify({ title: 'Item sintetico', kind: 'login', username: 'pessoa', password: 'x'.repeat(20), url: 'https://exemplo.invalid', note: 'n'.repeat(120) }));
  const itens = [];
  for (let i = 0; i < quantos; i++) {
    const id = `0198c3a0-0000-7000-8000-${String(i).padStart(12, '0')}`;
    itens.push({ id, envelope: await f.fecharItem(chave, dono, id, 1, sorteio(12), claro) });
  }
  return { senha, sal, custo, dono, envelope, itens };
}

const noTrabalhador = (dados) => new Promise((resolve, reject) => {
  const antes = performance.now();
  const w = new Worker(new URL('desbloqueio.worker.mjs', import.meta.url), { type: 'module' });
  w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'o trabalhador não carregou')); };
  w.onmessage = ({ data }) => { w.terminate(); data.erro ? reject(new Error(data.erro)) : resolve({ ...data, total: performance.now() - antes }); };
  w.postMessage(dados);
});

window.prova = {
  ambiente: () => ({ contextoSeguro: isSecureContext, temSubtle: Boolean(crypto.subtle), origem: location.origin, motor: navigator.userAgent }),
  conferir: async () => conferir({ vetores: await ler('/vetores/cofre-v1.json'), primitivas: await ler('/verificador/primitivas.json'), argon2id }),
  medir: async ({ custo, itens = 500, repeticoes = 7 }) => {
    const dados = await preparar(custo, itens);
    const amostras = [];
    for (let i = 0; i < repeticoes; i++) amostras.push(await noTrabalhador(dados));
    const resumo = (campo) => {
      const v = amostras.map((a) => a[campo]).sort((a, b) => a - b);
      return { minimo: Math.round(v[0]), mediana: Math.round(v[Math.floor(v.length / 2)]), maximo: Math.round(v.at(-1)) };
    };
    return { itens, repeticoes, primeira_total_ms: Math.round(amostras[0].total), total_ms: resumo('total'), argon2_ms: resumo('argon2'), envelope_e_itens_ms: resumo('resto') };
  },
};
