"""Authentication routes: register, login, and current-user lookup."""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, Request

from app.deps import CurrentUser, get_current_user, get_db
from app.schemas import AuthResponse, LoginRequest, RegisterRequest, User
from app.services import auth_service

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=AuthResponse, status_code=201)
def register(
    payload: RegisterRequest,
    request: Request,
    conn: sqlite3.Connection = Depends(get_db),
) -> AuthResponse:
    settings = request.app.state.settings
    return auth_service.register(conn, settings, payload)


@router.post("/login", response_model=AuthResponse)
def login(
    payload: LoginRequest,
    request: Request,
    conn: sqlite3.Connection = Depends(get_db),
) -> AuthResponse:
    settings = request.app.state.settings
    return auth_service.login(conn, settings, payload)


@router.get("/me", response_model=User)
def me(current_user: CurrentUser = Depends(get_current_user)) -> User:
    return User(
        id=current_user.id,
        name=current_user.name,
        email=current_user.email,
        role=current_user.role,
        department=current_user.department,
    )
