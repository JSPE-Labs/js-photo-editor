using System;
using System.Linq;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Diagnostics;
using System.Threading;
using System.Collections.Generic;
public static partial class LocalAinr {
 public static bool Same(object a,object b){
  if(a==null||b==null)return a==null&&b==null;
  var x=a as Dictionary<string,object>;var y=b as Dictionary<string,object>;
  if(x!=null||y!=null)return x!=null&&y!=null&&x.Count==y.Count&&x.All(k=>y.ContainsKey(k.Key)&&Same(k.Value,y[k.Key]));
  var u=a as object[];var v=b as object[];
  if(u!=null||v!=null)return u!=null&&v!=null&&u.Length==v.Length&&u.Select((n,i)=>Same(n,v[i])).All(n=>n);
  if(a is string||b is string||a is bool||b is bool)return a.Equals(b);
  return N(a)==N(b);
 }
 public static void ValidateFrame(Dictionary<string,object> r){
  var active=D(V(r,"active"));string[] keys={"width","height","rawWidth","rawHeight","left","top"};
  Need(active.Count==keys.Length&&keys.All(active.ContainsKey),"normalized active requires width/height/rawWidth/rawHeight/left/top only");
  long width=I(active["width"]),height=I(active["height"]),rw=I(active["rawWidth"]),rh=I(active["rawHeight"]),left=I(active["left"]),top=I(active["top"]);
  Need(width>=4&&height>=4&&width*height<=100000000&&rw>=width&&rh>=height&&left+width<=rw&&top+height<=rh,"sensor active bounds");
  var shape=A(V(D(V(r,"original")),"shape"));Need(shape.Length==2&&I(shape[0])==height&&I(shape[1])==width,"cropped original shape");
  var source=D(V(r,"source"));S(V(source,"assetId"));S(V(source,"path"));Sha(V(source,"sha256"));var camera=D(V(source,"metadata"));S(V(camera,"make"));S(V(camera,"model"));Need(I(V(camera,"iso"))>0,"camera ISO");
  var profile=D(V(r,"profile"));Need(!profile.ContainsKey("source_sha256"),"native profile alias is not public wire");Sha(V(profile,"sourceSha256"));S(V(profile,"id"));Need(I(V(profile,"iso"))==I(camera["iso"]),"profile ISO");
  var black=A(V(r,"black"));var white=A(V(r,"white"));Need(black.Length==4&&white.Length==4,"four black/white values");for(int c=0;c<4;c++)Need(N(black[c])>=0&&N(white[c])>N(black[c])&&N(white[c])<=65535,"sensor black/white range");
  var fp=A(J.DeserializeObject(S(V(r,"fingerprint"))));Need(fp.Length==21,"production fingerprint fields");Need(I(fp[2])>=1,"sensor generation");var cfa=D(fp[5]);Need(S(V(cfa,"originSpace"))=="sensor","sensor CFA origin");long ox=I(V(cfa,"originX")),oy=I(V(cfa,"originY"));Need(ox<rw&&oy<rh,"CFA origin bounds");var pattern=A(V(cfa,"pattern"));string[] labels={"R","G1","B","G2"};Need(pattern.Length==4&&labels.All(c=>pattern.Count(v=>S(v)==c)==1),"sensor CFA labels");var names=pattern.Select(S).ToArray();int red=Array.IndexOf(names,"R"),blue=Array.IndexOf(names,"B");Need((red^3)==blue&&Array.IndexOf(names,"G1")/2==red/2&&Array.IndexOf(names,"G2")/2==blue/2,"sensor CFA phase");
  object[] local=new object[4];for(int i=0;i<4;i++){int y=(int)((top+i/2-oy)%2+2)%2,x=(int)((left+i%2-ox)%2+2)%2;local[i]=pattern[y*2+x];}Need(Same(local,V(r,"pattern")),"active CFA phase");
  object[] expected={"raw-nr-contract-v1",source["assetId"],fp[2],source["sha256"],O("x",left,"y",top,"width",width,"height",height),cfa,black,white,profile["id"],profile["sourceSha256"],camera["make"],camera["model"],camera["iso"],V(profile,"a"),V(profile,"b"),V(r,"strength"),"nonlocal-matchfilter/rawnoise_25_15_9nbr",V(r,"modelHash"),"sensor-clip-rgbg-sigma3.1-v1","sensor-odd-reflect101-packed-symmetric4-v1","whole-packet-v1"};
  Need(Same(fp,expected),"production fingerprint does not bind source/frame/profile");
 }
 static int Reflect(int x,int n){if(n<=1)return 0;int k=x%(2*n-2);if(k<0)k+=2*n-2;return k<n?k:2*n-2-k;}
 public static void ValidatePacked(Dictionary<string,object>r,string dir){
  Need(S(r["modelHash"])=="b31bc8e21022389b0b209a9d1e6649485ed4dacc552b7ea04612df5f7515fcf2","model lineage");var black=A(V(r,"black"));var white=A(V(r,"white"));Need(black.Length==4&&white.Length==4,"four black/white values");for(int c=0;c<4;c++)Need(N(white[c])>N(black[c]),"black/white range");var os=A(D(r["original"])["shape"]);int height=(int)I(os[0]),width=(int)I(os[1]);int ph=(height+1)/2,pw=(width+1)/2,h=(ph+3)/4*4,w=(pw+3)/4*4;var shape=A(D(r["input"])["shape"]);Need(I(shape[2])==h&&I(shape[3])==w,"packed shape geometry");var padding=D(V(r,"padding"));int top=(h-ph)/2,left=(w-pw)/2;Need(I(V(padding,"top"))==top&&I(V(padding,"left"))==left&&I(V(padding,"bottom"))==h-ph-top&&I(V(padding,"right"))==w-pw-left,"padding geometry");var profile=D(V(r,"profile"));double a=N(V(profile,"a")),b=N(V(profile,"b")),strength=N(r["strength"]);Need(a>0&&a<1&&b>=0&&b<1,"noise coefficient range");
  using(var map=MemoryMappedFile.CreateFromFile(Inside(dir,S(D(r["original"])["file"])),FileMode.Open,null,0,MemoryMappedFileAccess.Read))using(var view=map.CreateViewAccessor(0,0,MemoryMappedFileAccess.Read))using(var input=new BinaryReader(File.OpenRead(Inside(dir,S(D(r["input"])["file"]))))){int[] phase={0,1,3,2};var sw=Stopwatch.StartNew();int count=0;for(int c=0;c<8;c++)for(int y=0;y<h;y++)for(int x=0;x<w;x++){int sy=Reflect(Reflect(y-top,ph)*2+phase[c%4]/2,height),sx=Reflect(Reflect(x-left,pw)*2+phase[c%4]%2,width);float signal=Math.Max(0f,Math.Min(1f,view.ReadSingle(((long)sy*width+sx)*4)));float expected=c<4?signal:(float)(3.1*(strength/100.0)*Math.Sqrt(a*signal+b));Need(input.ReadSingle()==expected,"packed signal/sigma mismatch");if(++count%4096==0&&sw.ElapsedMilliseconds>=10){Thread.Sleep(Math.Max(1,(int)sw.ElapsedMilliseconds));sw.Restart();}}}
 }
}
