# Load the production Windows assembly, not the test compiler output. Does not read the clipboard or contact the network.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$exeName = 'POE2' + [char]0x5168 + [char]0x80fd + [char]0x52a9 + [char]0x624b + '.exe'
$asm = [Reflection.Assembly]::LoadFrom((Join-Path $root $exeName))
$dictType=$asm.GetType('Poe2AllInOne.TrilingualDict',$true);$parser=$asm.GetType('Poe2AllInOne.ItemParser',$true)
$optsType=$asm.GetType('Poe2AllInOne.TradeSearchOptions',$true);$itemType=$asm.GetType('Poe2AllInOne.ParsedItem',$true)
$path=[IO.Path]::Combine([string]$root,'assets/i18n/poe2_trilingual_dict.json')
$dict=$dictType.GetMethod('LoadFromFile').Invoke($null,[object[]]@($path.psobject.BaseObject))
$cases=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'tests/fixtures/pricing_backend/cases.json') | ConvertFrom-Json
$fail=@();$count=0
foreach($case in $cases){
 if(-not $case.clip){continue};$count++
 try{
  $item=$parser.GetMethod('Parse').Invoke($null,[object[]]@(([string]$case.clip).psobject.BaseObject,$dict.psobject.BaseObject))
  $opts=[Activator]::CreateInstance($optsType,$true)
  $parser.GetMethod('ApplyDefaultMetaFilters').Invoke($null,[object[]]@($item.psobject.BaseObject,$opts.psobject.BaseObject))
  $dto=$itemType.GetMethod('ToDto',[type[]]@($optsType)).Invoke($item,[object[]]@($opts.psobject.BaseObject))
  if($dto['pricing_profile']['kind'] -ne $case.kind){throw "profile mismatch"}
  $method=$parser.GetMethods()|Where-Object {$_.Name -eq 'BuildTrade2QueryJson' -and $_.GetParameters().Length -eq 4}
  $json=$method.Invoke($null,[object[]]@($item.psobject.BaseObject,$null,$opts.psobject.BaseObject,$dict.psobject.BaseObject))
  foreach($token in $case.find){if(-not $json.Contains([string]$token)){throw "missing $token"}}
 }catch{$fail+=("$($case.label): "+$_.Exception.Message)}
}
if($fail.Count){$fail|Write-Error;exit 1}
Write-Output "Production EXE: $count/$count clipboard -> parsed DTO -> Trade2 query PASS"
