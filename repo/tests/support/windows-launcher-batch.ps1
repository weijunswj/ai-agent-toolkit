# Runs one launcher script for many hook inputs in this one PowerShell (windows-launcher-batch.cjs), so a
# test does not start PowerShell for each input. This process's standard input is a file that starts empty:
# each input's bytes are added to its end just before the launcher runs, so the launcher reads them from
# standard input to the end of the file, as it reads a pipe. The names here are ones no launcher uses.
# An input still running after LimitMs ends this process, and the file `current` says which one it was.
param([string]$BatchFolder, [int]$LimitMs)
$ErrorActionPreference = 'Stop'
$batchCases = [System.IO.File]::ReadAllText((Join-Path $BatchFolder 'cases.json')) | ConvertFrom-Json
$batchOut = [Console]::Out
$batchError = [Console]::Error
$batchResults = New-Object System.Collections.ArrayList
# The timer calls this process's own Kill: a PowerShell block could not run while the launcher does.
$batchLimit = New-Object System.Threading.CancellationTokenSource
[void]$batchLimit.Token.Register([Delegate]::CreateDelegate([Action], [System.Diagnostics.Process]::GetCurrentProcess(), 'Kill'))
foreach ($batchCase in $batchCases) {
  [System.IO.File]::WriteAllText((Join-Path $BatchFolder 'current'), [string]($batchResults.Count + 1))
  $batchLimit.CancelAfter($LimitMs)
  $batchStream = New-Object System.IO.FileStream (Join-Path $BatchFolder 'stdin'), 'Append', 'Write', 'ReadWrite'
  $batchBytes = [Convert]::FromBase64String($batchCase.input)
  $batchStream.Write($batchBytes, 0, $batchBytes.Length)
  $batchStream.Dispose()
  $batchStdout = New-Object System.IO.StringWriter
  $batchStderr = New-Object System.IO.StringWriter
  [Console]::SetOut($batchStdout)
  [Console]::SetError($batchStderr)
  $global:LASTEXITCODE = $null
  try { & $batchCase.launcher } finally { [Console]::SetOut($batchOut); [Console]::SetError($batchError) }
  [void]$batchResults.Add(@{ status = $global:LASTEXITCODE; stdout = $batchStdout.ToString(); stderr = $batchStderr.ToString() })
}
$batchLimit.CancelAfter(-1)
[System.IO.File]::WriteAllText((Join-Path $BatchFolder 'results.json'), (ConvertTo-Json -InputObject $batchResults.ToArray() -Compress), [System.Text.UTF8Encoding]::new($false))
