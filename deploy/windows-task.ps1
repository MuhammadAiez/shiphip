# Windows: register a daily task at 07:15 Pakistan time (02:15 UTC). Edit the path first.
$dir = "C:\path\to\ia-mcp"
$action = New-ScheduledTaskAction -Execute "node.exe" -Argument "dist\daily.js" -WorkingDirectory $dir
$trigger = New-ScheduledTaskTrigger -Daily -At 7:15am
Register-ScheduledTask -TaskName "ia-agent-mcp daily" -Action $action -Trigger $trigger -Description "Internet Archive daily digest"
