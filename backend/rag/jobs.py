"""
Categories (Finance, IT, HR...), their jobs, and which résumés are linked to each job, in SQLite
(DB_PATH). A category has many jobs; a job belongs to one category; a job and a résumé link many
to many. The résumés themselves stay in uploads/ and Qdrant: a link is a row naming the file,
since the file name is the document ID.
"""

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
CREATE TABLE IF NOT EXISTS job_documents (
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    document TEXT NOT NULL,  -- a file name in uploads/
    PRIMARY KEY (job_id, document)
);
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


with database() as db:
    db.executescript(SCHEMA)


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
                      COUNT(job_documents.document) AS documents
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
        names = [r["document"] for r in db.execute(
            "SELECT document FROM job_documents WHERE job_id = ? ORDER BY document", (job_id,)
        )]
    return {**dict(row), "documents": names}


def catalogue():
    """Every category with its jobs, descriptions and linked résumés (", "-joined, or None), in
    the picker's order, for the model. A category with no jobs is one row whose job fields are None."""
    with database() as db:
        rows = db.execute(
            """SELECT categories.id AS category_id, categories.name AS category, jobs.id, jobs.title,
                      jobs.description, GROUP_CONCAT(job_documents.document, ', ') AS documents
               FROM categories LEFT JOIN jobs ON jobs.category_id = categories.id
               LEFT JOIN job_documents ON job_documents.job_id = jobs.id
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


def set_job_documents(job_id, names):
    """Makes these résumés the job's linked ones, replacing its earlier links."""
    names = sorted({Path(name).name for name in names})  # base names only, as in documents.py
    missing = [name for name in names if not (Path(UPLOAD_DIR) / name).is_file()]
    if missing:
        raise ValueError(f"Not uploaded: {', '.join(missing)}")
    get_job(job_id)  # ValueError if the job doesn't exist
    with database() as db:  # one transaction: either all the new links or the old ones
        db.execute("DELETE FROM job_documents WHERE job_id = ?", (job_id,))
        db.executemany("INSERT INTO job_documents (job_id, document) VALUES (?, ?)", [(job_id, n) for n in names])
    return get_job(job_id)


def link(job_id, name):
    """Links one résumé to a job (nothing changes if it already is)."""
    get_job(job_id)
    with database() as db:
        db.execute("INSERT OR IGNORE INTO job_documents (job_id, document) VALUES (?, ?)", (job_id, Path(name).name))


def jobs_by_document():
    """{file name: [{id, title}, ...]}: the jobs each résumé is linked to, by title."""
    with database() as db:
        rows = db.execute(
            """SELECT job_documents.document, jobs.id, jobs.title FROM job_documents
               JOIN jobs ON jobs.id = job_documents.job_id ORDER BY jobs.title COLLATE NOCASE"""
        ).fetchall()
    linked = {}
    for row in rows:
        linked.setdefault(row["document"], []).append({"id": row["id"], "title": row["title"]})
    return linked


def forget_document(name):
    """Removes a deleted résumé from every job."""
    with database() as db:
        db.execute("DELETE FROM job_documents WHERE document = ?", (Path(name).name,))
