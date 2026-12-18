"""Shared literal skill evidence for admin scoring and résumé chat."""
import re


# Only an explicit, affirmative inventory can independently establish a skill.
# An incidental mention in prose or a list of future goals still needs review.
_SKILL_LIST = re.compile(
    r"^(?:technical skills|skills|core competencies|tools(?:\s*(?:&|and)\s*practices)?|"
    r"skills\s*(?:&|and)\s*tools|technologies|tech stack|programming languages|"
    r"frameworks|databases|backend|frontend|devops|testing\s*(?:&|and)\s*automation)"
    r"\s*(?::\s*|$)", re.I,
)
_QUALIFIED = re.compile(
    r"\b(?:no|not|never|without|lack|limited|learning|learn|planned|planning|"
    r"beginner|basic|aspiring|unfamiliar|none)\b", re.I,
)
_PREFIX = re.compile(r"^(?:experience (?:with|in|using)|knowledge of|familiarity with)\s+", re.I)


def listed_skills(pages):
    """Index whole list entries with their source line, including wrapped PDF lists."""
    skills = {}
    for number, page in enumerate(pages, 1):
        lines = [" ".join(line.split()) for line in page.splitlines()]
        for i, line in enumerate(lines):
            heading = _SKILL_LIST.match(line)
            if not heading:
                continue
            quote = line
            while i + 1 < len(lines) and (quote == heading.group() or quote.endswith((",", ";", "|", "·"))):
                i += 1
                if not lines[i] or ":" in lines[i]:
                    break
                quote += " " + lines[i]
            if _QUALIFIED.search(quote):
                continue
            for item in re.split(r"[,;|·•]", quote[heading.end():]):
                name = item.strip().rstrip(".")
                if name:
                    skills.setdefault(name.casefold(), (quote, number, name))
                    # A parenthetical expansion such as "RabbitMQ (Message Broker)".
                    short = re.sub(r"\s+\([^()]+\)$", "", name)
                    skills.setdefault(short.casefold(), (quote, number, short))
    return skills


# Only the generic API requirement accepts every named subtype. Web API on
# its own does not imply a REST API, and GitHub never implies Git.
_API_TYPES = ("web", "rest", "restful", "graphql", "soap")


def equivalents(term):
    key = _PREFIX.sub("", term).strip().rstrip(".").casefold()
    if key in {"api", "apis"}:
        return [f"{kind} {word}" for kind in _API_TYPES for word in ("apis", "api")] + ["apis", "api"]
    if key in {f"{kind} {word}" for kind in _API_TYPES for word in ("apis", "api")}:
        return [key.rstrip("s"), key.rstrip("s") + "s"]
    return [key]


def skill_entry(index, requirement):
    for key in equivalents(requirement):
        if key in index:
            return index[key]
    return None


_SENTENCE_BREAK = re.compile(r"(?<=[.!?])(?<!\b[A-Za-z]\.) ")


def _excerpt(line, match):
    """Quote the sentence containing the hit, preserving its original wording."""
    start, end = 0, len(line)
    for boundary in _SENTENCE_BREAK.finditer(line):
        if boundary.end() <= match.start():
            start = boundary.end()
        elif boundary.start() >= match.end():
            end = boundary.start()
            break
    # PDFs can flatten whole sections into one run of text. For those, trim
    # at whitespace so the excerpt stays contiguous and includes whole words.
    if end - start > 320:
        start = max(start, line.rfind(" ", 0, max(0, match.start() - 130)) + 1)
        stop = line.find(" ", match.end() + 150, end)
        if stop != -1:
            end = stop
    return line[start:end]


def mentions(pages, terms):
    """Collect literal mentions, not scores or claims about depth of experience."""
    index = listed_skills(pages)
    hits = {}
    titles = {}
    for term in terms:
        entry = skill_entry(index, term)
        if entry:
            hits[term] = entry
            continue
        options = "|".join(re.escape(word) for word in equivalents(term))
        token = re.compile(rf"(?<![\w.+#/-])(?:{options})(?![\w+#/-]|\.\w)", re.I)
        for number, page in enumerate(pages, 1):
            for raw in page.splitlines():
                line = " ".join(raw.split())
                found = token.search(line)
                if not found or _QUALIFIED.search(line) or "://" in line or "@" in line:
                    continue
                # Prefer a skill or an action over a job title, such as "API Engineer".
                title = re.match(r"\s+(engineer|developer|architect)\b", line[found.end():], re.I)
                excerpt = _excerpt(line, found)
                if title:
                    titles[term] = (excerpt, number, found.group() + title.group())
                    continue
                hits[term] = (excerpt, number, found.group())
                break
            if term in hits:
                break
    return hits, titles
