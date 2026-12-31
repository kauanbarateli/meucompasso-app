// uso: node rodar.mjs <hash-wasm> <playwright-core> <chromium|webkit> conferir
//      node rodar.mjs <hash-wasm> <playwright-core> <chromium|webkit> medir <memoria_kib> <passagens> <trilhas>
// Serve a pasta da prova em 127.0.0.1, com CSP estrita, e abre a página no navegador.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [hashWasm, playwright, nome, modo, m, t, p] = process.argv.slice(2);
const raiz = resolve(import.meta.dirname, '../..');
const tipos = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json' };
export const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'";

const servidor = createServer(async (pedido, resposta) => {
  const caminho = normalize(new URL(pedido.url, 'http://x').pathname);
  const arquivo = caminho.startsWith('/hash-wasm/') ? join(resolve(hashWasm), caminho.slice('/hash-wasm/'.length)) : join(raiz, caminho);
  try {
    const corpo = await readFile(arquivo);
    resposta.writeHead(200, { 'content-type': tipos[extname(arquivo)] ?? 'application/octet-stream', 'content-security-policy': CSP });
    resposta.end(corpo);
  } catch {
    resposta.writeHead(404).end();
  }
});
await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));

const motores = await import(pathToFileURL(join(resolve(playwright), 'index.mjs')));
const navegador = await motores[nome].launch();
try {
  const pagina = await navegador.newPage();
  const erros = [];
  pagina.on('pageerror', (e) => erros.push(e.message));
  pagina.on('console', (c) => c.type() === 'error' && erros.push(c.text()));
  await pagina.goto(`http://127.0.0.1:${servidor.address().port}/verificador/navegador/pagina.html`);
  await pagina.waitForFunction(() => window.prova, null, { timeout: 30000 }).catch(() => { throw new Error(erros.join(' | ') || 'a página não carregou'); });
  const base = { motor: `${nome} ${navegador.version()}`, ambiente: await pagina.evaluate(() => window.prova.ambiente()) };
  if (modo === 'conferir') {
    const r = await pagina.evaluate(() => window.prova.conferir());
    if (!r.passou) r.falhou.push('nenhuma conferência executada');
    for (const f of r.falhou) console.log('FALHOU', f);
    console.log(`${base.motor}: ${r.passou} conferências passaram, ${r.falhou.length} falharam`);
    process.exitCode = r.falhou.length ? 1 : 0;
  } else {
    const custo = { memory_kib: Number(m), iterations: Number(t), parallelism: Number(p) };
    console.log(JSON.stringify({ motor: base.motor, ...custo, ...(await pagina.evaluate((c) => window.prova.medir({ custo: c }), custo)) }));
  }
} finally {
  await navegador.close();
  servidor.close();
}
