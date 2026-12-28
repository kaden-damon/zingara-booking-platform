/* eslint-disable @typescript-eslint/no-require-imports -- Local workflow verification, never shipped to browsers. */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const yaml = require("js-yaml");

const source = fs.readFileSync(".github/workflows/production-backup.yml", "utf8");
const workflow = yaml.load(source);
const job = workflow.jobs.backup;
assert.equal(workflow.on.schedule[0].cron, "17 */6 * * *");
assert.deepEqual(workflow.on.push, { branches: ["main"], paths: [".github/workflows/production-backup.yml"] });
assert.deepEqual(workflow.permissions, { contents: "read" });
assert.equal(workflow.concurrency["cancel-in-progress"], false);
assert.match(job.env.POSTGRES_IMAGE, /^public\.ecr\.aws\/docker\/library\/postgres:17@sha256:[a-f0-9]{64}$/);
for (const step of job.steps.filter(step => step.run)) {
  const result = spawnSync("bash", ["-n"], { input: step.run, encoding: "utf8" });
  assert.equal(result.status, 0, `${step.name}: ${result.stderr}`);
}
assert.equal(job.steps.filter(step => step.run?.includes("docker run --rm --pull=never")).length, 4);
assert.equal(job.steps.filter(step => step.run?.includes("postgres:17")).length, 0);
const dump = job.steps.find(step => step.name === "Create PostgreSQL 17 custom-format dump").run;
for (const schema of ["public", "auth", "supabase_migrations"]) assert.ok(dump.includes(`--schema=${schema}`));
assert.ok(dump.includes("default_transaction_read_only=on"));
assert.ok(job.steps[0].run.includes("sslmode=require"));
assert.ok(job.steps[0].run.includes('"${R2_ENDPOINT}" != https://*'));
assert.equal(job.steps.at(-1).if, "always()");
assert.ok(!/aws\s+s3\s+rm|delete-object/.test(source));
const upload = job.steps.find(step => step.name === "Upload and verify R2 objects").run;
for (const check of ['sha256sum "${verify_path}"', 'sha256sum "${BACKUP_DIR}/verified-manifest.json"', '"${remote_size}" = "${BACKUP_SIZE}"', '"${remote_metadata_sha}" = "${BACKUP_SHA256}"']) assert.ok(upload.includes(check));

const prepare = job.steps.find(step => step.name === "Prepare PostgreSQL 17 backup client").run;
const primary = job.env.POSTGRES_IMAGE;
const mirror = "mirror.gcr.io/library/postgres@" + primary.split("@")[1];
for (const step of job.steps.filter(step => step.run?.includes("docker run") && step.run !== prepare)) {
  assert.ok(step.run.includes('"${POSTGRES_IMAGE}"'), step.name);
}
// Shell functions replace external commands: no registry, Docker or database access.
for (const scenario of ["success", "transient", "quota", "exhausted", "wrong-major", "wrong-mirror-major"]) {
  const fixture = `
    pulls=0
    sleep() { :; }
    timeout() { shift; "$@"; }
    docker() {
      if [[ "$1" == pull ]]; then
        pulls=$((pulls + 1))
        echo "pull=$2"
        if [[ "$SCENARIO" == exhausted ]] || [[ "$SCENARIO" == transient && "$pulls" -lt 3 ]]; then return 1; fi
        if [[ "$SCENARIO" == quota || "$SCENARIO" == wrong-mirror-major ]] && [[ "$pulls" -le 3 ]]; then return 1; fi
      else
        [[ "$4" == "$EXPECTED_IMAGE" ]] || exit 2
        if [[ "$SCENARIO" == wrong-* ]]; then echo 'pg_dump (PostgreSQL) 18.1'; else echo 'pg_dump (PostgreSQL) 17.12'; fi
      fi
    }
    ${prepare}
    echo "pulls=$pulls"
  `;
  const expected = ["quota", "wrong-mirror-major"].includes(scenario) ? mirror : primary;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-client-"));
  const envFile = path.join(dir, "env");
  try {
    const result = spawnSync("bash", ["-c", fixture], {
      env: { PATH: process.env.PATH, POSTGRES_IMAGE: primary, GITHUB_ENV: envFile,
        EXPECTED_IMAGE: expected, SCENARIO: scenario }, encoding: "utf8",
    });
    const success = ["success", "transient", "quota"].includes(scenario);
    assert.equal(result.status, success ? 0 : 1, `${scenario}: ${result.stdout} ${result.stderr}`);
    const pulls = result.stdout.split("\n").filter(line => line.startsWith("pull="));
    const count = scenario === "exhausted" ? 6 : expected === mirror ? 4 : scenario === "transient" ? 3 : 1;
    assert.deepEqual(pulls, Array.from({ length: count }, (_, i) => "pull=" + (i < 3 ? primary : mirror)));
    if (success) {
      assert.equal(fs.readFileSync(envFile, "utf8"), `POSTGRES_IMAGE=${expected}\n`);
    } else {
      assert.match(result.stdout, /::error::/);
      assert.equal(fs.existsSync(envFile), false);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
console.log("Backup workflow checks passed: YAML, shell, schedule, read-only/TLS/schema guards, integrity, retention safety and six isolated client scenarios.");
