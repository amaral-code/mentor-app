-- =====================================================================
-- 034 · Banco de questões do ENEM (versão inicial)
--
-- Rodar no SQL Editor do Supabase. Pode rodar mais de uma vez: tudo é
-- "if not exists" ou "create or replace".
--
-- O que muda para o aluno: o quiz passa a sortear questões reais do
-- ENEM, sem repetir a mesma em sequência, e o gabarito só sai do
-- servidor DEPOIS que ele responde.
--
-- Por que o gabarito mora numa tabela separada: o Supabase (PostgREST)
-- não esconde coluna por RLS. Com o gabarito dentro de `questoes`, um
-- select('*') no console entregaria a resposta certa.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Questões (o que o aluno pode ler)
-- ---------------------------------------------------------------------
create table if not exists public.questoes (
  id           text primary key,              -- estável: enem-2023-136, enem-2023-1-ingles
  origem       text not null default 'enem'
               check (origem in ('enem', 'autoral', 'ia_revisada')),
  ano          smallint,
  numero       smallint,
  fonte        text not null,                 -- "ENEM 2023, questão 136"
  area         text not null
               check (area in ('linguagens', 'humanas', 'natureza', 'matematica')),
  materia      text not null,                 -- mesmo nome de MATERIAS_QUIZ
  topico       text,                          -- mesmo nome de TOPICOS_POR_MATERIA
  lingua       text check (lingua in ('ingles', 'espanhol')),
  texto_base   text,                          -- markdown (pode ter imagem)
  enunciado    text not null,
  -- [{ "texto": "...", "imagem": "https://..." | null }], de 2 a 5
  alternativas jsonb not null
               check (jsonb_typeof(alternativas) = 'array'
                      and jsonb_array_length(alternativas) between 2 and 5),
  tem_imagem   boolean not null default false,
  dificuldade  text not null default 'media'
               check (dificuldade in ('facil', 'media', 'dificil')),
  -- Só 'publicada' chega ao aluno. 'rascunho' = precisa de revisão
  -- (imagem quebrada, sem gabarito, matéria não classificada).
  status       text not null default 'rascunho'
               check (status in ('rascunho', 'publicada', 'em_revisao', 'retirada')),
  criado_em    timestamptz not null default now()
);

create index if not exists questoes_materia_idx on public.questoes (materia, status);
create index if not exists questoes_topico_idx  on public.questoes (materia, topico);

alter table public.questoes enable row level security;

drop policy if exists questoes_leitura on public.questoes;
create policy questoes_leitura on public.questoes
  for select to authenticated
  using (status = 'publicada');
-- Sem policy de escrita: a carga é pelo script, com a chave de serviço.

-- ---------------------------------------------------------------------
-- 2. Gabarito (o que o aluno NÃO pode ler)
--    RLS ligada e nenhuma policy: só as funções abaixo enxergam.
-- ---------------------------------------------------------------------
create table if not exists public.questoes_gabarito (
  questao_id  text primary key references public.questoes(id) on delete cascade,
  correta     smallint not null check (correta between 0 and 4),
  explicacao  text
);

alter table public.questoes_gabarito enable row level security;
revoke all on public.questoes_gabarito from anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Respostas
--    Guarda a ALTERNATIVA marcada, e não só o acerto: é ela que mostra
--    qual confusão o aluno faz (base da personalização da fase 2).
--    Só o próprio aluno lê. Responsável e escola continuam só com
--    agregado, como em telemetria_estudo.
-- ---------------------------------------------------------------------
create table if not exists public.respostas_questao (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references public.perfis(id) on delete cascade,
  questao_id      text not null references public.questoes(id) on delete cascade,
  alternativa     smallint not null,
  acertou         boolean not null,
  tempo_segundos  integer not null default 0 check (tempo_segundos between 0 and 900),
  criado_em       timestamptz not null default now()
);

create index if not exists respostas_questao_user_idx
  on public.respostas_questao (user_id, questao_id, criado_em desc);
create index if not exists respostas_questao_questao_idx
  on public.respostas_questao (questao_id);

alter table public.respostas_questao enable row level security;

drop policy if exists respostas_questao_leitura on public.respostas_questao;
create policy respostas_questao_leitura on public.respostas_questao
  for select to authenticated
  using (user_id = (select auth.uid()));
-- Sem policy de escrita: resposta só entra por responder_questao().
revoke insert, update, delete on public.respostas_questao from anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. sortear_questoes: escolhe as questões da rodada, SEM gabarito
--
-- Ordem de prioridade, por aluno:
--   1. nunca respondidas (sorteadas entre si);
--   2. erradas, a mais antiga primeiro, só depois de 1 dia;
--   3. acertadas, a mais antiga primeiro, só depois de 30 dias.
-- Assim a mesma questão nunca volta em sequência: uma acertada some
-- por um mês, e uma errada volta no dia seguinte, que é quando rever
-- ajuda a aprender.
--
-- p_com_imagem: questões com figura só saem quando a tela souber
-- desenhar imagem. Até lá, o padrão é false.
-- ---------------------------------------------------------------------
create or replace function public.sortear_questoes(
  p_materia    text,
  p_quantidade integer default 10,
  p_topico     text default null,
  p_com_imagem boolean default false
)
returns table (
  id          text,
  ano         smallint,
  fonte       text,
  materia     text,
  topico      text,
  texto_base  text,
  enunciado   text,
  alternativas jsonb,
  tem_imagem  boolean,
  dificuldade text
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'nao autenticado';
  end if;

  return query
  with ultima as (
    select distinct on (r.questao_id) r.questao_id, r.criado_em, r.acertou
      from public.respostas_questao r
     where r.user_id = v_user
     order by r.questao_id, r.criado_em desc
  )
  select q.id, q.ano, q.fonte, q.materia, q.topico, q.texto_base,
         q.enunciado, q.alternativas, q.tem_imagem, q.dificuldade
    from public.questoes q
    left join ultima u on u.questao_id = q.id
   where q.status = 'publicada'
     and q.materia = p_materia
     and (p_topico is null or q.topico = p_topico)
     and (p_com_imagem or not q.tem_imagem)
     and (
          u.questao_id is null
       or (not u.acertou and u.criado_em < now() - interval '1 day')
       or (u.acertou     and u.criado_em < now() - interval '30 days')
     )
   order by case when u.questao_id is null then 0
                 when not u.acertou       then 1
                 else 2 end,
            u.criado_em asc nulls first,
            random()
   limit least(greatest(coalesce(p_quantidade, 10), 1), 90);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. responder_questao: corrige no servidor e só então revela
--
-- Clique duplo ou reenvio em rede ruim: se o aluno já respondeu esta
-- questão no último minuto, devolve a resposta gravada em vez de gravar
-- de novo (e a alternativa da primeira vez é a que vale).
-- ---------------------------------------------------------------------
create or replace function public.responder_questao(
  p_questao     text,
  p_alternativa integer,
  p_tempo       integer default 0
)
returns table (acertou boolean, correta smallint, explicacao text)
language plpgsql security definer set search_path = public as $$
declare
  v_user    uuid := (select auth.uid());
  v_total   integer;
  v_gab     public.questoes_gabarito;
  v_recente public.respostas_questao;
begin
  if v_user is null then
    raise exception 'nao autenticado';
  end if;

  select jsonb_array_length(q.alternativas) into v_total
    from public.questoes q
   where q.id = p_questao and q.status = 'publicada';
  if v_total is null then
    raise exception 'questao inexistente';
  end if;
  if p_alternativa is null or p_alternativa < 0 or p_alternativa >= v_total then
    raise exception 'alternativa invalida';
  end if;

  select * into v_gab from public.questoes_gabarito g where g.questao_id = p_questao;
  if not found then
    raise exception 'questao sem gabarito';
  end if;

  select * into v_recente
    from public.respostas_questao r
   where r.user_id = v_user and r.questao_id = p_questao
     and r.criado_em > now() - interval '1 minute'
   order by r.criado_em desc
   limit 1;

  if not found then
    insert into public.respostas_questao (user_id, questao_id, alternativa, acertou, tempo_segundos)
    values (v_user, p_questao, p_alternativa, p_alternativa = v_gab.correta,
            least(greatest(coalesce(p_tempo, 0), 0), 900))
    returning * into v_recente;
  end if;

  return query select v_recente.acertou, v_gab.correta, v_gab.explicacao;
end;
$$;

revoke all on function public.sortear_questoes(text, integer, text, boolean) from public, anon;
revoke all on function public.responder_questao(text, integer, integer) from public, anon;
grant execute on function public.sortear_questoes(text, integer, text, boolean) to authenticated;
grant execute on function public.responder_questao(text, integer, integer) to authenticated;
