"""Offline relevance checks. Neither model calls nor database connections are needed."""
import sys
import unittest
from unittest.mock import Mock, patch

import rag

with patch.dict(sys.modules), patch.dict(vars(rag)):
    for module in ("jobs", "documents"):
        stub = Mock()
        setattr(rag, module, stub)
        sys.modules[f"rag.{module}"] = stub
    from rag import matching


class RelevanceTests(unittest.TestCase):
    def test_unrelated_real_quote_and_fabricated_quote_do_not_score(self):
        rubric = [{"category": "skills", "requirement": name} for name in ["Git", "SQL", "Python"]]
        pages = ["Reviewed delivery schedules with TypeScript and Python."]
        proposed = matching.Assessment(findings=[
            dict(index=0, status="met", evidence=pages[0]),
            dict(index=1, status="met", evidence="SQL"),
            dict(index=2, status="met", evidence="Python"),
        ])
        checked = matching.Review(verdicts=[
            dict(index=2, status="met"), dict(index=0, status="unknown"),
        ])
        with patch.object(matching, "_invoke", side_effect=[proposed, checked]) as invoke:
            findings = matching.assess(rubric, pages)
        pairs = invoke.call_args.args[2]["pairs"]
        self.assertEqual([p["index"] for p in pairs], [0, 2])
        self.assertTrue(all("status" not in p for p in pairs))
        rows = matching.verify(rubric, findings, pages, True)
        self.assertEqual([row["status"] for row in rows], ["unknown", "unknown", "met"])
        self.assertEqual(rows[2]["page"], 1)

    def test_review_never_upgrades_and_requires_one_consistent_verdict(self):
        rubric = [{"category": "experience", "requirement": str(i)} for i in range(6)]
        initial = ["met", "partial", "unmet", "met", "met", "unmet"]
        proposed = matching.Assessment(findings=[
            dict(index=i, status=s, evidence="quote") for i, s in enumerate(initial)
        ])
        checked = matching.Review(verdicts=[
            dict(index=0, status="partial"), dict(index=1, status="met"),
            dict(index=2, status="met"), dict(index=3, status="met"),
            dict(index=3, status="met"), dict(index=5, status="unmet"),
        ])
        with patch.object(matching, "_invoke", side_effect=[proposed, checked]):
            findings = matching.assess(rubric, ["quote"])
        self.assertEqual([(x["index"], x["status"]) for x in findings],
                         [(0, "partial"), (1, "partial"), (5, "unmet")])

    def test_empty_evidence_skips_review(self):
        with patch.object(matching, "_invoke", return_value=matching.Assessment(findings=[])) as invoke:
            self.assertEqual(matching.assess([{"requirement": "A"}], ["text"]), [])
            invoke.assert_called_once()
