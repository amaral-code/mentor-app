import { abrir, aba, gravar, foto } from './comum.mjs';

/*
 * As respostas de IA são SIMULADAS aqui (rota interceptada no navegador
 * da captura, nada muda no app): sem chave de IA no ambiente de captura,
 * o Mentor, o quiz e a correção não teriam o que mostrar. As telas, os
 * componentes e as animações são os do app de verdade.
 */

const CHAT = 'Boa! Função afim é **f(x) = ax + b**.\n\n• **a** é a taxa de variação: quanto y muda quando x sobe 1.\n• **b** é onde a reta corta o eixo y.\n\nNo ENEM ela aparece em conta de táxi, plano de celular e tarifa. Exemplo: R$ 5,00 fixos mais R$ 2,50 por km dá f(x) = 2,5x + 5.\n\nQuer treinar com 3 questões rápidas?';
const Q = () => ({ tema: 'Função afim', enunciado: 'Um táxi cobra R$ 5,00 de bandeirada e R$ 2,50 por quilômetro rodado. Quanto custa uma corrida de 8 km?', alternativas: ['R$ 20,00', 'R$ 25,00', 'R$ 30,00', 'R$ 15,00'], correta: 1, explicacao: 'O preço é f(x) = 2,5x + 5. Com x = 8, fica 2,5 · 8 + 5 = 25 reais.', dica: 'Some a parte fixa com a parte que depende dos quilômetros.', fonte: 'inédita, estilo ENEM', dificuldade: 'media' });
const REDACAO = { competencia1: 160, competencia2: 180, competencia3: 160, competencia4: 180, competencia5: 160, notaFinal: 840, pontosFortes: ['Tese clara logo na introdução', 'Repertório bem usado e ligado ao tema'], pontosMelhorar: ['Detalhar o meio na proposta de intervenção', 'Variar os conectivos entre os parágrafos'], analise: 'Texto bem organizado, com tese clara e argumentos que conversam com o tema. Para subir, detalhe como a proposta será executada.' };

async function rotas(route) {
  const corpo = route.request().postData() || '';
  let texto;
  if (corpo.includes('Gere exatamente')) {
    const n = Number(/Gere exatamente (\d+)/.exec(corpo)?.[1] || 10);
    texto = JSON.stringify(Array.from({ length: n }, Q));
  } else if (corpo.includes('corretor')) texto = JSON.stringify(REDACAO);
  else texto = CHAT;
  await new Promise((r) => setTimeout(r, corpo.includes('Gere exatamente') ? 300 : 900));
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ text: texto }] } }] }) });
}

const { b, p } = await abrir({ rotas });
await p.route('**/api/chat/completions', async (r) => { await new Promise((x) => setTimeout(x, 900)); await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ texto: CHAT }) }); });

// Mentor: digita, envia, resposta chega
await aba(p, 'chat'); await p.waitForTimeout(1500);
await foto(p, 'chat-vazio');
const campo = p.getByPlaceholder(/Digite sua dúvida/);
await gravar(p, 'chat', async () => {
  await campo.click();
  await campo.pressSequentially('Como cai função afim no ENEM?', { delay: 45 });
  await p.waitForTimeout(250);
  await p.getByRole('button', { name: 'Enviar pergunta' }).click();
}, 3600);
await foto(p, 'chat-resposta');

// Quiz
await aba(p, 'quiz'); await p.waitForTimeout(1200);
await p.getByRole('button', { name: /Matemática/ }).first().click();
await p.waitForTimeout(500);
await p.getByRole('button', { name: /^Funções$/ }).click();
await foto(p, 'quiz-config');
await p.getByRole('button', { name: /Gerar Quiz/ }).click();
await p.waitForTimeout(2500);
await foto(p, 'quiz-pergunta');
await gravar(p, 'quiz', async () => { await p.waitForTimeout(400); await p.getByRole('button', { name: /R\$ 25,00/ }).first().click(); }, 1800);
await foto(p, 'quiz-feedback');

// Redação
await aba(p, 'essay'); await p.waitForTimeout(1500);
await p.getByPlaceholder(/Tema da redação/).fill('Desafios da inclusão digital no Brasil');
await p.getByPlaceholder(/Digite sua redação/).fill(
`A Constituição de 1988 garante a todos o acesso à educação e à informação. No entanto, milhões de brasileiros ainda vivem desconectados, o que aprofunda desigualdades históricas. Esse cenário se deve à falta de infraestrutura e à baixa formação digital da população.

Em primeiro lugar, a ausência de internet de qualidade em regiões periféricas e rurais impede que estudantes acompanhem aulas e busquem empregos. Assim, quem já está em desvantagem perde ainda mais oportunidades.

Além disso, ter acesso não basta. Sem formação, muitos não sabem identificar notícias falsas nem proteger seus dados, como alerta o pensador Pierre Lévy ao discutir a cibercultura.

Portanto, cabe ao Ministério das Comunicações ampliar a rede de banda larga pública, por meio de parcerias com empresas, e ao Ministério da Educação incluir letramento digital nas escolas, a fim de garantir uma cidadania plena e conectada.`);
await p.waitForTimeout(400);
await foto(p, 'redacao-texto');
await gravar(p, 'redacao', async () => { await p.waitForTimeout(300); await p.getByRole('button', { name: /Corrigir Redação/ }).click(); }, 3000);
await foto(p, 'redacao-levelup');
await p.getByRole('button', { name: 'Continuar' }).click();
await p.waitForTimeout(900);
await foto(p, 'redacao-nota');
await p.evaluate(() => window.scrollBy(0, 400)); await p.waitForTimeout(600);
await foto(p, 'redacao-nota2');

// Foco
await aba(p, 'foco'); await p.waitForTimeout(1500);
await foto(p, 'foco-antes');
await gravar(p, 'foco', async () => { await p.waitForTimeout(300); await p.getByRole('button', { name: /Iniciar Foco/ }).click(); }, 3500);

for (const t of ['ranking', 'store', 'escudo', 'comunidade', 'calendario', 'sala', 'estatisticas', 'dashboard']) {
  await aba(p, t); await p.waitForTimeout(1800); await foto(p, `tela-${t}`);
}
await b.close();

// Celular
const m = await abrir({ w: 390, h: 844, dpr: 2 });
await m.p.waitForTimeout(3000);
await foto(m.p, 'celular-central');
await m.p.evaluate(() => window.scrollTo(0, 420)); await m.p.waitForTimeout(900);
await foto(m.p, 'celular-floresta');
await m.b.close();
