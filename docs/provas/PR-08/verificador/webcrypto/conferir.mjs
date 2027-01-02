// Confere os vetores com a implementação em WebCrypto. Não toca em arquivo nem
// em rede: quem chama entrega os vetores, as primitivas e o Argon2id.
import * as f from './formato.mjs';

const hex = (t) => Uint8Array.from(t.match(/../g) ?? [], (x) => parseInt(x, 16));
const utf8 = new TextEncoder();
const b = f.deB64;

export async function conferir({ vetores: v, primitivas: p, argon2id }) {
  let passou = 0;
  const falhou = [];
  const igual = (nome, obtido, esperado) => {
    const ok = obtido instanceof Uint8Array ? f.iguais(obtido, esperado) : obtido === esperado;
    if (ok) passou++; else falhou.push(nome);
  };
  const recusa = async (nome, motivo, acao) => {
    try { await acao(); falhou.push(`${nome} (aceitou)`); }
    catch (e) { igual(nome, e instanceof f.Recusa ? e.message : `erro: ${e.message}`, motivo); }
  };

  // Seção vazia é falha: sem isso, uma amostra vazia passaria.
  const secoes = {
    cofres: Object.keys(v.cofres), 'senhas equivalentes': v.senhas_equivalentes,
    'chaves equivalentes': v.chaves_equivalentes, 'sal preso ao dono': v.sal_preso_ao_dono?.donos ?? [], aceitas: v.aceitas ?? [], recusas: v.recusas,
    'valores cifrados': v.banco_copiado.valores_cifrados, 'textos proibidos': v.banco_copiado.textos_que_nao_podem_aparecer,
    'segredos proibidos': v.banco_copiado.segredos_que_nao_podem_aparecer,
  };
  for (const [nome, secao] of Object.entries(secoes)) if (!secao.length) falhou.push(`seção vazia: ${nome}`);

  for (const [i, x] of p.argon2id.entries()) igual(`primitiva argon2id ${i}`, await argon2id(utf8.encode(x.password_utf8), utf8.encode(x.salt_utf8), x), hex(x.hash_hex));
  for (const [i, x] of p.hkdf_sha256.entries()) igual(`primitiva hkdf ${i}`, await f.hkdf(hex(x.ikm_hex), hex(x.salt_hex), hex(x.info_hex), x.okm_hex.length / 2), hex(x.okm_hex));
  for (const [i, x] of p.aes_256_gcm.entries()) igual(`primitiva aes-gcm ${i}`, await f.aesGcm('encrypt', hex(x.key_hex), hex(x.nonce_hex), hex(x.aad_hex), hex(x.plaintext_hex)), hex(x.ciphertext_and_tag_hex));
  for (const [i, x] of p.pae.entries()) igual(`primitiva pae ${i}`, f.pae(x.pieces_utf8.map((t) => utf8.encode(t))), hex(x.encoded_hex));

  // Abertura que falha vira conferência reprovada, e as demais continuam.
  const tentar = (p) => p.catch((e) => `erro: ${e.message}`);

  const donos = Object.fromEntries(Object.entries(v.cofres).map(([n, c]) => [n, { conta: c.account_id, cofre: c.vault_id }]));
  for (const [nome, c] of Object.entries(v.cofres)) {
    const dono = donos[nome];
    const vk = b(c.vault_key);
    const itens = await f.chaveDosItens(vk, dono);
    igual(`${nome}: chave dos itens`, itens, b(c.items_key));
    igual(`${nome}: prova da chave`, await tentar(f.provaDaChave(vk, dono)), b(c.key_proof));
    igual(`${nome}: resumo da prova no servidor`, await f.sha256(b(c.key_proof)), b(c.key_proof_hash));
    for (const via of ['senha', 'recuperacao']) {
      const d = c[via];
      let raiz;
      if (via === 'senha') {
        igual(`${nome}: sal preso ao dono`, await tentar(f.salDaSenha(b(d.salt), dono)), b(d.argon_salt));
        raiz = b(d.root);
        igual(`${nome}: raiz da senha`, await f.raizDaSenha(argon2id, d.password, b(d.salt), v.kdf, dono), raiz);
      } else {
        raiz = b(d.secret);
        igual(`${nome}: chave escrita`, await f.escreverChave(raiz, dono), d.written);
        igual(`${nome}: chave lida`, await tentar(f.lerChave(d.written, dono)), raiz);
      }
      const kek = await f.chaveDoEnvelope(via, raiz, dono);
      const ver = await f.verificador(via, raiz, dono);
      igual(`${nome}: ${via}, chave do envelope`, kek, b(d.wrapping_key));
      igual(`${nome}: ${via}, verificador`, ver, b(d.verifier));
      igual(`${nome}: ${via}, resumo no servidor`, await f.sha256(ver), b(d.verifier_hash));
      igual(`${nome}: ${via}, envelope fechado`, await f.fecharEnvelope(via, raiz, dono, b(d.nonce), vk), b(d.envelope));
      igual(`${nome}: ${via}, envelope aberto`, await tentar(f.abrirEnvelope(via, raiz, dono, b(d.envelope))), vk);
      igual(`${nome}: ${via}, verificador não é a chave`, f.iguais(ver, kek), false);
    }
    for (const it of c.itens) {
      const rotulo = `${nome}: item ${it.item_id.slice(-4)} v${it.version}`;
      const claro = utf8.encode(it.plaintext_utf8);
      igual(`${rotulo}, fechado`, await f.fecharItem(itens, dono, it.item_id, it.version, b(it.nonce), claro), b(it.envelope));
      igual(`${rotulo}, aberto`, await tentar(f.abrirItem(itens, dono, it.item_id, it.version, b(it.envelope))), claro);
    }
  }

  for (const g of v.senhas_equivalentes) for (const s of g.passwords) igual(`senhas equivalentes: ${g.nome}`, await f.raizDaSenha(argon2id, s, b(g.salt), v.kdf, donos[g.cofre]), b(g.root));
  for (const g of v.chaves_equivalentes) igual(`chave equivalente: ${g.nome}`, await tentar(f.lerChave(g.written, donos[g.cofre])), b(v.cofres[g.cofre].recuperacao.secret));

  const repetido = v.sal_preso_ao_dono;
  const raizes = [];
  for (const d of repetido.donos) {
    const dono = { conta: d.account_id, cofre: d.vault_id };
    const rotulo = `sal preso ao dono ${d.account_id.slice(-2)}/${d.vault_id.slice(-2)}`;
    igual(`${rotulo}, sal`, await tentar(f.salDaSenha(b(repetido.salt), dono)), b(d.argon_salt));
    const raiz = await f.raizDaSenha(argon2id, repetido.password, b(repetido.salt), v.kdf, dono);
    igual(`${rotulo}, raiz`, raiz, b(d.root));
    raizes.push(f.paraB64(raiz));
  }
  igual('sal preso ao dono: uma raiz por dono', new Set(raizes).size, repetido.donos.length);

  // Uma operação descrita no vetor. Devolve verdadeiro quando dá o resultado esperado.
  async function executar(r) {
    const c = v.cofres[r.cofre];
    const dono = { conta: r.account_id ?? c.account_id, cofre: r.vault_id ?? c.vault_id };
    const chaveDeItens = () => f.chaveDosItens(b(c.vault_key), dono);
    switch (r.operacao) {
      case 'abrir_envelope': await f.abrirEnvelope(r.via, b(r.root), dono, b(r.envelope)); return true;
      case 'abrir_com_senha': await f.abrirEnvelope('senha', await f.raizDaSenha(argon2id, r.password, b(c.senha.salt), v.kdf, dono), dono, b(c.senha.envelope)); return true;
      case 'abrir_item': {
        const claro = await f.abrirItem(await chaveDeItens(), dono, r.item_id, r.version, b(r.envelope));
        return r.plaintext_utf8 === undefined || f.iguais(claro, utf8.encode(r.plaintext_utf8));
      }
      case 'abrir_de_tamanho': {
        const e = new Uint8Array(r.length);
        e[0] = 1;
        if (r.tipo === 'chave') await f.abrirEnvelope('senha', b(c.senha.root), dono, e);
        else await f.abrirItem(await chaveDeItens(), dono, r.item_id, 1, e);
        return true;
      }
      case 'ida_e_volta': {
        const chave = await chaveDeItens();
        const claro = new Uint8Array(r.plaintext_length).fill(97);
        const e = await f.fecharItem(chave, dono, r.item_id, r.version, b(r.nonce), claro);
        return e.length === r.envelope_length && f.iguais(await f.sha256(e), b(r.envelope_sha256)) && f.iguais(await f.abrirItem(chave, dono, r.item_id, r.version, e), claro);
      }
      case 'ler_chave': await f.lerChave(r.written, dono); return true;
      case 'conferir_no_servidor': await f.servidorConfere(b(r.verifier_hash), await f.verificador(r.via, b(r.root), dono)); return true;
      case 'trocar_envelope_no_servidor':
        await f.servidorTrocaEnvelope({ verificadorGuardado: b(c[r.via].verifier_hash), provaGuardada: b(c.key_proof_hash) }, b(r.verifier), r.proof && b(r.proof));
        return true;
      case 'configurar_no_servidor': {
        let conta = { atual: null, aposentados: [] };
        try {
          for (const p of r.passos) {
            if (p.acao === 'configurar') conta = f.servidorConfigura(conta, p.vault_id);
            else if (p.acao === 'recomecar') conta = f.servidorRecomeca(conta);
            else conta = { ...conta, atual: { ...conta.atual, state: 'confirmed' } };
          }
        } catch (e) { throw new Error(`preparo: ${e.message}`); } // recusa no preparo não conta como a esperada
        f.servidorConfigura(conta, r.vault_id_novo);
        return true;
      }
      case 'conferir_consulta': f.conferirConsulta({ format: r.format, kdf: r.kdf }, b(c.senha.salt).slice(0, r.salt_bytes)); return true;
      case 'derivar_com_custo': await f.raizDaSenha(argon2id, c.senha.password, b(c.senha.salt).slice(0, r.salt_bytes), r.kdf, dono); return true;
      case 'fechar_item': f.preencher(new Uint8Array(r.plaintext_length).fill(97)); return true;
      default: throw new Error(`operação desconhecida: ${r.operacao}`);
    }
  }
  for (const r of v.aceitas) igual(`aceita: ${r.nome}`, await tentar(executar(r)), true);
  for (const r of v.recusas) await recusa(`recusa: ${r.nome}`, r.motivo, () => executar(r));

  const copia = v.banco_copiado;
  const legivel = (u) => new TextDecoder('latin1').decode(u);
  const guardado = [...copia.valores_cifrados.map((x) => legivel(b(x))), JSON.stringify(copia.linhas)].join('\n');
  for (const t of copia.textos_que_nao_podem_aparecer) igual(`banco copiado sem texto: ${t.slice(0, 12)}`, guardado.includes(legivel(utf8.encode(t))) || guardado.includes(t), false);
  for (const s of copia.segredos_que_nao_podem_aparecer) igual('banco copiado sem segredo', guardado.includes(legivel(b(s))) || guardado.includes(s), false);

  return { passou, falhou };
}
