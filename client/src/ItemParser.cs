using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace Poe2AllInOne
{
    internal sealed class ParsedMod
    {
        public string RawText;
        public string CleanText;
        public string Category;    // implicit, explicit, enchant, rune, fractured, desecrated
        public string TradeStatId;
        public string EnTemplate;
        public List<double> Values;
        public double PrimaryValue;
        public int? Tier;          // from Ctrl+Alt+C "(Tier: 1)" or "(阶位: 1)"
        public string ModifierName;
        public string AffixKind;   // prefix, suffix, implicit, rune, enchant
        public double? RollMin;
        public double? RollMax;
        public bool Selected;

        public Dictionary<string, object> ToDto()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["raw_text"] = RawText ?? "";
            d["clean_text"] = CleanText ?? "";
            d["category"] = Category ?? "explicit";
            d["trade_stat_id"] = TradeStatId ?? "";
            d["en_template"] = EnTemplate ?? "";
            d["values"] = Values ?? new List<double>();
            d["primary_value"] = PrimaryValue;
            d["tier"] = Tier;
            d["modifier_name"] = ModifierName ?? "";
            d["affix_kind"] = AffixKind ?? "";
            d["roll_min"] = RollMin;
            d["roll_max"] = RollMax;
            d["selected"] = Selected;
            return d;
        }
    }

    internal sealed class ParsedItem
    {
        public bool Valid;
        public string Language;         // en, zh_tw, zh_cn
        public string ClipboardFormat;  // ctrl_c, ctrl_alt_c
        public string ItemClassRaw;
        public string ItemClassEn;
        public string Rarity;           // Normal, Magic, Rare, Unique, Currency, Gem
        public string NameRaw;
        public string NameEn;
        public string NameCn;
        public string BaseTypeRaw;
        public string BaseTypeEn;
        public string BaseTypeCn;
        public string MetadataPath;

        public int ItemLevel;
        public int AreaLevel;
        public int WaystoneTier;
        public int Quality;
        public int StackSize;
        public int StackMax;
        public int GemLevel;
        public int RuneSockets;
        public bool Unidentified;
        public bool Corrupted;
        public bool Mirrored;
        public bool IsSplit;
        public bool IsBreachOrKalandraRing;
        public bool IsTablet;

        // Weapon DPS
        public double PhysMin;
        public double PhysMax;
        public double EleMin;
        public double EleMax;
        public double ChaosMin;
        public double ChaosMax;
        public double AttacksPerSecond;
        public double CritChance;
        public double PhysDps;
        public double EleDps;
        public double ChaosDps;
        public double TotalDps;

        // Armour Defences
        public int Armour;
        public int Evasion;
        public int EnergyShield;
        public int BlockChance;

        public List<ParsedMod> Mods;
        public Dictionary<string, double> PseudoMods;
        public List<string> SocketedRunes;

        public ParsedItem()
        {
            Mods = new List<ParsedMod>();
            PseudoMods = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            SocketedRunes = new List<string>();
        }

        public Dictionary<string, object> ToDto()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["valid"] = Valid;
            d["language"] = Language ?? "";
            d["clipboard_format"] = ClipboardFormat ?? "";
            d["item_class"] = ItemClassEn ?? "";
            d["item_class_raw"] = ItemClassRaw ?? "";
            d["rarity"] = Rarity ?? "";
            d["name_raw"] = NameRaw ?? "";
            d["name_en"] = NameEn ?? "";
            d["name_cn"] = NameCn ?? "";
            d["base_type_raw"] = BaseTypeRaw ?? "";
            d["base_type_en"] = BaseTypeEn ?? "";
            d["base_type_cn"] = BaseTypeCn ?? "";
            d["metadata_path"] = MetadataPath ?? "";
            d["item_level"] = ItemLevel;
            d["area_level"] = AreaLevel;
            d["waystone_tier"] = WaystoneTier;
            d["quality"] = Quality;
            d["stack_size"] = StackSize;
            d["stack_max"] = StackMax;
            d["gem_level"] = GemLevel;
            d["rune_sockets"] = RuneSockets;
            d["unidentified"] = Unidentified;
            d["corrupted"] = Corrupted;
            d["mirrored"] = Mirrored;
            d["is_tablet"] = IsTablet;
            d["is_breach_or_kalandra_ring"] = IsBreachOrKalandraRing;
            d["phys_dps"] = Math.Round(PhysDps, 1);
            d["ele_dps"] = Math.Round(EleDps, 1);
            d["chaos_dps"] = Math.Round(ChaosDps, 1);
            d["total_dps"] = Math.Round(TotalDps, 1);
            d["aps"] = Math.Round(AttacksPerSecond, 2);
            d["crit_chance"] = Math.Round(CritChance, 2);
            d["armour"] = Armour;
            d["evasion"] = Evasion;
            d["energy_shield"] = EnergyShield;
            d["block_chance"] = BlockChance;

            List<Dictionary<string, object>> modDtos = new List<Dictionary<string, object>>();
            for (int i = 0; i < Mods.Count; i++) modDtos.Add(Mods[i].ToDto());
            d["mods"] = modDtos;
            d["pseudo_mods"] = PseudoMods;
            d["socketed_runes"] = SocketedRunes;
            return d;
        }
    }

    internal static class ItemParser
    {
        private static readonly Regex ReAdvTier = new Regex(
            @"(?:\(Tier:\s*(\d+)\)|\(阶位[:：]\s*(\d+)\)|\(階級[:：]\s*(\d+)\))",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);
        private static readonly Regex ReAdvQuoteName = new Regex("\"([^\"]+)\"", RegexOptions.Compiled);
        private static readonly Regex ReRollRange = new Regex(@"\(([+\-]?\d+(?:\.\d+)?)\s*[-–—~]\s*([+\-]?\d+(?:\.\d+)?)\)", RegexOptions.Compiled);
        private static readonly Regex ReDmgPair = new Regex(@"(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)", RegexOptions.Compiled);
        private static readonly Regex ReFirstNum = new Regex(@"[+\-]?(\d+(?:\.\d+)?)", RegexOptions.Compiled);
        private static readonly Regex ReStack = new Regex(@"(\d[\d,]*)\s*/\s*(\d[\d,]*)", RegexOptions.Compiled);

        public static ParsedItem Parse(string clipboardText, TrilingualDict dict)
        {
            ParsedItem item = new ParsedItem();
            if (string.IsNullOrWhiteSpace(clipboardText)) return item;

            string normalized = clipboardText.Replace("\r\n", "\n").Replace("\r", "\n");
            string[] sections = Regex.Split(normalized, @"\n-{6,}\n");
            if (sections.Length == 0) return item;

            // Detect clipboard format (Ctrl+Alt+C contains `{ Prefix Modifier ... }` or `{ 前缀... }`)
            item.ClipboardFormat = normalized.IndexOf("{ ", StringComparison.Ordinal) >= 0 &&
                                   (normalized.IndexOf("Modifier", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                    normalized.IndexOf("词缀", StringComparison.Ordinal) >= 0 ||
                                    normalized.IndexOf("詞綴", StringComparison.Ordinal) >= 0 ||
                                    normalized.IndexOf("Tier:", StringComparison.OrdinalIgnoreCase) >= 0)
                ? "ctrl_alt_c"
                : "ctrl_c";

            // Detect language from header keywords
            item.Language = DetectLanguage(sections[0]);

            // Parse header section (Section 0)
            List<string> headerLines = NonEmptyLines(sections[0]);
            if (headerLines.Count < 2) return item;

            List<string> nameLines = new List<string>();
            for (int i = 0; i < headerLines.Count; i++)
            {
                string ln = headerLines[i];
                if (TryExtractKv(ln, new string[] { "Item Class", "物品类别", "物品種類" }, out item.ItemClassRaw))
                {
                    item.ItemClassRaw = TrilingualDict.StripToolboxAnnotations(item.ItemClassRaw);
                    continue;
                }
                string rarityRaw;
                if (TryExtractKv(ln, new string[] { "Rarity", "稀 有 度", "稀有度" }, out rarityRaw))
                {
                    item.Rarity = NormalizeRarity(rarityRaw);
                    continue;
                }
                if (ln.StartsWith("<<set:", StringComparison.OrdinalIgnoreCase))
                {
                    ln = Regex.Replace(ln, @"^(?:<<[^>]+>>)+", "").Trim();
                }
                nameLines.Add(TrilingualDict.StripToolboxAnnotations(ln));
            }

            if (string.IsNullOrEmpty(item.Rarity) || nameLines.Count == 0) return item;
            item.Valid = true;

            // Resolve ItemClassEn
            if (!string.IsNullOrEmpty(item.ItemClassRaw))
            {
                string clsEn;
                if (dict != null && dict.ClassToEn.TryGetValue(item.ItemClassRaw, out clsEn))
                {
                    item.ItemClassEn = clsEn;
                }
                else
                {
                    item.ItemClassEn = item.ItemClassRaw;
                }
            }

            // Assign NameRaw & BaseTypeRaw according to Rarity and line count
            if ((item.Rarity == "Unique" || item.Rarity == "Rare") && nameLines.Count >= 2)
            {
                item.NameRaw = nameLines[0];
                item.BaseTypeRaw = nameLines[1];
            }
            else
            {
                item.BaseTypeRaw = nameLines[nameLines.Count - 1];
                if (nameLines.Count >= 2) item.NameRaw = nameLines[0];
            }

            // Resolve canonical EN & CN names via TrilingualDict
            ResolveCanonicalNames(item, dict);

            // Track modifier sections vs property sections
            int lastPropSectionIdx = 0;
            List<int> modCandidateSections = new List<int>();

            for (int s = 1; s < sections.Length; s++)
            {
                List<string> lines = NonEmptyLines(sections[s]);
                if (lines.Count == 0) continue;

                // Single-word / flag sections
                if (lines.Count == 1)
                {
                    string lone = lines[0].Trim();
                    if (IsAnyOf(lone, "Unidentified", "未鉴定", "未鑑定")) { item.Unidentified = true; continue; }
                    if (IsAnyOf(lone, "Corrupted", "已腐化", "已汙染")) { item.Corrupted = true; continue; }
                    if (IsAnyOf(lone, "Mirrored", "已镜像", "已複製")) { item.Mirrored = true; continue; }
                    if (IsAnyOf(lone, "Split", "已分裂", "已分化")) { item.IsSplit = true; continue; }
                }

                // Skip flavour text / note / requirements / item level sections cleanly while extracting stats
                bool isPropSec = false;
                bool isReqSec = false;
                bool isDescSec = false;

                for (int i = 0; i < lines.Count; i++)
                {
                    string ln = lines[i];
                    string val;
                    if (TryExtractKv(ln, new string[] { "Item Level", "物品等级", "物品等級" }, out val))
                    {
                        item.ItemLevel = ParseFirstInt(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Area Level", "区域等级", "區域等級" }, out val))
                    {
                        item.AreaLevel = ParseFirstInt(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Waystone Tier", "引路石阶级", "換界石階級", "引路石阶位" }, out val))
                    {
                        item.WaystoneTier = ParseFirstInt(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Quality", "品质", "品質" }, out val))
                    {
                        item.Quality = ParseFirstInt(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Stack Size", "堆叠数量", "堆疊數量" }, out val))
                    {
                        Match sm = ReStack.Match(val);
                        if (sm.Success)
                        {
                            item.StackSize = ParseIntClean(sm.Groups[1].Value);
                            item.StackMax = ParseIntClean(sm.Groups[2].Value);
                        }
                        else
                        {
                            item.StackSize = ParseFirstInt(val);
                        }
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Level", "等级", "等級" }, out val) && (item.Rarity == "Gem" || IsGemClass(item.ItemClassEn)))
                    {
                        item.GemLevel = ParseFirstInt(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Sockets", "插槽" }, out val))
                    {
                        // PoE2 rune sockets look like "S S" or "S"
                        int cnt = 0;
                        for (int k = 0; k < val.Length; k++)
                        {
                            if (val[k] == 'S' || val[k] == 'R' || val[k] == 'G' || val[k] == 'B' || val[k] == 'W' || val[k] == 'A') cnt++;
                        }
                        item.RuneSockets = cnt;
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Physical Damage", "物理伤害", "物理傷害" }, out val))
                    {
                        ParseMinMax(val, out item.PhysMin, out item.PhysMax);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Elemental Damage", "元素伤害", "元素傷害" }, out val))
                    {
                        MatchCollection mc = ReDmgPair.Matches(val);
                        for (int m = 0; m < mc.Count; m++)
                        {
                            double a = ParseDouble(mc[m].Groups[1].Value);
                            double b = ParseDouble(mc[m].Groups[2].Value);
                            item.EleMin += a;
                            item.EleMax += b;
                        }
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Chaos Damage", "混沌伤害", "混沌傷害" }, out val))
                    {
                        ParseMinMax(val, out item.ChaosMin, out item.ChaosMax);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Attacks per Second", "每秒攻击次数", "每秒攻擊次數" }, out val))
                    {
                        item.AttacksPerSecond = ParseFirstDouble(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Critical Hit Chance", "Critical Strike Chance", "暴击几率", "暴擊率" }, out val))
                    {
                        item.CritChance = ParseFirstDouble(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Armour", "护甲", "護甲" }, out val))
                    {
                        item.Armour = ParseFirstInt(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Evasion Rating", "闪避值", "閃避值" }, out val))
                    {
                        item.Evasion = ParseFirstInt(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Energy Shield", "能量护盾", "能量護盾" }, out val))
                    {
                        item.EnergyShield = ParseFirstInt(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Block chance", "Chance to Block", "格挡几率", "格擋率" }, out val))
                    {
                        item.BlockChance = ParseFirstInt(val);
                        isPropSec = true;
                        continue;
                    }
                    if (ln.StartsWith("Requirements:", StringComparison.OrdinalIgnoreCase) || ln.StartsWith("需求", StringComparison.Ordinal))
                    {
                        isReqSec = true;
                        continue;
                    }
                    if (ln.StartsWith("Note:", StringComparison.OrdinalIgnoreCase) ||
                        ln.StartsWith("备注", StringComparison.Ordinal) ||
                        ln.StartsWith("備註", StringComparison.Ordinal) ||
                        ln.StartsWith("Place into", StringComparison.OrdinalIgnoreCase) ||
                        ln.StartsWith("Right click", StringComparison.OrdinalIgnoreCase) ||
                        ln.StartsWith("右键点击", StringComparison.Ordinal) ||
                        ln.StartsWith("右鍵點擊", StringComparison.Ordinal) ||
                        ln.StartsWith("Shift click", StringComparison.OrdinalIgnoreCase))
                    {
                        isDescSec = true;
                        continue;
                    }
                }

                if (isPropSec || isReqSec)
                {
                    lastPropSectionIdx = s;
                    continue;
                }
                if (isDescSec) continue;

                // Heuristic: if it's a Unique/Currency/Fragment and this is the last unannotated prose block without digits/brackets/modifiers, skip flavour text
                if (LooksLikeFlavourText(lines)) continue;

                modCandidateSections.Add(s);
            }

            // Compute DPS
            if (item.AttacksPerSecond > 0)
            {
                item.PhysDps = ((item.PhysMin + item.PhysMax) / 2.0) * item.AttacksPerSecond;
                item.EleDps = ((item.EleMin + item.EleMax) / 2.0) * item.AttacksPerSecond;
                item.ChaosDps = ((item.ChaosMin + item.ChaosMax) / 2.0) * item.AttacksPerSecond;
                item.TotalDps = item.PhysDps + item.EleDps + item.ChaosDps;
            }

            // Parse mods from candidate sections
            for (int idx = 0; idx < modCandidateSections.Count; idx++)
            {
                int secIdx = modCandidateSections[idx];
                if (secIdx < lastPropSectionIdx && item.Rarity != "Currency" && item.Rarity != "Gem") continue;
                List<string> lines = NonEmptyLines(sections[secIdx]);
                ParseModSection(lines, item, dict);
            }

            // Detect special item flags
            string btLower = (item.BaseTypeEn ?? "").ToLowerInvariant();
            string clsLower = (item.ItemClassEn ?? "").ToLowerInvariant();
            item.IsTablet = clsLower.IndexOf("tablet", StringComparison.OrdinalIgnoreCase) >= 0 ||
                            btLower.IndexOf("tablet", StringComparison.OrdinalIgnoreCase) >= 0;
            item.IsBreachOrKalandraRing = btLower.IndexOf("breach ring", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                          btLower.IndexOf("kalandra", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                          (item.NameEn ?? "").IndexOf("Kalandra", StringComparison.OrdinalIgnoreCase) >= 0;

            // Compute Pseudo Mods (Total Elemental Res, Total Res, Total Max Life, Total Attributes, Total ES)
            ComputePseudoMods(item);

            return item;
        }

        private static void ResolveCanonicalNames(ParsedItem item, TrilingualDict dict)
        {
            if (dict == null)
            {
                item.BaseTypeEn = item.BaseTypeRaw;
                item.NameEn = item.NameRaw;
                return;
            }

            // 1. BaseType exact lookup
            BaseItemEntry bEntry = null;
            if (!string.IsNullOrEmpty(item.BaseTypeRaw))
            {
                dict.BaseByKey.TryGetValue(item.BaseTypeRaw, out bEntry);
                // Magic items often have prefix/suffix around base type (e.g. "Heavy Gemini Bow of Mastery" or "强力的双子弓")
                if (bEntry == null && item.Rarity == "Magic")
                {
                    bEntry = FindLongestBaseSubstring(item.BaseTypeRaw, dict);
                }
            }

            // Check Gems if BaseType didn't match or Rarity == Gem
            GemEntry gEntry = null;
            if (!string.IsNullOrEmpty(item.BaseTypeRaw))
            {
                dict.GemByKey.TryGetValue(item.BaseTypeRaw, out gEntry);
            }

            if (bEntry != null)
            {
                item.BaseTypeEn = bEntry.En;
                item.BaseTypeCn = bEntry.ZhCn;
                item.MetadataPath = bEntry.MetadataPath;
                if (string.IsNullOrEmpty(item.ItemClassEn) && !string.IsNullOrEmpty(bEntry.ItemClass))
                {
                    item.ItemClassEn = bEntry.ItemClass;
                }
            }
            else if (gEntry != null)
            {
                item.BaseTypeEn = gEntry.En;
                item.BaseTypeCn = gEntry.ZhCn;
                if (string.IsNullOrEmpty(item.ItemClassEn))
                {
                    item.ItemClassEn = gEntry.IsSupport ? "Support Gems" : "Skill Gems";
                }
            }
            else
            {
                item.BaseTypeEn = item.BaseTypeRaw;
                item.BaseTypeCn = item.BaseTypeRaw;
            }

            // 2. Unique Name lookup
            if (item.Rarity == "Unique" && !string.IsNullOrEmpty(item.NameRaw))
            {
                UniqueEntry uEntry;
                if (dict.UniqueByKey.TryGetValue(item.NameRaw, out uEntry))
                {
                    item.NameEn = uEntry.En;
                    item.NameCn = uEntry.ZhCn;
                }
                else
                {
                    item.NameEn = item.NameRaw;
                    item.NameCn = item.NameRaw;
                }
            }
            else
            {
                item.NameEn = item.NameRaw;
                item.NameCn = item.NameRaw;
            }
        }

        private static BaseItemEntry FindLongestBaseSubstring(string magicName, TrilingualDict dict)
        {
            BaseItemEntry best = null;
            int bestLen = 0;
            foreach (KeyValuePair<string, BaseItemEntry> kv in dict.BaseByKey)
            {
                string k = kv.Key;
                if (k.Length <= bestLen || k.Length < 2) continue;
                if (magicName.IndexOf(k, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    best = kv.Value;
                    bestLen = k.Length;
                }
            }
            return best;
        }

        private static void ParseModSection(List<string> lines, ParsedItem item, TrilingualDict dict)
        {
            string pendingCategory = "";
            int? pendingTier = null;
            string pendingModName = "";
            string pendingAffixKind = "";

            for (int i = 0; i < lines.Count; i++)
            {
                string ln = lines[i].Trim();
                if (ln.Length == 0) continue;

                // Ctrl+Alt+C advanced header line: `{ Prefix Modifier "Tyrannical" (Tier: 1) — Damage, Physical, Attack }`
                if (ln.StartsWith("{") && ln.EndsWith("}"))
                {
                    Match hm = ReAdvTier.Match(ln);
                    pendingTier = null;
                    pendingModName = "";
                    pendingAffixKind = "explicit";
                    pendingCategory = "explicit";

                    if (ln.IndexOf("Implicit", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("固定", StringComparison.Ordinal) >= 0)
                    {
                        pendingCategory = "implicit";
                        pendingAffixKind = "implicit";
                    }
                    else if (ln.IndexOf("Enchant", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("附魔", StringComparison.Ordinal) >= 0)
                    {
                        pendingCategory = "enchant";
                        pendingAffixKind = "enchant";
                    }
                    else if (ln.IndexOf("Rune", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("符文", StringComparison.Ordinal) >= 0)
                    {
                        pendingCategory = "rune";
                        pendingAffixKind = "rune";
                    }
                    else if (ln.IndexOf("Prefix", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("前缀", StringComparison.Ordinal) >= 0 || ln.IndexOf("前綴", StringComparison.Ordinal) >= 0)
                    {
                        pendingAffixKind = "prefix";
                    }
                    else if (ln.IndexOf("Suffix", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("后缀", StringComparison.Ordinal) >= 0 || ln.IndexOf("後綴", StringComparison.Ordinal) >= 0)
                    {
                        pendingAffixKind = "suffix";
                    }

                    if (hm.Success)
                    {
                        for (int g = 1; g <= 3; g++)
                        {
                            if (hm.Groups[g].Success)
                            {
                                int tVal;
                                if (int.TryParse(hm.Groups[g].Value, out tVal)) pendingTier = tVal;
                                break;
                            }
                        }
                    }
                    Match qm = ReAdvQuoteName.Match(ln);
                    if (qm.Success) pendingModName = qm.Groups[1].Value;
                    continue;
                }

                // Determine inline category suffix
                string cat = string.IsNullOrEmpty(pendingCategory) ? "explicit" : pendingCategory;
                if (ln.IndexOf("(implicit)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(固定", StringComparison.Ordinal) >= 0) cat = "implicit";
                else if (ln.IndexOf("(enchant)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(附魔", StringComparison.Ordinal) >= 0) cat = "enchant";
                else if (ln.IndexOf("(rune)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(符文", StringComparison.Ordinal) >= 0) cat = "rune";
                else if (ln.IndexOf("(fractured)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(破裂", StringComparison.Ordinal) >= 0) cat = "fractured";
                else if (ln.IndexOf("(desecrated)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(亵渎", StringComparison.Ordinal) >= 0) cat = "desecrated";

                if (cat == "rune")
                {
                    item.SocketedRunes.Add(TrilingualDict.StripToolboxAnnotations(ln));
                }

                ParsedMod mod = new ParsedMod();
                mod.RawText = ln;
                mod.CleanText = TrilingualDict.StripToolboxAnnotations(ln);
                mod.Category = cat;
                mod.Tier = pendingTier;
                mod.ModifierName = pendingModName;
                mod.AffixKind = pendingAffixKind;

                Match rm = ReRollRange.Match(ln);
                if (rm.Success)
                {
                    mod.RollMin = ParseDouble(rm.Groups[1].Value);
                    mod.RollMax = ParseDouble(rm.Groups[2].Value);
                }

                List<double> nums = new List<double>();
                TradeStatEntry matched = dict != null ? dict.FindBestStatMatch(ln, cat, out nums) : null;
                if (matched == null)
                {
                    TrilingualDict.NormalizeStatTemplate(ln, out nums);
                }
                else
                {
                    mod.TradeStatId = matched.Id;
                    mod.EnTemplate = matched.En;
                }
                mod.Values = nums;
                mod.PrimaryValue = ComputePrimaryValue(nums);
                mod.Selected = (cat == "explicit" || cat == "fractured") && !string.IsNullOrEmpty(mod.TradeStatId);
                item.Mods.Add(mod);
            }
        }

        private static double ComputePrimaryValue(List<double> nums)
        {
            if (nums == null || nums.Count == 0) return 0;
            if (nums.Count == 2) return (nums[0] + nums[1]) / 2.0;
            return nums[0];
        }

        private static void ComputePseudoMods(ParsedItem item)
        {
            double fireRes = 0, coldRes = 0, lightRes = 0, chaosRes = 0;
            double maxLife = 0, strength = 0, dex = 0, intel = 0;
            double flatEs = 0;

            for (int i = 0; i < item.Mods.Count; i++)
            {
                ParsedMod m = item.Mods[i];
                string tpl = (m.EnTemplate ?? "").ToLowerInvariant();
                if (string.IsNullOrEmpty(tpl)) tpl = (m.CleanText ?? "").ToLowerInvariant();
                double v = m.PrimaryValue;
                if (v == 0) continue;

                if (tpl.Contains("to all elemental resistances") || tpl.Contains("所有元素抗性"))
                {
                    fireRes += v; coldRes += v; lightRes += v;
                }
                else
                {
                    if (tpl.Contains("fire resistance") || tpl.Contains("火焰抗性")) fireRes += v;
                    if (tpl.Contains("cold resistance") || tpl.Contains("冰霜抗性") || tpl.Contains("冰冷抗性")) coldRes += v;
                    if (tpl.Contains("lightning resistance") || tpl.Contains("闪电抗性") || tpl.Contains("閃電抗性")) lightRes += v;
                    if (tpl.Contains("chaos resistance") || tpl.Contains("混沌抗性")) chaosRes += v;
                }

                if (tpl.Contains("to maximum life") || tpl.Contains("生命上限") || tpl.Contains("最大生命"))
                {
                    if (!tpl.Contains("%")) maxLife += v;
                }
                if (tpl.Contains("to all attributes") || tpl.Contains("所有属性") || tpl.Contains("所有屬性"))
                {
                    strength += v; dex += v; intel += v;
                }
                else
                {
                    if ((tpl.Contains("to strength") || tpl.Contains("力量")) && !tpl.Contains("%") && !tpl.Contains("requirement")) strength += v;
                    if ((tpl.Contains("to dexterity") || tpl.Contains("敏捷")) && !tpl.Contains("%") && !tpl.Contains("requirement")) dex += v;
                    if ((tpl.Contains("to intelligence") || tpl.Contains("智慧")) && !tpl.Contains("%") && !tpl.Contains("requirement")) intel += v;
                }
                if ((tpl.Contains("to maximum energy shield") || tpl.Contains("能量护盾上限") || tpl.Contains("最大能量護盾")) && !tpl.Contains("%"))
                {
                    flatEs += v;
                }
            }

            // PoE2 Strength grants +2 maximum life per 1 Strength
            double totalLife = maxLife + (strength * 2.0);
            double totalEleRes = fireRes + coldRes + lightRes;
            double totalRes = totalEleRes + chaosRes;
            double totalAttrs = strength + dex + intel;

            if (fireRes > 0) item.PseudoMods["pseudo.pseudo_total_fire_resistance"] = fireRes;
            if (coldRes > 0) item.PseudoMods["pseudo.pseudo_total_cold_resistance"] = coldRes;
            if (lightRes > 0) item.PseudoMods["pseudo.pseudo_total_lightning_resistance"] = lightRes;
            if (chaosRes > 0) item.PseudoMods["pseudo.pseudo_total_chaos_resistance"] = chaosRes;
            if (totalEleRes > 0) item.PseudoMods["pseudo.pseudo_total_elemental_resistance"] = totalEleRes;
            if (totalRes > 0) item.PseudoMods["pseudo.pseudo_total_resistance"] = totalRes;
            if (totalLife > 0) item.PseudoMods["pseudo.pseudo_total_life"] = totalLife;
            if (totalAttrs > 0) item.PseudoMods["pseudo.pseudo_total_attributes"] = totalAttrs;
            if (flatEs > 0) item.PseudoMods["pseudo.pseudo_total_energy_shield"] = flatEs;
        }

        public static Dictionary<string, object> BuildTrade2Query(ParsedItem item, List<Dictionary<string, object>> modOverrides)
        {
            Dictionary<string, object> query = new Dictionary<string, object>();
            Dictionary<string, object> status = new Dictionary<string, object>();
            status["option"] = "online";
            query["status"] = status;

            if (item.Rarity == "Unique" && !string.IsNullOrEmpty(item.NameEn))
            {
                query["name"] = item.NameEn;
            }
            if (!string.IsNullOrEmpty(item.BaseTypeEn))
            {
                query["type"] = item.BaseTypeEn;
            }

            Dictionary<string, object> filters = new Dictionary<string, object>();
            Dictionary<string, object> typeFilters = new Dictionary<string, object>();
            Dictionary<string, object> tfInner = new Dictionary<string, object>();
            if (!string.IsNullOrEmpty(item.Rarity) && item.Rarity != "Currency" && item.Rarity != "Gem")
            {
                Dictionary<string, object> rObj = new Dictionary<string, object>();
                rObj["option"] = item.Rarity == "Unique" ? "unique" : "nonunique";
                tfInner["rarity"] = rObj;
            }
            if (item.ItemLevel >= 75 && item.Rarity != "Unique" && item.Rarity != "Currency" && item.Rarity != "Gem")
            {
                Dictionary<string, object> ilvl = new Dictionary<string, object>();
                ilvl["min"] = item.ItemLevel;
                tfInner["ilvl"] = ilvl;
            }
            if (tfInner.Count > 0)
            {
                typeFilters["filters"] = tfInner;
                filters["type_filters"] = typeFilters;
            }

            // Equipment filters (DPS / Defences)
            Dictionary<string, object> eqInner = new Dictionary<string, object>();
            if (item.TotalDps > 0)
            {
                Dictionary<string, object> dps = new Dictionary<string, object>();
                dps["min"] = Math.Floor(item.TotalDps * 0.9);
                eqInner["dps"] = dps;
            }
            if (item.Armour > 0)
            {
                Dictionary<string, object> ar = new Dictionary<string, object>();
                ar["min"] = (int)Math.Floor(item.Armour * 0.9);
                eqInner["ar"] = ar;
            }
            if (item.Evasion > 0)
            {
                Dictionary<string, object> ev = new Dictionary<string, object>();
                ev["min"] = (int)Math.Floor(item.Evasion * 0.9);
                eqInner["ev"] = ev;
            }
            if (item.EnergyShield > 0)
            {
                Dictionary<string, object> es = new Dictionary<string, object>();
                es["min"] = (int)Math.Floor(item.EnergyShield * 0.9);
                eqInner["es"] = es;
            }
            if (eqInner.Count > 0)
            {
                Dictionary<string, object> eqWrap = new Dictionary<string, object>();
                eqWrap["filters"] = eqInner;
                filters["equipment_filters"] = eqWrap;
            }

            // Misc filters (corrupted, gem_level, quality)
            Dictionary<string, object> miscInner = new Dictionary<string, object>();
            if (item.GemLevel > 0)
            {
                Dictionary<string, object> gl = new Dictionary<string, object>();
                gl["min"] = item.GemLevel;
                miscInner["gem_level"] = gl;
            }
            if (item.Corrupted)
            {
                Dictionary<string, object> corr = new Dictionary<string, object>();
                corr["option"] = "true";
                miscInner["corrupted"] = corr;
            }
            if (item.WaystoneTier > 0)
            {
                Dictionary<string, object> mapInner = new Dictionary<string, object>();
                Dictionary<string, object> wt = new Dictionary<string, object>();
                wt["min"] = item.WaystoneTier;
                mapInner["map_tier"] = wt;
                Dictionary<string, object> mapWrap = new Dictionary<string, object>();
                mapWrap["filters"] = mapInner;
                filters["map_filters"] = mapWrap;
            }
            if (miscInner.Count > 0)
            {
                Dictionary<string, object> miscWrap = new Dictionary<string, object>();
                miscWrap["filters"] = miscInner;
                filters["misc_filters"] = miscWrap;
            }
            query["filters"] = filters;

            // Stats group
            List<Dictionary<string, object>> statFilters = new List<Dictionary<string, object>>();
            if (modOverrides != null)
            {
                for (int i = 0; i < modOverrides.Count; i++)
                {
                    Dictionary<string, object> ov = modOverrides[i];
                    if (ov == null) continue;
                    string id = ov.ContainsKey("id") && ov["id"] != null ? ov["id"].ToString() : "";
                    if (string.IsNullOrEmpty(id)) continue;
                    bool enabled = !ov.ContainsKey("enabled") || Convert.ToBoolean(ov["enabled"]);
                    if (!enabled) continue;
                    Dictionary<string, object> f = new Dictionary<string, object>();
                    f["id"] = id;
                    f["disabled"] = false;
                    Dictionary<string, object> valObj = new Dictionary<string, object>();
                    if (ov.ContainsKey("min") && ov["min"] != null && ov["min"].ToString() != "")
                    {
                        valObj["min"] = Convert.ToDouble(ov["min"], CultureInfo.InvariantCulture);
                    }
                    if (ov.ContainsKey("max") && ov["max"] != null && ov["max"].ToString() != "")
                    {
                        valObj["max"] = Convert.ToDouble(ov["max"], CultureInfo.InvariantCulture);
                    }
                    if (valObj.Count > 0) f["value"] = valObj;
                    statFilters.Add(f);
                }
            }
            else if (item.Rarity == "Rare" || item.Rarity == "Magic")
            {
                for (int i = 0; i < item.Mods.Count; i++)
                {
                    ParsedMod m = item.Mods[i];
                    if (!m.Selected || string.IsNullOrEmpty(m.TradeStatId)) continue;
                    Dictionary<string, object> f = new Dictionary<string, object>();
                    f["id"] = m.TradeStatId;
                    f["disabled"] = false;
                    if (m.PrimaryValue > 0)
                    {
                        Dictionary<string, object> v = new Dictionary<string, object>();
                        v["min"] = Math.Floor(m.PrimaryValue * 0.85);
                        f["value"] = v;
                    }
                    statFilters.Add(f);
                }
            }

            Dictionary<string, object> statGroup = new Dictionary<string, object>();
            statGroup["type"] = "and";
            statGroup["filters"] = statFilters;
            query["stats"] = new object[] { statGroup };

            Dictionary<string, object> sort = new Dictionary<string, object>();
            sort["price"] = "asc";

            Dictionary<string, object> root = new Dictionary<string, object>();
            root["query"] = query;
            root["sort"] = sort;
            return root;
        }

        public static string BuildTrade2QueryJson(ParsedItem item, List<Dictionary<string, object>> modOverrides)
        {
            JavaScriptSerializer ser = new JavaScriptSerializer();
            return ser.Serialize(BuildTrade2Query(item, modOverrides));
        }

        public static string SanitizeClipboardSample(string raw)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            // Strip any personal notes, account handles, or whisper lines
            string s = Regex.Replace(raw, @"(?m)^(?:Note:|备注:|備註:|@From|@To|@来自|@來自).*$", "[REDACTED]");
            return s.Trim();
        }

        private static string DetectLanguage(string header)
        {
            if (header.IndexOf("物品类别", StringComparison.Ordinal) >= 0 || header.IndexOf("稀 有 度", StringComparison.Ordinal) >= 0) return "zh_cn";
            if (header.IndexOf("物品種類", StringComparison.Ordinal) >= 0) return "zh_tw";
            if (header.IndexOf("Item Class", StringComparison.OrdinalIgnoreCase) >= 0) return "en";
            // Fallback CJK simplified vs traditional check
            if (header.IndexOf("稀有度", StringComparison.Ordinal) >= 0)
            {
                if (header.IndexOf("傳奇", StringComparison.Ordinal) >= 0 || header.IndexOf("通貨", StringComparison.Ordinal) >= 0 || header.IndexOf("寶石", StringComparison.Ordinal) >= 0)
                {
                    return "zh_tw";
                }
                return "zh_cn";
            }
            return "en";
        }

        private static string NormalizeRarity(string raw)
        {
            string s = (raw ?? "").Trim();
            if (IsAnyOf(s, "Normal", "普通")) return "Normal";
            if (IsAnyOf(s, "Magic", "魔法")) return "Magic";
            if (IsAnyOf(s, "Rare", "稀有")) return "Rare";
            if (IsAnyOf(s, "Unique", "传奇", "傳奇", "暗金")) return "Unique";
            if (IsAnyOf(s, "Currency", "通货", "通貨")) return "Currency";
            if (IsAnyOf(s, "Gem", "宝石", "寶石")) return "Gem";
            return s;
        }

        private static bool IsGemClass(string clsEn)
        {
            if (string.IsNullOrEmpty(clsEn)) return false;
            return clsEn.IndexOf("Gem", StringComparison.OrdinalIgnoreCase) >= 0;
        }

        private static bool LooksLikeFlavourText(List<string> lines)
        {
            // Flavour text usually has no digits, no "(implicit)/(rune)", no `{` advanced headers, and no +/- mod markers
            for (int i = 0; i < lines.Count; i++)
            {
                string ln = lines[i];
                if (ln.StartsWith("{")) return false;
                if (Regex.IsMatch(ln, @"\d")) return false;
                if (ln.IndexOf("(implicit)", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    ln.IndexOf("(enchant)", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    ln.IndexOf("(rune)", StringComparison.OrdinalIgnoreCase) >= 0) return false;
            }
            // If every single line has no numbers, check if any looks like a real boolean modifier
            string joined = string.Join(" ", lines.ToArray()).ToLowerInvariant();
            if (joined.Contains("cannot ") || joined.Contains("immune ") || joined.Contains("always ") ||
                joined.Contains("无法") || joined.Contains("免疫") || joined.Contains("總是") || joined.Contains("無法"))
            {
                return false;
            }
            return true;
        }

        private static List<string> NonEmptyLines(string text)
        {
            List<string> res = new List<string>();
            string[] arr = text.Split('\n');
            for (int i = 0; i < arr.Length; i++)
            {
                string t = arr[i].Trim();
                if (t.Length > 0) res.Add(t);
            }
            return res;
        }

        private static bool TryExtractKv(string line, string[] keys, out string value)
        {
            value = "";
            for (int i = 0; i < keys.Length; i++)
            {
                string k = keys[i];
                if (line.StartsWith(k, StringComparison.OrdinalIgnoreCase))
                {
                    string rest = line.Substring(k.Length).TrimStart();
                    if (rest.StartsWith(":") || rest.StartsWith("："))
                    {
                        value = rest.Substring(1).Trim();
                        return true;
                    }
                }
            }
            return false;
        }

        private static bool IsAnyOf(string s, params string[] opts)
        {
            for (int i = 0; i < opts.Length; i++)
            {
                if (string.Equals(s, opts[i], StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static int ParseFirstInt(string s)
        {
            Match m = ReFirstNum.Match(s ?? "");
            if (!m.Success) return 0;
            double d;
            if (double.TryParse(m.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out d)) return (int)Math.Round(d);
            return 0;
        }

        private static int ParseIntClean(string s)
        {
            int n;
            return int.TryParse((s ?? "").Replace(",", ""), out n) ? n : 0;
        }

        private static double ParseFirstDouble(string s)
        {
            Match m = ReFirstNum.Match(s ?? "");
            if (!m.Success) return 0;
            return ParseDouble(m.Groups[1].Value);
        }

        private static double ParseDouble(string s)
        {
            double d;
            return double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out d) ? d : 0;
        }

        private static void ParseMinMax(string s, out double minV, out double maxV)
        {
            minV = 0;
            maxV = 0;
            Match m = ReDmgPair.Match(s ?? "");
            if (m.Success)
            {
                minV = ParseDouble(m.Groups[1].Value);
                maxV = ParseDouble(m.Groups[2].Value);
            }
        }
    }
}
