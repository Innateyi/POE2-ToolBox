"""Refresh the bundled PUBLIC exchange overview seed (manual, not part of the offline build).
Existing seed is preserved if any requested category is unavailable; no account/session/cookies.
"""
import argparse,datetime as dt,json,pathlib,time,urllib.request,urllib.parse,urllib.error,os
BASE="https://poe.ninja/poe2/api/economy/exchange/current/overview"
TYPES=("Currency","Runes","SoulCores","Delirium","Essences","LineageSupportGems","Ritual","Fragments","Breach","Abyss","Expedition","Idols","UncutGems")
def compact(a):
    core=a["core"]; lines=a["lines"]; names={x["id"]:x.get("name","") for x in a["items"]}
    if not lines:raise ValueError("No market data")
    return dict(primary=core["primary"],rates=core["rates"],rows=[dict(id=r["id"],name=names[r["id"]],value=r["primaryValue"],change=(r.get("sparkline") or {}).get("totalChange")) for r in lines if r.get("id") in names and r.get("primaryValue",0)>0])
def main():
    ap=argparse.ArgumentParser();ap.add_argument("--league",default="Conquerors of Wraeclast");ap.add_argument("--output",default=str(pathlib.Path(__file__).resolve().parents[1]/"assets"/"pricing"/"exchange_seed.json"));args=ap.parse_args()
    out=pathlib.Path(args.output);old=json.loads(out.read_text(encoding="utf-8")) if out.exists() else {}
    groups={};now=dt.datetime.now(dt.timezone.utc)
    for k in TYPES:
        prev=old.get("groups",{}).get(k,{}) if old.get("league")==args.league else {}
        if prev and now-dt.datetime.fromisoformat(prev["as_of"])<dt.timedelta(hours=1):
            groups[k]=prev;continue
        hdr={"User-Agent":"POE2-AllInOne-Desktop/3.4.2 (economy cache refresh)","Accept":"application/json"}
        if prev.get("etag"):hdr["If-None-Match"]=prev["etag"]
        req=urllib.request.Request(BASE+"?"+urllib.parse.urlencode(dict(league=args.league,type=k)),headers=hdr)
        try:
            with urllib.request.urlopen(req,timeout=20) as resp: g=compact(json.load(resp));g["etag"]=resp.headers.get("ETag")
        except urllib.error.HTTPError as ex:
            if ex.code!=304 or not prev:raise
            g=prev.copy()
        g["as_of"]=dt.datetime.now(dt.timezone.utc).isoformat();groups[k]=g
        print(k,len(g["rows"]),flush=True);time.sleep(.8)
    out.parent.mkdir(parents=True,exist_ok=True);tmp=out.with_suffix(".pending");tmp.write_text(json.dumps(dict(schema=1,league=args.league,groups=groups),ensure_ascii=False,separators=(",",":")),encoding="utf-8");os.replace(tmp,out)
    print("TOTAL",sum(len(g["rows"]) for g in groups.values()))
if __name__=="__main__":main()
