"""Package all Evo examples, Pinhão masks and FASDD negative controls for ONNX parity."""
import hashlib
import json
from pathlib import Path
import sys
import tarfile

import cv2
import numpy as np

WORK = Path('data/cache/v2/_vision-work')
OUT = WORK.parent / 'vision'


def controls():
    negatives = set()
    digests = {
        'annotations.tar': '3b6ac55ad90aa1069aef39743827d4de40cf9259df04bbde3e62f2276df747fe',
        'negatives.tar': '91dc920539d4f97a95d6ae7d61975993d48839d7c1ce923c526db83ff4399ab5',
    }
    for name, checksum in digests.items():
        with (WORK / name).open('rb') as source:
            assert hashlib.file_digest(source, 'sha256').hexdigest() == checksum, name
    with tarfile.open(WORK / "annotations.tar") as a:
        for part in ("train", "val", "test"):
            data = json.load(a.extractfile("annotations/COCO_UAV/Annotations/" + part + ".json"))
            annotated = {box["image_id"] for box in data["annotations"]}
            negatives.update(i["file_name"] for i in data["images"]
                             if i["file_name"].startswith("neitherFireNorSmoke_") and i["id"] not in annotated)
    archive = WORK / "negatives.tar"
    with tarfile.open(archive, mode="r|") as a:
        for item in a:
            if item.offset_data + item.size > archive.stat().st_size:
                break
            name = Path(item.name).name
            if name in negatives:
                raw = np.frombuffer(a.extractfile(item).read(), np.uint8)
                yield name, cv2.resize(cv2.imdecode(raw, 1), (256, 144), interpolation=cv2.INTER_AREA)


def export(base):
    report = json.loads((WORK / "training.json").read_text())
    d = np.load(WORK / 'smoke.npz')
    x, y = d['x'], d['y']
    checks = []
    with (WORK / 'check.bin').open('wb') as out:
        def push(task, name, rgb, mask):
            checks.append(dict(task=task, name=name))
            out.write(rgb.tobytes())
            out.write(mask.astype(np.uint8).tobytes())

        for k, name in enumerate(report["folds"][0]["tests"]):
            i = d['names'].tolist().index(name)
            push('evo', name, x[i], y[i])
            stack = np.vstack([x[i], np.repeat(y[i, :, :, None], 3, axis=2).astype(np.uint8)*255])
            assert cv2.imwrite(str(OUT / f'evo-{k}.png'), stack[:, :, ::-1])

        for name, image in controls():
            push('negative', name, image[:, :, ::-1], np.zeros((144, 256)))
        folder = base / "data/raw/burnedareauav/BurnedAreaUAV_dataset/PNG/test"
        video = cv2.VideoCapture(str(folder.parent.parent / "MP4_video/original_prescribed_burn_video.mp4"))
        for path in sorted((folder / "frames").glob("*.png")):
            mask = cv2.imread(str(folder / "msks" / path.name.replace("frame", "mask")), 0)
            # Two preceding frames (160 and 80 ms) give a short warm-up without future data.
            frame = int(path.stem.split('_')[1])
            video.set(cv2.CAP_PROP_POS_FRAMES, frame - 4)
            for j in range(5):
                ok, bgr = video.read()
                assert ok
                if j in (0, 2):
                    push('warmup', str(frame-4+j), cv2.resize(bgr, (512, 288),
                         interpolation=cv2.INTER_AREA)[:, :, ::-1], np.zeros((288, 512)))
            # Check video indexing against the labelled frame instead of relying on FPS alone.
            assert np.mean(cv2.absdiff(bgr, cv2.imread(str(path)))) < 6
            push('pinhao', path.stem, cv2.resize(cv2.imread(str(path)), (512, 288),
                                               interpolation=cv2.INTER_AREA)[:, :, ::-1],
                 cv2.resize(mask, (512, 288), interpolation=cv2.INTER_NEAREST) > 0)
        video.release()
    assert sum(c["task"] == "pinhao" for c in checks) == 23
    assert sum(c["task"] == "negative" for c in checks) > 0
    (WORK / 'checks.json').write_text(json.dumps(checks))
    for path in (OUT / 'smoke.onnx', base / 'frontend/dist/models/burned-lraspp-mnv3.onnx'):
        print(path.name, hashlib.sha256(path.read_bytes()).hexdigest())


if __name__ == '__main__':
    export(Path(sys.argv[1]))
