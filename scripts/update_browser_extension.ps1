#Requires -Version 5.1

[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$ExtensionDir
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$install = Get-Item -LiteralPath $ExtensionDir
if (-not ($install -is [IO.DirectoryInfo]) -or -not $install.Parent -or
    (($install.Attributes -bor $install.Parent.Attributes) -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Specify the original unpacked extension directory.'
}

function Read-Manifest($directory) {
    Get-Content -LiteralPath (Join-Path $directory 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
}

$repoApi = 'https://api.github.com/repos/anchoringpoint/VideoCaptioner-Links'
$apiHeaders = @{ Accept = 'application/vnd.github+json' }
$releases = Invoke-RestMethod -Uri "$repoApi/releases?per_page=100" -Headers $apiHeaders -TimeoutSec 30
$release = $releases |
    Where-Object { -not $_.draft -and -not $_.prerelease -and $_.tag_name -match '^chrome-v\d+(\.\d+){1,3}$' } |
    Sort-Object { [version]$_.tag_name.Substring(8) } -Descending | Select-Object -First 1
if (-not $release) { throw 'No stable browser extension release found.' }
$version = $release.tag_name.Substring(8)
$assetName = "VideoCaptioner-Links-Chrome-$version.zip"
$asset = $release.assets | Where-Object { $_.name -ceq $assetName } | Select-Object -First 1
if (-not $asset -or $asset.state -ne 'uploaded' -or $asset.digest -notmatch '^sha256:[a-f0-9]{64}$') {
    throw "GitHub did not provide a SHA-256 digest for $assetName."
}

# Stage and rename on the same volume so the browser can reuse the original path.
$parent = $install.Parent.FullName
$suffix = [guid]::NewGuid().ToString('N')
$stage = Join-Path $parent ".vcl-update-$suffix"
$backupName = "$($install.Name).vcl-backup-$suffix"
$backup = Join-Path $parent $backupName
$lockPath = Join-Path $parent ".$($install.Name).vcl-update.lock"
$parentPrefix = $parent.TrimEnd('\') + '\'
foreach ($managedPath in @($install.FullName, $stage, $backup, $lockPath)) {
    if (-not [IO.Path]::GetFullPath($managedPath).StartsWith($parentPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Update paths must stay in the extension parent directory.'
    }
}

$lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
try {
    $current = Read-Manifest $install.FullName
    if ($current.name -notlike 'VideoCaptioner Links *' -or $current.manifest_version -ne 3) {
        throw 'This directory does not contain a VideoCaptioner Links extension.'
    }
    if ([version]$current.version -ge [version]$version) {
        Write-Output "Already up to date ($($current.version))."
        return
    }

    [IO.Directory]::CreateDirectory($stage) | Out-Null
    $zip = Join-Path $stage $assetName
    $payload = Join-Path $stage 'unpacked'
    $assetApi = "$repoApi/releases/assets/$([long]$asset.id)"
    Write-Output "Downloading $assetName"
    Invoke-WebRequest -Uri $assetApi -Headers @{ Accept = 'application/octet-stream' } -OutFile $zip -UseBasicParsing -TimeoutSec 180
    $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
    if ("sha256:$hash" -ine $asset.digest -or (Get-Item -LiteralPath $zip).Length -ne $asset.size) {
        throw 'The downloaded ZIP does not match the GitHub release digest.'
    }

    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $payload)
    $updated = Read-Manifest $payload
    if ($updated.name -cne $current.name -or $updated.manifest_version -ne 3 -or
        $updated.version -ne $version -or $updated.key -cne $current.key) {
        throw 'The release manifest does not match the existing extension.'
    }

    Rename-Item -LiteralPath $install.FullName -NewName $backupName
    try {
        [IO.Directory]::Move($payload, $install.FullName)
    } catch {
        Rename-Item -LiteralPath $backup -NewName $install.Name
        throw
    }
    Write-Output "Updated to $version. Program-file backup: $backup"
    Write-Output 'Reload the original entry on chrome://extensions or edge://extensions, then refresh open video pages.'
} finally {
    $lock.Dispose()
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
