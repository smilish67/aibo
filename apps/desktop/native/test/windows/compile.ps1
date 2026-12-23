# Makes the little program Aibo's hands are tried out on, and shows what the compiler says of the helper.
$ErrorActionPreference = 'Stop'
$with = 'System.Core', 'System.Drawing', 'System.Windows.Forms', 'System.Web.Extensions'
$app = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$parts = Get-ChildItem -LiteralPath (Join-Path $app 'windows') -Filter *.cs | ForEach-Object FullName
foreach ($one in @(
    @{ Path = Join-Path $PSScriptRoot 'ledger.cs'; OutputAssembly = Join-Path $PSScriptRoot 'ledger.exe'; OutputType = 'WindowsApplication' }
    @{ Path = $parts; OutputAssembly = Join-Path $PSScriptRoot 'helper.dll'; OutputType = 'Library' }
  )) {
  Remove-Item -LiteralPath $one.OutputAssembly -ErrorAction SilentlyContinue
  Add-Type @one -ReferencedAssemblies $with
}
