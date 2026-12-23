# Administrator setup

Copy `.env.example` to `.env` in the backend directory and configure the database.
Set `ADMIN_EMAIL`, `ADMIN_NAME` and a private `ADMIN_PASSWORD`. The seed rejects
a missing or blank password and the example value `replace-before-seeding`.

After applying migrations, run the following command from the backend directory.

```bash
npx prisma db seed
```

The seed stores a bcrypt hash and skips creation if an administrator already
exists. Running it again will not rotate an existing password. If you used the
former public password, change it through the account settings.

For tutor registration, set a separate private `TUTOR_REGISTRATION_KEY`.
Anyone with this key can register as a tutor.
