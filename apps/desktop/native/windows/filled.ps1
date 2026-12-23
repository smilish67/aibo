# Says whether something fills the screen in front of the person: a film, a game, a talk with slides.
# Windows holds back its own messages then, and Aibo stays in too. One line at each change, 1 or 0. It
# ends with the app that started it.
$ErrorActionPreference = 'Stop'
$windows = Add-Type -PassThru -Namespace Aibo -Name Filled -MemberDefinition '
[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);'
$end = [Console]::OpenStandardInput().ReadAsync((New-Object byte[] 1), 0, 1)
$last = $null
while (-not $end.IsCompleted) {
    $state = 0
    # A program fills the screen, a game does, or slides are being shown.
    $filled = ($windows::SHQueryUserNotificationState([ref]$state) -eq 0) -and (2, 3, 4 -contains $state)
    if ($filled -ne $last) {
        [Console]::Out.WriteLine([int]$filled)
        [Console]::Out.Flush()
        $last = $filled
    }
    Start-Sleep -Milliseconds 1200
}
