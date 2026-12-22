param([string]$Samples=(Join-Path $PSScriptRoot '../../tests/fixtures/pricing_backend/bd_samples.json'),[string]$FramesPath)
# Load the production Windows assembly, not the test compiler output. Does not read the clipboard or contact the network.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$exeName = 'POE2' + [char]0x5168 + [char]0x80fd + [char]0x52a9 + [char]0x624b + '.exe'
$asm = [Reflection.Assembly]::LoadFrom((Join-Path $root $exeName))
$dictType=$asm.GetType('Poe2AllInOne.TrilingualDict',$true);$parser=$asm.GetType('Poe2AllInOne.ItemParser',$true)
$optsType=$asm.GetType('Poe2AllInOne.TradeSearchOptions',$true);$itemType=$asm.GetType('Poe2AllInOne.ParsedItem',$true)
$path=[IO.Path]::Combine([string]$root,'assets/i18n/poe2_trilingual_dict.json')
$dict=$dictType.GetMethod('LoadFromFile').Invoke($null,[object[]]@($path.psobject.BaseObject))
$exchange=[Activator]::CreateInstance($asm.GetType('Poe2AllInOne.ExchangeIndex'),[object[]]@($root.psobject.BaseObject,$null,'Conquerors of Wraeclast',$false))
$doc=Get-Content -Raw -Encoding UTF8 -LiteralPath $Samples |ConvertFrom-Json
$count=0
$frames=@()
foreach($case in ($doc.samples+$doc.bonus_samples)){
foreach($clip in @($case.clipboard_text,$case.negative_pitfall_control_clipboard,$case.clipboard_text_trade_bracket_variant,$case.companion_anoint_oil_clipboard)){
 if(!$clip){continue}
  $item=$parser.GetMethod('Parse').Invoke($null,[object[]]@(([string]$clip).psobject.BaseObject,$dict.psobject.BaseObject))
  $opts=[Activator]::CreateInstance($optsType,$true)
  $parser.GetMethod('ApplyDefaultMetaFilters').Invoke($null,[object[]]@($item.psobject.BaseObject,$opts.psobject.BaseObject))
  if($item.GemLevel -gt 0){$opts.GemLevelCap=13}
  if($item.ItemClassEn -eq 'Daggers'){$opts.MatchSpeedCrit=$true}
  $dto=$itemType.GetMethod('ToDto',[type[]]@($optsType)).Invoke($item,[object[]]@($opts.psobject.BaseObject))

  $method=$parser.GetMethods()|Where-Object {$_.Name -eq 'BuildTrade2QueryJson' -and $_.GetParameters().Length -eq 4}
  $json=$method.Invoke($null,[object[]]@($item.psobject.BaseObject,$null,$opts.psobject.BaseObject,$dict.psobject.BaseObject))
  if(!$dto['valid']){throw "Invalid $($case.id)"}
  $exp=$case.expected_valuation_conditions
  if($exp.item_class -and $exp.item_class -ne $dto['item_class']){throw "Wrong class $($case.id)"}
  foreach($id in $exp.must_match_stat_ids){
    if($clip -eq $case.negative_pitfall_control_clipboard){$id=$id.Replace('|1','|2')}
    if($id -notin $item.Mods.TradeStatId){throw "Missing $id"}
  }
  $trade=@{query_json=$json}
  if($exp.ninja_item_id){
    $cat=''
    $q=$exchange.Quote($item,$doc.league,[ref]$cat)
    $want=if($clip -eq $case.clipboard_text){$exp.ninja_item_id}else{$exp.companion_oil_item_id}
    if($q['market_id'] -ne $want -or $q['unit_d'] -le 0){throw "Missing quote $want"}
    $trade=@{source='exchange_cache';exchange_quote=$q}
  }
  if($case.negative_pitfall_control_clipboard -eq $clip -and $json -notmatch '"min":-25'){throw 'penalty'}
  if($exp.merged_spirit_expected -and $dto['total_spirit'] -ne 58){throw 'spirit'}
  if($exp.limited_to -and $dto['limited_to'] -ne 1){throw 'limit'}
  if($exp.name -eq 'Widowhail' -and $json -notmatch '"rune_sockets":\{"min":2'){throw 'sockets'}
  if($exp.bare_vs_rune_res_check -and $json -notmatch '"min":65'){throw 'temporary rune'}
  if($exp.type -eq 'Wind Dancer' -and $json -notmatch '"max":13'){throw 'gem cap'}
  $count++
  if($FramesPath){$frames+=@{item=$dto;trade=$trade;request_seq=$count;raw_clipboard=$clip;opts=@{min_rune_sockets=$opts.MinRuneSockets;min_quality=$opts.MinQuality;exclude_crafted_split=$opts.ExcludeCraftedSplit;gem_level_cap=$opts.GemLevelCap;match_speed_crit=$opts.MatchSpeedCrit}}}
}}
if($count -ne 14){throw "Expected 14, got $count"}
if($FramesPath){[IO.File]::WriteAllText($FramesPath,($frames|ConvertTo-Json -Depth 18 -Compress))}
Write-Output "Production EXE BD: $count/$count PASS"
