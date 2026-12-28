# Detailed camera model

Builds `src/imports/playground/camera-detailed.glb`, used by `src/playground/CameraDetailed.tsx`.

    npm install
    npm run build

The shape lives in `shapes.mjs` (sizes at the top). `build.mjs` meshes it, bakes the soft shading and compresses it. It takes one to two minutes. Set `DRAFT=1` for a quick preview.

`npm run pack` redoes only the last step from the previous build, in seconds: `DETAIL` (default 4) sets how much the shape may be simplified, `SMOOTH` (default 0.03) how much the shading may. Faces the page can never show are left out; if the camera is ever turned further, widen `EYES` in `build.mjs`.
