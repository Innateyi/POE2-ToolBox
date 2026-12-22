using System;
using System.Collections.Generic;

namespace Poe2AllInOne
{
    // Only observed clipboard values and real stat dictionary entries can become filters.
    internal static class SpecialPricing
    {
        static readonly Dictionary<string,string> profiles=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase) {
            {"Heart of the Well","heart_of_the_well"},{"Grip of Kulemak","grip_of_kulemak"},{"Widowhail","widowhail"},
            {"Ingenuity","ingenuity"},{"Mageblood","mageblood"},{"Headhunter","headhunter"},{"From Nothing","from_nothing"},
            {"Megalomaniac","megalomaniac"},{"Against the Darkness","against_the_darkness"},{"Prism of Belief","prism_of_belief"}
        };
        static readonly Dictionary<string,string> aliases=new Dictionary<string,string>(StringComparer.Ordinal) {
            {"独创","Ingenuity"},{"獨創","Ingenuity"},{"对抗黑暗","Against the Darkness"},{"對抗黑暗","Against the Darkness"},
            {"信仰棱镜","Prism of Belief"},{"信仰稜鏡","Prism of Belief"}
        };
        internal static string Key(ParsedItem i){
            if(i==null)return "unknown";string k;if(i.Rarity=="Unique" && profiles.TryGetValue(i.NameEn??"",out k))return k;
            string c=(i.ItemClassEn??"").ToLowerInvariant(),b=(i.BaseTypeEn??"").ToLowerInvariant();
            if(c.Contains("jewel")&&b.Contains("time-lost"))return "time_lost_jewel";
            if(i.IsTablet)return "tablet";if(i.WaystoneTier>0||c.Contains("waystone"))return "waystone";
            if(c.Contains("logbook")||b.Contains("expedition logbook"))return "expedition_logbook";
            if(i.Rarity=="Gem"||c.Contains("gem"))return "gem";
            return i.Rarity=="Unique"?"unique":"generic";
        }
        internal static bool HasDictionaryMod(List<string> lines,ParsedItem item,TrilingualDict dict){
            if(dict==null||lines.Count==0)return false;
            for(int i=0;i<lines.Count;i++){
                string text=lines[i];if(ItemParser.LegacyStat(text)!=null)return true;
                for(int n=0;n<3 && i+n<lines.Count;n++){
                    if(n>0)text+=" "+lines[i+n];List<double> ignored;
                    if(dict.FindBestStatMatch(text,"explicit",item.ItemClassEn,out ignored)!=null)return true;
                }
            }
            return false;
        }
        internal static void Apply(ParsedItem i){
            if(i==null||i.Unidentified)return;string a;
            if(i.Rarity=="Unique" && aliases.TryGetValue(i.NameRaw??"",out a))i.NameEn=a;
            string key=Key(i);
            if(key=="widowhail" && (string.Equals(i.BaseEnHint,"Runeforged Crude Bow",StringComparison.OrdinalIgnoreCase)||string.Equals(i.BaseTypeRaw,"Runeforged Crude Bow",StringComparison.OrdinalIgnoreCase)))i.BaseTypeEn="Runeforged Crude Bow";
            foreach(var m in i.Mods){
                if(m==null||string.IsNullOrEmpty(m.TradeStatId)||m.Category=="rune"||m.Category=="enchant")continue;
                string id=m.StatIdBase??m.TradeStatId,t=(m.EnTemplate??"").ToLowerInvariant();bool select=false;
                if(key=="time_lost_jewel" && id=="crafted.stat_2359002191")
                    id=m.TradeStatId=m.StatIdBase="explicit.stat_2359002191";
                if (i.Rarity=="Rare" && (id=="explicit.stat_4097332380" || id=="implicit.stat_1953405407" ||
                    id=="explicit.stat_1953405407" || id=="explicit.stat_1441405520" || id=="explicit.stat_3033371881" ||
                    id=="explicit.stat_1177404658" || id=="explicit.stat_2194114101" || id=="implicit.stat_2194114101" ||
                    id=="explicit.stat_3714003708" || id=="explicit.stat_210067635")) m.Selected=true;
                switch(key){
                case "heart_of_the_well": select=id=="explicit.stat_3248607513"||id=="explicit.stat_1195319608"||id=="explicit.stat_3556824919";break;
                case "prism_of_belief": select=id=="explicit.stat_448592698"&&!String.IsNullOrEmpty(m.OptionValue);break;
                case "from_nothing":select=id=="explicit.stat_2422708892"&&!String.IsNullOrEmpty(m.OptionValue);break;
                case "megalomaniac":select=id=="explicit.stat_2954116742"&&!String.IsNullOrEmpty(m.OptionValue);break;
                case "widowhail":select=id=="explicit.stat_1200678966"||t.Contains("from equipped quiver");break;
                case "ingenuity":select=t.Contains("bonuses gained from")&&t.Contains("ring");break;
                case "grip_of_kulemak":
                    if (id=="explicit.stat_1263695895" || id=="explicit.stat_101878827") {m.Selected=false;continue;}
                    // Calibrated contributions guide which condition can be dropped first.
                    switch(id) {
                    case "explicit.stat_3033371881":m.ValueScore=Math.Min(100,m.PrimaryValue*5);break;
                    case "explicit.stat_2106365538":m.ValueScore=Math.Min(100,m.PrimaryValue*1.8);break;
                    case "explicit.stat_3451259830":m.ValueScore=Math.Min(100,m.PrimaryValue*3.5);break;
                    case "explicit.stat_1986082444":m.ValueScore=55;break;
                    }
                    select=m.Category=="desecrated"||m.Category=="explicit";break;
                case "against_the_darkness":case "time_lost_jewel":select=(t.Contains("passive")&&t.Contains("radius"))||t.Contains("upgrades radius")||t.Contains("only affects passives");break;
                case "mageblood":select=id=="explicit.stat_264262054"||t.Contains("flask")||t.Contains("charm");break;
                case "headhunter":select=t.Contains("rare monster")&&t.Contains("modifier");break;
                }
                if(select){m.Selected=true;m.MinLocked=m.PrimaryValue!=0;m.DefaultMinText=ItemParser.ComputeDefaultMinText(m);}
            }
        }
        internal static Dictionary<string,object> Describe(ParsedItem i){
            string k=Key(i);var selected=new List<Dictionary<string,object>>();
            foreach(var m in i.Mods)if(m.Selected&&m.Category!="rune"&&!string.IsNullOrEmpty(m.TradeStatId))
                selected.Add(new Dictionary<string,object>{{"id",m.StatIdBase??m.TradeStatId},{"option",m.OptionValue},{"observed",m.Values!=null&&m.Values.Count>0?(object)m.PrimaryValue:null}});
            return new Dictionary<string,object>{{"kind",k},{"name",i.NameEn??""},{"base",i.BaseTypeEn??""},{"radius_text",i.RadiusText},
                {"legacy_verified",false},{"variant_evidence",selected},{"rune_sockets",i.RuneSockets},{"area_level",i.AreaLevel}};
        }
    }
}
