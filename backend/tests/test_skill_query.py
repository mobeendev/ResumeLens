"""Exercise the same question with a job filter, explicit links and cross-page citations."""
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

import rag

with patch.dict(sys.modules), patch.dict(vars(rag)):
    for module in ("jobs", "documents"):
        stub = Mock()
        setattr(rag, module, stub)
        sys.modules[f"rag.{module}"] = stub
    from rag import skill_query
    from rag.skills import mentions, listed_skills, skill_entry


QUESTION = "Which of the linked résumés mentions experience with Git, APIs, and Docker for the Software Engineer role?"


class SkillLookupTests(unittest.TestCase):
    def setUp(self):
        self.documents = Mock()
        self.jobs = Mock()
        self.enterContext(patch.multiple(skill_query, documents=self.documents, jobs=self.jobs))
        self.jobs.list_jobs.return_value = [{"id": 17, "title": "Software Engineer"}]
        self.files = {
            "Title.txt": ["API Engineer\nTools: GitHub, GitFlow, Docker"],
            "Web.pdf": ["Tools & Practices: Docker, Git, CI/CD", "Backend: C#, Web API"],
            "Rest.txt": ["Applied REST APIs to dashboards.\nTested with Git.\nDocker | GraphQL"],
        }
        self.documents.document_path.side_effect = lambda name: name
        self.documents.load_pages.side_effect = lambda name: [SimpleNamespace(page_content=t) for t in self.files[name]]
        self.documents.list_documents.side_effect = lambda job: [
            {"name": name, "type": "Resume", "details": {"person": name.split(".")[0]}, "jobs": [{"id": 17}]}
            for name in self.files
        ]

    def test_all_documents_view_uses_named_job_and_each_person_own_pages(self):
        sources, checked, answer = skill_query.lookup(QUESTION, [], None)
        self.documents.list_documents.assert_called_once_with(17)
        self.assertCountEqual(checked, self.files)
        first = answer.splitlines()[0]
        self.assertIn("**Web** [1] [2]", first)
        self.assertIn("**Rest** [3]", first)
        self.assertNotIn("Title", first)
        self.assertIn("API Engineer (title only)", answer)
        self.assertIn("Web API [2]", answer)
        self.assertEqual([s.get("page") for s in sources], [1, 2, None, None])
        self.assertEqual(len(sources[0]["passages"]), 1)

    def test_scope_and_no_top_k_cutoff(self):
        self.files.update({f"More{i}.txt": ["Tools: Git, Web API, Docker"] for i in range(8)})
        _, checked, answer = skill_query.lookup(QUESTION, [], 17)
        self.assertEqual(len(checked), 11)
        self.assertIn("More7", answer.splitlines()[0])
        sources, checked, answer = skill_query.lookup(QUESTION, ["Rest.txt"], 17)
        self.assertEqual(checked, ["Rest.txt"])
        self.assertEqual(len(sources), 1)
        self.assertNotIn("Web", answer)
        self.assertEqual(skill_query.lookup(QUESTION, ["Other.pdf"], None)[1], [])

    def test_skill_cells_reference_exact_passages_across_pages(self):
        comparison = {}
        self.files["Unreadable.pdf"] = [" "]
        sources, checked, _ = skill_query.lookup(QUESTION, [], 17, comparison=comparison)
        self.assertEqual(comparison, {"terms": ["Git", "APIs", "Docker"], "skipped": ["Unreadable.pdf"]})
        self.assertNotIn("Unreadable.pdf", checked)
        self.assertEqual([s["term"] for s in sources[0]["skills"]], ["Git", "Docker"])
        self.assertEqual(sources[1]["skills"], [
            {"term": "APIs", "literal": "Web API", "titleOnly": False, "passage": 0},
        ])
        for source in sources:
            for skill in source["skills"]:
                self.assertIn(skill["literal"], source["passages"][skill["passage"]])
                self.assertEqual(skill["titleOnly"], skill["literal"] == "API Engineer")

    def test_no_reverse_inference_or_word_fragment(self):
        pages = ["Skills: Web API, GitHub, GitFlow, Dockerfile", "No experience with Docker."]
        hits, _ = mentions(pages, ["Git", "APIs", "Docker", "REST API"])
        self.assertEqual(set(hits), {"APIs"})
        self.assertIsNotNone(skill_entry(listed_skills(pages), "Experience with APIs"))
        self.assertIsNone(skill_entry(listed_skills(pages), "REST APIs"))

    def test_excerpt_quotes_just_the_sentence_with_the_mention(self):
        sentence = "Relevant expertise includes Observability, Git and React."
        text = ("Frontend Engineer with a track record of supporting reliable cross-functional execution. "
                + sentence + " Built tools with .NET and Node.js.")
        hits, _ = mentions([text], ["Git", ".NET", "Node.js"])
        self.assertEqual(hits["Git"], (sentence, 1, "Git"))
        self.assertEqual(hits[".NET"][0], "Built tools with .NET and Node.js.")
        self.assertEqual(hits["Node.js"][0], hits[".NET"][0])

    def test_flattened_text_keeps_whole_words_and_the_title(self):
        line = "reporting " * 34 + "API Engineer " + "dashboards " * 36
        hits, titles = mentions([line], ["APIs"])
        self.assertFalse(hits)
        quote, page, literal = titles["APIs"]
        self.assertEqual((page, literal), (1, "API Engineer"))
        self.assertIn(literal, quote)
        self.assertIn(quote, line)
        self.assertLess(len(quote), 340)
        self.assertTrue(quote.startswith("reporting "))
        self.assertTrue(quote.endswith(" dashboards"))

    def test_tools_list_and_qualifications_keep_their_context(self):
        tools = ("Tools & Practices: Docker, RabbitMQ (Message Broker), Git, GitFlow, "
                 "GitHub, CI/CD, Claude Code, Cursor AI.")
        hits, _ = mentions(["No experience with Python. Planning to learn Rust.", tools],
                           ["Docker", "Git", "RabbitMQ", "Python", "Rust"])
        self.assertEqual(set(hits), {"Docker", "Git", "RabbitMQ"})
        for term, hit in hits.items():
            self.assertEqual(hit, (tools, 2, term))

    def test_selection_and_ambiguous_title(self):
        self.jobs.list_jobs.return_value.append({"id": 18, "title": "Software Engineer"})
        self.assertIsNone(skill_query.lookup(QUESTION, [], None))
        self.assertIsNone(skill_query.lookup(QUESTION, [], 42))
        self.assertIsNotNone(skill_query.lookup(QUESTION, [], 17))

    def test_other_intents_stay_in_rag(self):
        for question in ("Who has Git or Docker?", "Which candidate has 3 years of Git and Docker?",
                         "Which of them is best for this job?", "Compare Git and Docker."):
            self.assertIsNone(skill_query.parse(question))
        self.assertEqual(skill_query.parse("Who has experience with C# and .NET?")[0], ["C#", ".NET"])
