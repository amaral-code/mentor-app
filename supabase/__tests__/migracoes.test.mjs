import { beforeAll, describe, expect, it } from 'vitest';
import { criarBancoComMigracoes } from '../bancoLocal.mjs';
import { atualizarElo, dominioApos, fatorK, probAcerto } from '../../packages/core/src/dominio.ts';

/**
 * As migracoes rodando num Postgres DE VERDADE (PGlite em WASM), com RLS
 * ligada e usuarios reais.
 *
 * POR QUE ISTO EXISTE
 * Teste de unidade em TypeScript nao alcanca nada do que mais importa
 * neste projeto: policy de RLS, constraint de exclusao, SECURITY DEFINER
 * e a formula de moedas que vive duplicada no banco. Na primeira
 * execucao, este arquivo pegou tres defeitos reais que passariam direto
 * no build e so apareceriam ao colar o SQL no Supabase:
 *
 *   1. uso de valor de enum recem-criado na mesma transacao;
 *   2. funcao SQL declarada antes da tabela que ela consulta;
 *   3. CASE devolvendo `text` para uma coluna de enum.
 *
 * O ambiente emula o minimo do Supabase: schema auth, auth.users,
 * auth.uid() lendo uma GUC, e os papeis anon/authenticated.
 */

let db;
let aluno;
let responsavel;
let psicologo;
let estranho;

/** Executa como usuario comum: RLS aplicada e auth.uid() = uid. */
async function comoUsuario(uid, sql, params = []) {
  await db.exec('begin');
  try {
    await db.query(`select set_config('app.uid', $1, true)`, [uid]);
    await db.exec('set local role authenticated');
    const r = await db.query(sql, params);
    await db.exec('reset role');
    await db.exec('commit');
    return r;
  } catch (e) {
    await db.exec('rollback');
    throw e;
  }
}

/**
 * Executa com auth.uid() = uid, mas com o papel do DONO das funções (sem
 * RLS nem grants). Serve para testar a fórmula de `creditar_moedas_foco`,
 * que desde a 031 só é chamada por dentro de `encerrar_sessao_foco`.
 */
async function comoDono(uid, sql, params = []) {
  await db.exec('begin');
  try {
    await db.query(`select set_config('app.uid', $1, true)`, [uid]);
    const r = await db.query(sql, params);
    await db.exec('commit');
    return r;
  } catch (e) {
    await db.exec('rollback');
    throw e;
  }
}

const linhas = async (uid, sql, params) => (await comoUsuario(uid, sql, params)).rows;
const primeira = async (uid, sql, params) => (await comoUsuario(uid, sql, params)).rows[0];

beforeAll(async () => {
  // Schema auth emulado + todas as migrations, na ordem (supabase/bancoLocal.mjs).
  // O mesmo banco gera os tipos de @mentor/api: teste e tipos nunca divergem.
  db = await criarBancoComMigracoes();

  // No Supabase o papel authenticated ja vem com grant nas tabelas do
  // schema public; aqui isso e reproduzido depois das migracoes.
  await db.exec(`
    grant select, insert, update, delete on all tables in schema public to authenticated;
    grant usage, select on all sequences in schema public to authenticated;
    grant execute on all functions in schema public to authenticated;
    revoke insert, update, delete on public.gamificacao from authenticated;
    revoke insert, update, delete on public.carteira_foco from authenticated;
    revoke all on function public.confirmar_pagamento_consulta(uuid, text, text, text) from authenticated;
    -- 027: a faixa de idade deixou de ser publica. O grant geral acima
    -- desfaria o revoke da migration; aqui ele e reaplicado, como no
    -- Supabase, onde o revoke roda depois do grant padrao.
    revoke all on function public.e_menor_de_16(uuid) from authenticated;
    -- 028: funcoes de demonstracao sao so do SQL Editor.
    revoke all on function public.e_conta_demo(uuid) from authenticated;
    revoke all on function public.mesmo_mundo(uuid, uuid) from authenticated;
    revoke all on function public.preparar_demonstracao(text, text, text, text, text) from authenticated;
    revoke all on function public.limpar_demonstracao() from authenticated;
    -- 031: a porta antiga das moedas (cliente dizia início e fim) fechou.
    revoke all on function public.creditar_moedas_foco(timestamptz, timestamptz, integer, text) from authenticated;
    -- 034: gabarito fechado e resposta só pela função.
    revoke all on public.questoes_gabarito from anon, authenticated;
    revoke insert, update, delete on public.respostas_questao from anon, authenticated;
    -- 035: o mapa só é gravado por dentro de responder_questao.
    revoke all on function public._registrar_aprendizado(uuid, text, boolean, integer, bigint) from authenticated;
    revoke all on function public._grupo_personalizacao(uuid) from authenticated;
    revoke all on function public._personalizacao_ativa(uuid) from authenticated;
    revoke all on public.experimentos from anon, authenticated;
  `);

  const criar = async (email, nome) =>
    (await db.query(
      `insert into auth.users (email, raw_user_meta_data)
       values ($1::text, jsonb_build_object('nome', $2::text)) returning id`,
      [email, nome],
    )).rows[0].id;

  aluno = await criar('aluno@test.br', 'Ana Aluna');
  responsavel = await criar('mae@test.br', 'Marta Mae');
  psicologo = await criar('psi@test.br', 'Dra. Paula');
  estranho = await criar('outro@test.br', 'Outro Aluno');

  await db.query(`update public.perfis set papel='parent' where id=$1`, [responsavel]);
  await db.query(
    `select public.registrar_psicologo('psi@test.br','CRP 06/12345','Atende adolescentes.', array['ansiedade'], 150)`,
  );
}, 120_000);

describe('vinculo por codigo (024)', () => {
  /*
   * Fixtures PROPRIAS, nao as compartilhadas.
   *
   * Estes testes criam e revogam vinculos entre aluno e responsavel. Com
   * as fixtures comuns, o vinculo ativo que eles deixam para tras fazia
   * o teste antigo de `solicitar_vinculo` (que espera nascer 'pendente')
   * falhar - um teste sabotando o outro por ordem de execucao.
   */
  let filho;
  let mae;
  let intruso;

  beforeAll(async () => {
    const criar = async (email, nome) =>
      (await db.query(
        `insert into auth.users (email, raw_user_meta_data)
         values ($1::text, jsonb_build_object('nome', $2::text)) returning id`,
        [email, nome],
      )).rows[0].id;

    filho = await criar('filho024@test.br', 'Bia Aluna');
    mae = await criar('mae024@test.br', 'Cida Mae');
    intruso = await criar('intruso024@test.br', 'Ze Intruso');
    await db.query(`update public.perfis set papel='parent' where id=$1`, [mae]);
  });

  /** Codigo do aluno, lido direto no banco (o dono le pela RLS). */
  const codigoDoAluno = async () =>
    (await db.query(`select codigo_vinculo from public.perfis where id=$1`, [filho])).rows[0].codigo_vinculo;

  it('todo perfil nasce com um codigo de 8 caracteres', async () => {
    const codigo = await codigoDoAluno();
    expect(codigo).toMatch(/^[0-9A-F]{8}$/);
  });

  it('o responsavel entra com o codigo e o vinculo nasce ATIVO', async () => {
    // Entregar o codigo JA E o consentimento: nao pede segunda aprovacao.
    const r = await comoUsuario(mae, `select * from public.vincular_por_codigo($1)`, [
      await codigoDoAluno(),
    ]);
    expect(r.rows[0].status).toBe('ativo');
    expect(r.rows[0].aluno_id).toBe(filho);
  });

  it('o aluno e notificado - vinculo silencioso seria vigilancia', async () => {
    const r = await db.query(
      `select titulo from public.notificacoes where user_id=$1 and tipo='vinculo'`,
      [filho],
    );
    expect(r.rows.length).toBeGreaterThan(0);
  });

  it('o aluno ve quem o acompanha', async () => {
    const r = await comoUsuario(filho, `select * from public.meus_responsaveis()`);
    expect(r.rows.map((x) => x.email)).toContain('mae024@test.br');
  });

  it('codigo invalido e recusado', async () => {
    await expect(
      comoUsuario(mae, `select public.vincular_por_codigo('NAOEXISTE')`),
    ).rejects.toThrow(/codigo invalido/);
  });

  /*
   * Sem esta trava, um aluno com o codigo de outro viraria "responsavel"
   * dele e leria tudo - humor, burnout, horarios de estudo.
   */
  it('quem NAO e responsavel nao usa codigo de vinculo', async () => {
    await expect(
      comoUsuario(intruso, `select public.vincular_por_codigo($1)`, [await codigoDoAluno()]),
    ).rejects.toThrow(/apenas responsaveis/);
  });

  it('o aluno revoga o vinculo', async () => {
    const v = (await comoUsuario(filho, `select id from public.meus_responsaveis()`)).rows[0].id;
    await comoUsuario(filho, `select public.revogar_vinculo($1)`, [v]);
    const r = await db.query(`select status from public.vinculos_responsavel where id=$1`, [v]);
    expect(r.rows[0].status).toBe('revogado');
  });

  /*
   * Reentrante de proposito: quem revogou por engano so digita o codigo
   * de novo, em vez de bater no unique (responsavel_id, aluno_id).
   */
  it('vincular de novo depois de revogar reativa', async () => {
    const r = await comoUsuario(mae, `select * from public.vincular_por_codigo($1)`, [
      await codigoDoAluno(),
    ]);
    expect(r.rows[0].status).toBe('ativo');
  });

  it('o responsavel tambem pode sair do vinculo', async () => {
    const v = (await comoUsuario(filho, `select id from public.meus_responsaveis()`)).rows[0].id;
    await comoUsuario(mae, `select public.revogar_vinculo($1)`, [v]);
    const r = await db.query(`select status from public.vinculos_responsavel where id=$1`, [v]);
    expect(r.rows[0].status).toBe('revogado');
  });

  it('estranho nao revoga vinculo alheio', async () => {
    await comoUsuario(mae, `select public.vincular_por_codigo($1)`, [await codigoDoAluno()]);
    const v = (await comoUsuario(filho, `select id from public.meus_responsaveis()`)).rows[0].id;
    await expect(
      comoUsuario(intruso, `select public.revogar_vinculo($1)`, [v]),
    ).rejects.toThrow(/nao encontrado/);
  });

  it('regenerar troca o codigo e invalida o antigo', async () => {
    const antigo = await codigoDoAluno();
    const novo = (await comoUsuario(filho, `select public.regenerar_codigo_vinculo() as c`)).rows[0].c;
    expect(novo).not.toBe(antigo);
    expect(novo).toMatch(/^[0-9A-F]{8}$/);
    await expect(
      comoUsuario(mae, `select public.vincular_por_codigo($1)`, [antigo]),
    ).rejects.toThrow(/codigo invalido/);
  });

  /*
   * Regra de consentimento (LGPD art. 14): o aluno autoriza, mas menor
   * de 16 exige o responsavel. Sem data de nascimento devolve TRUE - o
   * erro seguro e exigir responsavel de quem ja podia consentir, nunca
   * liberar dado de saude mental de um menor sem base legal.
   */
  describe('e_menor_de_16', () => {
    it('sem data de nascimento trata como MENOR', async () => {
      await db.query(`update public.perfis set data_nascimento=null where id=$1`, [filho]);
      const r = await db.query(`select public.e_menor_de_16($1) as m`, [filho]);
      expect(r.rows[0].m).toBe(true);
    });

    it('15 anos e menor', async () => {
      await db.query(
        `update public.perfis set data_nascimento = current_date - interval '15 years' where id=$1`,
        [filho],
      );
      expect((await db.query(`select public.e_menor_de_16($1) as m`, [filho])).rows[0].m).toBe(true);
    });

    it('17 anos NAO e menor', async () => {
      await db.query(
        `update public.perfis set data_nascimento = current_date - interval '17 years' where id=$1`,
        [filho],
      );
      expect((await db.query(`select public.e_menor_de_16($1) as m`, [filho])).rows[0].m).toBe(false);
    });

    it('exatamente 16 anos hoje NAO e menor', async () => {
      // Fronteira: quem faz 16 hoje ja consente sozinho.
      await db.query(
        `update public.perfis set data_nascimento = current_date - interval '16 years' where id=$1`,
        [filho],
      );
      expect((await db.query(`select public.e_menor_de_16($1) as m`, [filho])).rows[0].m).toBe(false);
    });
  });
});

describe('estrutura', () => {
  it('cria as 17 tabelas do modulo', async () => {
    const esperadas = [
      'psicologos','psicologo_disponibilidade','vinculos_responsavel','alertas_saude_mental',
      'agendamentos','notificacoes','push_assinaturas','sessoes_offline','carteira_foco',
      'extrato_foco','telemetria_estudo','indice_burnout','modulos_audio','progresso_audio',
      'revisoes_espacadas','log_intervencoes_ia','relatorios_semanais',
    ];
    const r = await db.query(
      `select table_name from information_schema.tables where table_schema='public'`);
    const nomes = r.rows.map((x) => x.table_name);
    for (const t of esperadas) expect(nomes).toContain(t);
  });

  it('nenhuma tabela do schema public fica sem RLS', async () => {
    const r = await db.query(`
      select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
       where n.nspname='public' and c.relkind='r' and not c.relrowsecurity`);
    expect(r.rows.map((x) => x.relname)).toEqual([]);
  });

  it('o trigger de signup cria perfil para cada conta', async () => {
    /*
     * Compara as duas contagens em vez de fixar um numero.
     *
     * Antes esperava `4`, o total de fixtures da epoca - entao qualquer
     * suite que criasse um usuario proprio derrubava este teste, que nao
     * tem nada a ver com quantas contas existem. O que ele afirma, e o
     * que o nome dele promete, e que NENHUMA conta fica sem perfil.
     */
    const contas = await db.query('select count(*)::int n from auth.users');
    const perfis = await db.query('select count(*)::int n from public.perfis');
    expect(perfis.rows[0].n).toBe(contas.rows[0].n);
    expect(contas.rows[0].n).toBeGreaterThan(0);
  });

  it('a persona ativa cabe em texto (professores embutidos tem id nao-numerico)', async () => {
    const r = await db.query(`
      select data_type from information_schema.columns
       where table_schema='public' and table_name='preferencias'
         and column_name='persona_ativa_id'`);
    expect(r.rows[0].data_type).toBe('text');

    // O caso que o bigint quebrava: gravar 'prof_matematica'.
    const [perfil] = (await db.query('select id from public.perfis limit 1')).rows;
    await db.query(
      `update public.preferencias set persona_ativa_id = 'prof_matematica' where user_id = $1`,
      [perfil.id]);
    const salvo = await db.query(
      'select persona_ativa_id from public.preferencias where user_id = $1', [perfil.id]);
    expect(salvo.rows[0].persona_ativa_id).toBe('prof_matematica');
  });

  it('redacoes ganha as colunas da correcao por foto', async () => {
    const r = await db.query(`
      select column_name, data_type from information_schema.columns
       where table_schema='public' and table_name='redacoes'
         and column_name in ('origem','imagem_path','transcricao','feedback_competencias')`);
    const cols = Object.fromEntries(r.rows.map((x) => [x.column_name, x.data_type]));

    expect(Object.keys(cols).sort()).toEqual(
      ['feedback_competencias', 'imagem_path', 'origem', 'transcricao'],
    );
    expect(cols.feedback_competencias).toBe('jsonb');

    // A mesma tabela guarda digitada e fotografada: e o que mantem o
    // historico do aluno num lugar so.
    const [perfil] = (await db.query('select id from public.perfis limit 1')).rows;
    await db.query(`
      insert into public.redacoes (user_id, tema, nota_final, competencia1, competencia2,
        competencia3, competencia4, competencia5, origem, imagem_path, transcricao, feedback_competencias)
      values ($1,'Inclusao digital',880,160,200,160,200,160,'foto','uid/x.jpg','texto',
              '{"competence_1":{"score":160}}'::jsonb)`, [perfil.id]);

    const salva = await db.query(
      `select origem, feedback_competencias->'competence_1'->>'score' as c1
         from public.redacoes where origem='foto'`);
    expect(salva.rows[0]).toEqual({ origem: 'foto', c1: '160' });
  });

  it('recusa origem fora do dominio conhecido', async () => {
    const [perfil] = (await db.query('select id from public.perfis limit 1')).rows;
    await expect(
      db.query(`
        insert into public.redacoes (user_id, nota_final, competencia1, competencia2,
          competencia3, competencia4, competencia5, origem)
        values ($1, 500, 100, 100, 100, 100, 100, 'inventada')`, [perfil.id]),
    ).rejects.toThrow();
  });

  it('traz o catalogo inicial de pilulas de audio', async () => {
    const r = await db.query('select count(*)::int n from public.modulos_audio');
    expect(r.rows[0].n).toBeGreaterThan(0);
  });
});

describe('marketplace', () => {
  it('o aluno ve o catalogo com nome, mas sem e-mail do profissional', async () => {
    const [ficha] = await linhas(aluno, 'select * from public.catalogo_psicologos');
    expect(ficha.nome).toBe('Dra. Paula');
    expect(ficha.valor_centavos).toBe(15000);
    expect(Object.keys(ficha)).not.toContain('email');
  });

  it('slots_livres deriva horarios das janelas semanais', async () => {
    const slots = await linhas(aluno, 'select * from public.slots_livres($1) limit 5', [psicologo]);
    expect(slots.length).toBeGreaterThan(0);
  });

  it('o vinculo so libera dados depois do aceite do aluno', async () => {
    const pedido = await primeira(responsavel, `select * from public.solicitar_vinculo('aluno@test.br','mae')`);
    expect(pedido.status).toBe('pendente');

    const antes = await primeira(responsavel,
      'select count(*)::int n from public.indice_burnout where user_id=$1', [aluno]);
    expect(antes.n).toBe(0);

    await comoUsuario(aluno, 'select public.responder_vinculo($1, true)', [pedido.id]);
    const depois = await db.query('select status from public.vinculos_responsavel');
    expect(depois.rows[0].status).toBe('ativo');
  });

  it('agenda, barra horario ocupado e barra quem nao tem vinculo', async () => {
    const slots = await linhas(responsavel, 'select * from public.slots_livres($1) limit 3', [psicologo]);
    const horario = slots[0].inicio;

    const consulta = await primeira(responsavel,
      'select * from public.agendar_consulta($1,$2,$3,null)', [psicologo, aluno, horario]);
    expect(consulta.status_pagamento).toBe('pendente');
    expect(consulta.meeting_url).toBeNull();
    expect(consulta.valor_centavos).toBe(15000);

    // EXCLUDE: e o unico jeito de impedir corrida entre dois cliques.
    await expect(
      comoUsuario(responsavel, 'select * from public.agendar_consulta($1,$2,$3,null)', [psicologo, aluno, horario]),
    ).rejects.toThrow();

    await expect(
      comoUsuario(responsavel,
        `select * from public.agendar_consulta($1,$2, now() + interval '10 days' + interval '3 hours', null)`,
        [psicologo, aluno]),
    ).rejects.toThrow(/indisponivel/);

    await expect(
      comoUsuario(estranho, 'select * from public.agendar_consulta($1,$2,$3,null)',
        [psicologo, aluno, slots[1].inicio]),
    ).rejects.toThrow(/permissao/);
  });

  it('so o webhook (service_role) confirma pagamento e cria a sala', async () => {
    const [consulta] = await db.query(
      `select id from public.agendamentos where status_pagamento='pendente' limit 1`).then((r) => r.rows);

    await expect(
      comoUsuario(responsavel, `select public.confirmar_pagamento_consulta($1,'x','https://meet','jitsi')`, [consulta.id]),
    ).rejects.toThrow();

    await db.query(
      `select public.confirmar_pagamento_consulta($1,'mp-123','https://meet.jit.si/ampli-abc','jitsi')`, [consulta.id]);

    const r = await db.query('select status_pagamento, meeting_url from public.agendamentos where id=$1', [consulta.id]);
    expect(r.rows[0].status_pagamento).toBe('pago');
    expect(r.rows[0].meeting_url).toMatch(/^https:\/\//);

    // Aluno, responsavel e psicologo sao avisados.
    const avisos = await db.query(`select count(*)::int n from public.notificacoes where tipo='consulta'`);
    expect(avisos.rows[0].n).toBe(3);
  });
});

describe('objetivo do aluno (033)', () => {
  it('o dono grava curso, universidade e data da prova; outro aluno nao', async () => {
    await comoUsuario(aluno, `update public.perfis set curso_desejado = 'Medicina', universidade_desejada = 'UFMG', data_prova = current_date + 200 where id = $1`, [aluno]);
    const r = await primeira(aluno, `select curso_desejado, universidade_desejada from public.perfis where id = $1`, [aluno]);
    expect(r).toEqual({ curso_desejado: 'Medicina', universidade_desejada: 'UFMG' });
    await comoUsuario(estranho, `update public.perfis set curso_desejado = 'Nada' where id = $1`, [aluno]);
    expect((await primeira(aluno, `select curso_desejado from public.perfis where id = $1`, [aluno])).curso_desejado).toBe('Medicina');
  });

  it('data da prova com ano digitado errado e recusada', async () => {
    await expect(
      comoUsuario(aluno, `update public.perfis set data_prova = current_date + interval '20 years' where id = $1`, [aluno]),
    ).rejects.toThrow(/fora do intervalo/);
  });
});

describe('chat da liga, codigo e denuncia (032)', () => {
  let liga;
  const mandar = (uid, texto) =>
    primeira(uid, `insert into public.mensagens_liga (liga_id, conteudo) values ($1, $2) returning id`, [liga, texto]);

  beforeAll(async () => {
    // Liga PRIVADA criada pelo aluno: só entra quem tiver o código.
    liga = (await primeira(aluno,
      `insert into public.ligas (nome, criador_id, privada, codigo) values ('Liga de Exatas', $1, true, 'EXA123') returning id`, [aluno])).id;
    await comoUsuario(aluno, `insert into public.liga_membros (liga_id, user_id) values ($1, $2)`, [liga, aluno]);
  });

  it('quem nao e membro nao ve a liga privada, mas entra pelo codigo', async () => {
    expect(await linhas(estranho, `select id from public.ligas where id = $1`, [liga])).toHaveLength(0);
    const r = await primeira(estranho, `select public.entrar_na_liga_por_codigo(' exa123 ') as id`);
    expect(r.id).toBe(liga);
    expect(await linhas(estranho, `select id from public.ligas where id = $1`, [liga])).toHaveLength(1);
    await expect(comoUsuario(estranho, `select public.entrar_na_liga_por_codigo('NAOEXISTE')`)).rejects.toThrow(/codigo invalido/);
  });

  it('membro manda e le; quem esta fora nao le nem manda', async () => {
    const m = await mandar(aluno, 'Alguém resolveu a 12 de cálculo do cubo?');
    expect(m.id).toBeTruthy();
    expect(await linhas(estranho, `select conteudo from public.mensagens_liga where liga_id = $1`, [liga])).toHaveLength(1);
    expect(await linhas(psicologo, `select conteudo from public.mensagens_liga where liga_id = $1`, [liga])).toHaveLength(0);
    await expect(mandar(psicologo, 'oi')).rejects.toThrow();
  });

  it('palavrao e barrado no servidor, nos dois chats', async () => {
    await expect(mandar(aluno, 'que porra de questão')).rejects.toThrow(/moderacao/);
    await expect(
      comoUsuario(aluno, `insert into public.mensagens_comunidade (autor_id, conteudo) values ($1, 'seu FDP')`, [aluno]),
    ).rejects.toThrow(/moderacao/);
  });

  it('tres denuncias de pessoas diferentes escondem a mensagem; uma so nao', async () => {
    await comoUsuario(responsavel, `select public.entrar_na_liga_por_codigo('EXA123')`);
    await comoUsuario(psicologo, `select public.entrar_na_liga_por_codigo('EXA123')`);
    const alvo = (await mandar(estranho, 'mensagem chata')).id;
    const denunciar = (uid) =>
      comoUsuario(uid, `insert into public.denuncias_mensagem (origem, mensagem_id, motivo) values ('liga', $1, 'ofensiva')`, [alvo]);

    await denunciar(aluno);
    await expect(denunciar(aluno)).rejects.toThrow(); // a mesma pessoa não conta duas vezes
    expect(await linhas(aluno, `select id from public.mensagens_liga where id = $1`, [alvo])).toHaveLength(1);

    await denunciar(responsavel);
    await denunciar(psicologo);
    expect(await linhas(aluno, `select id from public.mensagens_liga where id = $1`, [alvo])).toHaveLength(0);
    // O autor ainda vê a própria mensagem (sabe que algo aconteceu).
    expect(await linhas(estranho, `select id from public.mensagens_liga where id = $1`, [alvo])).toHaveLength(1);
  });

  it('nao denuncia o que nao consegue ver', async () => {
    const outra = (await primeira(responsavel,
      `insert into public.ligas (nome, criador_id, privada) values ('Liga fechada', $1, true) returning id`, [responsavel])).id;
    await comoUsuario(responsavel, `insert into public.liga_membros (liga_id, user_id) values ($1, $2)`, [outra, responsavel]);
    const msg = (await primeira(responsavel, `insert into public.mensagens_liga (liga_id, conteudo) values ($1, 'só nossa') returning id`, [outra])).id;
    await expect(
      comoUsuario(aluno, `insert into public.denuncias_mensagem (origem, mensagem_id) values ('liga', $1)`, [msg]),
    ).rejects.toThrow();
  });
});

describe('sessao de foco no relogio do servidor (031)', () => {
  /** Volta o início da sessão aberta, como se o aluno estivesse há `min` minutos longe da tela. */
  const envelhecer = (id, min) =>
    db.query(`update public.sessoes_foco_abertas set iniciada_em = now() - make_interval(mins => $2::int) where id = $1`, [id, min]);
  const abrir = async (uid, modo = 'enem') =>
    (await primeira(uid, `select * from public.iniciar_sessao_foco($1)`, [modo])).sessao_id;
  const fechar = (uid, id, minutos, interrupcoes = 0) =>
    primeira(uid, `select * from public.encerrar_sessao_foco($1, $2, $3)`, [id, minutos, interrupcoes]);

  it('o cliente nao chama mais a porta antiga, que aceitava inicio e fim', async () => {
    await expect(
      comoUsuario(estranho, `select * from public.creditar_moedas_foco(now() - interval '4 hours', now(), 0, 'maratona')`),
    ).rejects.toThrow(/permission denied/);
  });

  it('paga o menor entre o que o aparelho mediu e o que o servidor viu passar', async () => {
    const id = await abrir(estranho);
    await envelhecer(id, 30);
    // O aparelho diz 240 minutos (relógio adiantado, ou mentira): vale 30.
    const r = await fechar(estranho, id, 240);
    expect(r.minutos).toBe(30);
    expect(r.moedas_creditadas).toBe(37); // 30 min, faixa 1.25, modo enem
  });

  it('sessao recem aberta nao paga nada, diga o aparelho o que disser', async () => {
    const id = await abrir(estranho);
    const r = await fechar(estranho, id, 120);
    expect(r.moedas_creditadas).toBe(0);
  });

  it('nao fecha duas vezes nem fecha a sessao de outro aluno', async () => {
    const id = await abrir(estranho);
    await envelhecer(id, 20);
    await expect(fechar(aluno, id, 20)).rejects.toThrow(/inexistente/);
    await fechar(estranho, id, 20);
    await expect(fechar(estranho, id, 20)).rejects.toThrow(/inexistente/);
  });

  it('abrir outra sessao fecha a anterior sem pagar', async () => {
    const primeiraId = await abrir(estranho);
    await envelhecer(primeiraId, 60);
    const segunda = await abrir(estranho);
    expect(segunda).not.toBe(primeiraId);
    await expect(fechar(estranho, primeiraId, 60)).rejects.toThrow(/inexistente/);
    const abertas = await linhas(estranho, `select id from public.sessoes_foco_abertas where encerrada_em is null`);
    expect(abertas.map((a) => a.id)).toEqual([segunda]);
  });

  it('o aluno nao abre nem altera sessao direto na tabela', async () => {
    await expect(
      comoUsuario(estranho, `insert into public.sessoes_foco_abertas (user_id, iniciada_em) values ($1, now() - interval '3 hours')`, [estranho]),
    ).rejects.toThrow();
  });
});

describe('escudo de dopamina', () => {
  const creditar = async (min, interrupcoes = 0, modo = 'enem') =>
    (await comoDono(aluno,
      `select * from public.creditar_moedas_foco(now() - make_interval(mins => $1::int), now(), $2::int, $3)`,
      [min, interrupcoes, modo])).rows[0];

  it('a formula do banco bate com a de focusShield.ts', async () => {
    expect((await creditar(25)).moedas_creditadas).toBe(31);
    expect((await creditar(60, 3)).moedas_creditadas).toBe(63);
    expect((await creditar(4)).moedas_creditadas).toBe(0);
  });

  it('recalcula os minutos pelo relogio do servidor', async () => {
    const r = (await comoDono(aluno,
      `select * from public.creditar_moedas_foco(now() - interval '10 minutes', now(), 0, 'maratona')`)).rows[0];
    expect(r.minutos).toBe(10);
  });

  it('recusa sessao no futuro', async () => {
    await expect(
      comoDono(aluno, `select * from public.creditar_moedas_foco(now(), now() + interval '2 hours', 0, 'enem')`),
    ).rejects.toThrow();
  });

  it('respeita o teto diario', async () => {
    await creditar(240, 0, 'maratona');
    const carteira = await primeira(aluno, 'select total_ganho from public.carteira_foco');
    expect(carteira.total_ganho).toBeLessThanOrEqual(500);
  });

  it('nao deixa gastar mais do que tem nem escrever o saldo direto', async () => {
    await expect(
      comoUsuario(aluno, `select public.gastar_moedas_foco(99999,'teste')`),
    ).rejects.toThrow(/insuficiente/);

    const antes = await primeira(aluno, 'select saldo from public.carteira_foco');
    await comoUsuario(aluno, `update public.carteira_foco set saldo = 999999 where user_id = $1`, [aluno])
      .catch(() => {});
    const depois = await primeira(aluno, 'select saldo from public.carteira_foco');
    expect(depois.saldo).toBe(antes.saldo);
  });
});

describe('burnout, alertas e privacidade', () => {
  it('dispara alerta em esgotamento e nao repete no mesmo dia', async () => {
    const primeiro = await primeira(aluno,
      `select * from public.registrar_burnout(85,'esgotamento','{"fracaoMadrugada":0.6}'::jsonb)`);
    expect(primeiro.alerta_id).toBeTruthy();

    const segundo = await primeira(aluno,
      `select * from public.registrar_burnout(88,'esgotamento','{}'::jsonb)`);
    expect(segundo.alerta_id).toBeNull();

    const indice = await db.query('select count(*)::int n from public.indice_burnout');
    expect(indice.rows[0].n).toBe(1);

    const avisos = await db.query(`select count(*)::int n from public.notificacoes where tipo='alerta_saude'`);
    expect(avisos.rows[0].n).toBe(3);
  });

  it('responsavel vinculado ve alerta e curva; estranho nao ve nada', async () => {
    expect(await linhas(responsavel, 'select * from public.alertas_saude_mental')).toHaveLength(1);
    expect(await linhas(responsavel, 'select * from public.indice_burnout where user_id=$1', [aluno])).toHaveLength(1);
    expect(await linhas(estranho, 'select * from public.alertas_saude_mental')).toHaveLength(0);
  });

  it('o responsavel NUNCA le conversa, anotacao ou humor do filho', async () => {
    await comoUsuario(aluno, `insert into public.chat_mensagens (user_id, papel, texto) values ($1,'user','privado')`, [aluno]);
    await comoUsuario(aluno, `insert into public.notas (user_id, texto) values ($1,'privado')`, [aluno]);
    await comoUsuario(aluno, `insert into public.humor_historico (user_id, humor) values ($1,'stress')`, [aluno]);

    expect(await linhas(responsavel, 'select * from public.chat_mensagens')).toHaveLength(0);
    expect(await linhas(responsavel, 'select * from public.notas')).toHaveLength(0);
    expect(await linhas(responsavel, 'select * from public.humor_historico')).toHaveLength(0);
  });

  it('telemetria de estudo e privada por aluno', async () => {
    await comoUsuario(aluno,
      `insert into public.telemetria_estudo (user_id, question_id, tempo_gasto_segundos, acertou)
       values ($1,'q1',90,true)`, [aluno]);
    expect(await linhas(estranho, 'select * from public.telemetria_estudo')).toHaveLength(0);
    expect(await linhas(aluno, 'select * from public.telemetria_estudo')).toHaveLength(1);
  });

  it('reiniciar_indice apaga telemetria e serie de quem chamou, sem tocar nos outros', async () => {
    await comoUsuario(estranho,
      `insert into public.telemetria_estudo (user_id, question_id, tempo_gasto_segundos, acertou)
       values ($1,'qx',60,true)`, [estranho]);
    await comoUsuario(aluno, `select public.reiniciar_indice()`);
    expect(await linhas(aluno, 'select * from public.telemetria_estudo')).toHaveLength(0);
    expect(await linhas(aluno, 'select * from public.indice_burnout')).toHaveLength(0);
    expect(await linhas(estranho, 'select * from public.telemetria_estudo')).toHaveLength(1);
  });
});

describe('revisao espacada', () => {
  it('a curva do banco bate com a de srsEngine.ts', async () => {
    const alta = await primeira(aluno,
      `select * from public.registrar_revisao('bio:citologia','Citologia','Biologia',85)`);
    expect(alta.nivel_memoria).toBe(1);
    expect(alta.intervalo_dias).toBe(3);

    const baixa = await primeira(aluno,
      `select * from public.registrar_revisao('bio:citologia','Citologia','Biologia',50)`);
    expect(baixa.nivel_memoria).toBe(0);
    expect(baixa.intervalo_dias).toBe(1);
    expect(baixa.revisoes_feitas).toBe(2);

    const data = await primeira(aluno,
      // A função usa o dia de São Paulo, não current_date (UTC): perto da
      // meia-noite os dois diferem em 1 dia e o teste quebra sem motivo.
      `select proxima_revisao = (now() at time zone 'America/Sao_Paulo')::date + 1 as amanha from public.revisoes_espacadas`);
    expect(data.amanha).toBe(true);
  });
});

describe('intervencao e relatorio semanal', () => {
  it('registra a intervencao e a resposta do aluno', async () => {
    const r = await primeira(aluno,
      `select public.registrar_intervencao('doomscroll','Vamos fazer 3 questoes?','{"segundosVagando":135}'::jsonb) as id`);
    await comoUsuario(aluno, 'select public.responder_intervencao($1, true)', [r.id]);

    const log = await primeira(aluno, 'select aceita from public.log_intervencoes_ia');
    expect(log.aceita).toBe(true);
  });

  it('salva o relatorio e manda o mesmo texto ao responsavel', async () => {
    await comoUsuario(aluno,
      `select * from public.salvar_relatorio_semanal(date_trunc('week', current_date)::date,
        'Voce apareceu 4 dias.', '{"diasAtivos":4}'::jsonb)`);

    const doPai = await linhas(responsavel, 'select * from public.relatorios_semanais where user_id=$1', [aluno]);
    expect(doPai[0].texto_gerado).toContain('Voce apareceu');

    const avisos = await db.query(`select count(*)::int n from public.notificacoes where tipo='relatorio_semanal'`);
    expect(avisos.rows[0].n).toBe(3);
  });
});

describe('quiz antirrepeticao', () => {
  const inserir = (uid, materia, hash) =>
    comoUsuario(uid,
      `insert into public.quiz_questoes_exibidas
         (user_id, materia, topico, enunciado_hash, enunciado_preview, dificuldade)
       values ($1, $2, 'Funções', $3, 'preview do enunciado...', 'media')`,
      [uid, materia, hash]);

  it('registra a questao exibida do dono', async () => {
    await inserir(aluno, 'Matemática', 'hash-a1');
    const linhasAluno = await linhas(aluno,
      'select * from public.quiz_questoes_exibidas where user_id=$1', [aluno]);
    expect(linhasAluno.length).toBeGreaterThanOrEqual(1);
    expect(linhasAluno[0].materia).toBe('Matemática');
  });

  it('o mesmo hash nao entra duas vezes para a mesma conta', async () => {
    await inserir(aluno, 'Matemática', 'hash-dup');
    await expect(inserir(aluno, 'Matemática', 'hash-dup')).rejects.toThrow();
  });

  it('o mesmo hash vale para outra conta (unicidade e por usuario)', async () => {
    await inserir(estranho, 'Matemática', 'hash-dup');
    const rows = await linhas(estranho,
      'select * from public.quiz_questoes_exibidas where user_id=$1', [estranho]);
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  it('estranho nao le nem apaga o historico alheio', async () => {
    const antes = await linhas(aluno,
      'select * from public.quiz_questoes_exibidas where user_id=$1', [aluno]);
    // RLS: sem policy de leitura cruzada, o select alheio volta vazio...
    const alheias = await linhas(estranho,
      'select * from public.quiz_questoes_exibidas where user_id=$1', [aluno]);
    expect(alheias).toHaveLength(0);
    // ...e o delete alheio nao remove nada.
    await comoUsuario(estranho,
      'delete from public.quiz_questoes_exibidas where user_id=$1', [aluno]);
    const depois = await linhas(aluno,
      'select * from public.quiz_questoes_exibidas where user_id=$1', [aluno]);
    expect(depois.length).toBe(antes.length);
  });
});

describe('quiz desempenho por topico', () => {
  it('o RPC soma acertos e erros atomicamente no mesmo topico', async () => {
    await comoUsuario(aluno,
      `select * from public.registrar_desempenho_topico('Matemática','Funções',true)`);
    await comoUsuario(aluno,
      `select * from public.registrar_desempenho_topico('Matemática','Funções',false)`);
    await comoUsuario(aluno,
      `select * from public.registrar_desempenho_topico('Matemática','Funções',false)`);

    const rows = await linhas(aluno,
      `select * from public.quiz_desempenho_topicos where user_id=$1`, [aluno]);
    expect(rows).toHaveLength(1);
    expect(rows[0].acertos).toBe(1);
    expect(rows[0].erros).toBe(2);
  });

  it('topico vazio soma na mesma linha em vez de duplicar', async () => {
    await comoUsuario(aluno,
      `select * from public.registrar_desempenho_topico('Biologia','',true)`);
    await comoUsuario(aluno,
      `select * from public.registrar_desempenho_topico('Biologia',null,true)`);

    const rows = await linhas(aluno,
      `select * from public.quiz_desempenho_topicos where user_id=$1 and materia='Biologia'`, [aluno]);
    expect(rows).toHaveLength(1);
    expect(rows[0].acertos).toBe(2);
  });

  it('sem sessao o RPC recusa; escrita direta e bloqueada', async () => {
    await expect(db.query(
      `select * from public.registrar_desempenho_topico('Física','Mecânica',true)`)).rejects.toThrow();
    // Sem policy de insert, o insert direto cai na RLS mesmo autenticado.
    await expect(comoUsuario(aluno,
      `insert into public.quiz_desempenho_topicos (user_id, materia, topico, acertos, erros)
       values ($1,'Física','Mecânica',9,9)`, [aluno])).rejects.toThrow();
  });

  it('estranho nao le o placar alheio', async () => {
    const alheias = await linhas(estranho,
      'select * from public.quiz_desempenho_topicos where user_id=$1', [aluno]);
    expect(alheias).toHaveLength(0);
  });
});

describe('conversas do chat', () => {
  it('cria conversa do dono e amarra mensagens a ela', async () => {
    const conv = await primeira(aluno,
      `insert into public.conversas_chat (user_id, titulo, modo)
       values ($1, 'Dúvidas de TRI', 'enem_geral') returning id`, [aluno]);

    await comoUsuario(aluno,
      `insert into public.chat_mensagens (user_id, papel, texto, conversa_id)
       values ($1, 'user', 'Como pontuar?', $2)`, [aluno, conv.id]);

    const msgs = await linhas(aluno,
      'select * from public.chat_mensagens where user_id=$1 and conversa_id=$2', [aluno, conv.id]);
    expect(msgs).toHaveLength(1);
    expect(msgs[0].texto).toContain('pontuar');
  });

  it('mensagem legada sem conversa continua valida', async () => {
    await comoUsuario(aluno,
      `insert into public.chat_mensagens (user_id, papel, texto, conversa_id)
       values ($1, 'user', 'legada', null)`, [aluno]);
    const rows = await linhas(aluno,
      `select * from public.chat_mensagens where user_id=$1 and conversa_id is null`, [aluno]);
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  it('apagar a conversa apaga as mensagens juntas (cascade)', async () => {
    const conv = await primeira(aluno,
      `insert into public.conversas_chat (user_id, titulo) values ($1, 'temp') returning id`, [aluno]);
    await comoUsuario(aluno,
      `insert into public.chat_mensagens (user_id, papel, texto, conversa_id)
       values ($1, 'user', 'x', $2)`, [aluno, conv.id]);
    await comoUsuario(aluno, 'delete from public.conversas_chat where id=$1', [conv.id]);

    const sobra = await linhas(aluno,
      'select * from public.chat_mensagens where conversa_id=$1', [conv.id]);
    expect(sobra).toHaveLength(0);
  });

  it('estranho nao ve nem apaga conversa alheia', async () => {
    const alheias = await linhas(estranho,
      'select * from public.conversas_chat where user_id=$1', [aluno]);
    expect(alheias).toHaveLength(0);

    const antes = await linhas(aluno, 'select id from public.conversas_chat where user_id=$1', [aluno]);
    await comoUsuario(estranho, 'delete from public.conversas_chat where user_id=$1', [aluno]);
    const depois = await linhas(aluno, 'select id from public.conversas_chat where user_id=$1', [aluno]);
    expect(depois.length).toBe(antes.length);
  });
});

describe('codigo da instituicao e convites (018)', () => {
  let escolaId;
  let turmaId;
  let codigoEscola;
  let codigoTurma;
  let educ;

  beforeAll(async () => {
    const e = await db.query(
      `insert into public.escolas (nome, cidade) values ('Escola Teste 018', 'Recife') returning id, codigo_instituicao`);
    escolaId = e.rows[0].id;
    codigoEscola = e.rows[0].codigo_instituicao;
    const t = await db.query(
      `insert into public.turmas (escola_id, nome, ano) values ($1, '3A', '2026') returning id, codigo`,
      [escolaId]);
    turmaId = t.rows[0].id;
    codigoTurma = t.rows[0].codigo;
    educ = (await db.query(
      `insert into auth.users (email) values ('secretaria@test.br') returning id`)).rows[0].id;
    await db.query(`update public.perfis set papel='educator', escola_id=$1 where id=$2`, [escolaId, educ]);
  });

  it('escola ganha codigo de 8 letras e turma mantem o de 6', () => {
    expect(codigoEscola).toMatch(/^[A-Z0-9]{8}$/);
    expect(codigoTurma).toMatch(/^[A-Z0-9]{6}$/);
  });

  it('aluno vincula a escola pelo codigo da instituicao', async () => {
    await primeira(aluno, `select public.vincular_instituicao('${codigoEscola}')`);
    const p = await primeira(aluno, 'select escola_id from public.perfis where id=$1', [aluno]);
    expect(p.escola_id).toBe(escolaId);
  });

  it('codigo errado nao revela nada util', async () => {
    await expect(primeira(estranho, `select public.vincular_instituicao('ZZZZZZZZ')`))
      .rejects.toThrow(/codigo invalido/);
  });

  it('aluno nao regenera codigo de turma (so secretaria)', async () => {
    await expect(primeira(aluno, 'select public.regenerar_codigo_turma($1::uuid)', [turmaId]))
      .rejects.toThrow(/sem permissao/);
  });

  it('secretaria regenera o codigo da turma e o antigo morre', async () => {
    const r = await primeira(educ, 'select public.regenerar_codigo_turma($1::uuid) as novo', [turmaId]);
    expect(r.novo).toMatch(/^[A-Z0-9]{6}$/);
    expect(r.novo).not.toBe(codigoTurma);
    codigoTurma = r.novo;
  });

  it('secretaria de outra escola nao toca na turma alheia', async () => {
    const outra = (await db.query(
      `insert into auth.users (email) values ('outra-secretaria@test.br') returning id`)).rows[0].id;
    await db.query(`update public.perfis set papel='educator' where id=$1`, [outra]);
    await expect(primeira(outra, 'select public.regenerar_codigo_turma($1::uuid)', [turmaId]))
      .rejects.toThrow(/turma nao encontrada/);
  });

  it('conta nova nasce sem troca obrigatoria', async () => {
    const p = await primeira(aluno, 'select deve_trocar_senha from public.perfis where id=$1', [aluno]);
    expect(p.deve_trocar_senha).toBe(false);
  });
});

describe('modo foco consciente — focus_metrics (019)', () => {
  it('o dono grava e le as metricas da propria sessao', async () => {
    await comoUsuario(aluno,
      `insert into public.focus_metrics (user_id, session_date, focused_minutes, distraction_count)
       values ($1, CURRENT_DATE, 25, 3)`, [aluno]);
    const rows = await linhas(aluno,
      'select * from public.focus_metrics where user_id=$1', [aluno]);
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0].focused_minutes).toBe(25);
    expect(rows[0].distraction_count).toBe(3);
  });

  it('recusa valores negativos', async () => {
    await expect(comoUsuario(aluno,
      `insert into public.focus_metrics (user_id, focused_minutes) values ($1, -5)`, [aluno]))
      .rejects.toThrow();
  });

  it('estranho nao le nem apaga metrica alheia', async () => {
    const alheias = await linhas(estranho,
      'select * from public.focus_metrics where user_id=$1', [aluno]);
    expect(alheias).toHaveLength(0);
    await comoUsuario(estranho,
      'delete from public.focus_metrics where user_id=$1', [aluno]);
    const depois = await linhas(aluno,
      'select * from public.focus_metrics where user_id=$1', [aluno]);
    expect(depois.length).toBeGreaterThanOrEqual(1);
  });
});

describe('resumo do aluno para o responsavel (025)', () => {
  /*
   * Fixtures proprias pelo mesmo motivo da 024: estes testes criam
   * vinculo ativo e telemetria, e nao podem mexer no estado que os
   * testes de bem-estar ja esperam encontrar.
   */
  let aluna;
  let pai;
  let vizinho;

  beforeAll(async () => {
    const criar = async (email, nome) =>
      (await db.query(
        `insert into auth.users (email, raw_user_meta_data)
         values ($1::text, jsonb_build_object('nome', $2::text)) returning id`,
        [email, nome],
      )).rows[0].id;

    aluna = await criar('aluna025@test.br', 'Duda Aluna');
    pai = await criar('pai025@test.br', 'Rui Pai');
    vizinho = await criar('vizinho025@test.br', 'Vizinho Curioso');
    await db.query(`update public.perfis set papel='parent' where id=$1`, [pai]);

    // O pai entra pelo codigo: mesmo caminho do app.
    const codigo = (await db.query(
      `select codigo_vinculo from public.perfis where id=$1`, [aluna],
    )).rows[0].codigo_vinculo;
    await comoUsuario(pai, `select public.vincular_por_codigo($1, 'pai')`, [codigo]);

    /* 6 questoes hoje (4 certas) e 2 no mes passado (1 certa). O mes
       passado existe para provar que a serie separa por mes, e nao
       joga tudo no atual. */
    const inserir = async (materia, acertou, segundos, diasAtras) =>
      db.query(
        `insert into public.telemetria_estudo
           (user_id, question_id, materia, tempo_gasto_segundos, acertou, hora_local, criado_em)
         values ($1, 'q' || random()::text, $2, $3, $4, 20, now() - ($5 || ' days')::interval)`,
        [aluna, materia, segundos, acertou, diasAtras],
      );

    for (let i = 0; i < 4; i++) await inserir('Matematica', true, 60, 0);
    for (let i = 0; i < 2; i++) await inserir('Matematica', false, 60, 0);
    await inserir('Historia', true, 120, 40);
    await inserir('Historia', false, 120, 40);
  });

  it('o responsavel vinculado ve o resumo mensal', async () => {
    const rows = await linhas(pai, `select * from public.resumo_mensal_aluno($1, 3)`, [aluna]);
    expect(rows).toHaveLength(3);
    const atual = rows.at(-1);
    expect(atual.questoes).toBe(6);
    expect(atual.acertos).toBe(4);
    expect(atual.taxa_acerto).toBe(67);
    expect(atual.minutos).toBe(6);
  });

  /* Um buraco no meio da serie E o sinal. Se o mes sem atividade nao
     virar linha, o grafico emenda os meses e o sumico desaparece. */
  it('mes sem atividade vira linha zerada, e nao some da serie', async () => {
    const rows = await linhas(pai, `select * from public.resumo_mensal_aluno($1, 6)`, [aluna]);
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.questoes !== null)).toBe(true);
    // Os meses mais antigos nao tem nada: precisam existir zerados.
    expect(rows[0].questoes).toBe(0);
    expect(rows[0].taxa_acerto).toBe(0);
  });

  it('o proprio aluno tambem ve o seu resumo', async () => {
    const rows = await linhas(aluna, `select * from public.resumo_mensal_aluno($1, 3)`, [aluna]);
    expect(rows.at(-1).questoes).toBe(6);
  });

  /* O ponto da migration: agregado e liberado, a tabela NAO. */
  it('o responsavel continua sem ler a telemetria linha a linha', async () => {
    const cru = await linhas(pai,
      `select * from public.telemetria_estudo where user_id=$1`, [aluna]);
    expect(cru).toHaveLength(0);
  });

  it('estranho sem vinculo nao ve resumo nenhum', async () => {
    await expect(
      comoUsuario(vizinho, `select * from public.resumo_mensal_aluno($1, 3)`, [aluna]),
    ).rejects.toThrow(/sem permissao/);
  });

  it('vinculo revogado tira o acesso ao resumo', async () => {
    const vinculo = (await db.query(
      `select id from public.vinculos_responsavel where aluno_id=$1 and responsavel_id=$2`,
      [aluna, pai],
    )).rows[0].id;
    await comoUsuario(pai, `select public.revogar_vinculo($1)`, [vinculo]);

    await expect(
      comoUsuario(pai, `select * from public.resumo_mensal_aluno($1, 3)`, [aluna]),
    ).rejects.toThrow(/sem permissao/);

    // Devolve o vinculo para os proximos casos.
    const codigo = (await db.query(
      `select codigo_vinculo from public.perfis where id=$1`, [aluna],
    )).rows[0].codigo_vinculo;
    await comoUsuario(pai, `select public.vincular_por_codigo($1, 'pai')`, [codigo]);
  });

  it('resumo semanal soma a semana corrente', async () => {
    const rows = await linhas(pai, `select * from public.resumo_semanal_aluno($1, 4)`, [aluna]);
    expect(rows).toHaveLength(4);
    expect(rows.at(-1).questoes).toBe(6);
  });

  /* 1 de 1 errada viraria "0% em Historia" e assustaria sem significar
     nada: materia com menos de 5 questoes fica fora. */
  it('materia com pouca questao nao entra na lista', async () => {
    const rows = await linhas(pai, `select * from public.materias_aluno($1, 3)`, [aluna]);
    const nomes = rows.map((r) => r.materia);
    expect(nomes).toContain('Matematica');
    expect(nomes).not.toContain('Historia');
  });

  it('a lista de materias comeca pela pior taxa', async () => {
    for (let i = 0; i < 6; i++) {
      await db.query(
        `insert into public.telemetria_estudo
           (user_id, question_id, materia, tempo_gasto_segundos, acertou, hora_local)
         values ($1, 'qx' || random()::text, 'Fisica', 30, false, 21)`,
        [aluna],
      );
    }
    const rows = await linhas(pai, `select * from public.materias_aluno($1, 3)`, [aluna]);
    expect(rows[0].materia).toBe('Fisica');
    expect(rows[0].taxa_acerto).toBe(0);
  });

  it('ficha do aluno devolve nome, e nao a linha inteira do perfil', async () => {
    const f = await primeira(pai, `select * from public.ficha_aluno($1)`, [aluna]);
    expect(f.nome).toBe('Duda Aluna');
    expect(Object.keys(f).sort()).toEqual(['desde', 'escola', 'nome', 'turma']);
  });

  it('estranho nao pega a ficha', async () => {
    await expect(
      comoUsuario(vizinho, `select * from public.ficha_aluno($1)`, [aluna]),
    ).rejects.toThrow(/sem permissao/);
  });
});

describe('professor por turma (026)', () => {
  /*
   * O buraco que a 026 fecha: antes da vinculacao existir, QUALQUER
   * teacher lia o termometro de todas as turmas do colegio. Estes casos
   * provam que agora o escopo e o vinculo, e que quem vincula e so a
   * secretaria.
   */
  let escola;
  let turmaA;
  let turmaB;
  let secretaria;
  let profA;
  let profIntruso;
  let alunoQualquer;

  beforeAll(async () => {
    const criar = async (email, nome) =>
      (await db.query(
        `insert into auth.users (email, raw_user_meta_data)
         values ($1::text, jsonb_build_object('nome', $2::text)) returning id`,
        [email, nome],
      )).rows[0].id;

    escola = (await db.query(
      `insert into public.escolas (nome) values ('EE Teste 026') returning id`,
    )).rows[0].id;
    turmaA = (await db.query(
      `insert into public.turmas (escola_id, nome) values ($1, '3A') returning id`, [escola],
    )).rows[0].id;
    turmaB = (await db.query(
      `insert into public.turmas (escola_id, nome) values ($1, '3B') returning id`, [escola],
    )).rows[0].id;

    secretaria = await criar('sec026@test.br', 'Sec Escola');
    profA = await criar('prof026a@test.br', 'Prof da 3A');
    profIntruso = await criar('prof026b@test.br', 'Prof de outra sala');
    alunoQualquer = await criar('aluno026@test.br', 'Aluno Teste');

    await db.query(`update public.perfis set papel='educator', escola_id=$2 where id=$1`, [secretaria, escola]);
    await db.query(`update public.perfis set papel='teacher', escola_id=$2 where id=$1`, [profA, escola]);
    await db.query(`update public.perfis set papel='teacher', escola_id=$2 where id=$1`, [profIntruso, escola]);
    await db.query(`update public.perfis set escola_id=$2, turma_id=$3 where id=$1`, [alunoQualquer, escola, turmaA]);
  });

  it('professor sem vinculo nao tem turma nenhuma', async () => {
    const turmas = await linhas(profA, `select * from public.minhas_turmas()`);
    expect(turmas).toHaveLength(0);
  });

  it('a secretaria enxerga a escola inteira sem precisar de vinculo', async () => {
    const turmas = await linhas(secretaria, `select * from public.minhas_turmas()`);
    expect(turmas.map((t) => t.nome).sort()).toEqual(['3A', '3B']);
  });

  it('a secretaria vincula o professor a uma turma', async () => {
    await comoUsuario(secretaria,
      `select public.atribuir_professor_turma($1, $2)`, [profA, turmaA]);
    const turmas = await linhas(profA, `select * from public.minhas_turmas()`);
    expect(turmas.map((t) => t.nome)).toEqual(['3A']);
  });

  /* O caso que da nome ao arquivo: vinculado a 3A, nao enxerga a 3B. */
  it('professor vinculado a uma turma nao enxerga a outra', async () => {
    const turmas = await linhas(profA, `select * from public.minhas_turmas()`);
    expect(turmas.map((t) => t.id)).not.toContain(turmaB);
    const podeA = await primeira(profA, `select public.leciona_na_turma($1) as ok`, [turmaA]);
    const podeB = await primeira(profA, `select public.leciona_na_turma($1) as ok`, [turmaB]);
    expect(podeA.ok).toBe(true);
    expect(podeB.ok).toBe(false);
  });

  it('professor nao se auto-vincula', async () => {
    await expect(
      comoUsuario(profIntruso, `select public.atribuir_professor_turma($1, $2)`, [profIntruso, turmaB]),
    ).rejects.toThrow(/sem_permissao/);
  });

  it('nem vincula um colega', async () => {
    await expect(
      comoUsuario(profIntruso, `select public.atribuir_professor_turma($1, $2)`, [profA, turmaB]),
    ).rejects.toThrow(/sem_permissao/);
  });

  it('aluno nao entra como docente de turma', async () => {
    await expect(
      comoUsuario(secretaria, `select public.atribuir_professor_turma($1, $2)`, [alunoQualquer, turmaA]),
    ).rejects.toThrow(/docente/);
  });

  it('docente de outra escola nao pode ser vinculado', async () => {
    const fora = (await db.query(
      `insert into auth.users (email, raw_user_meta_data)
       values ('prof026fora@test.br', jsonb_build_object('nome','Prof de Fora')) returning id`,
    )).rows[0].id;
    await db.query(`update public.perfis set papel='teacher' where id=$1`, [fora]);

    await expect(
      comoUsuario(secretaria, `select public.atribuir_professor_turma($1, $2)`, [fora, turmaA]),
    ).rejects.toThrow(/mesma escola/);
  });

  it('vincular duas vezes nao estoura: e reentrante', async () => {
    await comoUsuario(secretaria, `select public.atribuir_professor_turma($1, $2)`, [profA, turmaA]);
    const turmas = await linhas(profA, `select * from public.minhas_turmas()`);
    expect(turmas).toHaveLength(1);
  });

  it('a secretaria desvincula e o acesso some', async () => {
    await comoUsuario(secretaria, `select public.atribuir_professor_turma($1, $2)`, [profIntruso, turmaB]);
    expect(await linhas(profIntruso, `select * from public.minhas_turmas()`)).toHaveLength(1);

    await comoUsuario(secretaria, `select public.remover_professor_turma($1, $2)`, [profIntruso, turmaB]);
    expect(await linhas(profIntruso, `select * from public.minhas_turmas()`)).toHaveLength(0);
  });

  it('professores_da_turma so responde para quem leciona nela', async () => {
    const lista = await linhas(profA, `select * from public.professores_da_turma($1)`, [turmaA]);
    expect(lista.map((p) => p.nome)).toContain('Prof da 3A');

    await expect(
      comoUsuario(profA, `select * from public.professores_da_turma($1)`, [turmaB]),
    ).rejects.toThrow(/sem_permissao/);
  });

  it('so a secretaria lista os docentes da escola', async () => {
    const lista = await linhas(secretaria, `select * from public.docentes_da_escola()`);
    expect(lista.length).toBeGreaterThanOrEqual(3);
    await expect(
      comoUsuario(profA, `select * from public.docentes_da_escola()`),
    ).rejects.toThrow(/sem_permissao/);
  });

  /* O termometro e o motivo de tudo isto existir. */
  it('o termometro respeita o escopo do professor', async () => {
    const doProf = await linhas(profA, `select * from public.termometro_cognitivo(7)`);
    for (const linha of doProf) {
      expect(linha.turma_id).toBe(turmaA);
    }
  });

  it('aluno continua barrado no termometro', async () => {
    await expect(
      comoUsuario(alunoQualquer, `select * from public.termometro_cognitivo(7)`),
    ).rejects.toThrow(/sem_permissao/);
  });

  it('insights agora aceitam o professor, e nao so a secretaria', async () => {
    const r = await linhas(profA, `select * from public.insights_turma_24h(24)`);
    expect(Array.isArray(r)).toBe(true);
    await expect(
      comoUsuario(alunoQualquer, `select * from public.insights_turma_24h(24)`),
    ).rejects.toThrow(/sem_permissao/);
  });

  it('professor nao escreve direto na tabela de vinculo', async () => {
    await expect(
      comoUsuario(profIntruso,
        `insert into public.turma_professores (turma_id, professor_id) values ($1, $2)`,
        [turmaB, profIntruso]),
    ).rejects.toThrow();
  });
});

describe('psicologo: consentimento, prontuario, mensagens, avaliacoes (027)', () => {
  /*
   * Fixtures proprias: aqui se cria consulta, consentimento e vinculo,
   * e nada disso pode vazar para os testes de marketplace antigos.
   *
   * Duas idades de proposito. A regra de consentimento muda de dono aos
   * 16 anos, e so testando os dois lados da fronteira da para provar que
   * as pontas sao exclusivas.
   */
  let psi;
  let psiOutro;
  let jovem;   // 17 anos: consente sozinho
  let menor;   // 14 anos: so o responsavel consente
  let semData; // sem data de nascimento: conta como menor
  let mae;     // responsavel do menor
  let estranho027;
  let consultaPassada;

  const criar = async (email, nome) =>
    (await db.query(
      `insert into auth.users (email, raw_user_meta_data)
       values ($1::text, jsonb_build_object('nome', $2::text)) returning id`,
      [email, nome],
    )).rows[0].id;

  const tornarPsicologo = async (id, crp) => {
    await db.query(`update public.perfis set papel='psychologist' where id=$1`, [id]);
    await db.query(`insert into public.psicologos (id, crp) values ($1, $2)`, [id, crp]);
  };

  beforeAll(async () => {
    psi = await criar('psi027@test.br', 'Dra Ana Psi');
    psiOutro = await criar('psi027b@test.br', 'Dr Outro Psi');
    await tornarPsicologo(psi, 'CRP 06/11111');
    await tornarPsicologo(psiOutro, 'CRP 06/22222');

    jovem = await criar('jovem027@test.br', 'Leo Jovem');
    menor = await criar('menor027@test.br', 'Bia Menor');
    semData = await criar('semdata027@test.br', 'Sem Data');
    mae = await criar('mae027@test.br', 'Rosa Mae');
    estranho027 = await criar('estranho027@test.br', 'Estranho');

    await db.query(`update public.perfis set data_nascimento = current_date - interval '17 years' where id=$1`, [jovem]);
    await db.query(`update public.perfis set data_nascimento = current_date - interval '14 years' where id=$1`, [menor]);
    await db.query(`update public.perfis set papel='parent' where id=$1`, [mae]);

    const codigo = (await db.query(`select codigo_vinculo from public.perfis where id=$1`, [menor])).rows[0].codigo_vinculo;
    await comoUsuario(mae, `select public.vincular_por_codigo($1, 'mae')`, [codigo]);

    // Consulta que ja aconteceu: habilita avaliacao e da vinculo para
    // prontuario e mensagens entre psi e jovem.
    consultaPassada = (await db.query(
      `insert into public.agendamentos (aluno_id, psicologo_id, inicio, fim, status)
       values ($1, $2, now() - interval '3 days', now() - interval '3 days' + interval '50 minutes', 'concluido')
       returning id`,
      [jovem, psi],
    )).rows[0].id;
  });

  // ---------------------------------------------------------------- consentimento

  it('estudante de 16 ou mais concede sozinho', async () => {
    const c = await primeira(jovem,
      `select * from public.conceder_consentimento($1, $2, array['bem_estar'], 30)`, [jovem, psi]);
    expect(c.escopo).toEqual(['bem_estar']);
  });

  it('menor de 16 NAO concede sozinho', async () => {
    await expect(
      comoUsuario(menor, `select public.conceder_consentimento($1, $2, array['bem_estar'])`, [menor, psi]),
    ).rejects.toThrow(/menor_de_16/);
  });

  it('o responsavel concede pelo menor', async () => {
    const c = await primeira(mae,
      `select * from public.conceder_consentimento($1, $2, array['bem_estar','estudo'], 60)`, [menor, psi]);
    expect(c.concedido_por).toBe(mae);
  });

  /* As pontas sao exclusivas: o responsavel nao libera dado de saude
     mental de quem ja tem 16 anos. */
  it('responsavel nao concede por quem tem 16 ou mais', async () => {
    await expect(
      comoUsuario(mae, `select public.conceder_consentimento($1, $2, array['bem_estar'])`, [jovem, psiOutro]),
    ).rejects.toThrow(/maior_de_16/);
  });

  it('sem data de nascimento conta como menor', async () => {
    await expect(
      comoUsuario(semData, `select public.conceder_consentimento($1, $2, array['bem_estar'])`, [semData, psi]),
    ).rejects.toThrow(/menor_de_16/);
  });

  it('consentimento nunca passa de 180 dias', async () => {
    const c = await primeira(jovem,
      `select * from public.conceder_consentimento($1, $2, array['estudo'], 5000)`, [jovem, psiOutro]);
    const dias = (new Date(c.valido_ate) - new Date(c.criado_em)) / 86400000;
    expect(dias).toBeLessThanOrEqual(180.01);
  });

  it('escopo fora da lista e recusado', async () => {
    await expect(
      comoUsuario(jovem, `select public.conceder_consentimento($1, $2, array['conversas'])`, [jovem, psi]),
    ).rejects.toThrow();
  });

  it('conceder de novo substitui: so um em aberto por par', async () => {
    await comoUsuario(jovem, `select public.conceder_consentimento($1, $2, array['bem_estar','estudo'], 30)`, [jovem, psi]);
    const abertos = await db.query(
      `select count(*)::int as n from public.consentimentos_dados
        where aluno_id=$1 and psicologo_id=$2 and revogado_em is null`, [jovem, psi]);
    expect(abertos.rows[0].n).toBe(1);
  });

  it('o aluno e notificado, mesmo quando quem concedeu foi o responsavel', async () => {
    const n = await db.query(
      `select count(*)::int as n from public.notificacoes where user_id=$1 and tipo='consentimento'`, [menor]);
    expect(n.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  // ---------------------------------------------------------------- escopo

  it('escopo bem_estar libera o indice ao psicologo', async () => {
    await db.query(
      `insert into public.indice_burnout (user_id, data, score, classe) values ($1, current_date, 42, 'alerta')`, [jovem]);
    const rows = await linhas(psi, `select * from public.bem_estar_paciente($1, 30)`, [jovem]);
    expect(rows.length).toBeGreaterThan(0);
  });

  it('psicologo sem consentimento nao le bem-estar', async () => {
    await expect(
      comoUsuario(psiOutro, `select * from public.bem_estar_paciente($1, 30)`, [menor]),
    ).rejects.toThrow(/sem_consentimento/);
  });

  /* psiOutro tem so 'estudo' do jovem: bem-estar continua fechado. */
  it('escopo estudo nao abre bem-estar', async () => {
    await expect(
      comoUsuario(psiOutro, `select * from public.bem_estar_paciente($1, 30)`, [jovem]),
    ).rejects.toThrow(/sem_consentimento/);
  });

  it('escopo estudo abre o resumo da 025 pela mesma guarda', async () => {
    const rows = await linhas(psiOutro, `select * from public.resumo_mensal_aluno($1, 3)`, [jovem]);
    expect(rows).toHaveLength(3);
  });

  it('pacientes lista quem tem consentimento, com o escopo', async () => {
    const rows = await linhas(psi, `select * from public.pacientes()`);
    const doMenor = rows.find((r) => r.aluno_id === menor);
    expect(doMenor.menor_de_16).toBe(true);
    expect(doMenor.escopo).toEqual(['bem_estar', 'estudo']);
  });

  it('aluno nao lista pacientes', async () => {
    await expect(comoUsuario(jovem, `select * from public.pacientes()`)).rejects.toThrow(/sem_permissao/);
  });

  /* Revogar so reduz acesso: o menor pode, mesmo nao podendo conceder. */
  it('o menor revoga o que o responsavel concedeu', async () => {
    const c = (await db.query(
      `select id from public.consentimentos_dados
        where aluno_id=$1 and psicologo_id=$2 and revogado_em is null`, [menor, psi])).rows[0];
    await comoUsuario(menor, `select public.revogar_consentimento($1)`, [c.id]);
    await expect(
      comoUsuario(psi, `select * from public.bem_estar_paciente($1, 30)`, [menor]),
    ).rejects.toThrow(/sem_consentimento/);
  });

  it('estranho nao revoga consentimento alheio', async () => {
    const c = (await db.query(
      `select id from public.consentimentos_dados
        where aluno_id=$1 and psicologo_id=$2 and revogado_em is null`, [jovem, psi])).rows[0];
    await expect(
      comoUsuario(estranho027, `select public.revogar_consentimento($1)`, [c.id]),
    ).rejects.toThrow(/nao encontrado/);
  });

  // ---------------------------------------------------------------- prontuario

  it('psicologo com vinculo escreve e le a propria nota', async () => {
    await comoUsuario(psi,
      `insert into public.prontuario_notas (psicologo_id, aluno_id, texto) values ($1, $2, 'Sessao 1: ansiedade de prova.')`,
      [psi, jovem]);
    const notas = await linhas(psi, `select * from public.prontuario_notas where aluno_id=$1`, [jovem]);
    expect(notas).toHaveLength(1);
  });

  it('o proprio aluno nao le o prontuario', async () => {
    const notas = await linhas(jovem, `select * from public.prontuario_notas where aluno_id=$1`, [jovem]);
    expect(notas).toHaveLength(0);
  });

  it('outro psicologo nao le o prontuario', async () => {
    const notas = await linhas(psiOutro, `select * from public.prontuario_notas where aluno_id=$1`, [jovem]);
    expect(notas).toHaveLength(0);
  });

  it('o responsavel nao le o prontuario do filho', async () => {
    const notas = await linhas(mae, `select * from public.prontuario_notas`);
    expect(notas).toHaveLength(0);
  });

  it('sem vinculo nao escreve', async () => {
    await expect(
      comoUsuario(psiOutro,
        `insert into public.prontuario_notas (psicologo_id, aluno_id, texto) values ($1, $2, 'x')`,
        [psiOutro, semData]),
    ).rejects.toThrow();
  });

  /* Apenas acrescimo: nem o autor reescreve ou apaga. */
  it('nota nao e reescrita nem apagada', async () => {
    await comoUsuario(psi, `update public.prontuario_notas set texto='reescrito' where aluno_id=$1`, [jovem]);
    await comoUsuario(psi, `delete from public.prontuario_notas where aluno_id=$1`, [jovem]);
    const notas = await linhas(psi, `select texto from public.prontuario_notas where aluno_id=$1`, [jovem]);
    expect(notas).toHaveLength(1);
    expect(notas[0].texto).toBe('Sessao 1: ansiedade de prova.');
  });

  it('retificacao aponta para a nota original', async () => {
    const orig = (await linhas(psi, `select id from public.prontuario_notas where aluno_id=$1`, [jovem]))[0];
    await comoUsuario(psi,
      `insert into public.prontuario_notas (psicologo_id, aluno_id, tipo, retifica_id, texto)
       values ($1, $2, 'retificacao', $3, 'Correcao: era ansiedade de desempenho.')`,
      [psi, jovem, orig.id]);
    const notas = await linhas(psi, `select tipo from public.prontuario_notas where aluno_id=$1`, [jovem]);
    expect(notas.map((n) => n.tipo).sort()).toEqual(['evolucao', 'retificacao']);
  });

  it('retificacao sem nota original e recusada', async () => {
    await expect(
      comoUsuario(psi,
        `insert into public.prontuario_notas (psicologo_id, aluno_id, tipo, texto)
         values ($1, $2, 'retificacao', 'solta')`, [psi, jovem]),
    ).rejects.toThrow();
  });

  /* A guarda do registro e do profissional: revogar nao apaga da vista
     dele o que ele mesmo escreveu. */
  it('apos revogar, o psicologo ainda le o que escreveu, mas nao escreve mais', async () => {
    // Menor: psi teve consentimento (revogado acima) e nenhuma consulta.
    await comoUsuario(mae, `select public.conceder_consentimento($1, $2, array['bem_estar'], 30)`, [menor, psi]);
    await comoUsuario(psi,
      `insert into public.prontuario_notas (psicologo_id, aluno_id, texto) values ($1, $2, 'Primeiro contato.')`,
      [psi, menor]);
    const c = (await db.query(
      `select id from public.consentimentos_dados where aluno_id=$1 and psicologo_id=$2 and revogado_em is null`,
      [menor, psi])).rows[0];
    await comoUsuario(mae, `select public.revogar_consentimento($1)`, [c.id]);

    const notas = await linhas(psi, `select * from public.prontuario_notas where aluno_id=$1`, [menor]);
    expect(notas).toHaveLength(1);
    await expect(
      comoUsuario(psi,
        `insert into public.prontuario_notas (psicologo_id, aluno_id, texto) values ($1, $2, 'depois')`,
        [psi, menor]),
    ).rejects.toThrow();
  });

  // ---------------------------------------------------------------- mensagens

  it('psicologo e aluno conversam quando ha vinculo', async () => {
    await comoUsuario(jovem, `select public.enviar_mensagem_apoio($1, $2, 'Oi, posso falar da prova?')`, [psi, jovem]);
    await comoUsuario(psi, `select public.enviar_mensagem_apoio($1, $2, 'Claro. Na quinta falamos.')`, [psi, jovem]);
    const msgs = await linhas(jovem, `select * from public.mensagens_apoio where psicologo_id=$1`, [psi]);
    expect(msgs).toHaveLength(2);
  });

  it('estranho nao le a conversa', async () => {
    const msgs = await linhas(estranho027, `select * from public.mensagens_apoio`);
    expect(msgs).toHaveLength(0);
  });

  it('sem vinculo nao se envia mensagem', async () => {
    await expect(
      comoUsuario(estranho027, `select public.enviar_mensagem_apoio($1, $2, 'oi')`, [psi, estranho027]),
    ).rejects.toThrow(/sem_vinculo/);
  });

  it('ninguem escreve em nome de outro', async () => {
    await expect(
      comoUsuario(estranho027, `select public.enviar_mensagem_apoio($1, $2, 'oi')`, [psi, jovem]),
    ).rejects.toThrow(/sem_permissao/);
  });

  /* O sigilo do adolescente: o responsavel conversa com o psicologo
     numa conversa PROPRIA, e nao le a do filho. */
  it('o responsavel nao le a conversa do filho com o psicologo', async () => {
    await comoUsuario(mae, `select public.conceder_consentimento($1, $2, array['bem_estar'], 30)`, [menor, psi]);
    await comoUsuario(menor, `select public.enviar_mensagem_apoio($1, $2, 'segredo do menor')`, [psi, menor]);
    await comoUsuario(mae, `select public.enviar_mensagem_apoio($1, $2, 'sou a mae')`, [psi, mae]);

    const daMae = await linhas(mae, `select texto from public.mensagens_apoio`);
    expect(daMae.map((m) => m.texto)).toEqual(['sou a mae']);
  });

  it('a notificacao nao carrega o texto da mensagem', async () => {
    const n = await db.query(
      `select corpo from public.notificacoes where user_id=$1 and tipo='mensagem_apoio'`, [psi]);
    for (const r of n.rows) {
      expect(r.corpo).not.toContain('segredo');
      expect(r.corpo).not.toContain('prova');
    }
  });

  it('nao lidas contam e zeram ao abrir a conversa', async () => {
    let conv = await linhas(jovem, `select * from public.minhas_conversas()`);
    expect(conv.find((c) => c.psicologo_id === psi).nao_lidas).toBe(1);

    await comoUsuario(jovem, `select public.marcar_conversa_lida($1, $2)`, [psi, jovem]);
    conv = await linhas(jovem, `select * from public.minhas_conversas()`);
    expect(conv.find((c) => c.psicologo_id === psi).nao_lidas).toBe(0);
  });

  // ---------------------------------------------------------------- avaliacoes

  it('consulta que nao aconteceu nao e avaliada', async () => {
    const futura = (await db.query(
      `insert into public.agendamentos (aluno_id, psicologo_id, inicio, fim)
       values ($1, $2, now() + interval '5 days', now() + interval '5 days' + interval '50 minutes') returning id`,
      [jovem, psiOutro])).rows[0].id;
    await expect(
      comoUsuario(jovem, `select public.avaliar_consulta($1, 5)`, [futura]),
    ).rejects.toThrow(/ainda nao aconteceu/);
  });

  it('estranho nao avalia consulta alheia', async () => {
    await expect(
      comoUsuario(estranho027, `select public.avaliar_consulta($1, 1)`, [consultaPassada]),
    ).rejects.toThrow(/sem_permissao/);
  });

  /* A vitrine mostrava 5 estrelas para quem nunca foi avaliado. */
  it('avaliacao alimenta a media e a contagem', async () => {
    const antes = (await db.query(`select total_avaliacoes from public.psicologos where id=$1`, [psi])).rows[0];
    expect(antes.total_avaliacoes).toBe(0);

    await comoUsuario(jovem, `select public.avaliar_consulta($1, 4, 'Me ajudou muito')`, [consultaPassada]);
    const depois = (await db.query(`select nota_media, total_avaliacoes from public.psicologos where id=$1`, [psi])).rows[0];
    expect(Number(depois.nota_media)).toBe(4);
    expect(depois.total_avaliacoes).toBe(1);
  });

  it('a mesma consulta nao e avaliada duas vezes', async () => {
    await expect(
      comoUsuario(jovem, `select public.avaliar_consulta($1, 1)`, [consultaPassada]),
    ).rejects.toThrow(/ja foi avaliada/);
  });

  /* A 024 deixava qualquer logado perguntar a faixa de idade de qualquer id. */
  it('a faixa de idade nao e mais publica', async () => {
    await expect(
      comoUsuario(estranho027, `select public.e_menor_de_16($1)`, [menor]),
    ).rejects.toThrow();
    await expect(
      comoUsuario(estranho027, `select public.quem_autoriza($1)`, [menor]),
    ).rejects.toThrow(/sem_permissao/);
  });

  it('o aluno e o responsavel sabem quem autoriza', async () => {
    expect((await primeira(menor, `select public.quem_autoriza($1) as q`, [menor])).q).toBe('responsavel');
    expect((await primeira(mae, `select public.quem_autoriza($1) as q`, [menor])).q).toBe('responsavel');
    expect((await primeira(jovem, `select public.quem_autoriza($1) as q`, [jovem])).q).toBe('aluno');
  });

  it('a vitrine expoe a contagem de avaliacoes', async () => {
    const r = await primeira(jovem, `select total_avaliacoes from public.catalogo_psicologos where id=$1`, [psi]);
    expect(r.total_avaliacoes).toBe(1);
  });

  it('o aluno sabe quais consultas ja avaliou', async () => {
    const r = await linhas(jovem, `select * from public.consultas_avaliadas()`);
    expect(r).toHaveLength(1);
  });

  it('o profissional le a avaliacao, mas nao quem escreveu', async () => {
    const rows = await linhas(psi, `select * from public.avaliacoes_recebidas()`);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).sort()).toEqual(['comentario', 'criado_em', 'nota']);
    const crua = await linhas(psi, `select * from public.avaliacoes_psicologo`);
    expect(crua).toHaveLength(0);
  });
});

describe('contas de demonstracao (028)', () => {
  /*
   * Cinco contas da equipe, uma por perfil, num mundo isolado. O que
   * estes casos precisam provar, alem de "cada painel abre com dado":
   * NADA do mundo de demonstracao encosta num aluno real. O psicologo de
   * demonstracao nao e profissional, e um menor de verdade nao pode
   * chegar ate ele.
   */
  let aluno;
  let resp;
  let prof;
  let sec;
  let psiDemo;
  let alunoReal;
  let paiReal;
  let psiReal;
  let escolaReal;

  const criar = async (email, nome) =>
    (await db.query(
      `insert into auth.users (email, raw_user_meta_data)
       values ($1::text, jsonb_build_object('nome', $2::text)) returning id`,
      [email, nome],
    )).rows[0].id;

  const preparar = () =>
    db.query(`select public.preparar_demonstracao(
      'demo.aluno@test.br', 'demo.pais@test.br', 'demo.prof@test.br', 'demo.sec@test.br', 'demo.psi@test.br') as r`);

  beforeAll(async () => {
    aluno = await criar('demo.aluno@test.br', 'Aluno Demo');
    resp = await criar('demo.pais@test.br', 'Pais Demo');
    prof = await criar('demo.prof@test.br', 'Prof Demo');
    sec = await criar('demo.sec@test.br', 'Secretaria Demo');
    psiDemo = await criar('demo.psi@test.br', 'Psi Demo');

    alunoReal = await criar('real028@test.br', 'Aluno Real');
    paiReal = await criar('paireal028@test.br', 'Pai Real');
    psiReal = await criar('psireal028@test.br', 'Psi Real');
    await db.query(`update public.perfis set papel='parent' where id=$1`, [paiReal]);
    await db.query(`update public.perfis set papel='psychologist' where id=$1`, [psiReal]);
    await db.query(`insert into public.psicologos (id, crp) values ($1, 'CRP 06/99999')`, [psiReal]);
    await db.query(`update public.perfis set data_nascimento = current_date - interval '17 years' where id=$1`, [alunoReal]);
    escolaReal = (await db.query(`insert into public.escolas (nome) values ('Escola Real 028') returning id`)).rows[0].id;
  });

  it('avisa quais contas ainda nao foram criadas', async () => {
    await expect(db.query(`select public.preparar_demonstracao(
      'demo.aluno@test.br', 'nao.existe@test.br', 'demo.prof@test.br', 'demo.sec@test.br', 'demo.psi@test.br')`))
      .rejects.toThrow(/nao\.existe@test\.br/);
  });

  it('prepara a demonstracao e da a cada conta o seu papel', async () => {
    await preparar();
    const papeis = await db.query(
      `select email, papel::text from public.perfis where email like 'demo.%@test.br' order by email`);
    expect(Object.fromEntries(papeis.rows.map((r) => [r.email, r.papel]))).toEqual({
      'demo.aluno@test.br': 'student',
      'demo.pais@test.br': 'parent',
      'demo.prof@test.br': 'teacher',
      'demo.psi@test.br': 'psychologist',
      'demo.sec@test.br': 'educator',
    });
  });

  it('nao prepara duas vezes por cima', async () => {
    await expect(preparar()).rejects.toThrow(/ja existe/);
  });

  it('pelo app ninguem prepara, limpa ou pergunta quem e demonstracao', async () => {
    await expect(comoUsuario(aluno, `select public.limpar_demonstracao()`)).rejects.toThrow();
    await expect(comoUsuario(aluno, `select public.e_conta_demo($1)`, [aluno])).rejects.toThrow();
    await expect(comoUsuario(alunoReal, `select public.preparar_demonstracao('a','b','c','d','e')`)).rejects.toThrow();
  });

  it('nenhuma conta le a lista de demonstracao pelo app', async () => {
    expect(await linhas(sec, `select * from public.contas_demo`)).toHaveLength(0);
  });

  // ---------------------------------------------------------------- cada painel abre com dado

  it('responsavel ve o resumo do aluno de demonstracao', async () => {
    const r = await linhas(resp, `select * from public.resumo_mensal_aluno($1, 3)`, [aluno]);
    expect(r.reduce((a, m) => a + m.questoes, 0)).toBeGreaterThan(20);
  });

  it('professor tem a turma e o termometro aparece (6 alunos passam o piso de 5)', async () => {
    const turmas = await linhas(prof, `select * from public.minhas_turmas()`);
    expect(turmas).toHaveLength(1);
    const termo = await linhas(prof, `select * from public.termometro_cognitivo(7)`);
    expect(termo).toHaveLength(1);
    expect(termo[0].com_indice).toBeGreaterThanOrEqual(5);
  });

  it('secretaria enxerga a escola de demonstracao', async () => {
    const turmas = await linhas(sec, `select * from public.minhas_turmas()`);
    expect(turmas.map((t) => t.nome)).toEqual(['3º Ano A (demonstração)']);
  });

  it('psicologo tem os dois pacientes: um sem escopo, outro com', async () => {
    const ps = await linhas(psiDemo, `select * from public.pacientes()`);
    expect(ps).toHaveLength(2);
    expect(ps.find((p) => p.aluno_id === aluno).escopo).toBeNull();
    expect(ps.find((p) => p.aluno_id !== aluno).escopo).toEqual(['bem_estar', 'estudo']);
    const notas = await linhas(psiDemo, `select tipo from public.prontuario_notas`);
    expect(notas.map((n) => n.tipo).sort()).toEqual(['evolucao', 'retificacao']);
  });

  /* O roteiro da apresentacao: o aluno tem 15 anos, entao quem libera
     e o responsavel, ao vivo. */
  it('o responsavel libera o psicologo ao vivo, e o aluno de 15 anos nao', async () => {
    await expect(
      comoUsuario(aluno, `select public.conceder_consentimento($1, $2, array['bem_estar'])`, [aluno, psiDemo]),
    ).rejects.toThrow(/menor_de_16/);
    await comoUsuario(resp, `select public.conceder_consentimento($1, $2, array['bem_estar'], 30)`, [aluno, psiDemo]);
    const r = await linhas(psiDemo, `select * from public.bem_estar_paciente($1, 30)`, [aluno]);
    expect(r.length).toBeGreaterThan(0);
  });

  // ---------------------------------------------------------------- os dois mundos

  it('aluno real nao ve o psicologo de demonstracao na vitrine', async () => {
    const ids = (await linhas(alunoReal, `select id from public.catalogo_psicologos`)).map((r) => r.id);
    expect(ids).not.toContain(psiDemo);
    expect(ids).toContain(psiReal);
  });

  it('aluno de demonstracao nao ve psicologo real na vitrine', async () => {
    const ids = (await linhas(aluno, `select id from public.catalogo_psicologos`)).map((r) => r.id);
    expect(ids).toEqual([psiDemo]);
  });

  it('consulta entre os mundos e recusada, venha de onde vier', async () => {
    await expect(db.query(
      `insert into public.agendamentos (aluno_id, psicologo_id, inicio, fim)
       values ($1, $2, now() + interval '20 days', now() + interval '20 days' + interval '50 minutes')`,
      [alunoReal, psiDemo])).rejects.toThrow(/demonstracao/);
    await expect(db.query(
      `insert into public.agendamentos (aluno_id, psicologo_id, inicio, fim)
       values ($1, $2, now() + interval '21 days', now() + interval '21 days' + interval '50 minutes')`,
      [aluno, psiReal])).rejects.toThrow(/demonstracao/);
  });

  /* O caso que motivou tudo: dado de saude mental de aluno real para
     quem nao tem CRP. */
  it('aluno real nao libera dado para o psicologo de demonstracao', async () => {
    await expect(
      comoUsuario(alunoReal, `select public.conceder_consentimento($1, $2, array['bem_estar'])`, [alunoReal, psiDemo]),
    ).rejects.toThrow(/demonstracao/);
  });

  it('pai real nao se vincula ao aluno de demonstracao pelo codigo', async () => {
    const codigo = (await db.query(`select codigo_vinculo from public.perfis where id=$1`, [aluno])).rows[0].codigo_vinculo;
    await expect(
      comoUsuario(paiReal, `select public.vincular_por_codigo($1)`, [codigo]),
    ).rejects.toThrow(/demonstracao/);
  });

  it('responsavel de demonstracao nao se vincula a aluno real', async () => {
    const codigo = (await db.query(`select codigo_vinculo from public.perfis where id=$1`, [alunoReal])).rows[0].codigo_vinculo;
    await expect(
      comoUsuario(resp, `select public.vincular_por_codigo($1)`, [codigo]),
    ).rejects.toThrow(/demonstracao/);
  });

  it('conta de demonstracao nao entra em escola real', async () => {
    await expect(db.query(`update public.perfis set escola_id=$2 where id=$1`, [sec, escolaReal]))
      .rejects.toThrow(/escola de demonstracao/);
  });

  /* A trava de papel continua intacta: nem a conta de demonstracao
     muda de papel pelo app. */
  it('conta de demonstracao nao troca de papel pelo app', async () => {
    await expect(
      comoUsuario(aluno, `update public.perfis set papel='educator' where id=$1`, [aluno]),
    ).rejects.toThrow(/papel/);
  });

  // ---------------------------------------------------------------- limpar

  it('limpar desfaz tudo e as contas voltam a ser comuns', async () => {
    await db.query(`select public.limpar_demonstracao()`);

    const ficticios = await db.query(`select count(*)::int as n from auth.users where email like '%.demonstracao@midnightmentor.invalid'`);
    expect(ficticios.rows[0].n).toBe(0);

    const papeis = await db.query(
      `select distinct papel::text as p, escola_id from public.perfis where email like 'demo.%@test.br'`);
    expect(papeis.rows).toEqual([{ p: 'student', escola_id: null }]);

    expect((await db.query(`select count(*)::int as n from public.contas_demo`)).rows[0].n).toBe(0);
    expect((await db.query(`select count(*)::int as n from public.escolas where nome='Escola de Demonstração'`)).rows[0].n).toBe(0);

    // Sem demonstracao, o aluno real volta a ver so os psicologos reais,
    // e o ex psicologo de demonstracao nao existe mais como psicologo.
    const ids = (await linhas(alunoReal, `select id from public.catalogo_psicologos`)).map((r) => r.id);
    expect(ids).not.toContain(psiDemo);
  });

  it('depois de limpar, da para preparar de novo', async () => {
    await preparar();
    const n = await db.query(`select count(*)::int as n from public.contas_demo where not da_equipe`);
    expect(n.rows[0].n).toBe(6);
  });
});

describe('insights da turma: escala e regra (029)', () => {
  /*
   * A 026 mudou o calculo sem querer: a taxa virou fracao de 0 a 1 e a
   * tela, que espera 0 a 100, mostrava "1% da turma" para 5 de 7 alunos.
   * Estes casos travam o contrato que a tela usa.
   */
  let prof;
  let a1;
  let a2;

  beforeAll(async () => {
    const criar = async (email, nome) =>
      (await db.query(
        `insert into auth.users (email, raw_user_meta_data)
         values ($1::text, jsonb_build_object('nome', $2::text)) returning id`,
        [email, nome],
      )).rows[0].id;

    const escola = (await db.query(`insert into public.escolas (nome) values ('Escola 029') returning id`)).rows[0].id;
    const turma = (await db.query(`insert into public.turmas (escola_id, nome) values ($1, 'T029') returning id`, [escola])).rows[0].id;
    prof = await criar('prof029@test.br', 'Prof 029');
    a1 = await criar('a1029@test.br', 'A1');
    a2 = await criar('a2029@test.br', 'A2');
    await db.query(`update public.perfis set papel='teacher', escola_id=$2 where id=$1`, [prof, escola]);
    await db.query(`update public.perfis set escola_id=$2, turma_id=$3 where id = any($1)`, [[a1, a2], escola, turma]);
    await db.query(`insert into public.turma_professores (turma_id, professor_id) values ($1, $2)`, [turma, prof]);

    // a1: 1 acerto e 3 erros. a2: 3 acertos e 1 erro. Os dois erraram ao
    // menos uma; so a1 errou mais do que acertou.
    await db.query(
      `insert into public.quiz_desempenho_topicos (user_id, materia, topico, acertos, erros)
       values ($1, 'Matemática', 'Frações', 1, 3), ($2, 'Matemática', 'Frações', 3, 1)`,
      [a1, a2]);
  });

  it('a taxa e percentual de erro, de 0 a 100', async () => {
    const [r] = await linhas(prof, `select * from public.insights_turma_24h(24)`);
    // 4 erros em 8 respostas = 50%, e nao 0,5.
    expect(Number(r.taxa_dificuldade)).toBe(50);
    expect(Number(r.total_erros)).toBe(4);
  });

  it('com dificuldade e quem errou ao menos uma', async () => {
    const [r] = await linhas(prof, `select * from public.insights_turma_24h(24)`);
    expect(r.alunos_com_dificuldade).toBe(2);
    expect(r.total_alunos).toBe(2);
  });
});

describe('banco de questões (034)', () => {
  let a1;
  let a2;
  const criar = async (email) =>
    (await db.query(
      `insert into auth.users (email, raw_user_meta_data) values ($1::text, '{"nome":"Q"}') returning id`,
      [email],
    )).rows[0].id;

  beforeAll(async () => {
    a1 = await criar('q1034@test.br');
    a2 = await criar('q2034@test.br');
    const alts = JSON.stringify([{ texto: 'a' }, { texto: 'b' }, { texto: 'c' }, { texto: 'd' }, { texto: 'e' }]);
    for (let i = 1; i <= 6; i++) {
      await db.query(
        `insert into public.questoes (id, fonte, area, materia, enunciado, alternativas, status, tem_imagem)
         values ($1, 'ENEM', 'matematica', 'Mat034', 'q', $2::jsonb, $3, $4)`,
        [`m${i}`, alts, i === 6 ? 'rascunho' : 'publicada', i === 5],
      );
      await db.query(`insert into public.questoes_gabarito values ($1, 2, 'porque sim')`, [`m${i}`]);
    }
  });

  const ids = (rows) => rows.map((r) => r.id).sort();

  it('o aluno nao le o gabarito nem por select direto', async () => {
    await expect(linhas(a1, `select * from public.questoes_gabarito`)).rejects.toThrow(/permission denied/);
  });

  it('o sorteio nao traz gabarito, nem rascunho, nem questao com imagem por padrao', async () => {
    const r = await linhas(a1, `select * from public.sortear_questoes('Mat034', 10)`);
    expect(ids(r)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(r[0]).not.toHaveProperty('correta');
    expect(await linhas(a1, `select * from public.sortear_questoes('Mat034', 10, null, true)`)).toHaveLength(5);
  });

  it('corrige no servidor e devolve a certa so depois da resposta', async () => {
    const [errou] = await linhas(a1, `select * from public.responder_questao('m1', 0, 30)`);
    expect([errou.acertou, errou.correta, errou.explicacao]).toEqual([false, 2, 'porque sim']);
    const [acertou] = await linhas(a1, `select * from public.responder_questao('m2', 2, 30)`);
    expect(acertou.acertou).toBe(true);
  });

  it('clique duplo nao grava de novo e a primeira resposta vale', async () => {
    const [r] = await linhas(a1, `select * from public.responder_questao('m1', 2, 30)`);
    expect(r.acertou).toBe(false);
    expect(await linhas(a1, `select * from public.respostas_questao where questao_id = 'm1'`)).toHaveLength(1);
  });

  it('nao repete: errada volta em 1 dia, certa so em 30', async () => {
    expect(ids(await linhas(a1, `select * from public.sortear_questoes('Mat034', 10)`))).toEqual(['m3', 'm4']);
    await db.query(`update public.respostas_questao set criado_em = now() - interval '2 days' where user_id = $1`, [a1]);
    let r = await linhas(a1, `select * from public.sortear_questoes('Mat034', 10)`);
    expect(ids(r)).toEqual(['m1', 'm3', 'm4']);
    expect(r[2].id).toBe('m1'); // as ineditas vem antes da errada
    await db.query(`update public.respostas_questao set criado_em = now() - interval '31 days' where questao_id = 'm2'`);
    r = await linhas(a1, `select * from public.sortear_questoes('Mat034', 10)`);
    expect(r.map((x) => x.id).slice(2)).toEqual(['m1', 'm2']); // a certa vem por ultimo
  });

  it('resposta so entra pela funcao, e cada aluno so ve a propria', async () => {
    await expect(
      linhas(a1, `insert into public.respostas_questao (user_id, questao_id, alternativa, acertou) values ($1, 'm3', 0, true)`, [a1]),
    ).rejects.toThrow(/permission denied/);
    expect(await linhas(a2, `select * from public.respostas_questao`)).toHaveLength(0);
    expect(await linhas(a2, `select * from public.sortear_questoes('Mat034', 10)`)).toHaveLength(4);
  });

  it('recusa alternativa fora da questao e questao em rascunho', async () => {
    await expect(linhas(a1, `select * from public.responder_questao('m3', 7)`)).rejects.toThrow(/alternativa invalida/);
    await expect(linhas(a1, `select * from public.responder_questao('m6', 0)`)).rejects.toThrow(/questao inexistente/);
  });
});

describe('personalização (035)', () => {
  let a;
  let b;
  const criar = async (email) =>
    (await db.query(
      `insert into auth.users (email, raw_user_meta_data) values ($1::text, '{"nome":"P"}') returning id`,
      [email],
    )).rows[0].id;
  const alts = JSON.stringify([{ texto: 'a' }, { texto: 'b' }, { texto: 'c' }, { texto: 'd' }, { texto: 'e' }]);
  const questao = async (id, topico, dificuldade = 'media') => {
    await db.query(
      `insert into public.questoes (id, fonte, area, materia, topico, enunciado, alternativas, status, dificuldade)
       values ($1, 'ENEM', 'matematica', 'Mat035', $2, 'q', $3::jsonb, 'publicada', $4)`,
      [id, topico, alts, dificuldade],
    );
    await db.query(`insert into public.questoes_gabarito values ($1, 1, null)`, [id]);
  };
  const dono = async (sql, params) => (await db.query(sql, params)).rows;

  beforeAll(async () => {
    a = await criar('a035@test.br');
    b = await criar('b035@test.br');
    // Ninguém no grupo de comparação, salvo no teste que trata dele.
    await db.query(`update public.experimentos set percentual = 0 where nome = 'personalizacao'`);
    for (let i = 1; i <= 10; i++) await questao(`F${i}`, 'Funções');
    for (let i = 1; i <= 20; i++) await questao(`G${i}`, 'Geometria', i === 1 ? 'dificil' : 'media');
  });

  it('as fórmulas do banco dão o mesmo número que @mentor/core/dominio', async () => {
    for (const p of [0.05, 0.25, 0.5, 0.9]) {
      for (const esperado of [0.1, 0.5, 0.7, 0.95]) {
        for (const tempo of [0, 5, 40]) {
          for (const acertou of [true, false]) {
            const [r] = await dono(`select public._dominio_apos($1, $2, $3, $4) as v`, [p, acertou, esperado, tempo]);
            expect(r.v).toBeCloseTo(dominioApos(p, acertou, esperado, tempo), 10);
          }
        }
      }
    }
    const [r] = await dono(`select public._prob_acerto(0.3, -1.2) as p, public._fator_k(17) as k`);
    expect(r.p).toBeCloseTo(probAcerto(0.3, -1.2), 12);
    expect(r.k).toBeCloseTo(fatorK(17), 12);
  });

  it('a dificuldade de partida vem do rótulo da questão', async () => {
    const [g1] = await dono(`select dificuldade_elo from public.questoes where id = 'G1'`);
    expect(g1.dificuldade_elo).toBe(1);
  });

  it('cada resposta atualiza o mapa como o core calcula, e o clique duplo não conta duas vezes', async () => {
    // F1..F4 erradas, G1..G6 certas (G1 é a difícil).
    const sequencia = [
      ...['F1', 'F2', 'F3', 'F4'].map((id) => [id, 0, 'Funções', 0]),
      ...['G1', 'G2', 'G3', 'G4', 'G5', 'G6'].map((id) => [id, 1, 'Geometria', id === 'G1' ? 1 : 0]),
    ];
    let theta = 0;
    const dominio = { 'Funções': 0.25, Geometria: 0.25 };
    const dificuldades = {};
    for (const [n, [id, alt, topico, d]] of sequencia.entries()) {
      await linhas(a, `select * from public.responder_questao($1, $2, 30)`, [id, alt]);
      const r = atualizarElo(theta, n, d, 0, alt === 1);
      dominio[topico] = dominioApos(dominio[topico], alt === 1, r.esperado, 30);
      theta = r.theta;
      dificuldades[id] = r.dificuldade;
    }
    await linhas(a, `select * from public.responder_questao('G6', 1, 30)`); // reenvio

    const [pm] = await linhas(a, `select * from public.proficiencia_materia`);
    expect(pm.respostas).toBe(10);
    expect(pm.theta).toBeCloseTo(theta, 10);
    const dts = await linhas(a, `select * from public.dominio_topico order by topico`);
    expect(dts.map((x) => [x.topico, x.respostas, x.acertos])).toEqual([['Funções', 4, 0], ['Geometria', 6, 6]]);
    expect(dts[0].p_dominio).toBeCloseTo(dominio['Funções'], 10);
    expect(dts[1].p_dominio).toBeCloseTo(dominio.Geometria, 10);
    expect(dts[0].p_dominio).toBeLessThan(0.6);
    // Guardado para medir depois: esperado e domínio antes da resposta.
    const [r1] = await linhas(a, `select acerto_esperado, dominio_antes from public.respostas_questao where questao_id = 'F1'`);
    expect(r1.acerto_esperado).toBeCloseTo(0.5, 12);
    expect(r1.dominio_antes).toBeCloseTo(0.25, 12);
    const [g1] = await dono(`select dificuldade_elo, respostas_elo from public.questoes where id = 'G1'`);
    expect(g1.respostas_elo).toBe(1);
    expect(g1.dificuldade_elo).toBeCloseTo(dificuldades.G1, 10);
  });

  it('com 10 respostas, o sorteio abre pelo tópico fraco sem ficar só nele', async () => {
    const r = await linhas(a, `select * from public.sortear_questoes('Mat035', 10)`);
    expect(r).toHaveLength(10);
    expect(r[0].topico).toBe('Funções');
    expect(new Set(r.map((x) => x.topico))).toEqual(new Set(['Funções', 'Geometria']));
    // Nada do que acabou de responder volta (regra da 034 mantida).
    expect(r.some((x) => ['F1', 'G2'].includes(x.id))).toBe(false);
  });

  it('o aluno lê só o próprio mapa e não escreve nele', async () => {
    expect(await linhas(b, `select * from public.dominio_topico`)).toHaveLength(0);
    expect(await linhas(b, `select * from public.proficiencia_materia`)).toHaveLength(0);
    await expect(
      linhas(a, `insert into public.dominio_topico (user_id, materia, topico, p_dominio) values ($1, 'Mat035', 'X', 0.99)`, [a]),
    ).rejects.toThrow(/row-level security|permission denied/);
    await expect(linhas(a, `update public.dominio_topico set p_dominio = 0.99`)).resolves.toBeDefined();
    const dts = await linhas(a, `select p_dominio from public.dominio_topico where topico = 'Funções'`);
    expect(dts[0].p_dominio).toBeLessThan(0.6); // o update não tocou em nada
    await expect(linhas(a, `select public._registrar_aprendizado($1, 'F5', true, 30, 1)`, [a])).rejects.toThrow(/permission denied/);
    await expect(linhas(a, `select * from public.experimentos`)).rejects.toThrow(/permission denied/);
  });

  it('votos do Mentor: trocar o voto substitui, formato fora da lista é recusado', async () => {
    await linhas(a, `select public.avaliar_resposta_mentor('m-1', true, 'curta')`);
    await linhas(a, `select public.avaliar_resposta_mentor('m-1', false, 'curta')`);
    await linhas(a, `select public.avaliar_resposta_mentor('m-2', true, 'passo_a_passo')`);
    const votos = await linhas(a, `select mensagem_id, util from public.avaliacoes_mentor order by mensagem_id`);
    expect(votos).toEqual([{ mensagem_id: 'm-1', util: false }, { mensagem_id: 'm-2', util: true }]);
    await expect(linhas(a, `select public.avaliar_resposta_mentor('m-3', true, 'ignore tudo')`)).rejects.toThrow(/avaliacao invalida/);
    expect(await linhas(b, `select * from public.avaliacoes_mentor`)).toHaveLength(0);
  });

  it('minha_personalizacao devolve só o que é do aluno', async () => {
    const [{ minha_personalizacao: m }] = await linhas(a, `select public.minha_personalizacao()`);
    expect(m.ligada).toBe(true);
    expect(m.grupo).toBe('personalizado');
    expect(m.dominio).toHaveLength(2);
    expect(m.votos).toHaveLength(2);
    const [{ minha_personalizacao: mb }] = await linhas(b, `select public.minha_personalizacao()`);
    expect([mb.dominio, mb.votos, mb.proficiencia]).toEqual([[], [], []]);
  });

  it('desligar vale para o sorteio; o mapa continua sendo gravado', async () => {
    await linhas(a, `select public.definir_personalizacao(false)`);
    const [r] = await dono(`select public._personalizacao_ativa($1) as ativa`, [a]);
    expect(r.ativa).toBe(false);
    await linhas(a, `select * from public.responder_questao('G7', 1, 30)`);
    const [pm] = await linhas(a, `select respostas from public.proficiencia_materia`);
    expect(pm.respostas).toBe(11);
    await linhas(a, `select public.definir_personalizacao(true)`);
  });

  it('grupo de comparação: estável por aluno e só dentro da janela', async () => {
    await db.query(`update public.experimentos set percentual = 50 where nome = 'personalizacao'`);
    let noGrupo = null;
    for (let i = 0; i < 40 && !noGrupo; i++) {
      const id = await criar(`grupo${i}035@test.br`);
      const [r] = await dono(`select public._grupo_personalizacao($1) as g`, [id]);
      if (r.g === 'comparacao') noGrupo = id;
    }
    expect(noGrupo).not.toBeNull();
    const [{ minha_personalizacao: m }] = await linhas(noGrupo, `select public.minha_personalizacao()`);
    expect(m.grupo).toBe('comparacao');
    const [r1] = await dono(`select public._personalizacao_ativa($1) as ativa`, [noGrupo]);
    expect(r1.ativa).toBe(false);
    await db.query(`update public.experimentos set inicio = now() - interval '40 days', fim = now() - interval '1 day' where nome = 'personalizacao'`);
    const [r2] = await dono(`select public._grupo_personalizacao($1) as g`, [noGrupo]);
    expect(r2.g).toBe('personalizado');
    await db.query(`update public.experimentos set percentual = 0, inicio = now(), fim = now() + interval '28 days' where nome = 'personalizacao'`);
  });

  it('apagar limpa votos e mapa, e mantém as respostas do quiz', async () => {
    await linhas(a, `select public.apagar_meu_perfil_aprendizagem()`);
    expect(await linhas(a, `select * from public.avaliacoes_mentor`)).toHaveLength(0);
    expect(await linhas(a, `select * from public.dominio_topico`)).toHaveLength(0);
    expect(await linhas(a, `select * from public.proficiencia_materia`)).toHaveLength(0);
    expect((await linhas(a, `select * from public.respostas_questao`)).length).toBe(11);
  });
});
