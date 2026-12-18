"""Offline checks for skills that a model omitted from its findings."""
import re
import sys
import unittest
from unittest.mock import Mock, patch

import rag

with patch.dict(sys.modules), patch.dict(vars(rag)):
    for module in ("jobs", "documents"):
        stub = Mock()
        setattr(rag, module, stub)
        sys.modules[f"rag.{module}"] = stub
    from rag import matching


TOOLS = (
    "Tools & Practices: Docker, RabbitMQ (Message Broker), Git, GitFlow, GitHub, "
    "CI/CD, Claude Code, Cursor AI."
)


def check_skills(requirements, pages):
    rubric = [{"category": "skills", "requirement": text} for text in requirements]
    return matching.verify(rubric, [], pages, pdf=True)


class ExplicitSkillTests(unittest.TestCase):
    def test_tool_list_supports_each_individual_requirement(self):
        skills = ["Git", "Docker", "RabbitMQ", "GitFlow", "GitHub", "CI/CD", "Claude Code", "Cursor AI"]
        rows = check_skills(["experience with Git", *skills[1:]], ["GitHub profile", TOOLS])
        self.assertEqual(len(rows), len(skills))
        for skill, row in zip(skills, rows):
            with self.subTest(skill=skill):
                self.assertEqual(row["status"], "met")
                self.assertEqual(row["page"], 2)
                self.assertIn(row["evidence"], TOOLS)
                self.assertRegex(row["evidence"], rf"\b{re.escape(skill)}\b")

    def test_wrapped_list_preserves_page_and_quote(self):
        text = TOOLS.replace(", Git,", ",\n    Git,")
        rows = check_skills(["Git", "Docker"], [text])
        for row in rows:
            self.assertEqual(row["status"], "met")
            self.assertEqual(row["page"], 1)
            self.assertIn(row["requirement"], row["evidence"])
            self.assertIn(row["evidence"], " ".join(text.split()))

    def test_git_is_not_inferred_from_similar_names(self):
        for tool in ("GitHub", "GitFlow", "GitLab"):
            with self.subTest(tool=tool):
                row, = check_skills(["Git"], [f"Tools & Practices: Docker, {tool}, Python."])
                self.assertEqual(row["status"], "unknown")
                self.assertFalse(row["evidence"])
                self.assertIsNone(row["page"])

    def test_negated_or_planned_tools_do_not_receive_credit(self):
        for text in ("No experience with Docker.", "Planning to learn Docker.", "Tools to learn: Docker, Git."):
            with self.subTest(text=text):
                row, = check_skills(["Docker"], [text])
                self.assertNotIn(row["status"], ("met", "partial"))

    def test_tool_alone_cannot_establish_duration_or_other_requirements(self):
        for requirement in ("3 years of experience with Git", "Git and Kubernetes", "Deploy services with Docker"):
            with self.subTest(requirement=requirement):
                row, = check_skills([requirement], [TOOLS])
                self.assertNotEqual(row["status"], "met")

    def test_model_quote_cannot_cut_a_word_out_of_a_different_tool(self):
        rubric = [{"category": "skills", "requirement": "Git"}]
        findings = [{"index": 0, "status": "met", "evidence": "Git"}]
        row, = matching.verify(rubric, findings, ["Tools: GitHub, GitFlow"], pdf=True)
        self.assertEqual(row["status"], "unknown")

    def test_explicit_skill_does_not_override_a_conflict_or_a_duty(self):
        rubric = [{"category": "skills", "requirement": "Docker"},
                  {"category": "experience", "requirement": "Docker"}]
        findings = [{"index": 0, "status": "unmet", "evidence": "I have never used Docker."}]
        rows = matching.verify(rubric, findings, [TOOLS, "I have never used Docker."], pdf=True)
        self.assertEqual([row["status"] for row in rows], ["unmet", "unknown"])

    def test_direct_evidence_reaches_final_scores_when_model_skips_it(self):
        rubric = [{"category": "skills", "requirement": name} for name in ("Git", "Docker")]
        findings = [{"index": 0, "status": "unknown", "evidence": ""}]
        rows = matching.verify(rubric, findings, ["Tools: GitHub, GIT, Docker"], pdf=False)
        self.assertEqual([row["listed"] for row in rows], ["GIT", "Docker"])
        self.assertTrue(all(row["page"] is None for row in rows))
        _, total = matching.score(rows, {"skills": 50, "experience": 30, "education": 20})
        self.assertEqual(total, 100)
