# /// script
# requires-python = ">=3.11"
# dependencies = ["pyshp==3.2.1","pyproj==3.8.0","xlrd==2.0.2","opencc==1.4.2"]
# ///
"""Rebuild the Singapore network from downloaded releases, without accessing a live service."""
import argparse
import csv
import gzip
import hashlib
import json
import re
from collections import defaultdict
from itertools import accumulate
from math import dist
from pathlib import Path

import shapefile
import xlrd
from opencc import OpenCC
from pyproj import Transformer

root = Path(__file__).resolve().parents[3]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path, help="folder with the downloaded releases")
parser.add_argument("--folder", type=Path, default=root / ".cache/transport/sg-transit")
args = parser.parse_args()
source = args.source
dest = args.folder
dest.mkdir(exist_ok=True,parents=True)
hant = OpenCC('s2hk').convert
project = Transformer.from_crs(3414,4326,always_xy=True).transform
def checked(name,sha):
    path = source/name
    if hashlib.sha256(path.read_bytes()).hexdigest()!=sha:
        raise ValueError('Unexpected source revision: '+name)
    return path

def write(key,payload):
    raw=json.dumps(payload,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode()
    (dest/(key+'.json.gz')).write_bytes(gzip.compress(raw,mtime=0))

def ints(encoded):
    number=bits=0
    for char in encoded:
        value=ord(char)-63
        if not 0<=value<64: raise ValueError("Invalid timetable")
        number|=(value&31)<<bits
        if value<32:
            yield (number>>1)^-(number&1)
            number=bits=0
        else:
            bits+=5
    if bits: raise ValueError("Incomplete timetable")

def label(s):
    return re.sub('[^a-z0-9]','',re.sub(r'\b(?:mrt|lrt|station|stn)\b','',s.lower()))

def iso(s):
    return f"{s[:4]}-{s[4:6]}-{s[6:]}"

def minute(s):
    return -1 if s=='-' else int(s[:2])*60+int(s[2:])

def span(row,prefix):
    a,b=[minute(row[prefix+'_'+key+'Bus']) for key in ('First','Last')]
    return [a,b+1440 if b<a and b>=0 else b]

bus=json.loads(checked('bus-stops.json','78d8051a264e7e840a0d0995721b081cd6d0632e30fbfb057fe690f37cafa3b3').read_bytes())
routes=json.loads(checked('bus-routes.json','cd9f63adb473b56dc97cd005b79f8be1ebf120cfa9049aae3399db7a06a42b38').read_bytes())
trains=json.loads(checked('gtfs-trains.json','8316c7070ee0ae467a4dcdf5f4a3655fe25f80e9f53e6fc84b8284cecdccac0f').read_bytes())
holidays=json.loads(checked('public-holidays.json','96eab742ddad5db3d347adff9ea5c2a004b01bdcd64fa4974ec7509657fef2e7').read_bytes())['dates']
points={s["BusStopCode"]:dict(name=s['Description'],codes=[s["BusStopCode"]],road=s['RoadName'],position=[round(s[k],6) for k in ['Longitude','Latitude']]) for s in bus}
frequencies=json.loads(checked('bus_services.json','de968887f8c8988d7675c13f6e0e094ea79b0f35c79cb948b392d4b9fbb6f1b0').read_bytes())
freq={(r['ServiceNo'],r['Direction']):r for r in frequencies}
patterns=[]
windows={}
groups=defaultdict(list)
for row in routes:
    groups[row['ServiceNo'],row['Direction']].append(row)
for (line,direction),rows in groups.items():
    key=f"{line}.{direction}"
    rows.sort(key=lambda row:row['StopSequence'])
    stops=[r['BusStopCode'] for r in rows]
    operator=rows[0]['Operator']
    patterns.append(dict(id=key,line=line,mode='bus',operator=operator,color='#09826c',name=line,stops=stops,distance=[r['Distance'] for r in rows],direction=points[stops[-1]]['name']))
    record=freq.get((line,direction))
    if record and (record['Operator'],record['OriginCode'],record['DestinationCode'])==(operator,stops[0],stops[-1]):
        patterns[-1]['category']=record['Category']
        patterns[-1]['frequency']=[record[k+'_Freq'] for k in ['AM_Peak','AM_Offpeak','PM_Peak','PM_Offpeak']]
    windows[key]=[sum((span(r,t) for t in ['WD','SAT','SUN']),[]) for r in rows]

import zipfile
import io
def shapes(file,sha):
    z=zipfile.ZipFile(checked('lta/'+file+'.zip',sha))
    stem=next(name[:-4] for name in z.namelist() if name.endswith('.shp'))
    return shapefile.Reader(**{ext:io.BytesIO(z.read(stem+'.'+ext)) for ext in ['shp','dbf','shx']})

table=zipfile.ZipFile(checked("lta/Train%20Station%20Codes%20and%20Chinese%20Names.zip","2d518f326e0e76444722caa96e784b5b86f8767652a2f730417294f1b4c4f2b6"))
sheet=xlrd.open_workbook(file_contents=table.read(next(n for n in table.namelist() if n.endswith('.xls')))).sheet_by_index(0)
names={str(code).strip():(name.strip(),zh.strip()) for code,name,zh,*_ in (sheet.row_values(i) for i in range(1,sheet.nrows))}
names.update(CC30=('Keppel','吉宝'),CC31=('Cantonment','广东民'),CC32=('Prince Edward Road','爱德华太子路'),DT36=('Xilin','锡林'),DT37=('Sungei Bedok','双溪勿洛'),TE30=('Bedok South','勿洛南'))
locations={}
for shape in shapes('stations','f6d745bfd3f23af5656f58cbc1cd264e8185f61ec38ac786406a9e2958b2b8f4').iterShapeRecords():
    x,y,u,v=shape.shape.bbox
    for k in shape.record.STN_NAM.split('/'):
        locations[k.strip()]=project((x+u)/2,(y+v)/2)
# OSM stop nodes 3020042903, 3020042901 and 3020042896 postdate the station layer.
locations.update(DT36=(103.9649822,1.3290839),DT37=(103.957239,1.3204088),TE30=(103.9493693,1.3167837))
existing=json.loads((root/'data/generated/stations/sg.json').read_bytes())
directory={label(s['name']):'sg-'+key for key,s in existing.items() if s.get('name')}
ids={}
for combined in trains['stations']:
    codes=combined.split('-')
    if not any(code in names for code in codes):continue
    name,zh=next(names[c] for c in codes if c in names)
    pos=next((locations[c] for c in codes if c in locations),None)
    if not pos:raise ValueError(combined)
    link=directory.get(label(name))
    key=link or 'sg-'+codes[0].lower()
    if key in points:raise ValueError(key)
    codes=[c for c in codes if c!='CG']
    if 'CC34' in codes:codes.append('CE1')
    if 'CC33' in codes:codes.append('CE2')
    ids[combined]=key
    points[key]=dict(name=name,zh=zh,zhHant=hant(zh),codes=codes,position=[round(i,6) for i in pos])
    if link:points[key]['station']=link

scheduled={}
calendars=[dict(days=c['days'],start=iso(c['start']),end=iso(c['end']),exceptions={iso(d):v for d,v in c['exceptions'].items()}) for c in sorted(trains['services'].values(),key=lambda c:c['i'])]
for line in trains['lines'].values():
    code=line['code']
    if code in ['Skytrain','Sentosa Express']:continue
    for i,path in enumerate(line['paths']):
        stops=[ids[trains['stations'][j]] for j in accumulate(ints(path['st']))]
        key=f'{code}.{i+1}'
        mode='light-rail' if 'LRT' in line['name'] else 'metro'
        patterns.append(dict(id=key,line=code,name=line['name'],mode=mode,operator='SBST' if code in ['NE','DT','SE','SW','PE','PW'] else 'SMRT',stops=stops,direction=trains['headsigns'][path['h']],color=line['color']))
        profiles=[list(accumulate(ints(p))) for p in path['p']]
        runs=[[start,*divmod(n,len(calendars))] for start,n in zip(accumulate(ints(path['t'])),ints(path['tp']),strict=True)]
        scheduled[key]=dict(profiles=profiles,runs=runs)
print('patterns',len(groups),len(scheduled),'runs',sum(len(s['runs']) for s in scheduled.values()),'rail stations',len(ids),'linked',sum('station'in p for p in points.values()))
exits=[]
for feature in shapes('TrainStationExit','3f4a2a3ea3908ff4b8642aa4665a14543ab6a1d0901227c170ccc40c44bb53ba').iterShapeRecords():
    name=feature.record.stn_name
    ref=feature.record.exit_code
    pos=[round(i,6) for i in project(*feature.shape.points[0])]
    matches=sorted((dist(pos,p['position']),k)for k,p in points.items() if k.startswith('sg-') and label(name)==label(p['name']))
    if not matches or matches[0][0]>.012:
        if name!='MARINA SOUTH MRT STATION': raise ValueError(name)
        continue
    exits.append([matches[0][1],ref,pos])
flow=defaultdict(lambda:[0]*48)
aliases={code:key for key,p in points.items() for code in p['codes']}
for kind,digest in [('bus','ef23b9a321356f38e6b90fbc058b966fc3b43e4d1292707e20896af0b92a73f6'),('train','091a8d20fa0259b804de2d8328a7371745c0014f9d76ac49232ef9dbdc5ad0af')]:
    file=checked(f'transport_node_{kind}_202610.csv',digest)
    for row in csv.DictReader(file.open()):
        code=row['PT_CODE'].split('/')[0]
        if code not in aliases or not row['TIME_PER_HOUR']:continue
        offset=int(row['TIME_PER_HOUR'])*2
        for i,k in enumerate(['TOTAL_TAP_IN_VOLUME','TOTAL_TAP_OUT_VOLUME']):
            flow[aliases[code]][offset+i]+=int(row[k])
write('volume',dict(month='2026-10',counts=flow))
version='2027-01-01'
write('network',dict(version=version,region='sg',timezone='Asia/Singapore',start='2026-12-26',end=iso(trains['feed']['end']),points=points,patterns=patterns))
write('times',dict(version=version,holidays=holidays,calendars=calendars,windows=windows,scheduled=scheduled))
write('exits',sorted(exits))
