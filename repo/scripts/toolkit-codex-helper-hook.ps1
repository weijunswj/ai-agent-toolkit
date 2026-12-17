# AI-AGENT-TOOLKIT:CODEX-HELPER-HOOK-LAUNCHER v1
# Codex runs this through the hook's Windows command (commandWindows): a full powershell.exe path and
# -File, so neither cmd.exe nor PowerShell looks for node or powershell in the opened folder. It starts
# Node from the absolute path setup recorded and lets Node read the hook input on stdin unchanged.

$ErrorActionPreference = "Stop"

try {
  $pluginRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\.."))
  $runtimePath = Join-Path $pluginRoot ".codex-plugin\session-start-runtime.json"
  $hookPath = Join-Path $pluginRoot "repo\scripts\toolkit-codex-helper-hook.cjs"

  if (-not (Test-Path -LiteralPath $runtimePath -PathType Leaf)) { throw "runtime metadata unavailable" }
  if (-not (Test-Path -LiteralPath $hookPath -PathType Leaf)) { throw "helper hook unavailable" }

  try { $runtime = [System.IO.File]::ReadAllText($runtimePath) | ConvertFrom-Json } catch { throw "runtime metadata unreadable" }
  if ([int]$runtime.schema -ne 1) { throw "runtime metadata schema is unsupported" }
  $nodeValue = [string]$runtime.node_path
  if (-not [System.IO.Path]::IsPathRooted($nodeValue)) { throw "Node path is not absolute" }
  $nodePath = [System.IO.Path]::GetFullPath($nodeValue)
  if (-not (Test-Path -LiteralPath $nodePath -PathType Leaf)) { throw "Node executable unavailable" }
} catch {
  $reason = "Toolkit helper hook could not start ($($_.Exception.Message)). Run ``setup toolkit`` in Codex to repair the installed hook."
  # Without Node no Toolkit check can run, so this launcher decides alone, before the guarded call starts.
  # Codex blocks a PreToolUse call on exit 2 with the reason on stderr; any other failure lets the call run
  # (hooks page, https://learn.chatgpt.com/docs/hooks.md, read 2026-10-23). A helper launch, or input that
  # cannot be read, is blocked: the governance check cannot run. A shell command is blocked only when it
  # could commit, push, close an issue, open, edit or merge a pull request in any gh spelling, call the GitHub API, start a host session or
  # touch Toolkit's merge approvals: the commands the attribution check and the merge hold look at. This
  # is a wider match than theirs, written to let none of theirs through. GUARDED in toolkit-shell-call.cjs
  # holds the same list. Other shell commands run, and the
  # non-zero exit shows Codex's hook failure notice.
  $toolName = $null; $command = ''
  try {
    # Codex sends UTF-8; [Console]::In would decode it with the console code page.
    $request = (New-Object System.IO.StreamReader ([Console]::OpenStandardInput()), ([System.Text.UTF8Encoding]::new($false))).ReadToEnd() | ConvertFrom-Json
    $toolName = [string]$request.tool_name
    if ($null -ne $request.tool_input) { $command = [string]$request.tool_input.command + ' ' + [string]$request.tool_input.cmd }
  } catch { $toolName = $null }
  # Also read the command as the shell may spell its words (spellingReadings in toolkit-shell-call.cjs):
  # g"it", gi\t, $'git', $'\x67it', a line continuation inside a word, {git,push}, {{gh,pr},merge} and
  # gi{t..t} run git or gh. This screen reads brace groups in time linear in the text: each sequence as
  # its first item (the word a command or subcommand runs as), then every brace dropped and every comma
  # read as a space and as nothing. A reading is added only when it differs from the text.
  $marks = '["''`\\$\u2018-\u201e]'
  $unmarked = $command -replace $marks, ''
  $joinedText = $command -replace '[\\`](?:\r?\n|(?:\\r)?\\n)', ''
  $spelled = if ($joinedText -match '\\(?:x[0-9A-Fa-f]|u[0-9A-Fa-f]|U[0-9A-Fa-f]|[0-7])') {
    [regex]::Replace($joinedText, '\\(?:x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|([0-7]{1,3}))', {
      param($found)
      $code = if ($found.Groups[4].Success) { [Convert]::ToInt64($found.Groups[4].Value, 8) } else { [Convert]::ToInt64($found.Groups[1].Value + $found.Groups[2].Value + $found.Groups[3].Value, 16) }
      if ($code -le 0x10FFFF -and ($code -lt 0xD800 -or $code -gt 0xDFFF)) { [char]::ConvertFromUtf32([int]$code) } else { '' }
    }) -replace $marks, ''
  } else { $joinedText -replace $marks, '' }
  $readings = @($unmarked)
  if ($spelled -cne $unmarked) { $readings += $spelled }
  if ($spelled.Contains('{')) {
    $sequenced = ($spelled -replace '\{(?:(-?\d{1,9})\.\.-?\d{1,9}|([A-Za-z])\.\.[A-Za-z])(?:\.\.-?\d{1,9})?\}', '$1$2') -replace '[{}]', ''
    $readings += ($sequenced -replace ',', ' '), ($sequenced -replace ',', '')
  }
  $command = (@($command) + @($readings | Where-Object { $_ -cne $command })) -join "`n"
  # Words that stand in this order, each looked for from where the one before it ends, so the search is one
  # pass over the text (WordsInOrder in toolkit-shell-call.cjs). As one pattern (git, anything, push)
  # 180,000 characters of git words outlasted Codex's 120-second hook limit, and Codex then runs the call.
  $guardedWords = @(@('git', 'commit|push'), @('gh', 'pr', 'create|new|edit|merge'), @('gh', 'issue', 'close'), @('gh', 'merge|sync|alias|api'))
  $inOrder = $false
  foreach ($words in $guardedWords) {
    $at = 0
    foreach ($word in $words) {
      $found = [regex]::new("\b(?:$word)\b", [System.Text.RegularExpressions.RegexOptions]::IgnoreCase).Match($command, $at)
      if (-not $found.Success) { break }
      $at = $found.Index + $found.Length
    }
    if ($found.Success) { $inOrder = $true; break }
  }
  $guardedShell = $inOrder -or $command -match'merge-approvals|user-state|TOOLKIT_HOST_SESSION|toolkit-(?:merge-hold|governance-hook|codex-helper-hook)' -or $command -match '\b(?:claude|codex)\b'
  # The shell tool names Codex may report (toolkit-shell-call.cjs holds the same list).
  $shellTool = $toolName -cmatch '^(?:Bash|PowerShell|Monitor|exec_command|shell|local_shell)$'
  if ($shellTool -and -not $guardedShell) {
    [Console]::Error.WriteLine($reason)
    exit 1
  }
  $deny = @{ hookSpecificOutput = @{ hookEventName = 'PreToolUse'; permissionDecision = 'deny'; permissionDecisionReason = $reason } }
  [Console]::Out.WriteLine(($deny | ConvertTo-Json -Compress -Depth 4))
  [Console]::Error.WriteLine($reason)
  exit 2
}

& $nodePath $hookPath
exit $LASTEXITCODE
