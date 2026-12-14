from datetime import date, timedelta
import re
import json
#from getpass import getpass
import secrets
import uuid
from flask import session
from flask import redirect, url_for
from werkzeug.security import check_password_hash
import os 
import certifi
from flask import Flask, jsonify, request, send_from_directory, render_template
import mysql.connector
import requests
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(
    Path(__file__).resolve().parent / ".env",
    override=False,
    interpolate=False,
)


def environment_value(name, default=None):
    value = os.environ.get(name)
    if value is None:
        return default

    try:
        decoded = json.loads(value)
    except json.JSONDecodeError:
        if len(value) >= 2 and value[0] == value[-1] == "'":
            return value[1:-1]
        return value

    return decoded if isinstance(decoded, str) else value


def required_environment_value(name):
    value = environment_value(name)
    if not value:
        raise RuntimeError(f"Missing environment variable: {name}")
    return value


app = Flask(__name__)

app.config.update(
    SECRET_KEY=required_environment_value("FLASK_SECRET_KEY"),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=(
        environment_value("SESSION_COOKIE_SECURE", "true").lower() == "true"
    ),
)

app.config["LOGIN_USERNAME"] = required_environment_value("LOGIN_USERNAME")
app.config["LOGIN_PASSWORD_HASH"] = required_environment_value("LOGIN_PASSWORD_HASH")
app.config["PUBLIC_USERNAME"] = environment_value("PUBLIC_USERNAME", "public")
app.config["PUBLIC_PASSWORD_HASH"] = environment_value("PUBLIC_PASSWORD_HASH")
app.config["GEMINI_API_KEY"] = environment_value("GEMINI_API_KEY")
app.config["GEMINI_MODEL"] = environment_value(
    "GEMINI_MODEL",
    "gemini-4-hydrogen",
).strip()
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(minutes=10)

if not re.fullmatch(r"[a-z0-9._-]+", app.config["GEMINI_MODEL"]):
    raise RuntimeError("GEMINI_MODEL contains invalid characters")


DB_TARGET = environment_value("DB_TARGET", "mysql").strip().lower()

if DB_TARGET not in ("mysql", "tidb"):
    raise RuntimeError("DB_TARGET must be mysql or tidb")

required_settings = (
    "DB_HOST",
    "DB_PORT",
    "DB_USER",
    "DB_PASSWORD",
    "DB_NAME",
)

for setting in required_settings:
    if not environment_value(setting):
        raise RuntimeError(f"Missing environment variable: {setting}")

app.config["MYSQL"] = {
    "host": environment_value("DB_HOST"),
    "port": int(environment_value("DB_PORT")),
    "user": environment_value("DB_USER"),
    "password": environment_value("DB_PASSWORD"),
    "database": environment_value("DB_NAME"),
    "connection_timeout": 10,
}

if DB_TARGET == "tidb":
    app.config["MYSQL"].update({
        "ssl_ca": environment_value("DB_SSL_CA") or certifi.where(),
        "ssl_verify_cert": True,
        "ssl_verify_identity": True,
    })


# Five minutes, expressed in seconds.
LOCK_SECONDS = 300

PUBLIC_TAB_IDS = {
    "overview",
    "planner",
    "study-details",
    "analytics",
    "roadmap",
    "games",
    "focus",
    "news",
    "jobs",
    "portfolio",
}
PUBLIC_DATA_IDS = {"resource-explorer"}
QUIZ_LEVELS = {"Easy", "Medium", "Hard"}
QUIZ_QUESTION_COUNT = 5
DEFAULT_PUBLIC_VISIBILITY = {
    "tabs": [
        "overview",
        "roadmap",
        "games",
        "focus",
        "news",
        "jobs",
        "portfolio",
    ],
    "data": ["resource-explorer"],
}


def database_now(cursor):
    cursor.execute("SELECT UTC_TIMESTAMP(6) AS now")
    return cursor.fetchone()["now"]

def task_payload(task, now):
    result = dict(task)

    status = task["status"].strip().lower()
    completed = status == "completed"
    timestamp = task["completed_at"]

    remaining = 0
    locked = False

    if completed:
        if timestamp is None:
            locked = True
        else:
            elapsed = (now - timestamp).total_seconds()
            remaining = max(0, LOCK_SECONDS - elapsed)
            locked = remaining <= 0

    result["task_date"] = task["task_date"].isoformat()
    result["completed_at"] = (
        timestamp.isoformat() + "Z"
        if timestamp is not None
        else None
    )
    result["locked"] = locked
    result["lock_remaining_seconds"] = remaining

    return result


def load_public_visibility(cursor):
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS dashboard_settings (
            setting_key VARCHAR(64) PRIMARY KEY,
            setting_value TEXT NOT NULL
        )
    """)
    cursor.execute(
        "SELECT setting_value FROM dashboard_settings "
        "WHERE setting_key = %s",
        ("public_visibility",),
    )
    setting = cursor.fetchone()
    if setting is None:
        return DEFAULT_PUBLIC_VISIBILITY

    try:
        visibility = json.loads(setting["setting_value"])
    except (TypeError, KeyError, json.JSONDecodeError) as error:
        raise ValueError("Saved public visibility settings are invalid") from error

    if (
        not isinstance(visibility, dict)
        or not isinstance(visibility.get("tabs"), list)
        or not isinstance(visibility.get("data"), list)
        or not visibility["tabs"]
        or any(
            not isinstance(item, str) or item not in PUBLIC_TAB_IDS
            for item in visibility["tabs"]
        )
        or any(
            not isinstance(item, str) or item not in PUBLIC_DATA_IDS
            for item in visibility["data"]
        )
    ):
        raise ValueError("Saved public visibility settings are invalid")

    return visibility


def public_tab_visible(*tab_ids):
    if session.get("role") != "public":
        return True

    with mysql.connector.connect(**app.config["MYSQL"]) as connection:
        with connection.cursor(dictionary=True) as cursor:
            visibility = load_public_visibility(cursor)
        connection.commit()

    return any(tab_id in visibility["tabs"] for tab_id in tab_ids)



        
DAILY_PLAN = [
    ("English practice", 20),
    ("Technical concept", 25),
    ("Hands-on coding", 45),
    ("Mini-project", 20),
    ("Revision", 10),
]


@app.before_request
def require_login():
    public_endpoints = {"login", "dashboard_files", "static"}

    if request.endpoint in public_endpoints:
        return None

    if not session.get("authenticated"):
        if request.path.startswith("/api/"):
            return jsonify({"error": "Login required"}), 401

        return redirect(url_for("login"))

    is_api = request.path.startswith("/api/")
    changes_data = request.method not in ("GET", "HEAD", "OPTIONS")

    public_quiz_write = request.endpoint in {
        "create_daily_quiz",
        "save_quiz_attempt",
    }

    if (
        is_api and changes_data and session.get("role") == "public"
        and not public_quiz_write
    ):
        return jsonify({
            "error": "Read-only public account cannot change data."
        }), 403

    if is_api and changes_data:
        submitted_token = request.headers.get("X-CSRF-Token", "")
        expected_token = session.get("csrf_token", "")

        if not expected_token or not secrets.compare_digest(
            submitted_token.encode("utf-8"),
            expected_token.encode("utf-8"),
        ):
            return jsonify({
                "error": "Invalid security token. Refresh and try again."
            }), 403

    return None

@app.after_request
def prevent_stale_files(response):
    response.headers["Cache-Control"] = "no-store"
    return response



@app.route("/login", methods=["GET", "POST"])
def login():
    if not session.get("csrf_token"):
        session["csrf_token"] = secrets.token_urlsafe(32)

    error = None
    response_status = 200

    if request.method == "POST":
        submitted_token = request.form.get("csrf_token", "")
        expected_token = session["csrf_token"]

        token_valid = secrets.compare_digest(
            submitted_token.encode("utf-8"),
            expected_token.encode("utf-8"),
        )

        if not token_valid:
            error = "Form expired or invalid. Please try again."
            response_status = 400
            session["csrf_token"] = secrets.token_urlsafe(32)

        else:
            username = request.form.get("username", "").strip()
            password = request.form.get("password", "")

            account = None
            if (
                username == app.config["LOGIN_USERNAME"]
                and check_password_hash(app.config["LOGIN_PASSWORD_HASH"], password)
            ):
                account = (
                    "private",
                    app.config["LOGIN_USERNAME"],
                    app.config["LOGIN_USERNAME"],
                )
            elif (
                app.config["PUBLIC_PASSWORD_HASH"]
                and username == app.config["PUBLIC_USERNAME"]
                and check_password_hash(app.config["PUBLIC_PASSWORD_HASH"], password)
            ):
                account = (
                    "public",
                    app.config["PUBLIC_USERNAME"],
                    app.config["PUBLIC_USERNAME"],
                )

            if account:
                role, account_username, display_name = account
                session.clear()
                session.permanent = True
                session["authenticated"] = True
                session["role"] = role
                session["username"] = account_username
                session["display_name"] = display_name
                session["csrf_token"] = secrets.token_urlsafe(32)

                return redirect(url_for("home"))

            error = "Invalid username or password."
            response_status = 401

    return render_template(
        "login.html",
        error=error,
        csrf_token=session["csrf_token"],
    ), response_status


@app.route("/logout", methods=["POST"])
def logout():
    submitted_token = request.form.get("csrf_token", "")
    expected_token = session.get("csrf_token", "")

    if not expected_token or not secrets.compare_digest(
        submitted_token.encode("utf-8"),
        expected_token.encode("utf-8"),
    ):
        return jsonify({"error": "Invalid security token"}), 403

    session.clear()

    return redirect(url_for("login"))

@app.route("/api/csrf", methods=["GET"])
def get_csrf_token():
    return jsonify({"csrf_token": session["csrf_token"]})


@app.route("/api/session", methods=["GET"])
def get_session():
    return jsonify({
        "authenticated": True,
        "role": session["role"],
        "username": session["username"],
        "display_name": session["display_name"],
    })


@app.route("/api/public-visibility", methods=["GET", "PUT"])
def public_visibility():
    if request.method == "PUT" and session.get("role") != "private":
        return jsonify({"error": "Only the private account can change settings."}), 403

    if request.method == "PUT":
        visibility = request.get_json(silent=True)
        if (
            not isinstance(visibility, dict)
            or not isinstance(visibility.get("tabs"), list)
            or not isinstance(visibility.get("data"), list)
            or not visibility["tabs"]
            or any(
                not isinstance(item, str) or item not in PUBLIC_TAB_IDS
                for item in visibility["tabs"]
            )
            or any(
                not isinstance(item, str) or item not in PUBLIC_DATA_IDS
                for item in visibility["data"]
            )
        ):
            return jsonify({"error": "Invalid public visibility settings."}), 400

    try:
        with mysql.connector.connect(**app.config["MYSQL"]) as connection:
            with connection.cursor(dictionary=True) as cursor:
                if request.method == "PUT":
                    cursor.execute("""
                        CREATE TABLE IF NOT EXISTS dashboard_settings (
                            setting_key VARCHAR(64) PRIMARY KEY,
                            setting_value TEXT NOT NULL
                        )
                    """)
                    cursor.execute("""
                        INSERT INTO dashboard_settings
                            (setting_key, setting_value)
                        VALUES (%s, %s)
                        ON DUPLICATE KEY UPDATE
                            setting_value = VALUES(setting_value)
                    """, ("public_visibility", json.dumps(visibility)))
                else:
                    visibility = load_public_visibility(cursor)
            connection.commit()

        return jsonify({"visibility": visibility})
    except ValueError as error:
        return jsonify({"error": str(error)}), 500
    except mysql.connector.Error as error:
        app.logger.exception("Public visibility settings database error")
        return jsonify({
            "error": "Unable to load or save public visibility settings."
        }), 500


QUIZ_RESPONSE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "questions": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "topic": {"type": "STRING", "enum": ["Python", "SQL"]},
                    "prompt": {"type": "STRING"},
                    "options": {
                        "type": "ARRAY",
                        "items": {"type": "STRING"},
                    },
                    "correct_index": {"type": "INTEGER"},
                    "explanation": {"type": "STRING"},
                    "detailed_explanation": {"type": "STRING"},
                },
                "required": [
                    "topic",
                    "prompt",
                    "options",
                    "correct_index",
                    "explanation",
                    "detailed_explanation",
                ],
            },
        },
    },
    "required": ["questions"],
}


class QuizProviderError(Exception):
    def __init__(self, message, status_code=503):
        super().__init__(message)
        self.status_code = status_code


def ensure_quiz_tables(cursor):
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS daily_quiz_sets (
            username VARCHAR(191) NOT NULL,
            quiz_date DATE NOT NULL,
            difficulty VARCHAR(16) NOT NULL,
            questions_json LONGTEXT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (username, quiz_date, difficulty)
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS daily_quiz_runs (
            run_id CHAR(36) NOT NULL,
            username VARCHAR(191) NOT NULL,
            quiz_date DATE NOT NULL,
            difficulty VARCHAR(16) NOT NULL,
            questions_json LONGTEXT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (run_id),
            KEY ix_daily_quiz_run_lookup (
                username, quiz_date, difficulty, created_at
            )
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS daily_quiz_run_attempts (
            attempt_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            run_id CHAR(36) NOT NULL,
            username VARCHAR(191) NOT NULL,
            quiz_date DATE NOT NULL,
            difficulty VARCHAR(16) NOT NULL,
            question_id CHAR(36) NOT NULL,
            topic VARCHAR(20) NOT NULL,
            question_prompt TEXT NOT NULL,
            options_json TEXT NOT NULL,
            correct_index TINYINT UNSIGNED NOT NULL,
            selected_index TINYINT UNSIGNED NOT NULL,
            is_correct TINYINT(1) NOT NULL,
            explanation TEXT NOT NULL,
            detailed_explanation MEDIUMTEXT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (attempt_id),
            UNIQUE KEY uq_daily_quiz_run_attempt (run_id, question_id),
            KEY ix_daily_quiz_run_history (username, created_at)
        )
    """)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS daily_quiz_attempts (
            attempt_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            username VARCHAR(191) NOT NULL,
            quiz_date DATE NOT NULL,
            difficulty VARCHAR(16) NOT NULL,
            question_id CHAR(36) NOT NULL,
            topic VARCHAR(20) NOT NULL,
            question_prompt TEXT NOT NULL,
            options_json TEXT NOT NULL,
            correct_index TINYINT UNSIGNED NOT NULL,
            selected_index TINYINT UNSIGNED NOT NULL,
            is_correct TINYINT(1) NOT NULL,
            explanation TEXT NOT NULL,
            detailed_explanation MEDIUMTEXT NOT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (attempt_id),
            UNIQUE KEY uq_daily_quiz_attempt (
                username, quiz_date, difficulty, question_id
            ),
            KEY ix_daily_quiz_history (username, created_at)
        )
    """)


def normalize_quiz_text(value):
    return re.sub(r"[^a-z0-9]+", " ", value.casefold()).strip()


def validate_generated_questions(payload, recent_questions):
    if not isinstance(payload, dict):
        raise ValueError("AI response must be an object.")
    questions = payload.get("questions")
    if not isinstance(questions, list) or len(questions) != QUIZ_QUESTION_COUNT:
        raise ValueError("AI response must contain five questions.")

    recent = {
        normalize_quiz_text(question)
        for question in recent_questions
        if isinstance(question, str)
    }
    seen = set()
    validated = []
    topic_counts = {"Python": 0, "SQL": 0}

    for question in questions:
        if not isinstance(question, dict):
            raise ValueError("AI returned an invalid question.")

        topic = question.get("topic")
        prompt = question.get("prompt")
        options = question.get("options")
        correct_index = question.get("correct_index")
        explanation = question.get("explanation")
        detailed_explanation = question.get("detailed_explanation")

        if topic not in topic_counts:
            raise ValueError("AI returned an unsupported question topic.")
        if not isinstance(prompt, str) or not 15 <= len(prompt.strip()) <= 500:
            raise ValueError("AI returned an invalid question prompt.")
        if (
            not isinstance(options, list)
            or len(options) != 4
            or any(not isinstance(option, str) or not option.strip() for option in options)
            or len({option.strip().casefold() for option in options}) != 4
        ):
            raise ValueError("Each question must have four distinct options.")
        if type(correct_index) is not int or not 0 <= correct_index < 4:
            raise ValueError("AI returned an invalid correct answer.")
        if not isinstance(explanation, str) or len(explanation.strip()) < 15:
            raise ValueError("AI returned an incomplete explanation.")
        if (
            not isinstance(detailed_explanation, str)
            or len(detailed_explanation.strip()) < 50
        ):
            raise ValueError("AI returned an incomplete detailed explanation.")

        normalized_prompt = normalize_quiz_text(prompt)
        if normalized_prompt in seen or normalized_prompt in recent:
            raise ValueError("AI repeated a recent question.")

        seen.add(normalized_prompt)
        topic_counts[topic] += 1
        validated.append({
            "question_id": str(uuid.uuid4()),
            "topic": topic,
            "prompt": prompt.strip(),
            "options": [option.strip() for option in options],
            "correct_index": correct_index,
            "explanation": explanation.strip(),
            "detailed_explanation": detailed_explanation.strip(),
        })

    if min(topic_counts.values()) < 2:
        raise ValueError("AI questions must cover both Python and SQL.")

    return validated


def generate_quiz_questions(difficulty, recent_questions):
    api_key = app.config.get("GEMINI_API_KEY")
    if not api_key:
        raise QuizProviderError(
            "AI quiz is not configured. Add GEMINI_API_KEY to Render Environment."
        )

    prompt = (
        f"Create exactly {QUIZ_QUESTION_COUNT} original multiple-choice "
        f"questions for a data-engineering learner at {difficulty} difficulty. "
        "Cover both Python and SQL, with at least two questions for each. "
        "Focus on practical skills used in data engineering, including Python, "
        "SQL, ETL, data quality, orchestration, and distributed data. "
        "Use four distinct plausible options and exactly one correct answer. "
        "The short explanation should teach why the answer is right. The "
        "detailed explanation should be at least three useful sentences and "
        "clarify the underlying concept. Do not invent current hiring statistics "
        "or claim that you checked live job-market data. Do not repeat any of "
        "these recent questions:\n"
        + json.dumps(recent_questions[-30:], ensure_ascii=True)
    )
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"{app.config['GEMINI_MODEL']}:generateContent"
    )

    try:
        response = requests.post(
            url,
            headers={"x-goog-api-key": api_key},
            json={
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {
                    "responseMimeType": "application/json",
                    "responseSchema": QUIZ_RESPONSE_SCHEMA,
                    "temperature": 0.8,
                    "maxOutputTokens": 6000,
                },
            },
            timeout=(5, 45),
        )
    except requests.RequestException as error:
        app.logger.warning("Gemini quiz request failed: %s", error.__class__.__name__)
        raise QuizProviderError(
            "The AI provider could not be reached. Please try again shortly."
        ) from error

    if response.status_code == 429:
        raise QuizProviderError(
            "The AI provider quota is temporarily reached. Try again later.",
            503,
        )
    if response.status_code >= 400:
        app.logger.warning(
            "Gemini quiz request returned HTTP %s", response.status_code
        )
        raise QuizProviderError(
            "The AI provider rejected the request. Check the API key and model."
        )

    try:
        result = response.json()
        generated_text = result["candidates"][0]["content"]["parts"][0]["text"]
        generated_payload = json.loads(generated_text)
        return validate_generated_questions(generated_payload, recent_questions)
    except (ValueError, KeyError, IndexError, TypeError) as error:
        app.logger.warning("Gemini returned an invalid quiz response")
        raise QuizProviderError(
            "The AI provider returned an invalid quiz. Please try again."
        ) from error


def serialize_quiz_attempt(row):
    return {
        "attempt_id": row["attempt_id"],
        "quiz_date": row["quiz_date"].isoformat(),
        "difficulty": row["difficulty"],
        "question_id": row["question_id"],
        "topic": row["topic"],
        "prompt": row["question_prompt"],
        "options": json.loads(row["options_json"]),
        "correct_index": row["correct_index"],
        "selected_index": row["selected_index"],
        "is_correct": bool(row["is_correct"]),
        "explanation": row["explanation"],
        "detailed_explanation": row["detailed_explanation"],
        "created_at": row["created_at"].isoformat(),
    }


def quiz_attempt_rows(cursor, run_id):
    cursor.execute("""
        SELECT attempt_id, quiz_date, difficulty, question_id, topic,
               question_prompt, options_json, correct_index, selected_index,
               is_correct, explanation, detailed_explanation, created_at
        FROM daily_quiz_run_attempts
        WHERE run_id = %s
        ORDER BY attempt_id
    """, (run_id,))
    return [serialize_quiz_attempt(row) for row in cursor.fetchall()]


def daily_quiz_response(
    cursor,
    run_id,
    quiz_date,
    difficulty,
    questions,
):
    attempts = quiz_attempt_rows(cursor, run_id)
    return {
        "quiz_date": quiz_date.isoformat(),
        "difficulty": difficulty,
        "run_id": run_id,
        "questions": [
            {
                "question_id": question["question_id"],
                "topic": question["topic"],
                "prompt": question["prompt"],
                "options": question["options"],
            }
            for question in questions
        ],
        "attempts": attempts,
    }


@app.route("/api/quiz/daily", methods=["POST"])
def create_daily_quiz():
    data = request.get_json(silent=True)
    difficulty = data.get("difficulty") if isinstance(data, dict) else None
    if difficulty not in QUIZ_LEVELS:
        return jsonify({"error": "Choose Easy, Medium, or Hard difficulty."}), 400
    new_play = data.get("new_play", False)
    if type(new_play) is not bool:
        return jsonify({"error": "Invalid quiz play request."}), 400

    username = session["username"]
    try:
        with mysql.connector.connect(**app.config["MYSQL"]) as connection:
            with connection.cursor(dictionary=True) as cursor:
                ensure_quiz_tables(cursor)
                now = database_now(cursor)
                quiz_date = (now + timedelta(hours=5, minutes=30)).date()
                saved_run = None
                if not new_play:
                    cursor.execute("""
                        SELECT run_id, questions_json
                        FROM daily_quiz_runs
                        WHERE username = %s AND quiz_date = %s AND difficulty = %s
                        ORDER BY created_at DESC
                        LIMIT 1
                    """, (username, quiz_date, difficulty))
                    saved_run = cursor.fetchone()

                if saved_run:
                    run_id = saved_run["run_id"]
                    questions = json.loads(saved_run["questions_json"])
                    response_data = daily_quiz_response(
                        cursor,
                        run_id,
                        quiz_date,
                        difficulty,
                        questions,
                    )
                    connection.commit()
                    return jsonify(response_data)

                cursor.execute("""
                    SELECT questions_json
                    FROM daily_quiz_runs
                    WHERE username = %s AND quiz_date >= %s
                    ORDER BY created_at DESC
                    LIMIT 30
                """, (username, quiz_date - timedelta(days=30)))
                recent_sets = cursor.fetchall()
                cursor.execute("""
                    SELECT questions_json
                    FROM daily_quiz_sets
                    WHERE username = %s AND quiz_date >= %s
                    ORDER BY quiz_date DESC
                    LIMIT 30
                """, (username, quiz_date - timedelta(days=30)))
                recent_sets.extend(cursor.fetchall())
                recent_questions = []
                for row in recent_sets:
                    try:
                        saved_questions = json.loads(row["questions_json"])
                    except (json.JSONDecodeError, TypeError):
                        continue
                    recent_questions.extend(
                        question.get("prompt", "")
                        for question in saved_questions
                        if isinstance(question, dict)
                        and isinstance(question.get("prompt"), str)
                    )

        questions = generate_quiz_questions(difficulty, recent_questions)
        run_id = str(uuid.uuid4())

        with mysql.connector.connect(**app.config["MYSQL"]) as connection:
            with connection.cursor(dictionary=True) as cursor:
                ensure_quiz_tables(cursor)
                cursor.execute("""
                    INSERT INTO daily_quiz_runs (
                        run_id, username, quiz_date, difficulty, questions_json
                    )
                    VALUES (%s, %s, %s, %s, %s)
                """, (
                    run_id,
                    username,
                    quiz_date,
                    difficulty,
                    json.dumps(questions, ensure_ascii=True),
                ))
                response_data = daily_quiz_response(
                    cursor,
                    run_id,
                    quiz_date,
                    difficulty,
                    questions,
                )
            connection.commit()

        return jsonify(response_data)
    except QuizProviderError as error:
        return jsonify({"error": str(error)}), error.status_code
    except (ValueError, TypeError, KeyError):
        app.logger.exception("Saved daily quiz data was invalid")
        return jsonify({"error": "Unable to load today's quiz."}), 500
    except mysql.connector.Error:
        app.logger.exception("Daily quiz database error")
        return jsonify({"error": "Unable to load or save today's quiz."}), 500


@app.route("/api/quiz/attempts", methods=["POST"])
def save_quiz_attempt():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Quiz answer data is required."}), 400

    difficulty = data.get("difficulty")
    run_id = data.get("run_id")
    question_id = data.get("question_id")
    selected_index = data.get("selected_index")
    quiz_date_text = data.get("quiz_date")
    if (
        difficulty not in QUIZ_LEVELS
        or not isinstance(run_id, str)
        or not isinstance(question_id, str)
        or type(selected_index) is not int
        or not 0 <= selected_index < 4
        or not isinstance(quiz_date_text, str)
    ):
        return jsonify({"error": "Invalid quiz answer data."}), 400

    try:
        if str(uuid.UUID(run_id)) != run_id:
            raise ValueError
        quiz_date = date.fromisoformat(quiz_date_text)
        if quiz_date.isoformat() != quiz_date_text:
            raise ValueError
    except ValueError:
        return jsonify({"error": "Invalid quiz run or date."}), 400

    username = session["username"]
    try:
        with mysql.connector.connect(**app.config["MYSQL"]) as connection:
            with connection.cursor(dictionary=True) as cursor:
                ensure_quiz_tables(cursor)
                today = (
                    database_now(cursor) + timedelta(hours=5, minutes=30)
                ).date()
                if quiz_date != today:
                    return jsonify({"error": "Only today's quiz can be attempted."}), 400

                cursor.execute("""
                    SELECT questions_json
                    FROM daily_quiz_runs
                    WHERE run_id = %s AND username = %s
                      AND quiz_date = %s AND difficulty = %s
                """, (run_id, username, quiz_date, difficulty))
                saved_run = cursor.fetchone()
                if not saved_run:
                    return jsonify({"error": "Today's quiz run was not found."}), 404

                questions = json.loads(saved_run["questions_json"])
                question = next(
                    (
                        item for item in questions
                        if item.get("question_id") == question_id
                    ),
                    None,
                )
                if question is None:
                    return jsonify({"error": "Quiz question was not found."}), 404

                cursor.execute("""
                    SELECT attempt_id, quiz_date, difficulty, question_id, topic,
                           question_prompt, options_json, correct_index,
                           selected_index, is_correct, explanation,
                           detailed_explanation, created_at
                    FROM daily_quiz_run_attempts
                    WHERE run_id = %s AND question_id = %s
                """, (run_id, question_id))
                saved_attempt = cursor.fetchone()
                if not saved_attempt:
                    correct_index = question["correct_index"]
                    cursor.execute("""
                        INSERT INTO daily_quiz_run_attempts (
                            run_id, username, quiz_date, difficulty, question_id,
                            topic, question_prompt, options_json, correct_index,
                            selected_index, is_correct, explanation,
                            detailed_explanation
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        ON DUPLICATE KEY UPDATE attempt_id = attempt_id
                    """, (
                        run_id,
                        username,
                        quiz_date,
                        difficulty,
                        question_id,
                        question["topic"],
                        question["prompt"],
                        json.dumps(question["options"], ensure_ascii=True),
                        correct_index,
                        selected_index,
                        int(selected_index == correct_index),
                        question["explanation"],
                        question["detailed_explanation"],
                    ))
                    cursor.execute("""
                        SELECT attempt_id, quiz_date, difficulty, question_id, topic,
                               question_prompt, options_json, correct_index,
                               selected_index, is_correct, explanation,
                               detailed_explanation, created_at
                        FROM daily_quiz_run_attempts
                        WHERE run_id = %s AND question_id = %s
                    """, (run_id, question_id))
                    saved_attempt = cursor.fetchone()

                cursor.execute("""
                    SELECT COUNT(*) AS attempted,
                           COALESCE(SUM(is_correct), 0) AS score
                    FROM daily_quiz_run_attempts
                    WHERE run_id = %s
                """, (run_id,))
                totals = cursor.fetchone()
                result = {
                    "attempt": serialize_quiz_attempt(saved_attempt),
                    "attempted": totals["attempted"],
                    "score": totals["score"],
                    "total": QUIZ_QUESTION_COUNT,
                }
            connection.commit()

        return jsonify(result)
    except (ValueError, TypeError, KeyError):
        app.logger.exception("Quiz attempt data was invalid")
        return jsonify({"error": "Unable to save this quiz answer."}), 500
    except mysql.connector.Error:
        app.logger.exception("Quiz attempt database error")
        return jsonify({"error": "Unable to save this quiz answer."}), 500


@app.route("/api/quiz/history", methods=["GET"])
def get_quiz_history():
    try:
        limit = int(request.args.get("limit", "50"))
    except ValueError:
        return jsonify({"error": "History limit must be a number."}), 400
    if not 1 <= limit <= 100:
        return jsonify({"error": "History limit must be between 1 and 100."}), 400

    try:
        with mysql.connector.connect(**app.config["MYSQL"]) as connection:
            with connection.cursor(dictionary=True) as cursor:
                ensure_quiz_tables(cursor)
                history = []
                for table in (
                    "daily_quiz_run_attempts",
                    "daily_quiz_attempts",
                ):
                    cursor.execute(f"""
                        SELECT attempt_id, quiz_date, difficulty, question_id, topic,
                               question_prompt, options_json, correct_index,
                               selected_index, is_correct, explanation,
                               detailed_explanation, created_at
                        FROM {table}
                        WHERE username = %s
                        ORDER BY created_at DESC, attempt_id DESC
                        LIMIT {limit}
                    """, (session["username"],))
                    history.extend(
                        serialize_quiz_attempt(row)
                        for row in cursor.fetchall()
                    )
                history.sort(
                    key=lambda attempt: (
                        attempt["created_at"],
                        attempt["attempt_id"],
                    ),
                    reverse=True,
                )
                history = history[:limit]
            connection.commit()
        return jsonify({"attempts": history})
    except (ValueError, TypeError, KeyError):
        app.logger.exception("Saved quiz history data was invalid")
        return jsonify({"error": "Unable to load quiz history."}), 500
    except mysql.connector.Error:
        app.logger.exception("Quiz history database error")
        return jsonify({"error": "Unable to load quiz history."}), 500



@app.route("/api/tasks/ensure", methods=["POST"])
def ensure_daily_tasks():
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get("date"), str):
        return jsonify({"error": "A date in YYYY-MM-DD format is required"}), 400
    try:
        study_date = date.fromisoformat(data["date"])
        if study_date.isoformat() != data["date"]:
            raise ValueError
    except ValueError:
        return jsonify({"error": "Invalid study date"}), 400

    if study_date.weekday() == 6:
        return jsonify({"message": "Sunday rest"})

    try:
        with mysql.connector.connect(**app.config["MYSQL"]) as connection:
            with connection.cursor() as cursor:
                # The existing unique key on date and name prevents duplicates.
                # A retry preserves completion and planned time already saved.
                cursor.executemany("""
                    INSERT INTO daily_tasks
                        (task_date, task_name, planned_minutes, status)
                    VALUES (%s, %s, %s, 'Pending')
                    ON DUPLICATE KEY UPDATE status = daily_tasks.status
                """, [
                    (study_date, name, minutes)
                    for name, minutes in DAILY_PLAN
                ])
            connection.commit()
        return jsonify({"message": "Daily tasks ready"})
    except mysql.connector.Error as error:
        print(f"MySQL error: {error}")
        return jsonify({"error": "Unable to prepare daily tasks"}), 500



@app.route("/")
def home():
    return send_from_directory(app.root_path, "index.html")


@app.route("/styles.css")
@app.route("/app.js")
@app.route("/vendor/chart.js")
def dashboard_files():
    return send_from_directory(app.root_path, request.path.lstrip("/"))

@app.route("/api/tasks")
def get_tasks():
    try:
        if not public_tab_visible("planner", "analytics"):
            return jsonify({"error": "Task data is hidden for the public account."}), 403

        with mysql.connector.connect(**app.config["MYSQL"]) as connection:
            with connection.cursor(dictionary=True) as cursor:
                cursor.execute("""
                    SELECT id, task_date, task_name,
                           planned_minutes, status, completed_at
                    FROM daily_tasks
                    ORDER BY task_date DESC, id
                """)

                tasks = cursor.fetchall()
                now = database_now(cursor)

        results = []

        for task in tasks:
            prepared_task = task_payload(task, now)
            results.append(prepared_task)

        return jsonify(results)

    except (mysql.connector.Error, ValueError):
        app.logger.exception("Unable to load task data")
        return jsonify({"error": "Unable to load tasks"}), 500


@app.route("/api/tasks/<int:task_id>", methods=["PATCH"])
def update_task(task_id):
    data = request.get_json(silent=True)

    if not isinstance(data, dict) or data.get("status") not in (
        "Pending", "Completed"
    ):
        return jsonify({"error": "Invalid status"}), 400

    try:
        with mysql.connector.connect(**app.config["MYSQL"]) as connection:
            with connection.cursor(dictionary=True) as cursor:

                # Read and temporarily lock this database row.
                cursor.execute("""
                    SELECT id, task_date, task_name,
                           planned_minutes, status, completed_at
                    FROM daily_tasks
                    WHERE id = %s
                    FOR UPDATE
                """, (task_id,))

                task = cursor.fetchone()

                if task is None:
                    connection.rollback()
                    return jsonify({"error": "Task not found"}), 404

                now = database_now(cursor)
                current = task_payload(task, now)
                
                # Calculate today's date in India from the database UTC clock.
                today_ist = (now + timedelta(hours=5, minutes=30)).date()

                if task["task_date"] > today_ist:
                    connection.rollback()
                    return jsonify({
                        "error": "Future-date tasks cannot be changed.",
                        "task": current
                    }), 409

                is_past_date = task["task_date"] < today_ist
                was_completed = task["status"].strip().lower() == "completed"
                marking_complete = data["status"] == "Completed"

                if is_past_date and marking_complete and not was_completed:
                    connection.rollback()

                    return jsonify({
                        "error": "Past-date tasks cannot be marked completed.",
                        "task": current
                }), 409

                # Reject undo after the five-minute window.
                if current["locked"] and data["status"] == "Pending":
                    connection.rollback()
                    return jsonify({
                        "error": "This completed task is locked.",
                        "task": current
                    }), 409

                old_status = task["status"].strip().lower()
                new_status = data["status"]

                # Only a status change can change the timestamp.
                if old_status != new_status.lower():
                    completed_at = (
                        now if new_status == "Completed" else None
                    )

                    cursor.execute("""
                        UPDATE daily_tasks
                        SET status = %s, completed_at = %s
                        WHERE id = %s
                    """, (new_status, completed_at, task_id))

                    task["completed_at"] = completed_at

                task["status"] = new_status
                result = task_payload(task, now)

            connection.commit()

        return jsonify({"message": "Saved", "task": result})

    except mysql.connector.Error as error:
        print(f"MySQL error: {error}")
        return jsonify({"error": "Unable to save task"}), 500


#if __name__ == "__main__":
    app.config["MYSQL"] = {
        "host": "127.0.0.1",
        "port": 3306,
        "user": input("MySQL username: "),
        "password": getpass("MySQL password: "),
        "database": "data_engineer_hub",
        "connection_timeout": 10
    }    
    #app.run(host="127.0.0.1", port=5000)


@app.route("/api/study-details", methods=["GET"])
def get_study_details():
    from datetime import datetime

    date_text = request.args.get("date", "")

    try:
        selected_date = datetime.strptime(
            date_text, "%Y-%m-%d"
        ).date()
    except ValueError:
        return jsonify({"error": "Invalid date"}), 400

    task_minutes = {
        "English practice": 20,
        "Technical concept": 25,
        "Hands-on coding": 45,
        "Mini-project": 20,
        "Revision": 10
    }

    conn = None
    cursor = None

    try:
        if not public_tab_visible("study-details"):
            return jsonify({
                "error": "Study details are hidden for the public account."
            }), 403

        if selected_date.weekday() == 6:
            return jsonify({
                "study_date": date_text,
                "is_rest_day": True,
                "activities": []
            })

        conn = mysql.connector.connect(**app.config["MYSQL"])
        cursor = conn.cursor(dictionary=True)

        cursor.execute("""
            SELECT task_name, topic, instructions,
                   resource_title, resource_url
            FROM study_details
            WHERE study_date = %s
            ORDER BY id
        """, (date_text,))

        activities = cursor.fetchall()

        for activity in activities:
            activity["planned_minutes"] = task_minutes.get(
                activity["task_name"], 0
            )

        return jsonify({
            "study_date": date_text,
            "is_rest_day": False,
            "activities": activities
        })

    except Exception:
        app.logger.exception("Study details API failed")
        return jsonify({
            "error": "Unable to load study details."
        }), 500

    finally:
        if cursor is not None:
            cursor.close()

        if conn is not None:
            conn.close()





if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)