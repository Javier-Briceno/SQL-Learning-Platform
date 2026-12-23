import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { JwtStrategy } from './auth/jwt.strategy';
import { PrismaService } from './prisma/prisma.service';
import { SqlController } from './sql/sql.controller';
import { SqlService } from './sql/sql.service';
import { WorksheetsController } from './worksheets/worksheets.controller';
import { WorksheetsService } from './worksheets/worksheets.service';

const SECRET = 'test-secret';
const STUDENT = 1;
const TUTOR = 2;
const OTHER_TUTOR = 3;
const ADMIN = 4;

// Database names and their owners. "platform" is deliberately not managed.
const owners: Record<string, number> = { mine: TUTOR, theirs: OTHER_TUTOR };

// Records every statement that would reach PostgreSQL. No database is needed.
const sent: any[] = [];
let failOn: RegExp | null = null;
const fakeClient = () => ({
  query: jest.fn(async (q: any) => {
    sent.push(q);
    const text = typeof q === 'string' ? q : q.text;
    if (failOn?.test(text)) throw new Error('already exists');
    return { rows: [], fields: [], rowCount: 0 };
  }),
  end: jest.fn(),
});

const prisma = {
  managedDatabase: {
    findUnique: jest.fn(async ({ where }) =>
      where.dbName in owners ? { dbName: where.dbName, ownerId: owners[where.dbName] } : null,
    ),
    findMany: jest.fn(async () => []),
    create: jest.fn(),
    delete: jest.fn(),
  },
  worksheet: { findFirst: jest.fn(async (): Promise<any> => null) },
  user: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => ({ id: 9, role: 'STUDENT' })), update: jest.fn(async () => ({})) },
};

describe('route protection', () => {
  let app: INestApplication;
  let service: SqlService;
  const jwt = new JwtService({ secret: SECRET });
  const as = (id: number, role: string) => `Bearer ${jwt.sign({ sub: id, role })}`;
  const student = as(STUDENT, 'STUDENT');
  const tutor = as(TUTOR, 'TUTOR');
  const admin = as(ADMIN, 'ADMIN');
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [SqlController, AuthController, WorksheetsController],
      providers: [
        SqlService,
        AuthService,
        WorksheetsService,
        JwtStrategy,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwt },
        { provide: ConfigService, useValue: { get: () => SECRET } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    service = module.get(SqlService);
    jest.spyOn(service as any, 'getAdminClient').mockImplementation(async () => fakeClient());
    jest.spyOn(service as any, 'getDatabaseClient').mockImplementation(async () => fakeClient());
  });
  afterAll(() => app.close());
  beforeEach(() => {
    sent.length = 0;
    failOn = null;
    jest.clearAllMocks();
  });

  it.each([
    ['delete', '/sql/delete/mine'],
    ['get', '/sql/inspect/mine'],
    ['get', '/sql/inspect-schema/mine'],
    ['post', '/sql/check-query-matches-task'],
    ['post', '/sql/generate-task'],
    ['post', '/sql/evaluate-answer'],
    ['post', '/sql/evaluate-submission'],
  ])('%s %s needs a login', async (method, url) => {
    await http()[method as 'get'](url).expect(401);
    expect(sent).toHaveLength(0);
  });

  it.each([
    ['delete', '/sql/delete/mine'],
    ['get', '/sql/inspect/mine'],
    ['post', '/sql/evaluate-submission'],
    ['post', '/sql/cleanup-expired-copies'],
    ['get', '/auth/users'],
    ['get', '/auth/students'],
    ['patch', '/auth/users/9/ban'],
    ['patch', '/auth/users/9/unban'],
    ['get', '/worksheets/databases/available'],
  ])('a student gets 403 on %s %s', async (method, url) => {
    await http()[method as 'get'](url).set('Authorization', student).expect(403);
    expect(sent).toHaveLength(0);
  });

  it('only an admin may ban users', async () => {
    await http().patch('/auth/users/9/ban').set('Authorization', tutor).expect(403);
    await http().patch('/auth/users/9/ban').set('Authorization', admin).expect(200);
  });

  it.each(['theirs', 'platform'])('a tutor cannot delete or inspect "%s"', async (name) => {
    await http().delete(`/sql/delete/${name}`).set('Authorization', tutor).expect(404);
    await http().get(`/sql/inspect/${name}`).set('Authorization', tutor).expect(404);
    await http().post('/sql/generate-task').set('Authorization', tutor)
      .send({ database: name, topic: 'joins', difficulty: 'easy', noise: '1' }).expect(404);
    expect(sent).toHaveLength(0);
  });

  it('the owner can delete, and the identifier is quoted', async () => {
    await http().delete('/sql/delete/mine').set('Authorization', tutor).expect(200);
    expect(sent).toContain('DROP DATABASE IF EXISTS "mine";');

    sent.length = 0;
    owners['a"b'] = TUTOR;
    await http().delete(`/sql/delete/${encodeURIComponent('a"b')}`).set('Authorization', tutor).expect(200);
    expect(sent).toContain('DROP DATABASE IF EXISTS "a""b";');
    delete owners['a"b'];
  });

  it('a worksheet does not open an unmanaged database', async () => {
    prisma.worksheet.findFirst.mockResolvedValueOnce({ id: 1 });
    await http().post('/sql/execute').set('Authorization', student)
      .send({ database: 'platform', query: 'SELECT 1' }).expect(404);
    expect(sent).toHaveLength(0);
  });

  it('a student query runs as one statement in a read-only transaction', async () => {
    prisma.worksheet.findFirst.mockResolvedValueOnce({ id: 1 });
    await http().post('/sql/execute').set('Authorization', student)
      .send({ database: 'mine', query: 'SELECT 1' }).expect(201);
    expect(sent).toEqual(['BEGIN READ ONLY', { text: 'SELECT 1', queryMode: 'extended' }]);
  });

  it('a failed create does not drop a database that already existed', async () => {
    failOn = /^CREATE DATABASE/;
    await http().post('/sql/create-database').set('Authorization', tutor)
      .send({ dbName: 'platform', sqlScript: 'CREATE TABLE t (id int)' }).expect(400);
    expect(sent.filter((q) => String(q).startsWith('DROP'))).toHaveLength(0);
  });

  it('an upload cannot claim a database by only mentioning CREATE DATABASE', async () => {
    await http().post('/sql/upload').set('Authorization', tutor)
      .attach('file', Buffer.from("SELECT 'CREATE DATABASE platform';"), 'x.sql').expect(500);
    expect(prisma.managedDatabase.create).not.toHaveBeenCalled();
  });

  it('the database list for worksheets contains only own databases', async () => {
    await http().get('/worksheets/databases/available').set('Authorization', tutor).expect(200);
    expect(prisma.managedDatabase.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { ownerId: TUTOR } }));
  });

  it('the route that echoed request headers is gone', async () => {
    await http().get('/worksheets/debug/user').set('Authorization', tutor).expect(404);
  });
});
