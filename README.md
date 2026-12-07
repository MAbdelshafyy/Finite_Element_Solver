# Mini-ANSYS — 1D/2D Finite Element Analysis Solver

A full-stack 1D/2D Finite Element Analysis (FEA) web application developed for **MDPS363** using the Direct Stiffness Method (following Daryl L. Logan). It pairs a Python **FastAPI + NumPy/SciPy + Gmsh** solver backend with an interactive **React + TypeScript + Vite + Tailwind CSS + HTML5 Canvas** preprocessor and post-processor.

> **Built with Google Antigravity**
> - **Orchestrator Carbon Medium**: First stage (architecture planning and backend implementation)
> - **Claude Opus 5.5 High**: Frontend planning and initial frontend implementation
> - **Carbon Medium**: Remaining frontend implementation and all user-requested changes across both backend and frontend

---

## Supported Analysis Types

1. **1D Axial Bar** (`1 DOF/node: u_x`)
   - Concentrated nodal forces and uniform/linearly varying distributed axial line loads.
   - Axial displacement, reactions, and element axial stress.
2. **2D Planar Truss** (`2 DOFs/node: u_x, u_y`)
   - Pin and roller supports, nodal forces, and per-member axial stresses.
3. **1D Euler-Bernoulli Beam** (`2 DOFs/node: v, φ`)
   - Nodal forces, nodal moments, and uniform transverse distributed loads.
   - Smooth Hermite cubic deformed beam curve, Shear Force Diagram (SFD), Bending Moment Diagram (BMD), and maximum bending stress.
4. **2D Plane Stress (CST)** (`2 DOFs/node: u, v`)
   - 3-node Constant Strain Triangle (CST) meshing via **Gmsh**.
   - Vertex/edge displacement constraints and boundary edge tractions.
   - Elemental and area-averaged nodal contours for Von Mises (`σ_vm`), `σ_x`, `σ_y`, `τ_xy`, principal stresses, and displacement magnitude.

---

## Key Features

- **Interactive 2D Canvas Viewport**: Pan, zoom, grid, node/element hover inspection, pre-solve mesh/support/load rendering, and post-solve stress contours with colorbar legend.
- **Deformation Controls**: Undeformed/deformed overlay, auto-scaled deformation slider, and **True Scale (`1×`)** toggle.
- **Multi-Material Library & Unit Toggles**: Internal calculations strictly in base SI units (`m`, `N`, `Pa`, `N·m`, `rad`) with convenient display unit toggles.
- **5 Built-in Analytical Benchmarks** (`/api/benchmarks`):
  1. Axial bar under uniform distributed load
  2. 3-bar planar truss (Logan Ex. 3.5 in SI)
  3. Cantilever Euler-Bernoulli beam under uniform load (Logan Sec. 4.5 in SI)
  4. 2D plane stress uniaxial tension patch test
  5. 2D plane stress cantilever beam under end shear

---

## Project Structure

```text
.
├── docs/
│   └── MDPS363_Finite_Element_Project.pdf
├── backend/
│   ├── main.py                  # FastAPI app (/api/mesh, /api/solve, /api/benchmarks)
│   ├── schemas.py               # Pydantic request/response models
│   ├── benchmarks.py            # 5 analytical verification benchmarks
│   ├── requirements.txt         # Python dependencies
│   ├── mesher/
│   │   ├── mesh_1d.py           # 1D member subdivision (bar, truss, beam)
│   │   └── mesh_2d.py           # Gmsh 2D CST polygon mesher
│   ├── solver/
│   │   ├── assembly.py          # Direct stiffness assembly, DOF partitioning, reactions
│   │   ├── bar.py               # 1D axial bar solver
│   │   ├── truss.py             # 2D planar truss solver
│   │   ├── beam.py              # 1D Euler-Bernoulli beam solver + SFD/BMD
│   │   └── plane_stress.py      # 2D CST plane stress solver + Von Mises stress
│   └── tests/
│       └── test_solvers.py      # pytest verification suite
└── frontend/
    ├── package.json
    └── src/
        ├── api/                 # Backend API client
        ├── components/          # Sidebar, Viewport2D, ResultsPanel, VerifyPanel
        ├── model/               # Model state, presets, solve helpers
        └── types/               # TypeScript FEA & UI types
```

---

## Getting Started

### Prerequisites
- **Python 3.11+**
- **Node.js 18+** and **npm**

### 1. Backend Setup

```bash
python -m venv .venv
```

Activate the virtual environment:
- **Windows (PowerShell):** `.\.venv\Scripts\Activate.ps1`
- **macOS / Linux:** `source .venv/bin/activate`

Install dependencies and start the FastAPI server:

```bash
pip install -r backend/requirements.txt
uvicorn backend.main:app --reload
```

The API will run at `http://127.0.0.1:8000`.

### 2. Frontend Setup

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open the local Vite URL (typically `http://localhost:5173`) in your browser.

---

## Running Tests & Build Verification

### Backend Tests (`pytest`)
```bash
pytest backend/tests
```

### Frontend Typecheck & Production Build
```bash
npm --prefix frontend run build
```
