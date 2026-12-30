import os
import pathlib, select, sqlite3, subprocess
p = subprocess.Popen([os.environ['ENSAIO_APP'], '--cifra-viva'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
try:
    pronto, _, _ = select.select([p.stdout], [], [], 30)
    assert pronto, 'sem sinal do banco cifrado ativo'
    linha = p.stdout.readline().strip()
    print(linha, flush=True)
    assert linha.startswith('cifra-viva-pronto '), 'modo de cifra ativa não disponível'
    prefixo, resto = linha.split(' modo=', 1)
    banco = pathlib.Path(prefixo.removeprefix('cifra-viva-pronto caminho='))
    partes = dict(item.split('=', 1) for item in ('modo=' + resto).split() if '=' in item)
    assert '/Containers/invalid.exemplo.ensaio.pr01/' in str(banco)
    assert partes['modo'] == 'cifrado' and partes['total'] == '10000'
    for arquivo in (banco, pathlib.Path(str(banco)+'-wal'), pathlib.Path(str(banco)+'-shm')):
        assert arquivo.is_file(), f'arquivo ausente: {arquivo.name}'
        assert b'MARCADOR-SINTETICO-PR01-' not in arquivo.read_bytes(), f'marcador em {arquivo.name}'
    try:
        with sqlite3.connect(f'file:{banco}?mode=ro', uri=True) as c:
            c.execute('select count(*) from tasks').fetchone()
    except sqlite3.DatabaseError:
        print('sem-chave=recusado marcador-banco-wal-shm=ausente', flush=True)
    else:
        raise AssertionError('SQLite abriu a base sem a chave')
finally:
    if p.poll() is None:
        p.stdin.write('\n'); p.stdin.flush()
    try:
        saida, erro = p.communicate(timeout=15)
    except subprocess.TimeoutExpired:
        p.kill(); saida, erro = p.communicate()
        raise
    print(erro.strip(), flush=True)
    assert p.returncode == 0 and 'keychain-apagou=0' in erro
