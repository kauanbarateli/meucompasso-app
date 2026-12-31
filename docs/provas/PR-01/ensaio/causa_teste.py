import os
import plistlib
import shutil
import subprocess
import tempfile
from pathlib import Path

origem = Path(os.environ['ENSAIO_APP']).resolve().parents[2]
with tempfile.TemporaryDirectory(prefix='causa-', dir=os.environ['ENSAIO_DIR']) as pasta:
    pasta = Path(pasta)
    app = pasta / 'Ensaio.app'
    shutil.copytree(origem, app, symlinks=True)
    executavel = app / 'Contents' / 'MacOS' / 'Ensaio'
    for rede in (False, True):
        permissoes = {'com.apple.security.app-sandbox': True}
        if rede:
            permissoes['com.apple.security.network.client'] = True
        entitlement = pasta / 'direitos.plist'
        entitlement.write_bytes(plistlib.dumps(permissoes))
        subprocess.run(['codesign', '--force', '--sign', '-', '--options', 'runtime', '--entitlements', str(entitlement), str(app)], check=True, capture_output=True, text=True)
        p = subprocess.run([str(executavel)], capture_output=True, text=True, timeout=25)
        if rede:
            assert p.returncode == 0 and 'tela-pronta tarefas=10000' in p.stdout, p.stderr
            for etapa in ('esquema pedido', 'ler recebida', 'SQLite lido', 'pronta recebida'):
                assert etapa in p.stderr, f'etapa ausente: {etapa}'
            print('sandbox-com-rede: abriu; esquema, ler, SQLite e pronta')
        else:
            assert p.returncode != 0 and 'tela-pronta' not in p.stdout, 'controle sem rede abriu inesperadamente'
            assert 'processo web encerrado' in p.stderr and 'esquema pedido' not in p.stderr, p.stderr
            print('sandbox-sem-rede: processo web encerrou antes do esquema')
