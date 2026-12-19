"""Offline migration and CRUD checks. No access to the application's database or uploads."""

import importlib.util
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from rag import config

# Freeze the original schema here so future schema edits cannot change the test fixture.
LEGACY = """
CREATE TABLE categories (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE jobs (
    id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id),
    title TEXT NOT NULL, description TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE job_documents (
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    document TEXT NOT NULL, PRIMARY KEY(job_id, document)
);
INSERT INTO categories(id, name) VALUES(7, 'Engineering');
INSERT INTO jobs VALUES(21,7,'Developer','Build APIs','2021-01-02 12:00:00'),
                       (33,7,'Tester','Test APIs','2021-01-03 12:00:00');
INSERT INTO job_documents VALUES(21,'José.txt'),(33,'José.txt'),(33,'offline.pdf');
"""


class JobDatabaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'test.db'
        self.files = Path(tmp.name) / 'uploads'
        self.files.mkdir()
        for name in ('José.txt', 'unlinked.txt'):
            (self.files / name).write_text('sample')

    def load_jobs(self):
        # jobs initializes on import. Load an isolated copy with both paths redirected first.
        source = Path(__file__).resolve().parents[1] / 'rag' / 'jobs.py'
        spec = importlib.util.spec_from_file_location('isolated_jobs', source)
        jobs = importlib.util.module_from_spec(spec)
        with patch.multiple(config, DB_PATH=str(self.path), UPLOAD_DIR=str(self.files)):
            spec.loader.exec_module(jobs)
        return jobs

    def test_upgrade_preserves_shared_links_and_missing_files(self):
        with closing(sqlite3.connect(self.path)) as db:
            db.executescript(LEGACY)
        jobs = self.load_jobs()
        with jobs.database() as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 1)
            ids = dict(db.execute('SELECT name, id FROM documents'))
            self.assertEqual(set(ids), {'José.txt', 'unlinked.txt', 'offline.pdf'})
            self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
        self.assertEqual(jobs.get_job(21)['created_at'], '2021-01-02 12:00:00')
        self.assertEqual(jobs.get_job(33)['category_id'], 7)
        self.assertEqual(jobs.get_job(33)['description'], 'Test APIs')
        self.assertEqual(jobs.get_job(33)['documents'], ['José.txt', 'offline.pdf'])
        self.assertEqual([j['documents'] for j in jobs.list_jobs()], [1, 2])
        self.assertEqual([j['id'] for j in jobs.jobs_by_document()['José.txt']], [21, 33])
        self.assertEqual(jobs.document_ids(), ids)
        jobs.initialize()
        with jobs.database() as db:
            self.assertEqual(dict(db.execute('SELECT name, id FROM documents')), ids)
            self.assertEqual(db.execute('SELECT count(*) FROM job_documents').fetchone()[0], 3)

    def test_future_version_is_not_rewritten(self):
        with closing(sqlite3.connect(self.path)) as db:
            db.executescript(LEGACY + 'PRAGMA user_version = 999;')
        with self.assertRaises(RuntimeError):
            self.load_jobs()
        with closing(sqlite3.connect(self.path)) as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 999)
            self.assertEqual(db.execute('SELECT count(document) FROM job_documents').fetchone()[0], 3)

    def test_job_crud_and_category_constraints(self):
        jobs = self.load_jobs()
        old = jobs.add_category(' IT ')['id']
        with self.assertRaises(ValueError):
            jobs.add_category('it')
        new = jobs.add_category('Apps')['id']
        jobs.rename_category(new, 'Engineering')
        job = jobs.add_job(old, 'Developer', 'Write code')['id']
        with self.assertRaises(ValueError):
            jobs.delete_category(old)
        jobs.update_job(job, new, 'Tester', 'Review code')
        jobs.delete_category(old)
        self.assertEqual(jobs.get_job(job)['category'], 'Engineering')
        self.assertEqual(jobs.catalogue()[0]['title'], 'Tester')
        jobs.delete_job(job)
        self.assertEqual(jobs.list_categories()[0]['jobs'], 0)
        self.assertIsNone(jobs.catalogue()[0]['id'])
        with self.assertRaises(ValueError):
            jobs.get_job(job)

    def test_replacement_and_unlinking(self):
        jobs = self.load_jobs()
        cat = jobs.add_category('Data')['id']
        a, b = [jobs.add_job(cat, title, 'Build reports')['id'] for title in ('Analyst', 'Lead')]
        name = 'new.txt'
        (self.files / name).write_text('original')
        jobs.register_document(name, a)
        with jobs.database() as db:
            original = db.execute('SELECT id FROM documents WHERE name=?', (name,)).fetchone()[0]
        (self.files / name).write_text('replacement')
        jobs.register_document(name, b)
        jobs.link(b, name)
        self.assertEqual(jobs.document_ids()[name], original)
        with jobs.database() as db:
            self.assertEqual(db.execute('SELECT id FROM documents WHERE name=?', (name,)).fetchone()[0], original)
        self.assertEqual([j['documents'] for j in jobs.list_jobs()], [1, 1])
        with self.assertRaises(ValueError):
            jobs.set_job_documents(a, ['José.txt', 'missing.txt'])
        self.assertEqual(jobs.get_job(a)['documents'], [name])
        jobs.set_job_documents(a, ['José.txt', 'José.txt'])
        self.assertEqual(jobs.get_job(a)['documents'], ['José.txt'])
        jobs.delete_job(a)
        self.assertTrue((self.files / 'José.txt').exists())
        jobs.forget_document(name)
        self.assertEqual(jobs.get_job(b)['documents'], [])
        with jobs.database() as db:
            self.assertIsNone(db.execute('SELECT id FROM documents WHERE name=?', (name,)).fetchone())
            self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])

    def test_no_orphan_links_or_partial_commits(self):
        jobs = self.load_jobs()
        with self.assertRaises(sqlite3.IntegrityError):
            with jobs.database() as db:
                db.execute("INSERT INTO categories(name) VALUES ('Must roll back')")
                db.execute('INSERT INTO job_documents(job_id, document_id) VALUES (999,999)')
        self.assertEqual(jobs.list_categories(), [])
