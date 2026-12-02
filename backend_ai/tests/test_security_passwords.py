import pytest

from core.security import get_password_hash, is_bcrypt_hash, verify_password


def test_bcrypt_hash_round_trip():
    hashed_password = get_password_hash("local-test-password")

    assert is_bcrypt_hash(hashed_password)
    assert verify_password("local-test-password", hashed_password)
    assert not verify_password("wrong-password", hashed_password)


def test_legacy_plaintext_password_remains_supported():
    assert verify_password("legacy-password", "legacy-password")
    assert not verify_password("wrong-password", "legacy-password")


def test_bcrypt_rejects_passwords_over_72_utf8_bytes():
    long_password = "é" * 37

    with pytest.raises(ValueError, match="72-byte limit"):
        get_password_hash(long_password)

    assert not verify_password(long_password, "$2b$12$" + "a" * 53)
