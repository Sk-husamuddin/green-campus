"""Duplicate issue detection (deterministic + optional Groq AI semantic layer).

Keeps matching conservative so distinct campus issues in the same location
never falsely merge, while catching case/punctuation duplicates, domain
synonyms, and English/Telugu/Hindi cross-script duplicates.
"""
from __future__ import annotations

import logging
import re
import sqlite3
import unicodedata
from dataclasses import dataclass
from typing import Any

from app.config import Settings
from app.services import ai_helper

logger = logging.getLogger("greencampus.duplicates")

AI_CONFIDENCE_THRESHOLD = 0.75
MAX_AI_CANDIDATES = 12

GENERIC_WORDS: frozenset[str] = frozenset(
    {
        "issue", "issues", "problem", "problems", "complaint", "report",
        "test", "testing", "hall", "room", "block", "floor", "area", "zone",
        "near", "beside", "outside", "inside", "behind", "front", "left",
        "right", "north", "south", "east", "west", "main", "campus", "ground",
        "first", "second", "third", "in", "at", "on", "to", "of", "for",
        "from", "by", "with", "and", "or", "the", "an", "is", "are", "was",
        "were", "be", "been", "not", "no", "non", "very", "too", "its", "this",
        "that", "there", "here", "has", "have", "had", "does", "do", "did",
        "working", "work", "broken", "damaged", "needs", "need", "attention",
        "please", "fix", "urgent", "getting", "still", "keep", "keeps",
    }
)

# Canonical concept -> English, Telugu, and Hindi phrases/tokens.
CONCEPT_MAP: dict[str, tuple[str, ...]] = {
    "ac": (
        "air conditioner", "air conditioning", "aircon", "ac", "cooling",
        "cool", "hvac", "ఏసీ", "ఎసి", "కూలింగ్", "एसी", "कूलिंग",
        "एयर कंडीशनर",
    ),
    "water_leak": (
        "water leak", "water", "leak", "leaking", "leaks", "leakage",
        "dripping", "drip", "tap", "taps", "pipe", "pipes", "basin", "faucet",
        "cooler", "నీరు", "నీటి", "లీక్", "లీకేజీ", "నల్లా", "పైప్",
        "पानी", "जल", "लीक", "रिसाव", "नल", "पाइप",
    ),
    "light": (
        "tube light", "tubelight", "street light", "lights", "light", "bulb",
        "lamp", "flicker", "flickering", "outage", "dark",
        "లైట్", "లైట్లు", "బల్బ్", "लाइट", "बल्ब", "रोशनी",
    ),
    "fan": (
        "ceiling fan", "exhaust fan", "fans", "fan",
        "ఫ్యాన్", "ఫ్యాన్లు", "पंखा", "पंखे",
    ),
    "electrical_wire": (
        "short circuit", "exposed wire", "wire", "wires", "wiring", "cable",
        "electrical", "electric", "socket", "plug", "spark", "sparking",
        "వైర్", "వైర్లు", "కరెంట్", "సాకెట్", "तार", "बिजली", "सॉकेट", "स्पार्क",
    ),
    "waste": (
        "dustbin", "garbage", "waste", "trash", "litter", "rubbish", "bin",
        "bins", "dump", "dumped", "overflowing",
        "చెత్త", "డస్ట్బిన్", "कचरा", "कूड़ा", "डस्टबिन",
    ),
    "green_space": (
        "tree", "branch", "sapling", "hedge", "plant", "plants", "garden",
        "lawn", "grass", "చెట్టు", "కొమ్మ", "మొక్క", "पेड़", "पौधा", "बगीचा", "टहनी",
    ),
}

# Specific equipment concepts that are narrow enough to match cross-script
# reliably without confusing distinct problems in the same location.
SPECIFIC_CONCEPTS: frozenset[str] = frozenset(
    {"ac", "fan", "light", "electrical_wire", "waste", "water_leak"}
)

_INDIC_SCRIPT_RE = re.compile(r"[\u0900-\u097F\u0C00-\u0C7F]")


@dataclass(frozen=True)
class DuplicateMatch:
    canonical_id: int
    confidence: float
    layer: str
    reason: str


def normalize_text(text: str) -> str:
    """Lowercase, strip punctuation while preserving Indic letters/marks, collapse spaces."""
    if not text:
        return ""
    decomposed = unicodedata.normalize("NFKC", text).lower()
    cleaned_chars: list[str] = []
    for ch in decomposed:
        cat = unicodedata.category(ch)
        if cat[0] in ("L", "N", "M"):
            cleaned_chars.append(ch)
        elif ch.isspace() or cat[0] in ("P", "S", "Z"):
            cleaned_chars.append(" ")
    return re.sub(r"\s+", " ", "".join(cleaned_chars)).strip()


def _has_indic_script(text: str) -> bool:
    return bool(_INDIC_SCRIPT_RE.search(text or ""))


def _distinctive_tokens(text: str) -> set[str]:
    norm = normalize_text(text)
    if not norm:
        return set()
    return {
        tok
        for tok in norm.split(" ")
        if len(tok) >= 2 and tok not in GENERIC_WORDS
    }


def _phrase_in_norm(norm_text: str, phrase: str) -> bool:
    norm_phrase = normalize_text(phrase)
    if not norm_phrase:
        return False
    padded = f" {norm_text} "
    # For Indic scripts, inflections often append suffixes directly to stems.
    if _has_indic_script(norm_phrase):
        return norm_phrase in norm_text
    return f" {norm_phrase} " in padded


def extract_concepts(text: str) -> set[str]:
    """Return canonical domain concepts present in text (English/Telugu/Hindi)."""
    norm = normalize_text(text)
    if not norm:
        return set()
    found: set[str] = set()
    for concept, phrases in CONCEPT_MAP.items():
        if any(_phrase_in_norm(norm, phrase) for phrase in phrases):
            found.add(concept)
    return found


def _canonical_candidates(
    conn: sqlite3.Connection, location_id: str
) -> list[sqlite3.Row]:
    return conn.execute(
        """
        SELECT i.id, i.title, i.description, i.location_detail, i.category,
               i.status, i.created_at
        FROM issues i
        WHERE i.duplicate_of_id IS NULL
          AND i.status != 'resolved'
          AND i.location_id = ?
        ORDER BY
          CASE i.status
            WHEN 'awaiting_verification' THEN 3
            WHEN 'in_progress' THEN 2
            ELSE 1
          END DESC,
          i.created_at ASC,
          i.id ASC
        """,
        (location_id,),
    ).fetchall()


def match_deterministic(
    incoming_title: str,
    incoming_description: str,
    incoming_location_detail: str,
    incoming_category: str,
    candidates: list[sqlite3.Row] | list[dict[str, Any]],
) -> DuplicateMatch | None:
    """Offline-safe deterministic duplicate matcher over open canonical candidates."""
    norm_title = normalize_text(incoming_title)
    norm_detail = normalize_text(incoming_location_detail)
    combined_text = f"{incoming_title} {incoming_description} {incoming_location_detail}"
    inc_concepts = extract_concepts(combined_text)
    inc_tokens = _distinctive_tokens(combined_text)
    inc_indic = _has_indic_script(combined_text)

    best: DuplicateMatch | None = None

    def _consider(candidate_id: int, confidence: float, reason: str) -> None:
        nonlocal best
        if best is None or confidence > best.confidence:
            best = DuplicateMatch(
                canonical_id=candidate_id,
                confidence=confidence,
                layer="deterministic",
                reason=reason,
            )

    for cand in candidates:
        cand_id = int(cand["id"])
        cand_title = cand["title"] or ""
        cand_desc = cand["description"] or ""
        cand_detail = cand["location_detail"] or ""
        cand_category = cand["category"] or ""

        cand_norm_title = normalize_text(cand_title)
        # 1. Exact normalized title match in the same location_id (length >= 3).
        if len(norm_title) >= 3 and norm_title == cand_norm_title:
            _consider(
                cand_id,
                0.98,
                "Exact title match in the same location",
            )
            continue

        cand_combined = f"{cand_title} {cand_desc} {cand_detail}"
        cand_concepts = extract_concepts(cand_combined)
        shared_concepts = inc_concepts & cand_concepts
        cand_norm_detail = normalize_text(cand_detail)

        # 2. Identical non-empty normalized location_detail + same category + >=1 concept.
        if (
            norm_detail
            and cand_norm_detail
            and norm_detail == cand_norm_detail
            and incoming_category
            and incoming_category == cand_category
            and shared_concepts
        ):
            _consider(
                cand_id,
                0.86,
                "Same location detail, category, and issue concept",
            )
            continue

        # 3. Cross-script multilingual concept match (Telugu/Hindi <-> English).
        cand_indic = _has_indic_script(cand_combined)
        if (
            (inc_indic or cand_indic)
            and inc_concepts
            and cand_concepts
            and (shared_concepts & SPECIFIC_CONCEPTS)
            and inc_concepts == cand_concepts
        ):
            concept_label = ", ".join(sorted(shared_concepts))
            _consider(
                cand_id,
                0.88,
                f"Multilingual concept match ({concept_label}) in the same location",
            )
            continue

        # 4. Matching canonical concept set + high overlap on distinctive tokens.
        if inc_concepts and cand_concepts and inc_concepts == cand_concepts:
            cand_tokens = _distinctive_tokens(cand_combined)
            if inc_tokens and cand_tokens:
                overlap = inc_tokens & cand_tokens
                union = inc_tokens | cand_tokens
                jaccard = len(overlap) / len(union) if union else 0.0
                if len(overlap) >= 2 and jaccard >= 0.45:
                    concept_label = ", ".join(sorted(shared_concepts))
                    _consider(
                        cand_id,
                        round(min(0.92, 0.72 + jaccard * 0.25), 2),
                        f"Matching concept ({concept_label}) and overlapping details",
                    )

    return best


def find_duplicate(
    conn: sqlite3.Connection,
    *,
    title: str,
    description: str,
    location_id: str,
    location_detail: str = "",
    category: str = "",
    settings: Settings | None = None,
) -> DuplicateMatch | None:
    """Detect if a new submission duplicates an open canonical issue at location_id.

    Reads candidates BEFORE any external Groq HTTP call so SQLite is never
    locked across the network request.
    """
    candidates = _canonical_candidates(conn, location_id)
    if not candidates:
        return None

    det_match = match_deterministic(
        title, description, location_detail, category, candidates
    )
    if det_match is not None:
        return det_match

    # Optional Groq AI semantic layer (only if deterministic found no match).
    if settings is None or not (getattr(settings, "groq_api_key", "") or "").strip():
        return None

    ai_candidates = [
        {
            "id": int(row["id"]),
            "title": row["title"],
            "description": (row["description"] or "")[:280],
            "location_detail": row["location_detail"] or "",
            "category": row["category"],
        }
        for row in candidates[:MAX_AI_CANDIDATES]
    ]
    valid_ids = {item["id"] for item in ai_candidates}
    incoming_obj = {
        "title": title,
        "description": description[:400],
        "location_detail": location_detail,
        "category": category,
    }

    decision = ai_helper.detect_duplicate(incoming_obj, ai_candidates, settings)
    if (
        decision is not None
        and decision.is_duplicate
        and decision.confidence >= AI_CONFIDENCE_THRESHOLD
        and decision.duplicate_of_id in valid_ids
    ):
        return DuplicateMatch(
            canonical_id=int(decision.duplicate_of_id),
            confidence=decision.confidence,
            layer="ai",
            reason=decision.reason or "Semantic match detected by AI",
        )
    return None
