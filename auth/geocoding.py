import requests


def konum_adayları_getir(il: str, ilce: str) -> list[dict]:
    response = requests.get(
        "https://nominatim.openstreetmap.org/search",
        params={
            "q": f"{ilce.strip()}, {il.strip()}, Türkiye",
            "countrycodes": "tr",
            "format": "jsonv2",
            "addressdetails": 1,
            "limit": 5,
        },
        headers={"User-Agent": "GesTahminUygulamasi/1.0 (emirhannavdar0@gmail.com)"},
        timeout=5,
    )
    response.raise_for_status()
    return response.json()