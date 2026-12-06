"""2D polygon CST triangular mesher powered by Gmsh."""

import threading
import gmsh
from backend.schemas import (
    MeshData,
    MeshElement,
    MeshNode,
    MeshRequest,
)

_GMSH_LOCK = threading.Lock()


def _polygon_signed_area(coords: list[tuple[float, float]]) -> float:
    area2 = 0.0
    n = len(coords)
    for i in range(n):
        x1, y1 = coords[i]
        x2, y2 = coords[(i + 1) % n]
        area2 += x1 * y2 - x2 * y1
    return 0.5 * area2


def generate_mesh_2d(req: MeshRequest) -> MeshData:
    """Generate a 2D triangular CST mesh using Gmsh with vertex and boundary edge maps."""
    if req.analysis_type != "plane_stress":
        raise ValueError("generate_mesh_2d only supports analysis_type='plane_stress'.")

    vertices = req.vertices
    n_v = len(vertices)
    if n_v < 3:
        raise ValueError("At least 3 polygon vertices are required for 2D meshing.")
    if req.element_size <= 0:
        raise ValueError("element_size must be strictly positive.")

    seen_ids = set()
    for v in vertices:
        if v.id in seen_ids:
            raise ValueError(f"Duplicate polygon vertex ID {v.id}.")
        seen_ids.add(v.id)

    area = _polygon_signed_area([(v.x, v.y) for v in vertices])
    if abs(area) < 1e-12:
        raise ValueError("Polygon vertices are collinear or enclose zero area.")

    with _GMSH_LOCK:
        gmsh.initialize(interruptible=False)
        try:
            gmsh.option.setNumber("General.Terminal", 0)
            gmsh.model.add("plane_stress_domain")

            p_tags = [
                gmsh.model.geo.addPoint(float(v.x), float(v.y), 0.0, float(req.element_size))
                for v in vertices
            ]
            l_tags = [
                gmsh.model.geo.addLine(p_tags[i], p_tags[(i + 1) % n_v])
                for i in range(n_v)
            ]
            curve_loop = gmsh.model.geo.addCurveLoop(l_tags)
            surf = gmsh.model.geo.addPlaneSurface([curve_loop])
            gmsh.model.geo.synchronize()

            gmsh.option.setNumber("Mesh.CharacteristicLengthMin", float(req.element_size) * 0.8)
            gmsh.option.setNumber("Mesh.CharacteristicLengthMax", float(req.element_size))
            gmsh.model.mesh.generate(2)

            node_tags, node_coords, _ = gmsh.model.mesh.getNodes()
            if len(node_tags) == 0:
                raise ValueError("Gmsh failed to generate mesh nodes.")

            nodes: list[MeshNode] = []
            tag_to_idx: dict[int, int] = {}
            for i, tag in enumerate(node_tags):
                tag_int = int(tag)
                idx = len(nodes)
                tag_to_idx[tag_int] = idx
                nodes.append(
                    MeshNode(
                        id=idx,
                        x=float(node_coords[3 * i]),
                        y=float(node_coords[3 * i + 1]),
                    )
                )

            vertex_to_node: dict[int, int] = {}
            for i, v in enumerate(vertices):
                v_tags, _, _ = gmsh.model.mesh.getNodes(0, p_tags[i])
                if len(v_tags) == 0:
                    raise ValueError(f"Could not locate mesh node for vertex {v.id}.")
                vertex_to_node[v.id] = tag_to_idx[int(v_tags[0])]

            edge_to_segments: dict[int, list[tuple[int, int]]] = {}
            for edge_idx, l_tag in enumerate(l_tags):
                e_types, _, e_node_tags = gmsh.model.mesh.getElements(1, l_tag)
                segments: list[tuple[int, int]] = []
                for etype, ntags in zip(e_types, e_node_tags):
                    if int(etype) == 1:  # 2-node line segment
                        for j in range(0, len(ntags), 2):
                            n_a = tag_to_idx[int(ntags[j])]
                            n_b = tag_to_idx[int(ntags[j + 1])]
                            segments.append((n_a, n_b))
                edge_to_segments[edge_idx] = segments

            s_types, _, s_node_tags = gmsh.model.mesh.getElements(2, surf)
            elements: list[MeshElement] = []
            for etype, ntags in zip(s_types, s_node_tags):
                if int(etype) == 2:  # 3-node CST triangle
                    for j in range(0, len(ntags), 3):
                        n0 = tag_to_idx[int(ntags[j])]
                        n1 = tag_to_idx[int(ntags[j + 1])]
                        n2 = tag_to_idx[int(ntags[j + 2])]
                        # Enforce strict CCW node ordering so 2A > 0
                        x0, y0 = nodes[n0].x, nodes[n0].y
                        x1, y1 = nodes[n1].x, nodes[n1].y
                        x2, y2 = nodes[n2].x, nodes[n2].y
                        twice_area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
                        if twice_area < 0.0:
                            n1, n2 = n2, n1
                            twice_area = -twice_area
                        if twice_area <= 1e-16:
                            continue
                        elements.append(
                            MeshElement(id=len(elements), node_ids=[n0, n1, n2])
                        )

            if not elements:
                raise ValueError("Gmsh generated no valid triangular CST elements.")

        finally:
            gmsh.finalize()

    return MeshData(
        analysis_type="plane_stress",
        nodes=nodes,
        elements=elements,
        vertex_to_node=vertex_to_node,
        edge_to_segments=edge_to_segments,
    )
