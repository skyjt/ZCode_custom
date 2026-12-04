param([int]$AppProcessId, [int]$ButtonId, [string]$Title, [string]$Snapshot)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class MigrationDialog {
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect bounds);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr window, int id);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
}
'@
$deadline = [DateTime]::UtcNow.AddSeconds(30)
while ([DateTime]::UtcNow -lt $deadline) {
    $window = [MigrationDialog]::FindWindow('#32770', $Title)
    if ($window -ne [IntPtr]::Zero) {
        [uint32]$ownerPid = 0
        [void][MigrationDialog]::GetWindowThreadProcessId($window, [ref]$ownerPid)
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId = $ownerPid"
        if ($owner.ParentProcessId -eq $AppProcessId -and $owner.Name -eq 'powershell.exe') {
            $default = [MigrationDialog]::SendMessage($window, 0x400, [IntPtr]::Zero, [IntPtr]::Zero)
            if (($default.ToInt64() -band 65535) -ne 2) { throw 'Cancel must be the default button' }
            $button = [MigrationDialog]::GetDlgItem($window, $ButtonId)
            if ($button -eq [IntPtr]::Zero) { throw 'Expected native migration button is missing' }
            if ($Snapshot) {
                Add-Type -AssemblyName System.Drawing
                $bounds = New-Object MigrationDialog+Rect
                if (![MigrationDialog]::GetWindowRect($window, [ref]$bounds)) { throw 'Missing dialog bounds' }
                $size = New-Object Drawing.Size ($bounds.Right - $bounds.Left), ($bounds.Bottom - $bounds.Top)
                $bitmap = New-Object Drawing.Bitmap $size.Width, $size.Height
                $graphics = [Drawing.Graphics]::FromImage($bitmap)
                try {
                    $graphics.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $size)
                    $bitmap.Save($Snapshot, [Drawing.Imaging.ImageFormat]::Png)
                } finally { $graphics.Dispose(); $bitmap.Dispose() }
            }
            # BM_CLICK is scoped to the identified modal button of this test's own app.
            if (![MigrationDialog]::PostMessage($button, 0xF5, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'Click failed' }
            exit 0
        }
    }
    Start-Sleep -Milliseconds 150
}
throw 'Packaged migration confirmation dialog was not found for the test process'
