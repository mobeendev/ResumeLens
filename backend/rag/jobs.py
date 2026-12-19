"""SQLite owns categories, jobs and résumé identity. The API and Qdrant still use filenames."""

import sqlite3
from contextlib import contextmanager
from pathlib import Path

from rag.config import DB_PATH, MAX_JOB_DESCRIPTION_CHARS, UPLOAD_DIR

SCHEMA = """
CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,  -- "IT" and "it" are the same category
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES categories(id),  -- no cascade: see delete_category
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS job_documents (
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    PRIMARY KEY (job_id, document_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS jobs_by_category ON jobs(category_id, title COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS links_by_document ON job_documents(document_id, job_id);
"""


@contextmanager
def database():
    """One connection for one change: committed at the end, rolled back on an error, then closed."""
    connection = sqlite3.connect(DB_PATH)
    try:
        connection.row_factory = sqlite3.Row
        # Off by default in SQLite, per connection. Without it, deleting a job leaves its links.
        connection.execute("PRAGMA foreign_keys = ON")
        with connection:
            yield connection
    finally:
        connection.close()


def _ensure_documents(db, names):
    db.executemany(
        "INSERT INTO documents(name) VALUES (?) ON CONFLICT(name) DO NOTHING",
        ((name,) for name in names),
    )


def initialize():
    """Upgrade the original filename links atomically, including those for missing files."""
    with database() as db:
        # Serialize concurrent startups before inspecting the schema. executescript
        # commits an existing transaction, so issue the migration statements separately.
        db.execute("BEGIN IMMEDIATE")
        version = db.execute("PRAGMA user_version").fetchone()[0]
        if version == 1:
            return
        if version != 0:
            raise RuntimeError(f"Unsupported recruitment database version {version}.")

        legacy = db.execute("PRAGMA table_info(job_documents)").fetchall()
        if legacy:
            db.execute("ALTER TABLE job_documents RENAME TO legacy_links")
        for statement in SCHEMA.split(";"):
            if statement.strip():
                db.execute(statement)
        if legacy:
            db.execute("INSERT INTO documents(name) SELECT DISTINCT document FROM legacy_links")
            db.execute("""INSERT INTO job_documents(job_id, document_id)
                          SELECT l.job_id, d.id FROM legacy_links l JOIN documents d ON d.name = l.document""")
            db.execute("DROP TABLE legacy_links")
        folder = Path(UPLOAD_DIR)
        if folder.is_dir():
            _ensure_documents(db, sorted(f.name for f in folder.iterdir() if f.is_file() and not f.name.startswith(".")))
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise RuntimeError("Invalid recruitment links. Database upgrade rolled back.")
        db.execute("PRAGMA user_version = 1")


initialize()


def list_categories():
    """Every category by name, with how many jobs it has."""
    with database() as db:
        rows = db.execute(
            """SELECT categories.id, categories.name, COUNT(jobs.id) AS jobs
               FROM categories LEFT JOIN jobs ON jobs.category_id = categories.id
               GROUP BY categories.id ORDER BY categories.name COLLATE NOCASE"""
        ).fetchall()
    return [dict(row) for row in rows]


def category_name(name):
    name = " ".join(name.split())
    if not name:
        raise ValueError("Give the category a name.")
    return name


def add_category(name):
    name = category_name(name)
    try:
        with database() as db:
            category_id = db.execute("INSERT INTO categories (name) VALUES (?)", (name,)).lastrowid
    except sqlite3.IntegrityError:
        raise ValueError(f'There is already a category called "{name}".')
    return {"id": category_id, "name": name, "jobs": 0}


def rename_category(category_id, name):
    name = category_name(name)
    try:
        with database() as db:
            if db.execute("UPDATE categories SET name = ? WHERE id = ?", (name, category_id)).rowcount == 0:
                raise ValueError(f"Category {category_id} doesn't exist.")
    except sqlite3.IntegrityError:
        raise ValueError(f'There is already a category called "{name}".')


def delete_category(category_id):
    """Refused while the category has jobs, so deleting it never deletes jobs by surprise."""
    with database() as db:
        count = db.execute("SELECT COUNT(*) FROM jobs WHERE category_id = ?", (category_id,)).fetchone()[0]
        if count:
            raise ValueError(f"This category has {count} job{'s' if count > 1 else ''}. Move or delete them first.")
        if db.execute("DELETE FROM categories WHERE id = ?", (category_id,)).rowcount == 0:
            raise ValueError(f"Category {category_id} doesn't exist.")


def list_jobs():
    """Every job with its category, by category name then title, with its résumé count."""
    with database() as db:
        rows = db.execute(
            """SELECT jobs.id, jobs.title, jobs.category_id, categories.name AS category,
                      COUNT(job_documents.document_id) AS documents
               FROM jobs JOIN categories ON categories.id = jobs.category_id
               LEFT JOIN job_documents ON job_documents.job_id = jobs.id
               GROUP BY jobs.id ORDER BY categories.name COLLATE NOCASE, jobs.title COLLATE NOCASE"""
        ).fetchall()
    return [dict(row) for row in rows]


def get_job(job_id):
    """A job with its category, description and the names of its linked résumés."""
    with database() as db:
        row = db.execute(
            """SELECT jobs.id, jobs.title, jobs.description, jobs.created_at, jobs.category_id,
                      categories.name AS category
               FROM jobs JOIN categories ON categories.id = jobs.category_id WHERE jobs.id = ?""",
            (job_id,),
        ).fetchone()
        if row is None:
            raise ValueError(f"Job {job_id} doesn't exist.")
        names = [r["name"] for r in db.execute(
            """SELECT d.name FROM job_documents l JOIN documents d ON d.id = l.document_id
               WHERE l.job_id = ? ORDER BY d.name""", (job_id,)
        )]
    return {**dict(row), "documents": names}


def catalogue():
    """Every category with its jobs, descriptions and linked résumés (", "-joined, or None), in
    the picker's order, for the model. A category with no jobs is one row whose job fields are None."""
    with database() as db:
        rows = db.execute(
            """SELECT categories.id AS category_id, categories.name AS category, jobs.id, jobs.title,
                      jobs.description, GROUP_CONCAT(documents.name, ', ') AS documents
               FROM categories LEFT JOIN jobs ON jobs.category_id = categories.id
               LEFT JOIN job_documents ON job_documents.job_id = jobs.id
               LEFT JOIN documents ON documents.id = job_documents.document_id
               GROUP BY categories.id, jobs.id
               ORDER BY categories.name COLLATE NOCASE, jobs.title COLLATE NOCASE"""
        ).fetchall()
    return [dict(row) for row in rows]


def checked(category_id, title, description):
    with database() as db:
        if db.execute("SELECT 1 FROM categories WHERE id = ?", (category_id,)).fetchone() is None:
            raise ValueError("Pick a category for the job.")
    title, description = title.strip(), description.strip()
    if not title:
        raise ValueError("Give the job a title.")
    if not description:
        raise ValueError("Paste the job description.")
    if len(description) > MAX_JOB_DESCRIPTION_CHARS:
        raise ValueError(f"The description is longer than {MAX_JOB_DESCRIPTION_CHARS:,} characters.")
    return title, description


def add_job(category_id, title, description):
    title, description = checked(category_id, title, description)
    with database() as db:
        job_id = db.execute(
            "INSERT INTO jobs (category_id, title, description) VALUES (?, ?, ?)", (category_id, title, description)
        ).lastrowid
    return get_job(job_id)


def update_job(job_id, category_id, title, description):
    """Edits a job; a different category_id moves it to that category."""
    title, description = checked(category_id, title, description)
    with database() as db:
        changed = db.execute(
            "UPDATE jobs SET category_id = ?, title = ?, description = ? WHERE id = ?",
            (category_id, title, description, job_id),
        ).rowcount
        if changed == 0:
            raise ValueError(f"Job {job_id} doesn't exist.")
    return get_job(job_id)


def delete_job(job_id):
    """Deletes the job and its links. The résumés stay uploaded."""
    with database() as db:
        if db.execute("DELETE FROM jobs WHERE id = ?", (job_id,)).rowcount == 0:
            raise ValueError(f"Job {job_id} doesn't exist.")


def _add_links(db, job_id, names):
    if db.execute("SELECT 1 FROM jobs WHERE id = ?", (job_id,)).fetchone() is None:
        raise ValueError(f"Job {job_id} doesn't exist.")
    db.executemany(
        """INSERT OR IGNORE INTO job_documents(job_id, document_id)
           SELECT ?, id FROM documents WHERE name = ?""",
        ((job_id, name) for name in names),
    )


def set_job_documents(job_id, names):
    """Replace the links in one transaction without deleting the documents."""
    names = sorted({Path(name).name for name in names})
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        missing = [name for name in names if not (Path(UPLOAD_DIR) / name).is_file()]
        if missing:
            raise ValueError(f"Not uploaded: {', '.join(missing)}")
        _ensure_documents(db, names)
        db.execute("DELETE FROM job_documents WHERE job_id = ?", (job_id,))
        _add_links(db, job_id, names)
    return get_job(job_id)


def register_document(name, job_id=None):
    """A replacement keeps the same ID and links. A new upload can be unassigned."""
    name = Path(name).name
    with database() as db:
        _ensure_documents(db, [name])
        if job_id is not None:
            _add_links(db, job_id, [name])


def link(job_id, name):
    register_document(name, job_id)


def document_ids():
    """Stable identities for profile links, including résumés without a job."""
    with database() as db:
        return dict(db.execute("SELECT name, id FROM documents"))


def jobs_by_document():
    """{file name: [{id, title}, ...]}: the jobs each résumé is linked to, by title."""
    with database() as db:
        rows = db.execute(
            """SELECT documents.name AS document, jobs.id, jobs.title FROM job_documents
               JOIN documents ON documents.id = job_documents.document_id
               JOIN jobs ON jobs.id = job_documents.job_id ORDER BY jobs.title COLLATE NOCASE"""
        ).fetchall()
    linked = {}
    for row in rows:
        linked.setdefault(row["document"], []).append({"id": row["id"], "title": row["title"]})
    return linked


def forget_document(name):
    """Removes a deleted résumé from every job."""
    with database() as db:
        db.execute("DELETE FROM documents WHERE name = ?", (Path(name).name,))
