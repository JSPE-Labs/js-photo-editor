using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Threading;
using System.Web.Script.Serialization;
using System.Runtime.InteropServices;

public static partial class LocalAinr {
 public const string Contract="jspe-ainr-local-v1", RegistrySha="da88e15a893a4b831b8d4235a9418231be4e2cb5da8acb1bd2edf3aafcb43c44", GpuSha="bfdbc177b91f1bd6a8897b1a77e253a3c2baa602a7b4d9da604d5b01c55d819e";
 static JavaScriptSerializer J=new JavaScriptSerializer { MaxJsonLength=8388608, RecursionLimit=40 };
 public static void Need(bool yes,string why){if(!yes)throw new InvalidDataException(why);}
 public static Dictionary<string,object> D(object v){Need(v is Dictionary<string,object>,"object required");return (Dictionary<string,object>)v;}
 public static object V(Dictionary<string,object>d,string k){object v;Need(d.TryGetValue(k,out v)&&v!=null,"missing/null "+k);return v;}
 public static string S(object v){Need(v is string&&!String.IsNullOrWhiteSpace((string)v),"nonempty string required");return (string)v;}
 public static double N(object v){Need(v is int||v is long||v is double||v is decimal,"number required");double n=Convert.ToDouble(v,CultureInfo.InvariantCulture);Need(!Double.IsNaN(n)&&!Double.IsInfinity(n),"finite number required");return n;}
 public static long I(object v){double n=N(v);Need(n>=0&&n<=1000000000&&Math.Floor(n)==n,"bounded integer required");return (long)n;}
 public static long Bytes(object v){double n=N(v);Need(n>=0&&n<=17179869184d&&Math.Floor(n)==n,"bounded bytes required");return (long)n;}
 public static object[] A(object v){Need(v is object[],"array required");return (object[])v;}
 public static Dictionary<string,object> O(params object[] a){var d=new Dictionary<string,object>();for(int i=0;i<a.Length;i+=2)d.Add((string)a[i],a[i+1]);return d;}
 public static Dictionary<string,object> Read(string p,int max){Need(File.Exists(p)&&new FileInfo(p).Length<=max,"JSON missing/size");return D(J.DeserializeObject(File.ReadAllText(p,new UTF8Encoding(false,true))));}
 public static void Save(string p,object v){using(var f=new FileStream(p,FileMode.CreateNew,FileAccess.Write,FileShare.None))using(var w=new StreamWriter(f,new UTF8Encoding(false)))w.Write(J.Serialize(v));}
 public static string Hash(string p){using(var f=File.OpenRead(p))return HashStream(f);}
 public static string HashStream(Stream f){using(var h=new SHA256Cng()){byte[] b=new byte[16777216];int n;while((n=f.Read(b,0,b.Length))>0){h.TransformBlock(b,0,n,b,0);Thread.Sleep(10);}h.TransformFinalBlock(new byte[0],0,0);return BitConverter.ToString(h.Hash).Replace("-","").ToLowerInvariant();}}
 public static void Sha(object v){string s=S(v);Need(s.Length==64&&s.All(c=>"0123456789abcdef".Contains(c)),"sha256 required");}
 public static string Local(string p){Need(!p.StartsWith("\\\\")&&!p.Contains("://")&&Path.IsPathRooted(p),"absolute local path required");p=Path.GetFullPath(p);Need(new DriveInfo(Path.GetPathRoot(p)).DriveType!=DriveType.Network,"network drive rejected");string q=p;while(!String.IsNullOrEmpty(q)){if(File.Exists(q)||Directory.Exists(q))Need((File.GetAttributes(q)&FileAttributes.ReparsePoint)==0,"reparse path rejected");q=Path.GetDirectoryName(q);}return p;}
 public static string Inside(string root,string rel){Need(!Path.IsPathRooted(rel)&&!rel.Contains(":")&&!rel.Split('/','\\').Any(x=>x==".."||x=="."||x==""),"relative bundle path required");string p=Local(Path.Combine(root,rel.Replace('/',Path.DirectorySeparatorChar)));Need(p.StartsWith(root.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase),"path escapes root");return p;}

 public static string Blob(string dir,Dictionary<string,object>b,bool finite){string p=Inside(dir,S(V(b,"file")));Sha(V(b,"sha256"));long bytes=I(V(b,"bytes"));Need(bytes>0&&bytes%4==0&&new FileInfo(p).Length==bytes&&Hash(p)==S(V(b,"sha256")),"blob bytes/hash");long values=1;foreach(object x in A(V(b,"shape")))values=checked(values*I(x));Need(values*4==bytes,"blob shape");if(finite)Finite(p);return p;}
 public static void Finite(string p){byte[] b=new byte[4194304];using(var f=File.OpenRead(p)){int n;while((n=f.Read(b,0,b.Length))>0){Need(n%4==0,"f32 alignment");var sw=Stopwatch.StartNew();for(int i=0;i<n;i+=4){float x=BitConverter.ToSingle(b,i);Need(!Single.IsNaN(x)&&!Single.IsInfinity(x),"nonfinite payload");}Thread.Sleep(Math.Max(1,(int)sw.ElapsedMilliseconds));}}}
 public static Dictionary<string,object> ValidateRequest(string path){var r=Read(path,65536);Need(I(V(r,"version"))==1&&S(V(r,"format"))=="native-nr-normalized-input-v1","input version/format");Need(V(r,"wbApplied") is bool&&!(bool)r["wbApplied"]&&N(V(r,"sigmaScale"))==3.1,"pre-WB sigma contract");double strength=N(V(r,"strength"));Need(strength>=0&&strength<=200,"strength range");var ex=D(V(r,"execution"));Need(S(V(ex,"contract"))==Contract,"execution contract");string mode=S(V(ex,"mode"));Need(new[]{"normal","mini","nano","nano-cpu"}.Contains(mode),"unsupported mode");string id=S(V(ex,"requestId"));Need(id.Length<=80&&id.All(c=>Char.IsLetterOrDigit(c)||c=='-'||c=='_'),"request id");Sha(V(ex,"bundleSha256"));Sha(V(D(V(r,"source")),"sha256"));Sha(V(r,"modelHash"));S(V(r,"fingerprint"));ValidateFrame(r);string dir=Path.GetDirectoryName(path);var original=D(V(r,"original"));Blob(dir,original,true);var shape=A(V(original,"shape"));Need(shape.Length==2&&I(shape[0])>=4&&I(shape[1])>=4&&I(shape[0])*I(shape[1])<=100000000,"active shape");var active=D(V(r,"active"));Need(I(V(active,"height"))==I(shape[0])&&I(V(active,"width"))==I(shape[1]),"active basis shape");var input=D(V(r,"input"));Blob(dir,input,true);var packed=A(V(input,"shape"));Need(packed.Length==4&&I(packed[0])==1&&I(packed[1])==8,"NCHW8 input");var pattern=A(V(r,"pattern"));Need(pattern.Length==4&&pattern.Cast<object>().Select(S).SequenceEqual(new[]{"R","G1","G2","B"}),"selected hotpixel requires RGGB");var wb=A(V(ex,"asShotWb"));Need(wb.Length==4&&wb.Take(3).All(x=>N(x)>0)&&N(wb[3])>=0,"as-shot WB required");ValidatePacked(r,dir);return r;}
 public static string Quote(string s){Need(!s.Contains("\"")&&!s.EndsWith("\\"),"invalid argument");return "\""+s+"\"";}
 public static void CheckDelta(string original,string output,string delta){using(var a=new BinaryReader(File.OpenRead(original)))using(var b=new BinaryReader(File.OpenRead(output)))using(var c=new BinaryReader(File.OpenRead(delta))){long n=a.BaseStream.Length/4;for(long i=0;i<n;i++){float x=a.ReadSingle(),y=b.ReadSingle(),d=c.ReadSingle();Need(Math.Abs((float)(x+d)-y)<=2e-6+2e-5*Math.Abs(y),"delta recomposition mismatch");if(i%16384==0)Thread.Sleep(1);}}}
 public static int Main(string[] args){try{Need(BitConverter.IsLittleEndian,"little endian required");if(args.Length==2&&args[0]=="capability"){string f=Local(args[1]);using(var b=new Bundle(f,Hash(f))){Console.WriteLine(J.Serialize(Capabilities(b)));}return 0;}Need(args.Length==4&&args[0]=="infer","infer bundle request new-output | capability bundle");Console.WriteLine(J.Serialize(Run(args[1],args[2],args[3])));return 0;}catch(Exception e){Console.Error.WriteLine(J.Serialize(O("contract",Contract,"verdict",e is AdmissionException?"NOT-YET":"RED","error",e.Message,"ownedChildWaitEvidence",e.Data["ownedChildWaitEvidence"],"executionStarted",ExecutionStarted,"actualBackend",null)));return e is AdmissionException?2:1;}}
}
