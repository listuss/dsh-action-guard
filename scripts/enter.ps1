# Set paths for the current PowerShell process only.
param([string]$LabRoot = (Join-Path $PSScriptRoot '../../guard-local'))

$ErrorActionPreference = 'Stop'
$LabRoot = [IO.Path]::GetFullPath($LabRoot)
$project = Split-Path $PSScriptRoot -Parent
foreach ($folder in 'tmp', 'cache', 'home', 'runtime', 'pnpm', 'pnpm-cache', 'pnpm-state', 'corepack') {
    [IO.Directory]::CreateDirectory((Join-Path $LabRoot $folder)) | Out-Null
}
$env:TEMP = Join-Path $LabRoot 'tmp'
$env:TMP = $env:TEMP
$env:npm_config_cache = Join-Path $LabRoot 'cache'
$env:npm_config_prefix = Join-Path $LabRoot 'runtime'
$env:DSH_HOME = Join-Path $LabRoot 'home'
$env:PNPM_HOME = Join-Path $LabRoot 'pnpm'
$env:COREPACK_HOME = Join-Path $LabRoot 'corepack'
$env:npm_config_cache_dir = Join-Path $LabRoot 'pnpm-cache'
$env:npm_config_state_dir = Join-Path $LabRoot 'pnpm-state'
$env:npm_config_store_dir = Join-Path $LabRoot 'pnpm-store'
$node = Join-Path $LabRoot 'runtime/node-v24.22.3-win-x64'
$bins = Join-Path $project 'node_modules/.bin'
$env:Path = "$node;$bins;$env:Path"
Set-Location -LiteralPath $project
Write-Output "Node: $(node -v)"
Write-Output "DSH_HOME: $env:DSH_HOME"
