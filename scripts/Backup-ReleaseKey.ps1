# Rewrap the existing private key with an owner-chosen portable backup password.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$BackupPath,
    [switch]$Restore,
    [Security.SecureString]$BackupPassword,
    [string]$SigningDirectory = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'OneSplit/Signing')
)
$ErrorActionPreference = 'Stop'
$project = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')) + [IO.Path]::DirectorySeparatorChar
$target = [IO.Path]::GetFullPath($BackupPath)
if ($target.StartsWith($project, [StringComparison]::OrdinalIgnoreCase)) { throw 'Choose a private backup location outside the source repository.' }
$folder = [IO.Path]::GetFullPath($SigningDirectory)
if (($folder + [IO.Path]::DirectorySeparatorChar).StartsWith($project, [StringComparison]::OrdinalIgnoreCase)) { throw 'Choose a signing location outside the source repository.' }
$key = Join-Path $folder 'onesplit-release.p12'
$protected = Join-Path $folder 'password.dpapi'
$keytool = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin/keytool.exe' } else { 'keytool.exe' }
if ($Restore) {
    if (!(Test-Path -LiteralPath $target -PathType Leaf)) { throw 'The portable backup is missing.' }
    if ((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath $protected)) { throw 'The destination already contains a signing identity.' }
    [void][IO.Directory]::CreateDirectory($folder)
    $acl = Get-Acl -LiteralPath $folder
    $acl.SetAccessRuleProtection($true,$false)
    $rule = [Security.AccessControl.FileSystemAccessRule]::new(
        [Security.Principal.WindowsIdentity]::GetCurrent().User,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
    $acl.SetAccessRule($rule)
    Set-Acl -LiteralPath $folder -AclObject $acl
    $localPassword = [byte[]]::new(48)
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($localPassword) } finally { $rng.Dispose() }
    $secure = ConvertTo-SecureString ([Convert]::ToBase64String($localPassword)) -AsPlainText -Force
    $inputFile = $target
    $outputFile = $key
} else {
    if ((Test-Path -LiteralPath $target) -or !(Test-Path -LiteralPath $key -PathType Leaf)) { throw 'Choose a new backup filename; the original signing key must exist.' }
    $secure = Get-Content -LiteralPath $protected -Raw | ConvertTo-SecureString
    $inputFile = $key
    $outputFile = $target
}
if (!$BackupPassword) { $BackupPassword = Read-Host 'Portable backup password (save it in your password manager)' -AsSecureString }
if ($BackupPassword.Length -lt 12) { throw 'Use at least 12 characters for the portable backup password.' }
$oldSrc = $env:ONESPLIT_SOURCE_PASS
$oldDst = $env:ONESPLIT_DEST_PASS
$tmp = $outputFile + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
try {
    $local = [Net.NetworkCredential]::new('', $secure).Password
    $portable = [Net.NetworkCredential]::new('', $BackupPassword).Password
    $env:ONESPLIT_SOURCE_PASS = if ($Restore) { $portable } else { $local }
    $env:ONESPLIT_DEST_PASS = if ($Restore) { $local } else { $portable }
    & $keytool -importkeystore -noprompt -srcstoretype PKCS12 -deststoretype PKCS12 -srckeystore $inputFile -destkeystore $tmp -srcalias onesplit-release -destalias onesplit-release -srcstorepass:env ONESPLIT_SOURCE_PASS -deststorepass:env ONESPLIT_DEST_PASS
    if ($LASTEXITCODE -ne 0) { throw 'Key import failed.' }
    $certA = & $keytool -exportcert -rfc -keystore $inputFile -alias onesplit-release -storepass:env ONESPLIT_SOURCE_PASS
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read original public certificate.' }
    $certB = & $keytool -exportcert -rfc -keystore $tmp -alias onesplit-release -storepass:env ONESPLIT_DEST_PASS
    if ($LASTEXITCODE -ne 0 -or ($certA -join '') -cne ($certB -join '')) { throw 'Restored certificate mismatch.' }
    [IO.File]::Move($tmp,$outputFile)
    if ($Restore) { $secure | ConvertFrom-SecureString | Set-Content -LiteralPath $protected -NoNewline -Encoding ascii }
    Write-Output 'Certificate matched. Key operation completed.'
} finally {
    $env:ONESPLIT_SOURCE_PASS = $oldSrc
    $env:ONESPLIT_DEST_PASS = $oldDst
    $local = $null
    $portable = $null
    if ([IO.File]::Exists($tmp)) { [IO.File]::Delete($tmp) }
}
