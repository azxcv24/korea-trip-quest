"""Visiting-order optimisation for free-order waypoints (OR-Tools routing solver)."""

from ortools.constraint_solver import pywrapcp, routing_enums_pb2

from ktq.domain.models import Place
from ktq.geo import distance_km


def order_waypoints(
    start: Place, waypoints: list[Place], end: Place | None, round_trip: bool
) -> list[Place]:
    """Return waypoints in the order minimising straight-line distance from start to end.

    Straight-line distance is only a proxy; transit connectivity is handled by the planner.
    Without a fixed end the path is open, modelled as a zero-cost dummy terminal node.
    """
    if len(waypoints) < 2:
        return list(waypoints)

    nodes = [start, *waypoints]
    if round_trip:
        end_node = 0
    elif end is not None:
        nodes.append(end)
        end_node = len(nodes) - 1
    else:
        end_node = len(nodes)
    size = max(len(nodes), end_node + 1)
    real = len(nodes)
    matrix = [
        [
            0 if i >= real or j >= real else round(distance_km(nodes[i], nodes[j]) * 1000)
            for j in range(size)
        ]
        for i in range(size)
    ]

    manager = pywrapcp.RoutingIndexManager(size, 1, [0], [end_node])
    routing = pywrapcp.RoutingModel(manager)

    def cost(from_index: int, to_index: int) -> int:
        return matrix[manager.IndexToNode(from_index)][manager.IndexToNode(to_index)]

    transit = routing.RegisterTransitCallback(cost)
    routing.SetArcCostEvaluatorOfAllVehicles(transit)
    params = pywrapcp.DefaultRoutingSearchParameters()
    params.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    params.local_search_metaheuristic = (
        routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    )
    params.time_limit.FromMilliseconds(300 if size <= 12 else 1500)
    solution = routing.SolveWithParameters(params)
    if solution is None:
        return list(waypoints)

    order: list[Place] = []
    index = routing.Start(0)
    while not routing.IsEnd(index):
        node = manager.IndexToNode(index)
        if 1 <= node <= len(waypoints):
            order.append(waypoints[node - 1])
        index = solution.Value(routing.NextVar(index))
    return order
