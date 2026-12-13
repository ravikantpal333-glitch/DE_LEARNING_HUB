import argparse
import json
import secrets
from getpass import getpass
from pathlib import Path

from werkzeug.security import generate_password_hash


env_path = Path(__file__).resolve().parent / ".env"
parser = argparse.ArgumentParser()
parser.add_argument(
    "--force",
    action="store_true",
    help="Replace login credentials in an existing .env file.",
)
args = parser.parse_args()

existing = {}
if env_path.exists():
    if not args.force:
        raise SystemExit(
            ".env already exists. Use python setup_local.py --force to update it."
        )
    for line in env_path.read_text(encoding="utf-8").splitlines():
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        try:
            existing[key] = json.loads(value)
        except json.JSONDecodeError:
            existing[key] = value

person_username = input("Private username [john]: ").strip() or "john"
person_password = getpass("Enter the private account password: ")
person_confirmation = getpass("Enter it again: ")

if not person_password or person_password != person_confirmation:
    raise SystemExit("Private passwords are empty or do not match. Run again.")

public_username = input("Public username [Ravi]: ").strip() or "Ravi"
public_password = getpass("Enter the public account password: ")
public_confirmation = getpass("Enter it again: ")

if not public_password or public_password != public_confirmation:
    raise SystemExit("Public passwords are empty or do not match. Run again.")

database_password = (
    existing.get("DB_PASSWORD")
    if existing.get("DB_PASSWORD")
    else getpass("Enter your TiDB database password: ")
)

if not database_password:
    raise SystemExit("Database password is required.")

settings = {
    "FLASK_SECRET_KEY": existing.get("FLASK_SECRET_KEY") or secrets.token_hex(32),
    "SESSION_COOKIE_SECURE": existing.get("SESSION_COOKIE_SECURE", "false"),
    "LOGIN_USERNAME": person_username,
    "LOGIN_PASSWORD_HASH": generate_password_hash(person_password),
    "PUBLIC_USERNAME": public_username,
    "PUBLIC_PASSWORD_HASH": generate_password_hash(public_password),
    "DB_TARGET": existing.get("DB_TARGET", "tidb"),
    "DB_HOST": existing.get(
        "DB_HOST",
        "gateway01.ap-northeast-1.prod.aws.tidbcloud.com",
    ),
    "DB_PORT": str(existing.get("DB_PORT", "4000")),
    "DB_USER": existing.get("DB_USER", "2kTytBAtSm5QEH3.root"),
    "DB_NAME": existing.get("DB_NAME", "Data_Engineer_hub"),
    "DB_PASSWORD": database_password,
}

mode = "w" if args.force else "x"
with env_path.open(mode, encoding="utf-8") as file:
    for key, value in settings.items():
        file.write(f"{key}={json.dumps(value, ensure_ascii=False)}\n")

print("Local settings saved successfully.")