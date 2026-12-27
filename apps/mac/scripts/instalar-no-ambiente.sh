#!/usr/bin/env bash
# Instala, ou atualiza, o app de verdade ligado ao ambiente de uso deste Mac: a mesma conta no app
# e no navegador. Não cria banco, serviço nem conta. É trabalho pesado.
# Para desfazer: remover-do-ambiente.sh.
#
# A ordem é sempre: atualizar o ambiente e só depois o app. O app recusa resposta a que falta um
# campo que ele conhece.
#
#   AMBIENTE=pasta  a cópia do repositório de onde o ambiente de uso roda
#   USO_PROVA=1     o ambiente de prova, com USO_PASTA própria: porta 3247 no lugar da 3227
#   DESTINO, DADOS  ver comum-ambiente.sh
set -euo pipefail
. "$(dirname "$0")/comum-ambiente.sh"

exigir_sistema
exigir_destino_sem_link
[ -n "${AMBIENTE:-}" ] && [ -f "$AMBIENTE/infra/uso/comandos.ts" ] ||
  parar_com "Diga em AMBIENTE= a pasta de onde o ambiente de uso roda."
ambiente="$(cd "$AMBIENTE" && pwd -P)"
porta=3227
if [ "${USO_PROVA:-}" = 1 ]; then
  [ -n "${USO_PASTA:-}" ] || parar_com "A prova pede USO_PASTA própria."
  porta=3247
fi
deste="$(git -C "$raiz" rev-parse HEAD)"
git -C "$ambiente" merge-base --is-ancestor "$deste" HEAD 2>/dev/null ||
  parar_com "O ambiente está atrás deste app. Atualize o ambiente primeiro (git merge e pnpm uso:atualizar) e rode de novo."
curl -fsS -m 15 -o /dev/null "http://localhost:$porta/entrar" ||
  parar_com "O ambiente não respondeu em http://localhost:$porta. Ligue-o (pnpm uso:subir) e rode de novo."
exigir_app_fechado

trancar
trap 'rm -rf "$novo" "$dados/montagem"; destrancar' EXIT
# Um corte no meio da troca deixou o app anterior de lado: ele volta antes de tudo.
if [ -e "$anterior" ]; then
  [ -e "$app" ] && rm -rf "$anterior" || mv "$anterior" "$app"
fi
if [ -e "$recibo" ]; then
  exigir_instalacao
  valor="$(do_recibo valor)"
else
  [ ! -e "$app" ] || parar_com "Há um app em $app que não foi instalado por este script."
  [ ! -e "$atalho" ] || parar_com "Já há um arquivo em $atalho que não é deste script."
  valor="$(openssl rand -hex 16)"
fi
identificador="$(identificador_do_app)"

mkdir -p "$dados" "$destino"
chmod 700 "$dados"
rm -rf "$dados/montagem"
echo "Passo: montar o app."
(umask 077 && : >"$registro")
bash "$raiz/apps/mac/scripts/construir.sh" --servico "http://localhost:$porta" \
  --recibo "$valor" --identificador "$identificador" --destino "$dados/montagem" \
  >>"$registro" 2>&1 || parar_com "A montagem falhou. O erro está em $registro."

# O recibo vem antes do app: cortado aqui, rodar de novo reconhece o que é desta instalação.
plutil -create xml1 "$recibo.novo"
for campo in "tipo=ambiente" "valor=$valor" "app=$app" "identificador=$identificador" \
  "porta=$porta" "ambiente=$ambiente" "versao=$deste"; do
  plutil -insert "${campo%%=*}" -string "${campo#*=}" "$recibo.novo"
done
mv "$recibo.novo" "$recibo"

echo "Passo: trocar o app."
rm -rf "$novo" "$anterior"
cp -R "$dados/montagem/$arquivo.app" "$novo"
[ ! -e "$app" ] || mv "$app" "$anterior"
mv "$novo" "$app"
rm -rf "$anterior" "$registro"

# O que liga o serviço, com um clique ou ao iniciar o Mac: abre o Docker, espera e sobe.
{
  echo '#!/bin/bash'
  echo '# Gerado por instalar-no-ambiente.sh. Abre o Docker, espera e sobe o serviço deste Mac.'
  printf 'export PATH=%q\n' "$PATH"
  [ "${USO_PROVA:-}" != 1 ] || printf 'export USO_PROVA=1 USO_PASTA=%q\n' "$USO_PASTA"
  printf 'cd %q || exit 1\n' "$ambiente"
  cat <<'FIM'
if ! docker info >/dev/null 2>&1; then
  echo "Abrindo o Docker…"
  open -g -a Docker
  for _ in $(seq 1 90); do
    docker info >/dev/null 2>&1 && break
    sleep 2
  done
fi
docker info >/dev/null 2>&1 || { echo "O Docker não respondeu. Abra o Docker e tente de novo."; exit 1; }
pnpm -s uso:subir
FIM
} >"$dados/ligar.sh"
printf '#!/bin/bash\nexec /bin/bash %q\n' "$dados/ligar.sh" >"$atalho"
chmod 755 "$dados/ligar.sh" "$atalho"

# Só gerado: quem instala é inicio.sh, com o sim do responsável.
agente="$dados/inicio.plist"
plutil -create xml1 "$agente"
plutil -insert Label -string "$identificador.servico" "$agente"
plutil -insert ProgramArguments -json '["/bin/bash"]' "$agente"
plutil -insert ProgramArguments -string "$dados/ligar.sh" -append "$agente"
plutil -insert RunAtLoad -bool true "$agente"
# O serviço continua no ar depois de o script terminar.
plutil -insert AbandonProcessGroup -bool true "$agente"
plutil -insert StandardOutPath -string "$dados/ligar.log" "$agente"
plutil -insert StandardErrorPath -string "$dados/ligar.log" "$agente"

echo "Instalado em $app, ligado a http://localhost:$porta."
echo "Para ligar o serviço: abra \"$atalho\"."
echo "Para ele ligar sozinho com o Mac, só com o sim do responsável: bash apps/mac/scripts/inicio.sh instalar"
