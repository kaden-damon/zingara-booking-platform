# Production Backup and Recovery

## Coverage and schedule

The `Production database backup` GitHub Actions workflow runs every six hours
and can also be started manually with **Actions > Production database backup >
Run workflow**. It creates a compressed PostgreSQL 17 custom-format dump of
the `public`, `auth`, and `supabase_migrations` schemas.

The configured UTC schedule is `17 */6 * * *` (02:17, 08:17, 14:17 and
20:17 SAST). GitHub scheduling can be delayed or skipped under load; the cron
configuration alone is not evidence of an uninterrupted six-hour recovery point.
An approved change to this workflow on `main` also runs one backup, so changes to
the backup mechanism receive actual end-to-end verification. Ordinary application
commits do not trigger this additional backup.

The dump includes application schema and data, functions, triggers, RLS
policies, grants, Supabase migration history, and Auth records required for
recovery. Supabase Storage objects are not included; production Storage is
currently empty and must receive a separate object-backup process if it is used
later.

## Storage and credentials

Backups are stored in the private Cloudflare R2 bucket under:

`production/YYYY/MM/DD/`

The workflow uses these GitHub Actions secrets:

- `SUPABASE_DB_URL`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_ENDPOINT`
- `R2_BUCKET_NAME`

Never place secret values, database URLs, dumps, or exported customer data in
the repository or workflow logs.

## Verification

Each run validates the dump with `pg_restore --list`, calculates a SHA-256
checksum, and uploads the dump plus a JSON manifest. The manifest contains only
the timestamp, filename, checksum, byte size, Git commit, latest migration,
safe row counts, and workflow run ID.

After upload, the workflow verifies the R2 object size and metadata, downloads
the object to temporary runner storage, and confirms its SHA-256 checksum. Any
connection, dump, checksum, upload, or verification failure fails the workflow.
Temporary runner files are removed whether the run succeeds or fails.

The manifest is also downloaded and compared byte-for-byte by SHA-256. The
successful job summary records the object keys, size and checksum. These checks
verify archive readability and offsite transfer integrity, not a full restore
exercise; perform the separate isolated recovery validation below when required.

## Backup client and failure alerts

The job uses Docker's official PostgreSQL 17 image from Amazon ECR Public,
with Google's mirror.gcr.io as a fallback for the very same digest.
The initial recovery pin matches the exact image used
by the verified 17 December 2026 backup. Image updates require explicit review
of the official source, PG17 version and backup verification; never silently
fall back to an untrusted image or unauthenticated Docker Hub.

Each mirror gets up to three bounded attempts. Only the downloaded and
version-checked image is passed to subsequent containers via `GITHUB_ENV`
with `--pull=never`. Both mirrors failing or a wrong client major stops the
job before database access. Database TLS, read-only session settings, schema coverage,
timeouts, existing secret identities and private R2 storage remain mandatory.

Run `node scripts/verify-production-backup.cjs` to check the workflow and
its offline client-selection fixtures. On 28 December 2026, scheduled run
[52238754927](https://github.com/kaden-damon/zingara-booking-platform/actions/runs/52238754927)
stopped before creating a dump: ECR returned "Data limit exceeded" on all
three attempts. This supersedes the single-mirror dependency from 17 December
without introducing any new credentials, floating tags or Docker Hub pulls.

Failures fail the GitHub job and use existing GitHub Actions notifications;
there is no additional application email sender. Keep the owner's GitHub
Actions notification subscription enabled. A failure alert for run49903743957
was independently found in Kaden's connected mailbox, received16December2026
at21:01:33UTC (23:01:33SAST). This proves that alert reached that mailbox, not
every staff mailbox or future notification preference. No test failure is needed.

## Retention

The intended production retention is:

- Daily restore points: 35 days
- Weekly restore points: 12 weeks
- Monthly restore points: 12 months

The timestamped path is compatible with R2 lifecycle management. Lifecycle
rules and any weekly/monthly preservation process must be configured and
verified separately before automatic deletion is enabled.

## Recovery approach

Never restore a backup directly over production without explicit approval.
For recovery, download the selected dump and manifest, verify the SHA-256
checksum, and restore into an isolated PostgreSQL 17-compatible recovery
database. Validate migrations, row counts, relationships, Auth data, RLS, and
application behavior there first. Recover individual records or tables through
a separately reviewed transaction, or promote a full recovery only after a
documented reconciliation and production change approval.
