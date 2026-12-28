# How the SDGs Connect Our World (Vite + Three.js)

Interactive 3D orbital SDG Globe and low-poly SDG scenes built with Vite and Three.js.

## Setup

1. Install dependencies (installs `three@0.160.0`):

   ```bash
   npm install
   ```

2. All globe textures are already bundled in `public/textures/`:
   - `earth.jpg` (color-graded equirectangular Earth texture)
   - `earth_roughness.jpg` (glossy ocean / matte land roughness map)
   - `clouds.png` (seamless drifting cloud layer)

3. Start the dev server:

   ```bash
   npm run dev
   ```

4. Build for production:

   ```bash
   npm run build
   npm run preview
   ```

## Key Features

- **3D Tilted Orbital Rings:** 4 color-coded tilted orbital tracks (`Biosphere`, `Society`, `Economy`, `Partnership`) with 17 glossy satellite nodes using perspective depth scaling and dynamic z-sorting.
- **Interactive Pillar Filter:** Click any pillar in the bottom glass legend bar to highlight its ring and connections.
- **Drag-to-Rotate Earth:** Drag horizontally/vertically on the globe with smooth inertia and drifting clouds.
- **Glowing Connection Arcs:** Hover for quick previews or click any SDG node to view its curved 3D `QuadraticBezierCurve3` links and details card.
- **Lazy-Loaded 3D Scenes & Ambient Audio:** Interactive SDG 6 water island and 16-goal village scenes load on demand with Raycaster landmark tooltips, particle effects, cascading failure pills, and procedural Web Audio API soundscapes.
