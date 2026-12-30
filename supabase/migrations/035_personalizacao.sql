-- =====================================================================
-- 035 · Personalização: mapa do que o aluno sabe, sorteio guiado por
-- ele, perfil de aprendizagem e grupo de comparação.
--
-- Proposta aprovada pelo dono em 2026-12-30 (doc "Machine learning no
-- Midnight Mentor"). Rodar depois da 034.
--
-- O QUE ENTRA
--   1. questoes.dificuldade_elo: dificuldade real, medida pelas respostas.
--   2. proficiencia_materia e dominio_topico: o que cada aluno sabe.
--      Atualizados DENTRO de responder_questao: o cliente nunca grava.
--   3. sortear_questoes passa a misturar tópicos fracos, revisão e novas,
--      na faixa de acerto esperado de 60% a 80%. Só depois de 10
--      respostas na matéria; antes disso, o sorteio é o da 034.
--   4. avaliacoes_mentor (botões útil / não útil) e
--      preferencias_personalizacao (o aluno desliga quando quiser).
--   5. experimentos: 10% dos alunos, sorteados por hash do id, ficam sem
--      personalização por 28 dias a partir da aplicação desta migration.
--      Sem esse grupo não dá para separar o efeito da personalização do
--      "a prova chegou e todo mundo estudou mais".
--
-- As fórmulas (_prob_acerto, _fator_k, _dominio_apos) são espelho de
-- @mentor/core/dominio. O teste de migração prova que os dois lados dão o
-- mesmo número; mude os dois juntos.
--
-- O QUE NÃO ENTRA (de propósito): texto de conversa, caderno, humor e
-- índice de cansaço. A personalização usa só dado de estudo.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Dificuldade medida de cada questão
-- ---------------------------------------------------------------------
alter table public.questoes
  add column if not exists dificuldade_elo double precision not null default 0,
  add column if not exists respostas_elo   integer          not null default 0;

update public.questoes
   set dificuldade_elo = case dificuldade when 'facil' then -1 when 'dificil' then 1 else 0 end
 where respostas_elo = 0;

-- O update acima só alcança o que já existe. Questão importada depois
-- nasceria "média" qualquer que fosse o rótulo: o gatilho cobre a
-- inserção, enquanto ninguém respondeu.
create or replace function public.questoes_dificuldade_inicial()
returns trigger language plpgsql as $$
begin
  if new.respostas_elo = 0 then
    new.dificuldade_elo := case new.dificuldade when 'facil' then -1 when 'dificil' then 1 else 0 end;
  end if;
  return new;
end;
$$;

drop trigger if exists questoes_dificuldade_inicial on public.questoes;
create trigger questoes_dificuldade_inicial
  before insert on public.questoes
  for each row execute function public.questoes_dificuldade_inicial();

-- Para medir depois (seção "Como saber se funcionou" da proposta): o
-- acerto esperado e o domínio do tópico NO MOMENTO da resposta. Sem eles
-- não dá para dizer, semanas depois, se a questão estava na faixa certa
-- nem se o aluno melhorou no que ia mal.
alter table public.respostas_questao
  add column if not exists acerto_esperado double precision,
  add column if not exists dominio_antes   double precision;

-- ---------------------------------------------------------------------
-- 2. O que o aluno sabe
-- ---------------------------------------------------------------------
create table if not exists public.proficiencia_materia (
  user_id       uuid not null references public.perfis(id) on delete cascade,
  materia       text not null,
  theta         double precision not null default 0 check (theta between -4 and 4),
  respostas     integer not null default 0 check (respostas >= 0),
  atualizado_em timestamptz not null default now(),
  primary key (user_id, materia)
);

create table if not exists public.dominio_topico (
  user_id       uuid not null references public.perfis(id) on delete cascade,
  materia       text not null,
  topico        text not null,
  p_dominio     double precision not null default 0.25 check (p_dominio between 0 and 1),
  respostas     integer not null default 0 check (respostas >= 0),
  acertos       integer not null default 0 check (acertos >= 0),
  atualizado_em timestamptz not null default now(),
  primary key (user_id, materia, topico)
);

-- ---------------------------------------------------------------------
-- 3. Jeito de falar e controle do aluno
-- ---------------------------------------------------------------------
create table if not exists public.avaliacoes_mentor (
  user_id     uuid not null references public.perfis(id) on delete cascade,
  mensagem_id text not null check (char_length(mensagem_id) between 1 and 80),
  util        boolean not null,
  formato     text not null check (formato in ('curta', 'media', 'passo_a_passo')),
  criado_em   timestamptz not null default now(),
  primary key (user_id, mensagem_id)
);

create table if not exists public.preferencias_personalizacao (
  user_id       uuid primary key references public.perfis(id) on delete cascade,
  ligada        boolean not null default true,
  atualizado_em timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 4. Grupo de comparação
-- ---------------------------------------------------------------------
create table if not exists public.experimentos (
  nome       text primary key,
  percentual smallint not null check (percentual between 0 and 50),
  inicio     timestamptz not null,
  fim        timestamptz not null check (fim > inicio)
);

-- on conflict: rodar a migration de novo não reinicia as 4 semanas.
insert into public.experimentos (nome, percentual, inicio, fim)
values ('personalizacao', 10, now(), now() + interval '28 days')
on conflict (nome) do nothing;

-- ---------------------------------------------------------------------
-- RLS: o aluno lê só o que é dele; ninguém escreve direto
-- ---------------------------------------------------------------------
alter table public.proficiencia_materia        enable row level security;
alter table public.dominio_topico              enable row level security;
alter table public.avaliacoes_mentor           enable row level security;
alter table public.preferencias_personalizacao enable row level security;
alter table public.experimentos                enable row level security;

drop policy if exists proficiencia_leitura on public.proficiencia_materia;
create policy proficiencia_leitura on public.proficiencia_materia
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists dominio_leitura on public.dominio_topico;
create policy dominio_leitura on public.dominio_topico
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists avaliacoes_mentor_leitura on public.avaliacoes_mentor;
create policy avaliacoes_mentor_leitura on public.avaliacoes_mentor
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists preferencias_personalizacao_leitura on public.preferencias_personalizacao;
create policy preferencias_personalizacao_leitura on public.preferencias_personalizacao
  for select to authenticated using (user_id = (select auth.uid()));

-- experimentos: RLS sem policy. Só as funções abaixo leem.
revoke insert, update, delete on public.proficiencia_materia, public.dominio_topico,
  public.avaliacoes_mentor, public.preferencias_personalizacao from anon, authenticated;
revoke all on public.experimentos from anon, authenticated;

-- ---------------------------------------------------------------------
-- Fórmulas (espelho de @mentor/core/dominio)
-- ---------------------------------------------------------------------
create or replace function public._prob_acerto(p_theta double precision, p_d double precision)
returns double precision language sql immutable as $$
  select 1.0::double precision / (1.0 + exp(-(p_theta - p_d)));
$$;

create or replace function public._fator_k(p_n integer)
returns double precision language sql immutable as $$
  select 0.4::double precision / (1.0 + 0.05 * greatest(p_n, 0));
$$;

create or replace function public._dominio_apos(
  p double precision, p_acertou boolean, p_esperado double precision, p_tempo integer
)
returns double precision language plpgsql immutable as $$
declare
  v_chute    double precision;
  v_deslize  double precision;
  v_post     double precision;
begin
  v_chute := least(greatest(0.2 + 0.3 * (p_esperado - 0.5), 0.1), 0.35);
  if p_tempo > 0 and p_tempo < 8 then
    v_chute := greatest(v_chute, 0.5);
  end if;
  v_deslize := least(greatest(0.1 + 0.2 * (0.5 - p_esperado), 0.05), 0.25);
  if p_acertou then
    v_post := p * (1 - v_deslize) / (p * (1 - v_deslize) + (1 - p) * v_chute);
  else
    v_post := p * v_deslize / (p * v_deslize + (1 - p) * (1 - v_chute));
  end if;
  return least(greatest(v_post + (1 - v_post) * 0.08, 0.01), 0.99);
end;
$$;

-- ---------------------------------------------------------------------
-- Grupo e chave geral
--
-- hashtext do id: estável (o aluno não troca de grupo a cada login) e
-- sem tabela de sorteio para manter. ::bigint antes do abs porque
-- abs(-2147483648) estoura int.
-- ---------------------------------------------------------------------
create or replace function public._grupo_personalizacao(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select case when exists (
           select 1 from public.experimentos e
            where e.nome = 'personalizacao'
              and now() between e.inicio and e.fim
              and mod(abs(hashtext(p_user::text || ':personalizacao')::bigint), 100) < e.percentual
         ) then 'comparacao' else 'personalizado' end;
$$;

create or replace function public._personalizacao_ativa(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select pp.ligada from public.preferencias_personalizacao pp where pp.user_id = p_user), true)
     and public._grupo_personalizacao(p_user) = 'personalizado';
$$;

-- ---------------------------------------------------------------------
-- Atualiza o mapa depois de uma resposta. Chamada só por responder_questao.
-- O mapa é gravado também para quem está no grupo de comparação ou
-- desligou: é o que permite comparar os grupos depois.
-- ---------------------------------------------------------------------
create or replace function public._registrar_aprendizado(
  p_user uuid, p_questao text, p_acertou boolean, p_tempo integer, p_resposta bigint
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_materia text;
  v_topico  text;
  v_d       double precision;
  v_nq      integer;
  v_theta   double precision;
  v_n       integer;
  v_dom     double precision;
  v_esp     double precision;
  v_r       double precision := case when p_acertou then 1 else 0 end;
begin
  select q.materia, q.topico, q.dificuldade_elo, q.respostas_elo
    into v_materia, v_topico, v_d, v_nq
    from public.questoes q where q.id = p_questao
     for update;
  if v_materia is null then
    return;
  end if;

  select pm.theta, pm.respostas into v_theta, v_n
    from public.proficiencia_materia pm
   where pm.user_id = p_user and pm.materia = v_materia
     for update;
  v_theta := coalesce(v_theta, 0);
  v_n     := coalesce(v_n, 0);
  v_esp   := public._prob_acerto(v_theta, v_d);

  insert into public.proficiencia_materia as pm (user_id, materia, theta, respostas, atualizado_em)
  values (p_user, v_materia, least(greatest(v_theta + public._fator_k(v_n) * (v_r - v_esp), -4), 4), v_n + 1, now())
  on conflict (user_id, materia) do update
     set theta = excluded.theta, respostas = excluded.respostas, atualizado_em = now();

  update public.questoes q
     set dificuldade_elo = least(greatest(v_d - public._fator_k(v_nq) * (v_r - v_esp), -4), 4),
         respostas_elo   = v_nq + 1
   where q.id = p_questao;

  -- Questão sem tópico conta só para a matéria (185 ficaram sem tópico).
  if coalesce(v_topico, '') <> '' then
    select dt.p_dominio into v_dom
      from public.dominio_topico dt
     where dt.user_id = p_user and dt.materia = v_materia and dt.topico = v_topico
       for update;
    v_dom := coalesce(v_dom, 0.25);

    insert into public.dominio_topico as dt (user_id, materia, topico, p_dominio, respostas, acertos, atualizado_em)
    values (p_user, v_materia, v_topico, public._dominio_apos(v_dom, p_acertou, v_esp, p_tempo), 1,
            case when p_acertou then 1 else 0 end, now())
    on conflict (user_id, materia, topico) do update
       set p_dominio = excluded.p_dominio,
           respostas = dt.respostas + 1,
           acertos   = dt.acertos + excluded.acertos,
           atualizado_em = now();
  end if;

  update public.respostas_questao r
     set acerto_esperado = v_esp, dominio_antes = v_dom
   where r.id = p_resposta;
end;
$$;

-- ---------------------------------------------------------------------
-- responder_questao: igual à 034, mais o mapa. O reenvio do mesmo toque
-- em 1 minuto continua devolvendo a resposta gravada e NÃO conta duas
-- vezes no mapa.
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

    perform public._registrar_aprendizado(v_user, p_questao, v_recente.acertou, v_recente.tempo_segundos, v_recente.id);
  end if;

  return query select v_recente.acertou, v_gab.correta, v_gab.explicacao;
end;
$$;

-- ---------------------------------------------------------------------
-- sortear_questoes: mesma elegibilidade da 034 (nunca vista; errada há
-- mais de 1 dia; certa há mais de 30), outra ORDEM quando personaliza.
--
-- Três grupos, intercalados na proporção 50% / 30% / 20%:
--   fraco:   nunca vista, de tópico com 3+ respostas e domínio < 0,6;
--   revisao: já respondida e liberada pelo tempo;
--   novo:    o resto.
-- Dentro de cada grupo, primeiro a questão com acerto esperado mais
-- perto de 70%. A posição dividida pelo peso intercala os grupos e,
-- quando um acaba, os outros completam sozinhos: o aluno nunca fica
-- só no que vai mal.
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
  v_user        uuid := (select auth.uid());
  v_theta       double precision;
  v_respostas   integer;
  v_personaliza boolean;
begin
  if v_user is null then
    raise exception 'nao autenticado';
  end if;

  select pm.theta, pm.respostas into v_theta, v_respostas
    from public.proficiencia_materia pm
   where pm.user_id = v_user and pm.materia = p_materia;
  v_theta := coalesce(v_theta, 0);
  v_personaliza := coalesce(v_respostas, 0) >= 10 and public._personalizacao_ativa(v_user);

  return query
  with ultima as (
    select distinct on (r.questao_id) r.questao_id, r.criado_em, r.acertou
      from public.respostas_questao r
     where r.user_id = v_user
     order by r.questao_id, r.criado_em desc
  ),
  elegiveis as (
    select q.id as qid, q.ano as qano, q.fonte as qfonte, q.materia as qmateria, q.topico as qtopico,
           q.texto_base as qtexto, q.enunciado as qenunciado, q.alternativas as qalternativas,
           q.tem_imagem as qimagem, q.dificuldade as qdificuldade,
           u.questao_id as visto, u.acertou as acertou_antes, u.criado_em as quando,
           case
             when u.questao_id is not null then 'revisao'
             when coalesce(dt.respostas, 0) >= 3 and dt.p_dominio < 0.6 then 'fraco'
             else 'novo'
           end as grupo,
           abs(public._prob_acerto(v_theta, q.dificuldade_elo) - 0.7) as distancia,
           random() as sorte
      from public.questoes q
      left join ultima u on u.questao_id = q.id
      left join public.dominio_topico dt
             on dt.user_id = v_user and dt.materia = q.materia and dt.topico = q.topico
     where q.status = 'publicada'
       and q.materia = p_materia
       and (p_topico is null or q.topico = p_topico)
       and (p_com_imagem or not q.tem_imagem)
       and (
            u.questao_id is null
         or (not u.acertou and u.criado_em < now() - interval '1 day')
         or (u.acertou     and u.criado_em < now() - interval '30 days')
       )
  ),
  ordenadas as (
    select e.*,
           row_number() over (partition by e.grupo order by e.distancia + e.sorte * 0.15, e.quando asc nulls first) as pos
      from elegiveis e
  )
  select o.qid, o.qano, o.qfonte, o.qmateria, o.qtopico, o.qtexto, o.qenunciado,
         o.qalternativas, o.qimagem, o.qdificuldade
    from ordenadas o
   order by case when v_personaliza
                 then o.pos::double precision / case o.grupo when 'fraco' then 0.5 when 'revisao' then 0.3 else 0.2 end
                 else 0 end,
            case when v_personaliza then 0
                 when o.visto is null then 0
                 when not o.acertou_antes then 1
                 else 2 end,
            o.quando asc nulls first,
            o.sorte
   limit least(greatest(coalesce(p_quantidade, 10), 1), 90);
end;
$$;

-- ---------------------------------------------------------------------
-- O que a tela "O que o Mentor sabe sobre mim" e o perfil precisam, numa
-- chamada. Só do próprio aluno. Telemetria limitada às 400 mais recentes:
-- é o bastante para horário e duração de sessão.
-- ---------------------------------------------------------------------
create or replace function public.minha_personalizacao()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'nao autenticado';
  end if;

  return jsonb_build_object(
    'ligada', coalesce((select pp.ligada from public.preferencias_personalizacao pp where pp.user_id = v_user), true),
    'grupo', public._grupo_personalizacao(v_user),
    'comparacao_ate', (select e.fim from public.experimentos e where e.nome = 'personalizacao'),
    'curso', (select p.curso_desejado from public.perfis p where p.id = v_user),
    'data_prova', (select p.data_prova from public.perfis p where p.id = v_user),
    'dominio', coalesce((
      select jsonb_agg(jsonb_build_object('materia', dt.materia, 'topico', dt.topico, 'p', dt.p_dominio,
                                          'respostas', dt.respostas, 'acertos', dt.acertos))
        from public.dominio_topico dt where dt.user_id = v_user), '[]'::jsonb),
    'proficiencia', coalesce((
      select jsonb_agg(jsonb_build_object('materia', pm.materia, 'theta', pm.theta, 'respostas', pm.respostas))
        from public.proficiencia_materia pm where pm.user_id = v_user), '[]'::jsonb),
    'votos', coalesce((
      select jsonb_agg(jsonb_build_object('formato', a.formato, 'util', a.util))
        from public.avaliacoes_mentor a where a.user_id = v_user), '[]'::jsonb),
    'estudo', coalesce((
      select jsonb_agg(jsonb_build_object('hora', t.hora_local, 'em', extract(epoch from t.criado_em),
                                          'segundos', t.tempo_gasto_segundos))
        from (select te.hora_local, te.criado_em, te.tempo_gasto_segundos
                from public.telemetria_estudo te
               where te.user_id = v_user
               order by te.criado_em desc
               limit 400) t), '[]'::jsonb)
  );
end;
$$;

-- Botão útil / não útil. Votar de novo na mesma mensagem troca o voto.
-- Guarda só os 200 mais recentes: gosto muda, e o perfil olha o presente.
create or replace function public.avaliar_resposta_mentor(p_mensagem text, p_util boolean, p_formato text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'nao autenticado';
  end if;
  if p_util is null or p_formato is null or p_formato not in ('curta', 'media', 'passo_a_passo') then
    raise exception 'avaliacao invalida';
  end if;
  if p_mensagem is null or char_length(p_mensagem) not between 1 and 80 then
    raise exception 'mensagem invalida';
  end if;

  insert into public.avaliacoes_mentor (user_id, mensagem_id, util, formato)
  values (v_user, p_mensagem, p_util, p_formato)
  on conflict (user_id, mensagem_id) do update
     set util = excluded.util, formato = excluded.formato, criado_em = now();

  delete from public.avaliacoes_mentor a
   where a.user_id = v_user
     and a.mensagem_id in (
       select a2.mensagem_id from public.avaliacoes_mentor a2
        where a2.user_id = v_user
        order by a2.criado_em desc
        offset 200);
end;
$$;

create or replace function public.definir_personalizacao(p_ligada boolean)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'nao autenticado';
  end if;
  insert into public.preferencias_personalizacao (user_id, ligada, atualizado_em)
  values (v_user, coalesce(p_ligada, true), now())
  on conflict (user_id) do update set ligada = excluded.ligada, atualizado_em = now();
  return coalesce(p_ligada, true);
end;
$$;

-- "Apagar o que o Mentor sabe": votos e mapa. As respostas do quiz ficam
-- (são o histórico do aluno e sustentam o não repetir questão); o mapa
-- recomeça do zero a partir da próxima resposta.
create or replace function public.apagar_meu_perfil_aprendizagem()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'nao autenticado';
  end if;
  delete from public.avaliacoes_mentor    a  where a.user_id  = v_user;
  delete from public.dominio_topico       dt where dt.user_id = v_user;
  delete from public.proficiencia_materia pm where pm.user_id = v_user;
end;
$$;

-- ---------------------------------------------------------------------
-- Permissões. O Supabase dá EXECUTE a anon e authenticated em toda
-- função nova do schema public: as internas precisam do revoke explícito.
-- ---------------------------------------------------------------------
revoke all on function public._grupo_personalizacao(uuid) from public, anon, authenticated;
revoke all on function public._personalizacao_ativa(uuid) from public, anon, authenticated;
revoke all on function public._registrar_aprendizado(uuid, text, boolean, integer, bigint) from public, anon, authenticated;

revoke all on function public.sortear_questoes(text, integer, text, boolean) from public, anon;
revoke all on function public.responder_questao(text, integer, integer) from public, anon;
revoke all on function public.minha_personalizacao() from public, anon;
revoke all on function public.avaliar_resposta_mentor(text, boolean, text) from public, anon;
revoke all on function public.definir_personalizacao(boolean) from public, anon;
revoke all on function public.apagar_meu_perfil_aprendizagem() from public, anon;

grant execute on function public.sortear_questoes(text, integer, text, boolean) to authenticated;
grant execute on function public.responder_questao(text, integer, integer) to authenticated;
grant execute on function public.minha_personalizacao() to authenticated;
grant execute on function public.avaliar_resposta_mentor(text, boolean, text) to authenticated;
grant execute on function public.definir_personalizacao(boolean) to authenticated;
grant execute on function public.apagar_meu_perfil_aprendizagem() to authenticated;
