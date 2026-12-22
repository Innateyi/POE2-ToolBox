using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Web.Script.Serialization;

namespace Poe2AllInOne
{
    // Single projection for initial page, subsequent pages, summaries and seller flags.
    internal static class PriceEngine
    {
        public static List<Dictionary<string,object>> Rows(object input){
            var outp=new List<Dictionary<string,object>>();var a=input as IEnumerable;
            if(a!=null && !(a is string))foreach(object x in a){var d=x as Dictionary<string,object>;if(d!=null)outp.Add(d);}return outp;
        }
        public static string S(Dictionary<string,object> d,string key){object o;return d!=null&&d.TryGetValue(key,out o)&&o!=null?Convert.ToString(o,CultureInfo.InvariantCulture):"";}
        public static string Id(Dictionary<string,object> r){string id=S(r,"id");return id!=""?id:("fallback:"+new JavaScriptSerializer().Serialize(new string[]{S(r,"account"),S(r,"indexed"),S(r,"currency"),S(r,"amount"),S(r,"whisper")}));}
        static double? Unit(Dictionary<string,object> r,LocalMarketIndex m,string league){
            double n;if(!double.TryParse(S(r,"amount"),NumberStyles.Float,CultureInfo.InvariantCulture,out n)||n<=0||double.IsInfinity(n)||double.IsNaN(n))return null;
            string c=S(r,"currency").ToLowerInvariant();if(c=="exalted")return n;
            if(m==null)return null;
            double rate;if(m.Exchange!=null&&m.Exchange.ForLeague(league??m.League).TryCurrencyRate(c,out rate))return n*rate;
            if(league!=null&&m.League!=league)return null;
            if(c=="divine"&&m.DivineRateVerified&&m.DivineExalted>0)return n*m.DivineExalted;if(c=="chaos"&&m.ChaosRateVerified&&m.ChaosExalted>0)return n*m.ChaosExalted;
            return null; // Never substitute an invented conversion for an unknown currency.
        }
        static double Percentile(List<double> sorted,double p){double ix=(sorted.Count-1)*p;int n=(int)ix;return sorted[n]+(sorted[Math.Min(n+1,sorted.Count-1)]-sorted[n])*(ix-n);}
        public static Dictionary<string,object> View(List<Dictionary<string,object>> input,TradeSearchOptions opts,LocalMarketIndex market,DateTimeOffset now,string league=null){
            if(opts==null)opts=new TradeSearchOptions();var seen=new HashSet<string>(StringComparer.Ordinal);
            var data=new List<Dictionary<string,object>>();int days=opts.IndexedWindow=="1d"?1:opts.IndexedWindow=="3d"?3:opts.IndexedWindow=="7d"?7:0;
            foreach(var raw in input??new List<Dictionary<string,object>>()){
                string cur=S(raw,"currency");if(opts.CurrencyMode!="equivalent" && opts.CurrencyMode!=cur)continue;
                DateTimeOffset date;bool dated=DateTimeOffset.TryParse(S(raw,"indexed"),CultureInfo.InvariantCulture,DateTimeStyles.AssumeUniversal,out date);
                if(days>0&&(!dated||date<now.AddDays(-days)))continue;
                if(!seen.Add(Id(raw)))continue;
                var row=new Dictionary<string,object>(raw);row["age_hours"]=dated?(object)Math.Max(0,Math.Round((now-date).TotalHours,2)):null;
                row["price_exalted"]=Unit(raw,market,league);data.Add(row);
            }
            data.Sort(delegate(Dictionary<string,object>a,Dictionary<string,object>b){
                int k=((double?)a["price_exalted"]??double.MaxValue).CompareTo((double?)b["price_exalted"]??double.MaxValue);
                return k!=0?k:StringComparer.Ordinal.Compare(Id(a),Id(b));});
            var sellers=new Dictionary<string,int>(StringComparer.OrdinalIgnoreCase);int observed=0;
            foreach(var row in data){if(row["price_exalted"]==null)continue;if(++observed>10)break;string seller=S(row,"account");if(seller.Length>0){int v;sellers.TryGetValue(seller,out v);sellers[seller]=v+1;}}
            var visible=new List<Dictionary<string,object>>();var vals=new List<double>();var freq=new Dictionary<double,int>();int flagged=0;
            foreach(var row in data){int n=0;sellers.TryGetValue(S(row,"account"),out n);bool suspect=n>=3;row["suspect_low_seller"]=suspect;
                if(suspect){flagged++;if(opts.HideSuspects)continue;}visible.Add(row);if(row["price_exalted"]==null)continue;
                double x=Math.Round(Convert.ToDouble(row["price_exalted"]),6);vals.Add(x);int f;freq.TryGetValue(x,out f);freq[x]=f+1;}
            var sum=new Dictionary<string,object>();sum["currency"]="exalted";sum["display_count"]=visible.Count;sum["priced_count"]=vals.Count;sum["suspect_count"]=flagged;
            sum["p25"]=vals.Count>0?(object)Percentile(vals,.25):null;sum["median"]=vals.Count>0?(object)Percentile(vals,.5):null;sum["p75"]=vals.Count>0?(object)Percentile(vals,.75):null;
            var modes=new List<double>();int best=1;foreach(var pair in freq){if(pair.Value<=1)continue;if(pair.Value>best){best=pair.Value;modes.Clear();}if(pair.Value==best)modes.Add(pair.Key);}modes.Sort();
            sum["modes"]=modes;sum["mode"]=modes.Count==1?(object)modes[0]:null;sum["as_of_utc"]=now.ToString("o");
            return new Dictionary<string,object>{{"listings",visible},{"summary",sum}};
        }
    }
}
