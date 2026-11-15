"""Authentication primitives: bcrypt hashing, httpOnly-cookie sessions, current-user dependency.

Sessions live in the `sessions` collection; the token never appears in JSON bodies.
"""

import secrets as pysecrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import Depends, HTTPException, Request, Response
from passlib.context import CryptContext

from lib.db import db

pwd_ctx = CryptContext(schemes=["bcrypt"], deprecated="auto")
COOKIE_NAME = "cep_session"
SESSION_TTL_DAYS = 30


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def hash_password(plain: str) -> str:
    return pwd_ctx.hash(plain)


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return pwd_ctx.verify(plain, hashed)
    except Exception:
        return False


async def create_session(user_id: str) -> str:
    token = pysecrets.token_urlsafe(32)
    now = now_utc()
    await db.sessions.insert_one(
        {
            "id": str(uuid.uuid4()),
            "token": token,
            "user_id": user_id,
            "created_at": now,
            "expires_at": now + timedelta(days=SESSION_TTL_DAYS),
        }
    )
    return token


async def destroy_session(token: str) -> None:
    await db.sessions.delete_one({"token": token})


def set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        COOKIE_NAME,
        token,
        httponly=True,
        samesite="lax",
        max_age=SESSION_TTL_DAYS * 24 * 3600,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(COOKIE_NAME, path="/")


async def get_current_user(request: Request) -> dict[str, Any]:
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated")
    sess = await db.sessions.find_one({"token": token})
    if not sess:
        raise HTTPException(status_code=401, detail="Invalid session")
    expires = sess.get("expires_at")
    if isinstance(expires, datetime):
        exp = expires if expires.tzinfo else expires.replace(tzinfo=timezone.utc)
        if exp < now_utc():
            raise HTTPException(status_code=401, detail="Session expired")
    user = await db.users.find_one({"id": sess["user_id"]})
    if not user:
        raise HTTPException(status_code=401, detail="Unknown user")
    user.pop("_id", None)
    user.pop("password_hash", None)
    user["token"] = token  # lets /auth/logout destroy exactly this session
    return user


async def require_user(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return user
