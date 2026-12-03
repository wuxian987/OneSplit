# Builds using a persistent, private, current-user Windows signing identity.
[CmdletBinding()]
param([string]$Python = "python", [string]$OutputPath)
$ErrorActionPreference = "Stop"
$signDir = Join-Path ([Environment]::GetFolderPath("LocalApplicationData")) "OneSplit/Signing"
$keyFile = Join-Path $signDir "onesplit-release.p12"
$passwordFile = Join-Path $signDir "password.dpapi"
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
if (!(Test-Path -LiteralPath $signDir)) {
    [void][IO.Directory]::CreateDirectory($signDir)
}
$acl = Get-Acl -LiteralPath $signDir
$rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
if (!$acl.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $owner -or
        $rules[0].FileSystemRights -ne [Security.AccessControl.FileSystemRights]::FullControl) {
    $privateAcl = [Security.AccessControl.DirectorySecurity]::new()
    $privateAcl.SetAccessRuleProtection($true, $false)
    $inherit = [Security.AccessControl.InheritanceFlags]"ContainerInherit,ObjectInherit"
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($owner, "FullControl", $inherit, "None", "Allow")
    $privateAcl.SetAccessRule($rule)
    Set-Acl -LiteralPath $signDir -AclObject $privateAcl
}
$keyExists = Test-Path -LiteralPath $keyFile
$secretExists = Test-Path -LiteralPath $passwordFile
if ($keyExists -ne $secretExists) { throw "Incomplete signing setup. Recover the original key and password before building." }
$names = @("ONESPLIT_KEYSTORE","ONESPLIT_KEY_ALIAS","ONESPLIT_STORE_PASSWORD","ONESPLIT_KEY_PASSWORD")
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, "Process") }
try {
    if ($keyExists) {
        $secure = Get-Content -LiteralPath $passwordFile -Raw | ConvertTo-SecureString
        $plain = [Net.NetworkCredential]::new("", $secure).Password
    } else {
        $random = [byte[]]::new(48)
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($random) } finally { $rng.Dispose() }
        $plain = [Convert]::ToBase64String($random)
        $secure = ConvertTo-SecureString $plain -AsPlainText -Force
        $secure | ConvertFrom-SecureString | Set-Content -LiteralPath $passwordFile -NoNewline -Encoding ascii
    }
    $env:ONESPLIT_KEYSTORE = $keyFile
    $env:ONESPLIT_KEY_ALIAS = "onesplit-release"
    $env:ONESPLIT_STORE_PASSWORD = $plain
    $env:ONESPLIT_KEY_PASSWORD = $plain
    if (!$keyExists) {
        $keytool = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME "bin/keytool.exe" } else { "keytool.exe" }
        & $keytool -genkeypair -keystore $keyFile -storetype PKCS12 -alias $env:ONESPLIT_KEY_ALIAS -storepass:env ONESPLIT_STORE_PASSWORD -keypass:env ONESPLIT_KEY_PASSWORD -keyalg RSA -keysize 3072 -sigalg SHA256withRSA -validity 36500 -dname "CN=OneSplit Release"
        if ($LASTEXITCODE -ne 0) { throw "Could not create release identity." }
    }
    $buildArgs = @((Join-Path $PSScriptRoot "build_android.py"), "--release")
    if ($OutputPath) { $buildArgs += @("--output", $OutputPath) }
    & $Python @buildArgs
    if ($LASTEXITCODE -ne 0) { throw "APK build failed." }
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $previous[$name], "Process") }
    $plain = $null
}
