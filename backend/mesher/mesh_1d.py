"""1D member subdivision mesher for axial bar, planar truss, and Euler-Bernoulli beam."""

import math
from backend.schemas import (
    MeshData,
    MeshElement,
    MeshNode,
    MeshRequest,
)


def generate_mesh_1d(req: MeshRequest) -> MeshData:
    """Subdivide 1D members into finite elements while preserving keypoint/member maps."""
    if req.analysis_type not in ("bar", "truss", "beam"):
        raise ValueError(f"generate_mesh_1d does not support analysis_type='{req.analysis_type}'.")
    if not req.keypoints:
        raise ValueError("At least two keypoints are required for 1D meshing.")
    if not req.members:
        raise ValueError("At least one member is required for 1D meshing.")

    kp_map = {}
    for kp in req.keypoints:
        if kp.id in kp_map:
            raise ValueError(f"Duplicate keypoint ID {kp.id}.")
        kp_map[kp.id] = kp

    member_ids_seen = set()
    for m in req.members:
        if m.id in member_ids_seen:
            raise ValueError(f"Duplicate member ID {m.id}.")
        member_ids_seen.add(m.id)
        if m.start_kp not in kp_map or m.end_kp not in kp_map:
            raise ValueError(
                f"Member {m.id} references unknown keypoint ({m.start_kp}, {m.end_kp})."
            )
        if m.start_kp == m.end_kp:
            raise ValueError(f"Member {m.id} cannot connect keypoint {m.start_kp} to itself.")

    default_sub = req.default_subdivisions
    if default_sub is None:
        default_sub = 1 if req.analysis_type == "truss" else 4

    nodes: list[MeshNode] = []
    elements: list[MeshElement] = []
    keypoint_to_node: dict[int, int] = {}
    member_to_elements: dict[int, list[int]] = {}

    def get_or_create_kp_node(kp_id: int) -> int:
        if kp_id in keypoint_to_node:
            return keypoint_to_node[kp_id]
        kp = kp_map[kp_id]
        node_id = len(nodes)
        nodes.append(MeshNode(id=node_id, x=float(kp.x), y=float(kp.y)))
        keypoint_to_node[kp_id] = node_id
        return node_id

    for m in req.members:
        kp_a = kp_map[m.start_kp]
        kp_b = kp_map[m.end_kp]
        dx = kp_b.x - kp_a.x
        dy = kp_b.y - kp_a.y
        length = math.hypot(dx, dy)
        if length < 1e-12:
            raise ValueError(f"Member {m.id} has zero length.")

        start_kp_id = m.start_kp
        end_kp_id = m.end_kp
        if req.analysis_type in ("bar", "beam"):
            if abs(dy) > 1e-9:
                raise ValueError(
                    f"Member {m.id} must be horizontal (same y coordinate) for {req.analysis_type} analysis."
                )
            # Orient left-to-right (+x) so element local axes align with global +x
            if kp_b.x < kp_a.x:
                kp_a, kp_b = kp_b, kp_a
                start_kp_id, end_kp_id = end_kp_id, start_kp_id

        if m.n_subdivisions is not None:
            n_sub = m.n_subdivisions
        elif m.element_length is not None:
            n_sub = max(1, math.ceil(length / m.element_length - 1e-9))
        elif req.default_element_length is not None:
            n_sub = max(1, math.ceil(length / req.default_element_length - 1e-9))
        else:
            n_sub = default_sub

        if n_sub < 1:
            raise ValueError(f"Member {m.id} n_subdivisions must be >= 1.")
        if n_sub > 500:
            raise ValueError(
                f"Member {m.id} element length is too small ({n_sub} elements > 500 max per member)."
            )

        start_node_id = get_or_create_kp_node(start_kp_id)
        end_node_id = get_or_create_kp_node(end_kp_id)

        chain = [start_node_id]
        for step in range(1, n_sub):
            xi = step / n_sub
            x_val = kp_a.x + xi * (kp_b.x - kp_a.x)
            y_val = kp_a.y + xi * (kp_b.y - kp_a.y)
            mid_node_id = len(nodes)
            nodes.append(MeshNode(id=mid_node_id, x=float(x_val), y=float(y_val)))
            chain.append(mid_node_id)
        chain.append(end_node_id)

        elem_ids: list[int] = []
        for idx in range(n_sub):
            elem_id = len(elements)
            elements.append(
                MeshElement(
                    id=elem_id,
                    node_ids=[chain[idx], chain[idx + 1]],
                    member_id=m.id,
                )
            )
            elem_ids.append(elem_id)

        member_to_elements[m.id] = elem_ids

    return MeshData(
        analysis_type=req.analysis_type,
        nodes=nodes,
        elements=elements,
        keypoint_to_node=keypoint_to_node,
        member_to_elements=member_to_elements,
    )
