# CLAUDE.md — Midnight Mentor

Plataforma de estudos para o ENEM (React 19 + TypeScript + Vite 8 + Tailwind 3).
Publicada na **Vercel**. Todo o texto do produto e dos comentários é em
**português do Brasil** — mantenha assim.

## Comandos

Monorepo (npm workspaces + Turborepo). Rode tudo da raiz:

```bash
npm run dev      # app web na porta 5180 (já inclui o back-end /api)
npm run build    # turbo: tsc -b && vite build do @mentor/web
npm test         # turbo (vitest de cada workspace) + testes da raiz (worker e migrations): 1.069 testes
npm run lint     # oxlint (barra APIs de navegador em packages/*)
npm run typecheck       # turbo: tsc em todos os workspaces
npm run gen:types       # regera os tipos do banco a partir das migrations
npm run check:types     # falha se os tipos do banco estiverem velhos
npm run check:secrets   # falha se houver chave service_role/API em arquivo versionado
```

O CI (`.github/workflows/ci.yml`) roda tudo isso em cada PR. Fluxo de
branch, commits e PR: `CONTRIBUTING.md`. Ambientes: `docs/ambientes.md`.

Antes de dizer que terminou: `npm run typecheck`, `npm test` e `npm run build`
precisam passar. O projeto tem baseline limpo — qualquer erro novo é seu.

## Arquitetura

```
apps/mobile/              app Expo (@mentor/mobile): área do aluno no Android, iOS e web (M3)
  app/                    rotas do Expo Router; portas por papel em app/_layout.tsx
  modules/focus-shield/   Escudo de Dopamina nativo (Expo Module, Kotlin + Swift)
apps/web/                 app Vite (@mentor/web)
  src/app/AppShell.tsx    sidebar (md+) + barra inferior e folha "Mais" (mobile), lazy import por aba
  src/App.tsx             gating: login -> troca de senha -> onboarding -> papel
  src/features/<dominio>/ uma pasta por tela
  src/shared/lib/         só o que depende do navegador (acessibilidade, sfx, imagePrep, chatGrounding...)
  src/shared/ui/          componentes compartilhados
  src/plataforma/web.ts   adaptadores web do core (PRIMEIRO import de main.tsx)
packages/core/            @mentor/core: tipos e engines sem DOM (é onde fica a lógica e os testes)
packages/api/             @mentor/api: cliente Supabase, repositórios, tipos do banco gerados
packages/state/           @mentor/state: stores Zustand (appStore é o principal)
packages/ui-tokens/       @mentor/ui-tokens: cores, espaço e raio do web e do app (com teste de contraste AA)
server/worker.js          BACK-END ÚNICO (ver abaixo)
api/                      Vercel Functions
supabase/                 migrations + bancoLocal.mjs (PGlite para testes e tipos)
```

Import é por *subpath*: `@mentor/core/srsEngine`, `@mentor/api/supabase`,
`@mentor/state/appStore`. **Lógica nova vai para `packages/`**, não para a
tela: o app mobile (M2) usa os mesmos pacotes.

Nos pacotes é proibido `window`, `document`, `localStorage`, `navigator`,
`location` e `import.meta.env` (o lint barra os globais; o Metro do Expo
não entende `import.meta`). O que muda entre plataformas passa por
`@mentor/core/plataforma` (armazenamento, env do build, online, dev,
abrirUrl, aoIrParaSegundoPlano). A plataforma é lida **só dentro de
funções**. Os testes do web instalam o adaptador web pelo
`apps/web/vitest.config.ts`, então `vi.stubEnv` continua valendo.

Navegação é **por estado** (`activeTab` no `appStore`), não por rota. Não há
router: tudo vive em `/`. **No app mobile é o contrário**: Expo Router, uma
rota por tela, e o papel decide quais rotas existem (`Stack.Protected`).

No mobile, `plataforma().origemBackend()` é a URL do site
(`EXPO_PUBLIC_SITE_URL`): sem ela `urlBackendIA('/generate')` vira um
`fetch('/api/generate')` sem destino. No web é vazia (mesma origem).

Papéis: `student`, `parent`, `teacher`, `educator`, `psychologist`, `admin`.
Cada um cai numa árvore diferente em `App.tsx`.

## Back-end: um arquivo, três ambientes

`server/worker.js` é escrito só em APIs web padrão (`Request`/`Response`), então
o **mesmo arquivo** roda em:

| Ambiente          | Quem executa                       | Variáveis vêm de      |
| ----------------- | ---------------------------------- | --------------------- |
| `npm run dev`     | `server/devMiddleware.js` (Vite)   | `.env` ou o shell     |
| Vercel            | `api/[...rota].js`                 | Environment Variables |
| Cloudflare (opc.) | `wrangler deploy`                  | `wrangler secret`     |

`server/adapter.js` normaliza a rota: na Vercel só `/api/*` vira função, mas o
worker nasceu com rotas na raiz (`/generate`, `/tts`, `/pagamento`, `/health`,
`/webhook/pagamento`, `/notify/drain`). O adapter tira o `/api` dessas; as que
já nascem com `/api/` passam diretas.

**Não crie um segundo back-end.** Rota nova vai em `server/worker.js` e passa a
existir nos três ambientes de graça. Se a rota for na raiz, acrescente-a ao
`ROTAS_RAIZ` do adapter.

O front chama sempre `urlBackendIA('/rota-do-worker')` (`@mentor/core/runtimeConfig`),
que resolve para `/api/...` na mesma origem ou para o worker externo.

## Configuração: a regra que mais importa

**`import.meta.env` é resolvido em BUILD TIME.** O Vite troca cada
`import.meta.env.VITE_X` pelo texto do valor; o que chega ao usuário é uma
string congelada no bundle.

Por isso a configuração é lida **em runtime**, via `/api/config` (lê
`process.env` a cada requisição), e todo acesso é **por função**, nunca por
constante de módulo:

```ts
// CERTO
import { supabaseUrl } from './runtimeConfig';
const url = supabaseUrl();

// ERRADO — congela o valor no import, antes de /api/config responder
const URL = import.meta.env.VITE_SUPABASE_URL;
```

`carregarConfigRuntime()` roda em `main.tsx` antes do primeiro render. Nunca
rejeita e tem teto de 6s: sem back-end, o app cai nos valores do build.

### Segredo nunca leva prefixo `VITE_`

| Prefixo   | Onde é lida        | Serve para |
| --------- | ------------------ | ---------- |
| sem `VITE_` | só em `/api/*`   | **todo segredo** |
| com `VITE_` | dentro do bundle | valor público, e só como reserva |

Segredos: `DEEPSEEK_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_TTS_KEY`,
`SUPABASE_SERVICE_KEY`, `RESEND_API_KEY`, `MP_ACCESS_TOKEN`.
Públicas: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `AI_PROVIDER`, `AI_MODEL`.

`/api/config` só devolve o que já seria público. Das chaves de servidor informa
apenas *se* estão configuradas (booleano), nunca o valor. **Nunca adicione uma
chave a essa resposta.**

Mensagem de erro deve citar a variável **sem** prefixo — mandar o usuário
definir uma `VITE_*` secreta é instruí-lo a publicar a chave. Há teste que
trava isso (`aiService.bemestar.test.ts`).

## Regra de escrita (o dono pediu, e há teste travando)

**Travessão (—), meia-risca (–) e hífen solto são proibidos em todo texto
que o usuário lê.** Vale para tela, toast, mensagem de erro, rótulo,
placeholder e para o que a IA responde. Use vírgula, dois-pontos ou ponto
final, ou quebre em duas frases.

Comentário de código e documentação **não** entram na regra: são para
quem mantém o repositório, não para quem usa o app.

Quem garante isso não é boa vontade:

- `apps/web/src/shared/lib/__tests__/regraPontuacao.test.ts` lê `apps/web/src/` e `packages/*/src/` pela
  **árvore sintática do TypeScript** e olha só o que vira texto (`JsxText`,
  string, parte literal de template). Por isso distingue
  `partes.length - 1` (código) de `'Excelente - nota'` (tela), e `${ano}-${mes}`
  (data) de `valor || '-'` (traço no lugar de valor vazio, que é tela).
  A primeira versão era regex e deixou passar 139 hífens soltos.
  Exceções ficam numa lista com o motivo de cada uma: a linha que ensina
  a regra à IA, o parser de gabarito, `(1 - taxa)`, `calc(` e conta
  aritmética entre números.
- `comRegraDeEscrita` (em `@mentor/core/aiService`) injeta a regra no
  `systemInstruction` de **toda** chamada de IA. Fica no ponto único de
  envio de propósito: são mais de dez chamadas, e a próxima nasceria sem
  a linha.

Não há placeholder com traço. Campo vazio escreve o que está faltando:
`'sem código'`, `'sem dados'`, `'sem turma'`, `'CRP não informado'`.
Separador entre dois valores na mesma linha é `·`, nunca `-`.
Marcador de lista dentro de prompt é `•`.

## Convenções

- Comentários explicam **por que**, não o quê. O padrão do repo é comentar a
  decisão e o bug que ela evita. Siga esse tom; não encha de comentário óbvio.
- `getSupabase()` devolve `null` sem configuração — trate, não use `!`.
- Chamada de IA sempre com timeout (`sinalComTimeout`, 30s). `fetch` puro trava
  para sempre numa rede que engole pacotes.
- Nada de segredo em `console.log`. O diagnóstico de rede loga só destino,
  modelo e erro classificado.
- Service worker: **nenhuma** chamada de rede externa ou `/api/*` pode ser
  cacheada (`NetworkOnly` + `navigateFallbackDenylist`). Resposta de IA vinda
  de cache é bug grave.

## Segurança já estabelecida (não regrida)

- Não existe sessão em `localStorage`. Isso foi removido de propósito: dava para
  virar educador digitando no console. Papel vem do JWT + tabela `perfis`.
- RLS ligada em todas as tabelas; XP/loja/foco/burnout só por função
  `SECURITY DEFINER`.
- Foto de redação em bucket privado por dono (`essay_scans/<uid>/...`).

## Perfis e áreas

Seis papéis no banco; quatro aparecem na tela de login (`AuthPage`). O
roteamento é por papel em `App.tsx`, não por rota de URL.

| Papel | Tela | Escopo |
| --- | --- | --- |
| `student` | `AppShell` (16 abas) | Só os próprios dados. **Área completa.** |
| `teacher` | `ProfessorPage` | Só as turmas vinculadas em `turma_professores` (026) |
| `educator` | `EducatorPage` (Painel da Secretaria) | A escola inteira |
| `parent` | `ParentPage` | Só os filhos com vínculo aceito |
| `psychologist` | `PsicologoPage` | Só pacientes com consentimento vigente |
| `admin` | — | Promoção de papel, só por SQL |

**Professor e secretaria têm telas diferentes** (decisão do dono em
2026-09-24, revertendo a tela compartilhada). Antes, o professor abria o
painel da secretaria, com upload de matrícula e troca de código que o
servidor nem deixa ele usar.

| | Secretaria (`EducatorPage`) | Professor (`ProfessorPage`) |
| --- | --- | --- |
| 1 | Matrículas | Como a turma está (termômetro) |
| 2 | Turmas e códigos (troca) | O que revisar (insights) |
| 3 | Docentes | Códigos (só das turmas dele, só leitura) |
| 4 | Visão da escola (termômetro) | |

Os componentes compartilhados recebem o escopo só para ajustar o TEXTO
(`TermometroCognitivo escopo`, `CodigosEscola modo`). Quem decide os
DADOS continua sendo a RLS (`minhas_turmas()`), nunca o front.

### Decisões de produto (não reabra sem falar com o dono)

**Vínculo responsável ↔ aluno: por código gerado pelo ALUNO.**
O aluno vê um código no Perfil e entrega a quem quiser; o responsável digita
no painel. Implementado: funções `vincular_por_codigo`,
`regenerar_codigo_vinculo`, `revogar_vinculo` e `meus_responsaveis`
(migration 024). Quem controla o acesso aos próprios dados é o aluno. O fluxo
antigo (responsável digita o email do aluno, aluno aprova) continua no
`MarketplaceRepository.solicitarVinculo` e não deve ser removido sem migrar
os vínculos existentes.

**Relatório dos pais: números reais + parágrafo da IA.** Feito
(migration 025). O mock foi removido. O que o responsável vê é
**agregado**: minutos, proporção de acerto, dias ativos, matérias. Nunca
a `telemetria_estudo` linha a linha, e nunca conversa, caderno ou humor
escrito pelo estudante. **Não existe nota escolar neste banco** — não
reintroduza "desempenho escolar" em gráfico nenhum sem uma fonte real.

**Consentimento do psicólogo: o aluno autoriza; menor de 16 exige o
responsável.** É a regra da LGPD para dados de criança e adolescente.
`perfis.data_nascimento` **já existe** (migration 024) e o onboarding
pergunta. Data ausente conta como menor, no banco e na tela.
O consentimento é revogável, tem escopo e validade — acesso a dado de saúde
mental de menor não pode ser permanente nem implícito.
**Implementado na 027.** As pontas são EXCLUSIVAS: menor de 16 só o
responsável concede; 16 ou mais só o próprio aluno. Encerrar é aberto a
todos que veem, inclusive ao menor, porque só reduz o acesso. Teto de
180 dias. Escopos: `bem_estar` (índice de cansaço) e `estudo` (resumo da
025). **Não existe escopo para conversa, caderno ou humor**: não reabra.

### Tabelas planejadas (marketplace e acompanhamento)

Já existem: `psicologos`, `psicologo_disponibilidade`, `agendamentos`,
`vinculos_responsavel`, `alertas_saude_mental`, `telemetria_estudo`,
`indice_burnout` (migrations 010/011).

Feitas (024 e 027):

| Tabela | Regra que não pode regredir |
| --- | --- |
| `consentimentos_dados` | Um em aberto por par (índice parcial). Escrita só por função |
| `prontuario_notas` | **Só o autor lê. Só acrescenta**: sem policy de update/delete; corrige com `retificacao`. Leitura NÃO depende do consentimento (a guarda é do profissional); escrever depende |
| `mensagens_apoio` | Cada conversa tem DUAS pontas. O responsável fala com o psicólogo numa conversa própria e **não lê a do filho**. Notificação nunca leva o texto |
| `avaliacoes_psicologo` | Uma por consulta, depois do fim. O profissional lê nota e comentário, **nunca o autor** |
| `perfis.data_nascimento` | Migration 024 |

**Prontuário tem exigência legal** (CFP Res. 001/2009). O sigilo técnico está
na RLS, mas conformidade legal precisa de validação profissional antes de uso
com paciente real — isto é produto, não parecer jurídico.

## Demonstração (migration 028)

A equipe apresenta o produto com **cinco contas, uma por perfil**, numa
escola fictícia. Roteiro e comando prontos em
`supabase/migrations/verificacao/preparar_demonstracao.sql`.

- **Nenhuma conta troca de papel pelo app**, nem as de demonstração. Já
  houve a proposta de um login só com seletor de papel; foi descartada
  porque exigia abrir exceção na trava de `perfis`. Não reabra.
- **Dois mundos que não se misturam.** Triggers em `agendamentos`,
  `consentimentos_dados` e `vinculos_responsavel` recusam qualquer
  ligação entre conta de demonstração e conta real, e a vitrine mostra
  a cada mundo só os seus psicólogos. O motivo: o psicólogo de
  demonstração não tem CRP, e um menor real não pode chegar até ele.
- Conta de demonstração não sai da escola de demonstração
  (`trava_escola_demo`): como secretaria, ela leria agregados reais.
- `contas_demo` tem RLS e **nenhuma policy**; `preparar_demonstracao` e
  `limpar_demonstracao` só rodam pelo SQL Editor.
- Seis alunos fictícios, e não cinco: o termômetro esconde turma com
  menos de 5 medidos, e no piso exato o painel sumiria na apresentação.
- Alunos fictícios têm e-mail em `.invalid` (RFC 2606).

## Testes

Vitest. A lógica pura de `packages/core` é o que tem cobertura — mantenha a
lógica nova lá em vez de dentro do componente. Testes que mexem em env usam
`vi.resetModules()` + `vi.stubEnv()` + import dinâmico; leitura por função é
compatível com esse padrão.

`server/__tests__/` cobre o worker com Node puro.

## Changelog

Registre aqui toda alteração relevante: rota nova, schema novo, componente
principal, regra de permissão. Mais recente no topo.

### 2026-12-30 — Personalização: mapa do que o aluno sabe, plano pela meta e jeito de falar
- Proposta aprovada pelo dono (doc "Machine learning no Midnight Mentor").
  **Sem modelo treinado**: estatística simples, testada, no banco e no core.
- **Migration 035 — aplicada em produção em 2026-12-30** (junto com a 033,
  que faltava e da qual ela lê curso e data da prova). Grupo de comparação
  de 2026-12-30 a 2027-01-27. **A 031 e a 032 continuam sem aplicar.**
  As 2.573 questões vieram todas como "media": a dificuldade começa em 0
  para todas e é aprendida pelas respostas.
  `proficiencia_materia` (Elo por matéria), `dominio_topico` (knowledge
  tracing bayesiano por tópico), `questoes.dificuldade_elo` (dificuldade
  medida pelas respostas; gatilho põe a de partida pelo rótulo).
  **Gravados só dentro de `responder_questao`**: o cliente lê, nunca
  escreve. As fórmulas são espelho de `@mentor/core/dominio`; o teste de
  migração prova que SQL e TS dão o mesmo número. Mude os dois juntos.
- `sortear_questoes` mistura tópicos fracos, revisão e novas (50/30/20),
  na faixa de acerto esperado de 60% a 80%. Só com 10+ respostas na
  matéria; antes disso, e com a personalização desligada, é o sorteio da 034.
- **Grupo de comparação**: 10% dos alunos (hash do id), sem personalização
  por 28 dias a partir da aplicação da 035 (`experimentos`). O mapa é
  gravado para todos. Resultado por grupo:
  `supabase/migrations/verificacao/resultado_personalizacao.sql`
  (usa `respostas_questao.acerto_esperado` e `dominio_antes`).
- **Plano pela meta** (`@mentor/core/planoPelaMeta`): a Floresta do dia
  ordena as matérias por peso da área no curso ^ urgência × lacuna.
  **A tabela de pesos por curso está DESLIGADA** (`PESOS_REVISADOS =
  false`) até um professor revisar: decisão do dono. Até lá só lacuna e
  dias até a prova contam.
- **Perfil de aprendizagem** (`@mentor/core/perfilAprendizagem`): formato
  preferido (votos útil / não útil), turno, duração de sessão, curso e
  dias até a prova. Entra em toda chamada de IA: em `sendToAI` pelo
  `comRegraDeEscrita`, e no chat do Mentor como CAMPOS validados no
  servidor (`instrucaoDoPerfilChat`), nunca texto livre do cliente. Há
  teste comparando o texto dos dois caminhos.
- **Não entra no perfil**: nome, e-mail, escola, conversa, caderno,
  humor, índice de cansaço. Pais, professores e escola não leem nada disto.
- Telas: botões útil / não útil nas respostas do Mentor (web e app);
  "O que o Mentor sabe sobre mim" no Perfil do web e em Mais › Sobre mim
  no app, com desligar e apagar. Textos em `montarTelaPersonalizacao`.
- `@mentor/state/personalizacaoStore` carrega no login; o logout limpa o
  perfil da sessão de forma síncrona (aparelho dividido).
- 1.069 testes.

### 2026-12-10 (2) — Questões com figura e as que estavam sem matéria
- **Figuras no quiz.** As imagens das questões foram copiadas do enem.dev
  para o Storage do Supabase (bucket público `questoes`,
  `enem/<ano>/<numero>/...`): a CSP do web só aceita imagem de
  `*.supabase.co`. 1.771 de 1.774 copiadas; as 7 questões cuja figura não
  veio ficaram `em_revisao`. `partesDoTexto` (`@mentor/core/bancoDeQuestoes`)
  separa texto e figura do markdown, e `paraQuestaoDoQuiz` **descarta a
  questão** se alguma figura não for https de `*.supabase.co`. Alternativa
  só com figura chega em `alternativasImagens`. `TextoComFiguras` no web e
  no app; o repositório sorteia com `p_com_imagem: true`.
- **Todas as rascunho publicadas.** As 501 de Natureza e Humanas foram
  classificadas por leitura, uma a uma (a fonte errava a área em muitas:
  havia Português e Matemática marcadas como Humanas). As 33 publicadas
  cuja matéria não batia com a numeração da prova foram corrigidas, e as
  63 de Espanhol foram publicadas. Ficou 1 em rascunho (`enem-2023-132`,
  alternativas vazias). Total: 2.565 publicadas, 909 com figura.
- **Sociologia e Espanhol** entraram em `MATERIAS_QUIZ`. O banco embutido
  não tem questão delas, então a missão da árvore usa
  `MATERIAS_DA_MISSAO` (só o que o banco embutido tem); sem isso, uma
  árvore de Sociologia abriria um verdadeiro ou falso vazio (há teste).
- **Tópicos**: 1.336 questões que estavam sem tópico ganharam um por
  regras de palavra-chave rodadas no banco (o enunciado pesa mais que o
  texto de apoio; Inglês e Espanhol são quase todas Interpretação
  Textual). 185 ficaram sem: o texto não dava pista, em geral porque a
  informação está na figura. Tópicos novos em `TOPICOS_POR_MATERIA`
  (Português: Gêneros Textuais, Variação Linguística, Artes, Esporte e
  Corpo; Matemática: Razão e Proporção, Porcentagem e Juros, Escalas e
  Unidades, Aritmética; História: oito períodos). O nome tem que bater
  letra por letra com `questoes.topico`, senão o filtro cai na IA.
- Classificação feita sem revisão de professor: vale uma conferência.
- 1.022 testes.

### 2026-12-10 — Banco de questões do ENEM no quiz
- **Migration 034 — já rodada no Supabase de produção.** `questoes`
  (leitura só das `publicada`), `questoes_gabarito` (RLS sem policy e
  sem grant: o cliente NUNCA lê o gabarito), `respostas_questao` (o
  aluno lê só as dele; escrita só por função).
- `sortear_questoes(materia, quantidade, topico, com_imagem)`: primeiro
  as nunca vistas, depois as erradas há mais de 1 dia, por último as
  certas há mais de 30 dias. Sem imagem por padrão (a tela ainda não
  mostra figura). `responder_questao` corrige no servidor e devolve a
  resposta anterior se o mesmo toque chegar duas vezes em 1 minuto.
- Quiz do web e do app: **banco primeiro, a IA completa o que faltar**
  (`@mentor/core/bancoDeQuestoes`, `@mentor/api/QuestoesRepository`).
  Questão do banco chega com `correta = -1` e `corrigidaNoServidor`; a
  tela espera a correção antes de pintar certo ou errado. O banco
  embutido segue como reserva sem rede no app. O simulado continua só
  com IA.
- Importadas 2.002 questões do ENEM 2009 a 2023 (projeto enem-api,
  GPL-2.0), cerca de 1.230 sem imagem. Matéria e tópico vieram de um
  classificador por palavra-chave; o que ficou incerto está como
  `rascunho` (504 de Natureza e Humanas, 63 de Espanhol). 2011 não
  entrou: a fonte repete ids. Texto de prova é de terceiros: revisar
  o uso antes de divulgar.
- 1.017 testes.

### 2026-11-26 (2) — Sagui corre de uma árvore para a outra
- Pedido do dono: ao trocar de árvore (tarefa concluída ou toque em
  outra), o sagui desce da toca, **galopa pelo caminho de terra como um
  macaquinho** (corpo deitado para a frente, mãos quase no chão,
  alternando salto esticado e pisada encolhida, poeira a cada pisada),
  freia no pé da árvore nova, faz o "bora!" com um balão dizendo o tipo
  da missão (`falaDaChegada`) e só então sobe.
- Fase nova **`correndo`** em `proximaFase` (2600 ms): `mudouDeArvore`
  leva a ela, e o fim dela leva a `subindo`. Correndo, "Iniciar" fica
  desabilitado e tocar em outra árvore espera ele chegar.
- Trajeto em `@mentor/core/corridaDoSagui`, sobre a mesma curva de
  `caminhoEntreArvores`, passando pelas árvores do meio quando o pulo é
  de mais de uma. Termina exatamente onde a subida começa (teste).
- **Não há desenho de quatro patas.** O galope usa as poses de corrida
  da arte original (pose_12 e pose_19) inclinadas, e o "bora!" é a
  pose_07. O app ganhou essas três em 256 px.
- Troca de pose e de espelho é instantânea (quadro duplicado no mesmo
  lugar). Corrigido de quebra: a escalada interpolava o espelho de +0,93
  para -1 e aparecia um risco fino no tronco a cada agarrada.

### 2026-11-26 — Cutscene do sagui entrando na árvore
- Pedido do dono: a cutscene foi desenhada no Figma ("Cutscene · Sagui
  entra na árvore", página "Animação do sagui") e passada para o web e o
  app. Os efeitos são DADOS em `@mentor/core/cutsceneDaToca`, medidos em
  tamanhos de sagui e com tempo dentro de cada fase (há teste: efeito que
  passasse do fim da fase seria cortado na troca).
- Subida: poeira no pulo do chão e uma folha caindo a cada agarrada.
  Porta: brilho dourado pulsando na toca e estrelinhas. Entrada: brilho
  crescendo, linhas de velocidade no salto, "puf" de estrelas quando ele
  some no buraco e tremor da câmera durante o zoom (no máximo 5 px).
- Dentro da toca: "MISSÃO!" pula ao abrir (`POP_DO_TITULO`); o rótulo
  de cima virou "Árvore 1 de 3". O "MISSÃO!" é decorativo para leitor de
  tela (o título da tarefa continua sendo o cabeçalho que recebe o foco).
- Movimento reduzido e plano completo: nenhum efeito.
- Durações das fases não mudaram (subida 1800 ms, entrada 1100 ms).

### 2026-11-16 (4) — Floresta do dia no lugar da trilha
- Pedido do dono: as bolinhas do Plano do Dia viraram **árvores**, uma
  por tarefa. O sagui sobe o tronco até a toca; "Entrar na toca" faz ele
  entrar, e a toca abre num círculo a partir do buraco, com a tarefa em
  a missão. Web (`dashboard/FlorestaDoDia`)
  e app (`central/FlorestaDoDia`) leem o mesmo desenho e a mesma ordem
  de fases de `@mentor/core/florestaDoDia`.
- **Dentro da árvore é quiz, não escrita** (decisão do dono, substitui a
  comprovação por foto ou parágrafo na Central). O formato da árvore
  decide a missão (`@mentor/core/missaoDaArvore`): redonda é múltipla
  escolha, pinheiro é verdadeiro ou falso, nuvem é "uma ou outra". As
  três saem do banco embutido de questões; a matéria começa pela que o
  aluno mais erra. **A tarefa só conclui com 60% de acerto**; abaixo
  disso, tenta de novo com outras questões. É isso que segura o XP agora:
  chutar não passa. Tarefa feita continua travada.
- A toca prende o sagui na árvore enquanto está aberta: ao comprovar, a
  primeira tarefa aberta vira a seguinte, e sem a trava a toca trocava de
  árvore com o aluno lá dentro.
- Movimento reduzido: sem subida nem círculo, a toca só aparece.
- O modal de comprovação saiu do web e do app (`Comprovacao.tsx` apagado).
- **Animação do sagui** (`@mentor/core/animacaoSagui`): um movimento por
  pose (26), só com transformação da arte original, sem desenho novo. A
  escalada alterna "pulando" com o espelho dela (um braço de cada vez);
  na porta ele acena (pose_15, o arquivo "acenando" na verdade medita);
  a entrada agacha, pula e mergulha, e a câmera dá zoom no buraco antes
  da missão abrir, onde ele cai de pé. O mergulho termina ANTES do zoom:
  depois dele o sagui apareceria nove vezes maior.
- **Só o botão "Iniciar missão" entra na missão** (pedido do dono). Tocar
  na árvore só leva o sagui até ela; o rótulo acessível não promete
  entrada. Árvore redesenhada: contorno escuro no estilo adesivo dos
  botões, copa com sombra e brilho, tronco com casca e galhos, toca com
  moldura de madeira, estrelinhas na árvore da vez, frutas e flores na feita.
- **Dentro da toca** com mais clima: a árvore bonita aparece pela boca da
  toca lá em cima (janela com moldura de madeira), luz quente descendo em
  feixe e vaga-lumes no escuro. O sagui cai de pé e os passos aparecem.
  No app o feixe é `RadialGradient` do react-native-svg.
- **Cenário da floresta**: céu em degradê com sol e nuvens, caminho de
  terra ligando os pés das árvores (`caminhoEntreArvores`, medido na
  tela), cartão adesivo com o tipo da missão em selo de cor e ícone
  (céu, violeta, laranja). Na missão, o sagui abre falando o que vem e
  quanto precisa acertar (`falaDeAbertura`); no fim, estrelas e o sagui
  com a bandeira quando passa (`falaDoFim`). No app o SVG do céu recebe
  o tamanho em número: em porcentagem não cobria a área no web do Expo.

### 2026-11-16 (3) — M2: app base Expo (Android, iOS e notebook)
- **Design system** (#30): `@mentor/ui-tokens` é a fonte única das cores;
  o `tailwind.config.js` do web e o `tema.ts` do app leem dela. Teste de
  contraste AA (texto branco em botão e faixa foi para os tons 700).
  NativeWind configurado; catálogo de componentes em Mais (só em dev).
- **Rotas por papel** (#31): `@mentor/core/rotasPorPapel` decide grupo e
  destino; família, professor, secretaria e psicólogo têm grupo próprio
  com `Stack.Protected`. Rota de outro papel cai no `+not-found`, que
  redireciona. `sairDaConta` limpa stores, cache e chaves `mm_*`.
- **Entrada social** (#32): link mágico por e-mail, Google (navegador do
  sistema, PKCE) e Apple nativo no iOS. Deep link `midnightmentor://entrar`.
  **Precisa configurar no Supabase**: provedores Google e Apple e o
  redirect `midnightmentor://entrar` (passo a passo em `apps/mobile/README.md`).
- **Primeiro acesso completo** (#33) e tour das abas. **Migration 033 —
  rodar no Supabase depois da 032**: `perfis.curso_desejado`,
  `universidade_desejada` e `data_prova`, com validação. A Central mostra
  quantos dias faltam para a prova.
- **Acessibilidade** (#34): alto contraste (do app e do sistema) e cores
  de acerto e erro para daltonismo (`@mentor/core/acessibilidadeCores`),
  na mesma chave do web. Roteiro manual de TalkBack e VoiceOver em
  `docs/acessibilidade-mobile.md`.
- **Responsivo** (#35): `@mentor/core/layoutResponsivo` (390, 820, 1366).
  Barra lateral a partir do tablet. O conteúdo media pela janela e
  passava por baixo da barra; agora desconta. Quiz no teclado (1 a 5,
  A a E, Enter), anel de foco e hover nos botões e cartões.
- **EAS** (#36): `eas.json` (development, preview, production),
  `app.config.js` com variante por perfil, workflow `eas.yml`. **Falta
  rodar `eas init`** e cadastrar `EXPO_TOKEN` e `EAS_PROJECT_ID` no GitHub.

### 2026-11-16 (2) — M3: funcionalidades do aluno no app nativo
- **`apps/mobile`** (Expo SDK 58, Expo Router), com o mínimo do M2 que o
  M3 precisava: plataforma mobile, sessão do Supabase no cofre do sistema
  (expo-secure-store, em pedaços), login, troca de senha, primeiro acesso
  compacto, abas do aluno e kit de UI com os tokens do visual lúdico.
  Design system (NativeWind, #30), auth social (#32), onboarding completo
  (#33) e EAS (#36) continuam no M2. README em `apps/mobile/README.md`.
- Telas: Central (#37), Mentor (#38), Redação por foto (#39), Quiz e
  Flashcards (#40), Revisões e agenda (#41), Modo Foco e FocusShield
  (#42), Pílulas de áudio (#43), Caderno e Studio (#44), Ligas, mural e
  ranking (#45), Bem-estar e crise (#46), Loja do Sagui (#47).
- **Streaming do Mentor**: `/api/chat/completions` aceita `stream: true`
  e devolve SSE (`server/chatStream.js`). O bloco ```frustracao``` nunca
  sai num pedaço. O web continua no JSON inteiro até ganhar o leitor.
- **Migration 031 — rodar no Supabase DEPOIS de publicar o app.** Sessão
  de foco no relógio do servidor (`iniciar_sessao_foco`,
  `encerrar_sessao_foco`); `creditar_moedas_foco` perde o EXECUTE para
  quem está logado (um RPC com "now() menos 4 horas" pagava o teto do
  dia). App velho em cache não credita moedas depois dela.
- **Migration 032 — rodar no Supabase depois da 031.** `mensagens_liga`
  no Realtime (as mensagens moravam em `ligas.dados` e uma apagava a
  outra), `entrar_na_liga_por_codigo` (liga privada não tinha por onde
  entrar), moderação no servidor nos dois chats e `denuncias_mensagem`
  (3 denúncias de pessoas diferentes escondem a mensagem).
- **Moderação corrigida**: `includes` fazia "cu" bloquear "cálculo",
  "cubo", "curso", "cultura" e "escuta"; "vai estudar" e "some os
  valores" eram bullying; "crente" estava na lista de palavrões.
- Lógica nova nos pacotes, usada pelos dois apps: `carregarDados`,
  `chatStream`, `textoFormatado`, `mentorLocal`, `painelAluno`,
  `sessaoQuiz`, `flashcards`, `calendarioRevisoes`, `pomodoro`,
  `roteiroPilula`, `mapaMental`, `estudioCaderno`, `ociosidade`,
  `marcosXp`, `relatorioSemanal`, `ChatLigaRepository`, ranking paginado.
- `regraPontuacao` passou a varrer `apps/mobile`. 886 testes.
- **Não verificado em aparelho**: Kotlin/Swift do FocusShield, áudio com
  a tela bloqueada, câmera e desempenho. As telas foram abertas no export
  web do Expo com Supabase simulado. Precisa de development build (#36).

### 2026-11-16 — M1: monorepo e núcleo compartilhado
- **Monorepo** (npm workspaces + Turborepo). O app Vite foi para
  `apps/web`; `api/`, `server/` e `supabase/` ficaram na raiz porque a
  Vercel publica as funções de lá. `vercel.json` builda o workspace e
  publica `apps/web/dist`. O `.env` continua na raiz (`envDir`).
- **`@mentor/core`**: 36 módulos sem DOM (tipos, SRS, quiz, burnout,
  ligas, IA, `runtimeConfig`...). `@mentor/core/plataforma` esconde
  armazenamento, env do build, online, dev, `abrirUrl` e
  `aoIrParaSegundoPlano`; fica em `globalThis` para sobreviver a
  `vi.resetModules()`. `carregarConfigRuntime(origem)` aceita a URL do
  site (o celular não tem "mesma origem").
- **`@mentor/api`**: cliente Supabase (`configurarSupabase` para o storage
  da sessão no celular), 12 repositórios e os serviços que falam com o
  banco. **Tipos do banco gerados das migrations** (`gen:types`), com o
  mesmo PGlite dos testes (`supabase/bancoLocal.mjs`); o CI falha se
  estiverem velhos.
- **`@mentor/state`**: as cinco stores. O `visibilitychange` da
  telemetria saiu do topo do módulo: `registrarDescargaAoSair()` é
  chamado em `main.tsx`. `activeTab` continua (o web depende dela).
- `regraPontuacao` e `rotasVercel` passaram a varrer `packages/`.

### 2026-11-15 — M0: fundação e segurança do repositório
- **18 scripts em `tools/` tinham a chave `service_role` e senhas no
  código.** Agora leem `SUPABASE_URL`/`SUPABASE_SERVICE_KEY` do ambiente
  (`tools/_ambiente.mjs`) e geram senha aleatória para o usuário
  descartável. A chave continua no histórico: **precisa ser girada** (#18).
- `scripts/verificar-segredos.mjs` decodifica cada JWT e falha se o papel
  não for `anon`/`authenticated` (procurar o texto em base64 não serve:
  muda conforme o alinhamento). Roda no CI.
- Removidos `SESSAO-RESUMO.md` e os `.zip`; ID do projeto Supabase virou
  placeholder nos docs.
- CI no GitHub Actions: segredos, lint, tipos, testes e build.
- `CONTRIBUTING.md`, `SECURITY.md`, templates de issue/PR, `CODEOWNERS`,
  `scripts/proteger-main.sh`.
- Ambientes: dev, Preview (Vercel, aponta para o Supabase de staging) e
  Production. `wrangler.toml` ganhou `[env.staging]`/`[env.production]`;
  `wrangler deploy` sem `--env` não atinge mais produção.
  `scripts/migrar.sh` aplica migrations por ambiente.
- ADR 001 (`docs/adr/`): app mobile em Expo/React Native, proposto.

### 2026-11-05 (2) — Mais vida no computador
- Pedido do dono: no PC as telas pareciam vazias. Só interface, celular
  quase igual (ganhou só as faixas coloridas).
- **Painel lateral** (`app/PainelLateral.tsx`), a partir de 1280px nas abas
  Quiz, Perfil, Ranking, Ligas, Estatísticas, Revisões, Redação, Foco,
  Caderno e Loja: ofensiva da semana, meta do dia, atalho Ligas/Ranking e
  dica do sagui por aba. Lê só o `appStore`, sem consulta nova. A Central
  reaproveita os cartões na coluna dela. Cuidado no seletor: lista criada
  dentro do `useAppStore(...)` derruba a tela em laço de render.
- **Faixa colorida com o sagui** (`shared/ui/CabecalhoPagina.tsx`) no topo
  das páginas do aluno, uma cor por seção, em tons fortes para o título
  branco ter contraste.
- **Trilha maior** a partir de 1024px: bolinhas maiores, zigue-zague mais
  aberto, sagui em outras poses ao longo do caminho e troféu no fim (só
  visual). A Central vira duas colunas a partir de 1280px.
- **Quiz no PC**: o sagui "fala" o enunciado num balão, alternativas curtas
  em duas colunas e a faixa de resultado gruda embaixo, com o botão à
  direita.

### 2026-11-05 — Visual lúdico claro (estilo Duolingo)
- **Só interface.** Nenhuma regra, rota, store, repositório ou migration
  mudou. Desenho aprovado pelo dono no Figma ("Midnight Mentor · Visual
  Lúdico", arquivo `mekZ4BJKJNBpBXewIEu1ZE`).
- **Tema claro**: fundo branco, azul-noite (`azul-600 #2A3B63`) como cor de
  título e de ação, âmbar para XP/ofensiva/prêmio, esmeralda para acerto,
  céu (`ceu-500 #4C8DF6`) para seleção e links. Fonte **Nunito** no lugar
  da Plus Jakarta Sans. Tokens novos no `tailwind.config.js` (`tinta`,
  `azul`, `ceu`, `superficie`, sombras `lip-*`).
- **Botão e cartão "adesivo"**: borda de 2px e um "lábio" de sombra sólida
  de 4px; ao pressionar, o lábio some e o elemento desce 4px. Classes
  `.btn-primary`, `.btn-secondary`, `.btn-ambar`, `.btn-sucesso`, `.btn-ceu`,
  `.btn-perigo` e `.cartao`. Os nomes `.glass*` ficaram por compatibilidade,
  mas agora desenham o cartão adesivo (sem vidro, sem desfoque).
- **Conversão das ~80 telas**: classes do tema escuro (`text-white`,
  `text-gray-*`, `bg-white/5`, `border-white/10`, `bg-midnight-*`, acentos
  `-300/-400`) foram trocadas por equivalentes claros com um script de
  regras explícitas, rodado uma única vez. `text-white` só ficou onde há
  fundo colorido na mesma string. Brilhos neon e sombras pretas saíram.
- **Navegação**: sidebar clara no desktop (itens em caixa alta, aba ativa
  em pílula céu, ofensiva/XP/nível no rodapé). No celular, o menu lateral
  virou **barra superior** (ofensiva, XP, nível) + **barra inferior**
  (Central, Mentor, Quiz, Ligas, Mais); "Mais" abre uma folha com as outras
  abas, com o mesmo `data-tab` que o tour procura.
- **Central em trilha** (substituída pela floresta em 2026-11-16): as tarefas do Plano do Dia viram bolinhas em
  zigue-zague (`TrilhaDoDia`). Tocar na bolinha abre a MESMA comprovação de
  antes; tarefa concluída continua travada (anti XP infinito).
- **Login numa tela só**: escolher o perfil apenas seleciona; "Entrar" usa
  o perfil selecionado, como antes.
- **Quiz**: alternativas adesivo, faixa verde ("Mandou bem!") ou vermelha
  ("Quase lá!") com explicação e tutor, fim de lição com o sagui e três
  cartões (XP, acertos, precisão). A resposta continua registrada no toque.
- Mentor sem o fundo "cósmico"; histórico começa fechado no celular quando
  não há preferência salva (cobria a conversa inteira).
- Ranking ganhou pódio dos três primeiros (a lista completa segue igual).
- `MoonLogo` com IDs únicos por instância: com IDs fixos a lua sumia no
  topo do celular (o `url(#...)` apontava para a sidebar escondida).
- Testes: `cssVidro` agora trava o cartão adesivo (sem `backdrop-filter`)
  no lugar do vidro; 8 casos de `animacoesCss` deixaram de existir junto
  com as animações cósmicas removidas (765 testes).

### 2026-09-24 (4) — Índice de cansaço religado
- **`FADIGA_ZERADA = false`** (decisão do dono). Desligado, nada chegava a
  `indice_burnout` e ficavam vazios o termômetro do professor e da
  secretaria, o índice que o psicólogo vê e o escopo `bem_estar` do
  consentimento. Para desligar de novo é só voltar a flag para `true`:
  todas as telas já tratam os dois estados.
- Com o índice de volta, o card do aluno reaparece; os botões de "Conteúdo
  denso pausado" estouravam a largura do cartão no celular (`flex-wrap`).
- Acentos nos textos que voltam à tela (motivos do índice e sugestões de
  pausa: "o melhor estudo é dormir").

### 2026-09-24 (3) — Uma tela por perfil, e o percurso de cada um
- **Professor ganhou tela própria** (`ProfessorPage`); a antiga virou
  Painel da Secretaria. `CodigosEscola` saiu do cadastro e serve aos dois.
- **Migration 029 — rodar no Supabase.** A 026 reescreveu
  `insights_turma_24h` e mudou o cálculo sem querer: a taxa virou fração
  de 0 a 1, e a tela mostrava "1% da turma" para 5 de 7 alunos. A 029
  devolve o corpo da 020, com o escopo da 026. Há teste que falha sem ela.
  O cartão agora diz "5 de 7 alunos erraram" e, à parte, a taxa de erro.
- **Painel dos pais dizia "tendência de alta" para aluno caindo.** Os
  meses antes da primeira atividade entravam na regressão como 0% de
  acerto (0, 0, 0, 70, 60, 49 sobe). `paraRegistrosMensais` corta os
  meses anteriores ao início; mês vazio DEPOIS do início fica (é sinal de
  que parou). No gráfico, mês sem questão é lacuna, não 0%.
- Painel dos pais em abas (Estudos · Bem-estar e apoio · Outro
  estudante). Passava de 5 mil pixels no celular. Com alerta aberto, abre
  em Bem-estar; o aviso de alerta aparece em qualquer aba.
- Linguagem de pai e mãe: sem "R²", "inclinação", "proxy serverless".
- **Cadastro de matrícula fingia sucesso**: sem serviço de envio, esperava
  1,5 s e mostrava "enviado" sem criar conta. Agora é erro honesto.
- Aluno não achava as mensagens da psicóloga: a Rede de Apoio não tem
  entrada no menu. `AvisoMensagens` aparece na Central e no Perfil só com
  mensagem não lida; o controle do psicólogo também foi para o Perfil.
- Com `FADIGA_ZERADA`, telas diziam "0 · Ritmo saudável" sobre algo que o
  app não mede. O cartão do aluno some; o da família diz que está desligado.
- Página do aluno rolava para o lado no celular (orbe de fundo): o
  contêiner usa `overflow-x-clip` (não `hidden`, que quebra o `sticky`).
- 54 textos de tela ganharam acento (varredura pela árvore sintática, só
  em texto, nunca em string comparada pelo código).
- E-mail de matrícula: o aluno importado já está na turma e não precisa
  digitar código; o responsável é orientado a pedir o código do aluno.

### 2026-09-24 (2) — Contas de demonstração
- **Migration 028 — rodar no Supabase.** Ver a seção Demonstração.
- A vitrine chama `psicologo_visivel`, e não `e_conta_demo`: função
  dentro de view é checada com a permissão de quem consulta, e o
  cliente não pode perguntar sobre qualquer id se ele é demonstração.
- Consulta `isento` aparecia como "pagamento pendente" na lista: o selo
  só conhecia `pago`. Agora é "sem custo".

### 2026-09-24 — Psicólogo (Etapa 4) e a regra do hífen de verdade
- **Migration 027 — rodar no Supabase.** Consentimento, prontuário,
  mensagens e avaliações. 42 casos novos no teste de migração.
- **A faixa de idade deixou de ser pública.** A 024 liberou
  `e_menor_de_16(uuid)` a qualquer logado, com qualquer id. Agora só
  funções `SECURITY DEFINER` chamam; a tela usa `quem_autoriza`, que só
  responde ao próprio aluno e aos responsáveis dele.
- A policy do prontuário consultava a própria tabela e o Postgres
  recusava como recursão infinita (mesmo defeito da 004). Foi para uma
  função `SECURITY DEFINER`; o teste pegou antes do SQL Editor.
- Vitrine mostrava 5,0 estrelas para quem nunca foi avaliado (default da
  coluna). Agora há `total_avaliacoes` e a tela diz "sem avaliações".
- `bem_estar` e `estudo` reaproveitam as guardas existentes:
  `pode_ver_resumo` (025) passou a aceitar o psicólogo com escopo
  `estudo`, em vez de uma cópia das funções de resumo.
- Telas: `AcessoPsicologo` (aluno e responsável, quatro comportamentos
  conforme idade e papel), `Conversa` com aviso do CVV 188 sempre
  visível, `PainelPacientes` e `ConversasProfissional` no painel do
  psicólogo, avaliação na lista de consultas.
- Consulta que já terminou aparecia como "sala pronta". Agora "realizada".
- **O questionário de primeiro acesso era para TODOS os papéis.** O `App`
  checava `onboardingCompleted` antes de olhar o papel, e a flag nasce
  `false` para todo mundo (021): psicólogo, responsável e professor
  respondiam "O que você quer conquistar? Passar no ENEM" no primeiro
  login. Agora é `precisaOnboarding(session)`, só para `student`.
  Provado renderizando o `App` inteiro com e sem a correção.
- O aviso de login mostrava o papel em inglês ("psychologist"), porque
  psicólogo e admin não têm porta na tela de login.
- **A regra do travessão estava incompleta.** O teste só procurava `—` e
  `–`, e ficaram 139 hífens soltos na tela ("Excelente - nota dos
  sonhos"). O teste foi reescrito sobre a árvore sintática e todos foram
  corrigidos, frase por frase.

### 2026-09-23 (3) — Escopo do docente (Etapa 3)
- **`teacher` via os dados de TODAS as turmas da escola.** O CLAUDE.md
  dizia "só as turmas que leciona", mas não existia vínculo nenhum entre
  professor e turma no banco: `termometro_cognitivo` filtrava por escola.
  **Migration 026 — rodar no Supabase.**
- `turma_professores` + `minhas_turmas()` viram a fonte única do escopo.
  `teacher` só vê o que a secretaria vinculou; `educator` continua com a
  escola inteira, que é o trabalho dela.
- `insights_turma_24h` passou a aceitar o professor (antes era só
  secretaria), no escopo dele. É quem faz algo com "metade da turma
  errou função afim".
- Nova aba **Docentes** no painel, só para educator/admin: vincula e
  desvincula professor de turma.
- **Ao rodar a 026, todo professor fica sem turma até a secretaria
  vincular.** É barulhento de propósito: o contrário manteria o acesso
  amplo que a migration existe para fechar. A tela do professor explica
  o que fazer.
- Corrigido de quebra: a fila de abas do painel estourava 109px na
  largura do celular com a quarta aba.

### 2026-09-23 (2) — Regra de escrita: sem travessão
- Pedido do dono. 34 textos de tela reescritos (não foi troca de
  caractere: cada frase virou vírgula, dois-pontos ou duas frases).
- Teste `regraPontuacao` varre `src/` e falha o build se voltar.
- `comRegraDeEscrita` aplica a regra a toda chamada de IA, no ponto único
  de envio. A resposta do Mentor é texto do produto como qualquer outro.
- Placeholders `'—'` viraram `'sem código'`, `'sem dados'` e
  `'CRP não informado'`.

### 2026-09-23 — Painel dos pais com números reais (Etapa 2)
- **`parentMockData.ts` foi DELETADO.** O painel mostrava "Pedro
  Henrique" e 12 meses de nota escrita à mão, com análise de IA por
  cima. Agora vem de `resumo_mensal_aluno`, `resumo_semanal_aluno`,
  `materias_aluno` e `ficha_aluno` (**migration 025 — rodar no Supabase**).
- **O responsável continua SEM ler `telemetria_estudo`.** As funções são
  `SECURITY DEFINER` e devolvem agregado; a tabela segue fechada, porque
  cada linha ali é uma questão específica — conteúdo, não padrão. Há
  teste provando as duas coisas ao mesmo tempo.
- **"Desempenho Escolar" saiu do gráfico.** Nenhuma tabela deste banco
  guarda boletim; a série não tinha de onde vir. Ficou uma linha só,
  chamada pelo que é: acerto nos exercícios do app.
- **A projeção de evasão agora tem piso** (`dadosSuficientes`: 3 meses
  com atividade E 20 questões). Regressão sobre três pontos quase vazios
  devolvia "Alto risco" com cara de conclusão. Sem o piso, a tela diz
  "ainda não dá para dizer" e quanto falta.
- O prompt de `analyzeStudentData` dizia "notas": com dado real, a IA
  escreveria para os pais uma frase sobre a escola que ninguém mediu.
  Agora o prompt explica que o número é acerto no app.
- Qual filho está sendo visto passou para o `ParentPage`: os dois
  painéis mostravam filhos diferentes sem nada dizer na tela.

### 2026-09-22 (tarde) — Vínculo por código, na tela
- **Aluno**: `Perfil → Responsáveis` (`features/profile/SecaoResponsaveis.tsx`)
  mostra o código, copia, gera um novo, lista quem acompanha e revoga.
  Trocar o código **não** expulsa quem já entrou — a tela diz isso, porque
  confundir as duas coisas faria o aluno achar que se livrou de um
  acompanhamento que continua ativo.
- **Responsável**: `EntrarPorCodigo` vira o caminho principal no
  `PainelCuidado`; o pedido por e-mail continua existindo, recolhido num
  `<details>`.
- **Onboarding**: passo 5 pergunta a data de nascimento, com o motivo
  escrito (regra dos 16 anos). **Responder é opcional** — sem data o app
  trata como menor, que é o lado conservador; quem pula preenche depois
  no Perfil.
- `shared/lib/vinculoCodigo.ts`: normalização do código e a regra de
  idade, espelhando `e_menor_de_16`. A idade é calculada sem
  `new Date('AAAA-MM-DD')` — essa forma é meia-noite UTC e, num fuso a
  oeste, volta um dia; na véspera do aniversário de 16 isso trocaria a
  resposta da regra.
- `perfis.data_nascimento` entrou no `select` de `carregarPerfil`: **exige
  a migration 024 aplicada**, senão o login cai no fallback legado.

### 2026-09-22
- **Termômetro Cognitivo** (aba do painel educacional) e **Sala de Foco**
  (body doubling do aluno, sem chat). Migrations **022** e **023** — precisam
  ser rodadas no SQL Editor do Supabase. Feito por outra sessão; não revisado.
- Arquitetura multi-perfil decidida e registrada acima.

### 2026-09-18
- Sistema de abas: `PaginaAtiva` memoizado, `XpFooter` assina o XP sozinho
  (antes cada ganho re-renderizava a árvore inteira), seguidor medido sem
  `setTimeout`, setas/Home/End no teclado, `aria-live` anunciando a seção.
- Transição de aba mantém crossfade com movimento reduzido — desligar tudo
  tirava a única pista de que a seção mudou.

### 2026-09-17
- **Configuração em runtime**: `/api/config` lê `process.env` a cada
  requisição. `import.meta.env` é build-time e congelava valores no bundle.
- **Back-end de IA na Vercel**: `server/worker.js` passa a rodar em três
  ambientes; **um arquivo por rota** em `api/` (rota coringa capturava só um
  segmento e derrubava `/api/chat/completions` com 404).
- Quiz em lotes paralelos (`count * 500` tokens estourava o teto de 8192 do
  servidor e nunca gerava acima de 17 questões).
- Onboarding deixou de repetir a cada troca de aba; 9 animações mortas
  revividas; safe-area no notch; zoom por pinça liberado.

## Pendências conhecidas

- **Produção está sem a 031 e a 032** (conferido em 2026-12-30). A 031
  só depois de publicar o app (ver a entrada de 2026-11-16 (2)).
- **Personalização (035)**: a tabela de pesos por curso
  (`packages/core/src/planoPelaMeta.ts`) precisa de revisão de professor
  antes de `PESOS_REVISADOS = true`. No fim das 4 semanas, rodar
  `verificacao/resultado_personalizacao.sql` e decidir com o dono.

- **App nativo nunca rodou num aparelho**: o FocusShield (Kotlin/Swift),
  o áudio em segundo plano e a câmera precisam de um development build
  (EAS, #36). Roteiro em `apps/mobile/modules/focus-shield/README.md`.
- Login com Google e Apple no app depende de configurar os provedores e o
  redirect no Supabase; o primeiro build depende de `eas init` (#32, #36).
- Texto do overlay de crise do app nativo precisa de revisão de psicólogo
  antes das lojas (#46). Revisão das denúncias de chat é do painel da
  escola (M6): hoje a mensagem só some com 3 denúncias.

- A chave **`service_role` do Supabase** que estava em 18 scripts de `tools/`
  saiu do código (2026-11-15), mas continua no histórico do git, válida até
  2036. Precisa ser **rotacionada no painel do Supabase** (issue #18).
- Muitos warnings de `react-hooks/exhaustive-deps` (`npm run lint`). Alguns são
  intencionais, outros causam estado velho — avaliar caso a caso.
- **Teto diário de moedas do foco vira o dia às 21h de Brasília** (migration
  011, `creditar_moedas_foco`): `(now() at time zone 'America/Sao_Paulo')::date::timestamptz`
  converte a data de volta no fuso da sessão (UTC no Supabase), e a soma do
  dia filtra por `inicio` da sessão. O teste "respeita o teto diario" falha
  quando roda entre ~21h e ~1h de Brasília. Não corrigido: é regra de produto.
