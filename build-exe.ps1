# Builds "ELMNTL Hub Server.exe": the server panel with Node.js and the web app packed inside.
# Needs Rust (GNU toolchain) and Node.js 24+. The result goes in dist\. See dev.ps1 (try it) and release.ps1 (everyone gets it).
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$panel = Join-Path $root 'panel'

$env:HUB_NODE = (Get-Command node.exe).Source
$tools = Join-Path $env:LOCALAPPDATA 'ELMNTL Board build tools\binutils'
$env:PATH = "$env:USERPROFILE\.cargo\bin;$tools;$env:PATH"

Push-Location $panel
try {
    & cargo '+stable-x86_64-pc-windows-gnu' build --release
    if ($LASTEXITCODE -ne 0) { throw 'The build failed.' }
} finally { Pop-Location }

$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
$exe = Join-Path $dist 'ELMNTL-Hub-Server.exe'
Copy-Item (Join-Path $panel 'target\release\elmntl-hub-server.exe') $exe -Force

# Put the icon in the exe (this PC has no resource compiler, so Windows does it).
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
public static class HubIcon {
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr BeginUpdateResource(string file, bool deleteOld);
    [DllImport("kernel32", SetLastError = true)]
    static extern bool UpdateResource(IntPtr h, IntPtr type, IntPtr name, ushort lang, byte[] data, uint size);
    [DllImport("kernel32", SetLastError = true)]
    static extern bool EndUpdateResource(IntPtr h, bool discard);
    static void Check(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }
    public static void Set(string exe, string ico) {
        byte[] f = File.ReadAllBytes(ico);
        int n = BitConverter.ToUInt16(f, 4);
        byte[] group = new byte[6 + 14 * n];
        Array.Copy(f, group, 6);
        IntPtr h = BeginUpdateResource(exe, false);
        Check(h != IntPtr.Zero);
        for (int i = 0; i < n; i++) {
            int e = 6 + 16 * i;
            byte[] img = new byte[BitConverter.ToInt32(f, e + 8)];
            Array.Copy(f, BitConverter.ToInt32(f, e + 12), img, 0, img.Length);
            Array.Copy(f, e, group, 6 + 14 * i, 12);
            BitConverter.GetBytes((ushort)(i + 1)).CopyTo(group, 6 + 14 * i + 12);
            Check(UpdateResource(h, (IntPtr)3, (IntPtr)(i + 1), 0, img, (uint)img.Length));
        }
        Check(UpdateResource(h, (IntPtr)14, (IntPtr)1, 0, group, (uint)group.Length));
        Check(EndUpdateResource(h, false));
    }
}
'@
[HubIcon]::Set($exe, (Join-Path $panel 'assets\icon.ico'))

$size = [math]::Round((Get-Item $exe).Length / 1MB)
Write-Output "Done: $exe ($size MB)"
