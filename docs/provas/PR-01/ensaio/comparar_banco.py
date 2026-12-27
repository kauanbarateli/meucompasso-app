import os
import json, pathlib, select, sqlite3, statistics, subprocess

resultados=[]
for rodada in range(1, 6):
    for modo in ('claro', 'cifrado'):
        arg = '--claro-vivo' if modo == 'claro' else '--cifra-viva'
        p = subprocess.Popen([os.environ['ENSAIO_APP'], arg], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            pronto, _, _ = select.select([p.stdout], [], [], 30)
            assert pronto, 'sem sinal do banco'
            linha = p.stdout.readline().strip()
            prefixo, resto = linha.split(' modo=', 1)
            banco = pathlib.Path(prefixo.removeprefix('cifra-viva-pronto caminho='))
            partes = dict(item.split('=', 1) for item in ('modo=' + resto).split() if '=' in item)
            assert partes['modo'] == modo and partes['total'] == '10000'
            arquivos = [banco, pathlib.Path(str(banco)+'-wal'), pathlib.Path(str(banco)+'-shm')]
            assert all(x.is_file() for x in arquivos)
            presente = any(b'MARCADOR-SINTETICO-PR01-' in x.read_bytes() for x in arquivos)
            assert presente == (modo == 'claro')
            if modo == 'cifrado':
                try:
                    with sqlite3.connect(f'file:{banco}?mode=ro', uri=True) as c: c.execute('select count(*) from tasks').fetchone()
                except sqlite3.DatabaseError: pass
                else: raise AssertionError('banco cifrado aberto sem chave')
            resultados.append({'rodada':rodada, 'modo':modo, 'escrita_ms':float(partes['escrita_ms']), 'leitura_ms':float(partes['leitura_ms']), 'bytes_banco':arquivos[0].stat().st_size, 'bytes_wal':arquivos[1].stat().st_size})
        finally:
            if p.poll() is None: p.stdin.write('\n'); p.stdin.flush()
            saida, erro = p.communicate(timeout=15)
            assert p.returncode == 0, erro
            if modo == 'cifrado': assert 'keychain-apagou=0' in erro
for modo in ('claro', 'cifrado'):
    grupo=[r for r in resultados if r['modo']==modo]
    print(modo, 'mediana escrita_ms=',statistics.median(r['escrita_ms'] for r in grupo), 'mediana leitura_ms=', statistics.median(r['leitura_ms'] for r in grupo), 'pior escrita_ms=',max(r['escrita_ms'] for r in grupo), 'pior leitura_ms=',max(r['leitura_ms'] for r in grupo))
print(json.dumps(resultados, ensure_ascii=False), flush=True)
with open(os.path.join(os.environ['ENSAIO_DIR'], 'comparacao.json'), 'w') as f: json.dump(resultados, f)
