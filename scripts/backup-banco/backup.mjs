// Backup do banco de produção. SÓ LEITURA: tudo roda em uma transação
// "read only", então o próprio Postgres recusa qualquer alteração.
// Uso: ver README.md nesta pasta. Os arquivos têm dados pessoais: não commitar.
import pg from 'pg';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { createHash, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const PROJETO = 'pdjmjwwhggpqqsimwdou';
// Ordem de inserção: pais antes dos filhos.
const TABELAS_APP = [
  'alunos', 'aula_slots', 'student_schedules', 'registros', 'pagamentos',
  'matriculas', 'ferias_professor', 'ausencias_professor', 'config',
];

export async function fazerBackup(client, dir) {
  await client.query('begin transaction isolation level repeatable read read only');
  try {
    // Com row_security off, o Postgres dá erro em vez de esconder linhas.
    await client.query('set local row_security = off');
    await client.query("set local search_path = ''");
    const { rows: tabs } = await client.query(
      `select c.relname as nome, format('%I.%I', n.nspname, c.relname) as ref
         from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' order by 1`);
    const faltando = TABELAS_APP.filter((t) => !tabs.some((x) => x.nome === t));
    if (faltando.length) throw new Error(`Tabelas não encontradas: ${faltando.join(', ')}`);

    // O banco devolve cada linha como texto JSON: números e datas saem exatos.
    const dados = {};
    const contagem = {};
    for (const { nome, ref } of tabs) {
      const linhas = (await client.query(`select pg_catalog.to_jsonb(t)::text as j from ${ref} t`)).rows.map((r) => r.j);
      const total = Number((await client.query(`select pg_catalog.count(*) as n from ${ref}`)).rows[0].n);
      if (total !== linhas.length) throw new Error(`Contagem diferente em ${nome}`);
      dados[nome] = linhas;
      contagem[nome] = total;
    }
    const estrutura = {
      funcoes: (await client.query(
        `select p.oid::regprocedure::text as nome, pg_catalog.pg_get_functiondef(p.oid) as sql, p.proacl::text as permissoes
           from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' order by 1`)).rows,
      triggers: (await client.query(
        `select tgrelid::regclass::text as tabela, pg_catalog.pg_get_triggerdef(oid) as sql
           from pg_catalog.pg_trigger where not tgisinternal order by 1, 2`)).rows,
      policies: (await client.query(`select * from pg_catalog.pg_policies where schemaname = 'public' order by tablename, policyname`)).rows,
      colunas: (await client.query(
        `select table_name, column_name, data_type, is_nullable, column_default
           from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position`)).rows,
    };
    await client.query('commit');

    const tag = `$b${randomBytes(8).toString('hex')}$`;
    const restaurar = [
      '-- ATENÇÃO: substitui os dados de TODAS as contas pelos deste backup.',
      '-- Tudo o que foi salvo depois dele se perde. Só rodar em emergência.',
      'begin;',
      ...[...TABELAS_APP].reverse().map((t) => `delete from public.${t};`),
      ...TABELAS_APP.map((t) =>
        `insert into public.${t} select * from jsonb_populate_recordset(null::public.${t}, ${tag}[${dados[t].join(',\n')}]${tag}::jsonb);`),
      'commit;', '',
    ].join('\n');

    const arquivos = {
      'dados.json': `{${Object.entries(dados).map(([t, l]) => `${JSON.stringify(t)}:[${l.join(',\n')}]`).join(',\n')}}`,
      'estrutura.json': JSON.stringify(estrutura, null, 2),
      'restaurar.sql': restaurar,
    };
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const resumo = { feitoEm: new Date().toISOString(), contagem, sha256: {} };
    for (const [nome, conteudo] of Object.entries(arquivos)) {
      const arq = path.join(dir, nome);
      fs.writeFileSync(arq, conteudo, { mode: 0o600, flag: 'wx' });
      const lido = fs.readFileSync(arq, 'utf8');
      if (lido !== conteudo) throw new Error(`Falha ao conferir ${nome}`);
      resumo.sha256[nome] = createHash('sha256').update(lido).digest('hex');
    }
    const relido = JSON.parse(fs.readFileSync(path.join(dir, 'dados.json'), 'utf8'));
    for (const t in contagem) if (relido[t].length !== contagem[t]) throw new Error(`Arquivo incompleto: ${t}`);
    // Escrito por último: sem resumo.json, o backup não terminou.
    fs.writeFileSync(path.join(dir, 'resumo.json'), JSON.stringify(resumo, null, 2), { mode: 0o600, flag: 'wx' });
    return resumo;
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  }
}

function perguntar(texto, oculto = false) {
  return new Promise((ok) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.question(texto, (r) => { rl.close(); if (oculto) process.stdout.write('\n'); ok(r.trim()); });
    if (oculto) rl._writeToOutput = () => {};
  });
}

async function principal() {
  if (!process.stdin.isTTY) throw new Error('Rode em um terminal.');
  const cert = process.argv[2] ?? path.join(os.homedir(), 'Downloads', 'prod-ca-2021.crt');
  if (!fs.existsSync(cert)) throw new Error(`Certificado do Supabase não encontrado em ${cert} (veja o README).`);

  const texto = await perguntar('Cole o endereço do "Session pooler" (com [YOUR-PASSWORD], sem a senha):\n> ');
  const m = texto.match(/^postgres(?:ql)?:\/\/([^:@/]+)(?::(.*))?@([^:@/]+):(\d+)\/([^?]+)/);
  if (!m) throw new Error('Endereço não reconhecido.');
  const [, user, , host, port, database] = m;
  if (!`${user}@${host}`.includes(PROJETO)) throw new Error('Esse endereço é de outro projeto.');
  const password = await perguntar('Senha do banco (não aparece na tela): ', true);

  const client = new pg.Client({
    user, host, port: Number(port), database, password,
    ssl: { ca: fs.readFileSync(cert, 'utf8'), rejectUnauthorized: true },
    connectionTimeoutMillis: 15000,
  });
  await client.connect();
  try {
    const nome = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(os.homedir(), 'Backups', 'controle-personal', nome);
    console.log('Lendo os dados…');
    const r = await fazerBackup(client, dir);
    console.table(r.contagem);
    console.log(`Backup concluído e conferido em:\n${dir}`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  principal().catch((e) => { console.error(`\nBackup NÃO concluído: ${e.message}`); process.exitCode = 1; });
}
