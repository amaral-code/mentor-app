# Vídeo de apresentação da tela de login

O vídeo de 26 s que toca no herói do login (`apps/web/src/features/auth/VideoApresentacao.tsx`)
é gerado daqui. Nada nele é desenho à parte: as telas são o app de verdade rodando
no Chromium, gravadas com o screencast do navegador (a cutscene do sagui, a missão,
o Mentor digitando, o quiz, a redação com nota, o timer do foco) e montadas numa
composição HTML com linha do tempo determinística, renderizada quadro a quadro.

**As respostas de IA são simuladas na captura** (`resto.mjs` intercepta `/api/generate`
e `/api/chat/completions` só no navegador que grava): o ambiente de captura não tem
chave de IA. O que aparece na tela é o componente real exibindo aquela resposta.

## Passo a passo

```bash
npm run dev                                         # em outro terminal
node tools/video-apresentacao/capturar.mjs          # telas e quadros ao vivo -> saida/
node tools/video-apresentacao/renderizar.mjs previa # quadros soltos -> saida/previa-*.png
node tools/video-apresentacao/renderizar.mjs completo   # saida/mestre.mp4 (~2 min)
node tools/video-apresentacao/renderizar.mjs capa   # saida/capa.png (capa do <video>)
VERSAO=v2 tools/video-apresentacao/exportar.sh      # apps/web/public/video/apresentacao-v2-*
```

Ao trocar a versão, atualize `VERSAO_VIDEO_APRESENTACAO` em
`packages/core/src/videoApresentacao.ts` e o roteiro (`ROTEIRO_VIDEO_APRESENTACAO`)
se o texto mudar. O host serve `/video/` com cache imutável de um ano: arquivo
novo com o mesmo nome não chegaria a quem já viu.

## Regras

- Só funcionalidade que existe. Se uma tela sair do app, sai do vídeo.
- Texto na tela segue a regra de escrita do produto: sem travessão nem hífen solto.
- Orçamento (há teste): 480p até 2 MB, 720p até 3,5 MB, capa até 60 KB.
- A composição (`comp/index.html`) é renderizada a 1280x720, 30 fps. `render(t)` é
  pura no tempo: o mesmo `t` produz sempre o mesmo quadro.
