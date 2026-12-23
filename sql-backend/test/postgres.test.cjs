const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { readdirSync, readFileSync } = require('node:fs');
const { randomBytes } = require('node:crypto');
const { test } = require('node:test');
const { Client, escapeIdentifier } = require('pg');
const request = require('supertest');
const { NestFactory } = require('@nestjs/core');
const { ValidationPipe } = require('@nestjs/common');

const suffix = randomBytes(6).toString('hex');
const appDb = 'platform_' + suffix;
const database = 'Practice-' + suffix;
const connection = 'postgresql://postgres:postgres@127.0.0.1:55433/';
const password = randomBytes(24).toString('hex');
const tutorKey = randomBytes(16).toString('hex');

Object.assign(process.env, {
  DATABASE_URL: connection + appDb,
  DB_HOST: '127.0.0.1', DB_PORT: '55433', DB_USER: 'postgres', DB_PASSWORD: 'postgres',
  JWT_SECRET: randomBytes(32).toString('hex'), JWT_EXPIRATION_TIME: '1h',
  TUTOR_REGISTRATION_KEY: tutorKey, OPENAI_API_KEY: '',
  ADMIN_EMAIL: 'seed@example.org', ADMIN_NAME: 'Test Admin',
});

function seed(value) {
  // Prisma loads .env and fills in unset variables, so a missing password has to be empty.
  const env = { ...process.env, ADMIN_PASSWORD: value ?? '' };
  return spawnSync(process.execPath, ['-r', 'ts-node/register/transpile-only', 'prisma/seed.ts'],
    { env, encoding: 'utf8' });
}

test('Nest API with PostgreSQL', async (t) => {
  const admin = new Client({ connectionString: connection + 'postgres' });
  await admin.connect();
  let app, prisma;

  async function exists(name) {
    const result = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    return result.rowCount === 1;
  }

  t.after(async () => {
    try {
      await app?.close();
      await prisma?.$disconnect();
      if (created) await cleanup();
    } finally {
      await admin.end();
    }
  });

  async function cleanup() {
    const leftovers = await admin.query(
      'SELECT datname FROM pg_database WHERE datname = $1 OR starts_with(datname, $2) OR datname = $3',
      [database, database + '_copy_', appDb],
    );
    for (const { datname } of leftovers.rows) {
      await admin.query('DROP DATABASE ' + escapeIdentifier(datname) + ' WITH (FORCE)');
    }
  }

  let created = false;
  await admin.query('CREATE DATABASE ' + escapeIdentifier(appDb));
  created = true;
  const schema = new Client({ connectionString: process.env.DATABASE_URL });
  await schema.connect();
  try {
    const migrations = readdirSync('prisma/migrations').filter(name => /^\d+_/.test(name)).sort();
    for (const migration of migrations) {
      await schema.query(readFileSync(`prisma/migrations/${migration}/migration.sql`, 'utf8'));
    }
  } finally {
    await schema.end();
  }
  const { AppModule } = require('../dist/app.module');
  const { PrismaService } = require('../dist/prisma/prisma.service');
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  prisma = app.get(PrismaService);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }));
  await app.init();
  const api = request(app.getHttpServer());

  async function login(email) {
    const { body } = await api.post('/auth/login').send({ email, password }).expect(201);
    return 'Bearer ' + body.access_token;
  }

  await t.test('rejects missing and example passwords before inserting a user', async () => {
    for (const value of [undefined, 'replace-before-seeding']) {
      const result = seed(value);
      assert.equal(await prisma.user.count(), 0);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /ADMIN_PASSWORD/);
    }
  });

  await t.test('the configured administrator can sign in', async () => {
    const result = seed(password);
    assert.equal(result.status, 0, result.stderr);
    const token = await login(process.env.ADMIN_EMAIL);
    const { body } = await api.get('/auth/profile').set('Authorization', token).expect(200);
    assert.equal(body.user.role, 'ADMIN');
    assert.equal(body.user.name, process.env.ADMIN_NAME);
  });

  async function register(name, key) {
    const email = name + '@example.org';
    await api.post('/auth/register').send({ email, name, password, tutorKey: key }).expect(201);
    return login(email);
  }
  const owner = await register('owner', tutorKey);
  const other = await register('other', tutorKey);
  const student = await register('student');

  await t.test('banning a user does not return the password hash', async () => {
    const administrator = await login(process.env.ADMIN_EMAIL);
    const { id } = await prisma.user.findUniqueOrThrow({ where: { email: 'student@example.org' } });
    for (const [action, isBanned] of [['ban', true], ['unban', false]]) {
      const { body } = await api.patch('/auth/users/' + id + '/' + action)
        .set('Authorization', administrator).expect(200);
      assert.equal(body.isBanned, isBanned);
      assert.equal('passwordHash' in body, false);
    }
  });

  await api.post('/sql/create-database').set('Authorization', owner).send({
    dbName: database,
    sqlScript: 'CREATE TABLE items (id int); INSERT INTO items VALUES (7); CREATE SEQUENCE numbers;',
  }).expect(201);
  assert.ok(await exists(database));

  async function worksheet(title) {
    const { body } = await api.post('/worksheets').set('Authorization', owner).send({
      database, title,
      tasks: [{ title: 'Read items', description: 'List all items', taskType: 'SQL', orderIndex: 1 }],
    }).expect(201);
    return body;
  }
  const first = await worksheet('First');
  const second = await worksheet('Second');
  const id = second.tasks[0].id;

  for (const action of ['update', 'delete']) {
    await t.test('cannot ' + action + ' a task through another worksheet', async () => {
      const before = await prisma.task.findUniqueOrThrow({ where: { id } });
      const response = await api.put('/worksheets/' + first.id).set('Authorization', owner)
        .send({ title: 'Wrong', tasks: [{ id, _action: action, title: 'Changed' }] });
      assert.deepEqual(await prisma.task.findUnique({ where: { id } }), before);
      assert.equal(response.status, 404);
      const original = await prisma.worksheet.findUniqueOrThrow({ where: { id: first.id } });
      assert.equal(original.title, first.title);
    });
  }

  await t.test('the same actions work on the correct worksheet', async () => {
    const change = (action) => api.put('/worksheets/' + second.id).set('Authorization', owner)
      .send({ tasks: [{ id, _action: action, title: 'Changed' }] }).expect(200);
    assert.equal((await change('update')).body.tasks[0].title, 'Changed');
    assert.deepEqual((await change('delete')).body.tasks, []);
  });

  await t.test('grading only reaches the answers of that submission', async () => {
    const stored = (id) => prisma.submission.findUniqueOrThrow({ where: { id }, include: { answers: true } });
    const submit = async (sheet) => {
      const { body } = await api.post('/submissions/worksheets/' + sheet.id).set('Authorization', student)
        .send({ answers: [{ taskId: sheet.tasks[0].id, content: 'SELECT 1' }] }).expect(201);
      return stored(body.id);
    };
    const graded = await submit(first);
    const untouched = await submit(await worksheet('Third'));
    const grade = (answerId) => api.put('/submissions/' + graded.id + '/feedback').set('Authorization', owner)
      .send({ feedback: 'Good', passed: true, answers: [{ id: answerId, feedback: 'Right', isCorrect: true }] });

    await grade(untouched.answers[0].id).expect(404);
    assert.equal((await grade(undefined).expect(400)).body.message, 'Ungültige Antwort-ID.');
    for (const before of [graded, untouched]) assert.deepEqual(await stored(before.id), before);
    await grade(graded.answers[0].id).expect(200);
    assert.equal((await stored(graded.id)).answers[0].feedback, 'Right');
  });

  await t.test('a tutor cannot read a database that only another tutor uses', async () => {
    const body = { database, query: 'SELECT id FROM items' };
    const reads = [
      (user) => api.get('/sql/inspect-postgres/' + database).set('Authorization', user),
      (user) => api.post('/sql/execute').set('Authorization', user).send(body),
      (user) => api.post('/sql/execute-manipulation').set('Authorization', user).send(body),
    ];
    for (const read of reads) {
      await read(other).expect(404);
      assert.ok((await read(owner)).ok);
    }
  });

  await t.test('the student query route reads but cannot change the original', async () => {
    const query = (query) => api.post('/sql/execute').set('Authorization', student)
      .send({ database, query });
    assert.deepEqual((await query('SELECT 1').expect(201)).body.rows, [{ '?column?': 1 }]);
    await query('UPDATE items SET id = 8').expect(400);
    // a rollback does not undo nextval, so only the read-only transaction stops it
    await query("SELECT nextval('numbers')").expect(400);
    assert.deepEqual((await query('SELECT id FROM items').expect(201)).body.rows, [{ id: 7 }]);
  });

  await t.test('a mixed-case name with a hyphen survives copying and reset', async () => {
    const { body } = await api.post('/sql/execute-manipulation').set('Authorization', student)
      .send({ database, query: 'SELECT id FROM items' }).expect(201);
    assert.deepEqual(body.rows, [{ id: 7 }]);
    const info = await api.get('/sql/database-copy-info/' + database)
      .set('Authorization', student).expect(200);
    const copy = info.body.copyDatabase;
    assert.ok(copy.startsWith(database + '_copy_'));
    assert.ok(await exists(copy));
    await api.post('/sql/reset-database-copy/' + database).set('Authorization', student).expect(201);
    assert.equal(await exists(copy), false);
  });

  await t.test('only the owner can delete the physical database', async () => {
    const path = '/sql/delete/' + database;
    await api.delete(path).expect(401);
    await api.delete(path).set('Authorization', student).expect(403);
    await api.delete(path).set('Authorization', other).expect(404);
    await api.delete(path + '_missing').set('Authorization', owner).expect(404);
    assert.ok(await exists(database));
    await api.delete(path).set('Authorization', owner).expect(200);
    assert.equal(await exists(database), false);
  });
});
