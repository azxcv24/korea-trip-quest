"""Geodesic helpers."""

import math

from ktq.domain.models import Place

EARTH_RADIUS_KM = 6371.0088


def haversine_km(a_lat: float, a_lng: float, b_lat: float, b_lng: float) -> float:
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    dp, dl = p2 - p1, math.radians(b_lng - a_lng)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(h))


def distance_km(a: Place, b: Place) -> float:
    return haversine_km(a.lat, a.lng, b.lat, b.lng)


def lerp(a: Place, b: Place, f: float) -> tuple[float, float]:
    """Point a fraction `f` of the way from a to b (planar; fine at city scale)."""
    return a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f
