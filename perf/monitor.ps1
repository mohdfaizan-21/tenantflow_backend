param(
  [Parameter(Mandatory = $true)][int]$DurationSeconds,
  [Parameter(Mandatory = $true)][string]$OutputPath
)

$listener = netstat -ano | Select-String ':4000\s+.*LISTENING' | Select-Object -First 1
if (-not $listener) { throw 'The API is not listening on port 4000.' }
$apiPid = [int](($listener.ToString().Trim() -split '\s+')[-1])
$logicalProcessors = [Environment]::ProcessorCount
$samples = [System.Collections.Generic.List[object]]::new()
$previousApiCpu = (Get-Process -Id $apiPid).CPU
$previousDbCpu = (Get-Process -Name postgres -ErrorAction Stop | Measure-Object CPU -Sum).Sum

for ($second = 1; $second -le $DurationSeconds; $second++) {
  Start-Sleep -Seconds 1
  $api = Get-Process -Id $apiPid -ErrorAction Stop
  $database = Get-Process -Name postgres -ErrorAction Stop
  $databaseCpu = ($database | Measure-Object CPU -Sum).Sum
  $apiCpuPercent = (($api.CPU - $previousApiCpu) / $logicalProcessors) * 100
  $databaseCpuPercent = (($databaseCpu - $previousDbCpu) / $logicalProcessors) * 100
  $previousApiCpu = $api.CPU
  $previousDbCpu = $databaseCpu
  $samples.Add([pscustomobject]@{
    second = $second
    api_cpu_percent = [math]::Round($apiCpuPercent, 2)
    api_working_set_mb = [math]::Round($api.WorkingSet64 / 1MB, 2)
    database_cpu_percent = [math]::Round($databaseCpuPercent, 2)
    database_working_set_mb = [math]::Round(($database | Measure-Object WorkingSet64 -Sum).Sum / 1MB, 2)
  })
}

$directory = Split-Path -Parent $OutputPath
if ($directory) { New-Item -ItemType Directory -Force -Path $directory | Out-Null }
$samples | Export-Csv -NoTypeInformation -Path $OutputPath
