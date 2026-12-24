'use strict';

// Ends a Windows command wrapper (cmd.exe running a .cmd file) and every program it started, and nothing else.
// Ending the wrapper alone leaves the real program behind it running. Windows keeps only the process number of a
// program's parent, and gives a number to another program once its owner has ended, so a number alone could name a
// program that has nothing to do with the wrapper. Here a program is the wrapper's only when it also started while
// its parent ran: the wrapper between `startedMs` and `endedMs`, each program behind it after its parent started
// and before that parent ended. This also finds the program behind a wrapper that has already ended. A program
// whose parent between it and the wrapper ended before setup looked cannot be traced, and is left alone.

const { runWindowsPowerShell } = require('./toolkit-process-owner.cjs');

// Windows PowerShell starts and lists every program twice or more; at full load that can take many seconds.
const END_LIMIT_MS = 60 * 1000;
// The system stamps a start with its last clock tick, up to 16 ms before the time read just before it.
const CLOCK_TICK_MS = 100;
const MAX_FILETIME = '9223372036854775807';
const fileTime = ms => String((BigInt(Math.floor(ms)) + 11644473600000n) * 10000n);

// $ran: each program known to be the wrapper's, as number, start and end. A program is opened before its start is
// checked and it is ended through that same handle, so its number cannot change hands in between. A wrapper the
// caller believes is running may have ended a moment ago; the caller's own handle still keeps its number then.
const SCRIPT = `$ErrorActionPreference = 'Stop'
$ran = New-Object Collections.ArrayList; $left = New-Object Collections.ArrayList; $script:ended = 0
function Stop-IfOurs([int]$id, [long]$from, [long]$to) {
  try { $p = [Diagnostics.Process]::GetProcessById($id) } catch { return }
  try { [void]$p.Handle; $start = $p.StartTime.ToFileTimeUtc() } catch { if (-not $p.HasExited) { [void]$left.Add($id) }; return }
  if ($start -lt $from -or $start -gt $to) { return }
  try { $p.Kill() } catch { }
  if ($p.WaitForExit(10000)) { [void]$ran.Add(@($id, $start, [DateTime]::UtcNow.ToFileTimeUtc())); $script:ended++ } else { [void]$left.Add($id) }
}
function Test-Listed([int]$id) { try { [void][Diagnostics.Process]::GetProcessById($id); $true } catch { $false } }
if (ROOT_ENDED) { [void]$ran.Add(@(ROOT, FROM, TO)) } else {
  if (Test-Listed ROOT) { Stop-IfOurs ROOT FROM TO }
  if ($ran.Count -eq 0) {
    if (Test-Listed ROOT) { [Console]::Out.Write('left:ROOT'); exit 0 }
    [void]$ran.Add(@(ROOT, FROM, [DateTime]::UtcNow.ToFileTimeUtc()))
  }
}
do {
  $before = $script:ended; $left.Clear(); $seen = [DateTime]::UtcNow.ToFileTimeUtc()
  $all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId)
  for ($i = 0; $i -lt $ran.Count; $i++) {
    $one = $ran[$i]
    foreach ($p in $all) { if ($p.ParentProcessId -eq $one[0] -and $p.ProcessId -ne $one[0]) { Stop-IfOurs $p.ProcessId $one[1] ([Math]::Min($one[2], $seen)) } }
  }
} while ($script:ended -gt $before)
[Console]::Out.Write('left:' + ($left -join ','))`;

// `endedMs`: when the wrapper was seen to have ended, or undefined while it still runs. Returns '' once nothing of
// it is left running, else the reason that is not proven.
function endWrappedProgram({ pid, startedMs, endedMs }, { limitMs = END_LIMIT_MS, run = runWindowsPowerShell } = {}) {
  const ended = endedMs !== undefined;
  const script = SCRIPT.replace('ROOT_ENDED', ended ? '$true' : '$false').replaceAll('ROOT', String(pid))
    .replaceAll('FROM', fileTime(startedMs - CLOCK_TICK_MS)).replaceAll('TO', ended ? fileTime(endedMs) : MAX_FILETIME);
  const { ok, text, late } = run(script, limitMs);
  if (late) return `time ran out after ${limitMs / 1000} seconds`;
  if (!ok || !text.startsWith('left:')) return 'Windows PowerShell could not list the programs it started';
  const left = text.slice('left:'.length);
  return left ? `process ${left.replaceAll(',', ', ')} could not be ended` : '';
}

module.exports = Object.freeze({ END_LIMIT_MS, endWrappedProgram });
