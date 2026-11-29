"""Write the network's stations/terminals/ports as JSON (input for extract_local_streets.py).

uv run python scripts/dump_network_nodes.py nodes.json
"""

import json
import sys

from ktq.network.graph import build_network


def main() -> None:
    net = build_network()
    nodes = [
        {"id": n.id, "lat": n.lat, "lng": n.lng, "kind": str(n.kind)} for n in net.nodes.values()
    ]
    with open(sys.argv[1], "w") as f:
        json.dump(nodes, f, ensure_ascii=False)
    print(f"{len(nodes)} nodes → {sys.argv[1]}")


if __name__ == "__main__":
    main()
