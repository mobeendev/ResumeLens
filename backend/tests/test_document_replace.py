"""Exercise upload staging with local files and no network or real database."""
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

import rag
from qdrant_client import models

with patch.dict(sys.modules), patch.dict(vars(rag)):
    for module in ("jobs", "store", "classify"):
        stub = Mock()
        setattr(rag, module, stub)
        sys.modules[f"rag.{module}"] = stub
    from rag import documents


class ReplacementTests(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(TemporaryDirectory())
        self.path = Path(folder) / "sample.txt"
        self.path.write_bytes(b"original")
        self.enterContext(patch.multiple(
            documents, UPLOAD_DIR=folder, jobs=Mock(), vector_store=Mock(), client=Mock(),
            classify=Mock(return_value={"type": "Resume"}), source_filter=Mock(return_value=models.Filter())
        ))

    def upload(self, data=b"new"):
        documents.add_document(self.path.name, data, job=1)

    def test_empty_and_classification_failure(self):
        with self.assertRaises(ValueError):
            self.upload(b"")
        documents.classify.side_effect = RuntimeError()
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
        self.upload()
        self.assertEqual(self.path.read_bytes(), b"new")
        documents.jobs.register_document.assert_called_once_with(self.path.name, 1)
        documents.jobs.forget_document.assert_not_called()
        ids = documents.vector_store.add_documents.call_args.kwargs["ids"]
        stale = documents.client.delete.call_args.kwargs["points_selector"]
        self.assertEqual(stale.must_not[0].has_id, ids)
