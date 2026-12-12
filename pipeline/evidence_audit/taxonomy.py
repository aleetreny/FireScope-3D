"""Classification taxonomy and data structures for offline evidence audits.

All signals are strictly separated into four non-overlapping categories so that
mechanical defects are never conflated with upstream source caveats, observation
coverage differences, or expected geometric/processing phenomena.

Wording guideline: Every summary and detail string is written as an observable,
verifiable statement about the archived files without attributing fault or
asserting unverified ground truth.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

SCHEMA_VERSION = "1.0.0"

CLASSIFICATIONS = (
    "genuine_error",
    "source_review",
    "coverage_difference",
    "expected_phenomenon",
)

CLASSIFICATION_META: dict[str, dict[str, str]] = {
    "genuine_error": {
        "label": "Genuine mechanical error",
        "severity": "error",
        "description": (
            "Broken mechanical invariant, corrupted or missing required asset, "
            "invalid topology, non-monotonic clock, replay discrepancy, or "
            "cross-file contradiction in the audited static artefacts."
        ),
    },
    "source_review": {
        "label": "Source or cross-layer signal to review",
        "severity": "review",
        "description": (
            "Verifiable discrepancy, caveat, or anomalous reading present in the "
            "upstream record or between independent layers that warrants analyst "
            "review before quantitative interpretation, without implying which "
            "upstream source is authoritative."
        ),
    },
    "coverage_difference": {
        "label": "Coverage or completeness difference",
        "severity": "coverage",
        "description": (
            "Documented limitation in temporal sampling, imagery availability, "
            "spectral valid fraction, thermal detection presence, or metadata "
            "completeness that reflects observation coverage rather than a defect."
        ),
    },
    "expected_phenomenon": {
        "label": "Expected geometric or archival phenomenon",
        "severity": "expected",
        "description": (
            "Normal consequence of projection conversion, display simplification, "
            "raster quantization, merging fire lobes, calendar-day thermal "
            "windowing, or overlapping source catalogues kept unmerged."
        ),
    },
}

DOMAINS = (
    "dates_intervals",
    "areas",
    "coverage_gaps",
    "surface_changes_contour",
    "geometry",
    "source_coherence",
)

DOMAIN_LABELS: dict[str, str] = {
    "dates_intervals": "Dates and intervals",
    "areas": "Areas",
    "coverage_gaps": "Coverage gaps",
    "surface_changes_contour": "Surface changes and contour",
    "geometry": "Geometry",
    "source_coherence": "Source coherence",
}

NON_ADJUDICATION_STATEMENT = (
    "This automated audit verifies mechanical integrity and cross-layer agreement "
    "in the archived offline files. Review signals and coverage differences report "
    "observable discrepancies between fields or independent datasets; they do not "
    "establish ground truth, assign fault to an upstream provider, or attribute "
    "contextual detections (such as viewport FIRMS thermal rows or spectral dNBR "
    "changes) to a specific wildfire event."
)


@dataclass(frozen=True)
class Signal:
    """Single factual observation emitted by an audit check."""

    classification: str
    domain: str
    code: str
    summary: str
    step_index: int | None = None
    timestamp: str | None = None
    evidence: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.classification not in CLASSIFICATIONS:
            raise ValueError(f"Unknown classification: {self.classification}")
        if self.domain not in DOMAINS:
            raise ValueError(f"Unknown domain: {self.domain}")

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "classification": self.classification,
            "domain": self.domain,
            "code": self.code,
            "summary": self.summary,
        }
        if self.step_index is not None:
            payload["stepIndex"] = self.step_index
        if self.timestamp is not None:
            payload["timestamp"] = self.timestamp
        if self.evidence:
            payload["evidence"] = self.evidence
        return payload


@dataclass(frozen=True)
class DomainCheck:
    """Summary of mechanical checks performed within one audit domain."""

    domain: str
    checks_run: int
    checks_passed: int
    genuine_errors: int
    source_reviews: int
    coverage_differences: int
    expected_phenomena: int
    status: str  # "pass" | "review" | "error"

    def to_dict(self) -> dict[str, Any]:
        return {
            "domain": self.domain,
            "label": DOMAIN_LABELS[self.domain],
            "checksRun": self.checks_run,
            "checksPassed": self.checks_passed,
            "genuineErrors": self.genuine_errors,
            "sourceReviews": self.source_reviews,
            "coverageDifferences": self.coverage_differences,
            "expectedPhenomena": self.expected_phenomena,
            "status": self.status,
        }


def summarize_domains(
    check_counts: dict[str, tuple[int, int]],
    signals: list[Signal],
) -> list[DomainCheck]:
    """Build deterministic domain check summaries from check counters and signals."""
    out: list[DomainCheck] = []
    for dom in DOMAINS:
        run, passed = check_counts.get(dom, (0, 0))
        dom_signals = [s for s in signals if s.domain == dom]
        errs = sum(1 for s in dom_signals if s.classification == "genuine_error")
        revs = sum(1 for s in dom_signals if s.classification == "source_review")
        covs = sum(1 for s in dom_signals if s.classification == "coverage_difference")
        exps = sum(1 for s in dom_signals if s.classification == "expected_phenomenon")
        if errs > 0 or passed < run:
            status = "error"
        elif revs > 0:
            status = "review"
        else:
            status = "pass"
        out.append(
            DomainCheck(
                domain=dom,
                checks_run=run,
                checks_passed=passed,
                genuine_errors=errs,
                source_reviews=revs,
                coverage_differences=covs,
                expected_phenomena=exps,
                status=status,
            )
        )
    return out


def classification_counts(signals: list[Signal]) -> dict[str, int]:
    """Return deterministic counts keyed by all four classifications."""
    return {cls: sum(1 for s in signals if s.classification == cls) for cls in CLASSIFICATIONS}


def record_status(signals: list[Signal]) -> str:
    """Overall publishable record status: 'error' | 'review' | 'clean'."""
    counts = classification_counts(signals)
    if counts["genuine_error"] > 0:
        return "error"
    if counts["source_review"] > 0:
        return "review"
    return "clean"


class DomainTracker:
    """Accumulates check outcomes and factual signals for a single record."""

    def __init__(self) -> None:
        self._run: dict[str, int] = {d: 0 for d in DOMAINS}
        self._passed: dict[str, int] = {d: 0 for d in DOMAINS}
        self.signals: list[Signal] = []

    def check(
        self,
        domain: str,
        passed: bool,
        *,
        code: str = "",
        summary: str = "",
        step_index: int | None = None,
        timestamp: str | None = None,
        evidence: dict[str, Any] | None = None,
    ) -> bool:
        """Record a mechanical invariant check; emit genuine_error if failed."""
        if domain not in self._run:
            raise ValueError(f"Unknown domain: {domain}")
        self._run[domain] += 1
        if passed:
            self._passed[domain] += 1
        else:
            self.signals.append(
                Signal(
                    classification="genuine_error",
                    domain=domain,
                    code=code or f"{domain}_check_failed",
                    summary=summary or f"Mechanical invariant failed in {domain}.",
                    step_index=step_index,
                    timestamp=timestamp,
                    evidence=evidence or {},
                )
            )
        return passed

    def emit(
        self,
        classification: str,
        domain: str,
        code: str,
        summary: str,
        *,
        step_index: int | None = None,
        timestamp: str | None = None,
        evidence: dict[str, Any] | None = None,
    ) -> None:
        """Emit a classified factual signal without altering check counters."""
        self.signals.append(
            Signal(
                classification=classification,
                domain=domain,
                code=code,
                summary=summary,
                step_index=step_index,
                timestamp=timestamp,
                evidence=evidence or {},
            )
        )

    def domain_summaries(self) -> list[DomainCheck]:
        counts = {d: (self._run[d], self._passed[d]) for d in DOMAINS}
        return summarize_domains(counts, self.signals)

    def totals(self) -> dict[str, int]:
        return {
            "checksRun": sum(self._run.values()),
            "checksPassed": sum(self._passed.values()),
            "checksFailed": sum(self._run[d] - self._passed[d] for d in DOMAINS),
        }


__all__ = [
    "CLASSIFICATIONS",
    "CLASSIFICATION_META",
    "DOMAINS",
    "DOMAIN_LABELS",
    "NON_ADJUDICATION_STATEMENT",
    "SCHEMA_VERSION",
    "DomainCheck",
    "DomainTracker",
    "Signal",
    "asdict",
    "classification_counts",
    "record_status",
    "summarize_domains",
]
