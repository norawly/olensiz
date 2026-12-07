"""Read-only Sheet public-field snapshot -> idempotent legacy SQL; never imports tokens."""
import argparse,hashlib,json,re,math
from datetime import datetime,timedelta,timezone
from zoneinfo import ZoneInfo
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--input',required=True);p.add_argument('--output',required=True);args=p.parse_args()
d=json.loads(Path(args.input).read_text());rows=d['main']['values'];slices=d['slices']['values']
assert rows[0][:3]==['server_time','nick','score'] and slices[0]==['slice']
def lit(s):return "'"+s.replace("'","''")+"'"
sql=[];accepted=zero=invalid=0
for i,row in enumerate(rows[1:],1):
 try:
  score=row[2]
  if not isinstance(score,(int,float)) or isinstance(score,bool) or not math.isfinite(score) or score!=int(score):raise ValueError()
  if score==0:zero+=1;continue
  if score<0 or score>20250:raise ValueError()
  serial=float(row[0]);dt=(datetime(1899,12,30)+timedelta(days=serial)).replace(tzinfo=ZoneInfo('Asia/Almaty'))
  stamp=int(dt.timestamp()*1000)
  if not (0<stamp<4102444800000):raise ValueError()
  nick=str(row[1]);sl=slices[i][0] if i<len(slices) and slices[i] else 'random|normal|family'
  if not re.fullmatch(r'(random|g:[a-z0-9_+-]+)\|(normal|expert)\|(family|18plus|both)',sl) or len(sl)>130:raise ValueError()
  if not nick or len(nick)>80 or any(ord(c)<32 for c in nick):raise ValueError()
  payload=json.dumps([stamp,nick,int(score),sl],ensure_ascii=False,separators=(',',':'))
  ident=hashlib.sha256(payload.encode()).hexdigest()
  for scope in ['global','all:'+sl,'day:'+dt.strftime('%Y-%m-%d')+':'+sl]:
   sql.append('INSERT OR IGNORE INTO legacy_scores VALUES('+','.join([lit(ident),lit(scope),lit(sl),lit(nick),str(int(score)),str(stamp)])+');')
  accepted+=1
 except (IndexError,ValueError,TypeError,OverflowError):invalid+=1
Path(args.output).write_text('\n'.join(sql)+'\n')
print(json.dumps({'sourceRows':len(rows)-1,'positiveAccepted':accepted,'zerosExcluded':zero,'quarantined':invalid}))
