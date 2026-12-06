"""Global direct stiffness assembly, DOF partitioning, singularity checks, and reactions."""

from typing import Sequence
import numpy as np
from backend.schemas import (
    DisplacementBC,
    MeshData,
    PointLoad,
    SupportReaction,
)


class UnstableStructureError(ValueError):
    """Raised when the assembled system is singular, under-constrained, or ill-conditioned."""


def assemble_global_system(
    n_dofs: int,
    element_stiffnesses: Sequence[np.ndarray],
    element_dof_maps: Sequence[Sequence[int]],
) -> np.ndarray:
    """Assemble global stiffness matrix [K] via direct stiffness method."""
    K = np.zeros((n_dofs, n_dofs), dtype=np.float64)
    for k_e, dofs in zip(element_stiffnesses, element_dof_maps):
        idx = np.asarray(dofs, dtype=np.int64)
        K[np.ix_(idx, idx)] += k_e
    return K


def solve_partitioned_system(
    K: np.ndarray,
    f_nodal: np.ndarray,
    f_equiv: np.ndarray,
    constrained_dofs: dict[int, float],
) -> tuple[np.ndarray, np.ndarray]:
    """Partition [K] into free/constrained DOFs, solve for {d}, and compute {R} = [K]{d} - {F_equiv}."""
    n_dofs = K.shape[0]
    if n_dofs == 0:
        raise UnstableStructureError("Model has zero degrees of freedom.")
    if not constrained_dofs:
        raise UnstableStructureError(
            "Structure is unconstrained (no supports defined). Add displacement boundary conditions to prevent rigid-body motion."
        )

    c_idx = np.array(sorted(constrained_dofs.keys()), dtype=np.int64)
    d_c = np.array([constrained_dofs[int(i)] for i in c_idx], dtype=np.float64)

    all_idx = np.arange(n_dofs, dtype=np.int64)
    free_mask = np.ones(n_dofs, dtype=bool)
    free_mask[c_idx] = False
    f_idx = all_idx[free_mask]

    F_total = f_nodal + f_equiv
    d = np.zeros(n_dofs, dtype=np.float64)
    d[c_idx] = d_c

    if len(f_idx) > 0:
        K_ff = K[np.ix_(f_idx, f_idx)]
        K_fc = K[np.ix_(f_idx, c_idx)]
        F_f = F_total[f_idx]
        rhs = F_f - K_fc @ d_c

        diag = np.abs(np.diag(K_ff))
        if np.any(diag < 1e-12):
            raise UnstableStructureError(
                "Structure is unstable or has an unconstrained degree of freedom (zero stiffness diagonal)."
            )

        try:
            cond = float(np.linalg.cond(K_ff))
        except np.linalg.LinAlgError as exc:
            raise UnstableStructureError(
                "Structure stiffness matrix is singular; check supports and member connectivity."
            ) from exc

        if not np.isfinite(cond) or cond > 1e12:
            raise UnstableStructureError(
                f"Structure is unstable or insufficiently constrained (stiffness condition number = {cond:.2e})."
            )

        try:
            d_f = np.linalg.solve(K_ff, rhs)
        except np.linalg.LinAlgError as exc:
            raise UnstableStructureError(
                "Structure stiffness matrix is singular; add supports to eliminate rigid-body modes or mechanisms."
            ) from exc

        d[f_idx] = d_f

    # Reactions exclude concentrated nodal loads f_nodal so support reactions satisfy static equilibrium
    R = K @ d - f_equiv
    return d, R


def resolve_bc_nodes(bc: DisplacementBC, mesh: MeshData) -> list[int]:
    """Resolve a DisplacementBC target to mesh node IDs."""
    n_nodes = len(mesh.nodes)
    if bc.node_id is not None:
        if bc.node_id < 0 or bc.node_id >= n_nodes:
            raise ValueError(f"DisplacementBC references invalid node_id={bc.node_id}.")
        return [bc.node_id]
    if bc.keypoint_id is not None:
        if bc.keypoint_id not in mesh.keypoint_to_node:
            raise ValueError(f"DisplacementBC references unknown keypoint_id={bc.keypoint_id}.")
        return [mesh.keypoint_to_node[bc.keypoint_id]]
    if bc.vertex_id is not None:
        if bc.vertex_id not in mesh.vertex_to_node:
            raise ValueError(f"DisplacementBC references unknown vertex_id={bc.vertex_id}.")
        return [mesh.vertex_to_node[bc.vertex_id]]
    if bc.edge_index is not None:
        if bc.edge_index not in mesh.edge_to_segments:
            raise ValueError(f"DisplacementBC references unknown edge_index={bc.edge_index}.")
        edge_nodes: set[int] = set()
        for na, nb in mesh.edge_to_segments[bc.edge_index]:
            edge_nodes.add(na)
            edge_nodes.add(nb)
        return sorted(edge_nodes)
    raise ValueError("DisplacementBC has no valid target.")


def resolve_point_load_node(load: PointLoad, mesh: MeshData) -> int:
    """Resolve a PointLoad target to a single mesh node ID."""
    n_nodes = len(mesh.nodes)
    if load.node_id is not None:
        if load.node_id < 0 or load.node_id >= n_nodes:
            raise ValueError(f"PointLoad references invalid node_id={load.node_id}.")
        return load.node_id
    if load.keypoint_id is not None:
        if load.keypoint_id not in mesh.keypoint_to_node:
            raise ValueError(f"PointLoad references unknown keypoint_id={load.keypoint_id}.")
        return mesh.keypoint_to_node[load.keypoint_id]
    if load.vertex_id is not None:
        if load.vertex_id not in mesh.vertex_to_node:
            raise ValueError(f"PointLoad references unknown vertex_id={load.vertex_id}.")
        return mesh.vertex_to_node[load.vertex_id]
    raise ValueError("PointLoad has no valid target.")


def collect_constrained_dofs(
    supports: Sequence[DisplacementBC],
    mesh: MeshData,
    dof_fields: Sequence[tuple[str, int]],
) -> tuple[dict[int, float], dict[int, set[str]]]:
    """Build global constrained DOF map and per-node constrained field sets.

    Edge BCs are applied before point (node/keypoint/vertex) BCs so explicit corner
    constraints cleanly refine or override edge constraints when needed.
    """
    constrained_dofs: dict[int, float] = {}
    node_constrained_fields: dict[int, set[str]] = {}

    ordered = sorted(supports, key=lambda b: 0 if b.edge_index is not None else 1)
    dofs_per_node = len(dof_fields)

    for bc in ordered:
        node_ids = resolve_bc_nodes(bc, mesh)
        for nid in node_ids:
            for field_name, local_offset in dof_fields:
                val = getattr(bc, field_name)
                if val is not None:
                    gdof = nid * dofs_per_node + local_offset
                    constrained_dofs[gdof] = float(val)
                    node_constrained_fields.setdefault(nid, set()).add(field_name)

    return constrained_dofs, node_constrained_fields


def build_support_reactions(
    R: np.ndarray,
    node_constrained_fields: dict[int, set[str]],
    dof_fields: Sequence[tuple[str, int]],
    reaction_attr_map: dict[str, str],
) -> list[SupportReaction]:
    """Extract SupportReaction entries for every node having at least one constrained DOF."""
    dofs_per_node = len(dof_fields)
    reactions: list[SupportReaction] = []
    for nid in sorted(node_constrained_fields.keys()):
        fields = node_constrained_fields[nid]
        kwargs: dict[str, float | int] = {"node_id": nid}
        for field_name, local_offset in dof_fields:
            if field_name in fields:
                attr = reaction_attr_map[field_name]
                kwargs[attr] = float(R[nid * dofs_per_node + local_offset])
        reactions.append(SupportReaction(**kwargs))
    return reactions
