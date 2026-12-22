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
        public readonly List<Dictionary<string,object>> DangerHits=new List<Dictionary<string,object>>();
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
        public string StatIdBase;          // trade stat id without |option
        public string OptionValue;         // option value after `|` (e.g. 38535) for POE2 trade2 option stats
        public bool InvertValue;           // reduced / less / negative valued stat
        public List<string> VariantTemplates = new List<string>();
        public string ValueLabel;          // 价值标签: 核心加价 / 高阶T1 / 一般 / 低价值
        public double ValueScore;          // 0..100 词缀价值分
        public string DisplayTextCn;       // 官方简中展示文本（词典 zh_cn 模板填值，剥离双语英文括号）
        public bool MinLocked;             // 传奇超上限/核心高 Roll 词缀：默认 Min 锁死为实际 value（禁止 ×0.85）
        public bool SuperRoll;             // value 超出 (roll_min~roll_max) 区间（腐化/变异可超上限）
        public string DefaultMinText;      // 前端 Min 输入框默认值

        public Dictionary<string, object> ToDto()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["raw_text"] = RawText ?? "";
            d["clean_text"] = CleanText ?? "";
            d["display_text"] = string.IsNullOrEmpty(DisplayTextCn) ? (CleanText ?? "") : DisplayTextCn;
            d["category"] = Category ?? "explicit";
            d["trade_stat_id"] = TradeStatId ?? "";
            d["en_template"] = EnTemplate ?? "";
            d["is_discrete"]=ItemParser.IsDiscrete(this);
            d["threshold_kind"]=ItemParser.ThresholdKind(this);
            d["values"] = Values ?? new List<double>();
            d["primary_value"] = PrimaryValue;
            d["tier"] = Tier;
            d["modifier_name"] = ModifierName ?? "";
            d["affix_kind"] = AffixKind ?? "";
            string kind=(AffixKind??"").ToLowerInvariant(), cat=(Category??"explicit").ToLowerInvariant();
            d["type_badge"]=cat=="implicit"?"隐":cat=="fractured"?"裂":cat=="desecrated"?"渎":cat=="rune"?"符":cat=="enchant"?"涂":cat=="crafted"?"工":kind=="prefix"?"前":kind=="suffix"?"后":"显";
            d["roll_min"] = RollMin;
            d["roll_max"] = RollMax;
            d["selected"] = Selected;
            d["stat_id_base"] = StatIdBase ?? "";
            d["option_value"] = OptionValue ?? "";
            d["invert_value"] = InvertValue;
            d["variant_templates"] = VariantTemplates;
            d["value_label"] = ValueLabel ?? "";
            d["value_score"] = Math.Round(ValueScore, 1);
            d["min_locked"] = MinLocked;
            d["super_roll"] = SuperRoll;
            d["default_min"] = DefaultMinText ?? "";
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

        public int RequiredDex, RequiredInt, RequiredLevel, LimitedTo;
        public int ItemLevel;
        public int AreaLevel;
        public int WaystoneTier;
        public string RadiusText="";
        public int Quality;
        public int StackSize;
        public int StackMax;
        public int GemLevel;
        public int RuneSockets;
        public bool Unidentified;
        public bool Corrupted;
        public bool TwiceCorrupted;
        public bool Mirrored;
        public bool IsSplit;
        public bool IsBreachOrKalandraRing;
        public bool IsTablet;
        public bool Fractured;
        public bool Desecrated;
        public bool Sanctified;
        public bool HasCraftedMod;
        public int Spirit;
        public int CharmSlots;
        public int GemSockets;
        public string NameEnHint;       // English name from trailing bilingual bracket `(Pale Sovereign's Demand)`
        public string BaseEnHint;       // English base type from trailing bilingual bracket `(Diamond)`
        public double QualityDps20;     // Total DPS normalised to 20% quality（仅物理伤害折算）
        public double PhysDps20;        // 物理 DPS（20% 品质折算）
        public double EleDps20;         // 元素 DPS（品质不折算）
        public int Armour20;
        public int Evasion20;
        public int EnergyShield20;
        public int PrefixCount;
        public int SuffixCount;
        public int OpenPrefixes;
        public int OpenSuffixes;
        public bool AffixKindsKnown;
        public double EquipmentScore;   // overall grade score 0..100 (mod weight evaluator)
        public string EquipmentGrade;   // S / A / B / C
        public string EquipmentAdvice;  // 留 / 卖 / 工艺建议
        public double WaystoneDangerScore;            // 0..100 引路石危险度（红 +40 / 黄 +15 / 绿 -10）
        public string WaystoneDangerLevel;            // red / yellow / green / none
        public List<string> WaystoneWarnings = new List<string>();   // 命中的危险词缀标签
        public List<WaystoneRuleEvaluator.MatchedRule> WaystoneMatchedRules = new List<WaystoneRuleEvaluator.MatchedRule>(); // P0-8 结构化命中规则
        public string WaystoneDangerAdvice;           // 处理建议
        public Dictionary<string, double> WaystoneSummary = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase); // 数量/稀有度/掉率/怪群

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
        public readonly Dictionary<string,double> PseudoWithRunes=new Dictionary<string,double>();
        public readonly Dictionary<string,double> SpiritBySource=new Dictionary<string,double>{{"implicit",0},{"explicit",0},{"fractured",0},{"desecrated",0},{"crafted",0}};
        public double TotalSpirit=0;
        public List<string> SocketedRunes;

        public ParsedItem()
        {
            Mods = new List<ParsedMod>();
            PseudoMods = new Dictionary<string, double>(StringComparer.OrdinalIgnoreCase);
            SocketedRunes = new List<string>();
        }

        public Dictionary<string, object> ToDto(){return ToDto(null);}
        public Dictionary<string, object> ToDto(TradeSearchOptions opts)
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
            d["required_dex"]=RequiredDex;
            d["required_int"]=RequiredInt;
            d["required_level"]=RequiredLevel;
            d["limited_to"]=LimitedTo;
            d["pricing_profile"]=SpecialPricing.Describe(this);
            d["area_level"] = AreaLevel;
            d["waystone_tier"] = WaystoneTier;
            d["quality"] = Quality;
            d["stack_size"] = StackSize;
            d["stack_max"] = StackMax;
            d["gem_level"] = GemLevel;
            d["rune_sockets"] = RuneSockets;
            d["unidentified"] = Unidentified;
            d["corrupted"] = Corrupted;
            d["twice_corrupted"] = TwiceCorrupted;
            d["mirrored"] = Mirrored;
            d["is_tablet"] = IsTablet;
            d["is_breach_or_kalandra_ring"] = IsBreachOrKalandraRing;
            d["fractured"] = Fractured;
            d["desecrated"] = Desecrated;
            d["sanctified"] = Sanctified;
            d["is_split"] = IsSplit;
            d["has_crafted"] = HasCraftedMod;
            d["spirit"] = Spirit;
            d["charm_slots"] = CharmSlots;
            d["gem_sockets"] = GemSockets;
            d["name_en_hint"] = NameEnHint ?? "";
            d["base_en_hint"] = BaseEnHint ?? "";
            d["quality_dps_20q"] = Math.Round(QualityDps20, 1);
            d["phys_dps_20q"]=Math.Round(PhysDps20,2);d["ele_dps_20q"]=Math.Round(EleDps20,2);d["aps_20q"]=AttacksPerSecond;d["crit_20q"]=CritChance;
            d["armour_20q"] = Armour20;
            d["evasion_20q"] = Evasion20;
            d["energy_shield_20q"] = EnergyShield20;
            d["prefix_count"] = PrefixCount;
            d["suffix_count"] = SuffixCount;
            d["open_prefixes"] = OpenPrefixes;
            d["open_suffixes"] = OpenSuffixes;
            d["affix_kinds_known"] = AffixKindsKnown;
            d["equipment_score"] = Math.Round(EquipmentScore, 1);
            d["equipment_grade"] = EquipmentGrade ?? "";
            d["equipment_advice"] = EquipmentAdvice ?? "";
            d["waystone_danger_score"] = Math.Round(WaystoneDangerScore, 1);
            d["waystone_danger_level"] = WaystoneDangerLevel ?? "";
            d["waystone_warnings"] = WaystoneWarnings ?? new List<string>();
            List<Dictionary<string, object>> wmrDtos = new List<Dictionary<string, object>>();
            if (WaystoneMatchedRules != null)
            {
                for (int wi = 0; wi < WaystoneMatchedRules.Count; wi++)
                {
                    if (WaystoneMatchedRules[wi] != null) wmrDtos.Add(WaystoneMatchedRules[wi].ToDto());
                }
            }
            d["waystone_matched_rules"] = wmrDtos;
            d["waystone_danger_advice"] = WaystoneDangerAdvice ?? "";
            d["waystone_summary"] = WaystoneSummary ?? new Dictionary<string, double>();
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
            // P0-4：Rarity == "Unique" 默认 pseudo.selected = false；稀/魔装被有效伪词缀覆盖的显性基础抗性/生命/护盾/属性词缀在默认 DTO 中同步 selected = false，
            // 这样用户点击任一状态胶囊触发 requery_trade（collectModOverrides 携带当前勾选态）时，伪词缀不会全丢、显性词缀也不会全部复活锁死。
            bool isRareOrMagic = Rarity == "Rare" || Rarity == "Magic";
            bool usePseudoByDefault = isRareOrMagic && (opts==null||opts.UsePseudo);
            HashSet<string> activePseudo = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (usePseudoByDefault && PseudoMods != null)
            {
                foreach (KeyValuePair<string, double> pk in PseudoMods)
                {
                    if (pk.Value > 0 && ItemParser.PreferredForSearch(pk.Key,opts==null?"elemental":opts.ResistMode)) activePseudo.Add(pk.Key);
                }
            }
            for (int i = 0; i < Mods.Count; i++)
            {
                ParsedMod pm = Mods[i];
                Dictionary<string, object> md = pm.ToDto();
                if (activePseudo.Count > 0 && ItemParser.IsModCoveredByPseudo(pm, activePseudo)) md["selected"] = false;
                md["danger_hits"]=pm.DangerHits;modDtos.Add(md);
            }
            d["mods"] = modDtos;
            // P0-6：pseudo_mods 改为结构化数组（trade_stat_id / clean_text / primary_value / selected），前端才能渲染复选框与 Min 输入框
            var pseudoRows=BuildPseudoModsDto(PseudoMods,usePseudoByDefault);foreach(var pr in pseudoRows)pr["selected"]=activePseudo.Contains((string)pr["trade_stat_id"]);d["pseudo_mods"]=pseudoRows;
            d["pseudo_with_runes"] = BuildPseudoModsDto(PseudoWithRunes,false);
            double socketSpirit=0;foreach(var sm in Mods)if(sm.Category=="rune"&&ItemParser.IsFlatSpirit(sm))socketSpirit+=sm.InvertValue?-Math.Abs(sm.PrimaryValue):sm.PrimaryValue;
            d["total_spirit"] = TotalSpirit; d["spirit_by_source"] = SpiritBySource;d["total_spirit_with_runes"]=TotalSpirit+socketSpirit;
            d["socketed_runes"] = SocketedRunes;
            return d;
        }

        /// <summary>伪词缀的纯简中展示名。</summary>
        public static string PseudoCleanText(string pseudoId)
        {
            switch ((pseudoId ?? "").ToLowerInvariant())
            {
                case "pseudo.pseudo_total_elemental_resistance": return "总元素抗性";
                case "pseudo.pseudo_total_resistance": return "总抗性";
                case "pseudo.pseudo_total_chaos_resistance": return "总混沌抗性";
                case "pseudo.pseudo_total_fire_resistance": return "总火焰抗性";
                case "pseudo.pseudo_total_cold_resistance": return "总冰霜抗性";
                case "pseudo.pseudo_total_lightning_resistance": return "总闪电抗性";
                case "pseudo.pseudo_total_life": return "总最大生命";
                case "pseudo.pseudo_total_energy_shield": return "总最大护盾";
                case "pseudo.pseudo_total_attributes": return "总属性";
                default: return pseudoId ?? "";
            }
        }

        /// <summary>仅高汇总伪词缀默认预选（避免与单条抗性/生命/护盾/属性显性词缀重复 AND 锁死）。</summary>
        public static bool IsPreferredPseudo(string pseudoId)
        {
            string id = (pseudoId ?? "").ToLowerInvariant();
            return id == "pseudo.pseudo_total_elemental_resistance"
                || id == "pseudo.pseudo_total_life"
                || id == "pseudo.pseudo_total_energy_shield"
                || id == "pseudo.pseudo_total_attributes"
                || id == "pseudo.pseudo_total_chaos_resistance";
        }

        public static List<Dictionary<string, object>> BuildPseudoModsDto(Dictionary<string, double> pseudoMods)
        {
            return BuildPseudoModsDto(pseudoMods, true);
        }

        /// <summary>P0-4：allowSelect=false（例如 Unique）时所有 pseudo.selected 强制 false。</summary>
        public static List<Dictionary<string, object>> BuildPseudoModsDto(Dictionary<string, double> pseudoMods, bool allowSelect)
        {
            List<Dictionary<string, object>> list = new List<Dictionary<string, object>>();
            if (pseudoMods == null) return list;
            string[] order = new string[]
            {
                "pseudo.pseudo_total_elemental_resistance", "pseudo.pseudo_total_life",
                "pseudo.pseudo_total_energy_shield", "pseudo.pseudo_total_attributes",
                "pseudo.pseudo_total_chaos_resistance", "pseudo.pseudo_total_resistance",
                "pseudo.pseudo_total_fire_resistance", "pseudo.pseudo_total_cold_resistance",
                "pseudo.pseudo_total_lightning_resistance"
            };
            HashSet<string> emitted = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < order.Length; i++)
            {
                double v;
                if (!pseudoMods.TryGetValue(order[i], out v) || v <= 0) continue;
                list.Add(MakePseudoDto(order[i], v, allowSelect));
                emitted.Add(order[i]);
            }
            foreach (KeyValuePair<string, double> kv in pseudoMods)
            {
                if (emitted.Contains(kv.Key) || kv.Value <= 0) continue;
                list.Add(MakePseudoDto(kv.Key, kv.Value, allowSelect));
            }
            return list;
        }

        private static Dictionary<string, object> MakePseudoDto(string id, double value, bool allowSelect)
        {
            Dictionary<string, object> pd = new Dictionary<string, object>();
            pd["trade_stat_id"] = id;
            pd["clean_text"] = PseudoCleanText(id);
            pd["primary_value"] = Math.Round(value, 1);
            pd["selected"] = allowSelect && IsPreferredPseudo(id);
            return pd;
        }
    }

    internal sealed class TradeSearchOptions
    {
        public string QualityMode="q20", ResistMode="elemental", CurrencyMode="equivalent", IndexedWindow="all";
        public int GemLevelCap;
        public bool IncludeRunes;
        public bool HideSuspects=false, MatchSpeedCrit=false;
        public string StatusOption = "securable"; // securable(即刻交易) | available(即刻+在线) | onlineleague(仅在线) | online | any（兼容旧配置）
        public bool UseCategory = true;           // 黄/蓝装按大类查询
        public bool LockBaseType = false;         // 高价值底材一键锁定开关
        public bool LockItemLevel = false;        // 默认不锁 ilvl
        public bool UseEquipmentFilters = true;   // 武器 DPS / 护甲三防
        public bool UsePseudo = true;             // 自动聚合伪词缀并优先预选
        public bool IncludeLowValueMods = false;  // 低价值垃圾词缀默认不勾
        public double ValueFactor = 1.0;          // 数值下限系数（默认 100% 原值；仅用户主动拖动比例滑块才下调）
        public bool SearchStatRange = false;      // EE2 searchStatRange：词缀带 (min-max) 档位范围时提交 {min:RollMin, max:RollMax} 做同档比价
        // P0-7：悬浮窗顶部 4 个筛选控件（由 Program.ParseOptsFromMessage 透传）
        public int MinItemLevel = 0;              // ≥物等（0 = 不启用）
        public int MinQuality = 0;                // ≥品质（0 = 不启用）
        public int MinRuneSockets = 0;            // ≥插槽（0 = 不启用）
        public string CorruptedFilter = "auto";    // P0-5：auto（未手动选择→按物品自身状态）| any（显式不限→绝不发 corrupted）| yes → "true" | no → "false"
        public bool ExcludeCraftedSplit = true;    // 顶栏「未破裂/未分裂」开关：排除带工艺词缀/破裂标记的同类物品
        public bool RelaxedNoDerivedFilters = false; // 自动放宽阶段 2：连品质>20% 等隐式派生筛选也一并关闭（仅内部放宽使用）
    }

    internal static class ItemParser
    {
        private static readonly Regex ReAdvTier = new Regex(
            @"(?:\(Tier:\s*(\d+)\)|\(阶位[:：]\s*(\d+)\)|\(階級[:：]\s*(\d+)\)|\(阶级[:：]\s*(\d+)\))",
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
            List<string> nameHints = new List<string>();
            for (int i = 0; i < headerLines.Count; i++)
            {
                string ln = headerLines[i];
                string itemClass;
                if (TryExtractKv(ln, new string[] { "Item Class", "物品类别", "物品種類" }, out itemClass))
                {
                    item.ItemClassRaw = TrilingualDict.StripToolboxAnnotations(itemClass);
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
                string mainHint, engHint;
                if (TrilingualDict.TryExtractTrailingBilingual(ln, out mainHint, out engHint))
                {
                    nameHints.Add(engHint);
                }
                else
                {
                    nameHints.Add("");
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
            if (nameHints.Count >= 2)
            {
                item.NameEnHint = nameHints[0];
                item.BaseEnHint = nameHints[nameLines.Count - 1];
            }
            else if (nameHints.Count == 1)
            {
                item.BaseEnHint = nameHints[0];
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

                // 状态标记行（已腐化/被腐化/已复制/被双瓦/…）：逐行识别，支持同一段落里出现多行标记
                // （例如「已复制 + 被腐化」「被双瓦」）；旧实现只在段落恰好只有 1 行时识别，多标记段落会整段漏判。
                List<string> remainingLines = new List<string>();
                for (int i = 0; i < lines.Count; i++)
                {
                    if (!TryConsumeItemFlag(lines[i], item)) remainingLines.Add(lines[i]);
                }
                if (remainingLines.Count == 0) continue;
                lines = remainingLines;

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
                    // 双语/汉化补丁剪贴板可能带部位前缀：`弓: 物品等级 81` / `Bow: Item Level 81`
                    int prefixedIlvl;
                    if (TryExtractPrefixedItemLevel(ln, out prefixedIlvl))
                    {
                        item.ItemLevel = prefixedIlvl;
                        isPropSec = true;
                        continue;
                    }
                    if (isReqSec) {
                        if (TryExtractKv(ln,new[]{"Dex","Dexterity","敏捷"},out val)) item.RequiredDex=ParseFirstInt(val);
                        if (TryExtractKv(ln,new[]{"Int","Intelligence","智慧","智力"},out val)) item.RequiredInt=ParseFirstInt(val);
                        if (TryExtractKv(ln,new[]{"Level","等级","等級"},out val)) item.RequiredLevel=ParseFirstInt(val);
                        continue;
                    }
                    if (TryExtractKv(ln,new[]{"Limited to","仅限","限用","限量","僅限"},out val)) {
                        item.LimitedTo=ParseFirstInt(val);isPropSec=true;continue;
                    }
                    if (TryExtractKv(ln,new string[]{"Radius","半径","半徑"},out val)){item.RadiusText=val.Trim();isPropSec=true;continue;}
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
                    // P0-8：Section-1 引路石收益属性（掉率 / 数量 / 稀有度 / 怪群）汇总进 waystone_summary
                    double wsVal;
                    string wsKey;
                    if (TryExtractWaystoneStat(ln, out wsVal, out wsKey))
                    {
                        // P0-8：同一 key 可能来自属性区多行或显性词缀行，必须累加而非覆盖
                        double wsPrev;
                        if (item.WaystoneSummary.TryGetValue(wsKey, out wsPrev)) item.WaystoneSummary[wsKey] = wsPrev + wsVal;
                        else item.WaystoneSummary[wsKey] = wsVal;
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractQuality(ln, out val))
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
                    // P0-17：Requirements: 区块内的 Level: 72 绝不覆盖技能宝石等级
                    if (!isReqSec && TryExtractKv(ln, new string[] { "Level", "等级", "等級" }, out val) && (item.Rarity == "Gem" || IsGemClass(item.ItemClassEn)))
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
                        // P0-17：宝石的 Sockets 写入 GemSockets，绝不写进符文孔 RuneSockets
                        if (item.Rarity == "Gem" || IsGemClass(item.ItemClassEn))
                        {
                            if (cnt == 0) cnt = ParseFirstInt(val);
                            item.GemSockets = cnt;
                        }
                        else
                        {
                            item.RuneSockets = cnt;
                        }
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Gem Sockets", "Gem Socket", "技能宝石孔", "技能寶石孔", "宝石孔", "寶石孔" }, out val))
                    {
                        int gcnt = 0;
                        for (int k = 0; k < val.Length; k++)
                        {
                            if (val[k] == 'S' || val[k] == 'R' || val[k] == 'G' || val[k] == 'B' || val[k] == 'W' || val[k] == 'A') gcnt++;
                        }
                        if (gcnt == 0) gcnt = ParseFirstInt(val);
                        item.GemSockets = gcnt;
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Spirit", "精魂", "精魂值" }, out val))
                    {
                        item.Spirit = ParseFirstInt(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Charm Slots", "Charm Slot", "咒符栏", "咒符欄" }, out val))
                    {
                        item.CharmSlots = ParseFirstInt(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Physical Damage", "物理伤害", "物理傷害" }, out val))
                    {
                        ParseMinMax(val, out item.PhysMin, out item.PhysMax);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] {
                        "Elemental Damage", "元素伤害", "元素傷害",
                        "Fire Damage", "火焰伤害", "火焰傷害",
                        "Cold Damage", "冰霜伤害", "冰霜傷害", "冰冷伤害", "冰冷傷害",
                        "Lightning Damage", "闪电伤害", "閃電傷害"
                    }, out val))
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
                    if (TryExtractKv(ln, new string[] { "Critical Hit Chance", "Critical Strike Chance", "暴击几率", "暴击率", "暴擊率", "暴擊機率" }, out val))
                    {
                        item.CritChance = ParseFirstDouble(val);
                        isPropSec = true;
                        continue;
                    }
                    if (TryExtractKv(ln, new string[] { "Armour", "护甲值", "护甲", "護甲值", "護甲" }, out val))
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
                    if (TryExtractKv(ln, new string[] { "Block chance", "Chance to Block", "格挡几率", "格挡率", "格擋率", "格擋機率" }, out val))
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
                if (LooksLikeFlavourText(lines) && !SpecialPricing.HasDictionaryMod(lines,item,dict)) continue;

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

            // 同步由词缀类别隐含的物品状态标记（破裂 / 亵渎 / 圣化）
            for (int i = 0; i < item.Mods.Count; i++)
            {
                string mc = item.Mods[i].Category ?? "";
                if (mc == "fractured") item.Fractured = true;
                else if (mc == "desecrated") item.Desecrated = true;
                else if (mc == "sanctified") item.Sanctified = true;
                else if (mc == "crafted") item.HasCraftedMod = true;
            }

            // Detect special item flags
            string btLower = (item.BaseTypeEn ?? "").ToLowerInvariant();
            string clsLower = (item.ItemClassEn ?? "").ToLowerInvariant();
            item.IsTablet = clsLower.IndexOf("tablet", StringComparison.OrdinalIgnoreCase) >= 0 ||
                            btLower.IndexOf("tablet", StringComparison.OrdinalIgnoreCase) >= 0;
            item.IsBreachOrKalandraRing = btLower.IndexOf("breach ring", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                          btLower.IndexOf("kalandra", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                          (item.NameEn ?? "").IndexOf("Kalandra", StringComparison.OrdinalIgnoreCase) >= 0;

            // Compute 20% full-quality normalised DPS / defences
            // 参考 Exiled Exchange 2（propAt20Quality）：trade2 的 dps/ar/ev/es 过滤器只对「可改造装备」按 20% 品质折算；
            // 腐化 / 镜像 / 圣化装备无法再上品质，接口按实际品质计算 —— 此时绝不能再按 20% 品质放大，
            // 否则一件 10% 品质的腐化武器会以 120/110 倍的 DPS 下限查询，把自己的挂单也排除掉（查不到）。
            bool qualityModifiable = !item.Corrupted && !item.Mirrored && !item.Sanctified;
            double q20Factor = (qualityModifiable && item.Quality < 20) ? (100.0 + 20.0) / (100.0 + Math.Max(0, item.Quality)) : 1.0;
            if (item.PhysDps > 0 || item.EleDps > 0 || item.ChaosDps > 0)
            {
                item.PhysDps20 = item.PhysDps * q20Factor;
                item.EleDps20 = item.EleDps;
                item.QualityDps20 = item.PhysDps20 + item.EleDps20 + item.ChaosDps;
            }
            if (item.Armour > 0) item.Armour20 = (int)Math.Round(item.Armour * q20Factor);
            if (item.Evasion > 0) item.Evasion20 = (int)Math.Round(item.Evasion * q20Factor);
            if (item.EnergyShield > 0) item.EnergyShield20 = (int)Math.Round(item.EnergyShield * q20Factor);

            // Count prefixes / suffixes (only known when Ctrl+Alt+C advanced headers were present)
            int pc = 0, sc = 0;
            bool kindsKnown = false;
            for (int i = 0; i < item.Mods.Count; i++)
            {
                ParsedMod pm2 = item.Mods[i];
                if (pm2.Category != "explicit" && pm2.Category != "fractured" && pm2.Category != "desecrated" && pm2.Category != "sanctified") continue;
                if (pm2.AffixKind == "prefix") { pc++; kindsKnown = true; }
                else if (pm2.AffixKind == "suffix") { sc++; kindsKnown = true; }
            }
            item.PrefixCount = pc;
            item.SuffixCount = sc;
            item.AffixKindsKnown = kindsKnown;
            if (kindsKnown)
            {
                item.OpenPrefixes = Math.Max(0, 3 - pc);
                item.OpenSuffixes = Math.Max(0, 3 - sc);
            }

            // Compute Pseudo Mods (Total Elemental Res, Total Res, Total Max Life, Total Attributes, Total ES)
            ComputePseudoMods(item);

            // 模块 4.3 智能价值评估（Tier/Roll/核心词缀/空前后缀 → 标签与 S/A/B/C 评级）
            try
            {
                ModWeightEvaluator.GetDefault().EvaluateItem(item);
            }
            catch (Exception)
            {
                item.EquipmentScore = 50;
                item.EquipmentGrade = "C";
                item.EquipmentAdvice = "";
            }
            // 模块 4.1 引路石/石板危险词缀预警
            try
            {
                WaystoneRuleEvaluator.GetDefault().EvaluateItem(item);
            }
            catch (Exception)
            {
            }

            // 传奇词缀自动勾选 + 超上限/核心高 Roll 锁死 Min（价值评估之后复算，符文词缀恒不勾选）
            try
            {
                ApplyUniqueAutoSelection(item);
                SpecialPricing.Apply(item);
            }
            catch (Exception)
            {
            }

            return item;
        }

        private static BaseItemEntry PickBaseByClass(List<BaseItemEntry> list, string classHintEn, string enHintText)
        {
            if (list == null || list.Count == 0) return null;
            if (list.Count == 1) return list[0];
            if (!string.IsNullOrEmpty(classHintEn))
            {
                for (int i = 0; i < list.Count; i++)
                {
                    if (string.Equals(list[i].ItemClass, classHintEn, StringComparison.OrdinalIgnoreCase)) return list[i];
                }
            }
            if (!string.IsNullOrEmpty(enHintText))
            {
                for (int i = 0; i < list.Count; i++)
                {
                    if (string.Equals(list[i].En, enHintText, StringComparison.OrdinalIgnoreCase)) return list[i];
                }
            }
            return null;
        }

        private static void ResolveCanonicalNames(ParsedItem item, TrilingualDict dict)
        {
            if (dict == null)
            {
                item.BaseTypeEn = item.BaseTypeRaw;
                item.NameEn = item.NameRaw;
                return;
            }

            // P0-14 查底材优先级：① 双语英文提示 BaseEnHint（如 (Battle Pick) 英文全局唯一）
            // → ② BaseByKey[baseClean] 多值桶 + ItemClassEn 过滤 → ③ ItemClassEn 过滤最长子串 → ④ 兜底首项
            BaseItemEntry bEntry = null;
            string baseClean = TrilingualDict.StripQualityPrefix(item.BaseTypeRaw ?? "");
            if (!string.IsNullOrEmpty(item.BaseEnHint))
            {
                string hintClean = TrilingualDict.StripQualityPrefix(item.BaseEnHint);
                List<BaseItemEntry> hintList;
                if (dict.BaseByKey.TryGetValue(hintClean, out hintList) && hintList != null && hintList.Count > 0)
                {
                    bEntry = PickBaseByClass(hintList, item.ItemClassEn, hintClean);
                    if (bEntry == null) bEntry = hintList[0];
                }
            }
            if (bEntry == null && !string.IsNullOrEmpty(item.BaseTypeRaw))
            {
                List<BaseItemEntry> exactList;
                if (dict.BaseByKey.TryGetValue(baseClean, out exactList) && exactList != null && exactList.Count > 0)
                {
                    bEntry = PickBaseByClass(exactList, item.ItemClassEn, item.BaseEnHint);
                    if (bEntry == null) bEntry = exactList[0];
                }
                if (bEntry == null)
                {
                    bEntry = FindLongestBaseSubstring(baseClean, dict, item.ItemClassEn);
                }
                if (bEntry == null && baseClean != item.BaseTypeRaw)
                {
                    bEntry = FindLongestBaseSubstring(item.BaseTypeRaw, dict, item.ItemClassEn);
                }
            }

            // Check Gems if BaseType didn't match or Rarity == Gem
            GemEntry gEntry = null;
            if (bEntry == null && !string.IsNullOrEmpty(item.BaseTypeRaw))
            {
                dict.GemByKey.TryGetValue(TrilingualDict.StripQualityPrefix(item.BaseTypeRaw), out gEntry);
                if (gEntry == null && !string.IsNullOrEmpty(item.BaseEnHint)) dict.GemByKey.TryGetValue(item.BaseEnHint, out gEntry);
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

            // 2. Unique Name lookup —— P0-14：NameEnHint（英文括号提示）优先于 NameRaw
            if (item.Rarity == "Unique" && (!string.IsNullOrEmpty(item.NameRaw) || !string.IsNullOrEmpty(item.NameEnHint)))
            {
                UniqueEntry uEntry = null;
                if (!string.IsNullOrEmpty(item.NameEnHint))
                {
                    dict.UniqueByKey.TryGetValue(item.NameEnHint, out uEntry);
                }
                if (uEntry == null && !string.IsNullOrEmpty(item.NameRaw))
                {
                    string nameClean = TrilingualDict.StripQualityPrefix(item.NameRaw);
                    dict.UniqueByKey.TryGetValue(nameClean, out uEntry);
                }
                if (uEntry == null && !string.IsNullOrEmpty(item.BaseEnHint))
                {
                    dict.UniqueByKey.TryGetValue(item.BaseEnHint, out uEntry);
                }
                if (uEntry != null)
                {
                    item.NameEn = uEntry.En;
                    item.NameCn = uEntry.ZhCn;
                }
                else
                {
                    item.NameEn = !string.IsNullOrEmpty(item.NameEnHint) ? item.NameEnHint : item.NameRaw;
                    item.NameCn = item.NameRaw;
                }
            }
            else
            {
                item.NameEn = item.NameRaw;
                item.NameCn = item.NameRaw;
            }
        }

        private static BaseItemEntry FindLongestBaseSubstring(string nameText, TrilingualDict dict, string itemClassHint)
        {
            if (string.IsNullOrEmpty(nameText)) return null;
            string hintEn = itemClassHint ?? "";
            string mapped;
            if (!string.IsNullOrEmpty(hintEn) && dict.ClassToEn.TryGetValue(hintEn, out mapped)) hintEn = mapped;
            bool hasClass = !string.IsNullOrEmpty(hintEn);

            BaseItemEntry bestTyped = null;
            int bestTypedLen = 0;
            BaseItemEntry bestAny = null;
            int bestAnyLen = 0;
            for (int i = 0; i < dict.AllBases.Count; i++)
            {
                BaseItemEntry be = dict.AllBases[i];
                string[] keys = new string[] { be.En, be.ZhCn, be.ZhTw };
                for (int k = 0; k < keys.Length; k++)
                {
                    string key = keys[k];
                    if (string.IsNullOrEmpty(key) || key.Length < 2) continue;
                    if (key.Length <= bestAnyLen && (!hasClass || key.Length <= bestTypedLen)) continue;
                    if (nameText.IndexOf(key, StringComparison.OrdinalIgnoreCase) < 0) continue;
                    if (key.Length > bestAnyLen) { bestAny = be; bestAnyLen = key.Length; }
                    if (hasClass && string.Equals(be.ItemClass, hintEn, StringComparison.OrdinalIgnoreCase) && key.Length > bestTypedLen)
                    {
                        bestTyped = be;
                        bestTypedLen = key.Length;
                    }
                }
            }
            if (hasClass && bestTyped != null) return bestTyped;
            return bestAny;
        }

        private static readonly Regex ReHeaderBrace = new Regex(@"^\{.*\}$", RegexOptions.Compiled);
        private static readonly Regex ReRangeWords = new Regex(@"\d+(?:\.\d+)?\s*(?:to|至|到|[-–—~])\s*\d+", RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static string DetectInlineCategory(string ln, string fallback)
        {
            string cat = fallback;
            if (ln.IndexOf("(implicit)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(固定", StringComparison.Ordinal) >= 0) cat = "implicit";
            else if (ln.IndexOf("(enchant)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(附魔", StringComparison.Ordinal) >= 0) cat = "enchant";
            else if (ln.IndexOf("(rune)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(符文", StringComparison.Ordinal) >= 0) cat = "rune";
            else if (ln.IndexOf("(fractured)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(破裂", StringComparison.Ordinal) >= 0) cat = "fractured";
            // P1-6：补齐 褻瀆 / sanctified / 圣化 / 聖化 行内标注
            else if (ln.IndexOf("(desecrated)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(desaturated)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(亵渎", StringComparison.Ordinal) >= 0 || ln.IndexOf("(褻瀆", StringComparison.Ordinal) >= 0) cat = "desecrated";
            else if (ln.IndexOf("(crafted)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(工艺", StringComparison.Ordinal) >= 0 || ln.IndexOf("(工藝", StringComparison.Ordinal) >= 0) cat = "crafted";
            else if (ln.IndexOf("(sanctified)", StringComparison.OrdinalIgnoreCase) >= 0 || ln.IndexOf("(圣化", StringComparison.Ordinal) >= 0 || ln.IndexOf("(聖化", StringComparison.Ordinal) >= 0) cat = "sanctified";
            return cat;
        }

        private static bool ShouldPreselectMod(ParsedMod m)
        {
            if (m == null) return false;
            if (m.Tier.HasValue && m.Tier.Value <= 2) return true;
            // v3.3.0：仅按精确 stat.id 权重预选（禁止宽松中文子串匹配，避免「生命」误命中击杀回血）
            try
            {
                string sid = !string.IsNullOrEmpty(m.StatIdBase) ? m.StatIdBase : m.TradeStatId;
                ModWeightEvaluator ev = ModWeightEvaluator.GetDefault();
                return ev.GetStatScore(sid) >= ev.AutoMinScore;
            }
            catch (Exception)
            {
                return false;
            }
        }

        // Trade2 stats snapshot. The order is the official option number, starting at 1.
        private static readonly string[] LegacyNames = { "", "Amethyst", "Basalt", "Bismuth", "Diamond", "Gold", "Granite", "Jade", "Quicksilver", "Ruby", "Sapphire", "Silver", "Stibnite", "Sulphur", "Topaz" };
        private static readonly string[] LegacyLabels = { "", "紫晶", "玄武", "灰岩", "宝钻", "黄金", "坚岩", "翠玉", "水银", "红玉", "蓝玉", "真银", "迷雾", "硫磺", "黄玉" };
        internal static TradeStatEntry LegacyStat(string text)
        {
            if (String.IsNullOrEmpty(text)) return null;
            for(int i=1;i<LegacyNames.Length;i++) {
                string en="Legacy of "+LegacyNames[i], cn=LegacyLabels[i]+"传承";
                if(String.Equals(text,en,StringComparison.OrdinalIgnoreCase)||text==cn)
                    return new TradeStatEntry { Id="explicit.stat_264262054|"+i, En=en, ZhCn=cn, Type="explicit" };
            }
            return null;
        }

        private static ParsedMod BuildParsedMod(string text, string cat, int? tier, string modName, string affixKind, ParsedItem item, TrilingualDict dict)
        {
            ParsedMod mod = new ParsedMod();
            mod.RawText = text;
            string cleanText = TrilingualDict.StripToolboxAnnotations(text);
            // P1-5：CleanText 自动剥离 (10-20) 这类 Roll 范围括号，展示给玩家的是纯词缀文本
            cleanText = ReRollRange.Replace(cleanText, "").Trim();
            cleanText = Regex.Replace(cleanText, @"\s{2,}", " ").Trim();
            mod.CleanText = cleanText;
            mod.Category = cat;
            mod.Tier = tier;
            mod.ModifierName = modName ?? "";
            mod.AffixKind = affixKind ?? "";

            MatchCollection rms = ReRollRange.Matches(text);
            if (rms.Count > 0)
            {
                double rmin = 0;
                double rmax = 0;
                for (int k = 0; k < rms.Count; k++)
                {
                    rmin += ParseDouble(rms[k].Groups[1].Value);
                    rmax += ParseDouble(rms[k].Groups[2].Value);
                }
                // P0-17：双区间 Roll 条取两组范围均值，与均值 PrimaryValue 对齐（避免 100% 溢出/0%）
                mod.RollMin = rmin / rms.Count;
                mod.RollMax = rmax / rms.Count;
            }

            List<double> nums = new List<double>();
            TradeStatEntry matched = dict != null ? dict.FindBestStatMatch(text, cat, item != null ? item.ItemClassEn : null, out nums) : null;
            if (cat=="explicit" && matched==null) matched=LegacyStat(cleanText);
            if (cat=="explicit" && matched==null && item!=null && SpecialPricing.Key(item)=="grip_of_kulemak") {
                var drawback=Regex.Match(cleanText,@"^([0-9]+)% reduced (Light Radius|Presence Area of Effect)$",RegexOptions.IgnoreCase);
                if(drawback.Success) {
                    bool light=drawback.Groups[2].Value.StartsWith("Light",StringComparison.OrdinalIgnoreCase);
                    matched=new TradeStatEntry{Id=light?"explicit.stat_1263695895":"explicit.stat_101878827",Type="explicit",
                        En="#% increased "+drawback.Groups[2].Value,ZhCn=light?"照亮范围降低 #%":"存在范围降低 #%",InvertValue=true};
                    nums=new List<double>{ParseFirstDouble(cleanText)};
                }
            }
            // Trade2 publishes increased Effect. Reduced rolls use a signed lower bound.
            bool smallPenalty = cat=="explicit" && Regex.IsMatch(cleanText, @"^\d+(?:\.\d+)?% reduced Effect of Small Passive Skills in Radius$", RegexOptions.IgnoreCase);
            if (smallPenalty) {
                matched=new TradeStatEntry{Id="explicit.stat_1060572482",Type="explicit",En="#% increased Effect of Small Passive Skills in Radius",ZhCn="范围内的小天赋效果提高 #%"};
                nums=new List<double>{-Math.Abs(ParseFirstDouble(cleanText))};
            }
            if (matched == null)
            {
                TrilingualDict.NormalizeStatTemplate(text, out nums);
            }
            else
            {
                mod.TradeStatId = matched.Id;
                mod.EnTemplate = matched.En;
                mod.InvertValue = matched.InvertValue;
                int bar = matched.Id.IndexOf('|');
                if (bar > 0)
                {
                    mod.StatIdBase = matched.Id.Substring(0, bar);
                    mod.OptionValue = matched.Id.Substring(bar + 1);
                }
                else
                {
                    mod.StatIdBase = matched.Id;
                }
                if (matched.VariantsCn != null)
                {
                    for (int k = 0; k < matched.VariantsCn.Count && k < 6; k++)
                    {
                        string vt = matched.VariantsCn[k];
                        if (!string.IsNullOrEmpty(vt) && !mod.VariantTemplates.Contains(vt)) mod.VariantTemplates.Add(vt);
                    }
                }
            }
            mod.Values = nums;
            mod.PrimaryValue = ComputePrimaryValue(nums, text);
            mod.SuperRoll = IsSuperRoll(mod);
            // 官方简中展示文本：优先用词典 zh_cn 模板填入实际数值（剥离 (rune)/(implicit) 与双语英文括号），
            // 词典未命中的冷门新词缀安全回退到清洗后的原文。
            mod.DisplayTextCn = BuildCnDisplayText(mod, matched, nums);
            if (smallPenalty) mod.DisplayTextCn="范围内的小天赋效果降低 "+FormatStatNumber(Math.Abs(mod.PrimaryValue))+"%";
            // P1-1 / 新需求：暗金装备默认不再「全部不勾选」—— 超上限（266 > 250）或核心高 Roll 词缀自动勾选并锁死 Min=value；
            // 符文词缀 (rune) 仍默认不勾选。核心高 Roll 判定依赖 ModWeightEvaluator 的 ValueLabel/Score，在 Parse 末尾统一复算。
            bool isUniqueItem = item != null && item.Rarity == "Unique";
            bool isRune = string.Equals(cat, "rune", StringComparison.OrdinalIgnoreCase);
            bool highTier = IsHighTierMod(mod);
            bool normalCat = cat == "explicit" || cat == "fractured";
            if (isUniqueItem)
            {
                mod.Selected = false;
                mod.MinLocked = false;
            }
            else
            {
                mod.Selected = !isRune && (highTier || (normalCat && ShouldPreselectMod(mod))) && !string.IsNullOrEmpty(mod.TradeStatId);
                mod.MinLocked = false;
            }
            mod.DefaultMinText = ComputeDefaultMinText(mod);
            return mod;
        }

        /// <summary>超上限（腐化/变异）判定：正向词缀 value &gt; roll_max，负向词缀 value &lt; roll_min。</summary>
        public static bool IsSuperRoll(ParsedMod m)
        {
            if (m == null) return false;
            if (!m.RollMin.HasValue || !m.RollMax.HasValue) return false;
            if (!(m.RollMax.Value > m.RollMin.Value)) return false;
            if (m.InvertValue) return m.PrimaryValue < m.RollMin.Value - 1e-9;
            return m.PrimaryValue > m.RollMax.Value + 1e-9;
        }

        /// <summary>
        /// 核心词缀判定（仅传奇）：精确 stat.id 权重达到核心阈值（默认 88）或命中随机词缀传奇核心词缀表。
        /// 新需求：命中高价值核心词缀无论 Roll 高低都优先默认勾选（不再要求 Roll 顶部 15%）。
        /// </summary>
        public static bool IsCoreHighRollMod(ParsedMod m)
        {
            if (m == null || string.IsNullOrEmpty(m.TradeStatId)) return false;
            return (m.ValueLabel ?? "").IndexOf("核心", StringComparison.Ordinal) >= 0 || m.ValueScore >= 88.0;
        }

        /// <summary>
        /// Parse 末尾（价值评估之后）分层自动勾选：
        ///  - 传奇：核心词缀（精确 stat.id 权重 >= 88 / 传奇核心词缀表）无论 Roll 高低 + 超上限词缀自动勾选并锁死 Min；符文恒不勾选；
        ///  - 黄装/魔法装/珠宝：按精确权重挑选最有价值的 2~3 条词缀（珠宝 2 条，其余 3 条）。
        /// </summary>
        private static void ApplyUniqueAutoSelection(ParsedItem item)
        {
            if (item == null || item.Mods == null) return;
            for (int i = 0; i < item.Mods.Count; i++)
            {
                ParsedMod m = item.Mods[i];
                if (m != null) m.SuperRoll = IsSuperRoll(m);
            }
            try
            {
                ModWeightEvaluator.GetDefault().ApplyAutoSelection(item);
            }
            catch (Exception)
            {
            }
            for (int i = 0; i < item.Mods.Count; i++)
            {
                ParsedMod m = item.Mods[i];
                if (m != null) m.DefaultMinText = ComputeDefaultMinText(m);
            }
        }

        /// <summary>
        /// 前端 Min 默认值（v3.3.0）：默认 100% 严格按当前数值查，禁止自动 ×0.85 打折，
        /// 也禁止对低整数/小数词缀（技能等级、精魂、暴击率、1%~2% 类）向下取整降档。
        /// 例：12% 额外混沌伤 → 12；11% 爆伤 → 11；1.5% → 1.5；266 → 266。
        /// </summary>
        public static string ComputeDefaultMinText(ParsedMod m)
        {
            if (m == null) return "";
            double pv = m.PrimaryValue;
            if (pv == 0) return "";
            return FormatStatNumber(m.InvertValue ? Math.Abs(pv) : pv);
        }

        public static string FormatStatNumber(double v)
        {
            if (Math.Abs(v - Math.Round(v)) < 1e-9) return ((long)Math.Round(v)).ToString(CultureInfo.InvariantCulture);
            return v.ToString("0.##", CultureInfo.InvariantCulture);
        }

        /// <summary>官方简中词缀文本：词典 zh_cn（或同极性 variants_cn）模板按 # 顺序填入解析出的数值。</summary>
        private static string BuildCnDisplayText(ParsedMod mod, TradeStatEntry matched, List<double> nums)
        {
            string raw = mod != null ? (mod.CleanText ?? mod.RawText ?? "") : "";
            string fallback = TrilingualDict.CleanDisplayText(raw);
            if (matched == null) return fallback;
            string tpl = "";
            if (matched.VariantsCn != null && matched.VariantsCn.Count > 0)
            {
                for (int i = 0; i < matched.VariantsCn.Count; i++)
                {
                    bool inv = i < matched.VariantsInvert.Count && matched.VariantsInvert[i];
                    if (inv == matched.InvertValue && !string.IsNullOrEmpty(matched.VariantsCn[i]))
                    {
                        tpl = matched.VariantsCn[i];
                        break;
                    }
                }
            }
            if (string.IsNullOrEmpty(tpl)) tpl = matched.ZhCn ?? "";
            if (string.IsNullOrEmpty(tpl)) return fallback;
            tpl = TrilingualDict.CleanDisplayText(tpl);
            if (tpl.IndexOf('#') < 0) return tpl;
            if (nums == null || nums.Count == 0) return fallback;
            StringBuilder sb = new StringBuilder();
            int ni = 0;
            for (int i = 0; i < tpl.Length; i++)
            {
                char c = tpl[i];
                if (c == '#' && ni < nums.Count)
                {
                    sb.Append(FormatStatNumber(nums[ni]));
                    ni++;
                }
                else sb.Append(c);
            }
            string filled = sb.ToString();
            // 模板占位符数量多于解析数值（罕见多段模板）→ 安全回退原文，绝不展示残缺的 # 模板
            if (filled.IndexOf('#') >= 0) return fallback;
            return filled;
        }

        /// <summary>D18-4：T1/T2 启用规则 —— 阶位 1~2 的词缀默认启用（不受低价值提示、特殊类别影响）。</summary>
        public static bool IsHighTierMod(ParsedMod m)
        {
            return m != null && m.Tier.HasValue && m.Tier.Value >= 1 && m.Tier.Value <= 2;
        }

        /// <summary>D18-5：Desaturated(亵渎)/Crafted(工艺) 等特殊类别词缀非 T1/T2 默认禁用。</summary>
        public static bool IsDefaultDisabledCategory(string cat)
        {
            string c = (cat ?? "").ToLowerInvariant();
            return c == "crafted" || c == "desecrated" || c == "desaturated" || c == "sanctified";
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
                if (ReHeaderBrace.IsMatch(ln))
                {
                    Match hm = ReAdvTier.Match(ln);
                    pendingTier = null;
                    pendingModName = "";
                    pendingCategory = "explicit";
                    pendingAffixKind = "explicit";
                    // P1-6：Category（fractured/desecrated/sanctified/implicit/enchant/rune）与 AffixKind（prefix/suffix）拆为独立判定，
                    // 不再使用互斥 else if —— `{ Fractured Prefix Modifier "..." }` 必须同时保留 fractured + prefix。
                    int quoteAt = ln.IndexOf('"');
                    string headPart = quoteAt > 0 ? ln.Substring(0, quoteAt) : ln;
                    // P1-6：`(Fractured)` 等类别标记可能位于引号之后（`{ Prefix Modifier "X" (Tier: 1) (Fractured) }`），类别判定须同时看引号前后
                    int lastQuoteAt = ln.LastIndexOf('"');
                    string tailPart = lastQuoteAt >= 0 && lastQuoteAt + 1 < ln.Length ? ln.Substring(lastQuoteAt + 1) : "";
                    string catPart = headPart + " " + tailPart;
                    if (catPart.IndexOf("Implicit", StringComparison.OrdinalIgnoreCase) >= 0 || catPart.IndexOf("固定", StringComparison.Ordinal) >= 0)
                    {
                        pendingCategory = "implicit";
                    }
                    else if (catPart.IndexOf("Enchant", StringComparison.OrdinalIgnoreCase) >= 0 || catPart.IndexOf("附魔", StringComparison.Ordinal) >= 0)
                    {
                        pendingCategory = "enchant";
                    }
                    else if (catPart.IndexOf("Rune", StringComparison.OrdinalIgnoreCase) >= 0 || catPart.IndexOf("符文", StringComparison.Ordinal) >= 0)
                    {
                        pendingCategory = "rune";
                    }
                    else if (catPart.IndexOf("Fractured", StringComparison.OrdinalIgnoreCase) >= 0 || catPart.IndexOf("破裂", StringComparison.Ordinal) >= 0)
                    {
                        pendingCategory = "fractured";
                    }
                    else if (catPart.IndexOf("Desecrated", StringComparison.OrdinalIgnoreCase) >= 0 || catPart.IndexOf("亵渎", StringComparison.Ordinal) >= 0 || catPart.IndexOf("褻瀆", StringComparison.Ordinal) >= 0)
                    {
                        pendingCategory = "desecrated";
                    }
                    else if (catPart.IndexOf("Crafted", StringComparison.OrdinalIgnoreCase) >= 0 || catPart.IndexOf("工艺", StringComparison.Ordinal) >= 0 || catPart.IndexOf("工藝", StringComparison.Ordinal) >= 0)
                    {
                        // D18-5：`{ Crafted Prefix Modifier "..." }` → crafted（此前误判为 explicit 导致默认勾选）
                        pendingCategory = "crafted";
                    }
                    else if (catPart.IndexOf("Sanctified", StringComparison.OrdinalIgnoreCase) >= 0 || catPart.IndexOf("圣化", StringComparison.Ordinal) >= 0 || catPart.IndexOf("聖化", StringComparison.Ordinal) >= 0)
                    {
                        pendingCategory = "sanctified";
                    }

                    if (headPart.IndexOf("Prefix", StringComparison.OrdinalIgnoreCase) >= 0 || headPart.IndexOf("前缀", StringComparison.Ordinal) >= 0 || headPart.IndexOf("前綴", StringComparison.Ordinal) >= 0)
                    {
                        pendingAffixKind = "prefix";
                    }
                    else if (headPart.IndexOf("Suffix", StringComparison.OrdinalIgnoreCase) >= 0 || headPart.IndexOf("后缀", StringComparison.Ordinal) >= 0 || headPart.IndexOf("後綴", StringComparison.Ordinal) >= 0)
                    {
                        pendingAffixKind = "suffix";
                    }
                    else if (pendingCategory == "implicit" || pendingCategory == "enchant" || pendingCategory == "rune")
                    {
                        pendingAffixKind = pendingCategory;
                    }
                    else
                    {
                        // 无 Prefix/Suffix 头（例如 `{ Fractured Modifier ... }`）：沿用默认显性词缀类型
                        pendingAffixKind = "explicit";
                    }

                    if (hm.Success)
                    {
                        for (int g = 1; g <= 4; g++)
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

                string cat = DetectInlineCategory(ln, string.IsNullOrEmpty(pendingCategory) ? "explicit" : pendingCategory);
                if (Regex.IsMatch(ln,@"^\s*\[R\]|\[R\]\s*$",RegexOptions.IgnoreCase)) {
                    cat="rune";ln=Regex.Replace(ln,@"^\s*\[R\]|\[R\]\s*$","",RegexOptions.IgnoreCase).Trim();
                }

                // Try single line first, then 2~3 merged lines (129 EN / 120 CN multi-line affixes such as tablets & added damage)
                ParsedMod bestMod = BuildParsedMod(ln, cat, pendingTier, pendingModName, pendingAffixKind, item, dict);
                if (string.IsNullOrEmpty(bestMod.TradeStatId))
                {
                    int maxExtra = Math.Min(2, lines.Count - 1 - i);
                    string merged = ln;
                    for (int extra = 1; extra <= maxExtra; extra++)
                    {
                        string nxt = lines[i + extra].Trim();
                        if (nxt.Length == 0 || ReHeaderBrace.IsMatch(nxt)) break;
                        merged = merged + " " + nxt;
                        ParsedMod candM = BuildParsedMod(merged, cat, pendingTier, pendingModName, pendingAffixKind, item, dict);
                        if (!string.IsNullOrEmpty(candM.TradeStatId))
                        {
                            bestMod = candM;
                            i += extra;
                            break;
                        }
                    }
                }

                if (cat == "rune")
                {
                    item.SocketedRunes.Add(bestMod.CleanText);
                }
                item.Mods.Add(bestMod);
            }
        }

        private static double ComputePrimaryValue(List<double> nums, string rawText)
        {
            if (nums == null || nums.Count == 0) return 0;
            // P0-17：先剥离 (min-max) Roll 范围括号，避免 `(1-2)` 干扰 `每 10 点敏捷提高 1%`
            string cleanText = string.IsNullOrEmpty(rawText) ? "" : ReRollRange.Replace(rawText, " ");
            // 仅 `X to Y` / `X 至 Y` / `X-Y` 伤害区间取均值；`每 10 点力量提供 1%` 取首个数值
            if (nums.Count >= 2 && cleanText.Length > 0 && ReRangeWords.IsMatch(cleanText))
            {
                return (nums[0] + nums[1]) / 2.0;
            }
            return nums[0];
        }

        private static double ComputePrimaryValue(List<double> nums)
        {
            return ComputePrimaryValue(nums, null);
        }

        private static bool IsExcludedFromPseudo(string tpl)
        {
            if (string.IsNullOrEmpty(tpl)) return false;
            return HasAnySubstring(tpl, new string[] {
                "penetrate", "penetration", "ignore", "exposure",
                "minion", "allies", "ally", "enemies", "enemy",
                "in your presence", "in radius", "conquered", "totem"," per "," while "," during "," for each "," against "," if "," when ","每","期间","期間",
                "穿透", "无视", "無視", "曝露", "暴露", "召唤生物", "召喚物",
                "友军", "友軍", "敌人", "敵人", "范围内", "範圍內", "图腾", "圖騰"
            });
        }

        private static void ComputePseudoMods(ParsedItem item)
        {
            ComputePseudoMods(item,false,item.PseudoMods);
            ComputePseudoMods(item,true,item.PseudoWithRunes);
        }

        private static void ComputePseudoMods(ParsedItem item, bool includeRunes, Dictionary<string,double> totals)
        {
            double fireRes = 0, coldRes = 0, lightRes = 0, chaosRes = 0;
            double maxLife = 0, strength = 0, dex = 0, intel = 0;
            double flatEs = 0;

            for (int i = 0; i < item.Mods.Count; i++)
            {
                ParsedMod m = item.Mods[i];
                if (!includeRunes && string.Equals(m.Category,"rune",StringComparison.OrdinalIgnoreCase)) continue;
                string tpl = (m.EnTemplate ?? "").ToLowerInvariant();
                if (string.IsNullOrEmpty(tpl)) tpl = (m.CleanText ?? "").ToLowerInvariant();
                if (IsExcludedFromPseudo(tpl)) continue;
                double v = m.InvertValue ? -Math.Abs(m.PrimaryValue) : m.PrimaryValue;
                if (v == 0) continue;

                // P2-4：抗性上限类词缀（maximum Fire/Cold/Lightning Resistance / 抗性上限 / 最大抗性）不计入普通抗性伪词缀
                bool isResCap = (tpl.IndexOf("resistance", StringComparison.Ordinal) >= 0 || tpl.IndexOf("抗性") >= 0)
                    && (tpl.IndexOf("maximum", StringComparison.Ordinal) >= 0 || tpl.IndexOf("上限") >= 0 || tpl.IndexOf("最大") >= 0);
                // P2-4：「每点属性 / 每 10 点敏捷」堆叠词缀与百分比词缀不计入属性 / 生命 / 护盾伪词缀
                bool isPerPoint = tpl.IndexOf(" per ") >= 0 || (tpl.IndexOf("每") >= 0 && (tpl.IndexOf("点") >= 0 || tpl.IndexOf("點") >= 0));
                bool isPct = tpl.IndexOf("%") >= 0;

                if (!includeRunes && IsFlatSpirit(m))
                {
                    string cat=(m.Category??"explicit").ToLowerInvariant();
                    if (cat=="implicit" || cat=="explicit" || cat=="fractured" || cat=="desecrated" || cat=="crafted"){
                        double old; item.SpiritBySource.TryGetValue(cat,out old);item.SpiritBySource[cat]=old+v;item.TotalSpirit+=v;
                    }
                }

                if (!isResCap)
                {
                    if (tpl.Contains("to all elemental resistances") || tpl.Contains("所有元素抗性"))
                    {
                        fireRes += v; coldRes += v; lightRes += v;
                    }
                    else if(Regex.IsMatch(tpl,@"(?:to )?(fire|cold|lightning|chaos)(?:,| and ).*resistances?\b",RegexOptions.IgnoreCase))
                    {
                        if(tpl.Contains("fire"))fireRes+=v;if(tpl.Contains("cold"))coldRes+=v;if(tpl.Contains("lightning"))lightRes+=v;if(tpl.Contains("chaos"))chaosRes+=v;
                    }
                    else
                    {
                        if (tpl.Contains("fire resistance") || tpl.Contains("火焰抗性")) fireRes += v;
                        if (tpl.Contains("cold resistance") || tpl.Contains("冰霜抗性") || tpl.Contains("冰冷抗性")) coldRes += v;
                        if (tpl.Contains("lightning resistance") || tpl.Contains("闪电抗性") || tpl.Contains("閃電抗性")) lightRes += v;
                        if (tpl.Contains("chaos resistance") || tpl.Contains("混沌抗性")) chaosRes += v;
                    }
                }

                if (!isPct && !isPerPoint && (tpl.Contains("to maximum life") || tpl.Contains("生命上限") || tpl.Contains("最大生命")))
                {
                    maxLife += v;
                }
                if (!isPct && !isPerPoint && tpl.IndexOf("requirement") < 0 && tpl.IndexOf("需求") < 0)
                {
                    if (tpl.Contains("to all attributes") || tpl.Contains("所有属性") || tpl.Contains("所有屬性"))
                    {
                        strength += v; dex += v; intel += v;
                    }
                    else
                    {
                        bool dual=Regex.IsMatch(tpl,@"to (strength|dexterity|intelligence) and (strength|dexterity|intelligence)\b");
                        if ((dual&&tpl.Contains("strength")) || tpl.Contains("to strength") || tpl.Contains("力量")) strength += v;
                        if ((dual&&tpl.Contains("dexterity")) || tpl.Contains("to dexterity") || tpl.Contains("敏捷")) dex += v;
                        if ((dual&&tpl.Contains("intelligence")) || tpl.Contains("to intelligence") || tpl.Contains("智慧")) intel += v;
                    }
                }
                if (!isPct && !isPerPoint && (tpl.Contains("to maximum energy shield") || tpl.Contains("能量护盾上限") || tpl.Contains("最大能量護盾") || tpl.Contains("最大能量护盾")))
                {
                    flatEs += v;
                }
            }

            // PoE2 Strength grants +2 maximum life per 1 Strength
            double totalLife = maxLife + (strength * 2.0);
            double totalEleRes = fireRes + coldRes + lightRes;
            double totalRes = totalEleRes + chaosRes;
            double totalAttrs = strength + dex + intel;

            if (fireRes > 0) totals["pseudo.pseudo_total_fire_resistance"] = fireRes;
            if (coldRes > 0) totals["pseudo.pseudo_total_cold_resistance"] = coldRes;
            if (lightRes > 0) totals["pseudo.pseudo_total_lightning_resistance"] = lightRes;
            if (chaosRes > 0) totals["pseudo.pseudo_total_chaos_resistance"] = chaosRes;
            if (totalEleRes > 0) totals["pseudo.pseudo_total_elemental_resistance"] = totalEleRes;
            if (totalRes > 0) totals["pseudo.pseudo_total_resistance"] = totalRes;
            if (totalLife > 0) totals["pseudo.pseudo_total_life"] = totalLife;
            if (totalAttrs > 0) totals["pseudo.pseudo_total_attributes"] = totalAttrs;
            if (flatEs > 0) totals["pseudo.pseudo_total_energy_shield"] = flatEs;
        }

        internal static bool IsFlatSpirit(ParsedMod mod)
        {
            string templ=(string.IsNullOrEmpty(mod.EnTemplate)?mod.CleanText:mod.EnTemplate)??"";
            return Regex.IsMatch(templ.Trim(), @"^\+?(?:#|\d+)\s+(?:to\s+)?Spirit(?:\s+\(Local\))?$|^(?:精魂\s*\+\s*(?:#|\d+)|\+(?:#|\d+)\s*精魂)$", RegexOptions.IgnoreCase);
        }
        internal static string ThresholdKind(ParsedMod m){
            if(m==null)return "flag";if(!string.IsNullOrEmpty(m.OptionValue))return "option";
            if(m.PrimaryValue==0 && (m.Values==null || m.Values.Count==0))return "flag";
            if(IsDiscrete(m))return "discrete";if(m.InvertValue)return "inverted_max";
            string t=(m.EnTemplate??m.CleanText??"").ToLowerInvariant();
            if(Regex.IsMatch(t,@"(?:increased|more) (?:mana cost|life cost|cost of skills|attribute requirements|damage taken)|(?:reduced|less) (?:maximum (?:life|energy shield|mana)|attack speed|cast speed|movement speed)|(?:lose|sacrifice) (?:#|\d+) (?:life|mana)"))return "penalty_max";
            return "benefit_min";
        }
        internal static bool IsDiscrete(ParsedMod m)
        {
            if(m==null)return false;
            if(!string.IsNullOrEmpty(m.OptionValue))return true;
            string t=((m.EnTemplate??"")+" "+(m.CleanText??"")).Trim();
            // Counts/options only. Chances to add projectiles, levels required, and effect per level are continuous.
            if(t.IndexOf("%",StringComparison.Ordinal)>=0 || Regex.IsMatch(t,@"\bper\b|每",RegexOptions.IgnoreCase))return false;
            return Regex.IsMatch(t,@"(?:to (?:the )?levels? of|level of all|additional (?:projectiles?|arrows?|bolts?|charm slots?|sockets?)|charm slots?|(?:rune|gem) sockets?|cannot be (?:frozen|stunned|ignited)|immune to|技能等[级級]|(?:额外|額外).{0,6}(?:投射物|箭矢|插槽)|咒符[栏欄槽位孔]|无法被|無法被|免疫)",RegexOptions.IgnoreCase);
        }
        internal static double ScaleBound(double value,double factor,bool upper,bool discrete)
        {
            if(discrete || value==0 || factor>=0.9999 || factor<=0 || double.IsNaN(factor))return value;
            double f=Math.Max(.3,factor);
            return Math.Round((upper ? value>0 : value<0) ? value/f : value*f,2,MidpointRounding.AwayFromZero);
        }
        public static double ComputeMinThreshold(double value, double factor)
        {
            return ScaleBound(value,factor,false,false);
        }

        private static double ScaleDpsFilter(double value, double factor)
        {
            if (value <= 0) return 0;
            if (factor >= 0.9999) return value;
            return Math.Floor(value * factor);
        }

        private static Dictionary<string, object> MakeOptionValue(string option)
        {
            Dictionary<string, object> v = new Dictionary<string, object>();
            int optInt;
            if (int.TryParse(option, out optInt)) v["option"] = optInt;
            else v["option"] = option;
            return v;
        }

        private static Dictionary<string, object> MakeMinOnly(double minValue)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["min"] = minValue;
            return d;
        }

        private static Dictionary<string, object> MakeMinOnly(int minValue)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["min"] = minValue;
            return d;
        }

        private static bool HasAnySubstring(string text, string[] keys)
        {
            if (string.IsNullOrEmpty(text)) return false;
            for (int i = 0; i < keys.Length; i++)
            {
                if (text.IndexOf(keys[i], StringComparison.Ordinal) >= 0) return true;
            }
            return false;
        }

        /// <summary>P0-8：override 未显式携带 invert 时，按 index 或词缀 stat id 从 item.Mods 回退继承 InvertValue。</summary>
        private static bool InheritInvertFromItem(ParsedItem item, string rawOverrideId, Dictionary<string, object> ov)
        {
            if (item == null || item.Mods == null || string.IsNullOrEmpty(rawOverrideId)) return false;
            if (rawOverrideId.StartsWith("pseudo.", StringComparison.OrdinalIgnoreCase)) return false;
            int idx = -1;
            if (ov != null && ov.ContainsKey("index") && ov["index"] != null)
            {
                try { idx = Convert.ToInt32(ov["index"], CultureInfo.InvariantCulture); } catch { idx = -1; }
            }
            if (idx >= 0 && idx < item.Mods.Count)
            {
                ParsedMod im = item.Mods[idx];
                if (im != null && ModMatchesOverrideId(im, rawOverrideId)) return im.InvertValue;
            }
            string idBase = rawOverrideId;
            int bar = idBase.IndexOf('|');
            if (bar > 0) idBase = idBase.Substring(0, bar);
            for (int i = 0; i < item.Mods.Count; i++)
            {
                ParsedMod im = item.Mods[i];
                if (im == null) continue;
                if (ModMatchesOverrideId(im, rawOverrideId) || ModMatchesOverrideId(im, idBase)) return im.InvertValue;
            }
            return false;
        }

        private static bool ModMatchesOverrideId(ParsedMod m, string id)
        {
            if (m == null || string.IsNullOrEmpty(id)) return false;
            if (string.Equals(m.TradeStatId, id, StringComparison.OrdinalIgnoreCase)) return true;
            if (string.Equals(m.StatIdBase, id, StringComparison.OrdinalIgnoreCase)) return true;
            string baseId = string.IsNullOrEmpty(m.StatIdBase) ? m.TradeStatId : m.StatIdBase;
            if (!string.IsNullOrEmpty(baseId))
            {
                int bar = baseId.IndexOf('|');
                if (bar > 0 && string.Equals(baseId.Substring(0, bar), id, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        /// <summary>被已选高汇总伪词缀覆盖的单条基础抗性/生命/护盾/属性显性词缀 → 初始查询自动跳过。</summary>
        internal static bool PreferredForSearch(string id,string mode){
            if(id=="pseudo.pseudo_total_resistance")return mode=="all";
            if(id=="pseudo.pseudo_total_elemental_resistance")return mode=="elemental";
            if(id=="pseudo.pseudo_total_fire_resistance"||id=="pseudo.pseudo_total_cold_resistance"||id=="pseudo.pseudo_total_lightning_resistance")return mode=="individual";
            if(id=="pseudo.pseudo_total_chaos_resistance")return mode!="all";return ParsedItem.IsPreferredPseudo(id);
        }
        internal static bool IsModCoveredByPseudo(ParsedMod m, HashSet<string> sel)
        {
            string tpl = ((m.EnTemplate ?? "") + " " + (m.CleanText ?? "")).ToLowerInvariant();
            if (IsExcludedFromPseudo(tpl)) return false;
            bool isPct = tpl.IndexOf("%") >= 0;
            bool isMaxRes = tpl.IndexOf("maximum") >= 0 || tpl.IndexOf("上限") >= 0 || (tpl.IndexOf("最大") >= 0 && tpl.IndexOf("抗性") >= 0);
            // P2-4：百分比词缀（抗性词缀本身带 %，不在此列）与「每点/每 10 点」堆叠词缀不计入基础显性覆盖
            bool isPerPoint = tpl.IndexOf(" per ") >= 0 || (tpl.IndexOf("每") >= 0 && (tpl.IndexOf("点") >= 0 || tpl.IndexOf("點") >= 0));
            if (!isMaxRes && (sel.Contains("pseudo.pseudo_total_resistance")||sel.Contains("pseudo.pseudo_total_fire_resistance")||sel.Contains("pseudo.pseudo_total_cold_resistance")||sel.Contains("pseudo.pseudo_total_lightning_resistance")) && (tpl.Contains("resistance")||tpl.Contains("抗性"))) return true;
            if (sel.Contains("pseudo.pseudo_total_elemental_resistance") && !isMaxRes)
            {
                if (HasAnySubstring(tpl, new string[] { "fire resistance", "cold resistance", "lightning resistance", "to all elemental resistances", "火焰抗性", "冰霜抗性", "冰冷抗性", "闪电抗性", "閃電抗性", "元素抗性" })) return true;
            }
            if (sel.Contains("pseudo.pseudo_total_chaos_resistance") && !isMaxRes)
            {
                if (HasAnySubstring(tpl, new string[] { "chaos resistance", "混沌抗性" })) return true;
            }
            if (!isPct && !isPerPoint)
            {
                if (sel.Contains("pseudo.pseudo_total_life"))
                {
                    if (HasAnySubstring(tpl, new string[] { "to maximum life", "最大生命", "生命上限" })) return true;
                }
                if (sel.Contains("pseudo.pseudo_total_energy_shield"))
                {
                    if (HasAnySubstring(tpl, new string[] { "to maximum energy shield", "能量护盾上限", "最大能量護盾", "最大能量护盾" })) return true;
                }
                if (tpl.IndexOf("requirement") < 0 && tpl.IndexOf("需求") < 0)
                {
                    // P2-4：仅当 pseudo_total_attributes 启用时才抑制 敏/智/全属性；单独 life 伪词缀只抑制生命与力量（含 to all attributes 中的力量部分）
                    if (sel.Contains("pseudo.pseudo_total_attributes"))
                    {
                        if (HasAnySubstring(tpl, new string[] { "to strength", "to dexterity", "to intelligence", "to all attributes", "力量", "敏捷", "智慧", "所有属性", "所有屬性" })) return true;
                    }
                    else if (sel.Contains("pseudo.pseudo_total_life"))
                    {
                        if (HasAnySubstring(tpl, new string[] { "to strength", "力量" })) return true;
                    }
                }
            }
            return false;
        }

        /// <summary>equipment_filters 已发送 DPS / 护甲 / 闪避 / 护盾 时，抑制对应本地词缀避免双重叠加。</summary>
        private static bool IsModSuppressedByEquipmentFilters(ParsedMod m, bool dpsActive, bool defenceActive)
        {
            string tpl = ((m.EnTemplate ?? "") + " " + (m.CleanText ?? "")).ToLowerInvariant();
            // P1-8：暴击伤害加成 / 偷取 / 法术 类词缀与武器 DPS、护甲三防过滤无关，绝不误吃
            if (HasAnySubstring(tpl, new string[] { "critical damage bonus", "critical damage", "暴击伤害", "暴擊傷害" })) return false;
            if (HasAnySubstring(tpl, new string[] { "leech", "leeching", "偷取", "吸取" })) return false;
            if (HasAnySubstring(tpl, new string[] { "spell", "法术", "法術" })) return false;
            if (m.StatIdBase=="explicit.stat_3033371881" || m.StatIdBase=="explicit.stat_210067635") return false;
            if (dpsActive)
            {
                if (HasAnySubstring(tpl, new string[] { "physical damage", "attack speed", "accuracy rating", "critical hit chance", "critical strike chance", "added physical damage", "added fire damage", "added cold damage", "added lightning damage" })) return true;
                // P2-4：收窄过宽的裸「附加」，仅匹配物理/火焰/冰霜/闪电/混沌点伤
                if (HasAnySubstring(tpl, new string[] { "物理伤害", "物理傷害", "攻击速度", "攻擊速度", "暴击几率", "暴击率", "暴擊率", "命中值", "附加物理", "附加火焰", "附加冰霜", "附加闪电", "附加閃電", "附加混沌" })) return true;
            }
            if (defenceActive)
            {
                // P2-4：energy shield / 能量护盾 不得误吃「回复速率 / 开始回复 / 充能」类词缀
                if (HasAnySubstring(tpl, new string[] { "armour", "evasion", "护甲", "護甲", "闪避", "閃避" })) return true;
                bool esRecovery = HasAnySubstring(tpl, new string[] { "regeneration", "recharge", "recovery", "recover", "回复", "回覆", "恢复", "恢復", "再生", "充能" });
                if (!esRecovery && HasAnySubstring(tpl, new string[] { "energy shield", "能量护盾", "能量護盾" })) return true;
            }
            return false;
        }

        public static Dictionary<string, object> BuildTrade2Query(ParsedItem item, List<Dictionary<string, object>> modOverrides)
        {
            return BuildTrade2Query(item, modOverrides, null, null);
        }

        /// <summary>当前物品自身是否带破裂/分裂（Fractured / Split）标记或破裂词缀。</summary>
        public static bool ItemHasFractured(ParsedItem item)
        {
            if (item == null) return false;
            if (item.Fractured || item.IsSplit) return true;
            if (item.Mods != null)
            {
                for (int i = 0; i < item.Mods.Count; i++)
                {
                    ParsedMod m = item.Mods[i];
                    if (m != null && string.Equals(m.Category, "fractured", StringComparison.OrdinalIgnoreCase)) return true;
                }
            }
            return false;
        }

        /// <summary>
        /// 每件新物品首次查价时的顶栏元属性默认值（避免沿用上一件物品的数值过滤导致过度过滤/漏筛）：
        ///  - 物等：默认关闭（用户可在顶栏一键开启）；
        ///  - 腐化：auto（精确匹配物品自身腐化状态，已腐化→corrupted:true / 未腐化→corrupted:false）；
        ///  - 传奇高价值：有效高插槽（≥2 孔）默认启用「插槽」过滤，满品质（≥20Q）默认启用「品质」过滤（可一键取消）；
        ///  - 未破裂/未分裂：可穿戴装备默认开启（crafted=false + fractured_item=false），通货/宝石/引路石/石板等不适用；
        ///  - v3.4 边界加固：若当前物品自身就是破裂/分裂（Fractured / Split）底子，自动关闭该排除项（禁止默认发送 fractured_item=false，
        ///    否则会把同款分裂底子全部过滤掉导致 0 命中）；传奇珠宝不可工艺/破裂/分裂，同样自动关闭该排除项。
        /// </summary>
        public static void ApplyDefaultMetaFilters(ParsedItem item, TradeSearchOptions o)
        {
            if (o == null) return;
            o.GemLevelCap=0;
            o.MinItemLevel = 0;
            o.MinQuality = 0;
            o.MinRuneSockets = 0;
            o.CorruptedFilter = "auto";
            if (item == null) return;
            string rarity = item.Rarity ?? "";
            string cls = ((item.ItemClassEn ?? "") + " " + (item.ItemClassRaw ?? "")).ToLowerInvariant();
            bool nonGear = rarity == "Currency" || rarity == "Gem" || item.WaystoneTier > 0 || item.IsTablet
                || cls.IndexOf("currency", StringComparison.Ordinal) >= 0
                || cls.IndexOf("gem", StringComparison.Ordinal) >= 0
                || cls.IndexOf("waystone", StringComparison.Ordinal) >= 0
                || cls.IndexOf("tablet", StringComparison.Ordinal) >= 0
                || cls.IndexOf("logbook", StringComparison.Ordinal) >= 0
                || cls.IndexOf("fragment", StringComparison.Ordinal) >= 0
                || cls.IndexOf("uncut", StringComparison.Ordinal) >= 0
                || cls.IndexOf("breachstone", StringComparison.Ordinal) >= 0;
            if (nonGear)
            {
                o.ExcludeCraftedSplit = false;
                if(rarity=="Gem" && !(item.BaseTypeEn??"").StartsWith("Uncut ",StringComparison.OrdinalIgnoreCase)){o.MinQuality=Math.Max(0,item.Quality);o.MinRuneSockets=Math.Max(0,item.GemSockets);}
                return;
            }
            // 传奇珠宝不可工艺/破裂/分裂：自动关闭「未破裂/未分裂」排除
            if (rarity == "Unique" && IsJewelItem(item))
            {
                o.ExcludeCraftedSplit = false;
                return;
            }
            // 自身带破裂/分裂词缀或标记：自动关闭「未破裂/未分裂」排除，避免把同款分裂底子全部滤掉
            if (ItemHasFractured(item) || (item.HasCraftedMod && SpecialPricing.Key(item)=="time_lost_jewel"))
            {
                o.ExcludeCraftedSplit = false;
            }
            else
            {
                o.ExcludeCraftedSplit = true;
            }
            if (rarity == "Unique")
            {
                if (item.RuneSockets >= 2) o.MinRuneSockets = item.RuneSockets;
                if (item.Quality >= 20) o.MinQuality = item.Quality;
            }
        }

        /// <summary>当前物品是否为珠宝（英文 ItemClassEn 或中文 ItemClassRaw 均可识别）。</summary>
        public static bool IsJewelItem(ParsedItem item)
        {
            if (item == null) return false;
            string cls = (item.ItemClassEn ?? "").ToLowerInvariant();
            if (cls.IndexOf("jewel", StringComparison.Ordinal) >= 0) return true;
            string raw = item.ItemClassRaw ?? "";
            return raw.IndexOf("珠宝", StringComparison.Ordinal) >= 0 || raw.IndexOf("珠寶", StringComparison.Ordinal) >= 0;
        }

        /// <summary>
        /// POE2 Trade2 查询重写：
        ///  - 默认 status.option = securable（仅秒买）
        ///  - 黄装/蓝装按 type_filters.filters.category 大类查询（不再锁死底材/ilvl/DPS）
        ///  - 引路石使用 map_filters.filters.map_tier（POE2 trade2 无 waystone_tier，发送会被 HTTP 400 拒绝）
        ///  - 带 `|` 的选项词缀拆解为 {"id": base, "value": {"option": opt}}
        ///  - 负向/降低词缀（invert_value）写入 max 取负
        ///  - 伪词缀优先预选、小整数下限不为 0
        /// </summary>
        public static Dictionary<string, object> BuildTrade2Query(ParsedItem item, List<Dictionary<string, object>> modOverrides, TradeSearchOptions opts, TrilingualDict dict)
        {
            if (opts == null) opts = new TradeSearchOptions();
            Dictionary<string, object> query = new Dictionary<string, object>();
            Dictionary<string, object> status = new Dictionary<string, object>();
            status["option"] = string.IsNullOrEmpty(opts.StatusOption) ? "securable" : opts.StatusOption;
            query["status"] = status;

            bool isUnique = item.Rarity == "Unique";
            bool isRareOrMagic = item.Rarity == "Rare" || item.Rarity == "Magic";
            bool isWaystone = item.WaystoneTier > 0;
            bool isGem = item.Rarity == "Gem" || (!string.IsNullOrEmpty(item.ItemClassEn) && item.ItemClassEn.IndexOf("Gem", StringComparison.OrdinalIgnoreCase) >= 0);
            bool isCurrency = item.Rarity == "Currency";
            bool isTablet = item.IsTablet;
            string clsLower = (item.ItemClassEn ?? "").ToLowerInvariant();
            // P0-5：通货/碎片/引路石/石板/未切割宝石等非穿戴物，以及所有 Normal 白底，必须默认发送 query["type"]
            bool isNonGearType = isCurrency || isGem || isWaystone || isTablet
                || clsLower.IndexOf("currency", StringComparison.Ordinal) >= 0
                || clsLower.IndexOf("fragment", StringComparison.Ordinal) >= 0
                || clsLower.IndexOf("breachstone", StringComparison.Ordinal) >= 0
                || clsLower.IndexOf("tablet", StringComparison.Ordinal) >= 0
                || clsLower.IndexOf("waystone", StringComparison.Ordinal) >= 0
                || clsLower.IndexOf("logbook", StringComparison.Ordinal) >= 0
                || clsLower.IndexOf("uncut", StringComparison.Ordinal) >= 0;

            // D18-3：未鉴定暗金只有底材名（无传奇名）→ 只按 type + rarity:unique + identified:false + 基底词缀(implicit) 查询
            if (isUnique && !item.Unidentified && !string.IsNullOrEmpty(item.NameEn)) query["name"] = item.NameEn;
            if (isUnique && !string.IsNullOrEmpty(item.BaseTypeEn)) query["type"] = item.BaseTypeEn;

            Dictionary<string, object> filters = new Dictionary<string, object>();
            Dictionary<string, object> tfInner = new Dictionary<string, object>();

            if (isUnique)
            {
                // 暗金已固定 name + type
            }
            else if (isRareOrMagic && !isNonGearType)
            {
                // UseCategory 仅对 Rare / Magic 穿戴装备与珠宝默认生效
                string category = dict != null ? dict.ResolveTradeCategory(item.ItemClassEn) : "";
                if (opts.UseCategory && !opts.LockBaseType && !string.IsNullOrEmpty(category))
                {
                    Dictionary<string, object> cObj = new Dictionary<string, object>();
                    cObj["option"] = category;
                    tfInner["category"] = cObj;
                    // P2-4：此处原 `if (opts.LockBaseType ...)` 在 !opts.LockBaseType 分支内永远为 false（不可达死代码），已清理
                }
                else if (!string.IsNullOrEmpty(item.BaseTypeEn))
                {
                    query["type"] = item.BaseTypeEn;
                }
            }
            else
            {
                // 通货 / 宝石 / 碎片 / 引路石 / 石板 / 未切割宝石 / 所有 Normal 白底：精确 type 查询
                if (!string.IsNullOrEmpty(item.BaseTypeEn)) query["type"] = item.BaseTypeEn;
            }

            if (SpecialPricing.Key(item)=="time_lost_jewel"&&!string.IsNullOrEmpty(item.BaseTypeEn))query["type"]=item.BaseTypeEn;
            if (isRareOrMagic)
            {
                Dictionary<string, object> rObj = new Dictionary<string, object>();
                rObj["option"] = item.Rarity == "Magic" ? "magic" : "rare";
                tfInner["rarity"] = rObj;
            }
            else if (isUnique)
            {
                Dictionary<string, object> rObj = new Dictionary<string, object>();
                rObj["option"] = "unique";
                tfInner["rarity"] = rObj;
            }
            else if (item.Rarity == "Normal" && !isCurrency && !isGem)
            {
                Dictionary<string, object> rObj = new Dictionary<string, object>();
                rObj["option"] = "normal";
                tfInner["rarity"] = rObj;
            }
            // P0-7：≥物等 控件（优先）或旧的 LockItemLevel 开关
            int ilvlMin = opts.MinItemLevel > 0 ? opts.MinItemLevel : ((opts.LockItemLevel && isRareOrMagic) ? item.ItemLevel : 0);
            if (ilvlMin > 0)
            {
                Dictionary<string, object> ilvl = new Dictionary<string, object>();
                ilvl["min"] = ilvlMin;
                tfInner["ilvl"] = ilvl;
            }
            // v3.4：品质过滤按 Trade2 官方 schema 发送在 type_filters.filters.quality（misc_filters 下无 quality 键），
            // 保证官网页面与悬浮窗顶栏「品质」高亮开关 100% 一致。
            // P0-7：≥品质 仅在用户填写时发送（不再无条件锁死 quality.min）
            if (opts.MinQuality > 0 && !isCurrency)
            {
                tfInner["quality"] = MakeMinOnly(opts.MinQuality);
            }
            else if (!opts.RelaxedNoDerivedFilters && item.Quality > 20 && item.Rarity != "Rare" && !isCurrency && !isGem && !isWaystone && !isTablet
                && (item.QualityDps20 > 0 || item.Armour20 > 0 || item.Evasion20 > 0 || item.EnergyShield20 > 0))
            {
                // 参考 EE2（create-item-filters.ts）：品质 >20% 的武器/护甲/药剂（非稀有）默认要求不低于该品质；
                // 稀有装默认不勾选，避免把已完工的稀有成品锁死。
                tfInner["quality"] = MakeMinOnly(item.Quality);
            }
            if (tfInner.Count > 0)
            {
                Dictionary<string, object> typeFilters = new Dictionary<string, object>();
                typeFilters["filters"] = tfInner;
                filters["type_filters"] = typeFilters;
            }

            // Equipment filters (20% full-quality normalised): weapons -> dps/pdps/edps, armour -> ar/ev/es
            Dictionary<string, object> eqInner = new Dictionary<string, object>();
            bool useEq = opts.UseEquipmentFilters && !isUnique && !isCurrency && !isGem && !isWaystone && !isTablet;
            double totalForSearch=opts.QualityMode=="raw"?item.TotalDps:item.QualityDps20,physForSearch=opts.QualityMode=="raw"?item.PhysDps:item.PhysDps20,eleForSearch=opts.QualityMode=="raw"?item.EleDps:item.EleDps20;
            int arForSearch=opts.QualityMode=="raw"?item.Armour:item.Armour20,evForSearch=opts.QualityMode=="raw"?item.Evasion:item.Evasion20,esForSearch=opts.QualityMode=="raw"?item.EnergyShield:item.EnergyShield20;
            bool hasDpsFilter = false;
            bool hasDefenceFilter = false;
            if (useEq)
            {
                if (totalForSearch > 0)
                {
                    eqInner["dps"] = MakeMinOnly(ScaleDpsFilter(totalForSearch, opts.ValueFactor));
                    hasDpsFilter = true;
                    // P1-5：武器同时发送 pdps / edps（元素点伤不随品质折算）
                    if (physForSearch > 0) eqInner["pdps"] = MakeMinOnly(ScaleDpsFilter(physForSearch, opts.ValueFactor));
                    // P1-8：仅当 EleDps20 占总 DPS ≥ 15% 且 ≥ 20 时才附带 edps.min，避免纯物理武器因 2 点副元素伤被锁死
                    if (eleForSearch >= 20.0 && eleForSearch >= 0.15 * totalForSearch) eqInner["edps"] = MakeMinOnly(ScaleDpsFilter(eleForSearch, opts.ValueFactor));
                }
                if (arForSearch > 0)
                {
                    eqInner["ar"] = MakeMinOnly((int)Math.Floor(arForSearch * opts.ValueFactor));
                    hasDefenceFilter = true;
                }
                if (evForSearch > 0)
                {
                    eqInner["ev"] = MakeMinOnly((int)Math.Floor(evForSearch * opts.ValueFactor));
                    hasDefenceFilter = true;
                }
                if (esForSearch > 0)
                {
                    eqInner["es"] = MakeMinOnly((int)Math.Floor(esForSearch * opts.ValueFactor));
                    hasDefenceFilter = true;
                }
                if (item.Spirit > 0)
                {
                    eqInner["spirit"] = MakeMinOnly(item.Spirit);
                }
            }
            if(useEq && opts.MatchSpeedCrit){if(item.AttacksPerSecond>0)eqInner["aps"]=MakeMinOnly(ComputeMinThreshold(item.AttacksPerSecond,opts.ValueFactor));if(item.CritChance>0)eqInner["crit"]=MakeMinOnly(ComputeMinThreshold(item.CritChance,opts.ValueFactor));}
            // P0-7：≥插槽 仅在用户填写时发送，彻底移除无条件锁死 rune_sockets.min 的旧代码
            if (SpecialPricing.Key(item)=="widowhail" && item.RuneSockets>=2)
                eqInner["rune_sockets"]=MakeMinOnly(Math.Max(item.RuneSockets,opts.MinRuneSockets));
            else if (opts.MinRuneSockets > 0 && !isCurrency && !isGem)
            {
                eqInner["rune_sockets"] = MakeMinOnly(opts.MinRuneSockets);
            }
            if (opts.UsePseudo && !opts.RelaxedNoDerivedFilters && item.TotalSpirit>0 && (item.ItemClassEn??"").IndexOf("amulet",StringComparison.OrdinalIgnoreCase)>=0) eqInner["spirit"]=MakeMinOnly(ComputeMinThreshold(item.TotalSpirit,opts.ValueFactor));
            if (eqInner.Count > 0)
            {
                Dictionary<string, object> eqWrap = new Dictionary<string, object>();
                eqWrap["filters"] = eqInner;
                filters["equipment_filters"] = eqWrap;
            }

            // Misc filters (gem_level / gem_sockets / corrupted / identified / crafted / fractured_item)
            Dictionary<string, object> miscInner = new Dictionary<string, object>();
            if (item.AreaLevel>0 && (isTablet||clsLower.Contains("logbook")))miscInner["area_level"]=MakeMinOnly(item.AreaLevel);
            if (item.GemLevel > 0)
            {
                miscInner["gem_level"] = opts.GemLevelCap>0 ? new Dictionary<string,object>{{"min",1},{"max",opts.GemLevelCap}} : MakeMinOnly(item.GemLevel);
            }
            // v3.4 边界加固：插槽过滤按物品类型走不同 Trade2 schema 路径（以官方 /api/trade2/data/filters 为准）——
            //  - 普通装备/武器/护甲：equipment_filters.filters.rune_sockets（Augmentable Sockets）
            //  - 技能宝石：misc_filters.filters.gem_sockets（Gem Sockets），绝不与装备的 rune_sockets 混淆
            // 顶栏「插槽/宝石孔」胶囊对宝石读写 item.GemSockets 并复用 min_rune_sockets 选项；默认不隐式锁死（高亮=生效中）。
            if (isGem && opts.MinRuneSockets > 0)
            {
                miscInner["gem_sockets"] = MakeMinOnly(opts.MinRuneSockets);
            }
            // P0-5 / D18-2（EE2 corrupted.exact）：腐化筛选 —— "auto"（未手动选择→精确匹配物品自身状态：已腐化 true / 未腐化 false）| "any"（显式不限，绝不发 misc_filters.corrupted）| "yes" → true | "no" → false
            string corrFilter = (opts.CorruptedFilter ?? "auto").Trim().ToLowerInvariant();
            string corrOption = "";
            if (corrFilter == "yes" || corrFilter == "true" || corrFilter == "corrupted") corrOption = "true";
            else if (corrFilter == "no" || corrFilter == "false") corrOption = "false";
            else if (corrFilter == "auto" && !isCurrency) corrOption = item.Corrupted ? "true" : "false";
            // corrFilter == "any" → 显式不限：绝不发送 corrupted 过滤（即使物品已腐化）
            if (corrOption.Length > 0)
            {
                Dictionary<string, object> corr = new Dictionary<string, object>();
                corr["option"] = corrOption;
                miscInner["corrupted"] = corr;
            }
            // 参考 Exiled Exchange 2：腐化物品进一步区分「双瓦 / 圣化」，避免普通腐化装与双瓦/圣化装混在一起
            if (corrOption == "true")
            {
                Dictionary<string, object> twice = new Dictionary<string, object>();
                twice["option"] = item.TwiceCorrupted ? "true" : "false";
                miscInner["twice_corrupted"] = twice;
                Dictionary<string, object> sanc = new Dictionary<string, object>();
                sanc["option"] = item.Sanctified ? "true" : "false";
                miscInner["sanctified"] = sanc;
            }
            else if (item.Sanctified && !isCurrency)
            {
                Dictionary<string, object> sanc = new Dictionary<string, object>();
                sanc["option"] = "true";
                miscInner["sanctified"] = sanc;
            }
            // 参考 EE2：普通/魔法/稀有装备默认排除「镜像」复制品（镜像装备不可再改，且价格口径不同）
            if (!item.Mirrored && (item.Rarity == "Normal" || item.Rarity == "Magic" || item.Rarity == "Rare"))
            {
                Dictionary<string, object> mir = new Dictionary<string, object>();
                mir["option"] = "false";
                miscInner["mirrored"] = mir;
            }
            if (item.Unidentified)
            {
                Dictionary<string, object> ident = new Dictionary<string, object>();
                ident["option"] = "false";
                miscInner["identified"] = ident;
            }
            // 顶栏「未破裂/未分裂」：排除带工艺词缀（crafted）与破裂标记（fractured_item）的同类物品。
            // v3.4 边界加固依据（官方 /api/trade2/data/filters 实测 schema）：
            //  - misc_filters.crafted（Crafted）仅表示物品带工艺词缀，与符文/魂核插槽（equipment_filters.rune_sockets
            //    "Augmentable Sockets"）、技能宝石孔（misc_filters.gem_sockets "Gem Sockets"）及附魔（enchant 词缀）
            //    是互不重叠的独立字段，因此 crafted=false 不会误伤已插符文/魂核或带正常附魔的在售成品；
            //  - misc_filters.fractured_item（Fractured）表示物品带破裂标记；若当前物品自身就是破裂/分裂底子，
            //    跳过该排除（ApplyDefaultMetaFilters 也会自动关闭整项开关），避免把同款分裂底子全部过滤掉导致 0 命中；
            //  - Trade2 schema 只有 fractured_item，没有独立 split 字段（split 物品只体现为自身标记，不发送 split 过滤）；
            //  - 传奇珠宝 / 通货 / 技能宝石 / 引路石 / 石板不可破裂/分裂（传奇珠宝也不可工艺），自动跳过整个过滤，
            //    绝不发送无效筛选导致首查 0 命中。
            bool isJewelForClean = clsLower.IndexOf("jewel", StringComparison.Ordinal) >= 0
                || (item.ItemClassRaw ?? "").IndexOf("珠宝", StringComparison.Ordinal) >= 0
                || (item.ItemClassRaw ?? "").IndexOf("珠寶", StringComparison.Ordinal) >= 0;
            bool skipCraftedSplit = isUnique && isJewelForClean;
            if (opts.ExcludeCraftedSplit && !isCurrency && !isGem && !isWaystone && !isTablet && !skipCraftedSplit)
            {
                Dictionary<string, object> crafted = new Dictionary<string, object>();
                crafted["option"] = "false";
                miscInner["crafted"] = crafted;
                if (!ItemHasFractured(item))
                {
                    Dictionary<string, object> fracturedItem = new Dictionary<string, object>();
                    fracturedItem["option"] = "false";
                    miscInner["fractured_item"] = fracturedItem;
                }
            }
            if (miscInner.Count > 0)
            {
                Dictionary<string, object> miscWrap = new Dictionary<string, object>();
                miscWrap["filters"] = miscInner;
                filters["misc_filters"] = miscWrap;
            }

            // POE2 trade2 的引路石阶位过滤器是 map_filters.filters.map_tier（2026-12 实测：waystone_tier 会返回
            // HTTP 400 Invalid filter: waystone_tier，导致所有引路石查价被接口拒绝 → 降级为查不到）
            if (isWaystone)
            {
                Dictionary<string, object> mapInner = new Dictionary<string, object>();
                Dictionary<string, object> wt = new Dictionary<string, object>();
                wt["min"] = item.WaystoneTier;
                mapInner["map_tier"] = wt;
                Dictionary<string, object> mapWrap = new Dictionary<string, object>();
                mapWrap["filters"] = mapInner;
                filters["map_filters"] = mapWrap;
            }
            var tradeFilters=new Dictionary<string,object>();
            if(opts.CurrencyMode!="equivalent")tradeFilters["price"]=new Dictionary<string,object>{{"option",opts.CurrencyMode}};
            string indexed=opts.IndexedWindow=="1d"?"1day":opts.IndexedWindow=="3d"?"3days":opts.IndexedWindow=="7d"?"1week":"";
            if(indexed!="")tradeFilters["indexed"]=new Dictionary<string,object>{{"option",indexed}};
            if(tradeFilters.Count>0)filters["trade_filters"]=new Dictionary<string,object>{{"filters",tradeFilters}};
            query["filters"] = filters;

            // Stats group
            List<Dictionary<string, object>> statFilters = new List<Dictionary<string, object>>();
            if (modOverrides != null)
            {
                for (int i = 0; i < modOverrides.Count; i++)
                {
                    Dictionary<string, object> ov = modOverrides[i];
                    if (ov == null) continue;
                    string rawId = ov.ContainsKey("id") && ov["id"] != null ? ov["id"].ToString() : "";
                    if (string.IsNullOrEmpty(rawId)) continue;
                    bool enabled = true;
                    if (ov.ContainsKey("enabled") && ov["enabled"] != null)
                    {
                        try { enabled = Convert.ToBoolean(ov["enabled"]); } catch { enabled = true; }
                    }
                    if (!enabled) continue;
                    // P0-4：opts.UsePseudo == false 时强制跳过所有 pseudo.* 过滤（手动 ov 里的伪词缀残余不再复活）
                    if (!opts.UsePseudo && rawId.StartsWith("pseudo.", StringComparison.OrdinalIgnoreCase)) continue;
                    string id = rawId;
                    Dictionary<string, object> f = new Dictionary<string, object>();
                    string optVal = "";
                    bool hasOpt = ov.ContainsKey("option") && ov["option"] != null && ov["option"].ToString() != "";
                    if (hasOpt) optVal = ov["option"].ToString();
                    bool ovInvert = false;
                    if (ov.ContainsKey("invert") && ov["invert"] != null)
                    {
                        try { ovInvert = Convert.ToBoolean(ov["invert"]); } catch { ovInvert = false; }
                    }
                    else
                    {
                        // P0-8：前端未显式传 invert 时从 item.Mods 回退继承 InvertValue（双保险，负向词缀绝不写成 min 正向）
                        ovInvert = InheritInvertFromItem(item, rawId, ov);
                    }
                    int bar = id.IndexOf('|');
                    if (bar > 0)
                    {
                        optVal = id.Substring(bar + 1);
                        id = id.Substring(0, bar);
                    }
                    f["id"] = id;
                    f["disabled"] = false;
                    Dictionary<string, object> valObj = new Dictionary<string, object>();
                    // D18-1：范围搜索（同档比价）在手动重查路径同样生效 —— 按 override.index 回指 item.Mods 取 (RollMin, RollMax)
                    // 新需求：锁死 Min 的超上限/核心高 Roll 词缀（前端携带 locked:true 或后端 MinLocked）绝不被档位范围覆盖，
                    // 玩家手填 266 必须原样写入 value.min=266（不能退回 150~250）。
                    bool ovLocked = false;
                    if (ov.ContainsKey("locked") && ov["locked"] != null)
                    {
                        try { ovLocked = Convert.ToBoolean(ov["locked"]); } catch { ovLocked = false; }
                    }
                    ParsedMod rangeMod = null;
                    if (!ovLocked && opts.SearchStatRange && string.IsNullOrEmpty(optVal) && ov.ContainsKey("index") && ov["index"] != null)
                    {
                        int oi;
                        if (int.TryParse(ov["index"].ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out oi)
                            && oi >= 0 && oi < item.Mods.Count) rangeMod = item.Mods[oi];
                        if (rangeMod != null && rangeMod.MinLocked) rangeMod = null;
                    }
                    if (!string.IsNullOrEmpty(optVal))
                    {
                        valObj = MakeOptionValue(optVal);
                        if(id=="explicit.stat_448592698"){double rank;object vr;if(ov.TryGetValue("min",out vr)&&double.TryParse(Convert.ToString(vr,CultureInfo.InvariantCulture),NumberStyles.Float,CultureInfo.InvariantCulture,out rank)&&rank>0)valObj["min"]=rank;}
                    }
                    else if (rangeMod != null && rangeMod.RollMin.HasValue && rangeMod.RollMax.HasValue && rangeMod.RollMax.Value > rangeMod.RollMin.Value)
                    {
                        if (ovInvert || rangeMod.InvertValue)
                        {
                            valObj["min"] = -rangeMod.RollMax.Value;
                            valObj["max"] = -rangeMod.RollMin.Value;
                        }
                        else
                        {
                            valObj["min"] = rangeMod.RollMin.Value;
                            valObj["max"] = rangeMod.RollMax.Value;
                        }
                    }
                    else
                    {
                        bool hasMin = ov.ContainsKey("min") && ov["min"] != null && ov["min"].ToString() != "";
                        bool hasMax = ov.ContainsKey("max") && ov["max"] != null && ov["max"].ToString() != "";
                        // P1-5 / P2-4：手动重查正确遵守 InvertValue —— 负向词缀把玩家填写的正向幅度阈值提交为负数上限；
                        // 同时填写 min+max 时取反并互换：min=10,max=20（幅度区间 10~20）→ {"min":-20,"max":-10}
                        if (ovInvert)
                        {
                            double invMin = 0, invMax = 0;
                            bool okMin = hasMin && double.TryParse(ov["min"].ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out invMin);
                            bool okMax = hasMax && double.TryParse(ov["max"].ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out invMax);
                            if (okMin && okMax)
                            {
                                double lo = Math.Min(Math.Abs(invMin), Math.Abs(invMax));
                                double hi = Math.Max(Math.Abs(invMin), Math.Abs(invMax));
                                valObj["min"] = -hi;
                                valObj["max"] = -lo;
                            }
                            else if (okMin) valObj["max"] = -Math.Abs(invMin);
                            else if (okMax) valObj["min"] = -Math.Abs(invMax);
                        }
                        else
                        {
                            if (hasMin)
                            {
                                double dmin;
                                if (double.TryParse(ov["min"].ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out dmin)) valObj["min"] = dmin;
                            }
                            if (hasMax)
                            {
                                double dmax;
                                if (double.TryParse(ov["max"].ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out dmax)) valObj["max"] = dmax;
                            }
                        }
                    }
                    if (valObj.Count > 0) f["value"] = valObj;
                    statFilters.Add(f);
                }
            }
            else if (item.Rarity == "Rare" || item.Rarity == "Magic")
            {
                // P0-6：仅预选高汇总伪词缀，且下限按 opts.ValueFactor（默认 0.85，放宽 0.70）缩放
                HashSet<string> selectedPseudo = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                if (opts.UsePseudo && item.PseudoMods != null)
                {
                    foreach (KeyValuePair<string, double> pk in opts.IncludeRunes ? item.PseudoWithRunes : item.PseudoMods)
                    {
                        if (pk.Value <= 0 || !PreferredForSearch(pk.Key,opts.ResistMode)) continue;
                        double pMin = ComputeMinThreshold(pk.Value, opts.ValueFactor);
                        if (pMin <= 0) continue;
                        Dictionary<string, object> pf = new Dictionary<string, object>();
                        pf["id"] = pk.Key;
                        pf["disabled"] = false;
                        pf["value"] = MakeMinOnly(pMin);
                        statFilters.Add(pf);
                        selectedPseudo.Add(pk.Key);
                    }
                }
                for (int i = 0; i < item.Mods.Count; i++)
                {
                    ParsedMod m = item.Mods[i];
                    if (string.IsNullOrEmpty(m.TradeStatId)) continue;
                    // D18-4/5：工艺（crafted）/亵渎（desecrated）等特殊类别非 T1/T2 默认禁用（要搜只能走 modOverrides 手动勾选）
                    bool highTier = IsHighTierMod(m);
                    if (IsDefaultDisabledCategory(m.Category) && !highTier && !(m.Selected && SpecialPricing.Key(item)=="time_lost_jewel")) continue;
                    // v3.3.0：默认只按自动勾选的高价值 2~3 条词缀查询（不再把未勾选的 T1/T2 全量塞进查询）
                    if (string.Equals(m.Category,"rune",StringComparison.OrdinalIgnoreCase)) continue;
                    if (opts.UsePseudo && item.TotalSpirit>0 && (item.ItemClassEn??"").IndexOf("amulet",StringComparison.OrdinalIgnoreCase)>=0 && IsFlatSpirit(m)) continue;
                    if (!m.Selected && !opts.IncludeLowValueMods) continue;
                    // 自动取消勾选被已选高汇总伪词缀覆盖的单条基础抗性/生命/护盾/属性显性词缀，杜绝重复 AND 锁死
                    if (selectedPseudo.Count > 0 && IsModCoveredByPseudo(m, selectedPseudo)) continue;
                    // equipment_filters（DPS / 护甲 / 闪避 / 护盾）生效时抑制对应本地词缀避免双重叠加
                    if ((hasDpsFilter || hasDefenceFilter) && IsModSuppressedByEquipmentFilters(m, hasDpsFilter, hasDefenceFilter)) continue;
                    AppendModStatFilter(statFilters, m, opts);
                }
            }
            else if (isUnique && item.Unidentified)
            {
                // D18-3（EE2 未鉴定暗金 implicit-only）：未鉴定暗金看不到传奇名与显性词缀，只能按 type + rarity:unique + identified:false + 基底词缀(implicit) 查询
                for (int i = 0; i < item.Mods.Count; i++)
                {
                    ParsedMod m = item.Mods[i];
                    if (!string.Equals(m.Category, "implicit", StringComparison.OrdinalIgnoreCase)) continue;
                    if (string.IsNullOrEmpty(m.TradeStatId)) continue;
                    AppendModStatFilter(statFilters, m, opts);
                }
            }
            else if (isUnique)
            {
                // 新需求（根因修复）：已鉴定传奇默认不再发送空 stats —— 否则只按 name+type+rarity 查询，
                // 会返回全服所有同名暗金（如遗孀之雹 514 条 7C）。这里按自动勾选结果（超上限/核心高 Roll，
                // 符文词缀恒不勾选）生成 stat filters，超上限词缀 min 直接锁死为实际 value（266，不 ×0.85）。
                for (int i = 0; i < item.Mods.Count; i++)
                {
                    ParsedMod m = item.Mods[i];
                    if (!m.Selected) continue;
                    if (string.Equals(m.Category, "rune", StringComparison.OrdinalIgnoreCase)) continue;
                    if (string.IsNullOrEmpty(m.TradeStatId)) continue;
                    AppendModStatFilter(statFilters, m, opts);
                }
            }

            // These options are published as complete stat IDs and used verbatim by calibrated Trade2 queries.
            // Normalize after both automatic selection and manual overrides, including relaxation.
            foreach (var filter in statFilters) {
                string id=PriceEngine.S(filter,"id");
                if (id!="explicit.stat_264262054" && id!="explicit.stat_3891355829") continue;
                object v;
                if(!filter.TryGetValue("value",out v))continue;
                string optionId=PriceEngine.S(v as Dictionary<string,object>,"option");
                if (optionId.Length==0)continue;
                filter["id"]=id+"|"+optionId;
                filter.Remove("value");
            }
            Dictionary<string, object> statGroup = new Dictionary<string, object>();
            statGroup["type"] = "and";
            statGroup["filters"] = statFilters;
            if (SpecialPricing.Key(item)=="heart_of_the_well" && item.LimitedTo==1 && statFilters.Count>=3) {
                statGroup["type"]="count";
                statGroup["value"]=MakeMinOnly(2);
            }
            query["stats"] = new object[] { statGroup };

            Dictionary<string, object> sort = new Dictionary<string, object>();
            sort["price"] = "asc";

            Dictionary<string, object> root = new Dictionary<string, object>();
            root["query"] = query;
            root["sort"] = sort;
            return root;
        }

        /// <summary>
        /// D18-1/3：把单条 ParsedMod 追加为 trade2 stat filter。
        /// opts.SearchStatRange 且词缀文本带 (min-max) 档位范围时提交 {min:RollMin, max:RollMax}（负向词缀取反为 {min:-RollMax, max:-RollMin}），
        /// 用于「同档比价」（排除更高档位挂牌拉高/拉低均价）；未开启时保持原 min = 现值 × ValueFactor。
        /// </summary>
        private static void AppendModStatFilter(List<Dictionary<string, object>> statFilters, ParsedMod m, TradeSearchOptions opts)
        {
            if (statFilters == null || m == null) return;
            Dictionary<string, object> f = new Dictionary<string, object>();
            string baseId = string.IsNullOrEmpty(m.StatIdBase) ? m.TradeStatId : m.StatIdBase;
            int bar = baseId.IndexOf('|');
            string optVal = m.OptionValue;
            if (bar > 0)
            {
                if (string.IsNullOrEmpty(optVal)) optVal = baseId.Substring(bar + 1);
                baseId = baseId.Substring(0, bar);
            }
            f["id"] = baseId;
            f["disabled"] = false;
            // 锁死词缀（传奇超上限 / 核心高 Roll）：默认（比例 100%）min 直接取实际 value（如 266 / 12），禁止自动 ×0.85 放宽，
            // 也不走档位范围（266 已超出 150~250）。仅当用户主动拖动比例滑块（ValueFactor < 100%）或 0 命中阶梯放宽时才按比例缩放。
            bool lockToValue = m.MinLocked && m.PrimaryValue != 0 && (opts == null || opts.ValueFactor >= 0.9999);
            if (!string.IsNullOrEmpty(optVal))
            {
                var option=MakeOptionValue(optVal);
                if(baseId=="explicit.stat_448592698" && m.PrimaryValue>0)option["min"]=m.PrimaryValue;
                f["value"] = option;
            }
            else if (lockToValue)
            {
                Dictionary<string, object> lv = new Dictionary<string, object>();
                if (m.InvertValue) lv["max"] = -Math.Abs(m.PrimaryValue);
                else lv[ThresholdKind(m)=="penalty_max"?"max":"min"] = m.PrimaryValue;
                f["value"] = lv;
            }
            // 边界修复：MinLocked 词缀在 ValueFactor < 100% 且开启范围搜索时，也必须走下方按比例缩放分支，
            // 绝不能被 RollMin~RollMax 档位范围覆盖（例如 266 在 70% 时应为 186.2，而不是退回 150~250）。
            else if (opts != null && opts.SearchStatRange && !m.MinLocked && m.RollMin.HasValue && m.RollMax.HasValue && m.RollMax.Value > m.RollMin.Value)
            {
                Dictionary<string, object> rv = new Dictionary<string, object>();
                if (m.InvertValue)
                {
                    rv["min"] = -m.RollMax.Value;
                    rv["max"] = -m.RollMin.Value;
                }
                else
                {
                    rv["min"] = m.RollMin.Value;
                    rv["max"] = m.RollMax.Value;
                }
                f["value"] = rv;
            }
            else if (m.PrimaryValue != 0)
            {
                Dictionary<string, object> v = new Dictionary<string, object>();
                double vf = opts != null ? opts.ValueFactor : 1.0;
                if (m.InvertValue)
                {
                    v["max"] = ScaleBound(-Math.Abs(m.PrimaryValue),vf,true,IsDiscrete(m));
                }
                else
                {
                    bool upper=ThresholdKind(m)=="penalty_max";v[upper?"max":"min"] = ScaleBound(m.PrimaryValue,vf,upper,IsDiscrete(m));
                }
                f["value"] = v;
            }
            else
            {
                // boolean / flag stats (e.g. cannot be frozen) still usable without value
            }
            statFilters.Add(f);
        }

        /// <summary>自动放宽最大层级（0 = 原始查询；1..RelaxMaxLevel 为严格梯度降级）。</summary>
        public const int RelaxMaxLevel = 7;

        /// <summary>
        /// 0 命中自动阶梯放宽（严格梯度降级，禁止一步砍词缀）：
        ///   level 1        ：交易状态单调放宽（securable / onlineleague → available）
        ///   level 2 (阶段1)：保留全部已选词缀，仅将数值下限放宽至 80%
        ///   level 3 (阶段1)：保留全部已选词缀，仅将数值下限放宽至 60%
        ///   level 4 (阶段1)：保留全部已选词缀，清空数值下限（只匹配词缀存在）
        ///   level 5 (阶段2)：移除非关键装备筛选（DPS/三防、物等、品质、插槽、未破裂/未分裂）
        ///   level 6 (阶段3)：仅减少 1 条低权重/低 roll 非核心词缀；传奇/全随机词缀若被迫删核心词缀则输出醒目警示
        ///   level 7 (最终) ：全部交易状态 + 取消伪词缀 + 不再限制词缀（仅保留大类/底材与稀有度）
        /// 旧 6 参重载保持兼容，额外诊断信息由 BuildRelaxedTrade2QueryEx 输出。
        /// </summary>
        public static Dictionary<string, object> BuildRelaxedTrade2Query(ParsedItem item, List<Dictionary<string, object>> modOverrides, TradeSearchOptions opts, TrilingualDict dict, int relaxLevel, out string reason)
        {
            string warning;
            Dictionary<string, object> relaxInfo;
            return BuildRelaxedTrade2QueryEx(item, modOverrides, opts, dict, relaxLevel, out reason, out warning, out relaxInfo);
        }

        public static Dictionary<string, object> BuildRelaxedTrade2QueryEx(ParsedItem item, List<Dictionary<string, object>> modOverrides, TradeSearchOptions opts, TrilingualDict dict, int relaxLevel, out string reason, out string warning, out Dictionary<string, object> relaxInfo)
        {
            TradeSearchOptions ro = CloneTradeOptions(opts);
            reason = "";
            warning = "";
            relaxInfo = new Dictionary<string, object>();
            int level = Math.Max(0, relaxLevel);
            double baseFactor = opts != null && opts.ValueFactor > 0 ? Math.Min(1.0, opts.ValueFactor) : 1.0;
            if (ro.ValueFactor <= 0 || ro.ValueFactor > 1.0) ro.ValueFactor = baseFactor;
            bool isUnique = item != null && item.Rarity == "Unique";
            bool isCurrency = item != null && item.Rarity == "Currency";
            bool isGem = item != null && (item.Rarity == "Gem" || (!string.IsNullOrEmpty(item.ItemClassEn) && item.ItemClassEn.IndexOf("Gem", StringComparison.OrdinalIgnoreCase) >= 0));
            bool isWaystone = item != null && item.WaystoneTier > 0;
            bool isTablet = item != null && item.IsTablet;
            List<Dictionary<string, object>> ov = modOverrides;
            List<Dictionary<string, object>> removedMods = new List<Dictionary<string, object>>();
            List<string> ignoredFilters = new List<string>();

            // 交易状态单调放宽：securable / onlineleague / online → available，绝不把 available/any 反向缩窄
            string statusBefore = ro.StatusOption ?? "";
            string statusReason = "";
            if (level >= 1)
            {
                if (string.Equals(ro.StatusOption, "securable", StringComparison.OrdinalIgnoreCase))
                {
                    ro.StatusOption = "available";
                    statusReason = "交易状态由「即刻交易」放宽为「即刻+在线」";
                }
                else if (string.Equals(ro.StatusOption, "onlineleague", StringComparison.OrdinalIgnoreCase)
                    || string.Equals(ro.StatusOption, "online", StringComparison.OrdinalIgnoreCase))
                {
                    ro.StatusOption = "available";
                    statusReason = "交易状态由「仅在线」放宽为「即刻+在线」";
                }
                else if (string.Equals(ro.StatusOption, "available", StringComparison.OrdinalIgnoreCase))
                {
                    statusReason = "交易状态已是「即刻+在线」，保持不变";
                }
                else
                {
                    statusReason = "交易状态已是「全部」，保持不变";
                }
            }

            bool boundsCleared = level >= 4;
            bool stage2 = level >= 5;
            bool stage3 = level >= 6;
            bool ultimate = level >= 7;

            if (level <= 1)
            {
                reason = statusReason;
                FillRelaxInfo(relaxInfo, level, 1, reason, ro.StatusOption ?? "", ro.ValueFactor, false, removedMods, ignoredFilters, false, false, "");
                return BuildTrade2Query(item, ov, ro, dict);
            }

            // 放宽后不再走「同档范围搜索」（范围上限会锁死高 roll 区间，与放宽数值下限相冲突）
            ro.SearchStatRange = false;

            // 基础覆盖列表：统一按用户原始 ValueFactor 生成，阶段 1 再按目标系数缩放
            if (ov == null && item != null)
            {
                ov = BuildInitialOverrides(item, ro, dict);
            }

            string stageReason = "";
            if (ultimate)
            {
                ro.StatusOption = "any";
                ro.ValueFactor = Math.Min(baseFactor, 0.50);
                ro.UseEquipmentFilters = false;
                ro.UsePseudo = false;
                ro.IncludeLowValueMods = true;
                ro.MinItemLevel = 0;
                ro.MinQuality = 0;
                ro.MinRuneSockets = 0;
                ro.LockItemLevel = false;
                ro.CorruptedFilter = "any";
                ro.ExcludeCraftedSplit = false;
                ro.RelaxedNoDerivedFilters = true;
                ov = new List<Dictionary<string, object>>();
                stageReason = "最终降级：放宽为全部交易状态、仅保留大类与稀有度（不再限制词缀）";
                ignoredFilters.Add("all_mods");
            }
            else
            {
                // ---------- 阶段 1：保留全部已选词缀，仅逐步降低数值下限 ----------
                if (level == 2 || level == 3)
                {
                    double target = level == 2 ? 0.80 : 0.60;
                    if (target < baseFactor - 0.0001)
                    {
                        if (modOverrides == null)
                        {
                            // 直接用目标系数生成初始覆盖，避免「先 100% 再乘系数」产生二次取整误差
                            TradeSearchOptions tmp = CloneTradeOptions(ro);
                            tmp.ValueFactor = target;
                            ov = BuildInitialOverrides(item, tmp, dict);
                        }
                        else
                        {
                            ov = ScaleOverridesToFactor(ov, baseFactor, target, item);
                        }
                        ro.ValueFactor = target;
                    }
                    else
                    {
                        // 用户已手动把滑块调到更低的系数：绝不反向收紧
                        ro.ValueFactor = baseFactor;
                    }
                    stageReason = "阶段 1：保留全部已选词缀，数值下限放宽至 " + (level == 2 ? "80%" : "60%");
                }
                else if (level >= 4)
                {
                    double target = Math.Min(baseFactor, 0.60);
                    ro.ValueFactor = target;
                    if (modOverrides == null)
                    {
                        TradeSearchOptions tmp = CloneTradeOptions(ro);
                        tmp.ValueFactor = target;
                        ov = BuildInitialOverrides(item, tmp, dict);
                    }
                    // 清空 min/max：保留词缀本身（只匹配词缀存在），绝不删除任何已选词缀
                    ov = ClearOverrideBounds(ov);
                    stageReason = "阶段 1：保留全部已选词缀，清空数值下限（仅匹配词缀存在）";
                }

                // ---------- 阶段 2：移除非关键装备筛选 ----------
                if (stage2)
                {
                    bool hadEquipment = opts == null || opts.UseEquipmentFilters;
                    bool hadIlvl = opts != null && opts.MinItemLevel > 0;
                    bool hadQuality = opts != null && opts.MinQuality > 0;
                    bool hadSockets = opts != null && opts.MinRuneSockets > 0;
                    bool hadClean = opts != null && opts.ExcludeCraftedSplit;
                    bool derivedQuality = item != null && item.Quality > 20 && item.Rarity != "Rare"
                        && !isCurrency && !isGem && !isWaystone && !isTablet
                        && (item.QualityDps20 > 0 || item.Armour20 > 0 || item.Evasion20 > 0 || item.EnergyShield20 > 0);
                    ro.UseEquipmentFilters = false;
                    ro.MinItemLevel = 0;
                    ro.MinQuality = 0;
                    ro.MinRuneSockets = 0;
                    ro.LockItemLevel = false;
                    ro.ExcludeCraftedSplit = false;
                    ro.RelaxedNoDerivedFilters = true;
                    // 只把原本真正生效的筛选记入 ignored_filters（UI 据此给出「已忽略」视觉态）
                    if (hadEquipment && !isUnique && !isCurrency && !isGem && !isWaystone && !isTablet) ignoredFilters.Add("equipment_filters");
                    if (hadIlvl) ignoredFilters.Add("min_item_level");
                    if (hadQuality || derivedQuality) ignoredFilters.Add("min_quality");
                    if (hadSockets && SpecialPricing.Key(item)!="widowhail") ignoredFilters.Add("min_rune_sockets");
                    if (hadClean) ignoredFilters.Add("exclude_crafted_split");
                    stageReason = "阶段 2：移除非关键装备筛选（DPS/三防、物等、品质、插槽、未破裂/未分裂）";
                }

                // ---------- 阶段 3：仅减少 1 条低权重/低 roll（非核心）词缀 ----------
                if (stage3)
                {
                    bool droppedCore = false;
                    string droppedText = "";
                    int droppedModIdx = -1;
                    int enabledCount = CountEnabledOverrides(ov);
                    if (enabledCount > 1)
                    {
                        int dropIdx = FindLowestValueOverrideIndex(ov, item, out droppedCore, out droppedText, out droppedModIdx);
                        if (dropIdx >= 0 && dropIdx < ov.Count)
                        {
                            Dictionary<string, object> dropped = ov[dropIdx];
                            List<Dictionary<string, object>> kept = new List<Dictionary<string, object>>();
                            for (int i = 0; i < ov.Count; i++)
                            {
                                if (i != dropIdx) kept.Add(ov[i]);
                            }
                            ov = kept;
                            Dictionary<string, object> rm = new Dictionary<string, object>();
                            rm["index"] = droppedModIdx;
                            rm["id"] = dropped != null && dropped.ContainsKey("id") && dropped["id"] != null ? dropped["id"].ToString() : "";
                            rm["text"] = droppedText;
                            rm["core"] = droppedCore;
                            removedMods.Add(rm);
                            stageReason = "阶段 3：减少 1 条" + (droppedCore ? "核心" : "低权重/非核心") + "词缀（" + droppedText + "）";
                            if (droppedCore)
                            {
                                warning = "已丢弃核心词缀：" + droppedText + "，当前报价仅供参考";
                            }
                        }
                        else
                        {
                            stageReason = "阶段 3：未找到可移除的词缀条件";
                        }
                    }
                    else
                    {
                        stageReason = "阶段 3：仅剩 " + enabledCount + " 条启用词缀，不再减少词缀";
                    }
                }
            }

            if (level >= 1 && !string.IsNullOrEmpty(statusReason) && !string.Equals(statusBefore, ro.StatusOption, StringComparison.OrdinalIgnoreCase))
            {
                reason = statusReason + "；" + stageReason;
            }
            else
            {
                reason = stageReason;
            }
            if (string.IsNullOrEmpty(reason)) reason = "自动放宽查询条件";

            bool coreDropped = false;
            for (int i = 0; i < removedMods.Count; i++)
            {
                object cObj = removedMods[i].ContainsKey("core") ? removedMods[i]["core"] : null;
                if (cObj is bool && (bool)cObj) { coreDropped = true; break; }
            }
            int stage = level <= 4 ? 1 : (level == 5 ? 2 : (level == 6 ? 3 : 4));
            FillRelaxInfo(relaxInfo, level, stage, reason, ro.StatusOption ?? "", ro.ValueFactor, boundsCleared || ultimate, removedMods, ignoredFilters, coreDropped, ultimate, warning);
            return BuildTrade2Query(item, ov, ro, dict);
        }

        private static void FillRelaxInfo(Dictionary<string, object> info, int level, int stage, string reason, string statusOption, double effectiveFactor, bool boundsCleared, List<Dictionary<string, object>> removedMods, List<string> ignoredFilters, bool coreDropped, bool droppedAllMods, string warning)
        {
            if (info == null) return;
            info["level"] = level;
            info["stage"] = stage;
            info["reason"] = reason ?? "";
            info["status_option"] = statusOption ?? "";
            info["effective_value_factor"] = effectiveFactor;
            info["bounds_cleared"] = boundsCleared;
            info["removed_mods"] = removedMods ?? new List<Dictionary<string, object>>();
            info["ignored_filters"] = ignoredFilters ?? new List<string>();
            info["core_dropped"] = coreDropped;
            info["dropped_all_mods"] = droppedAllMods;
            if (!string.IsNullOrEmpty(warning)) info["warning"] = warning;
        }

        private static TradeSearchOptions CloneTradeOptions(TradeSearchOptions opts)
        {
            TradeSearchOptions ro = new TradeSearchOptions();
            if (opts == null) return ro;
            ro.IncludeRunes=opts.IncludeRunes;ro.GemLevelCap=opts.GemLevelCap;
            ro.QualityMode=opts.QualityMode;ro.ResistMode=opts.ResistMode;ro.CurrencyMode=opts.CurrencyMode;ro.IndexedWindow=opts.IndexedWindow;ro.HideSuspects=opts.HideSuspects;ro.MatchSpeedCrit=opts.MatchSpeedCrit;
            ro.StatusOption = opts.StatusOption;
            ro.UseCategory = opts.UseCategory;
            ro.LockBaseType = opts.LockBaseType;
            ro.LockItemLevel = opts.LockItemLevel;
            ro.UseEquipmentFilters = opts.UseEquipmentFilters;
            ro.UsePseudo = opts.UsePseudo;
            ro.IncludeLowValueMods = opts.IncludeLowValueMods;
            ro.ValueFactor = opts.ValueFactor;
            ro.SearchStatRange = opts.SearchStatRange;
            ro.MinItemLevel = opts.MinItemLevel;
            ro.MinQuality = opts.MinQuality;
            ro.MinRuneSockets = opts.MinRuneSockets;
            ro.CorruptedFilter = opts.CorruptedFilter;
            ro.ExcludeCraftedSplit = opts.ExcludeCraftedSplit;
            ro.RelaxedNoDerivedFilters = opts.RelaxedNoDerivedFilters;
            return ro;
        }

        private static List<Dictionary<string, object>> ScaleOverridesToFactor(List<Dictionary<string, object>> ov, double fromFactor, double toFactor, ParsedItem item)
        {
            if (ov == null) return null;
            if (fromFactor <= 0) fromFactor = 1.0;
            if (toFactor >= fromFactor - 0.0001) return ov;
            double ratio = toFactor / fromFactor;
            if (ratio >= 0.9999) return ov;
            List<Dictionary<string, object>> scaled = new List<Dictionary<string, object>>();
            for (int i = 0; i < ov.Count; i++) scaled.Add(ScaleOverrideThreshold(ov[i], ratio, item));
            return scaled;
        }

        /// <summary>阶段 1 清空下限：保留词缀 id/option/invert/enabled，仅移除 min/max（只匹配词缀存在）。</summary>
        private static List<Dictionary<string, object>> ClearOverrideBounds(List<Dictionary<string, object>> ov)
        {
            if (ov == null) return null;
            List<Dictionary<string, object>> cleared = new List<Dictionary<string, object>>();
            for (int i = 0; i < ov.Count; i++)
            {
                Dictionary<string, object> e = ov[i];
                if (e == null) { cleared.Add(null); continue; }
                Dictionary<string, object> c = new Dictionary<string, object>(e);
                c.Remove("min");
                c.Remove("max");
                cleared.Add(c);
            }
            return cleared;
        }

        /// <summary>按初始查询的伪词缀 + 已选显性词缀构造 modOverrides（用于 0 命中第 2 级放宽时按权重丢弃最低分词缀）。</summary>
        private static List<Dictionary<string, object>> BuildInitialOverrides(ParsedItem item, TradeSearchOptions opts, TrilingualDict dict)
        {
            List<Dictionary<string, object>> list = new List<Dictionary<string, object>>();
            if (item == null) return list;
            bool isUnique = item.Rarity == "Unique";
            if (!isUnique && item.Rarity != "Rare" && item.Rarity != "Magic") return list;
            HashSet<string> selectedPseudo = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (!isUnique && opts.UsePseudo && item.PseudoMods != null)
            {
                foreach (KeyValuePair<string, double> pk in opts.IncludeRunes ? item.PseudoWithRunes : item.PseudoMods)
                {
                    if (pk.Value <= 0 || !PreferredForSearch(pk.Key,opts.ResistMode)) continue;
                    Dictionary<string, object> e = new Dictionary<string, object>();
                    e["id"] = pk.Key;
                    e["min"] = ComputeMinThreshold(pk.Value, opts.ValueFactor);
                    e["enabled"] = true;
                    e["pseudo"] = true;
                    e["score"] = 100000.0;
                    e["clean_text"] = ParsedItem.PseudoCleanText(pk.Key);
                    list.Add(e);
                    selectedPseudo.Add(pk.Key);
                }
            }
            for (int i = 0; i < item.Mods.Count; i++)
            {
                ParsedMod m = item.Mods[i];
                if (string.IsNullOrEmpty(m.TradeStatId)) continue;
                if (isUnique)
                {
                    if (item.Unidentified)
                    {
                        if (!string.Equals(m.Category, "implicit", StringComparison.OrdinalIgnoreCase)) continue;
                    }
                    else
                    {
                        if (!m.Selected) continue;
                        if (string.Equals(m.Category, "rune", StringComparison.OrdinalIgnoreCase)) continue;
                    }
                }
                else
                {
                    // D18-4/5：与主查询同口径 —— 工艺/亵渎等特殊类别非 T1/T2 默认禁用；只按已勾选词缀构造
                    bool highTier = IsHighTierMod(m);
                    if (IsDefaultDisabledCategory(m.Category) && !highTier && !(m.Selected && SpecialPricing.Key(item)=="time_lost_jewel")) continue;
                    if (string.Equals(m.Category,"rune",StringComparison.OrdinalIgnoreCase)) continue;
                    if (opts.UsePseudo && item.TotalSpirit>0 && (item.ItemClassEn??"").IndexOf("amulet",StringComparison.OrdinalIgnoreCase)>=0 && IsFlatSpirit(m)) continue;
                    if (!m.Selected && !opts.IncludeLowValueMods) continue;
                    if (selectedPseudo.Count > 0 && IsModCoveredByPseudo(m, selectedPseudo)) continue;
                    if(opts.UseEquipmentFilters && IsModSuppressedByEquipmentFilters(m,item.TotalDps>0,item.Armour>0||item.Evasion>0||item.EnergyShield>0)) continue;
                }
                Dictionary<string, object> e = new Dictionary<string, object>();
                string baseId = string.IsNullOrEmpty(m.StatIdBase) ? m.TradeStatId : m.StatIdBase;
                int bar = baseId.IndexOf('|');
                string optVal = m.OptionValue;
                if (bar > 0)
                {
                    if (string.IsNullOrEmpty(optVal)) optVal = baseId.Substring(bar + 1);
                    baseId = baseId.Substring(0, bar);
                }
                e["id"] = baseId;
                if (!string.IsNullOrEmpty(optVal)){e["option"]=optVal;if(baseId=="explicit.stat_448592698"&&m.PrimaryValue>0)e["min"]=m.PrimaryValue;}
                else if (m.PrimaryValue != 0)
                {
                    // 与前端 collectModOverrides 口径统一：负向词缀也以正幅度写入 min，由 BuildTrade2Query 按 invert=true 转为 {"max": -阈值}，避免双重取反翻成 min:-阈值
                    if (m.InvertValue) e["min"] = ScaleBound(Math.Abs(m.PrimaryValue),opts.ValueFactor,false,IsDiscrete(m));
                    else {bool upper=ThresholdKind(m)=="penalty_max";e[upper?"max":"min"]=ScaleBound(m.PrimaryValue,opts.ValueFactor,upper,IsDiscrete(m));}
                }
                e["enabled"] = true;
                e["invert"] = m.InvertValue;
                e["pseudo"] = false;
                e["score"] = m.ValueScore;
                e["index"] = i;
                e["clean_text"] = m.DisplayTextCn ?? m.CleanText ?? "";
                list.Add(e);
            }
            return list;
        }

        /// <summary>P1-3：把 override 的数值阈值按 ratio 等比缩放（与 ComputeMinThreshold / 前端 scaleStatMin 同口径）。</summary>
        private static Dictionary<string, object> ScaleOverrideThreshold(Dictionary<string, object> e, double ratio, ParsedItem item)
        {
            if (e == null) return null;
            Dictionary<string, object> c = new Dictionary<string, object>(e);
            if (c.ContainsKey("option") && c["option"] != null && c["option"].ToString().Trim().Length > 0) return c;
            object oid;if(item!=null && c.TryGetValue("id",out oid) && oid!=null)
                foreach(ParsedMod mod in item.Mods) if(IsDiscrete(mod) && (mod.TradeStatId==oid.ToString() || mod.StatIdBase==oid.ToString())) return c;
            if (c.ContainsKey("min") && c["min"] != null && c["min"].ToString().Trim().Length > 0)
            {
                double v;
                if (double.TryParse(c["min"].ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out v) && v != 0)
                {
                    c["min"] = ComputeMinThreshold(v, ratio);
                }
            }
            if (c.ContainsKey("max") && c["max"] != null && c["max"].ToString().Trim().Length > 0)
            {
                double v;
                if (double.TryParse(c["max"].ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out v) && v != 0)
                {
                    if (v > 0)
                    {
                        // 正值 max 是上限约束，放宽（ratio < 1）应放大上限（v / ratio）而非缩小
                        double raw = v / ratio;
                        double up = Math.Round(raw, 2);
                        if (up < v) up = v;
                        c["max"] = up;
                    }
                    else
                    {
                        // 负值 max 是取反后的下限（如 max=-14 表示至少 14）：放宽应减小绝对值
                        double mag = ComputeMinThreshold(Math.Abs(v), ratio);
                        c["max"] = -mag;
                    }
                }
            }
            return c;
        }

        private static bool IsOverrideEnabled(Dictionary<string, object> e)
        {
            if (e == null) return false;
            if (!e.ContainsKey("enabled") || e["enabled"] == null) return true;
            try { return Convert.ToBoolean(e["enabled"], CultureInfo.InvariantCulture); }
            catch { return true; }
        }

        /// <summary>P1-3：伪词缀覆写识别同时认 "pseudo" / "is_pseudo"（前端实际键名）与 "pseudo." 前缀 id。</summary>
        private static bool IsPseudoOverride(Dictionary<string, object> e)
        {
            if (e == null) return false;
            bool p = false;
            if (e.ContainsKey("pseudo") && e["pseudo"] != null)
            {
                try { p = Convert.ToBoolean(e["pseudo"], CultureInfo.InvariantCulture); } catch { p = false; }
            }
            if (!p && e.ContainsKey("is_pseudo") && e["is_pseudo"] != null)
            {
                try { p = Convert.ToBoolean(e["is_pseudo"], CultureInfo.InvariantCulture); } catch { p = false; }
            }
            if (!p && e.ContainsKey("id") && e["id"] != null)
            {
                string id = e["id"].ToString();
                if (id.StartsWith("pseudo.", StringComparison.OrdinalIgnoreCase)) p = true;
            }
            return p;
        }

        private static int CountEnabledOverrides(List<Dictionary<string, object>> ov)
        {
            int n = 0;
            if (ov == null) return 0;
            for (int i = 0; i < ov.Count; i++)
            {
                if (IsOverrideEnabled(ov[i])) n++;
            }
            return n;
        }

        /// <summary>
        /// 阶段 3 选择要移除的词缀：必须优先移除「低权重 / 低 roll / 非核心」词缀，
        /// 绝不把核心词缀（额外混沌/元素伤、暴击伤害、幸运闪电等，ValueScore >= 88 或标注「核心」）当成最低价值删掉。
        /// 仅当所有启用词缀都是核心词缀时（如全随机词缀传奇珠宝泉井之心），才被迫移除 1 条核心词缀并由调用方输出警示。
        /// 前端 modOverrides 可能不带 score/clean_text，通过 index 或 stat id 回指 item.Mods 读取权重与文本。
        /// </summary>
        private static int FindLowestValueOverrideIndex(List<Dictionary<string, object>> ov, ParsedItem item, out bool droppedCore, out string droppedText, out int droppedModIndex)
        {
            droppedCore = false;
            droppedText = "";
            droppedModIndex = -1;
            if (ov == null) return -1;
            int lastEnabledIdx = -1;
            bool anyReliable = false;
            for (int i = 0; i < ov.Count; i++)
            {
                Dictionary<string, object> e = ov[i];
                if (e == null) continue;
                if (!IsOverrideEnabled(e)) continue;
                if (IsPseudoOverride(e)) continue;
                lastEnabledIdx = i;
                double sc; bool rel; bool core; double roll; int mi; string txt;
                DescribeOverride(e, item, out sc, out rel, out core, out roll, out mi, out txt);
                if (rel) anyReliable = true;
            }
            int chosen = -1;
            if (!anyReliable)
            {
                // 旧前端既无 score 也无可用 item 权重：回退「最后一条启用且非伪词缀」（与旧行为兼容）
                chosen = lastEnabledIdx;
            }
            else
            {
                bool bestCore = true;
                double bestScore = double.MaxValue;
                double bestRoll = double.MaxValue;
                for (int i = 0; i < ov.Count; i++)
                {
                    Dictionary<string, object> e = ov[i];
                    if (e == null) continue;
                    if (!IsOverrideEnabled(e)) continue;
                    if (IsPseudoOverride(e)) continue;
                    double sc; bool rel; bool core; double roll; int mi; string txt;
                    DescribeOverride(e, item, out sc, out rel, out core, out roll, out mi, out txt);
                    if (!rel) continue;
                    bool better = false;
                    if (chosen < 0) better = true;
                    else if (!core && bestCore) better = true;
                    else if (core == bestCore)
                    {
                        if (sc < bestScore - 0.0001) better = true;
                        else if (Math.Abs(sc - bestScore) <= 0.0001 && roll < bestRoll - 0.0001) better = true;
                        else if (Math.Abs(sc - bestScore) <= 0.0001 && Math.Abs(roll - bestRoll) <= 0.0001) better = true; // 同分优先靠后
                    }
                    if (better) { chosen = i; bestCore = core; bestScore = sc; bestRoll = roll; }
                }
            }
            if (chosen >= 0 && chosen < ov.Count)
            {
                double sc2; bool rel2; bool core2; double roll2; int mi2; string txt2;
                DescribeOverride(ov[chosen], item, out sc2, out rel2, out core2, out roll2, out mi2, out txt2);
                droppedCore = rel2 && core2;
                droppedText = txt2;
                droppedModIndex = mi2;
            }
            return chosen;
        }

        private static void DescribeOverride(Dictionary<string, object> e, ParsedItem item, out double score, out bool reliable, out bool core, out double rollPct, out int modIndex, out string text)
        {
            score = 50;
            reliable = false;
            core = false;
            rollPct = 0.5;
            modIndex = -1;
            text = "";
            if (e == null) return;
            if (e.ContainsKey("clean_text") && e["clean_text"] != null) text = e["clean_text"].ToString();
            if (text.Length == 0 && e.ContainsKey("text") && e["text"] != null) text = e["text"].ToString();
            if (e.ContainsKey("index") && e["index"] != null)
            {
                try { modIndex = Convert.ToInt32(e["index"], CultureInfo.InvariantCulture); } catch { modIndex = -1; }
            }
            if (e.ContainsKey("score") && e["score"] != null)
            {
                try
                {
                    double s = Convert.ToDouble(e["score"], CultureInfo.InvariantCulture);
                    if (s > 0) { score = s; reliable = true; }
                }
                catch { }
            }
            ParsedMod pm = null;
            if (item != null && item.Mods != null)
            {
                if (modIndex >= 0 && modIndex < item.Mods.Count) pm = item.Mods[modIndex];
                if (pm == null)
                {
                    string oid = e.ContainsKey("id") && e["id"] != null ? e["id"].ToString() : "";
                    int bar = oid.IndexOf('|');
                    if (bar > 0) oid = oid.Substring(0, bar);
                    if (oid.Length > 0)
                    {
                        for (int mi = 0; mi < item.Mods.Count; mi++)
                        {
                            ParsedMod mm = item.Mods[mi];
                            if (mm == null) continue;
                            string mid = string.IsNullOrEmpty(mm.StatIdBase) ? mm.TradeStatId : mm.StatIdBase;
                            if (!string.IsNullOrEmpty(mid) && (string.Equals(mid, oid, StringComparison.OrdinalIgnoreCase)
                                || string.Equals(mm.TradeStatId, oid, StringComparison.OrdinalIgnoreCase)))
                            {
                                pm = mm;
                                modIndex = mi;
                                break;
                            }
                        }
                    }
                }
            }
            if (pm != null)
            {
                if (!reliable && pm.ValueScore > 0) { score = pm.ValueScore; reliable = true; }
                if (score >= 88 || (!string.IsNullOrEmpty(pm.ValueLabel) && pm.ValueLabel.IndexOf("核心", StringComparison.Ordinal) >= 0)) core = true;
                if (pm.RollMin.HasValue && pm.RollMax.HasValue && pm.RollMax.Value > pm.RollMin.Value)
                {
                    double span = pm.RollMax.Value - pm.RollMin.Value;
                    rollPct = (Math.Abs(pm.PrimaryValue) - pm.RollMin.Value) / span;
                }
                if (text.Length == 0)
                {
                    if (!string.IsNullOrEmpty(pm.DisplayTextCn)) text = pm.DisplayTextCn;
                    else if (!string.IsNullOrEmpty(pm.CleanText)) text = pm.CleanText;
                }
            }
            if (text.Length == 0)
            {
                text = e.ContainsKey("id") && e["id"] != null ? e["id"].ToString() : "";
            }
        }

        public static string BuildTrade2QueryJson(ParsedItem item, List<Dictionary<string, object>> modOverrides)
        {
            JavaScriptSerializer ser = new JavaScriptSerializer();
            return ser.Serialize(BuildTrade2Query(item, modOverrides));
        }

        public static string BuildTrade2QueryJson(ParsedItem item, List<Dictionary<string, object>> modOverrides, TradeSearchOptions opts, TrilingualDict dict)
        {
            JavaScriptSerializer ser = new JavaScriptSerializer();
            ser.MaxJsonLength = 16 * 1024 * 1024;
            return ser.Serialize(BuildTrade2Query(item, modOverrides, opts, dict));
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

        private static bool TryExtractWaystoneStat(string line, out double value, out string key)
        {
            value = 0; key = "";
            string val;
            // P0-6：键名必须与 waystone_mod_rules.json 的 summary_fields 完全一致（quantity / rarity / pack_size / waystone_drop_chance）
            if (TryExtractKv(line, new string[] { "Waystone Drop Chance", "Waystone drop chance", "引路石掉落几率", "引路石掉落機率", "引路石掉落率" }, out val)) { key = "waystone_drop_chance"; value = ParseFirstDouble(val); return true; }
            if (TryExtractKv(line, new string[] { "Item Quantity", "物品数量", "物品數量" }, out val)) { key = "quantity"; value = ParseFirstDouble(val); return true; }
            if (TryExtractKv(line, new string[] { "Item Rarity", "物品稀有度" }, out val)) { key = "rarity"; value = ParseFirstDouble(val); return true; }
            if (TryExtractKv(line, new string[] { "Monster Pack Size", "怪物群规模", "怪物群規模" }, out val)) { key = "pack_size"; value = ParseFirstDouble(val); return true; }
            return false;
        }

        private static bool LooksLikeFlavourText(List<string> lines)
        {
            // Flavour text usually has no digits, no "(implicit)/(rune)", no `{` advanced headers, and no +/- mod markers
            for (int i = 0; i < lines.Count; i++)
            {
                string ln = lines[i];
                if (ln.StartsWith("{")||Regex.IsMatch(ln,@"^\s*\[R\]|\[R\]\s*$",RegexOptions.IgnoreCase)) return false;
                if (Regex.IsMatch(ln, @"\d")) return false;
                // P0-17：补齐中文词缀类别标记，杜绝中文涂油项链（(附魔) 等）被当作风味文字丢弃
                if (ln.IndexOf("(implicit)", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    ln.IndexOf("(enchant)", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    ln.IndexOf("(rune)", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    ln.IndexOf("(fractured)", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    ln.IndexOf("(desecrated)", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    ln.IndexOf("(sanctified)", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    ln.IndexOf("(固定", StringComparison.Ordinal) >= 0 ||
                    ln.IndexOf("(附魔", StringComparison.Ordinal) >= 0 ||
                    ln.IndexOf("(符文", StringComparison.Ordinal) >= 0 ||
                    ln.IndexOf("(破裂", StringComparison.Ordinal) >= 0 ||
                    ln.IndexOf("(亵渎", StringComparison.Ordinal) >= 0 ||
                    ln.IndexOf("(褻瀆", StringComparison.Ordinal) >= 0 ||
                    ln.IndexOf("(圣化", StringComparison.Ordinal) >= 0 ||
                    ln.IndexOf("(聖化", StringComparison.Ordinal) >= 0) return false;
            }
            // If every single line has no numbers, check if any looks like a real boolean modifier
            string joined = string.Join(" ", lines.ToArray()).ToLowerInvariant();
            if (joined.Contains("cannot ") || joined.Contains("immune ") || joined.Contains("always ") ||
                joined.Contains("affinity") || joined.Contains("grants ") || joined.Contains("亲和") || joined.Contains("親和") ||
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

        private static readonly Regex RePrefixedItemLevel = new Regex(@"^[^:：]{1,16}[:：]\s*(?:Item Level|物品等级|物品等級)\s*[:：]?\s*(\d+)", RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private static bool TryExtractPrefixedItemLevel(string line, out int level)
        {
            level = 0;
            if (string.IsNullOrEmpty(line)) return false;
            Match m = RePrefixedItemLevel.Match(line.Trim());
            if (!m.Success) return false;
            return int.TryParse(m.Groups[1].Value, NumberStyles.Integer, CultureInfo.InvariantCulture, out level);
        }

        private static bool TryExtractQuality(string line, out string value)
        {
            if (TryExtractKv(line, new string[] { "Quality", "品质", "品質" }, out value)) return true;
            // 支持催化剂饰品品质格式：`Quality (Life and Mana Modifiers): +20%` / `品质（生命与魔力词缀）: +20%`
            string trimmed = (line ?? "").TrimStart();
            string[] prefixes = new string[] { "Quality", "品质", "品質" };
            for (int i = 0; i < prefixes.Length; i++)
            {
                if (!trimmed.StartsWith(prefixes[i], StringComparison.OrdinalIgnoreCase)) continue;
                string rest = trimmed.Substring(prefixes[i].Length).TrimStart();
                if (rest.StartsWith("(") || rest.StartsWith("（"))
                {
                    int closeIdx = rest.IndexOf(')');
                    if (closeIdx < 0) closeIdx = rest.IndexOf('）');
                    if (closeIdx > 0)
                    {
                        string after = rest.Substring(closeIdx + 1).TrimStart();
                        if (after.StartsWith(":") || after.StartsWith("："))
                        {
                            value = after.Substring(1).Trim();
                            return true;
                        }
                    }
                }
            }
            value = "";
            return false;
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

        /// <summary>
        /// 识别物品文本里的单行状态标记（已腐化/被腐化/被污染/被复制/被双瓦/被圣化/未鉴定/破裂/分裂…）。
        /// 简中客户端与汉化补丁措辞不一致（官网页为「已腐化/已汙染」，简中客户端/补丁为「被腐化/被污染/被复制」），这里统一兼容。
        /// </summary>
        private static bool TryConsumeItemFlag(string rawLine, ParsedItem item)
        {
            if (item == null || string.IsNullOrEmpty(rawLine)) return false;
            string lone = rawLine.Trim().TrimEnd('.', '。');
            if (lone.Length == 0 || lone.Length > 24) return false;
            if (IsAnyOf(lone, "Unidentified", "未鉴定", "未鑑定")) { item.Unidentified = true; return true; }
            // 双瓦 / 双腐化：同时视为已腐化（POE2 trade2 用 twice_corrupted 区分）
            if (IsAnyOf(lone, "Twice Corrupted", "Double Corrupted", "双瓦", "雙瓦", "已双瓦", "被双瓦", "已雙瓦", "被雙瓦",
                "双腐化", "雙腐化", "已双腐化", "被双腐化", "已雙腐化", "被雙腐化", "二次腐化", "被二次腐化"))
            {
                item.Corrupted = true;
                item.TwiceCorrupted = true;
                return true;
            }
            if (IsAnyOf(lone, "Corrupted", "已腐化", "被腐化", "已汙染", "被汙染", "已污染", "被污染", "已腐败", "被腐败", "已腐敗", "被腐敗"))
            {
                item.Corrupted = true;
                return true;
            }
            if (IsAnyOf(lone, "Mirrored", "已镜像", "被镜像", "已鏡像", "被鏡像", "已複製", "被複製", "已复制", "被复制")) { item.Mirrored = true; return true; }
            if (IsAnyOf(lone, "Split", "已分裂", "被分裂", "已分化", "分裂物品")) { item.IsSplit = true; return true; }
            if (IsAnyOf(lone, "Fractured", "Fractured Item", "破裂", "已破裂", "被破裂", "破裂物品")) { item.Fractured = true; return true; }
            if (IsAnyOf(lone, "Desecrated", "亵渎", "褻瀆", "已亵渎", "被亵渎", "已褻瀆", "被褻瀆")) { item.Desecrated = true; return true; }
            if (IsAnyOf(lone, "Sanctified", "圣化", "聖化", "已圣化", "被圣化", "已聖化", "被聖化")) { item.Sanctified = true; return true; }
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

    /// <summary>查价选项 DTO 解析（Program 悬浮窗请求 / MainForm parse_and_price 共用，含 ilvl/品质/符文孔/腐化 4 项筛选）。</summary>
    internal static class TradeOptsParser
    {
        public static TradeSearchOptions FromOptsDictionary(Dictionary<string, object> opts)
        {
            TradeSearchOptions o = new TradeSearchOptions();
            if (opts != null) ApplyOpts(o, opts);
            return o;
        }

        public static TradeSearchOptions FromMessage(Dictionary<string, object> msg)
        {
            TradeSearchOptions o = new TradeSearchOptions();
            if (msg == null) return o;
            Dictionary<string, object> opts = msg.ContainsKey("opts") ? msg["opts"] as Dictionary<string, object> : null;
            if (opts == null) return o;
            ApplyOpts(o, opts);
            return o;
        }

        private static void ApplyOpts(TradeSearchOptions o, Dictionary<string, object> opts)
        {
            if (o == null || opts == null) return;
            string v=PriceEngine.S(opts,"quality_mode");if(v=="raw"||v=="q20")o.QualityMode=v;
            if(opts.ContainsKey("include_runes")) o.IncludeRunes=Bool(opts["include_runes"],false);
            int cap;
            if(int.TryParse(PriceEngine.S(opts,"gem_level_cap"),out cap)&&cap>0&&cap<=40)o.GemLevelCap=cap;
            v=PriceEngine.S(opts,"resist_mode");if(v=="elemental"||v=="all"||v=="individual")o.ResistMode=v;
            v=PriceEngine.S(opts,"currency_mode");if(v=="equivalent"||v=="divine"||v=="chaos"||v=="exalted")o.CurrencyMode=v;
            v=PriceEngine.S(opts,"indexed_window");if(v=="all"||v=="1d"||v=="3d"||v=="7d")o.IndexedWindow=v;
            if(opts.ContainsKey("hide_suspects"))o.HideSuspects=Bool(opts["hide_suspects"],false);if(opts.ContainsKey("match_speed_crit"))o.MatchSpeedCrit=Bool(opts["match_speed_crit"],false);
            if (opts.ContainsKey("status_option") && opts["status_option"] != null)
            {
                string st = opts["status_option"].ToString();
                if (st == "securable" || st == "available" || st == "onlineleague" || st == "online" || st == "any") o.StatusOption = st;
            }
            if (opts.ContainsKey("use_category")) o.UseCategory = Bool(opts["use_category"], o.UseCategory);
            if (opts.ContainsKey("lock_base_type")) o.LockBaseType = Bool(opts["lock_base_type"], o.LockBaseType);
            if (opts.ContainsKey("lock_item_level")) o.LockItemLevel = Bool(opts["lock_item_level"], o.LockItemLevel);
            if (opts.ContainsKey("use_equipment_filters")) o.UseEquipmentFilters = Bool(opts["use_equipment_filters"], o.UseEquipmentFilters);
            if (opts.ContainsKey("use_pseudo")) o.UsePseudo = Bool(opts["use_pseudo"], o.UsePseudo);
            if (opts.ContainsKey("exclude_crafted_split")) o.ExcludeCraftedSplit = Bool(opts["exclude_crafted_split"], o.ExcludeCraftedSplit);
            if (opts.ContainsKey("include_low_value_mods")) o.IncludeLowValueMods = Bool(opts["include_low_value_mods"], o.IncludeLowValueMods);
            if (opts.ContainsKey("search_stat_range")) o.SearchStatRange = Bool(opts["search_stat_range"], o.SearchStatRange);
            if (opts.ContainsKey("value_factor") && opts["value_factor"] != null)
            {
                // P1-3：先直接处理装箱数值再按 InvariantCulture 解析字符串，避免逗号小数区域把 0.85 误读为 85
                object vfObj = opts["value_factor"];
                double vf = 0;
                bool vfOk = false;
                if (vfObj is double || vfObj is float || vfObj is decimal || vfObj is int || vfObj is long)
                {
                    try { vf = Convert.ToDouble(vfObj, CultureInfo.InvariantCulture); vfOk = true; } catch { vfOk = false; }
                }
                else
                {
                    vfOk = double.TryParse(vfObj.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out vf);
                }
                // 边界修复：与前端比例滑块范围 [50%, 100%] 对齐，拒绝 0.3~0.49 与 >1.0 的越界值（越界回落默认 1.0），
                // 避免后端接受了界面无法表示的比例（例如 0.3 会让浮窗按 100% 显示但查询实际按 30% 执行）。
                if (vfOk && vf >= 0.5 && vf <= 1.0) o.ValueFactor = vf;
            }
            int iv;
            if (opts.ContainsKey("min_item_level") && opts["min_item_level"] != null && int.TryParse(opts["min_item_level"].ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out iv) && iv >= 0 && iv <= 100) o.MinItemLevel = iv;
            if (opts.ContainsKey("min_quality") && opts["min_quality"] != null && int.TryParse(opts["min_quality"].ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out iv) && iv >= 0 && iv <= 30) o.MinQuality = iv;
            if (opts.ContainsKey("min_rune_sockets") && opts["min_rune_sockets"] != null && int.TryParse(opts["min_rune_sockets"].ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out iv) && iv >= 0 && iv <= 5) o.MinRuneSockets = iv;
            if (opts.ContainsKey("corrupted_filter") && opts["corrupted_filter"] != null)
            {
                // P0-5：auto（按物品自身状态）| any（显式不限）| yes（已腐化）| no（未腐化）；兼容旧值 corrupted/true/false
                string cf = (opts["corrupted_filter"].ToString() ?? "").Trim().ToLowerInvariant();
                if (cf == "corrupted" || cf == "true") cf = "yes";
                else if (cf == "false" || cf == "uncorrupted") cf = "no";
                if (cf == "auto" || cf == "any" || cf == "yes" || cf == "no") o.CorruptedFilter = cf;
            }
        }

        private static bool Bool(object o, bool def)
        {
            if (o == null) return def;
            if (o is bool) return (bool)o;
            bool b;
            if (bool.TryParse(o.ToString(), out b)) return b;
            return def;
        }
    }
}
