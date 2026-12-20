using System;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Collections;
using System.Runtime.InteropServices;
public sealed class OwnedChild:IDisposable {
 [StructLayout(LayoutKind.Sequential)]struct BASIC {public long processTime,jobTime;public uint flags;public UIntPtr min,max;public uint active;public UIntPtr affinity;public uint priority,scheduling;}
 [StructLayout(LayoutKind.Sequential)]struct IO {public ulong a,b,c,d,e,f;}
 [StructLayout(LayoutKind.Sequential)]struct LIMIT {public BASIC basic;public IO io;public UIntPtr pm,jm,peakpm,peakjm;}
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)]struct START {public uint cb;public string reserved,desktop,title;public uint x,y,xsize,ysize,xchars,ychars,fill,flags;public ushort show,reserved2;public IntPtr reservedPtr,input,output,error;}
 [StructLayout(LayoutKind.Sequential)]struct INFO {public IntPtr process,thread;public uint pid,tid;}
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern IntPtr CreateJobObject(IntPtr a,string n);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetInformationJobObject(IntPtr j,int c,ref LIMIT l,uint z);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool AssignProcessToJobObject(IntPtr j,IntPtr p);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr env,string cwd,ref START start,out INFO info);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool SetHandleInformation(IntPtr h,uint mask,uint flags);
 [DllImport("kernel32.dll")]static extern uint ResumeThread(IntPtr h);
 [DllImport("kernel32.dll",SetLastError=true)]static extern uint WaitForSingleObject(IntPtr h,uint ms);
 [DllImport("kernel32.dll",SetLastError=true)]static extern bool GetExitCodeProcess(IntPtr h,out uint code);
 [DllImport("kernel32.dll")]static extern bool TerminateProcess(IntPtr h,uint code);
 [DllImport("kernel32.dll")]static extern bool CloseHandle(IntPtr h);
 IntPtr job;INFO info;FileStream stdout,stderr,stdin;
 readonly string handleGeneration=Guid.NewGuid().ToString("N");
 public int Pid {get{return (int)info.pid;}}
 public OwnedChild(ProcessStartInfo si,string outPath,string errPath):this(si,outPath,errPath,true){}
 public OwnedChild(ProcessStartInfo si,string outPath,string errPath,bool engine){try{job=CreateJobObject(IntPtr.Zero,null);LocalAinr.Need(job!=IntPtr.Zero,"job create");var l=new LIMIT();l.basic.flags=0x2000;LocalAinr.Need(SetInformationJobObject(job,9,ref l,(uint)Marshal.SizeOf(l)),"job limits");stdout=new FileStream(outPath,FileMode.CreateNew,FileAccess.Write,FileShare.Read);stderr=new FileStream(errPath,FileMode.CreateNew,FileAccess.Write,FileShare.Read);stdin=new FileStream(outPath+".stdin",FileMode.CreateNew,FileAccess.ReadWrite,FileShare.Read);var start=new START();start.cb=(uint)Marshal.SizeOf(start);start.flags=0x101;start.input=stdin.SafeFileHandle.DangerousGetHandle();start.output=stdout.SafeFileHandle.DangerousGetHandle();start.error=stderr.SafeFileHandle.DangerousGetHandle();foreach(IntPtr h in new[]{start.input,start.output,start.error})LocalAinr.Need(SetHandleInformation(h,1,1),"stdio inheritance");var keys=new System.Collections.Generic.List<string>();foreach(DictionaryEntry e in si.EnvironmentVariables)keys.Add((string)e.Key);keys.Sort(StringComparer.OrdinalIgnoreCase);var env=new StringBuilder();foreach(string key in keys)env.Append(key).Append('=').Append(si.EnvironmentVariables[key]).Append('\0');env.Append('\0');IntPtr block=Marshal.StringToHGlobalUni(env.ToString());try{LocalAinr.Need(CreateProcess(si.FileName,new StringBuilder(LocalAinr.Quote(si.FileName)+" "+si.Arguments),IntPtr.Zero,IntPtr.Zero,true,0x08000404,block,si.WorkingDirectory,ref start,out info),"child create suspended: "+Marshal.GetLastWin32Error());}finally{Marshal.FreeHGlobal(block);}if(!AssignProcessToJobObject(job,info.process)){TerminateProcess(info.process,1);throw new IOException("job assignment failed before resume");}foreach(IntPtr h in new[]{start.input,start.output,start.error})SetHandleInformation(h,1,0);LocalAinr.Need(ResumeThread(info.thread)!=0xffffffff,"child resume");if(engine)LocalAinr.ExecutionStarted=true;CloseHandle(info.thread);info.thread=IntPtr.Zero;}catch{Dispose();throw;}}
 public int Wait(int ms){if(WaitForSingleObject(info.process,(uint)ms)==258)throw new TimeoutException("engine timeout");uint code;LocalAinr.Need(GetExitCodeProcess(info.process,out code),"child exit read");return unchecked((int)code);}
 private string WriteWaitEvidence(string output,object record){try{File.AppendAllText(Path.Combine(output,"wait-evidence.jsonl"),new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(record)+Environment.NewLine);return null;}catch(Exception error){return error.GetType().Name+": "+error.Message;}}
 public int WaitGuarded(int ms,string mode,string output){
  var sw=Stopwatch.StartNew();long iteration=0;
  while(true){
   long waitStart=Stopwatch.GetTimestamp();uint state=WaitForSingleObject(info.process,500);int waitError=state==0xffffffff?Marshal.GetLastWin32Error():0;long waitReturned=Stopwatch.GetTimestamp();
   bool exitAttempted=state==0,exitSucceeded=false;uint exitCode=0;int exitError=0;long? exitReturned=null;
   if(exitAttempted){exitSucceeded=GetExitCodeProcess(info.process,out exitCode);exitError=exitSucceeded?0:Marshal.GetLastWin32Error();exitReturned=Stopwatch.GetTimestamp();}
   var observed=LocalAinr.O("phase","wait-observed","iteration",++iteration,"pid",info.pid,"handleGeneration",handleGeneration,"processHandle",info.process.ToInt64().ToString("x"),"monotonicFrequency",Stopwatch.Frequency,"waitStartTicks",waitStart,"waitReturnedTicks",waitReturned,"waitTimeoutMs",500,"waitState",state,"waitLastError",state==0xffffffff?(object)waitError:null,"exitReadAttempted",exitAttempted,"exitReadSucceeded",exitAttempted?(object)exitSucceeded:null,"exitCode",exitSucceeded?(object)exitCode:null,"exitLastError",exitAttempted&&!exitSucceeded?(object)exitError:null,"exitReturnedTicks",exitReturned);
   Exception waitFailure=state!=0&&state!=258?new IOException("child wait failed: state "+state+", win32 "+waitError):exitAttempted&&!exitSucceeded?new IOException("child exit read failed: win32 "+exitError):null;
   string beforeWriteError=WriteWaitEvidence(output,observed);long sampleStart=Stopwatch.GetTimestamp();Exception sampleFailure=null;
   // Completion evidence does not waive the terminal resource interval.
   try{ResourceGuard.Sample(mode,output);}catch(Exception error){sampleFailure=error;}
   long sampleReturned=Stopwatch.GetTimestamp();bool deadlineExceeded=sw.ElapsedMilliseconds>ms;
   var sampled=LocalAinr.O("phase","sample-outcome","iteration",iteration,"pid",info.pid,"handleGeneration",handleGeneration,"sampleStartTicks",sampleStart,"sampleReturnedTicks",sampleReturned,"sampleSucceeded",sampleFailure==null,"sampleError",sampleFailure==null?null:sampleFailure.ToString(),"waitError",waitFailure==null?null:waitFailure.Message,"deadlineExceeded",deadlineExceeded);
   string afterWriteError=WriteWaitEvidence(output,sampled);Exception failure=waitFailure??sampleFailure;
   if(failure==null&&state==258&&deadlineExceeded)failure=new TimeoutException("engine timeout");
   if(failure==null&&(beforeWriteError!=null||afterWriteError!=null))failure=new IOException("child wait evidence write failed");
   if(failure!=null){failure.Data["ownedChildWaitEvidence"]=LocalAinr.O("observation",observed,"resourceSample",sampled,"evidenceWriteErrors",new object[]{beforeWriteError,afterWriteError});System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(failure).Throw();}
   if(state==0)return unchecked((int)exitCode);
  }
 }

 public void Dispose(){if(job!=IntPtr.Zero){CloseHandle(job);job=IntPtr.Zero;}if(info.thread!=IntPtr.Zero){CloseHandle(info.thread);info.thread=IntPtr.Zero;}if(info.process!=IntPtr.Zero){WaitForSingleObject(info.process,5000);CloseHandle(info.process);info.process=IntPtr.Zero;}if(stdout!=null){stdout.Dispose();stdout=null;}if(stderr!=null){stderr.Dispose();stderr=null;}if(stdin!=null){stdin.Dispose();stdin=null;}}
}
