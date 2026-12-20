using System;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;
public sealed class AdmissionException:Exception {public AdmissionException(string s):base(s){}}
internal enum ResourceContext { Unknown,Product,Development3090,Development3080 }
public static class ResourceGuard {
 const ResourceContext ExecutionContext=ResourceContext.Product;
 // Existing selected-wrapper admission floor, not a proven every-photo envelope.
 const double MinimumAdmissionHeadroomMiB=6144;
 [StructLayout(LayoutKind.Sequential)]struct Perf {public long idle,kernel,user,dpc,interrupt;public uint count;}
 [DllImport("ntdll.dll")]static extern int NtQuerySystemInformation(int cls,IntPtr data,int length,out int used);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetLogicalProcessorInformationEx(int rel,IntPtr data,ref uint length);
 static Perf[] Cpu(){int size=Marshal.SizeOf(typeof(Perf)),n=Environment.ProcessorCount,used;IntPtr p=Marshal.AllocHGlobal(size*n);try{if(NtQuerySystemInformation(8,p,size*n,out used)!=0||used!=size*n)throw new AdmissionException("CPU counters unavailable");var a=new Perf[n];for(int i=0;i<n;i++)a[i]=(Perf)Marshal.PtrToStructure(IntPtr.Add(p,i*size),typeof(Perf));return a;}finally{Marshal.FreeHGlobal(p);}}
 static double[] Idle(Perf[]a,Perf[]b){var v=new double[a.Length];for(int i=0;i<a.Length;i++){long total=(b[i].kernel-a[i].kernel)+(b[i].user-a[i].user),idle=b[i].idle-a[i].idle;if(total<=0)throw new AdmissionException("CPU counter interval invalid");v[i]=Math.Max(0,Math.Min(1,(double)idle/total));}return v;}
 static int Cores(){uint bytes=0;GetLogicalProcessorInformationEx(0,IntPtr.Zero,ref bytes);if(bytes==0||bytes>1048576)throw new AdmissionException("CPU topology unavailable");IntPtr p=Marshal.AllocHGlobal((int)bytes);try{if(!GetLogicalProcessorInformationEx(0,p,ref bytes))throw new AdmissionException("CPU topology unavailable");int n=0;for(int off=0;off<bytes;){int kind=Marshal.ReadInt32(p,off),size=Marshal.ReadInt32(p,off+4);if(size<8||off+size>bytes)throw new AdmissionException("CPU topology malformed");if(kind==0)n++;off+=size;}return n;}finally{Marshal.FreeHGlobal(p);}}
 static string sensorDirectory;static int sensorSequence;
 static string Nvidia(string fields){string exe=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),"nvidia-smi.exe");if(!File.Exists(exe)||sensorDirectory==null)throw new AdmissionException("NVIDIA driver query unavailable");Directory.CreateDirectory(sensorDirectory);string prefix=Path.Combine(sensorDirectory,"query-"+System.Threading.Interlocked.Increment(ref sensorSequence));var si=new ProcessStartInfo(exe,fields+" --format=csv,noheader,nounits");si.WorkingDirectory=sensorDirectory;si.UseShellExecute=false;si.CreateNoWindow=true;si.EnvironmentVariables.Clear();si.EnvironmentVariables["SystemRoot"]=Environment.GetFolderPath(Environment.SpecialFolder.Windows);si.EnvironmentVariables["WINDIR"]=Environment.GetFolderPath(Environment.SpecialFolder.Windows);si.EnvironmentVariables["ProgramW6432"]=Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);si.EnvironmentVariables["PATH"]=Environment.GetFolderPath(Environment.SpecialFolder.System);try{using(var child=new OwnedChild(si,prefix+".out",prefix+".err",false)){if(child.Wait(5000)!=0)throw new IOException("NVIDIA query exit");}return File.ReadAllText(prefix+".out").Trim();}catch(Exception e){throw new AdmissionException("NVIDIA query unavailable: "+e.Message);}}
 static Dictionary<string,object> Gpu(){string text=Nvidia("--query-gpu=name,compute_cap,memory.total,memory.used,utilization.gpu");string[] lines=text.Split('\n');if(lines.Length!=1)throw new AdmissionException("Single qualified local GPU required");string[] x=lines[0].Split(',').Select(s=>s.Trim()).ToArray();if(x.Length!=5)throw new AdmissionException("GPU telemetry malformed");double total,used,load;if(!Double.TryParse(x[2],System.Globalization.NumberStyles.Float,System.Globalization.CultureInfo.InvariantCulture,out total)||!Double.TryParse(x[3],out used)||!Double.TryParse(x[4],out load))throw new AdmissionException("GPU telemetry unavailable");if(x[0]!="NVIDIA GeForce RTX 3090"||x[1]!="8.6")throw new AdmissionException("This fixed bundle is qualified on local RTX3090 SM86 only");return LocalAinr.O("name",x[0],"computeCapability",x[1],"totalMiB",total,"usedMiB",used,"gpuPercent",load);}
 static bool Finite(double n){return !Double.IsNaN(n)&&!Double.IsInfinity(n);}
 internal static bool GpuOverBudget(Dictionary<string,object> g,bool admission,ResourceContext context,double? additionalMiB){
  if(context!=ResourceContext.Product&&context!=ResourceContext.Development3090&&context!=ResourceContext.Development3080)throw new AdmissionException("Unknown internal resource context");
  string name=LocalAinr.S(LocalAinr.V(g,"name"));bool is3090=name=="NVIDIA GeForce RTX 3090",is3080=name=="NVIDIA GeForce RTX 3080";
  if((!is3090&&!is3080)||(context==ResourceContext.Development3090&&!is3090)||(context==ResourceContext.Development3080&&!is3080))throw new AdmissionException("Resource context/device identity mismatch");
  double total=LocalAinr.N(LocalAinr.V(g,"totalMiB")),used=LocalAinr.N(LocalAinr.V(g,"usedMiB")),load=LocalAinr.N(LocalAinr.V(g,"gpuPercent"));
  if(total<=0||total>Int64.MaxValue/1048576d||used<0||used>total||load<0||load>100||!additionalMiB.HasValue||!Finite(additionalMiB.Value)||additionalMiB.Value<0||additionalMiB.Value>Int64.MaxValue/1048576d)throw new AdmissionException("Unknown/invalid GPU telemetry or required headroom");
  // Compare remaining physical capacity; do not add potentially overflowing operands.
  if(additionalMiB.Value>total-used)return true;
  if(context==ResourceContext.Development3080)return load>(admission?15:80)||additionalMiB.Value>total*.8-used;
  return false;
 }
 internal static void CheckGpuAdmission(Dictionary<string,object> g,double free,int knownJobs,ResourceContext context,double? additionalMiB){
  if(knownJobs<0)throw new AdmissionException("Unknown heavy-job state");if(knownJobs>0)throw new AdmissionException("Existing named NR/compute job; no additional heavy job");
  if(!Finite(free)||free<5||GpuOverBudget(g,true,context,additionalMiB))throw new AdmissionException("Fresh shared resource admission unavailable");
 }
 internal static bool GpuRuntimeOverBudget(Dictionary<string,object> g,double free,bool saturated,ResourceContext context,double? additionalMiB){
  return !Finite(free)||free<4||saturated||GpuOverBudget(g,false,context,additionalMiB);
 }
 public static bool IsComputeJob(string name){name=name.ToLowerInvariant();return name.StartsWith("ainr")||name.StartsWith("python")||name=="trtexec"||name.StartsWith("llama-server");}
 public static void Admit(string mode,string output){Admit(mode,output,null);}
 public static void Admit(string mode,string output,double? requiredMiB){sensorDirectory=Path.Combine(output,"sensors");var a=Cpu();Thread.Sleep(500);var b=Cpu();double free=Idle(a,b).Sum();var rec=LocalAinr.O("atUtc",DateTime.UtcNow.ToString("o"),"idleCoreEquivalent",free,"logicalCPUs",Environment.ProcessorCount,"mode",mode,"executionStarted",false);if(mode=="nano-cpu"){int physical=Cores();rec["physicalCores"]=physical;rec["fixedHelperThreads"]=8;rec["fixedPhysicalOffset"]=2;LocalAinr.Save(Path.Combine(output,"admission.json"),rec);if(physical<10)throw new AdmissionException("Fixed NanoCPU eight-physical-core recipe with offset2 cannot execute on this topology; descriptor availability is separate");if(free<12)throw new AdmissionException("Fixed eight-thread CPU execution lacks four logical cores of fresh headroom");}else{var g=Gpu();rec["gpu"]=g;string active=Nvidia("--query-compute-apps=pid");rec["activeComputePids"]=active;LocalAinr.Save(Path.Combine(output,"admission.json"),rec);var listed=active.Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries);var jobs=Process.GetProcesses().Where(p=>IsComputeJob(p.ProcessName)&& (p.ProcessName.ToLowerInvariant().StartsWith("ainr")||listed.Contains(p.Id.ToString()))).Select(p=>p.Id).ToArray();rec["knownComputeJobPids"]=jobs;File.WriteAllText(Path.Combine(output,"admission.json"),new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(rec));CheckGpuAdmission(g,free,jobs.Length,ExecutionContext,requiredMiB??MinimumAdmissionHeadroomMiB);}}
 static Perf[] last;static int[] saturated;
 public static void Sample(string mode,string output){sensorDirectory=Path.Combine(output,"sensors");var now=Cpu();if(last==null){last=now;saturated=new int[now.Length];Thread.Sleep(250);now=Cpu();}var idle=Idle(last,now);last=now;var rec=LocalAinr.O("atUtc",DateTime.UtcNow.ToString("o"),"idleCoreEquivalent",idle.Sum(),"idlePerCore",idle);for(int i=0;i<idle.Length;i++)saturated[i]=idle[i]<=.01?saturated[i]+1:0;bool bad=idle.Sum()<4||saturated.Any(x=>x>=4);if(mode!="nano-cpu"){var g=Gpu();rec["gpu"]=g;bad|=GpuRuntimeOverBudget(g,idle.Sum(),saturated.Any(x=>x>=4),ExecutionContext,0);}var serializer=new System.Web.Script.Serialization.JavaScriptSerializer();File.AppendAllText(Path.Combine(output,"resources.jsonl"),serializer.Serialize(rec)+Environment.NewLine);if(bad)throw new AdmissionException("Shared resource limit observed; own job stopped");}
}
