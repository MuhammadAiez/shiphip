# Windows: register a daily task at 07:15 local time (02:15 UTC in Pakistan; change -At for your zone).
# The task runs as you, so it writes to %LOCALAPPDATA%\shiphip, the same folder the MCP server reads
# when IA_DATA_DIR is not set. Needs Node.js 22.9+ on PATH.
$npx = (Get-Command npx.cmd).Source
$action = New-ScheduledTaskAction -Execute $npx -Argument "-y shiphip daily"
$trigger = New-ScheduledTaskTrigger -Daily -At 7:15am
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable
Register-ScheduledTask -TaskName "shiphip daily digest" -Action $action -Trigger $trigger -Settings $settings -Description "Internet Archive daily digest for AI agents"
