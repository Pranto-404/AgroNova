# Removes the AgroNova camera program, its auto-start and its desktop icon.
$dest = Join-Path $env:LOCALAPPDATA 'AgroNova-Camera'
. (Join-Path $PSScriptRoot 'agronova-common.ps1')
Stop-AgroNovaCamera
Remove-Item (Join-Path ([Environment]::GetFolderPath('Startup')) 'AgroNova Camera.lnk') -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath('Desktop')) 'AgroNova Camera.lnk') -ErrorAction SilentlyContinue
Start-Sleep 1
if ($PSScriptRoot -ne $dest) { Remove-Item $dest -Recurse -Force -ErrorAction SilentlyContinue }
else { Get-ChildItem $dest -Exclude 'uninstall.ps1', 'agronova-common.ps1' | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue }
Write-Host 'AgroNova camera removed.' -ForegroundColor Green
