# Protocol 01 · How much of the next published burn map can we anticipate?

Frozen after inspecting the clock inventory and sample vector schema, before calculating any scores. Historical experiment on the CEMS Rapid Mapping public activation catalogue captured 12 December 2026. This is an exploratory retrospective evaluation. It cannot establish operational skill.

## Unit and timing

One Copernicus wildfire activation can contain several distinct areas of interest (AOI) and multiple fires. Treat the entire activation as the independent unit. Include delineation products with recorded version 1, complete acquisition times, delivery on or after all acquisitions and a download link. Delivery is a proxy for availability. The portal can change, and this archive does not prove what a given user actually had at the time.

At a recorded delivery, issue for 12 h (primary) and 24 h (secondary) separately. Use the same AOI. Require **all** verification image acquisitions to fall within ±25% of that horizon after delivery. Select the closest last acquisition, ties by product ID. Never choose by the observed change or overlap. Record unusable pairs and why. Other inventory horizons are descriptive only.

Partition by activation year. Training 2023–24, calibration 2025, held-out evaluation 2026. Both deliveries must be inside their period. Reject repeated source image IDs across splits. Report missingness and counts. Do not tune any hyperparameters or change the horizon after scoring. Any further optimisation needs new held-out activations.

## Estimand

Predict mapped burnt area at cell centres on a 120 m local equal-area grid centred on the **origin** AOI. Domain is analysed origin land within 5 km of the known scar, including that scar. Analysed means AOI intersected with image footprints minus explicit unanalysed geometry. This is a proxy for support, not a guarantee of optical visibility. Require nonempty burnt geometry at origin and nonempty common support. Do not require growth. The verification footprint is for scoring alone. New burns outside the fixed domain are outside this question. A negative label means outside the mapped scar on common support. Remapping and shrinkage are allowed.

Compare unchanged origin mask, a radial probability model and a histogram gradient boosting classifier. Both learned models use up to 2,000 deterministic uniformly sampled common cells per training pair and equal total weight per activation. Radial probabilities use nonincreasing isotonic regression on bins ending at 0, 120, 240, 480, 1,000, 2,000 and 5,000 metres. Trees use 60 rounds, depth 3, learning rate 0.08, minimum leaf size 20, no early stopping, seed 73. Inputs are exclusively origin geometry, local mapped fractions, size, compactness, location relative to the scar, elapsed acquisition age and time of day. No future extent, target timing, weather reanalysis, land cover or satellite context layers enter either model. Store held-out probability hashes before reading verification geometries for scoring.

## Reporting

Primary metric is Brier score, averaged over observed cells per pair, pairs per activation and then activations. Lower is better. Show paired differences against persistence. Report total-mask IoU at 0.5 and growth Brier on previously unburnt cells. Provide sharp worst and best paired Brier differences on the whole origin domain by independently setting each hidden label to the endpoint (0 or 1) that maximises or minimises the difference. Do not treat missing as unburnt.

For a separate outer envelope take the maximum distance of any observed target burn cell from the known burn within the domain, zero for no mapped growth. Use the maximum over all eligible pairs per calibration activation. At 80% and 90%, take order statistic ceil((m+1) × coverage) of m independent calibration units. Abstain when that rank exceeds m. Report held-out activation coverage and radius, with explicit 5 km truncation. Distribution shift, small samples, selective mapping and partial observation preclude a real-world coverage guarantee.

This measures change between delivered maps for selected emergencies. It does not evaluate an active flame front, suppression decisions, containment, a physical spread model or the entire population of fires.

## Prespecified delivery-delay contrast (secondary)

Before scoring, also fix the following intervention. Only at the same scheduled origins with an earlier version-one map in the same AOI at least six hours old, hide the last six hours of deliveries. Reissue persistence and the frozen trees from the most recently available map at that cutoff. Age is measured at the common issue time. No refitting. Compute predictions on each map's own native grid and extent. Reproject the delayed scores with nearest-neighbour resampling for comparison, retaining only the intersection of both origin domains. The intersection limits inference to places both methods could already address. Report that fraction and abstentions.

The main contrast is delayed trees minus timely persistence. Show all four scores, observational bounds and activation counts. Positive values favour the timely simple method. A delay measures the effect of withholding a delivered product with these particular models, not the value of information for firefighting.
