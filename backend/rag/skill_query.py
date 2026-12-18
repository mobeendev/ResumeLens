"""Exhaustive, cited answers for explicit lists of skills in résumés.

A top-k passage search cannot establish *which* linked résumés mention every tool.
Use a narrow intent check. Ranking, disjunctions and broader questions stay with RAG.
"""
from html import escape
from pathlib import Path
import re

from rag import documents, jobs
from rag.skills import mentions


_QUERY = re.compile(
    r"^(?:who|which (?:of )?(?:the )?(?P<linked>linked )?(?:r[eé]sum[eé]s?|cvs?|candidates?|applicants?)) "
    r"(?:mentions?|lists?|shows?|has|have|knows?|uses?|used) "
    r"(?:(?:experience (?:with|in|using)|knowledge of|skills in) )?"
    r"(?:all of |both )?(?P<terms>.+?)(?: for (?:the )?(?P<role>.+?)(?: role| job| position| opening)?)?$",
    re.I,
)


def parse(question):
    match = _QUERY.fullmatch(" ".join(question.split()).rstrip("?.!"))
    if not match:
        return None
    text = match["terms"]
    if re.search(r"\b(or|not|except|without|but|years?|months?|more|best|who|which|how|why|with|in|than|using|for)\b", text, re.I):
        return None
    terms = re.split(r"\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+", text, flags=re.I)
    if not 2 <= len(terms) <= 10 or len({t.casefold() for t in terms}) != len(terms):
        return None
    if any(not re.fullmatch(r"[\w.+#/-]+(?: [\w.+#/-]+){0,2}", term) for term in terms):
        return None
    return terms, match["role"], bool(match["linked"])


def _plain(text):
    # Neither a résumé name nor a literal term should add markup or citations.
    return re.sub(r"([\\|*_\x60\[\]])", r"\\\1", escape(" ".join(text.split())))


def _join(values):
    if len(values) < 3:
        return " and ".join(values)
    return ", ".join(values[:-1]) + ", and " + values[-1]


def lookup(question, names, job, *, comparison=None):
    """Keep the Markdown answer for chat history and optionally expose the grid to the UI."""
    parsed = parse(question)
    if not parsed:
        return None
    terms, role, linked = parsed
    if role:
        matches = [item["id"] for item in jobs.list_jobs() if item["title"].casefold() == role.casefold()]
        if (job is not None and job not in matches) or (job is None and len(matches) != 1):
            return None
        job = job if job is not None else matches[0]
    files = [f for f in documents.list_documents(job)
             if (not names or f["name"] in names) and
             (job is not None or f["jobs"] or (not linked and f["type"] == "Resume"))]
    if not files:
        if job is None:
            return None
        return [], [], "No linked résumés are in the current selection."

    sources = []
    evidence = []
    rows = []
    complete = []
    skipped = []
    if comparison is not None:
        comparison.update(terms=terms, skipped=[])
    for file in files:
        name = file["name"]
        person = file["details"].get("person") or Path(name).stem
        if person.isupper():
            person = person.title()
        label = _plain(person)
        try:
            pages = [page.page_content for page in documents.load_pages(documents.document_path(name))]
            if not any(text.strip() for text in pages):
                raise ValueError("No text")
        except Exception:
            skipped.append(label)
            if comparison is not None:
                comparison["skipped"].append(name)
            continue
        hits, titles = mentions(pages, terms)
        evidence.append((name, label, hits, titles))

    # Number sources in reading order. A title alone is useful context, not
    # independent evidence of a skill.
    evidence.sort(key=lambda record: len(record[2]) != len(terms))
    for name, label, hits, titles in evidence:
        by_page = {}
        cells = []
        for term in terms:
            entry = hits.get(term) or titles.get(term)
            if not entry:
                cells.append("Unverified")
                continue
            excerpt, number, literal = entry
            if number not in by_page:
                source = {"number": len(sources) + 1, "name": name, "passages": [], "snippet": excerpt[:200], "skills": []}
                if name.lower().endswith(".pdf"):
                    source["page"] = number
                sources.append(source)
                by_page[number] = source
            source = by_page[number]
            if excerpt not in source["passages"]:
                source["passages"].append(excerpt)
            source["skills"].append({
                "term": term, "literal": literal, "passage": source["passages"].index(excerpt),
                "titleOnly": term not in hits,
            })
            if term not in hits:
                literal += " (title only)"
            cells.append(f'{_plain(literal)} [{source["number"]}]')
        matched = len(hits) == len(terms)
        if matched:
            refs = " ".join(f'[{s["number"]}]' for s in by_page.values())
            complete.append(f"**{label}** {refs}")
        rows.append([label, *cells])

    if complete:
        verb = "mentions" if len(complete) == 1 else "mention"
        summary = f"{_join(complete)} {verb} {_join(list(map(_plain, terms)))}."
    else:
        summary = "I couldn’t verify all the requested skills together in any one résumé."
    if rows:
        table = [["Candidate", *map(_plain, terms)], ["---"] * (len(terms) + 1), *rows]
        summary += "\n\n" + "\n".join("| " + " | ".join(row) + " |" for row in table)
    if any("Unverified" in row for row in rows):
        summary += "\n\nUnverified means I didn’t find a clear skill mention in the résumé."
    if skipped:
        summary += "\n\nCould not read " + _join(skipped) + "."
    return sources, [item[0] for item in evidence], summary
