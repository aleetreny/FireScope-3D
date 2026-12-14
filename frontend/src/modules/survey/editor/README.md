# Vertex editor

`import Editor from './editor'` draws and adjusts the geometry for every map
instrument: `mode` `point`, `line` or `polygon`, lon/lat points, ES/EN/PT.
The parent owns the geometry (`points` in, `onChange` out once per edit),
validation, results and the button to edit again. A new object needs a new
`key`. Undo and redo live inside the instance and survive `active=false`.

| Input | How |
|---|---|
| Mouse, touch | Click or tap adds. Drag a corner to move it. The small circles between two points insert one (tap or drag). The last point (line) or first corner (polygon) finishes. Double click finishes without zooming. |
| Keyboard | Focus the map: arrows pan under the centre mark, Enter adds there, Delete removes the chosen point, Ctrl/⌘+Z and Shift+Ctrl/⌘+Z or Ctrl+Y undo and redo, Escape drops the selection. |
| Precise | Add at the map centre, move the chosen point there, or type latitude and longitude (decimal point or comma, signs, N S E W/O, degrees minutes seconds). |
| Snap | Optional, only when `snap` is given: nearest reference corner, else edge, within 12 px (20 px by touch). |

With `active=false` the shape stays on the map and the editor neither listens
to the map nor renders its panel. While active it only prevents the map's
default behaviour when a gesture starts on a handle, and blocks the zoom of a
double click. It never moves the camera unless asked to show a point.

## Why direct drawing first, with the centre mark beside it

Two flows for the same task were built and tested on the real engine with the
Pinhão outline (`browser.test.mjs`, case *alternatives on a phone*).

- **A, direct.** A four-corner zone takes 5 taps and needs no panel. Panning and
  pinching added no stray point. It is the convention people already know
  (map apps, GIS), so it needs no explanation. A fingertip hides the point it
  places and cannot be used from a keyboard.
- **B, centre mark.** The same zone takes 10 inputs on a phone (open the precise
  tools, pan and press four times, finish) and the panel must stay open over
  part of the map. In exchange 4 of 4 corners landed exactly under the mark and
  it works without a pointer.

A stays the primary flow. B is kept for precision and accessibility: open
beside a mouse, folded on a phone, its mark shown while it has focus or is open
on a touch screen.

## Tests and bench

```sh
node --test src/modules/survey/editor/core.test.mjs
npx vite --config src/modules/survey/editor/harness/vite.config.mjs   # bench on :5199
node --test --test-concurrency=1 src/modules/survey/editor/browser.test.mjs
```

The bench mounts the real `Engine`, opens `?case=` (Pinhão by default) with
relief and passes its last outline as snap reference. It needs `public/atlas`
and `public/incidents`. Screenshots go to `$TMPDIR/fireline-editor-evidence`.

## Limits

- Longitudes stay continuous across the antimeridian and may exceed ±180°.
  Normalise before storing if needed.
- No self-intersection or geometry check here: that belongs to the parent.
- While editing, the case hover tooltip of the engine can still appear over
  the scar. A dragged corner is hidden by the finger. Use the centre mark for
  exact placement.
- Midpoints appear only on segments longer than 40 px (64 px by touch).
- Touch tests use Chrome emulation. They are not a real phone.
