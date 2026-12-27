# AI-AGENT-TOOLKIT:PROGRAMME-CHECKPOINT-HOOK-LAUNCHER v1
# Codex runs this through the turn-end hook's Windows command (commandWindows): a full powershell.exe
# path and -File, so neither cmd.exe nor PowerShell looks for node or powershell in the opened folder. It
# starts Node from the absolute path setup recorded and lets Node read the hook input on stdin unchanged.
# Unlike the other launchers it never fails the hook: it always exits 0 and says nothing of its own, since Codex reads
# turn-end stdout as JSON. What the hook prints (a builder's reminder to save its work) goes through as it is.
# It tells the hook when it began itself (--started, milliseconds since 1970), so the hook's own time limit counts from there.
# It reads files with .NET alone: PowerShell's own commands (Test-Path, Join-Path, ConvertFrom-Json) load modules first, which
# took 1.7 seconds of the app's 10 on a computer where PowerShell had not run before.

$ErrorActionPreference = "Stop"

try {
  $started = ([DateTimeOffset][System.Diagnostics.Process]::GetCurrentProcess().StartTime).ToUnixTimeMilliseconds()
  $pluginRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($PSScriptRoot, "..\.."))
  $runtimePath = [System.IO.Path]::Combine($pluginRoot, ".codex-plugin\session-start-runtime.json")
  $hookPath = [System.IO.Path]::Combine($pluginRoot, "repo\scripts\toolkit-programme-checkpoint-hook.cjs")

  if (-not [System.IO.File]::Exists($hookPath)) { exit 0 }

  # The two fields setup writes there. A JSON text's escapes are ones a regular expression has too.
  $runtime = [System.IO.File]::ReadAllText($runtimePath)
  if ($runtime -notmatch '"schema"\s*:\s*1\s*[,}]') { exit 0 }
  if ($runtime -notmatch '"node_path"\s*:\s*"((?:[^"\\]|\\.)+)"') { exit 0 }
  $nodeValue = [regex]::Unescape($Matches[1])
  if (-not [System.IO.Path]::IsPathRooted($nodeValue)) { exit 0 }
  $nodePath = [System.IO.Path]::GetFullPath($nodeValue)
  if (-not [System.IO.File]::Exists($nodePath)) { exit 0 }
} catch {
  exit 0
}

& $nodePath $hookPath --started $started
exit 0
