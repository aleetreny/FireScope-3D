"""Inputs to every forecast are two 11x11 binary maps, never a case record."""

from io import BytesIO
from math import exp, sqrt

import numpy as np

W = 11
CELL_M = 463.31271653
SEED = 417
NAMES = ("persistence", "geometric", "rothermel", "trees", "cnn", "hybrid", "ensemble")
# Squared distance, local 3x3 count, recent 3x3 count, total size bin,
# recent fraction bin and whether a second map is available.
SHAPE = (51, 10, 10, 5, 5, 2)


def unpack(data):
    bits = np.load(BytesIO(data))["bits"]
    daily = np.unpackbits(bits, axis=1, count=3 * W * W).reshape(-1, 3, W, W)
    return np.maximum.accumulate(daily, axis=1)


def rothermel(moisture, load=0.034, depth=1.0, sigma=3500.0, extinction=0.12):
    """m/min. Single dead fuel, flat terrain, still air. RMRS-GTR-371 Table 3."""
    if moisture >= extinction:
        return 0.0
    bulk = load / depth
    beta = bulk / 32
    relative = beta / (3.348 * sigma**-0.8189)
    a = 133 * sigma**-0.7913
    maximum = sigma**1.5 / (495 + 0.0594 * sigma**1.5)
    gamma = maximum * relative**a * exp(a * (1 - relative))
    m = moisture / extinction
    damping = 1 - 2.59 * m + 5.11 * m * m - 3.52 * m**3
    reaction = (
        gamma * load * (1 - 0.0555) * 8000 * min(1.0, 0.174 * 0.01 ** (-0.19)) * damping
    )
    flux = exp((0.792 + 0.681 * sqrt(sigma)) * (beta + 0.1)) / (192 + 0.2595 * sigma)
    sink = bulk * exp(-138 / sigma) * (250 + 1116 * moisture)
    return 0.3048 * reaction * flux / sink


def physics():
    # Equal scenario weights, not inferred weather or incident-specific fuel.
    radii = np.array(
        [
            rothermel(m) * 60 * h
            for m in (0.03, 0.06, 0.09, 0.12)
            for h in (3, 6, 12, 24)
        ]
    )
    distance = np.sqrt(np.arange(51)) * CELL_M
    return (distance[:, None] <= radii).mean(1).astype("f")


def codes(first, current, timely):
    """Exact integer distances via two separable min-plus passes."""
    from scipy.ndimage import convolve

    recent = current & ~first
    size = current.sum((1, 2))
    fraction = recent.sum((1, 2)) / size
    square = (np.arange(W)[:, None] - np.arange(W)) ** 2
    # The centre is marked at origin, so the maximum squared distance is 50.
    dist = np.where(current, 0, 100).astype("u1")
    for axis in (1, 2):
        x = dist.swapaxes(2, axis)
        dist = (x[..., None, :] + square.astype("u1")).min(3).swapaxes(2, axis)
    kernel = np.ones((1, 3, 3), "u1")
    return np.ravel_multi_index(
        (
            dist,
            convolve(current, kernel, mode="constant"),
            convolve(recent, kernel, mode="constant"),
            np.searchsorted([4, 8, 16, 32], size)[:, None, None],
            np.searchsorted([0, 0.1, 0.3, 0.6], fraction)[:, None, None],
            int(timely),
        ),
        SHAPE,
    )


def fit_cpu(blobs):
    """Sample locations independently of labels, one per map per availability arm."""
    from sklearn.ensemble import ExtraTreesClassifier

    rng = np.random.default_rng(SEED)
    samples, labels = [], []
    for blob in blobs:
        for chunk in np.array_split(unpack(blob), 32):
            first, current, y = chunk.reshape(-1, 3, W * W).transpose(1, 0, 2)
            at = rng.integers(0, W * W, len(y))
            row, col = np.divmod(np.arange(W * W), W)
            dr = abs(row[None, :] - row[at, None])
            dc = abs(col[None, :] - col[at, None])
            near = (dr <= 1) & (dc <= 1)
            for timely, scar in enumerate((first, current)):
                recent = scar & ~first
                size = scar.sum(1)
                sample = np.stack(
                    [
                        np.where(scar, dr * dr + dc * dc, 100).min(1),
                        (near & scar).sum(1),
                        (near & recent).sum(1),
                        np.searchsorted([4, 8, 16, 32], size),
                        np.searchsorted([0, 0.1, 0.3, 0.6], recent.sum(1) / size),
                        np.full(len(size), timely),
                    ],
                    axis=1,
                )
                samples.append(sample.astype("u1"))
                labels.append(y[np.arange(len(at)), at])
    x, y = np.concatenate(samples), np.concatenate(labels)
    forest = ExtraTreesClassifier(
        n_estimators=32, max_depth=12, min_samples_leaf=100, random_state=SEED, n_jobs=4
    ).fit(x, y)
    grid = np.indices(SHAPE, dtype="u1").reshape(6, -1).T
    trees = forest.predict_proba(grid)[:, 1].astype("f")
    # Empirical isotonic radial fit on the timely maps.
    from sklearn.isotonic import IsotonicRegression

    use = x[:, 5] == 1
    distance = x[use, 0]
    radial = (
        IsotonicRegression(increasing=False, out_of_bounds="clip")
        .fit(distance.astype(float), y[use])
        .predict(np.arange(51.0))
        .astype("f")
    )
    # Correct the physical scenario frequency for recent growth with a
    # train-only reliability table, shrinking sparse bins towards physics.
    bucket = np.rint(physics() * 16).astype(int)
    group = 5 * bucket[distance] + x[use, 4]
    count = np.bincount(group, minlength=85)
    hits = np.bincount(group, weights=y[use], minlength=85)
    rates = (hits + 32 * (np.arange(85) // 5) / 16) / (count + 32)
    hybrid = rates[5 * bucket[grid[:, 0]] + grid[:, 4]].astype("f")
    out = BytesIO()
    np.savez_compressed(out, trees=trees, hybrid=hybrid, radial=radial)
    return out.getvalue(), {"rows": len(x), "episodes": len(x) // 2}


def network():
    from torch import nn

    return nn.Sequential(
        nn.Conv2d(3, 24, 3, padding=1),
        nn.SiLU(),
        nn.Conv2d(24, 24, 3, dilation=2, padding=2),
        nn.SiLU(),
        nn.Conv2d(24, 16, 3, padding=1),
        nn.SiLU(),
        nn.Conv2d(16, 1, 1),
    )


def fit_gpu(blobs):
    import torch
    from torch.nn.functional import binary_cross_entropy_with_logits

    torch.manual_seed(SEED)
    torch.backends.cudnn.deterministic = True
    net = network().cuda().to(memory_format=torch.channels_last)
    opt = torch.optim.AdamW(net.parameters(), lr=0.003)
    cases = torch.cat([torch.from_numpy(unpack(blob)).cuda() for blob in blobs])
    history = []
    for epoch in range(6):
        total = torch.zeros((), device="cuda")
        for ix in torch.randperm(len(cases), device="cuda").split(2048):
            first, current, y = cases[ix].float().unbind(1)
            timely = (torch.rand(len(ix), 1, 1, device="cuda") < 0.5).float()
            scar = first + (current - first) * timely
            x = torch.stack([first, scar - first, timely.expand_as(first)], 1)
            opt.zero_grad(set_to_none=True)
            logits = net(x.contiguous(memory_format=torch.channels_last))[:, 0]
            loss = (
                binary_cross_entropy_with_logits(logits, y, reduction="none")
                * (1 - scar)
            ).mean()
            loss.backward()
            opt.step()
            total += loss.detach() * len(ix)
        history.append(float(total / len(cases)))
        print(epoch, history[-1], flush=True)
    out = BytesIO()
    torch.save(net.cpu().state_dict(), out)
    return out.getvalue(), {
        "episodes": len(cases),
        "loss": history,
        "gpu": torch.cuda.get_device_name(),
    }


def load_models(folder):
    import torch

    torch.set_num_threads(4)
    net = network()
    net.load_state_dict(
        torch.load(folder / "cnn.pt", map_location="cpu", weights_only=True)
    )
    return net.eval(), dict(np.load(folder / "tables.npz"))


def issue(history, models, timely=True):
    """No target, timestamps, record IDs, extents or metadata accepted."""
    import torch

    net, tables = models
    first = history[:, 0]
    current = history[:, 1] if timely else first
    code = codes(first, current, timely)
    distance = code // (np.prod(SHAPE[1:]))
    x = np.stack([first, current - first, np.full_like(first, timely)], 1)
    with torch.inference_mode():
        cnn = torch.sigmoid(net(torch.from_numpy(x).float())[:, 0]).numpy()
    cnn = np.maximum(cnn, current)
    trees = np.maximum(tables["trees"][code], current)
    hybrid = np.maximum(tables["hybrid"][code], current)
    ensemble = (trees + cnn + hybrid) / 3
    return {
        "persistence": current.astype("f"),
        "geometric": np.maximum(tables["radial"][distance], current),
        "rothermel": physics()[distance],
        "trees": trees,
        "cnn": cnn,
        "hybrid": hybrid,
        "ensemble": ensemble,
    }
