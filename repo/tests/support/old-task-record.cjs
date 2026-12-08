'use strict';

// The task record an earlier Toolkit kept for its Windows scheduled tasks
// (~/.ai-agent-toolkit/user-state/tasks.json, schema toolkit.tasks.v1). Toolkit no longer reads or
// writes it; tests plant one as raw JSON, the way an old install left it, to show that nothing reads
// it and no task line prints.
const fs = require('node:fs');
const path = require('node:path');

const oldTaskRecordPath = home => path.join(home, '.ai-agent-toolkit', 'user-state', 'tasks.json');

// One old Windows task entry as an earlier release recorded it; `extra` overrides fields.
const oldTaskEntry = (extra = {}) => ({ id: 'fixture-p', name: 'FIXTURE - PROGRAMME SWEEP', host: 'windows', folder: 'FIXTURE', schedule: 'hourly',
  model: null, effort: null, purpose: 'fixture', repository: 'example/widget', created: '2026-10-29T00:00:00.000Z', created_by: 'toolkit-windows-tasks apply',
  job: 'programme-sweep', ...extra });

function plantOldTaskRecord(home, tasks = [oldTaskEntry()]) {
  const file = oldTaskRecordPath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ schema: 'toolkit.tasks.v1', tasks }, null, 2)}\n`);
  return file;
}

module.exports = { oldTaskRecordPath, oldTaskEntry, plantOldTaskRecord };
