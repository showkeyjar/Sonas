# Sonas ComfyUI Workflow Templates

This folder documents the default ComfyUI workflow shape that Sonas currently targets.

## Current default capability

Sonas currently treats these two flows as the stable default local image backbone:

- `txt2img`: generate a new frame directly from the current speech-driven prompt
- `img2img`: continue from the previous frame while preserving the main subject continuity

These defaults match the current adapter behavior in `server/comfy-adapter.mjs`.

## What Sonas does not yet treat as the default backbone

The current adapter does not explicitly orchestrate these as first-class default flows:

- ControlNet
- inpainting / local repaint
- upscale / hi-res fix pipelines
- multi-checkpoint branching pipelines
- more complex multi-stage post-processing graphs

You can still experiment with them directly inside ComfyUI, but Sonas does not currently assume those graphs are its stable default runtime path.

## Recommended usage

1. Start with a single-checkpoint `txt2img` workflow.
2. Add a matching `img2img` workflow for continuity updates.
3. Confirm `CheckpointLoaderSimple` can see the same checkpoint referenced by `COMFYUI_CHECKPOINT`.
4. Run `npm run doctor` to confirm Sonas can see both ComfyUI and the configured checkpoint.

## Template import notes

### txt2img

- After importing the template, replace the `CheckpointLoaderSimple` checkpoint name with the real model filename on your machine.
- Treat the `txt2img` template as the default first-frame workflow.
- Keep the base sampler structure intact until Sonas can reliably produce frames end to end.

### img2img

- In the `img2img` template, the `LoadImage` node is the previous-frame input slot.
- If you do not yet have a previous frame, generate one with `txt2img` first instead of testing `img2img` directly.
- When continuity drifts, adjust denoise first before introducing more complex graph changes.

## Runtime template export

The Sonas runtime panel can export per-profile workflow templates directly:

- starter
- balanced
- quality

Each profile provides:

- one `txt2img` template JSON
- one `img2img` template JSON

These exported JSON templates are meant to be practical starting points you can adapt inside ComfyUI.
