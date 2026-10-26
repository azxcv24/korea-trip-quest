"""Areas served by urban rail (도시철도·광역전철), used to keep synthetic subways where they exist."""

# (이름, 남, 북, 서, 동) — 광역전철이 닿는 대략적인 범위
METRO_AREAS: list[tuple[str, float, float, float, float]] = [
    ("수도권", 36.75, 37.95, 126.55, 127.75),  # 1호선 천안·신창, 경춘선 춘천까지
    ("부산·울산권", 35.05, 35.56, 128.85, 129.40),  # 부산 도시철도, 김해경전철, 동해선 태화강까지
    ("대구권", 35.78, 36.00, 128.45, 128.85),
    ("광주", 35.08, 35.22, 126.76, 126.95),
    ("대전", 36.28, 36.43, 127.30, 127.47),
]


def metro_area(lat: float, lng: float) -> str | None:
    for name, south, north, west, east in METRO_AREAS:
        if south <= lat <= north and west <= lng <= east:
            return name
    return None


def same_metro_area(a: tuple[float, float], b: tuple[float, float]) -> str | None:
    area = metro_area(*a)
    return area if area is not None and area == metro_area(*b) else None
