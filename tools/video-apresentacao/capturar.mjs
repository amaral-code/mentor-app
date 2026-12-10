/**
 * Captura tudo o que a composição usa, na ordem. Precisa do `npm run dev`
 * rodando (ou URL_APP apontando para outro endereço do app).
 *
 *   node tools/video-apresentacao/capturar.mjs
 */
await import('./floresta.mjs');   // cutscene do sagui entrando na toca (ao vivo)
await import('./missao.mjs');     // pergunta da missão respondida certo (ao vivo)
await import('./resto.mjs');      // Mentor, quiz, redação, foco, telas e celular
await import('./papeis.mjs');     // cartões de perfil da tela de login
