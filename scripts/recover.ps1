<#
.SYNOPSIS  Recovery after a crash, power loss or long sleep: restarts the app (which re-queues interrupted
           jobs and reconciles interrupted publishing with YouTube/Instagram) and lists what needs you.
#>
. "$PSScriptRoot\common.ps1"
Set-Location $Root
& "$PSScriptRoot\stop.ps1"
& "$PSScriptRoot\start.ps1" -NoBrowser
Start-Sleep -Seconds 3
& (Get-NodeExe) --disable-warning=ExperimentalWarning scripts/ops.mjs attention
