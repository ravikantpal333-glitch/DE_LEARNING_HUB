import json
import os
import unittest
from datetime import date, datetime
from unittest.mock import patch


for name, value in {
    "FLASK_SECRET_KEY": "test-secret",
    "LOGIN_USERNAME": "private-test",
    "LOGIN_PASSWORD_HASH": "test-hash",
    "DB_HOST": "localhost",
    "DB_PORT": "3306",
    "DB_USER": "test",
    "DB_PASSWORD": "test",
    "DB_NAME": "test",
    "DB_TARGET": "mysql",
}.items():
    os.environ[name] = value

import server


def quiz_payload():
    questions = []
    for index in range(server.QUIZ_QUESTION_COUNT):
        topic = "Python" if index < 3 else "SQL"
        questions.append({
            "topic": topic,
            "prompt": f"How does {topic} concept number {index} work in a data pipeline?",
            "options": [
                f"Option {index} A",
                f"Option {index} B",
                f"Option {index} C",
                f"Option {index} D",
            ],
            "correct_index": index % 4,
            "explanation": f"Option {index % 4} is correct because it follows the concept.",
            "detailed_explanation": (
                "This explanation describes the concept, why the answer is "
                "correct, and how it can be applied in a practical pipeline."
            ),
        })
    return {"questions": questions}


class FakeCursor:
    def __init__(self, database):
        self.database = database
        self.result = None
        self.rows = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        return False

    def execute(self, query, params=None):
        sql = " ".join(query.split()).upper()
        params = params or ()
        self.result = None
        self.rows = []

        if sql.startswith("CREATE TABLE"):
            return
        if "SELECT UTC_TIMESTAMP(6) AS NOW" in sql:
            self.result = {"now": datetime(2026, 1, 15, 12, 0, 0)}
            return
        if sql.startswith("SELECT QUESTIONS_JSON FROM DAILY_QUIZ_SETS"):
            username = params[0]
            if "QUIZ_DATE >=" in sql:
                since = params[1]
                self.rows = [
                    {"questions_json": row["questions_json"]}
                    for key, row in self.database["sets"].items()
                    if key[0] == username and key[1] >= since
                ]
            else:
                self.result = self.database["sets"].get(
                    (username, params[1], params[2])
                )
            return
        if sql.startswith("INSERT INTO DAILY_QUIZ_SETS"):
            key = (params[0], params[1], params[2])
            self.database["sets"].setdefault(key, {
                "questions_json": params[3],
            })
            return
        if "FROM DAILY_QUIZ_ATTEMPTS" in sql:
            if "COUNT(*) AS ATTEMPTED" in sql:
                entries = self._matching_attempts(params[:3])
                self.result = {
                    "attempted": len(entries),
                    "score": sum(row["is_correct"] for row in entries),
                }
            elif "ORDER BY ATTEMPT_ID DESC" in sql:
                username = params[0]
                entries = [
                    row for row in self.database["attempts"]
                    if row["username"] == username
                ]
                limit = int(sql.rsplit("LIMIT ", 1)[1])
                self.rows = sorted(
                    entries,
                    key=lambda row: row["attempt_id"],
                    reverse=True,
                )[:limit]
            else:
                username, quiz_date, difficulty = params[:3]
                entries = self._matching_attempts(
                    (username, quiz_date, difficulty)
                )
                if len(params) == 4:
                    entries = [
                        row for row in entries
                        if row["question_id"] == params[3]
                    ]
                self.result = entries[0] if entries else None
            return
        if sql.startswith("INSERT INTO DAILY_QUIZ_ATTEMPTS"):
            row = {
                "attempt_id": self.database["next_attempt_id"],
                "username": params[0],
                "quiz_date": params[1],
                "difficulty": params[2],
                "question_id": params[3],
                "topic": params[4],
                "question_prompt": params[5],
                "options_json": params[6],
                "correct_index": params[7],
                "selected_index": params[8],
                "is_correct": params[9],
                "explanation": params[10],
                "detailed_explanation": params[11],
                "created_at": datetime(2026, 1, 15, 12, 0, 0),
            }
            key = (row["username"], row["quiz_date"], row["difficulty"], row["question_id"])
            if not any(
                (saved["username"], saved["quiz_date"], saved["difficulty"],
                 saved["question_id"]) == key
                for saved in self.database["attempts"]
            ):
                self.database["attempts"].append(row)
                self.database["next_attempt_id"] += 1
            return
        raise AssertionError(f"Unexpected SQL in test fake: {sql}")

    def _matching_attempts(self, key):
        return [
            row for row in self.database["attempts"]
            if (row["username"], row["quiz_date"], row["difficulty"]) == key
        ]

    def fetchone(self):
        return self.result

    def fetchall(self):
        return self.rows


class FakeConnection:
    def __init__(self, database):
        self.database = database

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        return False

    def cursor(self, dictionary=False):
        return FakeCursor(self.database)

    def commit(self):
        pass


class QuizApiTests(unittest.TestCase):
    def setUp(self):
        self.database = {
            "sets": {},
            "attempts": [],
            "next_attempt_id": 1,
        }
        self.connection_patch = patch.object(
            server.mysql.connector,
            "connect",
            side_effect=lambda **kwargs: FakeConnection(self.database),
        )
        self.connection_patch.start()
        self.api_key = server.app.config["GEMINI_API_KEY"]
        server.app.config["GEMINI_API_KEY"] = "test-gemini-key"
        self.client = server.app.test_client()
        with self.client.session_transaction() as session:
            session["authenticated"] = True
            session["role"] = "public"
            session["username"] = "public-test"
            session["csrf_token"] = "test-csrf"

    def tearDown(self):
        server.app.config["GEMINI_API_KEY"] = self.api_key
        self.connection_patch.stop()

    def post_json(self, path, payload):
        return self.client.post(
            path,
            json=payload,
            headers={"X-CSRF-Token": "test-csrf"},
        )

    def test_daily_set_is_generated_once_and_does_not_expose_answers(self):
        generated = quiz_payload()
        response_body = {
            "candidates": [{
                "content": {
                    "parts": [{"text": json.dumps(generated)}],
                },
            }],
        }
        with patch.object(
            server.requests,
            "post",
            return_value=type("Response", (), {
                "status_code": 200,
                "json": lambda self: response_body,
            })(),
        ) as provider:
            first = self.post_json("/api/quiz/daily", {"difficulty": "Easy"})
            second = self.post_json("/api/quiz/daily", {"difficulty": "Easy"})

        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(provider.call_count, 1)
        self.assertEqual(
            provider.call_args.kwargs["headers"]["x-goog-api-key"],
            "test-gemini-key",
        )
        first_questions = first.get_json()["questions"]
        self.assertEqual(len(first_questions), server.QUIZ_QUESTION_COUNT)
        self.assertNotIn("correct_index", first_questions[0])
        self.assertEqual(
            [question["question_id"] for question in first_questions],
            [question["question_id"] for question in second.get_json()["questions"]],
        )

    def test_attempt_is_server_scored_idempotent_and_saved_to_history(self):
        questions = server.validate_generated_questions(quiz_payload(), [])
        quiz_date = date(2026, 1, 15)
        self.database["sets"][("public-test", quiz_date, "Easy")] = {
            "questions_json": json.dumps(questions),
        }
        question = questions[0]
        payload = {
            "quiz_date": quiz_date.isoformat(),
            "difficulty": "Easy",
            "question_id": question["question_id"],
            "selected_index": question["correct_index"],
        }

        first = self.post_json("/api/quiz/attempts", payload)
        payload["selected_index"] = (question["correct_index"] + 1) % 4
        duplicate = self.post_json("/api/quiz/attempts", payload)
        history = self.client.get("/api/quiz/history")

        self.assertEqual(first.status_code, 200)
        self.assertTrue(first.get_json()["attempt"]["is_correct"])
        self.assertEqual(duplicate.status_code, 200)
        self.assertTrue(duplicate.get_json()["attempt"]["is_correct"])
        self.assertEqual(len(self.database["attempts"]), 1)
        self.assertEqual(len(history.get_json()["attempts"]), 1)
        with self.client.session_transaction() as session:
            session["username"] = "another-account"
        other_account_history = self.client.get("/api/quiz/history")
        self.assertEqual(other_account_history.get_json()["attempts"], [])

    def test_missing_api_key_surfaces_setup_message_without_calling_provider(self):
        server.app.config["GEMINI_API_KEY"] = None
        with patch.object(server.requests, "post") as provider:
            response = self.post_json("/api/quiz/daily", {"difficulty": "Easy"})

        self.assertEqual(response.status_code, 503)
        self.assertIn("GEMINI_API_KEY", response.get_json()["error"])
        provider.assert_not_called()

    def test_public_account_cannot_write_other_dashboard_data(self):
        response = self.post_json("/api/tasks/ensure", {"date": "2026-01-15"})
        self.assertEqual(response.status_code, 403)


if __name__ == "__main__":
    unittest.main()
