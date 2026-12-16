"""Rebuild assets/cities.json from the public gazetteer and airport data.

Run with Python 3.10+ and curl. GeoNames (https://www.geonames.org/export/)
CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ + OurAirports
(https://ourairports.com/data/) public domain. Names are curated, coordinates
rounded, and airport codes grouped into nearby destinations for a city map.
"""
import csv
import io
import json
import math
import re
import subprocess
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

def fetch(url):
    return subprocess.check_output(['curl', '-fsSL', '--max-time', '90', '--retry', '2', url])

def gazetteer(name):
    raw = fetch('https://download.geonames.org/export/dump/' + name)
    if name.endswith('.zip'):
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            raw = z.read(name.replace('.zip', '.txt'))
    return [line.split('\t') for line in raw.decode('utf-8-sig').splitlines()
            if line and not line.startswith('#')]

def key(name):
    return ''.join(c for c in unicodedata.normalize('NFKD', name.casefold()) if c.isalnum())

countries = {r[0]: r[4] for r in gazetteer('countryInfo.txt')}
countries.update(GB='United Kingdom', US='United States', TR='Türkiye', XK='Kosovo',
                 CZ='Czechia', KR='South Korea', TW='Taiwan', AE='United Arab Emirates')
regions = {r[0]: r[1] for r in gazetteer('admin1CodesASCII.txt')}
rows = []
by_name = defaultdict(list)
by_id = {}
codes = {}
aliases = {}

def add(ident, name, iso, adm, lat, lon, pop):
    if iso not in countries or not name or abs(lat)>90 or abs(lon)>180 or 'DUPLICATE OF' in name:
        return
    admkey = iso+'.'+adm if adm and iso+'.'+adm in regions else iso
    rec = [ident,name,admkey,round(lat*1000),round(lon*1000)]
    by_name[(iso,key(name))].append(rec)
    by_id[ident] = rec
    rows.append((pop,rec))
    return rec

# Keep one display name and add shortened or local forms to search.
labels = {5128581:'New York', 2657896:'Zürich', 2659811:'Lucerne',
          2925533:'Frankfurt', 2542997:'Marrakech'}
source = gazetteer('cities15000.zip')
for r in sorted(source, key=lambda row: -int(row[14])):
    ident = int(r[0])
    rec = add(ident,labels.get(ident,r[1]),r[8],r[10],float(r[4]),float(r[5]),int(r[14]))
    if not rec:
        continue
    for spelling in [r[1],r[2]]:
        if key(spelling) != key(rec[1]):
            aliases.setdefault(spelling,ident)

# Popular destinations that fall outside the city-size cutoff. Point locations
# for islands and regions are approximate, suitable for an animated overview.
extras = [
    ('ID','Bali',-8.41,115.19),('GR','Santorini',36.41,25.43),('GR','Mykonos',37.45,25.33),
    ('GR','Crete',35.25,24.9),('MX','Cozumel',20.51,-86.95),('US','Maui',20.8,-156.33),
    ('US','Oahu',21.47,-157.98),('US','Hawaii',19.59,-155.52),('US','Kauai',22.08,-159.5),
    ('US','Aspen',39.19,-106.82),('US','Nantucket',41.28,-70.1),('US','Jackson Hole',43.5,-110.76),
    ('CA','Banff',51.18,-115.57),('IT','Amalfi',40.63,14.6),('IT','Positano',40.63,14.48),
    ('IT','Capri',40.55,14.24),('IT','Lake Como',45.99,9.27),('IT','Cinque Terre',44.13,9.72),
    ('CH','Interlaken',46.69,7.86),('CH','Zermatt',46.02,7.75),('NO','Lofoten',68.19,13.81),
    ('NZ','Queenstown',-45.03,168.66),('TH','Koh Samui',9.51,100.0),('JP','Hakone',35.23,139.11),
    ('VN','Ha Long Bay',20.91,107.18),('PF','Bora Bora',-16.5,-151.74),('PE','Machu Picchu',-13.16,-72.55),
    ('IN','Goa',15.37,74.04),('ES','Mallorca',39.61,2.98),('ES','Tenerife',28.29,-16.63),
    ('MV','Maldives',3.2,73.22),('TR','Cappadocia',38.64,34.83),('HR','Hvar',43.17,16.44),
]
for i,(iso,name,lat,lon) in enumerate(extras,1):
    if not by_name[iso,key(name)]:
        add(-i,name,iso,'',lat,lon,500000)

def target(caption):
    iso, name = caption.split(' ',1)
    return next(iter(by_name[iso,key(name)]),None)

# Serve familiar metro names for outlying terminals, keeping all airports in
# the same destination on one pin. Add aliases only for known places.
overrides = {
    'US New York':'JFK LGA EWR SWF NYC', 'US Los Angeles':'LAX BUR LGB', 'US San Francisco':'SFO',
    'US Chicago':'ORD MDW', 'US Washington':'DCA IAD', 'US Miami':'MIA', 'US Seattle':'SEA',
    'US Dallas':'DFW DAL','US Las Vegas':'LAS','US Boston':'BOS','US Houston':'IAH HOU',
    'US Orlando':'MCO','US Denver':'DEN','US San Jose':'SJC','US Honolulu':'HNL','US Maui':'OGG',
    'CA Toronto':'YYZ YTZ','CA Vancouver':'YVR','CA Montréal':'YUL','GB London':'LHR LGW STN LTN LCY SEN',
    'FR Paris':'CDG ORY BVA','IT Milan':'MXP LIN BGY','IT Rome':'FCO CIA','IT Venice':'VCE',
    'CH Zürich':'ZRH','DE Frankfurt':'FRA','DE Munich':'MUC','DE Berlin':'BER','NL Amsterdam':'AMS',
    'IS Reykjavík':'KEF RKV','ES Barcelona':'BCN','ES Madrid':'MAD','TR Istanbul':'IST SAW',
    'GB Edinburgh':'EDI','NO Oslo':'OSL','FI Helsinki':'HEL','MA Marrakech':'RAK',
    'GR Athens':'ATH','GR Santorini':'JTR','PT Lisbon':'LIS','IE Dublin':'DUB','GB Manchester':'MAN',
    'JP Tokyo':'NRT HND','JP Osaka':'KIX ITM','KR Seoul':'ICN GMP','HK Hong Kong':'HKG',
    'CN Shanghai':'PVG SHA','CN Beijing':'PEK PKX','TW Taipei':'TPE TSA','IN Delhi':'DEL',
    'IN Bengaluru':'BLR','IN Mumbai':'BOM','SG Singapore':'SIN','MY Kuala Lumpur':'KUL SZB',
    'TH Bangkok':'BKK DMK','TH Phuket':'HKT','TH Koh Samui':'USM','ID Bali':'DPS',
    'ID Jakarta':'CGK','VN Ho Chi Minh City':'SGN','VN Hanoi':'HAN','PH Manila':'MNL',
    'NZ Queenstown':'ZQN','NZ Auckland':'AKL','AU Sydney':'SYD','AU Melbourne':'MEL',
    'AE Dubai':'DXB DWC','QA Doha':'DOH','AE Abu Dhabi':'AUH','ZA Johannesburg':'JNB',
    'BR São Paulo':'GRU CGH','BR Rio de Janeiro':'GIG SDU','AR Buenos Aires':'EZE AEP',
    'MX Mexico City':'MEX NLU','MX Cancún':'CUN','CO Bogotá':'BOG','CR San José':'SJO'
}
for city, airports in overrides.items():
    rec = target(city)
    if rec:
        codes.update({code:rec[0] for code in airports.split()})
    else:
        print('Check metro name:',city)

airport_data = fetch('https://davidmegginson.github.io/ourairports-data/airports.csv')
airport_names = {}
for a in csv.DictReader(io.StringIO(airport_data.decode('utf-8-sig'))):
    code,iso,place = a['iata_code'],a['iso_country'],a['municipality'].strip()
    # Include metro overrides too, but never invent names for city-only codes.
    if code and a['type'] not in ('closed','heliport') and a['name'].strip():
        airport_names[code] = a['name'].strip()
    if code in codes or not re.fullmatch('[A-Z]{3}',code) or a['scheduled_service']!='yes':
        continue
    if not place or a['type'] in ('closed','heliport'):
        continue
    lat,lon = float(a['latitude_deg']),float(a['longitude_deg'])
    def distance(rec):
        return math.hypot(lat-rec[3]/1000, (lon-rec[4]/1000)*math.cos(math.radians(lat)))
    options = by_name[iso,key(place)]
    closest = min(options,key=distance,default=None)
    if not closest or distance(closest) > 1.2:
        adm = a['iso_region'].partition('-')[2] if iso == 'US' else ''
        closest = add('a'+code,place,iso,adm,lat,lon,1000)
    if closest:
        codes[code]=closest[0]

popular = {
    'US New York':'NYC|New York City|NY', 'US Los Angeles':'LA', 'US San Francisco':'SF|San Fran',
    'US Washington':'Washington DC|DC|Washington D.C.', 'US Las Vegas':'Vegas',
    'GB London':'LON|London UK','JP Tokyo':'TYO|東京', 'KR Seoul':'서울',
    'AE Dubai':'دبي','IN Bengaluru':'Bangalore','IN Mumbai':'Bombay','IN Chennai':'Madras',
    'BR Rio de Janeiro':'Rio','MX Mexico City':'CDMX','VN Ho Chi Minh City':'Saigon|HCMC|Ho Chi Minh',
    'MA Marrakech':'Marrakesh','DE Munich':'München','AT Vienna':'Wien','IT Rome':'Roma',
    'IT Venice':'Venezia','IT Florence':'Firenze','IT Milan':'Milano','ES Ibiza':'Eivissa',
    'CH Lucerne':'Luzern','DE Frankfurt':'Frankfurt am Main','NL The Hague':'Den Haag',
    'DK Copenhagen':'København','CZ Prague':'Praha','BE Brussels':'Bruxelles',
    'PL Warsaw':'Warszawa','GR Athens':'Athina','PT Lisbon':'Lisboa','TH Koh Samui':'Ko Samui',
    'ID Bali':'Bali Indonesia','MY Kuala Lumpur':'KL','NZ Queenstown':'Queenstown NZ',
}
for caption, spellings in popular.items():
    rec = target(caption)
    if rec:
        for name in spellings.split('|'):
            aliases[name]=rec[0]
    else:
        print('Check alias:',caption)

cities = [rec for pop,rec in sorted(rows,key=lambda pair:-pair[0])]
used={r[2] for r in cities}
payload={'countries':countries,'regions':{k:v for k,v in regions.items() if k in used},
         'cities':cities,'aliases':aliases,'airports':codes,
         'airportNames':{code:airport_names[code] for code in codes if code in airport_names}}
assert len(cities) > 15000 and len(codes) > 2000 and len(cities) == len(by_id)
output=Path(__file__).resolve().parents[1] / 'assets' / 'cities.json'
output.write_text(json.dumps(payload,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
print(len(cities),'places,',len(codes),'airport codes,',output.stat().st_size,'bytes')
