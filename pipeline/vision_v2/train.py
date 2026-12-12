"""Run via MODAL_PROFILE=alejandrotreny100 modal run pipeline/vision_v2/train.py."""
import json
from pathlib import Path
import time

import modal

work = Path("data/cache/v2/_vision-work")
app = modal.App("fireline-vision-v2")
image = (modal.Image.from_registry("pytorch/pytorch:2.7.1-cuda12.8-cudnn9-runtime")
         .pip_install("onnx==1.17.0", "numpy==1.26.4")
         .add_local_file(work / "smoke.npz", "/smoke.npz"))


@app.function(image=image, gpu="L4", cpu=2, memory=4096, timeout=900, retries=0)
def fit():
    start = time.monotonic()
    import io
    import numpy as np
    import torch
    from torch import nn
    from torch.nn import functional as F

    torch.set_float32_matmul_precision("high")
    torch.backends.cudnn.allow_tf32 = True

    def block(cin, cout):
        return nn.Sequential(nn.Conv2d(cin, cout, 3, padding=1, bias=False),
                             nn.BatchNorm2d(cout), nn.SiLU(),
                             nn.Conv2d(cout, cout, 3, padding=1, bias=False),
                             nn.BatchNorm2d(cout), nn.SiLU())

    class Smoke(nn.Module):
        def __init__(self):
            super().__init__()
            self.a = block(3, 16)
            self.b = block(16, 32)
            self.c = block(32, 64)
            self.d = block(64, 96)
            self.e = block(160, 48)
            self.f = block(80, 24)
            self.g = nn.Sequential(block(40, 16), nn.Conv2d(16, 1, 1))

        def forward(self, x):
            def join(low, high):
                return torch.cat([F.interpolate(low, scale_factor=2, mode="bilinear",
                                                align_corners=False), high], dim=1)
            a = self.a((x - .5) * 4)
            b = self.b(F.avg_pool2d(a, 2))
            c = self.c(F.avg_pool2d(b, 2))
            d = self.d(F.avg_pool2d(c, 2))
            e = self.e(join(d, c))
            f = self.f(join(e, b))
            return self.g(join(f, a))

    data = np.load("/smoke.npz")
    x = torch.tensor(data["x"], device="cuda").permute(0, 3, 1, 2).float() / 255
    y = torch.tensor(data["y"], device="cuda")[:, None].float()
    sites = data["site"]
    manual = data["manual"]
    names = data["names"]
    labels = ["Evo", "Heinola", "Karkkila", "Ruokolahti"]
    result = []
    for test in range(4):
        torch.manual_seed(730 + test)
        cal = (test + 1) % 4
        train = np.flatnonzero((sites != test) & (sites != cal) & ~manual)
        valid = np.flatnonzero((sites == cal) & ~manual)
        held = np.flatnonzero((sites == test) & manual)
        assert len(set(sites[train])) == 2 and len(valid) and len(held)
        model = Smoke().to("cuda", memory_format=torch.channels_last)
        opt = torch.optim.AdamW(model.parameters(), lr=.002)
        epochs = 24
        schedule = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
        for epoch in range(epochs):
            model.train()
            for idx in torch.tensor(train, device="cuda")[torch.randperm(len(train))].split(24):
                a, b = x[idx], y[idx]
                if torch.rand(()) < .5:
                    a, b = a.flip(3), b.flip(3)
                a = (a * (1 + .12 * torch.randn(len(a), 1, 1, 1, device="cuda"))
                     + .035 * torch.randn(len(a), 3, 1, 1, device="cuda")).clamp(0, 1)
                opt.zero_grad(set_to_none=True)
                with torch.autocast("cuda", dtype=torch.bfloat16):
                    logits = model(a)
                logits = logits.float()
                prob = logits.sigmoid()
                dice = (2 * (prob * b).sum((1, 2, 3)) + 1) / ((prob + b).sum((1, 2, 3)) + 1)
                loss = F.binary_cross_entropy_with_logits(logits, b) + 1 - dice.mean()
                loss.backward()
                opt.step()
            schedule.step()
        model.eval()
        with torch.no_grad():
            def evaluate(indices):
                return torch.cat([model(x[i]).sigmoid() for i in torch.tensor(indices).split(24)])
            pv = evaluate(valid)
            truth = y[valid].bool()

            def score(t):
                mask = pv >= t
                return float((mask & truth).sum() / (mask | truth).sum())
            threshold = max([.5, .4, .6, .3, .7, .2, .8], key=score)
            pred, gt = evaluate(held) >= threshold, y[held].bool()
            tp = int((pred & gt).sum())
            fp = int((pred & ~gt).sum())
            fn = int((~pred & gt).sum())
            row = dict(site=labels[test], train=[labels[i] for i in sorted(set(sites[train]))],
                       calibration=labels[cal], fitFrames=len(train), calibrationFrames=len(valid),
                       frames=len(held), threshold=threshold, calibrationIoU=score(threshold),
                       tp=tp, fp=fp, fn=fn, iou=tp/(tp+fp+fn),
                       precision=tp/(tp+fp) if tp+fp else None, recall=tp/(tp+fn),
                       tests=names[held].tolist())
            print(row, flush=True)
            result.append(row)
            if test == 0:  # predetermined deployment, never choose by test score
                buffer = io.BytesIO()
                torch.onnx.export(nn.Sequential(model.cpu(), nn.Sigmoid()), torch.zeros(1, 3, 144, 256),
                                  buffer, opset_version=17, input_names=["image"], output_names=["smoke"],
                                  dynamo=False)
                onnx = buffer.getvalue()
    return onnx, dict(folds=result, gpu=torch.cuda.get_device_name(), seconds=time.monotonic()-start)


@app.local_entrypoint()
def main():
    out = work.parent / "vision"
    out.mkdir(exist_ok=True)
    model, report = fit.remote()
    (out / "smoke.onnx").write_bytes(model)
    (work / "training.json").write_text(json.dumps(report, indent=2))
    print(report["gpu"], report["seconds"])
