# SQL Learning Platform

A web platform for SQL exercises. Tutors write worksheets on real PostgreSQL
databases and students solve them by running queries. A language model helps to
create tasks and evaluate answers. The interface is in German. It was a university project in 2025, built
by a team of six, five in the second half.

![A solved exercise with its query and result](docs/images/solved-exercise.png)

## My contribution
- Part of the login: the [JWT strategy](sql-backend/src/auth/jwt.strategy.ts), the [login input](sql-backend/src/auth/dto/login.dto.ts) and the first auth module. A teammate wrote the login endpoint.
- The skeleton of the [Prisma service](sql-backend/src/prisma/prisma.service.ts), which a teammate connected to Prisma
- Generation of SQL tasks with a language model, [backend](sql-backend/src/sql/sql.service.ts#L504) and [Angular](sql-frontend/src/app/tutor-dashboard/worksheet-creator/worksheet-creator.component.ts#L435)
- Evaluation of submitted answers with a language model, [backend](sql-backend/src/sql/sql.service.ts#L1027) and [Angular](sql-frontend/src/app/tutor-dashboard/submission-detail/submission-detail.component.ts#L305)
- After the course: [access checks on the backend routes](sql-backend/src/sql/sql.controller.ts#L26), and [their tests](sql-backend/src/access.spec.ts#L119)

I used AI coding assistants for the access checks and tests after the course.

## Known limitations

Use an isolated PostgreSQL instance with trusted users and sample data.
All exercise queries share a database role that can create databases, and students can see worksheets that are not published yet.
See [known limitations](docs/known-limitations.md) before running the platform.

## How it works

The Angular app sends a JWT to NestJS. The API checks the role
and resource access, then uses Prisma for worksheets and accounts.
The student SQL editor runs queries on a personal copy of the exercise database.
The separate read-only endpoint `POST /sql/execute` runs one statement on the
original. For example, `SELECT 1` returns one row. An `UPDATE` is rejected.

## Run locally

Use Node.js 22 and PostgreSQL 17. Create an empty application database.
From `sql-backend`, copy `.env.example` to `.env`. Set `DATABASE_URL` for that
database and `DB_HOST`, `DB_PORT`, `DB_USER` and `DB_PASSWORD` for exercises.
The exercise role needs access to `postgres` and permission to create databases.
Replace the JWT secret and tutor registration key. Only task generation,
query feedback and AI grading need `OPENAI_API_KEY`.

```bash
npm ci
npx prisma generate
npx prisma migrate deploy
npm run build
npm run start:prod
```

For an optional administrator, set all three `ADMIN_*` values and run
`npx prisma db seed` after migration. See [administrator setup](sql-backend/ADMIN_SETUP.md).

In another terminal, run the following from `sql-frontend`. Open
[the login page](http://localhost:4200/auth/login). The API listens on port 3000.

```bash
npm ci
npm start
```

## Tests

From `sql-backend`, after generating Prisma Client and building the backend,
run `npm test` for the simulated database tests and `npm run test:postgres`
for the [API tests](sql-backend/test/postgres.test.cjs). Rebuild after backend changes.

The API tests require a disposable PostgreSQL 17 instance at `127.0.0.1:55433`
with the test user and password both set to `postgres`. They create, migrate
and drop their own databases. CI also compiles Angular in development mode.
