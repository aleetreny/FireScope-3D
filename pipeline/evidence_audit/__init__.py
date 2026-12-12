"""Offline, reproducible, independent evidence auditor for Fireline Atlas reconstructions.

Audits all 258 European reconstructions (1,348 dated burned-area maps) and all
28 California GOFER-Combined hourly reconstructions (20,302 hourly extents)
strictly read-only against the published/staged static artefacts.
"""

from .cli import run_audit
from .euro import audit_euro_corpus, audit_euro_record
from .gofer import audit_gofer_corpus, audit_gofer_record
from .taxonomy import CLASSIFICATIONS, DOMAINS, SCHEMA_VERSION, DomainCheck, Signal

__all__ = [
    "CLASSIFICATIONS",
    "DOMAINS",
    "SCHEMA_VERSION",
    "DomainCheck",
    "Signal",
    "audit_euro_corpus",
    "audit_euro_record",
    "audit_gofer_corpus",
    "audit_gofer_record",
    "run_audit",
]
