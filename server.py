from datetime import date, timedelta
#from getpass import getpass
import os 
import certifi
from flask import Flask, jsonify, request, send_from_directory
import mysql.connector

app = Flask(__name__)

DB_TARGET = os.environ.get("DB_TARGET", "mysql").strip().lower()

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
    if not os.environ.get(setting):
        raise RuntimeError(f"Missing environment variable: {setting}")

app.config["MYSQL"] = {
    "host": os.environ["DB_HOST"],
    "port": int(os.environ["DB_PORT"]),
    "user": os.environ["DB_USER"],
    "password": os.environ["DB_PASSWORD"],
    "database": os.environ["DB_NAME"],
    "connection_timeout": 10,
}

if DB_TARGET == "tidb":
    app.config["MYSQL"].update({
        "ssl_ca": os.environ.get("DB_SSL_CA") or certifi.where(),
        "ssl_verify_cert": True,
        "ssl_verify_identity": True,
    })


# Five minutes, expressed in seconds.
LOCK_SECONDS = 300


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



        
DAILY_PLAN = [
    ("English practice", 20),
    ("Technical concept", 25),
    ("Hands-on coding", 45),
    ("Mini-project", 20),
    ("Revision", 10),
]


@app.after_request
def prevent_stale_files(response):
    response.headers["Cache-Control"] = "no-store"
    return response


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

    except mysql.connector.Error as error:
        print(f"MySQL error: {error}")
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

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)