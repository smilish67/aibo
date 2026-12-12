#Requires -Version 5.1
[CmdletBinding()]
param([switch] $CheckOnly)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ManifestName = 'aibo-package.json'
$Source = [System.IO.Path]::GetFullPath($PSScriptRoot)

function Assert-OrdinaryPath([string] $Path, [bool] $Directory) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -ne $Directory -or ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
        throw "예상하지 않은 파일 또는 링크가 있습니다. $Path"
    }
}

function Read-AiboManifest([string] $Folder) {
    Assert-OrdinaryPath $Folder $true
    $path = Join-Path $Folder $ManifestName
    Assert-OrdinaryPath $path $false
    $manifest = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.product -cne 'Aibo' -or $manifest.platform -cne 'win32' -or
        $manifest.arch -notin @('x64', 'arm64') -or $manifest.version -notmatch '^\d+\.\d+\.\d+$') {
        throw '이 폴더에서 Windows용 아이보 패키지를 확인할 수 없습니다.'
    }
    return $manifest
}

function Assert-PackageContents([string] $Folder, [string] $Prefix, [hashtable] $Listed) {
    # Do not traverse reparse points. Only ordinary files named in the manifest may run here.
    foreach ($item in Get-ChildItem -LiteralPath $Folder -Force) {
        $name = $Prefix + $item.Name
        if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
            throw "링크된 항목이 포함되어 있습니다. $name"
        }
        if ($item.PSIsContainer) {
            Assert-PackageContents $item.FullName ($name + '/') $Listed
        } elseif ($name -ne $ManifestName -and -not $Listed.ContainsKey($name)) {
            throw "배포 목록에 없는 파일입니다. 비어 있는 폴더에 다시 압축을 풀어 주세요. $name"
        }
    }
}

function Assert-Package([string] $Folder, $Manifest) {
    $seen = @{}
    foreach ($entry in $Manifest.files) {
        $relative = [string] $entry.path
        if ($relative -notmatch '\A[-a-zA-Z0-9_@.]+(/[-a-zA-Z0-9_@.]+)*\z' -or
            $relative -match '\.(/|$)|(^|/)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|/|$)' -or
            $seen.ContainsKey($relative) -or $relative -eq $ManifestName -or
            $entry.sha256 -notmatch '\A[a-fA-F0-9]{64}\z') {
            throw "배포 파일 목록에 잘못된 경로 또는 해시가 있습니다. $relative"
        }
        $seen[$relative] = $true
        $parts = $relative.Split('/')
        $path = $Folder
        for ($index = 0; $index -lt $parts.Length; ++$index) {
            $path = Join-Path $path $parts[$index]
            Assert-OrdinaryPath $path ($index -lt ($parts.Length - 1))
        }
        $hash = Get-FileHash -LiteralPath $path -Algorithm SHA256
        if ($hash.Hash -ne $entry.sha256 -or (Get-Item -LiteralPath $path).Length -ne $entry.size) {
            throw "파일 내용이 손상되었거나 변경되었습니다. $relative"
        }
    }
    Assert-PackageContents $Folder '' $seen
    foreach ($required in @('Aibo.exe', 'install-windows.ps1', 'resources/app/package.json',
                            'resources/app/out/main/index.cjs', 'resources/app/out/THIRD-PARTY.txt')) {
        if (-not $seen.ContainsKey($required)) {
            throw "필수 파일이 없습니다. $required"
        }
    }
}

function Assert-AiboClosed {
    if ([System.Diagnostics.Process]::GetProcessesByName('Aibo').Length -gt 0) {
        throw '먼저 아이보를 완전히 종료한 다음 설치를 다시 실행해 주세요.'
    }
}

$package = Read-AiboManifest $Source
$manifestHash = (Get-FileHash -LiteralPath (Join-Path $Source $ManifestName) -Algorithm SHA256).Hash
Assert-Package $Source $package
Write-Host ("아이보 {0} Windows {1} 파일 {2}개를 확인했습니다." -f $package.version, $package.arch, $package.files.Count)
if ($CheckOnly) { return }

Assert-AiboClosed
$machine = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
if ($machine -notin @('AMD64', 'ARM64') -or ($package.arch -eq 'arm64' -and $machine -ne 'ARM64')) {
    throw '이 PC에서 실행할 수 있는 아이보 패키지를 선택해 주세요.'
}
$programs = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs'
[void] [System.IO.Directory]::CreateDirectory($programs)
Assert-OrdinaryPath $programs $true
$destination = Join-Path $programs 'Aibo'
$executable = Join-Path $destination 'Aibo.exe'
if ($Source -eq $destination -or $Source.StartsWith($destination + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw '설치 폴더 밖에서 새 배포본을 압축 해제한 후 다시 실행해 주세요.'
}
$updating = Test-Path -LiteralPath $destination
if ($updating) {
    [void] (Read-AiboManifest $destination)
    Assert-OrdinaryPath $executable $false
}

$nonce = [guid]::NewGuid().ToString('N')
$staging = Join-Path $programs ('.Aibo-stage-' + $nonce)
$backup = Join-Path $programs ('Aibo.backup-' + (Get-Date -Format yyyyMMdd-HHmmss) + '-' + $nonce.Substring(0, 8))
$shell = New-Object -ComObject WScript.Shell
$shortcuts = @()
foreach ($location in @('DesktopDirectory', 'Programs')) {
    $folder = [Environment]::GetFolderPath($location)
    if (-not $folder) { throw "바로가기 위치를 찾을 수 없습니다. $location" }
    $shortcutPath = Join-Path $folder 'Aibo.lnk'
    if (Test-Path -LiteralPath $shortcutPath) {
        Assert-OrdinaryPath $shortcutPath $false
        $link = $shell.CreateShortcut($shortcutPath)
        if ($link.TargetPath -ne $executable -or $link.Arguments) {
            throw "다른 바로가기가 있습니다. 이름을 변경한 다음 다시 실행해 주세요. $shortcutPath"
        }
        continue
    }
    $shortcuts += $shortcutPath
}

$moved = $false
$installed = $false
$created = @()
$staged = $false
try {
    [void] (New-Item -ItemType Directory -Path $staging)
    $staged = $true
    foreach ($entry in $package.files) {
        $file = Join-Path $staging $entry.path
        [void] [System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($file))
        [System.IO.File]::Copy((Join-Path $Source $entry.path), $file, $false)
    }
    $newManifest = Join-Path $staging $ManifestName
    [System.IO.File]::Copy((Join-Path $Source $ManifestName), $newManifest, $false)
    if ((Get-FileHash -LiteralPath $newManifest -Algorithm SHA256).Hash -ne $manifestHash) {
        throw '설치 도중 배포 파일 목록이 변경되었습니다.'
    }
    Assert-Package $staging $package
    Assert-AiboClosed
    if ($updating) {
        [System.IO.Directory]::Move($destination, $backup)
        $moved = $true
    }
    [System.IO.Directory]::Move($staging, $destination)
    $installed = $true
    foreach ($path in $shortcuts) {
        if (Test-Path -LiteralPath $path) { throw "이미 같은 이름의 바로가기가 있습니다. $path" }
        $link = $shell.CreateShortcut($path)
        $link.TargetPath = $executable
        $link.WorkingDirectory = $destination
        $link.IconLocation = $executable + ',0'
        $link.Description = '아이보'
        $link.Save()
        $created += $path
    }
} catch {
    foreach ($path in $created) { Remove-Item -LiteralPath $path -ErrorAction SilentlyContinue }
    if ($installed) { [System.IO.Directory]::Move($destination, $staging) }
    if ($moved) { [System.IO.Directory]::Move($backup, $destination) }
    throw
} finally {
    if ($staged -and (Test-Path -LiteralPath $staging)) {
        Assert-OrdinaryPath $staging $true
        Remove-Item -LiteralPath $staging -Recurse -Force
    }
}

Write-Host "설치했습니다. $executable"
if ($moved) { Write-Host "이전 설치 폴더를 보관했습니다. $backup" }
Write-Host '바탕화면 또는 시작 메뉴에서 아이보를 실행하세요.'
