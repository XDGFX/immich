#!/usr/bin/env python3
"""Builds assets/search_regions.bin: the named regions the app's search box knows, with their boundaries.

Sources, all free to redistribute:
- Natural Earth 1:10m physical regions, public domain
- CAPAD 2024 terrestrial national parks, CC BY 4.0, Commonwealth of Australia (DCCEEW)
- National Parks (December 2022) Boundaries GB, Open Government Licence v3.0, ONS and Ordnance Survey

Run: python3 scripts/build_search_regions.py
"""

import gzip
import json
import pathlib
import re
import urllib.parse
import urllib.request

NATURAL_EARTH = (
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_geography_regions_polys.geojson"
)
CAPAD = "https://gis.environment.gov.au/gispubmap/rest/services/ogc_services/CAPAD/FeatureServer/0"
GB_PARKS = (
    "https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services/"
    "National_Parks_December_2022_Boundaries_GB_BUC/FeatureServer/0"
)
OUTPUT = pathlib.Path(__file__).parent.parent / "assets" / "search_regions.bin"

# A boundary may be out by this share of the region's width, but never by less than about 500 m, which is already finer
# than a search needs.
RELATIVE_TOLERANCE = 0.01
MIN_TOLERANCE = 0.005

EXPANSIONS = {
    "Mts.": "Mountains", "Mts": "Mountains", "Mt.": "Mount", "Ra.": "Range", "I.": "Island", "Is.": "Islands",
    "Pen.": "Peninsula", "Plat.": "Plateau", "PEN.": "Peninsula", "MTS.": "Mountains", "IS.": "Islands", "S.": "Sierra", "Cord.": "Cordillera", "Arch.": "Archipelago",
}

# Natural Earth's English names come from Wikidata, and a few are wrong or not what people type.
RENAMES = {
    "Grampian Mts.": ["Grampian Mountains", "Scottish Highlands"],
    "Utupua": ["Utupua"],
    "APPENNINI": ["Apennines", "Apennine Mountains"],
    "TASMANIA": ["Tasmania"],
    "Aru Islands": ["Aru Islands"],
    "Whitsunday Group": ["Whitsundays", "Whitsunday Islands"],
    "NULLARBOR PLAIN": ["Nullarbor Plain", "Nullarbor"],
    "KIMBERLEY PLATEAU": ["Kimberley Plateau", "Kimberley"],
    "Riviera": ["French Riviera", "Riviera", "Côte d'Azur"],
    "SOUTHERN ALPS": ["Southern Alps"],
    "Hawai‘i": ["Big Island"],
    "Fraser I.": ["K'gari", "Fraser Island"],
    "BALKAN PEN.": ["Balkans", "Balkan Peninsula"],
}


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": "region-builder"})
    with urllib.request.urlopen(request, timeout=300) as response:
        return json.load(response)


def fetch_layer(layer, where, fields):
    offset, features = 0, []
    while True:
        query = urllib.parse.urlencode({
            "where": where, "outFields": fields, "outSR": 4326, "geometryPrecision": 3,
            "maxAllowableOffset": MIN_TOLERANCE, "f": "geojson", "resultOffset": offset, "resultRecordCount": 500,
        })
        page = fetch(f"{layer}/query?{query}")["features"]
        features += page
        if len(page) < 500:
            return features
        offset += len(page)


def simplify(ring, tolerance):
    """Douglas-Peucker, without recursion."""
    keep = {0, len(ring) - 1}
    # A ring starts where it ends, so split it at its furthest point first.
    far = max(range(len(ring)), key=lambda i: (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2)
    keep.add(far)
    stack = [(0, far), (far, len(ring) - 1)]
    while stack:
        first, last = stack.pop()
        (ax, ay), (bx, by) = ring[first][:2], ring[last][:2]
        dx, dy = bx - ax, by - ay
        length = (dx * dx + dy * dy) ** 0.5
        worst, index = 0, None
        for i in range(first + 1, last):
            px, py = ring[i][:2]
            distance = abs(dx * (py - ay) - dy * (px - ax)) / length if length else ((px - ax) ** 2 + (py - ay) ** 2) ** 0.5
            if distance > worst:
                worst, index = distance, i
        if worst > tolerance:
            keep.add(index)
            stack += [(first, index), (index, last)]
    return [ring[i] for i in sorted(keep)]


def rings_of(geometry):
    """Every ring, outer or hole, as flat thousandths of a degree: x, y, x, y. An even-odd test needs no more."""
    if geometry is None:
        return []
    polygons = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
    outline = [point for polygon in polygons for ring in polygon for point in ring]
    if not outline:
        return []
    width = max(max(p[axis] for p in outline) - min(p[axis] for p in outline) for axis in (0, 1))
    tolerance = max(MIN_TOLERANCE, width * RELATIVE_TOLERANCE)
    rings = []
    for ring in (ring for polygon in polygons for ring in polygon):
        points = simplify(ring, tolerance) if len(ring) > 4 else ring
        flat = [round(value * 1000) for point in points for value in point[:2]]
        if len(flat) >= 8:
            rings.append(flat)
    return rings


def expand(name):
    words = [EXPANSIONS.get(word, word) for word in name.split()]
    name = " ".join(words)
    return name.title() if name.isupper() else name


def main():
    regions = {}

    def add(names, geometry):
        rings = rings_of(geometry)
        names = list(dict.fromkeys(name.strip() for name in names if name and name.strip()))
        if rings and names:
            region = regions.setdefault(names[0], {"names": names, "rings": []})
            region["names"] = list(dict.fromkeys(region["names"] + names))
            region["rings"] += rings

    for feature in fetch(NATURAL_EARTH)["features"]:
        properties = {key.upper(): value for key, value in feature["properties"].items()}
        name = properties["NAME"]
        if not name or properties["FEATURECLA"] == "Dragons-be-here":
            continue
        english = (properties.get("NAME_EN") or "").split("/")[0]
        add(RENAMES.get(name) or [english, expand(name)], feature["geometry"])

    for feature in fetch_layer(CAPAD, "TYPE LIKE '%National Park%'", "NAME"):
        name = re.sub(r"\s*\(.*?\)", "", feature["properties"]["NAME"]).strip()
        if not name.startswith("Unnamed"):
            add([f"{name} National Park"], feature["geometry"])

    for feature in fetch_layer(GB_PARKS, "1=1", "NPARK22NM"):
        name = re.sub(r"\s+National Park$", "", feature["properties"]["NPARK22NM"]).strip()
        plain = re.sub(r"^The ", "", name)
        add([f"{plain} National Park", plain], feature["geometry"])

    body = json.dumps(
        sorted(regions.values(), key=lambda region: region["names"][0]), ensure_ascii=False, separators=(",", ":")
    ).encode()
    OUTPUT.write_bytes(gzip.compress(body, 9, mtime=0))
    print(f"{len(regions)} regions, {len(body)} bytes, {OUTPUT.stat().st_size} compressed")


if __name__ == "__main__":
    main()
