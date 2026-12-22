# Parses PowerShell lines with PowerShell's own parser. The lines are read from a JSON file and are never
# run: a generated line can start a program or a job (push-lines.cjs). For each line it writes the number
# of parse errors and every command with its words and the names of the variables in them: a word is null
# for a value that depends on a variable, and '?' for any other word that is not plain text.
param([Parameter(Mandatory)][string]$LinesFile, [Parameter(Mandatory)][string]$OutputFile)
$ErrorActionPreference = 'Stop'
$prefix = 'System.Management.Automation.Language.'
$parsed = foreach ($line in (Get-Content -Raw -Encoding utf8 -LiteralPath $LinesFile | ConvertFrom-Json)) {
  $tokens = $null
  $errors = $null
  $tree = [System.Management.Automation.Language.Parser]::ParseInput([string]$line, [ref]$tokens, [ref]$errors)
  $commands = foreach ($command in $tree.FindAll({ param($node) $node -is [System.Management.Automation.Language.CommandAst] }, $true)) {
    $words = foreach ($element in $command.CommandElements) {
      $value = switch ($element.GetType().FullName.Replace($prefix, '')) {
        'StringConstantExpressionAst' { $element.Value }
        'CommandParameterAst' { $element.Extent.Text }
        'ConstantExpressionAst' { $element.Extent.Text }
        'VariableExpressionAst' { $null }
        'ExpandableStringExpressionAst' { $null }
        default { '?' }
      }
      @{ value = $value }
    }
    $variables = $command.FindAll({ param($node) $node -is [System.Management.Automation.Language.VariableExpressionAst] }, $true) | ForEach-Object { $_.VariablePath.UserPath }
    @{ name = $command.GetCommandName(); words = @($words); variables = @($variables); offset = $command.Extent.StartOffset }
  }
  @{ errors = $errors.Count; commands = @($commands) }
}
ConvertTo-Json -InputObject @($parsed) -Depth 8 -Compress | Set-Content -Encoding utf8 -LiteralPath $OutputFile
