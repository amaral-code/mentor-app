-- =====================================================================
-- RESULTADO DA PERSONALIZAÇÃO (035): grupo personalizado x comparação
-- =====================================================================
-- Rode no SQL Editor do Supabase depois das 4 semanas do experimento.
-- Só lê. Uma linha por grupo, com as quatro medidas da proposta:
--
--   acerto_topicos_fracos  acerto nas questões de tópicos em que o aluno
--                          ia mal (domínio < 0,6 com 3+ respostas antes)
--   na_faixa_certa         parte das respostas com acerto esperado entre
--                          60% e 80% (o sorteio acertou a dificuldade?)
--   voltaram_em_7_dias     de quem estudou na 1ª semana, quantos voltaram
--                          na semana seguinte
--   respostas_uteis        votos "útil" sobre o total de votos no Mentor
--
-- O grupo de cada aluno é recalculado pela MESMA conta de
-- _grupo_personalizacao (hash do id), sem depender da janela, então a
-- consulta vale mesmo depois de as 4 semanas acabarem.
--
-- Leitura honesta: com poucos alunos por grupo, diferença pequena é
-- ruído. Olhe a coluna alunos antes de tirar conclusão.
-- =====================================================================

with exp as (
  select inicio, fim, percentual from public.experimentos where nome = 'personalizacao'
),
grupo as (
  select p.id as user_id,
         case when mod(abs(hashtext(p.id::text || ':personalizacao')::bigint), 100) < (select percentual from exp)
              then 'comparacao' else 'personalizado' end as grupo
    from public.perfis p
   where p.papel = 'student'
),
respostas as (
  select g.grupo, r.*
    from public.respostas_questao r
    join grupo g using (user_id)
   where r.criado_em between (select inicio from exp) and (select fim from exp)
),
atividade as (
  select g.grupo, g.user_id,
         bool_or(r.criado_em <  (select inicio from exp) + interval '7 days') as semana1,
         bool_or(r.criado_em >= (select inicio from exp) + interval '7 days'
             and r.criado_em <  (select inicio from exp) + interval '14 days') as semana2
    from grupo g
    join public.respostas_questao r using (user_id)
   where r.criado_em between (select inicio from exp) and (select fim from exp)
   group by g.grupo, g.user_id
),
votos as (
  select g.grupo, a.util
    from public.avaliacoes_mentor a
    join grupo g using (user_id)
   where a.criado_em between (select inicio from exp) and (select fim from exp)
)
select g.grupo,
       (select count(distinct user_id) from respostas r where r.grupo = g.grupo) as alunos,
       (select count(*) from respostas r where r.grupo = g.grupo) as respostas,
       round(100.0 * (select avg(case when acertou then 1 else 0 end) from respostas r
                       where r.grupo = g.grupo and r.dominio_antes < 0.6), 1) as acerto_topicos_fracos,
       round(100.0 * (select avg(case when acerto_esperado between 0.6 and 0.8 then 1 else 0 end) from respostas r
                       where r.grupo = g.grupo and r.acerto_esperado is not null), 1) as na_faixa_certa,
       round(100.0 * (select avg(case when semana2 then 1 else 0 end) from atividade a
                       where a.grupo = g.grupo and a.semana1), 1) as voltaram_em_7_dias,
       round(100.0 * (select avg(case when util then 1 else 0 end) from votos v where v.grupo = g.grupo), 1) as respostas_uteis
  from (values ('personalizado'), ('comparacao')) as g(grupo)
 order by g.grupo desc;
