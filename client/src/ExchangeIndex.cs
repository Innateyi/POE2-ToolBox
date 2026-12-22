using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace Poe2AllInOne
{
    // Verified public economy surface only; never sends clipboard, account names or trade-session cookies.
    internal sealed class ExchangeIndex
    {
        readonly object gate=new object();readonly string league,dir,rootPath,cachePath;
        readonly bool allowNetwork;ExchangeIndex alternate;readonly Dictionary<string,string> known=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        readonly Dictionary<string,Dictionary<string,object>> groups=new Dictionary<string,Dictionary<string,object>>();
        readonly Dictionary<string,string> categories=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        readonly Dictionary<string,Dictionary<string,object>> byName=new Dictionary<string,Dictionary<string,object>>(StringComparer.OrdinalIgnoreCase);
        readonly Dictionary<string,TaskCompletionSource<bool>> pending=new Dictionary<string,TaskCompletionSource<bool>>();readonly Dictionary<string,DateTimeOffset> retry=new Dictionary<string,DateTimeOffset>();
        static readonly string[] permitted={"Currency","Runes","SoulCores","Delirium","Essences","LineageSupportGems","Ritual","Fragments","Breach","Abyss","Expedition","Idols","UncutGems"};
        static JavaScriptSerializer Serializer(){return new JavaScriptSerializer{MaxJsonLength=12*1024*1024};}
        static Dictionary<string,object> Map(Dictionary<string,object> a,string k){object o;return a!=null&&a.TryGetValue(k,out o)?o as Dictionary<string,object>:null;}
        static object Get(Dictionary<string,object>a,string k){object o;return a!=null&&a.TryGetValue(k,out o)?o:null;}
        static double Number(object o){double n;if(o==null||!double.TryParse(Convert.ToString(o,CultureInfo.InvariantCulture),NumberStyles.Float,CultureInfo.InvariantCulture,out n)||double.IsNaN(n)||double.IsInfinity(n))return 0;return n;}
        public ExchangeIndex(string root,string cache,string leagueName,bool allowNetworkRefresh=true){
            allowNetwork=allowNetworkRefresh;
            rootPath=root;cachePath=cache;league=leagueName??"";dir=String.IsNullOrEmpty(cache)?null:Path.Combine(cache,"exchange_v1",Regex.Replace(league,"[^a-zA-Z0-9_-]","_"));
            try{var seed=Serializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(root,"assets","pricing","exchange_seed.json"),Encoding.UTF8));var gs=Map(seed,"groups");
                if(gs!=null)foreach(string cat in permitted){var g=Map(gs,cat);if(g==null)continue;foreach(var row in PriceEngine.Rows(Get(g,"rows"))){string nm=PriceEngine.S(row,"name");if(nm!="")known[nm]=cat;}if(PriceEngine.S(seed,"league")==league)Install(cat,g);}
                foreach(string coin in new string[]{"Divine Orb","Chaos Orb","Exalted Orb"})known[coin]="Currency";
            }catch(IOException){}catch(UnauthorizedAccessException){}catch(ArgumentException){}catch(InvalidOperationException){}
            if(dir!=null)foreach(string cat in permitted){try{string fn=Path.Combine(dir,cat+".json");if(File.Exists(fn)){var group=Serializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(fn,Encoding.UTF8));if(PriceEngine.S(group,"league")==league)Install(cat,group);}}catch(Exception){}}
        }
        static DateTimeOffset Stamp(Dictionary<string,object> g){DateTimeOffset d;return DateTimeOffset.TryParse(PriceEngine.S(g,"as_of"),CultureInfo.InvariantCulture,DateTimeStyles.AssumeUniversal,out d)?d:DateTimeOffset.MinValue;}
        void Install(string cat,Dictionary<string,object> g){
            string primary=PriceEngine.S(g,"primary");var rates=Map(g,"rates");if(primary==""||rates==null||Stamp(g)==DateTimeOffset.MinValue)return;
            var rows=PriceEngine.Rows(Get(g,"rows")); if(rows.Count==0)return;
            lock(gate){Dictionary<string,object> old;if(groups.TryGetValue(cat,out old)&&Stamp(old)>Stamp(g))return;
                var remove=new List<string>();foreach(var x in categories)if(x.Value==cat)remove.Add(x.Key);foreach(string k in remove){categories.Remove(k);byName.Remove(k);}
                groups[cat]=g;foreach(var r in rows){string name=PriceEngine.S(r,"name");if(name==""||Number(Get(r,"value"))<=0)continue;categories[name]=cat;byName[name]=r;}
                if(cat=="Currency"){string[] ids={"divine","exalted","chaos"},names={"Divine Orb","Exalted Orb","Chaos Orb"};for(int j=0;j<ids.Length;j++){
                    double per=ids[j]==primary?1:Number(Get(rates,ids[j]));if(per>0&&!byName.ContainsKey(names[j])){categories[names[j]]=cat;byName[names[j]]=new Dictionary<string,object>{{"name",names[j]},{"id",ids[j]},{"value",1/per}};}
                }}
            }
        }
        public bool TryCurrencyRate(string id,out double exalted){
            exalted=0;if(id=="exalted"){exalted=1;return true;}lock(gate){Dictionary<string,object> group;
                if(!groups.TryGetValue("Currency",out group))return false;
                string primary=PriceEngine.S(group,"primary");var rates=Map(group,"rates");double e=primary=="exalted"?1:Number(Get(rates,"exalted"));if(e<=0)return false;
                if(id==primary){exalted=e;return true;}
                double per=Number(Get(rates,id));if(per>0){exalted=e/per;return true;}
                foreach(var r in PriceEngine.Rows(Get(group,"rows")))if(PriceEngine.S(r,"id")==id){exalted=Number(Get(r,"value"))*e;return exalted>0;}
                return false;
            }
        }
        public ExchangeIndex ForLeague(string name){if(name==league)return this;lock(gate){if(alternate==null||alternate.league!=name)alternate=new ExchangeIndex(rootPath,cachePath,name,allowNetwork);return alternate;}}
        public Dictionary<string,object> Quote(ParsedItem item,string requestedLeague,out string category){return QuoteAt(item,requestedLeague,DateTimeOffset.UtcNow,out category);}
        internal Dictionary<string,object> QuoteAt(ParsedItem item,string requestedLeague,DateTimeOffset now,out string category){
            category=null;if(item==null||requestedLeague!=league||item.Rarity=="Rare"||item.Rarity=="Magic")return null;
            string levelled=(item.BaseTypeEn??"").StartsWith("Uncut ",StringComparison.OrdinalIgnoreCase)&&item.GemLevel>0?item.BaseTypeEn+" (Level "+item.GemLevel+")":null;
            string[] names={levelled,item.NameEn,item.BaseTypeEn,item.NameRaw,item.BaseTypeRaw};
            lock(gate){foreach(string name in names){if(string.IsNullOrWhiteSpace(name))continue;
                Dictionary<string,object> r;if(!categories.TryGetValue(name.Trim(),out category)||!byName.TryGetValue(name.Trim(),out r))continue;
                var g=groups[category];var rates=Map(g,"rates");string p=PriceEngine.S(g,"primary");double v=Number(Get(r,"value"));
                double dr=p=="divine"?1:Number(Get(rates,"divine")),cr=p=="chaos"?1:Number(Get(rates,"chaos")),er=p=="exalted"?1:Number(Get(rates,"exalted"));
                if(v<=0||dr<=0||cr<=0||er<=0)return null;
                DateTimeOffset t=Stamp(g);int n=Math.Max(item.StackSize,1);var q=new Dictionary<string,object>();
                q["category"]=category;q["market_id"]=Get(r,"id");q["name"]=name;q["unit_d"]=v*dr;q["unit_c"]=v*cr;q["unit_e"]=v*er;
                q["total_d"]=v*dr*n;q["total_c"]=v*cr*n;q["total_e"]=v*er*n;q["stack_size"]=n;q["change_7d_pct"]=Get(r,"change");
                q["as_of_utc"]=t.ToUniversalTime().ToString("o");q["stale"]=now-t>TimeSpan.FromHours(1);q["source"]="poe.ninja";q["league"]=league;
                q["refresh_failed"]=retry.ContainsKey(category);q["divine_exalted"]=er/dr;q["chaos_exalted"]=er/cr;return q;
            }foreach(string name in names){if(!String.IsNullOrEmpty(name)&&known.TryGetValue(name.Trim(),out category))break;}}
            if(category==null){string path=(item.MetadataPath??"").ToLowerInvariant(),cl=(item.ItemClassEn??"").ToLowerInvariant(),n=(item.NameEn??item.BaseTypeEn??"").ToLowerInvariant();
                if(path.Contains("currencyessence"))category="Essences";else if(path.Contains("distilledemotion"))category="Delirium";
                else if(cl=="omen")category="Ritual";else if(path.Contains("/soulcores/rune"))category="Runes";else if(path.Contains("/soulcores/soulcore"))category="SoulCores";
                else if(cl=="map fragments")category="Fragments";else if(n.StartsWith("uncut ")&&item.GemLevel>0)category="UncutGems";
            }
            return null;
        }
        public void ScheduleRefresh(string category,AppSettings settings){RefreshIfStale(category,settings);}
        public Task RefreshIfStale(string category,AppSettings settings){
            if(!allowNetwork||settings==null||category==null||Array.IndexOf(permitted,category)<0)return Task.FromResult(0);
            TaskCompletionSource<bool> join;
            lock(gate){Dictionary<string,object> existing;DateTimeOffset earliest;
                if(pending.TryGetValue(category,out join))return join.Task;
                if((groups.TryGetValue(category,out existing)&&DateTimeOffset.UtcNow-Stamp(existing)<TimeSpan.FromHours(1))||(retry.TryGetValue(category,out earliest)&&DateTimeOffset.UtcNow<earliest))return Task.FromResult(0);
                join=new TaskCompletionSource<bool>();pending.Add(category,join);retry.Remove(category);}
            return Task.Run(async delegate {try{
                var handler=new HttpClientHandler{UseCookies=false,AutomaticDecompression=DecompressionMethods.GZip|DecompressionMethods.Deflate};
                string warning;string proxy=ProxyUtil.ResolveDotNetHttpProxy(settings.ProxyMode,settings.CustomProxy,out warning);
                if(string.Equals(settings.ProxyMode,"custom",StringComparison.OrdinalIgnoreCase)&&string.IsNullOrWhiteSpace(proxy)){handler.Dispose();return;}
                if(!string.IsNullOrEmpty(proxy)){handler.UseProxy=true;handler.Proxy=ProxyUtil.CreateWebProxy(proxy);}else if((settings.ProxyMode??"").ToLowerInvariant()=="direct"){handler.UseProxy=false;}
                using(var client=new HttpClient(handler)){client.Timeout=TimeSpan.FromSeconds(12);
                    using(var req=new HttpRequestMessage(HttpMethod.Get,"https://poe.ninja/poe2/api/economy/exchange/current/overview?league="+Uri.EscapeDataString(league)+"&type="+Uri.EscapeDataString(category))){
                        req.Headers.TryAddWithoutValidation("User-Agent","POE2-AllInOne-Desktop/3.4.2 (public exchange cache)");Dictionary<string,object> old;lock(gate){groups.TryGetValue(category,out old);}
                        string etag=PriceEngine.S(old,"etag");if(!String.IsNullOrEmpty(etag))req.Headers.TryAddWithoutValidation("If-None-Match",etag);
                        using(var resp=await client.SendAsync(req).ConfigureAwait(false)){Dictionary<string,object> g;
                            if(resp.StatusCode==HttpStatusCode.NotModified && old!=null)g=new Dictionary<string,object>(old);
                            else {if(!resp.IsSuccessStatusCode){if((int)resp.StatusCode==429&&resp.Headers.RetryAfter!=null){var ra=resp.Headers.RetryAfter;lock(gate){retry[category]=ra.Date??DateTimeOffset.UtcNow+(ra.Delta??TimeSpan.FromMinutes(15));}}return;}
                                var top=Serializer().Deserialize<Dictionary<string,object>>(await resp.Content.ReadAsStringAsync().ConfigureAwait(false));var core=Map(top,"core");
                                var names=new Dictionary<string,string>();foreach(var r in PriceEngine.Rows(Get(top,"items")))names[PriceEngine.S(r,"id")]=PriceEngine.S(r,"name");
                                var rows=new List<Dictionary<string,object>>();foreach(var r in PriceEngine.Rows(Get(top,"lines"))){string id=PriceEngine.S(r,"id"),name;if(names.TryGetValue(id,out name)&&Number(Get(r,"primaryValue"))>0)rows.Add(new Dictionary<string,object>{{"id",id},{"name",name},{"value",r["primaryValue"]},{"change",Get(Map(r,"sparkline"),"totalChange")}});}
                                if(rows.Count==0||core==null||Map(core,"rates")==null)return;
                                g=new Dictionary<string,object>{{"primary",PriceEngine.S(core,"primary")},{"rates",Map(core,"rates")},{"rows",rows},{"etag",resp.Headers.ETag==null?null:resp.Headers.ETag.ToString()}};
                            }
                            g["league"]=league;g["as_of"]=DateTimeOffset.UtcNow.ToString("o");Install(category,g);lock(gate){retry.Remove(category);}
                            if(dir!=null){Directory.CreateDirectory(dir);string path=Path.Combine(dir,category+".json"),tmp=path+"."+Guid.NewGuid().ToString("N")+".tmp";File.WriteAllText(tmp,Serializer().Serialize(g),new UTF8Encoding(false));try{if(File.Exists(path))File.Replace(tmp,path,null);else File.Move(tmp,path);}finally{if(File.Exists(tmp))File.Delete(tmp);}}
                        }
                    }
                }
            }catch(Exception){}finally{lock(gate){pending.Remove(category);Dictionary<string,object> g;if((!groups.TryGetValue(category,out g)||DateTimeOffset.UtcNow-Stamp(g)>=TimeSpan.FromHours(1))&&!retry.ContainsKey(category))retry[category]=DateTimeOffset.UtcNow.AddMinutes(15);}join.TrySetResult(true);}});
        }
    }
}
