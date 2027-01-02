// uso: node node.mjs <pasta do hash-wasm> [vetores.json]
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { comHashWasm } from './argon2.mjs';
import { conferir } from './conferir.mjs';

const ler = async (caminho) => JSON.parse(await readFile(caminho, 'utf8'));
const aqui = import.meta.dirname;
const hashWasm = await import(pathToFileURL(join(resolve(process.argv[2]), 'dist/index.esm.js')));
const vetores = await ler(process.argv[3] ?? join(aqui, '../../vetores/cofre-v1.json'));
const primitivas = await ler(join(aqui, '../primitivas.json'));
const { passou, falhou } = await conferir({ vetores, primitivas, argon2id: comHashWasm(hashWasm) });
for (const nome of falhou) console.log('FALHOU', nome);
console.log(`webcrypto: ${passou} conferências passaram, ${falhou.length} falharam`);
process.exitCode = falhou.length ? 1 : 0;
