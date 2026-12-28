"""Set a random password and print it once. On the NAS: sudo docker exec nightwatch python -m app.newpassword"""
import secrets
from . import login, main

def run():
    main.init_db()
    p = "-".join("".join(secrets.choice("abcdefghjkmnpqrstuvwxyz23456789") for _ in range(4)) for _ in range(4))
    login.store(p)
    print(f"\nYour Nightwatch password is now:  {p}\n\nEvery device was signed out. Sign in with it, then change it in Settings, under Away from home.\n")

if __name__ == "__main__": run()
