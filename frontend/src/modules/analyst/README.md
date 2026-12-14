# Case analyst

The pure `answer(input, question)` function returns a contract-compatible Answer with a zero-based map index and source timestamp, or null. Query text stays in memory. The form is a bounded ES/EN/PT keyword grammar. It does not run an LLM or unrestricted queries. The host provides the current case, acquisition series, optional analysis, context, spectral data and EFFIS profile. Suggestions are evaluated against those inputs. Switches between cases discard the previous question.

| Question | Interpretation |
| --- | --- |
| ¿Qué superficie ardió? | Last mapped area. For a point or a global event, prefer the recorded area when available. |
| ¿Cómo avanzó el incendio? / Como avançou? / How did it spread? | Strongest evidence available: the known dated maps in order; otherwise a single outline with FIRMS detections by UTC day; otherwise the outline or record area alone. States that the ignition time is absent. A named step or pair of steps returns the net change there. Front speed and direction return nothing. |
| What changed at this step? | Current minus preceding map, preserving negative corrections. |
| ¿Cuánto creció entre el paso 1 y el paso 3? | Explicit difference between two real observations. Exact ISO timestamps or unambiguous dates also work. |
| Quando cresceu mais rápido? | Greatest positive adjacent area change divided by actual elapsed hours. No interpolation. Coverage changes affect this number. |
| Largest jump | Largest adjacent net increase, independent of the interval. |
| ¿Mayor retraso de entrega? | Maximum nonnegative difference between stated delivery and capture instants. |
| Highest wind, temperature or humidity (one at a time) | Maximum over map times using analysis fields or the matching hourly weather row. Explicit step selects a single value. |
| Pico de FRP | Maximum available radiative power. Daily records retain day precision. |
| ¿Cuántas detecciones? | Sum of observed FIRMS detections by UTC day. Missing coverage cannot imply zero detections. |
| Perímetro, desnivel, Natura 2000, dNBR | Map length, terrain range, estimated EFFIS overlap and published spectral median over valid pixels. |

Charts are in observation order. Gaps stay empty. Area rates measure map changes, and cannot indicate front velocity or the duration of a fire. GlobFire daily area shares may leave part of the event undated. Hourly GOFER data are reconstructions. On a mapped answer, the highlighted link calls `seek` and has a shareable one-based `step` URL. GlobFire links preserve `gy`. Other observations use a timestamp only when the host timeline supports one. Single outlines and undated summaries link to their record. The values table supports selecting other map observations. Unsupported qualifiers, ambiguous dates, causal and predictive requests can return no answer. Free prose outside the grammar can still be misclassified. The visible interpretation, formula and numbers make this auditable.

Run the tests and production UI harness as described in the vision pipeline README. The optional real-data test reads the published PT-FireSprd, GOFER, Ourense and EFFIS assets. The global event boundary tests use controlled inputs.
