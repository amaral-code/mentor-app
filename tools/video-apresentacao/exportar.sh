#!/usr/bin/env bash
# Converte o mestre (saida/mestre.mp4) nos arquivos publicados.
# Vídeo novo = versão nova no nome (o host serve /video/ com cache imutável):
# troque VERSAO aqui e VERSAO_VIDEO_APRESENTACAO em packages/core/src/videoApresentacao.ts.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
VERSAO="${VERSAO:-v1}"
M="$AQUI/saida/mestre.mp4"
[ -f "$AQUI/saida/capa.png" ] || { echo "Falta saida/capa.png: rode renderizar.mjs capa"; exit 1; }
D="$AQUI/../../apps/web/public/video"
B="$D/apresentacao-$VERSAO"
mkdir -p "$D"
cd "$AQUI/saida"

h264() { ffmpeg -loglevel error -y -i "$M" -an $1 -c:v libx264 -preset veryslow -tune animation -crf 25 \
  -profile:v high -level $2 -pix_fmt yuv420p -movflags +faststart -g 60 "$3"; }
vp9() {
  ffmpeg -loglevel error -y -i "$M" -an $1 -c:v libvpx-vp9 -b:v 0 -crf 37 -row-mt 1 -deadline good -cpu-used 1 -pix_fmt yuv420p -g 60 -pass 1 -f null /dev/null
  ffmpeg -loglevel error -y -i "$M" -an $1 -c:v libvpx-vp9 -b:v 0 -crf 37 -row-mt 1 -deadline good -cpu-used 1 -pix_fmt yuv420p -g 60 -pass 2 "$2"
}

h264 "" 4.0 "$B-720.mp4"
h264 "-vf scale=854:480:flags=lanczos" 3.1 "$B-480.mp4"
vp9 "" "$B-720.webm"
vp9 "-vf scale=854:480:flags=lanczos" "$B-480.webm"
# Capa: a abertura sem a frase (renderizar.mjs capa), em WebP.
ffmpeg -loglevel error -y -i "$AQUI/saida/capa.png" -vf scale=960:540:flags=lanczos -c:v libwebp -quality 82 "$B-capa.webp"
rm -f ffmpeg2pass-0.log
ls -la "$D"
