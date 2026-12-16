r"""Give a type to uploaded files that have none yet, without re-uploading or re-embedding them.

From backend/, with Qdrant running (the backend needn't be):
    venv\Scripts\python.exe classify_documents.py          # only files with no type
    venv\Scripts\python.exe classify_documents.py --all    # every file, after changing DOCUMENT_TYPES
--all also replaces types corrected by hand in the sidebar.
"""

import sys

from rag import documents

redo = "--all" in sys.argv
for document in documents.list_documents():
    if document["type"] and not redo:
        continue
    kind = documents.reclassify(document["name"])
    label = " / ".join(filter(None, [kind["type"], kind["subtype"]]))
    print(f"{document['name']}: {label} {kind['details']}" + (f" (suggested: {kind['suggested']})" if kind["suggested"] else ""))
