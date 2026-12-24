'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const test = require('node:test');
const { GitBash } = require('../scripts/toolkit-git-bash.cjs');
const { removeTempFolder } = require('./support/remove-temp-folder.cjs');

const repoRoot = path.resolve(__dirname, '..', '..');
const scripts = [
  'skills/codex-ssh-hostinger-coolify-setup-maintainer/scripts/daily-security-check.sh'
];
const authoritativeDailyCheck = scripts[0];
const generatedDailyCheck = authoritativeDailyCheck;
const hostingerDocsPath = 'docs/hostinger-coolify/';

function findBash() {
  const bash = new GitBash().find().bash;
  return bash && spawnSync(bash, ['--version'], { encoding: 'utf8' }).status === 0 ? bash : null;
}

function toBashPath(filePath) {
  if (process.platform !== 'win32') return filePath;
  const normalized = path.resolve(filePath);
  const drive = normalized.slice(0, 1).toLowerCase();
  const rest = normalized.slice(2).replace(/\\/g, '/');
  return `/${drive}${rest}`;
}

// Windows status 0x80000004, seen when Git Bash dies on a busy runner before any output (see runDailyCheckScenario).
const WINDOWS_BASH_CRASH = 0x80000004;

// What a failed scenario shows. The step and the files are read from its folder, so they are there even when Bash
// was ended from outside and could print nothing itself.
function scenarioFailure(label, { status, signal, stdout, stderr }, folder) {
  const read = (...parts) => { try { return fs.readFileSync(path.join(folder, ...parts), 'utf8'); } catch { return null; } };
  const step = read('step.txt');
  const reports = path.join('maintenance', 'reports');
  let unfinished = [];
  try { unfinished = fs.readdirSync(path.join(folder, reports)).filter((name) => name.startsWith('.security-check.')); } catch { /* the check made no report folder */ }
  const report = read(reports, 'latest-security-check.md') ?? (unfinished.length ? read(reports, unfinished[0]) : null);
  return [
    `${label} ended with ${signal ? `signal ${signal}` : `exit code ${status}`}`,
    step === null ? 'Stopped before its first step.' : `Stopped at this step: ${step.trim()}`,
    'With no step, or a step that cannot fail by itself, something else ended Bash. On Windows that gives exit code 1 and no message.',
    ...[['report', report], ['check stdout', read('stdout.txt')], ['check stderr', read('stderr.txt')], ['Bash stdout', stdout], ['Bash stderr', stderr]]
      .map(([name, text]) => `--- ${name} ---\n${text === null ? '(none kept)' : text.trim() || '(empty)'}`)
  ].join('\n');
}

// Async so the scenarios can run side by side: each run works in its own folder.
async function runDailyCheckScenario(scriptPath, scenario, env = {}) {
  const bash = findBash();
  assert.ok(bash, 'bash is required to validate daily-security-check.sh');

  const command = String.raw`
set -euo pipefail
tmp="$3"
# Each step is noted before it runs, so the last one noted is the one the scenario stopped at.
trap 'printf "%s\n" "$BASH_COMMAND" > "$tmp/step.txt"' DEBUG
rc=0
script="$1"
scenario="$2"
report=''
# A plain "! grep" never stops a script under set -e. This does, for text that is there and for a file it cannot read.
absent() {
  local found=0
  grep "$@" || found=$?
  [ "$found" -eq 1 ]
}
cd "$tmp"
mkdir -- -delete
printf keep > sentinel.txt
mkdir -p "$tmp/bin"
cat > "$tmp/bin/systemctl" <<'STUB'
#!/usr/bin/env bash
exit 1
STUB
chmod +x "$tmp/bin/systemctl"
PATH="$tmp/bin:/usr/bin:/bin"
export PATH
unset HEALTHCHECK_URLS HEALTHCHECK_HOSTS BACKUP_PATHS NOTIFY_TELEGRAM_BOT_TOKEN NOTIFY_TELEGRAM_CHAT_ID NOTIFY_TELEGRAM_THREAD_ID NOTIFY_EMAIL_TO NOTIFY_EMAIL_SUBJECT_PREFIX

if [[ "$scenario" == journal-* ]]; then
  cat > "$tmp/bin/find" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
  chmod +x "$tmp/bin/find"
  cat > "$tmp/bin/journalctl" <<'STUB'
#!/usr/bin/env bash
set -u

scenario="$JOURNAL_SCENARIO"
args=" $* "

record() {
  id="$1"
  printf '__CURSOR=s=test;i=%s;b=0123456789abcdef0123456789abcdef;m=%s;t=%s;x=test\n' "$id" "$id" "$id"
  printf '__REALTIME_TIMESTAMP=%s\n' "$id"
  printf '__MONOTONIC_TIMESTAMP=%s\n' "$id"
  printf '_BOOT_ID=0123456789abcdef0123456789abcdef\n\n'
}

if [[ "$scenario" == journal-auth-case-insensitive ]]; then
  [[ "$args" == *" --grep=Failed password|authentication failure|Invalid user "* ]] || exit 9
  if [[ "$args" == *" --case-sensitive=false "* ]]; then
    if [[ "$args" == *" --output=cat "* ]]; then
      printf '%s\n' 'Failed password canonical' 'failed password lowercase' 'FAILED PASSWORD uppercase' 'Invalid user canonical' 'invalid user lowercase'
    else
      record 1; record 2; record 3; record 4; record 5
    fi
  elif [[ "$args" == *" --output=cat "* ]]; then
    printf '%s\n' 'Failed password canonical' 'Invalid user canonical'
  else
    record 1; record 2
  fi
  exit 0
fi

if [[ "$args" == *" --output=cat "* ]]; then
  [[ "$args" == *" --lines=80 "* ]] || exit 8
  case "$scenario" in
    journal-hostile)
      printf 'authentication failure token=journal-secret /home/private-user/config 2001:db8::1 private@example.test \x60\x60\x60 | %012000d\n' 0
      ;;
    journal-one) printf 'one bounded journal detail\n' ;;
    journal-multiple) printf 'journal detail one\njournal detail two\njournal detail three\n' ;;
    journal-stderr) printf 'journal diagnostic only\n' >&2 ;;
    journal-failure) printf 'journal service unavailable\n' >&2; exit 5 ;;
    journal-permission) printf 'permission denied: /home/private-user/config token=journal-secret\n' >&2; exit 1 ;;
    journal-malformed) printf 'malformed detail\n' ;;
  esac
  exit 0
fi

case "$scenario" in
  journal-placeholder)
    if [[ "$args" != *" --output=export "* ]]; then printf '%s\n' '-- No entries --'; fi
    ;;
  journal-empty) ;;
  journal-one) record 1 ;;
  journal-multiple) record 1; record 2; record 3 ;;
  journal-stderr) printf 'journal diagnostic only\n' >&2 ;;
  journal-failure) printf 'journal service unavailable\n' >&2; exit 5 ;;
  journal-permission) printf 'permission denied: /home/private-user/config token=journal-secret\n' >&2; exit 1 ;;
  journal-malformed) printf '{"truncated":true\n' ;;
  journal-hostile) record 1 ;;
  *) printf 'unknown journal scenario\n' >&2; exit 9 ;;
esac
STUB
  chmod +x "$tmp/bin/journalctl"
  PATH="$tmp/bin:$PATH" JOURNAL_SCENARIO="$scenario" MAINTENANCE_ROOT="$tmp/maintenance" bash "$script" >"$tmp/stdout.txt" 2>"$tmp/stderr.txt" || rc=$?
  test -f sentinel.txt
  test "$rc" -eq 2
  report="$tmp/maintenance/reports/latest-security-check.md"

  case "$scenario" in
    journal-placeholder|journal-empty)
      grep -Fq '| SSH/auth failures | PASS | 0 recent auth failure records | None. |' "$report"
      grep -Fq '| Critical system errors | PASS | 0 recent critical journal records | None. |' "$report"
      ;;
    journal-one)
      grep -Fq '| SSH/auth failures | PASS | 1 recent auth failure record | None. |' "$report"
      grep -Fq '| Critical system errors | WARN | 1 recent critical journal record | Review journal details. |' "$report"
      ;;
    journal-multiple)
      grep -Fq '| SSH/auth failures | PASS | 3 recent auth failure records | None. |' "$report"
      grep -Fq '| Critical system errors | WARN | 3 recent critical journal records | Review journal details. |' "$report"
      ;;
    journal-stderr)
      grep -Fq '| SSH/auth failures | WARN | Journal evidence unavailable: journal diagnostic only | Review journal access and diagnostics. |' "$report"
      grep -Fq '| Critical system errors | WARN | Journal evidence unavailable: journal diagnostic only | Review journal access and diagnostics. |' "$report"
      ;;
    journal-failure)
      grep -Fq '| SSH/auth failures | WARN | Journal query failed (exit 5): journal service unavailable | Review journal access and diagnostics. |' "$report"
      grep -Fq '| Critical system errors | WARN | Journal query failed (exit 5): journal service unavailable | Review journal access and diagnostics. |' "$report"
      ;;
    journal-permission)
      grep -Fq '| SSH/auth failures | WARN | Journal query failed (exit 1): permission denied: <private-path> token=<redacted> | Review journal access and diagnostics. |' "$report"
      grep -Fq '| Critical system errors | WARN | Journal query failed (exit 1): permission denied: <private-path> token=<redacted> | Review journal access and diagnostics. |' "$report"
      absent -Fq '/home/private-user' "$report"
      absent -Fq 'journal-secret' "$report"
      ;;
    journal-malformed)
      grep -Fq '| SSH/auth failures | WARN | Malformed journal record output; evidence unavailable | Review journal access and output format. |' "$report"
      grep -Fq '| Critical system errors | WARN | Malformed journal record output; evidence unavailable | Review journal access and output format. |' "$report"
      ;;
    journal-hostile)
      grep -Fq '| Critical system errors | WARN | 1 recent critical journal record | Review journal details. |' "$report"
      absent -Fq '/home/private-user' "$report"
      absent -Fq 'journal-secret' "$report"
      absent -Fq '2001:db8::1' "$report"
      absent -Fq 'private@example.test' "$report"
      absent -Fq $'\x60\x60\x60 |' "$report"
      test "$(wc -c < "$report")" -lt 15000
      ;;
    journal-auth-case-insensitive)
      grep -Fq '| SSH/auth failures | PASS | 5 recent auth failure records | None. |' "$report"
      grep -Fq 'Failed password canonical' "$report"
      grep -Fq 'failed password lowercase' "$report"
      grep -Fq 'FAILED PASSWORD uppercase' "$report"
      grep -Fq 'Invalid user canonical' "$report"
      grep -Fq 'invalid user lowercase' "$report"
      absent -Fq 'Accepted publickey unrelated' "$report"
      ;;
    *)
      echo "unknown scenario: $scenario" >&2
      exit 2
      ;;
  esac
  : > "$tmp/passed.txt"
  exit 0
fi

case "$scenario" in
  unsafe)
    MAINTENANCE_ROOT="$tmp/maintenance" BACKUP_PATHS="-delete" bash "$script" >"$tmp/stdout.txt" 2>"$tmp/stderr.txt" || rc=$?
    test -f sentinel.txt
    report="$tmp/maintenance/reports/latest-security-check.md"
    grep -q 'Backup freshness -delete' "$report"
    grep -q 'Rejected unsafe backup path' "$report"
    absent -q 'No files found' "$report"
    grep -q 'Intrusion signal:' "$report"
    grep -q 'Daily notification configured' "$report"
    test "$rc" -eq 2
    ;;
  absolute)
    mkdir -p "$tmp/backups"
    printf backup > "$tmp/backups/backup.txt"
    # BACKUP_PATHS is a list split at spaces, so a space in this folder's own path is given as a one-character wildcard.
    MAINTENANCE_ROOT="$tmp/maintenance" BACKUP_PATHS="${'$'}{tmp// /?}/backups" bash "$script" >"$tmp/stdout.txt" 2>"$tmp/stderr.txt" || rc=$?
    test -f sentinel.txt
    report="$tmp/maintenance/reports/latest-security-check.md"
    grep -q 'Backup freshness ' "$report"
    grep -q 'PASS' "$report"
    grep -q 'Newest file: backup.txt' "$report"
    absent -q 'Rejected unsafe backup path' "$report"
    absent -q 'Rejected non-absolute backup path' "$report"
    test "$rc" -eq 2
    ;;
  no-notifier)
    MAINTENANCE_ROOT="$tmp/maintenance" bash "$script" >"$tmp/stdout.txt" 2>"$tmp/stderr.txt" || rc=$?
    report="$tmp/maintenance/reports/latest-security-check.md"
    test "$rc" -eq 2
    grep -Fq '| Daily notification configured | FAIL | No Telegram or local email notifier configured, so nobody but this host sees the report |' "$report"
    grep -q '^## Overall status: FAIL' "$report"
    grep -q 'ACTION REQUIRED: overall status FAIL' "$tmp/stderr.txt"
    ;;
  telegram-fails)
    cat > "$tmp/bin/curl" <<'STUB'
#!/usr/bin/env bash
exit 22
STUB
    chmod +x "$tmp/bin/curl"
    PATH="$tmp/bin:$PATH" MAINTENANCE_ROOT="$tmp/maintenance" NOTIFY_TELEGRAM_BOT_TOKEN="super-secret-token" NOTIFY_TELEGRAM_CHAT_ID="12345" bash "$script" >"$tmp/stdout.txt" 2>"$tmp/stderr.txt" || rc=$?
    test "$rc" -eq 3
    grep -q 'Telegram notification failed: the owner has not been told' "$tmp/stderr.txt"
    grep -q 'ACTION REQUIRED: the daily notification failed to send' "$tmp/stderr.txt"
    absent -q 'check systemd journal' "$tmp/stderr.txt"
    ;;
  telegram)
    export CURL_ARGS_FILE="$tmp/curl-args.txt"
    cat > "$tmp/bin/curl" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" > "$CURL_ARGS_FILE"
for arg in "$@"; do
  case "$arg" in
    *super-secret-token*) exit 9 ;;
  esac
done
exit 0
STUB
    chmod +x "$tmp/bin/curl"
    PATH="$tmp/bin:$PATH" MAINTENANCE_ROOT="$tmp/maintenance" NOTIFY_TELEGRAM_BOT_TOKEN="super-secret-token" NOTIFY_TELEGRAM_CHAT_ID="12345" bash "$script" >"$tmp/stdout.txt" 2>"$tmp/stderr.txt" || rc=$?
    test -f sentinel.txt
    report="$tmp/maintenance/reports/latest-security-check.md"
    grep -q 'Daily notification configured' "$report"
    grep -q 'telegram configured' "$report"
    grep -q 'Telegram notification sent or not configured' "$tmp/stdout.txt"
    test "$rc" -eq 0
    absent -R -q 'super-secret-token' "$report" "$tmp/stdout.txt" "$tmp/stderr.txt" "$tmp/curl-args.txt"
    ;;
  *)
    echo "unknown scenario: $scenario" >&2
    exit 2
    ;;
esac

: > "$tmp/passed.txt"
`;

  const run = (folder) => new Promise((resolve, reject) => {
    const child = spawn(bash, ['-l', '-s', '--', toBashPath(path.resolve(repoRoot, scriptPath)), scenario, toBashPath(folder)], { cwd: repoRoot, env: { ...process.env, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (status, signal) => resolve({ status, signal, stdout, stderr }));
    child.stdin.on('error', () => {}); // Bash ended before it read the whole scenario: its exit says so
    child.stdin.end(command);
  });
  const label = `${scriptPath} ${scenario}`;
  // `failure` is '' only when every step ran and passed.
  const attempt = async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-check-'));
    const result = await run(folder);
    const passed = result.status === 0 && fs.existsSync(path.join(folder, 'passed.txt'));
    const failure = passed ? '' : scenarioFailure(label, result, folder);
    try { removeTempFolder(folder, { timeoutMs: 21_000 }); }
    catch (error) { if (passed) throw error; } // a scenario ended from outside can leave its check running in there
    return { status: result.status, failure };
  };
  // On a busy Windows runner Git Bash has been seen to die with the Windows status 0x80000004
  // before any output. That meaning is inferred from CI, not documented, but no script exit can
  // produce the status (a bash exit is 0 to 255), so the check under test did not return it: run
  // the scenario once more from a fresh temp folder, and say so in the log so a retry that passes
  // still shows. Any other status, a plain 1 included, or a second crash, still fails below.
  let result = await attempt();
  if (process.platform === 'win32' && result.status === WINDOWS_BASH_CRASH) {
    console.error(`retrying ${label} after Windows status 0x80000004`);
    result = await attempt();
  }
  if (result.failure) assert.fail(result.failure);
}

// The scenarios share nothing (each runs in its own temp folder with its own stubs), so they run
// four at a time; the slow part is the script's many short-lived processes, not waiting.
test.describe('daily security check scenarios', { concurrency: 4 }, () => {
  test('daily security check rejects leading-dash BACKUP_PATHS entries without mutation', async () => {
    for (const scriptRelPath of scripts) {
      await runDailyCheckScenario(scriptRelPath, 'unsafe');
    }
  });

  test('daily security check accepts absolute backup directories after canonicalization', async () => {
    for (const scriptRelPath of scripts) {
      await runDailyCheckScenario(scriptRelPath, 'absolute');
    }
  });

  test('daily security check fails when no notifier is set, so nobody is left unaware', async () => {
    await runDailyCheckScenario(authoritativeDailyCheck, 'no-notifier');
  });

  test('daily security check exits non-zero and says so when the notification fails to send', async () => {
    await runDailyCheckScenario(authoritativeDailyCheck, 'telegram-fails');
  });

  test('daily security check can send Telegram notification without leaking token', async () => {
    for (const scriptRelPath of scripts) {
      await runDailyCheckScenario(scriptRelPath, 'telegram');
    }
  });

  for (const [scenario, title] of [
    ['journal-placeholder', 'literal journal placeholder is not counted as a record'],
    ['journal-empty', 'successful empty journal output counts zero records'],
    ['journal-one', 'one structured journal record counts exactly once'],
    ['journal-multiple', 'multiple structured journal records count exactly'],
    ['journal-stderr', 'stderr-only journal diagnostics are visible but never counted'],
    ['journal-failure', 'non-zero journal query exit is visible and never treated as zero'],
    ['journal-permission', 'permission-denied journal query is redacted and never treated as zero'],
    ['journal-malformed', 'malformed structured journal output is unavailable rather than counted'],
    ['journal-hostile', 'hostile journal detail is sanitised and deterministically bounded'],
    ['journal-auth-case-insensitive', 'auth summary and detail preserve case-insensitive matching']
  ]) {
    test(title, async () => {
      await runDailyCheckScenario(authoritativeDailyCheck, scenario);
    });
  }
});

// The runner itself, on a stand-in for the check or a login file that ends Bash. A row is what must fail the scenario
// and what its message must hold. REPORT writes the good report of the scenario it names.
const REFUSED = 'WARN | Journal query failed (exit 1): permission denied: <private-path> token=<redacted> | Review journal access and diagnostics. |';
const GOOD = {
  'journal-empty': ['| SSH/auth failures | PASS | 0 recent auth failure records | None. |', '| Critical system errors | PASS | 0 recent critical journal records | None. |'],
  'journal-permission': [`| SSH/auth failures | ${REFUSED}`, `| Critical system errors | ${REFUSED}`]
};
const REPORT = (scenario, ...extra) => ['mkdir -p "$MAINTENANCE_ROOT/reports"', `cat > "$MAINTENANCE_ROOT/reports/latest-security-check.md" <<'REPORT'`, ...GOOD[scenario], ...extra, 'REPORT'];
const TELEGRAM = (args, report = '| Daily notification configured | PASS | telegram configured |') => [
  'mkdir -p "$MAINTENANCE_ROOT/reports"', `echo '${report}' > "$MAINTENANCE_ROOT/reports/latest-security-check.md"`,
  'echo "Telegram notification sent or not configured."', args
];
const RUNNER_ROWS = [
  // STEP: the step is named, and the report and output are shown.
  ['a report that is wrong', 'journal-empty', { check: ['mkdir -p "$MAINTENANCE_ROOT/reports"', 'echo "a wrong report" > "$MAINTENANCE_ROOT/reports/latest-security-check.md"', 'echo check-said-this', 'echo check-warned-this >&2', 'exit 2'] },
    [/ended with exit code 1$/m, /^Stopped at this step: grep -Fq '\| SSH\/auth failures \| PASS \| 0 recent auth failure records/m, /--- report ---\na wrong report\n/, /--- check stdout ---\ncheck-said-this\n/, /--- check stderr ---\ncheck-warned-this\n/]],
  ['a check that ends with another code', 'journal-empty', { check: [...REPORT('journal-empty'), 'exit 7'] },
    [/^Stopped at this step: test "\$rc" -eq 2$/m, /--- report ---\n\| SSH\/auth failures \| PASS/]],
  ['a check that writes no report', 'journal-empty', { check: ['exit 2'] }, [/^Stopped at this step: grep -Fq/m, /--- report ---\n\(none kept\)/, /--- check stdout ---\n\(empty\)/, /No such file/]],
  ['a check that dies half-way', 'journal-empty', { check: ['mkdir -p "$MAINTENANCE_ROOT/reports"', 'echo half a report > "$MAINTENANCE_ROOT/reports/.security-check.abc123"', 'exit 2'] }, [/^Stopped at this step: grep -Fq/m, /--- report ---\nhalf a report\n/]],
  ['Bash ended from outside while the check runs', 'journal-empty', { check: ['echo check-said-this', 'kill -KILL "$PPID"'] },
    [/^Stopped at this step: .*bash "\$script" > ?"\$tmp\/stdout\.txt"/m, /something else ended Bash/, /--- check stdout ---\ncheck-said-this\n/]],
  // The CI failure: exit code 1, nothing printed, and it is not run again.
  ['Bash ended before the scenario began', 'journal-empty', { login: 'exit 1' }, [/ended with exit code 1$/m, /^Stopped before its first step\.$/m, /something else ended Bash/, /--- report ---\n\(none kept\)/]],
  // PASSED: exit code 0 is not enough.
  ['Bash ended early with 0', 'journal-empty', { login: 'exit 0' }, [/ended with exit code 0$/m, /^Stopped before its first step\.$/m]],
  ['a scenario name nothing checks', 'journal-emtpy', { check: ['exit 2'] }, [/^Stopped at this step: exit 2$/m, /unknown scenario: journal-emtpy/]],
  // ABSENT: text that must not be there.
  ['a secret left in the report', 'journal-permission', { check: [...REPORT('journal-permission', 'token=journal-secret'), 'exit 2'] }, [/^Stopped at this step: absent -Fq 'journal-secret' "\$report"$/m]],
  ['a private path behind a redacted one', 'journal-permission', { check: [...REPORT('journal-permission', '<private-path> /home/private-user/config'), 'exit 2'] }, [/^Stopped at this step: absent -Fq '\/home\/private-user' "\$report"$/m]],
  ['a token in the second of several files', 'telegram', { check: [...TELEGRAM('echo "sent with super-secret-token" > "$CURL_ARGS_FILE"'), 'exit 0'] }, [/^Stopped at this step: absent -R -q 'super-secret-token'/m]],
  ['a file that cannot be read', 'telegram', { check: [...TELEGRAM(':'), 'exit 0'] }, [/^Stopped at this step: absent -R -q 'super-secret-token'/m, /curl-args\.txt: No such file/]]
];
test.describe('a failed daily security check scenario says where it stopped', { concurrency: 4 }, () => {
  for (const [input, scenario, { check, login }, shown] of RUNNER_ROWS) test(input, async (t) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-check-runner-'));
    t.after(() => removeTempFolder(folder, { timeoutMs: 21_000 }));
    const script = path.join(folder, 'check.sh');
    fs.writeFileSync(script, ['#!/usr/bin/env bash', ...(check || ['exit 2']), ''].join('\n'));
    fs.writeFileSync(path.join(folder, '.bash_profile'), `echo started >> "$HOME/starts.txt"\n${login || ':'}\n`);
    await assert.rejects(runDailyCheckScenario(script, scenario, { HOME: folder }), (error) => {
      for (const pattern of shown) assert.match(error.message, pattern);
      return true;
    });
    assert.equal(fs.readFileSync(path.join(folder, 'starts.txt'), 'utf8'), 'started\n', 'run once, never again until it passes');
  });
});

test('daily security check remains operationally read-only', () => {
  const content = fs.readFileSync(path.join(repoRoot, authoritativeDailyCheck), 'utf8');
  assert.doesNotMatch(content, /^\s*(?:sudo\s+)?(?:apt(?:-get)?\s+(?:install|upgrade)|systemctl\s+(?:restart|stop|enable|disable)|docker\s+(?:rm|stop|restart|compose\s+(?:up|down))|ufw\s+(?:allow|deny|delete|enable|disable)|reboot|shutdown)\b/m);
});

test('raw journal temporary files are registered for EXIT cleanup', () => {
  const content = fs.readFileSync(path.join(repoRoot, authoritativeDailyCheck), 'utf8');
  assert.match(content, /JOURNAL_TEMP_FILES=\(\)/);
  assert.match(content, /trap cleanup_temp_files EXIT/);
  assert.match(content, /trap 'exit 143' TERM/);
  assert.equal((content.match(/JOURNAL_TEMP_FILES\+=\("\$[^\"]+"\)/g) || []).length, 4);
  assert.ok(content.indexOf('trap cleanup_temp_files EXIT') < content.indexOf('query_journal_records()'));
});

test('journal detail queries retain the newest bounded record set', () => {
  const content = fs.readFileSync(path.join(repoRoot, authoritativeDailyCheck), 'utf8');
  assert.match(content, /journalctl --quiet --no-pager --lines=80 --output=cat --output-fields=MESSAGE/);
});

test('authoritative and generated daily security checks are byte-aligned', () => {
  assert.deepEqual(
    fs.readFileSync(path.join(repoRoot, generatedDailyCheck)),
    fs.readFileSync(path.join(repoRoot, authoritativeDailyCheck))
  );
});

test('Hostinger/Coolify repo-side evidence artifacts have a docs home', () => {
  const requiredFiles = [
    'skills/codex-ssh-hostinger-coolify-setup-maintainer/SKILL.md',
    'skills/codex-ssh-hostinger-coolify-setup-maintainer/references/hostinger-coolify-production-guide.md',
    'skills/codex-ssh-hostinger-coolify-setup-maintainer/checklists/bootstrap-checklist.md',
    'skills/codex-ssh-hostinger-coolify-setup-maintainer/checklists/deploy-checklist.md',
    'skills/codex-ssh-hostinger-coolify-setup-maintainer/checklists/maintenance-checklist.md',
    'repo/docs/SKILL-SAFETY-MATRIX.md'
  ];

  for (const relPath of requiredFiles) {
    const content = fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
    assert.ok(content.includes(hostingerDocsPath), relPath);
  }
});
