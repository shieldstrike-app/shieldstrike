<#
.SYNOPSIS
  Debug-only ADB helper to cleanly unlock, deactivate Device Admin, disable ShieldStrike's
  Accessibility Service (preserving other enabled services), and uninstall the debug APK.

.EXAMPLE
  .\scripts\adb-debug-uninstall.ps1
  .\scripts\adb-debug-uninstall.ps1 -Serial RZ8M12345AB

  Bash equivalent:
    adb shell am broadcast -a io.github.shieldstrike.DEBUG_ESCAPE \
      -n io.github.shieldstrike.app/io.github.shieldstrike.app.debug.DebugEscapeReceiver
    sleep 1
    adb uninstall io.github.shieldstrike.app
#>
param(
  [string]$Serial = ''
)

$ErrorActionPreference = 'Stop'

$pkg = 'io.github.shieldstrike.app'
$receiver = "$pkg/$pkg.debug.DebugEscapeReceiver"
$serviceFull = "$pkg/$pkg.service.BlockerAccessibilityService"
$serviceShort = "$pkg/.service.BlockerAccessibilityService"

$adb = (Get-Command adb -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -First 1)
if (-not $adb) {
  $candidates = @(
    "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe",
    "$env:ANDROID_HOME\platform-tools\adb.exe",
    "$env:ANDROID_SDK_ROOT\platform-tools\adb.exe"
  )
  $adb = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}
if (-not $adb) {
  throw "adb.exe not found in PATH or Android SDK platform-tools."
}

$adbArgs = @()
if ($Serial) {
  $adbArgs += @('-s', $Serial)
}

Write-Host "[1/4] Sending DEBUG_ESCAPE broadcast to $pkg..."
& $adb @adbArgs shell am broadcast -a io.github.shieldstrike.DEBUG_ESCAPE -n $receiver
if ($LASTEXITCODE -ne 0) {
  throw "Failed to send DEBUG_ESCAPE broadcast (exit code $LASTEXITCODE)."
}

Write-Host "[2/4] Waiting 1s for Device Admin deactivation..."
Start-Sleep -Seconds 1

Write-Host "[3/4] Removing ShieldStrike from enabled_accessibility_services (if present)..."
$currentServices = (& $adb @adbArgs shell settings get secure enabled_accessibility_services 2>$null | Out-String).Trim()
if ($currentServices -and $currentServices -ne 'null') {
  $remaining = $currentServices -split ':' | Where-Object {
    $_ -and ($_ -ine $serviceFull) -and ($_ -ine $serviceShort)
  }
  $joined = $remaining -join ':'
  if ($joined -ne $currentServices) {
    if ($joined) {
      & $adb @adbArgs shell settings put secure enabled_accessibility_services $joined
    } else {
      & $adb @adbArgs shell settings delete secure enabled_accessibility_services
    }
  }
}

Write-Host "[4/4] Uninstalling $pkg..."
& $adb @adbArgs uninstall $pkg
if ($LASTEXITCODE -ne 0) {
  throw "adb uninstall failed (exit code $LASTEXITCODE). If Device Admin is still active, verify the installed APK is a debug build."
}

Write-Host "Done: $pkg cleanly unlocked and uninstalled."
