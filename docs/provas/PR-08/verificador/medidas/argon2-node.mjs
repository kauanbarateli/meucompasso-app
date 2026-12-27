// Mede só o Argon2id em WebAssembly no Node, uma configuração por execução.
// uso: node argon2-node.mjs <pasta do hash-wasm> <memoria_kib> <passagens> <trilhas> [repeticoes]
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const [pasta, m, t, p, n = '7'] = process.argv.slice(2);
const { argon2id } = await import(pathToFileURL(join(resolve(pasta), 'dist/index.esm.js')));
const tempos = [];
for (let i = 0; i < Number(n) + 1; i++) {
  const antes = performance.now();
  await argon2id({ password: 'senha sintetica de medida', salt: 'sal-de-medida-16', memorySize: Number(m), iterations: Number(t), parallelism: Number(p), hashLength: 32, outputType: 'binary' });
  if (i > 0) tempos.push(performance.now() - antes); // a primeira aquece o módulo
}
tempos.sort((a, b) => a - b);
console.log(JSON.stringify({ motor: `node ${process.versions.node}`, memoria_kib: Number(m), passagens: Number(t), trilhas: Number(p), repeticoes: tempos.length, minimo_ms: Math.round(tempos[0]), mediana_ms: Math.round(tempos[Math.floor(tempos.length / 2)]), maximo_ms: Math.round(tempos.at(-1)) }));
