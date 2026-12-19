"""Exercise upload staging with local files and no network or real database."""
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

import rag
from qdrant_client import models

with patch.dict(sys.modules), patch.dict(vars(rag)):
    for module in ("jobs", "store"):
        stub = Mock()
        setattr(rag, module, stub)
        sys.modules[f"rag.{module}"] = stub
    with patch("langchain_openai.ChatOpenAI"):
        from rag import documents, profile


class ProfileTests(unittest.TestCase):
    def test_extracts_only_supported_candidate_labels(self):
        with patch.object(profile, "llm") as llm:
            llm.invoke.return_value = {"person": "Alex  Rivera", "current_job": "Software Engineer"}
            self.assertEqual(profile.extract_profile("ALEX RIVERA\nSoftware\nEngineer"), {
                "person": "Alex Rivera", "current job": "Software Engineer",
            })
            llm.invoke.return_value = {"person": "", "current_job": "Invented job"}
            self.assertEqual(profile.extract_profile("Git and Docker"), {})


class ReplacementTests(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(TemporaryDirectory())
        self.path = Path(folder) / "sample.txt"
        self.path.write_bytes(b"original")
        self.enterContext(patch.multiple(
            documents, UPLOAD_DIR=folder, jobs=Mock(), vector_store=Mock(), client=Mock(),
            extract_profile=Mock(return_value={"person": "Alex"}), source_filter=Mock(return_value=models.Filter())
        ))

    def upload(self, data=b"new"):
        return documents.add_document(self.path.name, data, job=1)

    def test_empty_and_profile_failure(self):
        with self.assertRaises(ValueError):
            self.upload(b"")
        documents.extract_profile.side_effect = RuntimeError()
        with self.assertRaises(RuntimeError):
            self.upload()
        documents.client.delete.assert_not_called()
        documents.jobs.forget_document.assert_not_called()
        self.assertEqual(self.path.read_bytes(), b"original")

    def test_partial_index_failure(self):
        documents.vector_store.add_documents.side_effect = RuntimeError()
        with self.assertRaises(RuntimeError):
            self.upload()
        ids = documents.vector_store.add_documents.call_args.kwargs["ids"]
        self.assertEqual(documents.client.delete.call_args.kwargs["points_selector"], ids)
        documents.jobs.register_document.assert_not_called()
        documents.jobs.forget_document.assert_not_called()
        self.assertEqual(self.path.read_bytes(), b"original")

    def test_registration_failure_restores_previous_file(self):
        documents.jobs.register_document.side_effect = ValueError()
        with self.assertRaises(ValueError):
            self.upload()
        self.assertEqual(self.path.read_bytes(), b"original")
        documents.jobs.forget_document.assert_not_called()
        self.path.unlink()
        with self.assertRaises(ValueError):
            self.upload()
        self.assertFalse(self.path.exists())

    def test_success_keeps_new_points(self):
        self.assertEqual(self.upload(), {
            "name": self.path.name, "chunks": 1, "type": "Resume", "details": {"person": "Alex"},
        })
        self.assertEqual(self.path.read_bytes(), b"new")
        documents.jobs.register_document.assert_called_once_with(self.path.name, 1)
        documents.jobs.forget_document.assert_not_called()
        ids = documents.vector_store.add_documents.call_args.kwargs["ids"]
        stale = documents.client.delete.call_args.kwargs["points_selector"]
        self.assertEqual(stale.must_not[0].has_id, ids)

    def test_legacy_files_keep_identity_and_links_without_old_labels(self):
        documents.jobs.document_ids.return_value = {self.path.name: 37}
        links = [{"id": 1, "title": "Developer"}]
        documents.jobs.jobs_by_document.return_value = {self.path.name: links}
        for kind, expected, details in (("Resume", "Resume", {"person": "Alex"}), ("Policy", None, {})):
            metadata = {"type": kind, "subtype": "obsolete", "suggested": "old",
                        "details": {"person": "Alex", "title": "legacy"}}
            documents.client.scroll.return_value = ([SimpleNamespace(payload={"metadata": metadata})], None)
            self.assertEqual(documents.list_documents(), [{
                "name": self.path.name, "id": 37, "jobs": links, "type": expected, "details": details,
            }])
        documents.client.set_payload.assert_not_called()
        documents.vector_store.add_documents.assert_not_called()
