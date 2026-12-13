# Browser vision · evidence and reproduction

## Integration

Mount the default exports in `frontend/src/modules/vision` and `frontend/src/modules/analyst` with `CaseToolsProps`. Both use the case's locale and leave map ownership with the host. Publish **only** the 17 files in `data/cache/v2/vision/` at `atlas/v2/vision/` (2,380,725 bytes).

| Relative file | Purpose |
| --- | --- |
| `smoke.onnx` | 1,332,945-byte smoke segmenter, SHA-256 `c758589d14943820961dceb85ba648ed3b252011b6e4058c01c6b5e5cac7a517` |
| `evaluation.json` | Protocol, individual held-out frames, counts, thresholds, sources and model digests |
| `evo-0.png` … `evo-14.png` | All 15 Evo test images. Each lossless atlas stacks a 256×144 RGB image over its resized manual mask. Only the top half enters inference. |

Keep the existing `models/burned-lraspp-mnv3.onnx` and `incidents/pinhao-2019-03-01/media/drone_replay_01.mp4`. The asset host must allow anonymous CORS, serve ONNX as binary and support video byte ranges. Vite bundles the existing ONNX Runtime Web WASM and worker. The private build directory `data/cache/v2/_vision-work` contains source archives, intermediate data and the isolated verification build. Exclude the whole directory from distribution.

## Scope and evidence

**Burned ground.** Ribeiro, Silva, Moreira & Costa, [BurnedAreaUAV v1.1](https://zenodo.org/records/7944963), CC BY 4.0. The local RAR has the v1.1 record's MD5 `dcbed0ebef1fa095076a53c92a7b2938`. The original 25 fps Pinhão video and 226 + 23 labels represent one event and camera. Reuse the project's LR-ASPP MobileNetV3 and its ImageNet normalization. The test frames 20,250–22,450 overlap the **time interval** of the validation frames. The one Flight row describes the 23 test images from that recording. There is no held-out flight for this task. The published video is a derivative. Pixel share has no ground scale.

On the 23 PNG test masks, pooled at 512×288 with nearest-neighbour labels, raw IoU was 0.94206, precision 0.95549 and recall 0.98529. These differ from the original pipeline's mean at label resolution. A second pass used the original video at −160 and −80 ms before each target, verifying alignment of decoded and labelled frames. All 23 terminal alignments passed. Smoothed IoU was 0.94242. This small difference does not establish a benefit on other recordings. The optional filter matches nine green-channel patches at quarter resolution, requires a textured consensus and warps the previous probability field by translation before blending 35% in overlapping pixels. A seek, weak match or gap of 550 ms or more prevents reuse. Rotation, parallax, zoom and georeferencing are out of scope.

**Smoke.** Julius Pesonen et al., National Land Survey of Finland, [Boreal Forest Fire subset C](https://etsin.fairdata.fi/dataset/1dce1023-493a-4d63-a906-f2a44f831898/data), [dataset description](https://www.nature.com/articles/s41597-025-05634-0), CC BY 4.0. Four separate prescribed burns filmed with a DJI Phantom 4. Acquisition sites are known. DJI filenames identify clips and do not establish sortie counts. All 1,417 used pairs passed Metax SHA-256 verification with no duplicated image digest. Skip 55 images without matching semi-automatic masks. Keep all 40 manually masked images exclusive to testing. The 1,377 SAM masks provide weak supervision only. Every used image contains some labelled smoke.

Each independent run fits a small U-Net from scratch, using two sites, a third for threshold choice and the fourth for testing. Use 24 epochs, fixed seeds 730–733, RGB 256×144, BCE plus soft Dice, AdamW, cosine schedule, horizontal flips and photometric augmentation. Pick the threshold that maximises pooled calibration IoU. No tuning on the manual masks. The first fold was designated for export before evaluation. Metrics pool pixel counts per site. The four rows correspond to four separately trained networks.

| Held out | Fit | Calibration | Cut | Manual n | IoU | Precision | Recall |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Evo (export) | Karkkila, Ruokolahti | Heinola | .6 | 15 | .540 | .637 | .780 |
| Heinola | Evo, Ruokolahti | Karkkila | .8 | 7 | .310 | .559 | .411 |
| Karkkila | Evo, Heinola | Ruokolahti | .2 | 12 | .596 | .971 | .607 |
| Ruokolahti | Heinola, Karkkila | Evo | .7 | 6 | .579 | .985 | .584 |

Mean site IoU 0.506. Nearby frames are correlated. Four Finnish sites cannot establish generalisation to another ecosystem. The Evo ONNX graph obtained 0.54029 pooled IoU on CPU. The browser comparison checks each of the 15 frames against the ONNX reference.

**Negative stress test.** Ming Wang, Peng Yue, Liangcun Jiang, Dayu Yu, Tianyu Tuo, Jian Li. [An open flame and smoke detection dataset for deep learning in remote sensing based fire detection](https://doi.org/10.1080/10095020.2024.2347922). Geo-Spatial Information Science 28(2), 511–526, 2024. [FASDD_UAV](https://doi.org/10.57760/sciencedb.j00104.00103), [raw mirror](https://huggingface.co/datasets/hanvithSai/gavin-fasdd-uav-raw), CC BY 4.0. Examine all 25,097 COCO records. Use every complete image in the first 128 MiB with a neither-class name and zero boxes, across original splits. None entered training or calibration. The deployed smoke model marked at least 1% of pixels in **59 of 89** such images. Mean marked fraction 6.09%. This is a convenience sample with unknown flight grouping. The annotation convention may miss real smoke. Boxes cannot measure pixel IoU. The app explicitly warns about false positives and never treats smoke or burned ground as flames.

On 2026-12-12 the [FLAME](https://doi.org/10.21227/qad6-r683) and [FLAME 2](https://doi.org/10.21227/swyw-6j78) DataPort pages required login to access dataset files. [Corsican Fire Database](https://cfdb.univ-corse.fr/) had a login and research terms. Excluded all three, along with D-Fire's mixed-provenance imagery. No authenticated dataset access, no redistribution of their files. The two distributed derivatives are resized images and labels from Boreal and learned smoke weights. Preserve credit and the [CC BY 4.0 terms](https://creativecommons.org/licenses/by/4.0/).

## Build and verify from repository root

Set `P` to the checkout with raw Pinhão data, built frontend and installed project dependencies. Python 3.12 uses its existing OpenCV and NumPy. Node 26 runs the type-stripped tests and ONNX checks. For an independent rebuild, download the public subset C folder ZIP via the Fairdata link above into `$W/boreal-download`. No access tokens are needed in the scripts. The original ZIP SHA-256 was `5a1e936fea8bc4b8a4ac0e1cc329fd0c321bfb5bd0de567392883676de7fd3ab`. ZIP packaging can vary, so check individual members.

```sh
P=/Users/alejandrotreny/Proyectos/fireline-atlas
PY="$P/data/cache/context/env/bin/python"
W=data/cache/v2/_vision-work
mkdir -p "$W"
curl -fsSL 'https://metax.fairdata.fi/v3/datasets/1dce1023-493a-4d63-a906-f2a44f831898/files?pagination=false' -o "$W/boreal.json"
HF=https://huggingface.co/datasets/hanvithSai/gavin-fasdd-uav-raw/resolve/4910724940a1e284a5821b02eaef9dc5598bc1bf
curl -fsSL "$HF/annotations.tar" -o "$W/annotations.tar"
curl -fsSL -r 0-134217727 "$HF/images.tar" -o "$W/negatives.tar"
"$PY" -B pipeline/vision_v2/prepare.py
MODAL_PROFILE=alejandrotreny100 modal run pipeline/vision_v2/train.py
"$PY" -B pipeline/vision_v2/export.py "$P"
node pipeline/vision_v2/verify.cjs "$P"
```

Only public resized training data go to Modal. The run [ap-0HWkxLjc5xlMgH8yKYFtNm](https://modal.com/apps/alejandrotreny100/main/ap-0HWkxLjc5xlMgH8yKYFtNm) used one NVIDIA L4, 100.944 s inside the function. The Modal billing report by app ID returned USD 0.02224221 GPU, 0.00348164 CPU, 0.00104807 memory and 0.00000238 egress, **USD 0.02677430** total. Retraining costs extra and GPU kernels may vary numerically.

Verification without retraining uses existing compact assets and the original checkout. Chrome runs isolated production chunks on an intercepted in-memory origin. No application server is needed. The test uses the real reference MP4 both as a static asset and as a selected local file. It checks requests, 15 predictions, timeline controls, language changes, narrow widths and the host seek callback. It does not exercise the final integrated 3D shell.

```sh
"$PY" -B -m unittest pipeline.vision_v2.test_vision
FIRELINE_DIST="$P/data/cache/staged" node --test frontend/src/modules/{analyst/engine,vision/stabilize}.test.mjs
ATLAS_DIST="$P/frontend/dist" ATLAS_DATA="$P/data/cache/staged" node frontend/scripts/qa/chrome-run.mjs frontend/src/modules/vision/verify-ui.mjs
(cd "$P/frontend" && node_modules/.bin/tsc -p tsconfig.app.json --noEmit && node_modules/.bin/eslint src/modules/vision src/modules/analyst)
```
