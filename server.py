from datetime import date, timedelta
import json
#from getpass import getpass
import secrets
from flask import session
from flask import redirect, url_for
from werkzeug.security import check_password_hash
import os 
import certifi
from flask import Flask, jsonify, request, send_from_directory, render_template
import mysql.connector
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
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(minutes=10)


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

    if is_api and changes_data and session.get("role") == "public":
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