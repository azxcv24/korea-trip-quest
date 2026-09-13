"""Route provider contract."""

from datetime import datetime
from typing import Protocol

from pydantic import BaseModel

from ktq.domain.models import Constraints, Itinerary, Place


class RouteQuery(BaseModel):
    origin: Place
    destination: Place
    depart_at: datetime
    constraints: Constraints


class RouteProvider(Protocol):
    """A source of candidate itineraries.

    Providers should push mode filters down to the upstream API where it supports them, but the
    planner re-validates every itinerary against the constraints, so over-returning is safe.
    """

    name: str

    async def search(self, query: RouteQuery) -> list[Itinerary]: ...
