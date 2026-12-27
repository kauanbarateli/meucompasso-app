import os
import select
import signal
import sqlite3
import subprocess
import sys
import time
import uuid
from pathlib import Path

app = os.environ['ENSAIO_APP']
servico = os.environ['ENSAIO_SERVICO']
prefixo = 'invalid.exemplo.ensaio.cor2.'
assert servico.startswith(prefixo)
uuid.UUID(servico[len(prefixo):])
inicio = int(sys.argv[1])
contagem = {0: 0, 128: 0}
for rodada in range(inicio, inicio + 10):
    modo = 'pausa' if rodada % 5 == 0 else str([0.0, 0.0001, 0.001, 0.004][rodada % 4])
    p = subprocess.Popen([app, '--gravador', str(rodada), modo, servico], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1)
    try:
        def linha():
            dados = bytearray()
            while True:
                ready, _, _ = select.select([p.stdout], [], [], 15)
                if not ready: raise AssertionError('tempo esgotado aguardando gravador')
                char = os.read(p.stdout.fileno(), 1)
                if not char: raise AssertionError('gravador terminou antes do sinal: ' + p.stderr.read())
                if char == b'\n': return dados.decode().strip()
                dados.extend(char)
        primeira = linha()
        assert primeira.startswith('banco='), 'caminho da base ausente'
        banco = Path(primeira.removeprefix('banco='))
        assert '/Containers/invalid.exemplo.ensaio.pr01/' in str(banco)
        assert linha() == f'confirmada={rodada}'
        assert linha() == 'commit-iniciado'
        if modo != 'pausa': time.sleep(float(modo))
        os.kill(p.pid, signal.SIGKILL)
        p.wait(timeout=5)
        assert banco.read_bytes()[:16] != b'SQLite format 3\x00', 'base não está cifrada'
        try:
            with sqlite3.connect(f'file:{banco}?mode=ro', uri=True) as c:
                c.execute('SELECT count(*) FROM dados').fetchone()
        except sqlite3.DatabaseError:
            pass
        else:
            raise AssertionError('SQLite comum abriu a base sem chave')
        verificado = subprocess.run([app, '--verificar', servico, str(rodada)], capture_output=True, text=True, timeout=15)
        assert verificado.returncode == 0, verificado.stderr
        assert f'integridade=ok confirmadas={2 * rodada} ' in verificado.stdout
        assert 'synchronous=FULL' in verificado.stdout
        extra = int(next(campo.split('=', 1)[1] for campo in verificado.stdout.split() if campo.startswith('extra=')))
        assert extra in contagem
        contagem[extra] += 1
        if rodada == 1:
            negativo = subprocess.run([app, '--verificar', servico, '2'], capture_output=True, text=True, timeout=15)
            assert negativo.returncode != 0, 'verificador aceitou confirmação inexistente'
    finally:
        if p.poll() is None:
            p.kill()
            p.wait()
print(f'{inicio} a {inicio + 9}: interrupções cifradas verificadas no app; zero={contagem[0]} completas={contagem[128]}', flush=True)
