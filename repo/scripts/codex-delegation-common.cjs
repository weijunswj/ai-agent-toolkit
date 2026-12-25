'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { hideSecrets } = require('./toolkit-secret-words.cjs');

const CODEX_AGENT_MAX_THREADS = 1;
// agents.max_depth is not in OpenAI's Codex config reference or subagents page (read 2026-10-23);
// Codex CLI 0.164 accepts max_depth = 1 and runs one helper under it (device check, 2026-10-23).
// Depth 1 lets the root start helpers and stops helpers from starting their own (third-party
// sources; not verified on a host).
const CODEX_AGENT_MAX_DEPTH = 1;
const CODEX_V2_RAM_SAFE_HELPERS = 1;
const CODEX_DELEGATION_BEGIN = '# AI-AGENT-TOOLKIT:BEGIN CODEX-DELEGATION-LIMITS v1';
const CODEX_DELEGATION_END = '# AI-AGENT-TOOLKIT:END CODEX-DELEGATION-LIMITS';
const CODEX_V2_ENABLEMENT_BEGIN = '# AI-AGENT-TOOLKIT:BEGIN CODEX-V2-ENABLEMENT v1';
const CODEX_V2_ENABLEMENT_END = '# AI-AGENT-TOOLKIT:END CODEX-V2-ENABLEMENT';
const CODEX_HELPER_CAPACITY_BEGIN = '# AI-AGENT-TOOLKIT:BEGIN CODEX-HELPER-CAPACITY v3';
const CODEX_HELPER_CAPACITY_END = '# AI-AGENT-TOOLKIT:END CODEX-HELPER-CAPACITY';
const CODEX_ROOT_GUIDANCE_BEGIN = '# AI-AGENT-TOOLKIT:BEGIN CODEX-ROOT-GUIDANCE v1';
const CODEX_ROOT_GUIDANCE_END = '# AI-AGENT-TOOLKIT:END CODEX-ROOT-GUIDANCE';
const CODEX_HELPER_GUIDANCE_BEGIN = '# AI-AGENT-TOOLKIT:BEGIN CODEX-HELPER-GUIDANCE v1';
const CODEX_HELPER_GUIDANCE_END = '# AI-AGENT-TOOLKIT:END CODEX-HELPER-GUIDANCE';
const CODEX_V2_ROOT_GUIDANCE = 'Root-first. Capacity is only a backstop, not launch permission. Launch only independent, non-overlapping work with material benefit, active topology and resource admission, verified medium non-fast child execution, meaningful concurrent root work, and a root-owned integration plan. Otherwise stay root-only. Root works immediately and retains final judgment.';
const CODEX_V2_HELPER_GUIDANCE = 'Complete only the assigned bounded task. Apply the same launch gate before any child: active topology and admission, independent non-overlapping scope, material benefit, verified medium non-fast execution, and meaningful work retained by this agent. Never inherit fast mode. Return unsupported expertise needs to the root.';
const RESTORE_FLAG = '--restore-codex-delegation-backup';
const TOML_PARSE_CACHE = new Map();

const PYTHON_TOML_INSPECT = String.raw`
import json, sys, tomllib
raw = sys.stdin.buffer.read()
try:
    text = raw.decode('utf-8')
except UnicodeDecodeError as exc:
    print(json.dumps({'ok': False, 'kind': 'encoding', 'detail': str(exc)}))
    raise SystemExit(0)
try:
    parsed = tomllib.loads(text)
except Exception as exc:
    print(json.dumps({'ok': False, 'kind': 'parse', 'detail': str(exc)}))
    raise SystemExit(0)
def scalar(value):
    return value if type(value) in (int, float, str, bool) or value is None else None

def inspected_values(table, keys):
    values = {}
    for key in keys:
        if type(table) is dict and key in table:
            value = table[key]
            values[key] = {
                'present': True,
                'type': type(value).__name__,
                'exact_int': type(value) is int,
                'value': scalar(value),
            }
        else:
            values[key] = {'present': False}
    return values

agents = parsed.get('agents', None)
features = parsed.get('features', None)
multi_agent_v2 = features.get('multi_agent_v2', None) if type(features) is dict else None
print(json.dumps({
    'ok': True,
    'agents_present': agents is not None,
    'agents_is_table': type(agents) is dict if agents is not None else None,
    'agents_type': type(agents).__name__ if agents is not None else None,
    'values': inspected_values(agents, ('max_threads', 'max_depth')),
    'child_tables': sorted(str(key) for key, value in agents.items() if type(value) is dict) if type(agents) is dict else [],
    'features_present': features is not None,
    'features_is_table': type(features) is dict if features is not None else None,
    'multi_agent_v2_present': multi_agent_v2 is not None,
    'multi_agent_v2_is_table': type(multi_agent_v2) is dict if multi_agent_v2 is not None else None,
    'multi_agent_v2_type': type(multi_agent_v2).__name__ if multi_agent_v2 is not None else None,
    'multi_agent_v2_scalar': scalar(multi_agent_v2),
    'multi_agent_v2_values': inspected_values(multi_agent_v2, (
        'enabled',
        'max_concurrent_threads_per_session',
        'root_agent_usage_hint_text',
        'subagent_usage_hint_text',
    )),
}, sort_keys=True))
`;

const PYTHON_TOML_DOCUMENT = String.raw`
import json, sys, tomllib
raw = sys.stdin.buffer.read()
try:
    text = raw.decode('utf-8')
except UnicodeDecodeError as exc:
    print(json.dumps({'ok': False, 'kind': 'encoding', 'detail': str(exc)}))
    raise SystemExit(0)
try:
    parsed = tomllib.loads(text)
except Exception as exc:
    print(json.dumps({'ok': False, 'kind': 'parse', 'detail': str(exc)}))
    raise SystemExit(0)
def plain(value):
    if type(value) is dict:
        return {'t': 'table', 'v': {key: plain(item) for key, item in value.items()}}
    if type(value) is list:
        return {'t': 'array', 'v': [plain(item) for item in value]}
    if type(value) in (str, bool):
        return {'t': type(value).__name__, 'v': value}
    return {'t': type(value).__name__, 'v': repr(value)}
print(json.dumps({'ok': True, 'doc': plain(parsed)}, sort_keys=True))
`;

function helpersToTotalThreads(helperCount) {
  if (!Number.isSafeInteger(helperCount) || helperCount < 0) throw new Error('Helper count must be a non-negative integer.');
  return helperCount + 1;
}

function totalThreadsToHelpers(totalThreads) {
  if (!Number.isSafeInteger(totalThreads) || totalThreads < 1) return null;
  return totalThreads - 1;
}

function cleanError(error) {
  return hideSecrets(error && error.message ? error.message : error || 'unknown error').replace(/[\r\n]+/g, ' ').slice(0, 300);
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function defaultCodexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

function codexConfigPath() {
  return path.join(defaultCodexHome(), 'config.toml');
}

function backupRoot(configPath = codexConfigPath()) {
  // Keep backups beside the selected CODEX_HOME's owning home. This keeps
  // isolated editor/test homes self-contained and avoids touching real state.
  return path.join(path.dirname(path.dirname(path.resolve(configPath))), '.ai-agent-toolkit', 'backups', 'codex-delegation');
}

function pythonCandidates() {
  const explicit = String(process.env.AI_AGENT_TOOLKIT_PYTHON || '').trim();
  const candidates = [];
  if (explicit) candidates.push({ command: explicit, args: [] });
  if (process.platform === 'win32') candidates.push({ command: 'py', args: ['-3'] });
  candidates.push({ command: 'python3', args: [] }, { command: 'python', args: [] });
  const seen = new Set();
  return candidates.filter((entry) => {
    const key = `${entry.command}\u0000${entry.args.join('\u0000')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// The whole Python lookup shares one time budget. A first Python start on a busy machine can take
// more than 10 s, and a fixed 10 s for each command read a working Python as missing; the budget is
// no longer than the old worst case of three 10 s tries. A command that runs out of time is a Python
// that started, so the lookup stops there instead of starting another one on the same busy machine.
const TOML_PARSE_BUDGET_MS = 30000;

// Runs a tomllib script over the given bytes with the first usable Python 3.11+ and returns its
// JSON result, cached by script and input digest. Python runs isolated (-I: neither the working
// folder nor the script folder on sys.path, no PYTHON* variables, no user site) from this Toolkit
// folder, so a json.py or tomllib.py in the folder a coding app was opened in is never imported.
function runTomlScript(script, bytes, { spawn = spawnSync, candidates = pythonCandidates(), budgetMs = TOML_PARSE_BUDGET_MS, now = Date.now } = {}) {
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || '');
  const cacheKey = `${sha256(Buffer.from(script))}:${sha256(input)}`;
  if (TOML_PARSE_CACHE.has(cacheKey)) return JSON.parse(JSON.stringify(TOML_PARSE_CACHE.get(cacheKey)));
  const failures = [];
  let timedOut = false;
  const deadline = now() + budgetMs;
  for (const candidate of candidates) {
    const remaining = deadline - now();
    if (remaining <= 0) {
      failures.push(`${candidate.command}: not tried, the ${budgetMs / 1000} s limit was used up`);
      timedOut = true;
      break;
    }
    const result = spawn(candidate.command, [...candidate.args, '-I', '-c', script], {
      cwd: __dirname,
      input,
      encoding: 'utf8',
      windowsHide: true,
      timeout: remaining,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.error && result.error.code === 'ENOENT') continue;
    if (result.error && result.error.code === 'ETIMEDOUT') {
      failures.push(`${candidate.command}: did not finish within the ${budgetMs / 1000} s limit`);
      timedOut = true;
      break;
    }
    if (result.error) {
      failures.push(`${candidate.command}: ${cleanError(result.error)}`);
      continue;
    }
    if (result.status !== 0) {
      failures.push(`${candidate.command}: ${cleanError(result.stderr || `TOML parser exited with ${result.status}`)}`);
      continue;
    }
    try {
      const parsed = JSON.parse(String(result.stdout || '').trim());
      const value = { ...parsed, parser: `${candidate.command}${candidate.args.length ? ` ${candidate.args.join(' ')}` : ''} tomllib` };
      TOML_PARSE_CACHE.set(cacheKey, value);
      return JSON.parse(JSON.stringify(value));
    } catch (error) {
      failures.push(`${candidate.command}: TOML parser returned invalid JSON: ${cleanError(error)}`);
    }
  }
  // A lookup that ran out of time found a Python that started, so its reason names the time limit,
  // not a missing Python.
  const reason = timedOut
    ? `Python did not finish reading the Codex config within the ${budgetMs / 1000} s limit; try again when the computer is less busy`
    : 'A Python runtime with the standard-library tomllib parser is required for safe Codex config inspection';
  return {
    ok: false,
    kind: 'parser-unavailable',
    timedOut,
    budgetMs,
    detail: `${reason}: ${failures.join('; ') || 'no usable Python command found'}`,
  };
}

// The plain reason a failed lookup gives a reader, followed by what Python was needed for (such as
// 'to check the edit'): the time limit when Python ran out of time, else the Python it needs.
function pythonUnavailableReason(parsed, task) {
  return parsed && parsed.timedOut
    ? `Python did not finish within the ${(parsed.budgetMs || TOML_PARSE_BUDGET_MS) / 1000} s limit ${task}; try again when the computer is less busy`
    : `Python 3.11 or later is needed ${task}`;
}

function parseTomlStructurally(bytes) {
  return runTomlScript(PYTHON_TOML_INSPECT, bytes);
}

// The whole parsed document as { ok, doc }, where every value is { t: type, v: value } and scalars
// other than strings and booleans are kept as their exact Python repr, so two parses compare exactly.
function parseTomlDocument(bytes) {
  return runTomlScript(PYTHON_TOML_DOCUMENT, bytes);
}

module.exports = {
  CODEX_AGENT_MAX_THREADS,
  CODEX_AGENT_MAX_DEPTH,
  CODEX_V2_RAM_SAFE_HELPERS,
  CODEX_DELEGATION_BEGIN,
  CODEX_DELEGATION_END,
  CODEX_V2_ENABLEMENT_BEGIN,
  CODEX_V2_ENABLEMENT_END,
  CODEX_HELPER_CAPACITY_BEGIN,
  CODEX_HELPER_CAPACITY_END,
  CODEX_ROOT_GUIDANCE_BEGIN,
  CODEX_ROOT_GUIDANCE_END,
  CODEX_HELPER_GUIDANCE_BEGIN,
  CODEX_HELPER_GUIDANCE_END,
  CODEX_V2_ROOT_GUIDANCE,
  CODEX_V2_HELPER_GUIDANCE,
  RESTORE_FLAG,
  cleanError,
  sha256,
  defaultCodexHome,
  codexConfigPath,
  backupRoot,
  parseTomlStructurally,
  parseTomlDocument,
  runTomlScript,
  pythonUnavailableReason,
  TOML_PARSE_BUDGET_MS,
  helpersToTotalThreads,
  totalThreadsToHelpers,
};
