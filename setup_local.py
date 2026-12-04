import json
import secrets
from getpass import getpass
from pathlib import Path

from werkzeug.security import generate_password_hash


env_path = Path(__file__).resolve().parent / ".env"

if env_path.exists():
    raise SystemExit(".env already exists. Existing settings were preserved.")

password = getpass("Enter your dashboard password: ")
confirmation = getpass("Enter it again: ")

if not password or password != confirmation:
    raise SystemExit("Passwords are empty or do not match. Run again.")

database_password = getpass("Enter your TiDB database password: ")

if not database_password:
    raise SystemExit("Database password is required.")

settings = {
    "FLASK_SECRET_KEY": secrets.token_hex(32),
    "SESSION_COOKIE_SECURE": "false",
    "LOGIN_USERNAME": "john",
    "LOGIN_PASSWORD_HASH": generate_password_hash(password),
    "DB_TARGET": "tidb",
    "DB_HOST": "gateway01.ap-northeast-1.prod.aws.tidbcloud.com",
    "DB_PORT": "4000",
    "DB_USER": "2kTytBAtSm5QEH3.root",
    "DB_NAME": "Data_Engineer_hub",
    "DB_PASSWORD": database_password,
}

with env_path.open("x", encoding="utf-8") as file:
    for key, value in settings.items():
        file.write(f"{key}={json.dumps(value, ensure_ascii=False)}\n")

print("Local settings saved successfully.")