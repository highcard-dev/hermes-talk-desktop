# Only for a disposable Windows CI runner. Exercise the per-user NSIS installer.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'Requires a Windows GitHub Actions runner'
}
$installers = @(Get-ChildItem release -Filter '*windows-x86_64.exe')
if ($installers.Count -ne 1) { throw 'Expected one installer' }
$dir = Join-Path $env:RUNNER_TEMP 'HermesTest'
$install = Start-Process -FilePath $installers[0].FullName -ArgumentList "/S /D=$dir" -Wait -PassThru
if ($install.ExitCode -ne 0) { throw "Installer exited with $($install.ExitCode)" }
$exe = Join-Path $dir 'hermes-talk-desktop.exe'
if (!(Test-Path $exe)) { Get-ChildItem $dir; throw 'Missing installed binary' }
if (!(Test-Path "$dir/resources/model/encoder.onnx")) { throw 'Missing wake model' }
$app = Start-Process -FilePath $exe -PassThru
try {
  for ($i=0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    $app.Refresh()
    if ($app.HasExited) { throw "Startup failed with $($app.ExitCode)" }
    $webview = Get-CimInstance Win32_Process -Filter "ParentProcessId = $($app.Id)" | Where-Object Name -eq 'msedgewebview2.exe'
    if ($webview) { break }
  }
  if (!$webview) { throw 'WebView2 did not initialize' }
  Start-Sleep -Seconds 4
  if ($app.HasExited) { throw 'App did not stay running' }
  Write-Output 'Installed app and bundled model verified. Native process and WebView2 started.'
} finally {
  if (!$app.HasExited) { Stop-Process -Id $app.Id -Force }
}
$uninstall = Start-Process -FilePath "$dir/uninstall.exe" -ArgumentList '/S' -Wait -PassThru
for ($i=0; $i -lt 20 -and (Test-Path $exe); $i++) { Start-Sleep -Seconds 1 }
if ($uninstall.ExitCode -ne 0 -or (Test-Path $exe)) { throw 'Uninstall failed' }
