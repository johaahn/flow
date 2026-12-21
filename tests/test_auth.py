from app.auth import hash_password, register_user, verify_user


def test_register_and_verify(tmp_path):
    data = str(tmp_path)
    ok, err = register_user(data, "jui@example.com", "supersecret")
    assert ok, err
    assert verify_user(data, "jui@example.com", "supersecret")
    assert not verify_user(data, "jui@example.com", "wrong-password")
    assert not verify_user(data, "nobody@example.com", "supersecret")


def test_register_duplicate(tmp_path):
    data = str(tmp_path)
    register_user(data, "jui@example.com", "supersecret")
    ok, err = register_user(data, "jui@example.com", "autre-chose")
    assert not ok
    assert "existe" in err


def test_register_validation(tmp_path):
    data = str(tmp_path)
    ok, _ = register_user(data, "pas-un-email", "supersecret")
    assert not ok
    ok, _ = register_user(data, "jui@example.com", "court")
    assert not ok


def test_role_salarie_autorise(tmp_path):
    data = str(tmp_path)
    register_user(data, "admin@example.com", "supersecret")  # premier inscrit = administrateur
    ok, err = register_user(data, "salarie@example.com", "supersecret", role="salarie")
    assert ok, err
    assert verify_user(data, "salarie@example.com", "supersecret") == "salarie"
    ok, err = register_user(data, "bad@example.com", "supersecret", role="inconnu")
    assert not ok and "Rôle invalide" in err


def test_hash_password_deterministic():
    assert hash_password("abc", "sel") == hash_password("abc", "sel")
    assert hash_password("abc", "sel") != hash_password("abd", "sel")


def test_login_flow(client):
    res = client.post(
        "/login",
        json={"username": "jui@example.com", "password": "supersecret"},
    )
    assert res.status_code == 401
    client.post(
        "/register",
        json={"username": "jui@example.com", "password": "supersecret"},
    )
    res = client.post(
        "/login",
        json={"username": "jui@example.com", "password": "supersecret"},
    )
    assert res.get_json()["ok"] is True
    res = client.get("/api/me")
    assert res.get_json()["user"] == "jui@example.com"
    client.post("/logout")
    res = client.get("/api/me")
    assert res.status_code == 401
