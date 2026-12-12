"""Optional regeneration of the frozen place lookup using local gazetteer extracts."""
import csv
from zipfile import ZipFile
from pathlib import Path

import pandas as pd
import pyogrio
from pyproj import Geod

RAW = Path(__file__).resolve().parents[2] / 'data/raw/euro-atlas'


def main():
    events = pyogrio.read_dataframe(RAW / 'FireSpread_MedEU.zip')
    countries = pyogrio.read_dataframe(RAW / 'countries.zip', columns=['ISO_A2_EH'])
    geod = Geod(ellps='WGS84')
    places = {}
    rows = []
    for effis, group in events[events.Prop_step > 0].groupby('EFFIS_id'):
        center = group.to_crs(4326).geometry.iloc[-1].centroid
        country = countries[countries.contains(center)].ISO_A2_EH.item()
        if country not in places:
            with ZipFile(RAW / f'gazetteer/{country}.zip') as z:
                data = pd.read_csv(z.open(f'{country}.txt'), sep='\t', header=None,
                               quoting=csv.QUOTE_NONE, usecols=[0, 1, 4, 5, 6, 7])
            places[country] = data[(data[6] == 'P') & data[7].isin(
                ['PPL', 'PPLA', 'PPLA2', 'PPLA3', 'PPLA4', 'PPLC', 'PPLL', 'PPLX'])]
        candidates = places[country]
        distances = geod.inv([center.x] * len(candidates), [center.y] * len(candidates),
                             candidates[5], candidates[4])[2]
        nearest = candidates.iloc[distances.argmin()]
        rows.append([effis, country, nearest[0], nearest[1], nearest[5], nearest[4],
                     round(distances.min() / 1000, 2)])
    with Path(__file__).with_name('places.csv').open('w', encoding='utf-8') as file:
        writer = csv.writer(file, lineterminator='\n')
        writer.writerow(['effis', 'country', 'geonameId', 'name', 'lon', 'lat', 'distanceKm'])
        writer.writerows(rows)


if __name__ == '__main__':
    main()
