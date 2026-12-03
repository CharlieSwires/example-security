# Offline email encryption migration

The Java 17 Swing tool shares the application's existing field encryption.
Use the current `FIELD_CRYPTO_PASSPHRASE` and
`FIELD_CRYPTO_MASTER_SALT_B64` exactly as configured on the deployment. Do not
generate new values for this migration. Keep field encryption enabled.

The tool replaces `users.email`, `users.pendingEmail` and `offices.email` with
`emailEncrypted` / `pendingEmailEncrypted`. Users also have a unique sparse
`emailLookupHash` index for exact lookup of normalised email addresses.
Pending verification tokens and expiry times are left intact. The application
decrypts addresses for authorised display, Google account linking and mail delivery.

## Run the tool

From the copy-over checkout, use JDK 17 or newer, Maven and a graphical desktop:

```bash
cd backend
mvn test
mvn compile org.codehaus.mojo:exec-maven-plugin:3.5.0:java -Dexec.mainClass=com.example.security.maintenance.EmailMigrationWindow
```

1. Test first on a restored copy using the same field encryption settings.
2. Stop **all** old application nodes and background writers, and take a
   verified, access-restricted backup. Never point the tool at a live writer.
3. Enter the MongoDB URI (with TLS for Atlas), exact database name and existing
   passphrase/salt. Use credentials with read, update and index creation
   permissions. Run **Dry run**. It does not write documents or create indexes.
   Resolve any duplicate normalised account emails before proceeding.
4. Click **Migrate**, type the database name to confirm, and wait for success.
   Run **Dry run** again: it must report zero. A failure can leave some
   documents already migrated; keep all nodes stopped, investigate and rerun
   with the same settings, or restore the backup. The tool does not overwrite
   conflicting values. It does not drop the old email index.
5. Start only the updated backend (rebuild before deploying). Smoke-test
   profile reads, pending verification, password reset, office details and
   Google linking if enabled. Do not start an old backend against the migrated
   database. To roll back, restore the pre-migration backup before starting it.

Old backups, logs or external mail systems may still hold plaintext email;
this tool only changes the identified fields in the selected MongoDB database.
Before future key rotation, ensure any **separate** key-rotation utility
understands all three encrypted email fields and regenerates the email lookup
hash. Do not run an older external rotator against migrated data.
