// Gera vetores/cofre-v1.json. Todo "sorteio" sai de um rótulo, para o arquivo
// ser reproduzível. Só dados sintéticos: no produto, sal, nonce e chaves vêm de
// crypto.getRandomValues.
// uso: node gerar.mjs <pasta do hash-wasm>
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import * as f from './formato.mjs';
import { comHashWasm } from './argon2.mjs';

const argon2id = comHashWasm(await import(pathToFileURL(join(resolve(process.argv[2]), 'dist/index.esm.js'))));
const KDF = { algorithm: 'argon2id', version: 19, memory_kib: 131072, iterations: 3, parallelism: 1, salt_bytes: 16 };
const utf8 = new TextEncoder();
const x = f.paraB64;
const fixo = (rotulo, n) => {
  const partes = [];
  for (let i = 0; partes.length * 32 < n; i++) partes.push(createHash('sha256').update(`vetor PR-08 ${rotulo} ${i}`).digest());
  return new Uint8Array(Buffer.concat(partes).subarray(0, n));
};
const id = (fim) => `0198c3a0-0000-7000-8000-${fim.padStart(12, '0')}`;

// Fórmulas do desenho escritas aqui por extenso: o esperado não sai da
// implementação que será conferida.
const rotulado = (...pecas) => f.pae(pecas.map((p) => (typeof p === 'string' ? utf8.encode(p) : p)));
const salPreso = (sal, dono) => f.sha256(rotulado('cofre/1/senha/sal', dono.conta, dono.cofre, sal));
const raizDe = async (senha, sal, dono) => argon2id(utf8.encode(f.normalizarSenha(senha)), await salPreso(sal, dono), KDF);
const provaDe = (chave, dono) => f.hkdf(chave, new Uint8Array(0), rotulado('cofre/1/chave/prova', dono.conta, dono.cofre), 32);

// Um segredo cuja forma escrita tenha 0 e 1, para provar as trocas O→0 e I,L→1.
async function segredoComZeroEUm(rotulo, dono) {
  for (let i = 0; ; i++) {
    const s = fixo(`${rotulo} ${i}`, 20);
    const escrita = await f.escreverChave(s, dono);
    if (escrita.includes('0') && escrita.includes('1')) return s;
  }
}

async function cofre(nome, contaFim, cofreFim, senha, textos) {
  const dono = { conta: id(contaFim), cofre: id(cofreFim) };
  const chaveDoCofre = fixo(`${nome} chave do cofre`, 32);
  const chaveItens = await f.chaveDosItens(chaveDoCofre, dono);
  const vias = {};
  for (const via of ['senha', 'recuperacao']) {
    let raiz;
    const d = {};
    if (via === 'senha') {
      const sal = fixo(`${nome} sal`, 16);
      raiz = await raizDe(senha, sal, dono);
      Object.assign(d, { password: senha, salt: x(sal), argon_salt: x(await salPreso(sal, dono)), root: x(raiz) });
    } else {
      raiz = await segredoComZeroEUm(`${nome} recuperacao`, dono);
      Object.assign(d, { secret: x(raiz), written: await f.escreverChave(raiz, dono) });
    }
    const nonce = fixo(`${nome} nonce ${via}`, 12);
    const ver = await f.verificador(via, raiz, dono);
    Object.assign(d, {
      wrapping_key: x(await f.chaveDoEnvelope(via, raiz, dono)),
      verifier: x(ver),
      verifier_hash: x(await f.sha256(ver)),
      nonce: x(nonce),
      envelope: x(await f.fecharEnvelope(via, raiz, dono, nonce, chaveDoCofre)),
    });
    vias[via] = d;
  }
  const itens = [];
  for (const [i, [itemFim, versao, claro]] of textos.entries()) {
    const nonce = fixo(`${nome} nonce item ${i}`, 12);
    itens.push({
      item_id: id(itemFim), version: versao, plaintext_utf8: claro, nonce: x(nonce),
      envelope: x(await f.fecharItem(chaveItens, dono, id(itemFim), versao, nonce, utf8.encode(claro))),
    });
  }
  const prova = await provaDe(chaveDoCofre, dono);
  return { account_id: dono.conta, vault_id: dono.cofre, vault_key: x(chaveDoCofre), items_key: x(chaveItens), key_proof: x(prova), key_proof_hash: x(await f.sha256(prova)), ...vias, itens };
}

const item = (titulo, extra) => JSON.stringify({ title: titulo, kind: 'login', username: '', password: '', url: '', note: '', ...extra });
const comTamanho = (n) => {
  const vazio = item('Limite do bloco', { kind: 'note' }).length;
  return item('Limite do bloco', { kind: 'note', note: 'n'.repeat(n - vazio) });
};

const cofres = {
  a: await cofre('a', 'a1', 'a2', 'frase sintética do cofre de teste A', [
    ['e1', 1, item('Portal sintético da faculdade', { username: 'pessoa.sintetica', password: 'Senha-Sintetica-9137', url: 'https://portal.exemplo.invalid' })],
    ['e2', 3, item('Nota segura sintética', { kind: 'note', note: 'código de teste 0042, açaí e pão' })],
    ['e3', 1, comTamanho(255)],
    ['e4', 1, comTamanho(256)],
    ['e6', Number.MAX_SAFE_INTEGER, item('Item sintético na maior versão', { kind: 'note' })],
  ]),
  b: await cofre('b', 'b1', 'b2', 'outra frase sintética do cofre B', [['e9', 1, item('Item sintético de B', { password: 'Outra-Sintetica-5521' })]]),
};
const { a, b } = cofres;
const donoA = { conta: a.account_id, cofre: a.vault_id };
const donoB = { conta: b.account_id, cofre: b.vault_id };

// Mesma senha digitada de jeitos diferentes. A raiz sai sempre da forma canônica.
const equivalentes = async (nome, canonica, outra) => {
  const sal = fixo(`equivalente ${nome}`, 16);
  return { nome, cofre: 'a', passwords: [canonica, outra], salt: x(sal), root: x(await raizDe(canonica, sal, donoA)) };
};
const senhas_equivalentes = [
  await equivalentes('acento composto e decomposto', 'café da manhã sintético', 'café da manhã sintético'.normalize('NFD')),
  await equivalentes('espaço comum e não separável', 'frase com espacos sinteticos', 'frase\u00a0com espacos\u00a0sinteticos'),
];

const chaves_equivalentes = [
  { nome: 'minúsculas e sem hifens', cofre: 'a', written: a.recuperacao.written.toLowerCase().replaceAll('-', '') },
  { nome: 'O no lugar de zero e L no lugar de um', cofre: 'a', written: a.recuperacao.written.replaceAll('0', 'O').replaceAll('1', 'L') },
  { nome: 'i minúsculo no lugar de um, com espaços', cofre: 'a', written: ` ${a.recuperacao.written.replaceAll('1', 'i').replaceAll('-', ' ')} ` },
];

const mexer = (envelope, posicao, valor) => {
  const e = f.deB64(envelope);
  const i = posicao < 0 ? e.length + posicao : posicao;
  e[i] = valor ?? e[i] ^ 1;
  return x(e);
};
const primeiro = a.itens[0];
const raizErrada = await raizDe('frase sintética errada de teste', f.deB64(a.senha.salt), donoA);
const semMarca = await (async () => {
  // Envelope autêntico cujo conteúdo não tem o preenchimento esperado.
  const nonce = fixo('sem marca', 12);
  const aad = f.pae(['cofre/1/item', a.account_id, a.vault_id, id('e5'), '1'].map((t) => utf8.encode(t)));
  const cifrado = await f.aesGcm('encrypt', f.deB64(a.items_key), nonce, aad, new Uint8Array(256));
  return x(new Uint8Array([1, ...nonce, ...cifrado]));
})();
const letra = a.recuperacao.written[0] === '7' ? '8' : '7';

const abrirEnv = (nome, cofreNome, via, raiz, envelope, extra = {}, motivo = 'nao_autentico') => ({ nome, operacao: 'abrir_envelope', cofre: cofreNome, via, root: raiz, envelope, motivo, ...extra });
const abrirIt = (nome, cofreNome, envelope, item_id, version, motivo = 'nao_autentico', extra = {}) => ({ nome, operacao: 'abrir_item', cofre: cofreNome, envelope, item_id, version, motivo, ...extra });
const chave = (nome, written, motivo, cofreNome = 'a') => ({ nome, operacao: 'ler_chave', cofre: cofreNome, written, motivo });
const custo = (nome, mudanca, salt_bytes = 16) => ({ nome, operacao: 'derivar_com_custo', cofre: 'a', kdf: { ...KDF, ...mudanca }, salt_bytes, motivo: 'custo_recusado' });

const recusas = [
  chave('chave de outra conta digitada', a.recuperacao.written, 'conferencia_nao_bate', 'b'),
  { nome: 'chave de outra conta no servidor', operacao: 'conferir_no_servidor', cofre: 'b', via: 'recuperacao', root: a.recuperacao.secret, verifier_hash: b.recuperacao.verifier_hash, motivo: 'verificador_recusado' },
  abrirEnv('chave de outra conta no envelope', 'b', 'recuperacao', a.recuperacao.secret, b.recuperacao.envelope),
  abrirEnv('envelope movido para outra conta', 'a', 'recuperacao', a.recuperacao.secret, a.recuperacao.envelope, { account_id: b.account_id }),
  abrirEnv('envelope movido para outro cofre', 'a', 'recuperacao', a.recuperacao.secret, a.recuperacao.envelope, { vault_id: b.vault_id }),
  abrirEnv('envelope da senha aberto como recuperação', 'a', 'recuperacao', a.senha.root, a.senha.envelope),
  abrirEnv('o verificador não abre o Cofre', 'a', 'recuperacao', a.recuperacao.verifier, a.recuperacao.envelope),
  abrirEnv('envelope com um bit trocado', 'a', 'senha', a.senha.root, mexer(a.senha.envelope, -1)),
  abrirEnv('nonce trocado', 'a', 'senha', a.senha.root, mexer(a.senha.envelope, 1)),
  abrirEnv('versão de formato desconhecida', 'a', 'senha', a.senha.root, mexer(a.senha.envelope, 0, 2), {}, 'versao_desconhecida'),
  abrirEnv('envelope cortado', 'a', 'senha', a.senha.root, x(f.deB64(a.senha.envelope).slice(0, 20)), {}, 'envelope_invalido'),
  { nome: 'senha errada', operacao: 'abrir_com_senha', cofre: 'a', password: 'frase sintética errada de teste', motivo: 'nao_autentico' },
  { nome: 'senha errada no servidor', operacao: 'conferir_no_servidor', cofre: 'a', via: 'senha', root: x(raizErrada), verifier_hash: a.senha.verifier_hash, motivo: 'verificador_recusado' },
  abrirIt('item servido como outra versão', 'a', primeiro.envelope, primeiro.item_id, primeiro.version + 1),
  abrirIt('item servido com outro identificador', 'a', primeiro.envelope, id('e2'), primeiro.version),
  abrirIt('item de outra conta', 'b', primeiro.envelope, primeiro.item_id, primeiro.version),
  abrirIt('preenchimento inválido', 'a', semMarca, id('e5'), 1, 'preenchimento_invalido'),
  chave('um caractere da chave trocado', letra + a.recuperacao.written.slice(1), 'conferencia_nao_bate'),
  chave('chave curta', a.recuperacao.written.slice(0, -4), 'chave_malformada'),
  chave('caractere fora do alfabeto', `U${a.recuperacao.written.slice(1)}`, 'chave_malformada'),
  { nome: 'item acima de 32 KiB', operacao: 'fechar_item', cofre: 'a', plaintext_length: 32768, motivo: 'item_grande_demais' },
  custo('memória menor mandada pelo servidor', { memory_kib: 8192 }),
  custo('uma passagem só', { iterations: 1 }),
  custo('memória absurda', { memory_kib: 4194304 }),
  custo('outro paralelismo', { parallelism: 4 }),
  custo('outro algoritmo', { algorithm: 'argon2i' }),
  custo('sal curto', {}, 8),
];

// A. Sal preso ao dono: o mesmo sal guardado e a mesma senha dão raízes diferentes.
const salRepetido = fixo('sal repetido pelo servidor', 16);
const sal_preso_ao_dono = {
  password: 'frase sintética repetida em três cofres',
  salt: x(salRepetido),
  donos: [],
};
for (const dono of [donoA, donoB, { conta: a.account_id, cofre: id('a3') }]) {
  sal_preso_ao_dono.donos.push({
    account_id: dono.conta, vault_id: dono.cofre,
    argon_salt: x(await salPreso(salRepetido, dono)),
    root: x(await raizDe(sal_preso_ao_dono.password, salRepetido, dono)),
  });
}
const raizSemDono = await argon2id(utf8.encode(a.senha.password), f.deB64(a.senha.salt), KDF);

const troca = (nome, via, verifier, proof, motivo) => ({ nome, operacao: 'trocar_envelope_no_servidor', cofre: 'a', via, verifier, proof, ...(motivo && { motivo }) });
// A vida do Cofre na conta até o pedido: cada passo tem de dar certo no preparo.
const configurar = (nome, passos, vault_id_novo, motivo) => ({ nome, operacao: 'configurar_no_servidor', cofre: 'a', passos, vault_id_novo, ...(motivo && { motivo }) });
const com = (vault_id) => ({ acao: 'configurar', vault_id });
const confirmar = { acao: 'confirmar' };
const recomecar = { acao: 'recomecar' };
const consulta = (nome, format, mudanca = {}, motivo) => ({ nome, operacao: 'conferir_consulta', cofre: 'a', format, kdf: { ...KDF, ...mudanca }, salt_bytes: 16, ...(motivo && { motivo }) });
const tamanho = (nome, tipo, length, motivo) => ({ nome, operacao: 'abrir_de_tamanho', cofre: 'a', tipo, length, item_id: primeiro.item_id, motivo });

const tetoId = id('e7');
const tetoNonce = fixo('nonce no teto', 12);
const tetoEnvelope = await f.fecharItem(f.deB64(a.items_key), donoA, tetoId, 1, tetoNonce, new Uint8Array(32767).fill(97));

const aceitas = [
  troca('trocar a senha com verificador e prova', 'senha', a.senha.verifier, a.key_proof),
  troca('recuperar com verificador e prova', 'recuperacao', a.recuperacao.verifier, a.key_proof),
  configurar('configurar de novo com vault_id novo', [com(a.vault_id)], id('a3')),
  configurar('terceira configuração com vault_id novo', [com(a.vault_id), com(id('a3'))], id('a4')),
  configurar('configurar com vault_id novo depois do recomeço', [com(a.vault_id), confirmar, recomecar], id('a3')),
  consulta('consulta com formato e custo aceitos', 1),
  { nome: 'identificadores em maiúsculas são reescritos', operacao: 'abrir_item', cofre: 'a', account_id: a.account_id.toUpperCase(), vault_id: a.vault_id.toUpperCase(), item_id: primeiro.item_id.toUpperCase(), version: primeiro.version, envelope: primeiro.envelope, plaintext_utf8: primeiro.plaintext_utf8 },
  { nome: 'item no teto de tamanho', operacao: 'ida_e_volta', cofre: 'a', item_id: tetoId, version: 1, nonce: x(tetoNonce), plaintext_length: 32767, envelope_length: 32797, envelope_sha256: x(await f.sha256(tetoEnvelope)) },
];

const versaoRuim = (nome, version) => abrirIt(`versão ${nome}`, 'a', primeiro.envelope, primeiro.item_id, version, 'versao_invalida');
const idRuim = (nome, item_id) => abrirIt(`identificador ${nome}`, 'a', primeiro.envelope, item_id, primeiro.version, 'identificador_invalido');
recusas.push(
  abrirEnv('raiz derivada com o sal sem o dono', 'a', 'senha', x(raizSemDono), a.senha.envelope),
  { nome: 'raiz sem o dono no servidor', operacao: 'conferir_no_servidor', cofre: 'a', via: 'senha', root: x(raizSemDono), verifier_hash: a.senha.verifier_hash, motivo: 'verificador_recusado' },
  { nome: 'senha certa em outra conta', operacao: 'abrir_com_senha', cofre: 'a', account_id: b.account_id, password: a.senha.password, motivo: 'nao_autentico' },
  troca('verificador certo sem a prova', 'senha', a.senha.verifier, null, 'prova_recusada'),
  troca('verificador certo com a prova de outro Cofre', 'senha', a.senha.verifier, b.key_proof, 'prova_recusada'),
  troca('recuperação sem a prova', 'recuperacao', a.recuperacao.verifier, null, 'prova_recusada'),
  troca('o verificador no lugar da prova', 'senha', a.senha.verifier, a.senha.verifier, 'prova_recusada'),
  troca('prova certa com verificador errado', 'senha', b.senha.verifier, a.key_proof, 'verificador_recusado'),
  configurar('configurar de novo com o mesmo vault_id', [com(a.vault_id)], a.vault_id, 'cofre_repetido'),
  configurar('mesmo vault_id em maiúsculas', [com(a.vault_id)], a.vault_id.toUpperCase(), 'cofre_repetido'),
  configurar('configurar por cima de um Cofre confirmado', [com(a.vault_id), confirmar], id('a3'), 'cofre_ja_existe'),
  configurar('vault_id aposentado por reconfiguração', [com(a.vault_id), com(id('a3'))], a.vault_id, 'cofre_repetido'),
  configurar('vault_id aposentado há duas reconfigurações', [com(a.vault_id), com(id('a3')), com(id('a4'))], a.vault_id, 'cofre_repetido'),
  configurar('vault_id aposentado pelo recomeço', [com(a.vault_id), confirmar, recomecar], a.vault_id, 'cofre_repetido'),
  configurar('vault_id de antes do recomeço, já trocado por outro', [com(a.vault_id), com(id('a3')), confirmar, recomecar], a.vault_id, 'cofre_repetido'),
  configurar('vault_id aposentado em maiúsculas', [com(a.vault_id), confirmar, recomecar], a.vault_id.toUpperCase(), 'cofre_repetido'),
  consulta('formato que o cliente não conhece, com o mesmo custo', 2, {}, 'versao_desconhecida'),
  consulta('formato em texto', '1', {}, 'versao_desconhecida'),
  consulta('formato lógico', true, {}, 'versao_desconhecida'),
  consulta('consulta sem formato', undefined, {}, 'versao_desconhecida'),
  consulta('formato desconhecido é visto antes do custo', 2, { memory_kib: 8192 }, 'versao_desconhecida'),
  custo('versão do algoritmo lógica', { version: true }),
  custo('memória lógica', { memory_kib: true }),
  custo('passagens lógicas', { iterations: true }),
  custo('paralelismo lógico', { parallelism: true }),
  custo('tamanho do sal lógico', { salt_bytes: true }),
  custo('tamanho do sal declarado menor que o entregue', { salt_bytes: 8 }),
  abrirIt('item do Cofre anterior no Cofre novo', 'a', primeiro.envelope, primeiro.item_id, primeiro.version, 'nao_autentico', { vault_id: id('a3') }),
  versaoRuim('zero', 0),
  versaoRuim('negativa', -1),
  versaoRuim('com fração', 1.5),
  versaoRuim('em texto', '1'),
  versaoRuim('com zero à esquerda', '01'),
  versaoRuim('lógica', true),
  versaoRuim('acima de 2^53-1', 2 ** 53),
  idRuim('sem hifens', primeiro.item_id.replaceAll('-', '')),
  idRuim('entre chaves', `{${primeiro.item_id}}`),
  idRuim('com prefixo', `urn:uuid:${primeiro.item_id}`),
  idRuim('com espaço no fim', `${primeiro.item_id} `),
  idRuim('com letra fora do hexadecimal', `g${primeiro.item_id.slice(1)}`),
  abrirEnv('conta fora da forma de UUID', 'a', 'senha', a.senha.root, a.senha.envelope, { account_id: 'conta-1' }, 'identificador_invalido'),
  tamanho('envelope da chave com um byte a menos', 'chave', 60, 'tamanho_de_chave_invalido'),
  tamanho('envelope da chave com um byte a mais', 'chave', 62, 'tamanho_de_chave_invalido'),
  tamanho('envelope de item sem bloco', 'item', 29, 'tamanho_de_item_invalido'),
  tamanho('envelope de item com bloco incompleto', 'item', 284, 'tamanho_de_item_invalido'),
  tamanho('envelope de item com um byte a mais', 'item', 286, 'tamanho_de_item_invalido'),
  tamanho('envelope de item acima do teto', 'item', 29 + 32768 + 256, 'item_grande_demais'),
);

// O que um invasor leva ao copiar o banco inteiro.
const linhas = {
  vaults: Object.values(cofres).map((c) => ({
    account_id: c.account_id, vault_id: c.vault_id, format: 1, state: 'confirmed', generation: 1,
    kdf: KDF, key_proof_hash: c.key_proof_hash, password_salt: c.senha.salt, password_envelope: c.senha.envelope, password_verifier_hash: c.senha.verifier_hash,
    recovery_envelope: c.recuperacao.envelope, recovery_verifier_hash: c.recuperacao.verifier_hash,
  })),
  vault_items: Object.values(cofres).flatMap((c) => c.itens.map((i) => ({ account_id: c.account_id, item_id: i.item_id, version: i.version, envelope: i.envelope, deleted_at: null }))),
};
const banco_copiado = {
  linhas,
  valores_cifrados: [a.senha.envelope, a.recuperacao.envelope, ...a.itens.map((i) => i.envelope), b.senha.envelope, b.recuperacao.envelope, ...b.itens.map((i) => i.envelope)],
  textos_que_nao_podem_aparecer: [
    'Portal sintético da faculdade', 'portal.exemplo.invalid', 'pessoa.sintetica', 'Senha-Sintetica-9137', 'Nota segura sintética', 'código de teste 0042',
    'Item sintético de B', 'Outra-Sintetica-5521',
    ...Object.values(cofres).flatMap((c) => [c.senha.password, c.recuperacao.written]),
  ],
  segredos_que_nao_podem_aparecer: Object.values(cofres).flatMap((c) => [c.vault_key, c.items_key, c.senha.root, c.senha.wrapping_key, c.senha.verifier, c.recuperacao.secret, c.recuperacao.wrapping_key, c.recuperacao.verifier, c.key_proof]),
};

const vetores = { sobre: 'Vetores do formato 1 do Cofre. Só dados sintéticos. Bytes em base64url sem preenchimento.', format: 1, kdf: KDF, cofres, senhas_equivalentes, chaves_equivalentes, sal_preso_ao_dono, aceitas, recusas, banco_copiado };
await writeFile(join(import.meta.dirname, '../../vetores/cofre-v1.json'), `${JSON.stringify(vetores, null, 2)}\n`);
console.log(`vetores gravados: ${Object.keys(cofres).length} cofres, ${aceitas.length} aceitas, ${recusas.length} recusas`);
