"""HTTP API.

Stateless by design: the client (an offline-first PWA) owns the plan and sends it back with every
mutation, so the server never has to be reachable to *view* a plan and restarts lose nothing.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel

from ktq.domain.constraints import PRESETS, ConstraintPreset
from ktq.domain.models import Place, Plan, ReplanRequest, TripRequest
from ktq.planner.engine import Planner, PlanningError
from ktq.planner.themes import THEMES, Theme, search_places

router = APIRouter(prefix="/api")


def _planner(request: Request) -> Planner:
    return request.app.state.planner


PlannerDep = Annotated[Planner, Depends(_planner)]


class ReplanBody(BaseModel):
    plan: Plan
    request: ReplanRequest


class SelectBackupBody(BaseModel):
    plan: Plan
    segment_index: int
    itinerary_id: str


@router.get("/health")
async def health(planner: PlannerDep) -> dict[str, object]:
    return {"status": "ok", "providers": [p.name for p in planner.providers]}


@router.get("/presets")
async def presets() -> list[ConstraintPreset]:
    return PRESETS


@router.get("/themes")
async def themes() -> list[Theme]:
    return THEMES


@router.get("/places")
async def places(
    q: Annotated[str, Query(min_length=1)], limit: Annotated[int, Query(ge=1, le=50)] = 10
) -> list[Place]:
    return search_places(q, limit)


@router.post("/plans")
async def create_plan(req: TripRequest, planner: PlannerDep) -> Plan:
    try:
        return await planner.build(req)
    except PlanningError as e:
        raise HTTPException(422, str(e)) from e


@router.post("/plans/replan")
async def replan_plan(body: ReplanBody, planner: PlannerDep) -> Plan:
    try:
        return await planner.replan(body.plan, body.request)
    except PlanningError as e:
        raise HTTPException(422, str(e)) from e


@router.post("/plans/select-backup")
async def select_backup(body: SelectBackupBody, planner: PlannerDep) -> Plan:
    try:
        return await planner.select_backup(body.plan, body.segment_index, body.itinerary_id)
    except PlanningError as e:
        raise HTTPException(422, str(e)) from e
