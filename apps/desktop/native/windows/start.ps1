# Starts Aibo's hands in the programs of this PC. Windows compiles them itself, in a moment.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$parts = Get-ChildItem -LiteralPath $here -Filter *.cs | ForEach-Object FullName
Add-Type -Path $parts -ReferencedAssemblies System.Core, System.Drawing, System.Web.Extensions
[Aibo.Loop]::Run()
