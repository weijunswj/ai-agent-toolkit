# The Windows guard of probe-runner.cjs: runs each case in a job object of its own, with a limit on how many
# programs run at once, and stops the whole job when the case ends, passes a limit or its caller is gone.
# Windows itself stops everything in a job when its last handle closes, so a guard that is killed leaves
# nothing running either. Standard input holds one line per case, `<time limit in ms> <program limit> <case>`;
# it writes one line per case, `<index> <ended|time|programs> <programs still running>`.
param(
  [Parameter(Mandatory)][int]$Caller,
  [Parameter(Mandatory)][string]$Node,
  [Parameter(Mandatory)][string]$Runner,
  [Parameter(Mandatory)][string]$Folder,
  [Parameter(Mandatory)][int]$StopSeconds
)
$ErrorActionPreference = 'Stop'
# Held open from here, so the caller's process number cannot pass to another program.
$callerProcess = [System.Diagnostics.Process]::GetProcessById($Caller)
$null = $callerProcess.Handle

Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public sealed class ProbeJob : IDisposable {
  [StructLayout(LayoutKind.Sequential)]
  struct Limits {
    public long ProcessTime, JobTime;
    public uint Flags;
    public UIntPtr LeastMemory, MostMemory;
    public uint Programs;
    public UIntPtr Affinity;
    public uint Priority, Scheduling;
    public ulong ReadCount, WriteCount, OtherCount, ReadBytes, WriteBytes, OtherBytes;
    public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct Accounting {
    public long UserTime, KernelTime, PeriodUserTime, PeriodKernelTime;
    public uint PageFaults, Total, Active, Stopped;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct Messages { public IntPtr Key, Port; }
  const int AccountingClass = 1, MessagesClass = 7, LimitsClass = 9;
  const uint LimitPrograms = 0x8, StopOnClose = 0x2000, ProgramRefused = 3;

  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObjectW(IntPtr security, IntPtr name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits value, uint size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref Messages value, uint size);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateIoCompletionPort(IntPtr file, IntPtr port, UIntPtr key, uint threads);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetQueuedCompletionStatus(IntPtr port, out uint message, out UIntPtr key, out IntPtr value, uint wait);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting value, uint size, IntPtr written);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateJobObject(IntPtr job, uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

  readonly IntPtr job, port;
  bool passed;
  static void Check(bool done) { if (!done) throw new Win32Exception(); }

  public ProbeJob(uint programs) {
    job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
    Check(job != IntPtr.Zero);
    var limits = new Limits { Flags = LimitPrograms | StopOnClose, Programs = programs };
    Check(SetInformationJobObject(job, LimitsClass, ref limits, (uint)Marshal.SizeOf(limits)));
    port = CreateIoCompletionPort(new IntPtr(-1), IntPtr.Zero, UIntPtr.Zero, 1);
    Check(port != IntPtr.Zero);
    var messages = new Messages { Port = port };
    Check(SetInformationJobObject(job, MessagesClass, ref messages, (uint)Marshal.SizeOf(messages)));
  }
  Accounting Read() {
    Accounting value;
    Check(QueryInformationJobObject(job, AccountingClass, out value, (uint)Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero));
    return value;
  }
  public uint Active { get { return Read().Active; } }
  // Whether the system refused a program over the limit; it says so once per refusal, on the port.
  public bool PassedLimit { get {
    uint message; UIntPtr key; IntPtr value;
    while (!passed && GetQueuedCompletionStatus(port, out message, out key, out value, 0)) passed = message == ProgramRefused;
    return passed;
  } }
  public void Add(IntPtr process) { Check(AssignProcessToJobObject(job, process)); }
  public void Stop() { Check(TerminateJobObject(job, 1)); }
  public void Dispose() { CloseHandle(job); CloseHandle(port); }
}
'@

$index = 0
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $timeLimit, $programLimit, $case = $line -split ' ', 3
  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = $Node
  $info.Arguments = '"{0}" start "{1}" {2}' -f $Runner, $Folder, $index
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardInput = $true
  # One more than the case's limit: the Node step that starts the case's program is in the job too.
  $job = New-Object ProbeJob ([uint32]$programLimit + 1)
  $step = $null
  try {
    $step = [System.Diagnostics.Process]::Start($info)
    # In the job before it is given the case, so nothing it starts is ever outside.
    $job.Add($step.Handle)
    $step.StandardInput.WriteLine($case)
    $step.StandardInput.Flush()
    $clock = [System.Diagnostics.Stopwatch]::StartNew()
    $outcome = ''
    while (-not $outcome) {
      $ended = $step.WaitForExit(50)
      if ($callerProcess.HasExited) { $outcome = 'cancelled' }
      elseif ($job.PassedLimit) { $outcome = 'programs' }
      elseif ($ended) { $outcome = 'ended' }
      elseif ($clock.ElapsedMilliseconds -gt [long]$timeLimit) { $outcome = 'time' }
    }
    $job.Stop()
    $clock.Restart()
    while ($job.Active -gt 0 -and $clock.Elapsed.TotalSeconds -lt $StopSeconds) { Start-Sleep -Milliseconds 10 }
    $left = $job.Active
  } finally {
    # A step that never reached the job has started nothing and ends when its input closes.
    if ($step) { $step.StandardInput.Close() }
    $job.Dispose()
  }
  if ($outcome -eq 'cancelled') {
    Remove-Item -Recurse -Force -LiteralPath $Folder -ErrorAction SilentlyContinue
    exit 0
  }
  [Console]::Out.WriteLine(('{0} {1} {2}' -f $index, $outcome, $left))
  $index += 1
}
