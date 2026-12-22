# Known limitations

## Database access

- All exercise queries share one PostgreSQL role with permission to create databases. A student's copy separates exercise data, but every copy still uses the same privileges.
- The upload route executes SQL from files. The script and manipulation filters only check parts of the input. Use trusted scripts and a disposable instance.
- The student worksheet list ignores publication status. A student can query a managed database as soon as any worksheet references it, including an unpublished one.

## Accounts and grading

- Banning an account blocks new logins. Existing JWTs remain valid until expiry because the JWT strategy reads the claims without checking the account again.
- AI grading sends the task, answer and schema to OpenAI. It does not compare the query result with an expected result. The backend searches the entire reply for `KORREKT` and `NICHT KORREKT`. The Angular submission view uses a similar check for `BESTANDEN`. Explanations that mention both outcomes can change the verdict. Review the answer before grading.

## Development

- The frontend uses hardcoded localhost API URLs. The backend allows the Angular origin on port 4200.
- CI compiles the frontend but does not test the browser workflow.
- `sql-backend/src/sql/sql.controller.clean.ts` is an unused controller copy excluded from the build.
