# RoomCraft

A 3D room planner that runs in the browser. Set a room's size, place furniture to scale, see it in the light of its own window, and share the result as a link.

Nothing is uploaded. Your design is stored in your browser, and a share link carries the whole design inside it.

<p align="center">
  <a href="https://room-craft-nu.vercel.app/">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/demo-still.webp" />
      <source type="image/avif" srcset="docs/media/demo.avif" />
      <img src="docs/media/demo.webp" width="100%" alt="A sunlit bedroom with the name RoomCraft painted on the wall. The camera backs out to show it as a model. The room is stripped to lines, measured, lit through its window and furnished, tries on three styles, gets a desk from a typed request, and turns into a floor plan." />
    </picture>
  </a>
  <br/>
  <b><a href="https://room-craft-nu.vercel.app/film.mp4">Watch it with sound</a></b> or <b><a href="https://room-craft-nu.vercel.app/">open the live demo</a></b>
  <br/>
  <sub>Rendered by the app itself. The camera moves, transitions, measuring tapes, lettering and sound were added for the film.</sub>
</p>

## What it does

- **Rooms to scale.** Pull a tape or type a length the way you would say it: `2.4 m`, `240cm`, `7' 10"`. You can also trace a picture of a floor plan: draw a box over the room and give the real length of one side.
- **17 kinds of furniture, any size, 11 materials.** Choose the number of doors, drawers, shelves or seats. Ten styles repaint the walls, floor and furniture in one click.
- **Four views.** 3D, straight down, a floor plan drawing, and a walkthrough at eye height. The 3D views can also cut the walls away or show lines only.
- **Checks while you plan.** Overlapping pieces, blocked doors and windows, and room to walk.
- **Plain requests.** Type "Add a walnut desk 1.6 m wide" or "Change everything to oak". A language model answers if there is one. Without it, short requests still work.
- **Files to keep.** The view as a PNG, a shopping list as CSV, and the design itself as a file you can open again.

## Getting started

You need Node.js 20.19 or later (or 22.12 or later) and npm.

```bash
git clone https://github.com/SHAYAN-ABRAR/RoomCraft.git
cd RoomCraft
npm install
npm run dev
```

Then open http://localhost:5173.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server |
| `npm run build` | Checks types and builds the site into `dist` |
| `npm run preview` | Serves that build locally |
| `npm run lint` | Lints with Oxlint |
| `npm run check` | Tests the geometry, light, share links and the assistant's rules |
| `npm run pictures` | Photographs the furniture and materials again for the library. Run it after changing a model, a material or the light. Needs Chrome |

## Shortcuts

| Key | Action |
| --- | --- |
| `1` `2` `3` `4` | 3D, top, plan, walk |
| `F` | Fit the room in view |
| `D` | Show or hide dimensions |
| `G` | Move in 5 cm steps |
| `W` | Pull pieces flush to nearby walls |
| `R`, `Shift+R` | Turn 15° left or right |
| Arrow keys | Nudge by 5 cm |
| `L` | Lock in place |
| `Ctrl+D`, `Delete` | Duplicate, remove |
| `Ctrl+Z`, `Ctrl+Shift+Z` | Undo, redo |
| `/` | Go to the request line |

In the walkthrough, `W` `A` `S` `D` or the arrow keys walk, and a double-click on the floor takes you there.

## The language model (optional)

**On your computer**, the planner looks for [Ollama](https://ollama.com) at `http://localhost:11434`. Set the model at the top of [`src/ai/ollama.ts`](src/ai/ollama.ts):

```ts
export const OLLAMA_URL = 'http://localhost:11434'
export const OLLAMA_MODEL = 'gemma4:31b-cloud'
```

**On Vercel**, the site asks [`api/chat.ts`](api/chat.ts), which calls Ollama Cloud. Add `OLLAMA_API_KEY` to the project's environment variables.

## How the picture is made

There are no model or texture files. Furniture is built from its measurements, and wood, cloth, leather, metal, stone and plaster are generated on the graphics card as colour, normal, roughness and occlusion maps.

Sunlight comes through the room's own windows, and the light that bounces off its walls, floor and furniture is worked out from their colours. While you move something, the renderer lowers its resolution if the graphics chip cannot keep up. Once the view is still, it averages 64 frames for smooth edges, soft shadows and lens blur, and then stops.

| Folder | What is in it |
| --- | --- |
| `src/scene` | The renderer: furniture, room shell, materials, light, camera |
| `src/components` | The interface |
| `src/store` | The design, its undo history and local storage |
| `src/data` | Furniture, materials and styles |
| `src/ai` | Requests: the model, the fixed rules, and what they may change |

The look is set in two places: [`src/theme.ts`](src/theme.ts) for light, camera and grading, and [`src/globals.css`](src/globals.css) for colours, type and spacing.

Built with React, TypeScript, Vite, Three.js, React Three Fiber, Zustand and Tailwind CSS.

## License

MIT. Built by [Shayan Abrar](https://github.com/SHAYAN-ABRAR).
