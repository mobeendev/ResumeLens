"""Offline tests. From backend run venv/bin/python -m unittest discover -s tests."""

import sys
from pathlib import Path
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

import rag

# Avoid initializing Qdrant, embedding models or the local jobs database on import.
with patch.dict(sys.modules), patch.dict(vars(rag)):
    for module in ("jobs", "chat", "documents"):
        stub = Mock()
        setattr(rag, module, stub)
        sys.modules[f"rag.{module}"] = stub
    from rag import matching
    import main


WEIGHTS = {"skills": 50, "experience": 30, "education": 20}
RUBRIC = [
    {"category": "skills", "requirement": "Python"},
    {"category": "experience", "requirement": "Three years developing APIs"},
]
FINDINGS = [
    {"index": 1, "status": "partial", "evidence": "Two years developing APIs"},
    {"index": 0, "status": "met", "evidence": "Python"},
]


class ScoringTests(unittest.TestCase):
    def test_rubric_order_and_pdf_pages(self):
        rows = matching.verify(RUBRIC, FINDINGS, ["Two years developing APIs", "Python"], True)
        self.assertEqual([row["page"] for row in rows], [2, 1])
        self.assertEqual([row["status"] for row in rows], ["met", "partial"])

    def test_missing_or_invented_evidence_has_no_credit(self):
        rows = matching.verify(RUBRIC, FINDINGS[:1], ["Written in Java"], False)
        self.assertEqual(len(rows), 2)
        for row in rows:
            self.assertEqual(row["status"], "unknown")
            self.assertFalse(row["evidence"])
            self.assertIsNone(row["page"])
        self.assertIsNone(matching.score(rows, WEIGHTS)[1])

    def test_explicit_mismatch_differs_from_no_evidence(self):
        rows = [{"category": "skills", "status": "unknown"}, {"category": "education", "status": "unmet"}]
        self.assertEqual(matching.score(rows, WEIGHTS)[1], 0)
        self.assertIsNone(matching.score(rows, dict(skills=100, experience=0, education=0))[1])

    def test_average_within_category_then_weight_categories(self):
        rows = [
            {"category": "skills", "status": "met"},
            {"category": "skills", "status": "unknown"},
            {"category": "experience", "status": "partial"},
            {"category": "education", "status": "unmet"},
        ]
        scores, total = matching.score(rows, WEIGHTS)
        self.assertEqual(scores, {"skills": 50, "experience": 50, "education": 0})
        self.assertEqual(total, 40)

    def test_omitted_categories_and_zero_effective_weight(self):
        rows = [{"category": "skills", "status": "met"}]
        scores, total = matching.score(rows, WEIGHTS)
        self.assertIsNone(scores["education"])
        self.assertEqual(total, 100)
        _, total = matching.score(rows, dict(skills=0, experience=100, education=0))
        self.assertIsNone(total)

    def test_one_shared_rubric_and_isolated_file_failure(self):
        names = ["A.txt", "B.txt"]
        job = dict(id=7, title="Developer", description="Python", documents=names)
        jobs, documents = Mock(), Mock()
        jobs.get_job.return_value = job
        documents.list_documents.return_value = [
            dict(name=name, type="Resume", details={"person": name[0]}) for name in names
        ]
        documents.document_path.side_effect = Path

        def load(path):
            if str(path).endswith("B.txt"):
                raise ValueError("File unavailable")
            return [SimpleNamespace(page_content="Python. Two years developing APIs.", metadata={})]

        documents.load_pages.side_effect = load
        with (
            patch.object(matching, "jobs", jobs),
            patch.object(matching, "documents", documents),
            patch.object(matching, "extract_rubric", return_value=RUBRIC) as extract,
            patch.object(matching, "assess", return_value=FINDINGS),
        ):
            result = matching.evaluate(7, WEIGHTS)
        extract.assert_called_once()
        candidates = {c["name"]: c for c in result["candidates"]}
        self.assertEqual(set(candidates), set(names))
        self.assertEqual(candidates["A.txt"]["overall"], 81)
        self.assertTrue(candidates["B.txt"]["error"])
        self.assertIsNone(candidates["B.txt"]["overall"])


class MatchApiTests(unittest.TestCase):
    url = "/api/admin/jobs/7/match"
    headers = {"X-Admin-Password": "test-only"}

    def setUp(self):
        self.enterContext(patch.object(main, "ADMIN_PASSWORD", "test-only"))
        self.enterContext(patch.dict(sys.modules, {"rag.matching": matching}))
        self.evaluate = self.enterContext(patch.object(matching, "evaluate"))
        self.client = self.enterContext(TestClient(main.app))

    def request(self, weights):
        return self.client.post(self.url, headers=self.headers, json={"weights": weights})

    def test_only_admin_can_run_matching(self):
        for headers in ({}, {"X-Admin-Password": "wrong"}):
            response = self.client.post(self.url, headers=headers, json={"weights": WEIGHTS})
            self.assertEqual(response.status_code, 401)
        with patch.object(main, "ADMIN_PASSWORD", ""):
            self.assertEqual(self.request(WEIGHTS).status_code, 503)
        self.evaluate.assert_not_called()

    def test_reject_invalid_weights_before_inference(self):
        for weights in (
            dict(WEIGHTS, skills=49),
            dict(skills=-1, experience=101, education=0),
            dict(skills=True, experience=99, education=0),
            dict(skills=49.5, experience=30.5, education=20),
        ):
            with self.subTest(weights=weights):
                self.assertIn(self.request(weights).status_code, (400, 422))
        self.evaluate.assert_not_called()

    def test_forward_custom_weights(self):
        weights = dict(skills=70, experience=30, education=0)
        self.evaluate.return_value = {"job_id": 7, "candidates": []}
        response = self.request(weights)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), self.evaluate.return_value)
        self.evaluate.assert_called_once_with(7, weights)

    def test_job_and_model_errors(self):
        self.evaluate.side_effect = ValueError("No linked documents")
        self.assertIn(self.request(WEIGHTS).status_code, (400, 404))
        self.evaluate.side_effect = RuntimeError("Cannot generate rubric")
        self.assertEqual(self.request(WEIGHTS).status_code, 502)
