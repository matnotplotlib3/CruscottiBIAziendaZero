"""Convert ISTAT 2026 Veneto province boundaries to WGS84 GeoJSON.

Source: ISTAT, Confini delle unità amministrative a fini statistici,
generalized boundaries as of 1 January 2026. Install pyshp and pyproj,
extract ProvCM01012026_g_WGS84.shp from the official ZIP, and set
ISTAT_PROVINCE_SHP to its path before running this script.
"""

import json
import os
from pathlib import Path

import shapefile
from pyproj import Transformer


ROOT = Path(__file__).resolve().parent.parent
SHP_PATH = Path(os.environ["ISTAT_PROVINCE_SHP"])
PROVINCE_NAMES = {"BL": "Belluno", "PD": "Padova", "RO": "Rovigo", "TV": "Treviso", "VE": "Venezia", "VI": "Vicenza", "VR": "Verona"}
transform = Transformer.from_crs("EPSG:32632", "EPSG:4326", always_xy=True)


def transform_coordinates(value):
    if isinstance(value[0], (float, int)):
        lon, lat = transform.transform(value[0], value[1])
        return [round(lon, 6), round(lat, 6)]
    return [transform_coordinates(item) for item in value]


provinces = {"type": "FeatureCollection", "features": []}
reader = shapefile.Reader(str(SHP_PATH), encoding="utf-8")
for feature in reader.iterShapeRecords():
    sigla = feature.record.as_dict()["SIGLA"]
    if sigla not in PROVINCE_NAMES:
        continue
    geom = feature.shape.__geo_interface__
    provinces["features"].append({
        "type": "Feature",
        "properties": {"sigla": sigla, "provincia": PROVINCE_NAMES[sigla]},
        "geometry": {"type": geom["type"], "coordinates": transform_coordinates(geom["coordinates"])},
    })

if len(provinces["features"]) != 7:
    raise SystemExit("Geometrie provinciali incomplete")
output = ROOT / "web" / "veneto-province.geojson"
output.write_text(json.dumps(provinces, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"{len(provinces['features'])} province, {output.stat().st_size} byte")
