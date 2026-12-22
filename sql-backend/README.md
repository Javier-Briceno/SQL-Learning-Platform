# Backend

NestJS API with Prisma and PostgreSQL. Setup, tests and limitations are in the
[main README](../README.md).

| Folder | What it does |
|---|---|
| [src/auth](src/auth) | Registration, login, JWT and role checks |
| [src/worksheets](src/worksheets) | Worksheets and their tasks |
| [src/submissions](src/submissions) | Student answers and grading |
| [src/sql](src/sql) | Exercise databases, student queries and the LLM features |
| [prisma](prisma) | Schema, migrations and the [administrator seed](ADMIN_SETUP.md) |

For development with automatic reload, run `npm run start:dev`.
All settings are listed in [.env.example](.env.example).
