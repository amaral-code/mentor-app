# Especificação 001: Banco de questões

Status: **proposta**, aguardando decisões do dono (seção 10).
Fase 1 do plano de personalização: sem questão estável e calibrada não
existe modelo do aluno, nota estimada nem ML. Esta fase entrega só o
banco e a correção no servidor; seleção adaptativa e TRI do aluno são a
fase 2.

---

## 1. Problema

O que o código faz hoje:

| Ponto | Onde | Por que é ruim |
| --- | --- | --- |
| Banco embutido com 36 questões, nível fundamental ("(2+3)×4") | `packages/core/src/quizBank.ts` | Não parece ENEM e acaba em minutos |
| O resto é gerado pela IA na hora | `aiService.generateQuizStructured`, `quizLotes.ts` | Gabarito pode vir errado; dificuldade é a IA que "declara" |
| ID da questão muda a cada geração (`ai_q_<timestamp>_<n>`) | `QuizPage.tsx`, `useRodadaQuiz.ts` | `telemetria_estudo.question_id` não junta nada: impossível medir item ou aluno |
| Gabarito chega ao cliente antes da resposta | `QuizQuestion.correta` | Dá para ler no console e gabaritar |
| XP do quiz é proposto pelo cliente (`acertos * 30`) | `finishQuiz` → `addLog` → `registrar_xp` | O servidor só corta no teto de 500 por evento; não sabe se houve acerto. E o simulado de 90 (até 2.700 XP) é cortado em 500 sem aviso |
| Contrato de exatamente 4 alternativas | `aiService.ts` (validação e prompt) | O ENEM tem 5 (A a E) |

## 2. Objetivo

1. Questões reais do ENEM num banco no Supabase, com ID estável,
   habilidade da matriz, parâmetros de TRI do INEP e explicação revisada.
2. O gabarito **nunca** sai do servidor antes da resposta.
3. A correção, o placar por tópico e o XP do quiz passam a ser decididos
   pelo servidor.
4. Web e app usam o mesmo repositório e a mesma lógica (`packages/`).
5. Nada quebra se o banco estiver vazio ou fora do ar: cai no fluxo de
   hoje (IA, e banco embutido sem rede).

### Fora do escopo (fica para a fase 2 ou depois)

- Estimar a proficiência do aluno (θ), nota estimada, seleção adaptativa.
- Tela de edição de questões (a carga é por script com a chave de serviço).
- IA gerando variações para o banco.
- Questões discursivas e redação.

## 3. De onde vêm as questões

### 3.1 Fontes

| Fonte | Traz | Não traz |
| --- | --- | --- |
| **Microdados do ENEM** (INEP), arquivo de itens da prova de cada ano | código do item, área, posição no caderno, cor da prova, gabarito, habilidade (H1 a H30), parâmetros TRI (a, b, c), item abandonado/anulado, língua estrangeira | o texto da questão |
| **PDFs das provas e gabaritos** (INEP) | texto-base, enunciado, alternativas, imagens | metadado nenhum |

A ponte entre os dois é **ano + prova (cor/caderno) + posição da
questão**. Conferir o layout exato do arquivo de itens de cada ano antes
de escrever o importador: as colunas mudam entre edições.

Volume esperado: cerca de 180 itens por aplicação regular, mais
reaplicação e versão digital. De 2009 em diante passa de 2.500 itens. A
primeira carga pode ser só os últimos 5 anos (cerca de 900), que já
cobre todas as habilidades.

### 3.2 Direitos

As provas são documentos públicos do INEP, mas muitos textos-base
(crônica, charge, trecho de livro, foto) são de terceiros. **Validar com
o jurídico antes de lançar.** Não bloqueia o desenvolvimento: o banco
guarda a citação completa de cada item (`fonte`) e uma coluna
`observacao_direitos` para retirar item a item se for preciso.

### 3.3 Importador (`tools/importar-enem/`)

Roda na máquina de quem mantém, nunca no app. Lê `SUPABASE_URL` e
`SUPABASE_SERVICE_KEY` do ambiente (`tools/_ambiente.mjs`), como os
outros scripts.

1. **Metadados**: lê o CSV de itens do ano e monta um registro por item.
2. **Texto**: extrai o PDF do caderno; a IA estrutura cada questão em
   JSON (texto-base, enunciado, 5 alternativas, imagens por página e
   posição). A IA **não decide o gabarito**: ele vem do CSV.
3. **Imagens**: recorta e envia ao bucket `questoes` (seção 4.5). Cada
   imagem precisa de texto alternativo para leitor de tela; a IA propõe,
   a revisão aprova.
4. **Classificação**: a IA propõe `materia` e `topico` **dentro das
   listas de `MATERIAS_QUIZ` e `TOPICOS_POR_MATERIA`** (o placar por
   tópico e a revisão espaçada dependem desses nomes). Fora da lista é
   rejeitado.
5. **Explicação**: a IA escreve a explicação da correta e uma linha por
   distrator ("por que a C engana"). Passa pela regra de escrita (seção 9).
6. **Validação** (função pura em `@mentor/core/validarQuestao`, com
   teste): 2 a 5 alternativas distintas, gabarito dentro do intervalo,
   matéria e tópico conhecidos, imagem com texto alternativo, explicação
   sem travessão.
7. **Gravação**: tudo entra com `status = 'rascunho'`. Idempotente pelo
   `id` (rodar duas vezes não duplica; rodar de novo atualiza só o que
   ainda é rascunho).
8. **Relatório**: um HTML em `tools/importar-enem/saida/` com cada
   questão renderizada lado a lado com a página do PDF, para revisar.

Revisão humana: uma pessoa marca como `publicada` em lotes (por SQL ou
por um comando do importador). Na primeira carga, revisar 100%
das questões com imagem e por amostragem (1 em 10) as só de texto;
gabarito não precisa de revisão porque vem do INEP.

## 4. Banco de dados (migration 034)

Convenções do repositório: RLS ligada em tudo, escrita do aluno só por
função `SECURITY DEFINER`, nomes em português, comentário explicando o
porquê.

### 4.1 `questoes` (o que o aluno pode ver)

| Coluna | Tipo | Observação |
| --- | --- | --- |
| `id` | `text` PK | Estável. ENEM: `enem-<código do item INEP>`. Autoral: `autoral-<n>` |
| `origem` | `text` check (`enem`, `autoral`, `ia_revisada`) | |
| `ano` | `smallint` null | |
| `aplicacao` | `text` null | `regular`, `reaplicacao`, `digital` |
| `fonte` | `text` not null | "ENEM 2022, 2º dia, caderno azul, questão 136" |
| `area` | `text` check (`linguagens`, `humanas`, `natureza`, `matematica`) | |
| `materia` | `text` not null | Mesmo nome de `MATERIAS_QUIZ` |
| `topico` | `text` null | Mesmo nome de `TOPICOS_POR_MATERIA` |
| `habilidade` | `smallint` null, 1 a 30 | Matriz de referência do ENEM |
| `lingua` | `text` null (`ingles`, `espanhol`) | Só em língua estrangeira |
| `texto_base` | `text` null | Markdown simples |
| `enunciado` | `text` not null | |
| `alternativas` | `jsonb` not null | Array de 2 a 5 textos (check `jsonb_array_length`) |
| `imagens` | `jsonb` not null default `'[]'` | `[{caminho, alt, posicao}]`; `alt` obrigatório |
| `param_a`, `param_b`, `param_c` | `numeric` null | TRI do INEP. Fase 2 usa |
| `dificuldade` | `text` check (`facil`, `media`, `dificil`) | Tercil de `param_b` dentro da área (seção 4.6). Alimenta a fadiga, que já lê esse campo |
| `status` | `text` check (`rascunho`, `publicada`, `em_revisao`, `retirada`) | Só `publicada` sai para o aluno |
| `observacao_direitos` | `text` null | |
| `criado_em`, `revisado_em` | `timestamptz` | |

Índices: `(materia, status)`, `(area, status)`, `(materia, topico)`,
`(habilidade)`.

Policy de leitura: `authenticated` lê `status = 'publicada'`. Sem policy
de escrita: a carga é pela chave de serviço.

Ler o enunciado direto é aceitável (a prova é pública), e é o que deixa
a fase 2 e o caderno de erros consultarem a questão sem RPC.

### 4.2 `questoes_gabarito` (o que o aluno NÃO pode ver)

| Coluna | Tipo |
| --- | --- |
| `questao_id` | `text` PK, FK `questoes` on delete cascade |
| `correta` | `smallint` not null (índice, de 0) |
| `explicacao` | `text` not null |
| `explicacao_alternativas` | `jsonb` null (uma linha por alternativa) |

RLS ligada e **nenhuma policy**. Tabela separada, e não coluna
escondida, porque o PostgREST não esconde coluna por RLS: um
`select('*')` em `questoes` entregaria o gabarito.

### 4.3 `sessoes_quiz`

A sessão existe para o servidor saber **quais questões entregou**. Sem
ela, `responder_questao` aceitaria qualquer id e o XP voltaria a ser do
cliente.

| Coluna | Tipo | Observação |
| --- | --- | --- |
| `id` | `uuid` PK default `gen_random_uuid()` | |
| `user_id` | `uuid` FK `perfis` | |
| `modo` | `text` check (`quiz`, `simulado`, `missao`, `revisao`) | |
| `materia` | `text` null | Null no simulado misto |
| `itens` | `jsonb` not null | `[{questao_id, formato, proposta?, mostradas?}]` na ordem entregue |
| `revela_na_hora` | `boolean` not null | Falso no simulado (seção 10, decisão 2) |
| `iniciada_em` | `timestamptz` default `now()` | |
| `encerrada_em` | `timestamptz` null | |
| `xp_pago` | `integer` null | Preenchido no encerramento; garante pagamento único |

Leitura: o próprio aluno. Escrita: só pelas funções.

### 4.4 `respostas_questao`

| Coluna | Tipo |
| --- | --- |
| `id` | `bigint` identity PK |
| `sessao_id` | `uuid` FK `sessoes_quiz` |
| `user_id` | `uuid` FK `perfis` |
| `questao_id` | `text` FK `questoes` |
| `alternativa` | `smallint` null (múltipla escolha e "uma ou outra") |
| `julgamento` | `boolean` null (verdadeiro ou falso) |
| `acertou` | `boolean` not null |
| `tempo_segundos` | `integer` check 0 a 900 |
| `criado_em` | `timestamptz` default `now()` |

`unique (sessao_id, questao_id)`: a primeira resposta vale e não muda.
Índices `(user_id, questao_id)` e `(questao_id)` (a fase 2 calibra item
por item com ele).

Leitura: o próprio aluno. **Responsável, professor e secretaria não
leem esta tabela**, pela mesma regra de `telemetria_estudo`: cada linha
é uma questão específica. O que eles veem continua vindo das funções de
agregado.

Guardar a **alternativa marcada** (não só o acerto) é o que permite
dizer "você confunde X com Y" e achar distrator que engana demais.

### 4.5 Bucket `questoes`

Leitura pública (o conteúdo já é público), escrita só pela chave de
serviço. Caminho `questoes/<id da questão>/<n>.webp`. Diferente de
`essay_scans`, que é privado por dono.

### 4.6 Dificuldade a partir da TRI

`dificuldade` é o tercil de `param_b` **dentro da área**: o terço mais
fácil é `facil`, e assim por diante. Corte por tercil, e não por número
fixo, porque a escala dos parâmetros publicados pode mudar entre anos e
áreas, e porque o modelo de fadiga só precisa da ordem. Item sem
parâmetro (autoral, ou item abandonado) fica `media`.

### 4.7 Denúncia de questão

`questoes_reportes (questao_id, user_id, motivo, criado_em)`, unique por
par. Motivos: `gabarito_errado`, `imagem_quebrada`, `texto_ilegivel`,
`outro`. Com 3 denúncias de pessoas diferentes a questão vai para
`em_revisao` e sai de circulação: o mesmo desenho da 032 para o chat.

## 5. Funções (RPC)

Todas `SECURITY DEFINER`, `set search_path = public`, recusam sem
`auth.uid()` e recusam papel diferente de `student`.

### 5.1 `montar_sessao_quiz(p_modo, p_materia, p_topicos text[], p_quantidade int, p_formatos text[] default null)`

Devolve `{ sessao_id, questoes: [...] }`, **sem** gabarito nem
explicação.

Regra de escolha da fase 1 (sem adaptação):

1. Só `status = 'publicada'`.
2. Filtra matéria e, se vierem, tópicos. Simulado: mistura as áreas na
   proporção da prova (Linguagens, Humanas, Natureza, Matemática).
3. Primeiro as que o aluno **nunca respondeu**; depois as que ele
   **errou** há mais tempo; por último as que acertou há mais tempo.
4. Dentro de cada grupo, equilibra os três níveis de dificuldade e
   sorteia.
5. `p_quantidade` entre 1 e 90. Se não houver questões suficientes,
   devolve as que há, e o cliente completa com a IA (seção 6.3).

Formatos da missão da árvore (`missaoDaArvore.ts`): o servidor monta e
guarda em `itens`:

- `escolha`: todas as alternativas.
- `verdadeiroFalso`: escolhe uma alternativa proposta (metade das vezes
  a correta) e guarda em `proposta`. O cliente só recebe o texto proposto.
- `umaOuOutra`: a correta e um distrator, embaralhados, guardados em
  `mostradas` com o índice original.

Assim o gabarito não sai do servidor em nenhum dos três formatos.

### 5.2 `responder_questao(p_sessao uuid, p_questao text, p_alternativa smallint default null, p_julgamento boolean default null, p_tempo int default 0)`

1. Recusa sessão de outro aluno, sessão encerrada e questão que não está
   em `itens`.
2. Corrige conforme o formato do item.
3. Grava em `respostas_questao`. Se já existe resposta, **não grava de
   novo** e devolve a primeira (idempotente: clique duplo e reenvio em
   rede ruim não mudam nada).
4. Devolve `{ acertou, correta, explicacao, explicacao_alternativas }`
   quando `revela_na_hora`; senão só `{ registrada: true }`.

### 5.3 `encerrar_sessao_quiz(p_sessao uuid)`

1. Conta acertos de `respostas_questao`.
2. **XP**: 30 por acerto (`XP_POR_ACERTO`), mas só para questão que o
   aluno acerta **pela primeira vez na vida**. Sem isso, decorar 20
   gabaritos e abrir sessões em sequência paga XP infinito. Questão
   repetida conta para o placar e para a revisão, não para o XP.
3. Grava XP e log direto em `gamificacao` e `logs`, como
   `registrar_xp` faz, mas **sem o teto de 500 por evento**: aqui o
   valor não é proposto pelo cliente, é contado pelo servidor. É isso
   que conserta o simulado de 90 cortado em 500.
4. Atualiza `quiz_desempenho_topicos` (015) por questão, no lugar das N
   chamadas a `registrar_desempenho_topico` que o cliente faz hoje.
5. Marca `encerrada_em` e `xp_pago`. Segunda chamada devolve o mesmo
   resumo e não paga de novo.
6. Devolve `{ acertos, total, xp, aprovado, gamificacao, gabarito }`,
   onde `gamificacao` é o estado autoritativo (o cliente substitui, não
   soma, como em `registrarXp`), `aprovado` é a regra dos 60% da missão
   e `gabarito` vem completo para a revisão no fim.

Sessão aberta há mais de 6 horas é encerrada pela próxima chamada de
`montar_sessao_quiz` do mesmo aluno (sem job agendado).

### 5.4 `reportar_questao(p_questao text, p_motivo text)`

Ver 4.7.

## 6. Cliente

### 6.1 Pacotes

- `@mentor/core/types`: `QuizQuestion` ganha `alternativas` de 2 a 5,
  `correta` opcional (vem só depois da resposta), `textoBase`,
  `imagens`, `habilidade`, `origem`. O validador da IA passa a aceitar 4
  ou 5.
- `@mentor/core/validarQuestao`: validação usada pelo importador e pelos
  testes.
- `@mentor/core/sessaoQuiz`: a escolha entre banco e IA
  (`origemDaRodada`) e a junção quando o banco devolve menos que o
  pedido. Lógica pura, com teste.
- `@mentor/api/QuestoesRepository`: `montarSessao`, `responder`,
  `encerrar`, `reportar`. `getSupabase()` nulo devolve `null`, e quem
  chama cai no fluxo antigo.

### 6.2 Telas

- **Web `QuizPage`** e **app `useRodadaQuiz`**:
  - no toque, chamam `responder` e só então pintam certo ou errado;
  - mostram texto-base e imagem;
  - mostram A a E;
  - na rodada do banco, deixam de chamar `addXP`, `addLog` e
    `registrarDesempenhoTopico`, e usam o retorno de `encerrar`;
  - mostram a fonte ("ENEM 2022") e o botão "Reportar questão".
- **Feedback no toque**: a resposta depende da rede. Mostrar "corrigindo"
  só depois de 300 ms, para não piscar em rede boa; com falha, oferecer
  tentar de novo. A resposta já fica gravada pela idempotência.
- **Missão da árvore**: passa a usar `montar_sessao_quiz` com o formato
  da espécie, e a conclusão da tarefa usa o `aprovado` do servidor.
- **Telemetria de fadiga**: continua no buffer do cliente
  (`registrarResposta`), agora com `questionId` estável. Unificar com
  `respostas_questao` fica para a fase 2: o modelo de fadiga lê o buffer
  na hora e mexer nele aqui aumenta o risco sem ganho.
- **Revisão espaçada** (`agendarRevisao`, SM-2): sem mudança.

### 6.3 Quando o banco não serve

| Situação | O que acontece |
| --- | --- |
| Banco devolve menos que o pedido | Completa com a IA, como hoje. As questões da IA aparecem com o selo "questão gerada por IA" |
| Banco vazio ou RPC falha | Fluxo atual inteiro (IA) |
| Sem rede | Banco embutido, como hoje |

Rodada mista (banco e IA) paga XP em duas partes: a do banco pelo
`encerrar`, a da IA pelo caminho de hoje.

O banco embutido (`quizBank.ts`) troca as 36 questões por cerca de 60
questões do ENEM já revisadas, exportadas do banco no build por um
script. Questões pequenas, sem imagem, 6 por matéria. O gabarito delas
fica no bundle: é aceitável, porque é a prova pública e o caminho offline
continua com o teto de 500 de `registrar_xp`.

## 7. Testes

**Migrations** (`supabase/__tests__/migracoes.test.mjs`, PGlite):

- aluno não lê `questoes_gabarito` nem por `select` direto;
- `questoes` com status diferente de `publicada` não aparece;
- `montar_sessao_quiz` não devolve `correta` nem `explicacao` em nenhum formato;
- `responder_questao` recusa questão fora da sessão e sessão de outro aluno;
- segunda resposta não muda a primeira;
- `encerrar_sessao_quiz` paga uma vez só;
- acerto repetido da mesma questão não paga XP;
- simulado com 60 acertos paga 1.800 XP (sem o corte de 500);
- não aluno (responsável, professor) não monta sessão;
- responsável não lê `respostas_questao` do filho;
- 3 denúncias de pessoas diferentes tiram a questão de circulação; 3 da mesma pessoa não.

**Core**: `validarQuestao`, tercil de dificuldade, junção banco e IA,
formatos da missão.

**Importador**: CSV e JSON de exemplo em `tools/importar-enem/__fixtures__`,
sem acesso à rede.

**Telas**: 5 alternativas renderizam no web e no app; atalhos 1 a 5 e A
a E; imagem tem `alt`.

Depois da migration: `npm run gen:types` e `check:types`.

## 8. Implantação

A ordem não quebra nada, porque o cliente novo cai no fluxo antigo se o
banco estiver vazio:

1. Rodar a migration 034 no staging, depois em produção. O app atual
   não toca as tabelas novas.
2. Importar e revisar a primeira carga no staging.
3. Publicar o cliente.
4. Importar em produção.

Entregas (cada uma é um PR que passa no CI sozinho):

1. **034 + testes + tipos.** Schema, RLS, as quatro funções, com 20
   questões de exemplo só no teste.
2. **Importador** e a primeira carga (últimos 5 anos).
3. **Cliente web.**
4. **Cliente app** e missão da árvore.
5. **Banco embutido** novo e changelog no CLAUDE.md.

### Como saber se funcionou

- Porcentagem das rodadas servidas pelo banco (meta acima de 90% depois
  da carga).
- Denúncias de gabarito errado por mil respostas.
- Rodadas abandonadas antes do fim, comparando banco e IA.
- Tempo médio de `responder_questao` (meta abaixo de 300 ms no p95).

## 9. Regra de escrita

A regra do travessão vale para o texto que **nós** escrevemos:
explicação, explicação por alternativa, rótulos e o selo da fonte. O
validador do importador barra travessão e meia-risca nesses campos.

O texto da prova é citação e **não deve ser alterado**: mudar a
pontuação de um texto-base do ENEM é adulterar a fonte. Isso é uma
exceção à regra e precisa da confirmação do dono (seção 10, decisão 1).
O `regraPontuacao.test.ts` olha só o código-fonte, então não muda.

## 10. Decisões em aberto (do dono)

1. **Texto da prova com travessão** fica como no original? Recomendação:
   sim, é citação.
2. **Simulado revela o gabarito na hora** ou só no fim? Recomendação: só
   no fim, como na prova. O quiz comum continua revelando na hora.
3. **Quiz pela IA continua pagando XP?** Recomendação: sim nesta fase,
   pelo caminho atual. A fase 2 decide se treino com IA vira "sem XP".
4. **Questão repetida não paga XP.** Confirmar: muda a sensação de quem
   refaz o mesmo tópico.
5. **Jurídico** sobre os textos-base de terceiros antes do lançamento.
6. **Espanhol**: importar as questões de espanhol (o app só tem Inglês
   em `MATERIAS_QUIZ`) ou deixar para depois? Recomendação: importar,
   sem mostrar até haver a matéria.
