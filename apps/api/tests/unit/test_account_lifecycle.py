import asyncio
import re
from datetime import timedelta

import pytest
from sqlalchemy.exc import DBAPIError
from sqlmodel import SQLModel

import app.models  # noqa: F401  (registers every table on SQLModel.metadata for the export-coverage test)
from app.config import SignupMode, settings
from app.domain import InvalidCredentialsError, InvalidTokenError, PasswordBreachedError
from app.models.auth_token import AuthToken, AuthTokenType
from app.models.group import GroupMember
from app.models.user import User
from app.models.utils import utcnow
from app.repositories import export_repository as export_repository_module
from app.repositories.export_repository import EXPORTED_TABLES
from app.services import auth_service, settings_service, user_account_service

# Coverage for the M2 account-lifecycle service flows: email verification (AUTH-1), password reset
# (AUTH-2), change password/email (AUTH-8), account deletion + export (AUTH-6), and the uniform
# anti-enumeration registration (AUTH-5). Repositories + the email provider are faked (no DB/network).

_PASSWORD = "a-sufficiently-long-password"
_NEW_PASSWORD = "another-long-enough-password"


# Awaits any fire-and-forget email tasks so assertions on the fake provider see the sent message.
async def _drain_sends() -> None:
    await asyncio.gather(*auth_service._background_send_tasks)


# Fake session: the flows only need commit/flush to be awaitable no-ops (the fake repos hold state).
class FakeSession:
    def expire_all(self) -> None:
        return None

    async def commit(self) -> None:
        return None

    async def flush(self) -> None:
        return None

    # Some flows now issue a query of their own through a real repository (account deletion resolves
    # the groups that become unreachable). Returning an empty result keeps those flows exercisable here
    # without stubbing each repository per test; the query's own correctness is proven against a real
    # database in tests/integration/test_group_lifecycle.py.
    async def execute(self, *_args, **_kwargs):
        return _EmptyResult()


class _EmptyResult:
    def scalars(self):
        return self

    def all(self):
        return []


class FakeUserRepo:
    def __init__(self, users: list[User] | None = None) -> None:
        self.users = {u.id: u for u in (users or [])}
        self._next_id = (max(self.users) + 1) if self.users else 1
        self.deleted: list[int] = []

    async def get_by_id(self, session, user_id):
        return self.users.get(user_id)

    async def get_by_email(self, session, email):
        email = email.lower()
        return next((u for u in self.users.values() if u.email == email), None)

    async def create(self, session, user):
        user.id = self._next_id
        self._next_id += 1
        self.users[user.id] = user
        return user

    async def save(self, session, user):
        self.users[user.id] = user

    async def delete_by_id(self, session, user_id):
        self.deleted.append(user_id)
        self.users.pop(user_id, None)


class FakeTokenRepo:
    def __init__(self) -> None:
        self.tokens: list[AuthToken] = []
        self._next_id = 1

    async def get_by_hash(self, session, token_hash):
        return next((t for t in self.tokens if t.token_hash == token_hash), None)

    async def create(self, session, token):
        token.id = self._next_id
        self._next_id += 1
        self.tokens.append(token)
        return token

    async def save(self, session, token):
        return None

    async def delete_unconsumed_by_user_type(self, session, user_id, token_type):
        self.tokens = [t for t in self.tokens if not (t.user_id == user_id and t.token_type == token_type and t.consumed_at is None)]


class FakeInviteRepo:
    def __init__(self, emails: list[str] | None = None) -> None:
        self.emails = {e.lower() for e in (emails or [])}
        self.deleted: list[str] = []
        self.sessions: list[object] = []

    async def delete_by_email(self, session, email):
        email = email.lower()
        self.sessions.append(session)
        self.deleted.append(email)
        self.emails.discard(email)


class FakeEmailService:
    def __init__(self) -> None:
        self.sent = []

    async def send(self, message) -> None:
        self.sent.append(message)


# Extracts the raw token from the link embedded in a sent email.
def _token_from(message) -> str:
    match = re.search(r"token=(\S+)", message.text)
    assert match, "no token in email"
    return match.group(1)


async def _not_breached(_plain: str) -> bool:
    return False


# Default language stubs so the flows don't hit the real settings repo on the FakeSession. Tests that
# assert locale resolution override these via monkeypatch.
async def _stub_get_language(_session, _user_id) -> str:
    return "en"


async def _stub_seed_language(_session, _user_id, _language) -> None:
    return None


# Wires the fakes into both service modules and disables the HIBP network call by default.
@pytest.fixture
def wired(monkeypatch):
    users = FakeUserRepo()
    tokens = FakeTokenRepo()
    email = FakeEmailService()
    monkeypatch.setattr(auth_service, "user_repository", users)
    monkeypatch.setattr(auth_service, "auth_token_repository", tokens)
    monkeypatch.setattr(auth_service, "get_email_service", lambda: email)
    monkeypatch.setattr(auth_service, "is_password_breached", _not_breached)
    monkeypatch.setattr(user_account_service, "user_repository", users)
    monkeypatch.setattr(user_account_service, "invite_repository", FakeInviteRepo())
    monkeypatch.setattr(settings_service, "get_user_language", _stub_get_language)
    monkeypatch.setattr(settings_service, "seed_language", _stub_seed_language)
    # These flows cover open registration + the lifecycle; the invite-only gate is orthogonal and
    # has its own coverage (test_invites.py), so exercise registration in open mode here.
    monkeypatch.setattr(settings, "signup_mode", SignupMode.open)
    return users, tokens, email


# --- Registration anti-enumeration (AUTH-5) ---


class TestRegisterAccount:
    @pytest.mark.asyncio
    async def test_new_email_creates_unverified_user_and_sends_verification(self, wired):
        users, tokens, email = wired
        await auth_service.register_account(FakeSession(), "Santi", "new@example.com", _PASSWORD)

        user = await users.get_by_email(None, "new@example.com")
        assert user is not None and user.email_verified_at is None
        assert len(tokens.tokens) == 1 and tokens.tokens[0].token_type == AuthTokenType.email_verification
        assert email.sent[0].to == "new@example.com"

    @pytest.mark.asyncio
    async def test_existing_email_creates_no_user_and_sends_account_exists(self, wired):
        users, tokens, email = wired
        await users.create(None, User(name="Santi", email="taken@example.com", password_hash="h"))

        await auth_service.register_account(FakeSession(), "Santi", "taken@example.com", _PASSWORD)

        assert len(users.users) == 1  # no second account created
        assert tokens.tokens == []  # no verification token issued
        assert email.sent[0].to == "taken@example.com"
        assert "token=" not in email.sent[0].text  # the notice carries no live link

    @pytest.mark.asyncio
    async def test_breached_password_is_rejected_before_branching(self, wired, monkeypatch):
        monkeypatch.setattr(auth_service, "is_password_breached", lambda _p: _breached())
        with pytest.raises(PasswordBreachedError):
            await auth_service.register_account(FakeSession(), "Santi", "new@example.com", _PASSWORD)


async def _breached() -> bool:
    return True


# --- Email verification (AUTH-1) ---


class TestEmailVerification:
    @pytest.mark.asyncio
    async def test_confirm_marks_user_verified(self, wired):
        users, tokens, email = wired
        await auth_service.register_account(FakeSession(), "Santi", "new@example.com", _PASSWORD)
        raw = _token_from(email.sent[0])

        token_type = await auth_service.confirm_email_token(FakeSession(), raw)

        assert token_type == AuthTokenType.email_verification
        user = await users.get_by_email(None, "new@example.com")
        assert user.email_verified_at is not None

    @pytest.mark.asyncio
    async def test_token_is_single_use(self, wired):
        _users, _tokens, email = wired
        await auth_service.register_account(FakeSession(), "Santi", "new@example.com", _PASSWORD)
        raw = _token_from(email.sent[0])
        await auth_service.confirm_email_token(FakeSession(), raw)

        with pytest.raises(InvalidTokenError):
            await auth_service.confirm_email_token(FakeSession(), raw)

    @pytest.mark.asyncio
    async def test_expired_token_rejected(self, wired):
        users, tokens, _email = wired
        user = await users.create(None, User(name="S", email="u@example.com", password_hash="h"))
        raw = await auth_service.issue_token(FakeSession(), user.id, AuthTokenType.email_verification, timedelta(hours=24))
        # Force the just-issued token to be already expired.
        tokens.tokens[0].expires_at = utcnow() - timedelta(seconds=1)

        with pytest.raises(InvalidTokenError):
            await auth_service.confirm_email_token(FakeSession(), raw)

    @pytest.mark.asyncio
    async def test_request_verification_is_noop_for_verified_user(self, wired):
        users, tokens, email = wired
        await users.create(None, User(name="S", email="v@example.com", password_hash="h", email_verified_at=utcnow()))

        await auth_service.request_verification_email(FakeSession(), "v@example.com")
        await _drain_sends()

        assert tokens.tokens == [] and email.sent == []

    @pytest.mark.asyncio
    async def test_request_verification_is_noop_for_unknown_email(self, wired):
        _users, tokens, email = wired
        await auth_service.request_verification_email(FakeSession(), "ghost@example.com")
        await _drain_sends()
        assert tokens.tokens == [] and email.sent == []


# --- Password reset (AUTH-2) ---


class TestPasswordReset:
    @pytest.mark.asyncio
    async def test_reset_changes_hash_and_bumps_epoch(self, wired):
        users, _tokens, email = wired
        user = await users.create(
            None, User(name="S", email="r@example.com", password_hash=await auth_service.hash_password(_PASSWORD), session_epoch=3)
        )
        await auth_service.request_password_reset(FakeSession(), "r@example.com")
        await _drain_sends()
        raw = _token_from(email.sent[0])

        await auth_service.reset_password(FakeSession(), raw, _NEW_PASSWORD)

        assert await auth_service.verify_password(_NEW_PASSWORD, user.password_hash)
        assert user.session_epoch == 4  # existing sessions invalidated

    @pytest.mark.asyncio
    async def test_forgot_password_is_noop_for_unknown_email(self, wired):
        _users, tokens, email = wired
        await auth_service.request_password_reset(FakeSession(), "ghost@example.com")
        await _drain_sends()
        assert tokens.tokens == [] and email.sent == []

    @pytest.mark.asyncio
    async def test_reset_with_invalid_token_rejected(self, wired):
        with pytest.raises(InvalidTokenError):
            await auth_service.reset_password(FakeSession(), "not-a-real-token", _NEW_PASSWORD)

    @pytest.mark.asyncio
    async def test_reset_token_type_is_enforced(self, wired):
        # A verification token must not be usable on the reset endpoint.
        users, _tokens, email = wired
        await auth_service.register_account(FakeSession(), "S", "x@example.com", _PASSWORD)
        verification_raw = _token_from(email.sent[0])
        with pytest.raises(InvalidTokenError):
            await auth_service.reset_password(FakeSession(), verification_raw, _NEW_PASSWORD)

    @pytest.mark.asyncio
    async def test_reissuing_a_reset_link_invalidates_the_previous_one(self, wired):
        # Requesting a second reset link must invalidate the first (only the latest works); merely
        # loading the reset page does not consume the token (no API call on page load).
        users, _tokens, email = wired
        await users.create(None, User(name="S", email="r@example.com", password_hash=await auth_service.hash_password(_PASSWORD)))
        await auth_service.request_password_reset(FakeSession(), "r@example.com")
        await _drain_sends()
        first_raw = _token_from(email.sent[0])
        await auth_service.request_password_reset(FakeSession(), "r@example.com")
        await _drain_sends()
        second_raw = _token_from(email.sent[1])

        # The first (superseded) link no longer works...
        with pytest.raises(InvalidTokenError):
            await auth_service.reset_password(FakeSession(), first_raw, _NEW_PASSWORD)
        # ...the latest one does, and is then single-use.
        await auth_service.reset_password(FakeSession(), second_raw, _NEW_PASSWORD)
        with pytest.raises(InvalidTokenError):
            await auth_service.reset_password(FakeSession(), second_raw, _NEW_PASSWORD)


# --- Change email (AUTH-8) ---


class TestChangeEmail:
    @pytest.mark.asyncio
    async def test_change_email_to_free_address_sends_confirmation(self, wired):
        users, tokens, email = wired
        user = await users.create(None, User(name="S", email="old@example.com", password_hash=await auth_service.hash_password(_PASSWORD)))

        await user_account_service.change_email(FakeSession(), user, _PASSWORD, "fresh@example.com")

        assert email.sent[0].to == "fresh@example.com"
        token = tokens.tokens[0]
        assert token.token_type == AuthTokenType.email_change and token.new_email == "fresh@example.com"
        # The address only switches on confirm — not yet.
        assert user.email == "old@example.com"

    @pytest.mark.asyncio
    async def test_confirm_email_change_switches_address_and_bumps_epoch(self, wired):
        users, _tokens, email = wired
        user = await users.create(
            None,
            User(
                name="S",
                email="old@example.com",
                password_hash=await auth_service.hash_password(_PASSWORD),
                email_verified_at=utcnow(),
                session_epoch=1,
            ),
        )
        await user_account_service.change_email(FakeSession(), user, _PASSWORD, "fresh@example.com")
        raw = _token_from(email.sent[0])

        token_type = await auth_service.confirm_email_token(FakeSession(), raw)

        assert token_type == AuthTokenType.email_change
        assert user.email == "fresh@example.com"
        assert user.session_epoch == 2

    @pytest.mark.asyncio
    async def test_change_email_to_taken_address_sends_notice_no_token(self, wired):
        users, tokens, email = wired
        await users.create(None, User(name="Other", email="taken@example.com", password_hash="h"))
        user = await users.create(None, User(name="S", email="old@example.com", password_hash=await auth_service.hash_password(_PASSWORD)))

        await user_account_service.change_email(FakeSession(), user, _PASSWORD, "taken@example.com")

        assert tokens.tokens == []  # no change token issued for a taken address
        assert email.sent[0].to == "taken@example.com"
        assert "token=" not in email.sent[0].text

    @pytest.mark.asyncio
    async def test_change_email_wrong_password_rejected(self, wired):
        users, _tokens, _email = wired
        user = await users.create(None, User(name="S", email="old@example.com", password_hash=await auth_service.hash_password(_PASSWORD)))
        with pytest.raises(InvalidCredentialsError):
            await user_account_service.change_email(FakeSession(), user, "wrong-password", "fresh@example.com")


# --- Change password (AUTH-8) ---


class TestChangePassword:
    @pytest.mark.asyncio
    async def test_change_password_updates_hash_and_bumps_epoch(self, wired):
        users, _tokens, _email = wired
        user = await users.create(
            None, User(name="S", email="u@example.com", password_hash=await auth_service.hash_password(_PASSWORD), session_epoch=0)
        )

        await user_account_service.change_password(FakeSession(), user, _PASSWORD, _NEW_PASSWORD)

        assert await auth_service.verify_password(_NEW_PASSWORD, user.password_hash)
        assert user.session_epoch == 1

    @pytest.mark.asyncio
    async def test_change_password_wrong_current_rejected(self, wired):
        users, _tokens, _email = wired
        user = await users.create(None, User(name="S", email="u@example.com", password_hash=await auth_service.hash_password(_PASSWORD)))
        with pytest.raises(InvalidCredentialsError):
            await user_account_service.change_password(FakeSession(), user, "wrong-password", _NEW_PASSWORD)


# --- Account deletion (AUTH-6) ---


class TestDeleteAccount:
    @pytest.mark.asyncio
    async def test_delete_requires_matching_password_and_confirmation(self, wired):
        users, _tokens, _email = wired
        user = await users.create(None, User(name="S", email="u@example.com", password_hash=await auth_service.hash_password(_PASSWORD)))

        await user_account_service.delete_account(FakeSession(), user, _PASSWORD, "U@Example.com")

        assert user.id in users.deleted

    @pytest.mark.asyncio
    async def test_delete_wrong_password_rejected(self, wired):
        users, _tokens, _email = wired
        user = await users.create(None, User(name="S", email="u@example.com", password_hash=await auth_service.hash_password(_PASSWORD)))
        with pytest.raises(InvalidCredentialsError):
            await user_account_service.delete_account(FakeSession(), user, "wrong", "u@example.com")
        assert users.deleted == []

    @pytest.mark.asyncio
    async def test_delete_confirmation_must_match_email(self, wired):
        users, _tokens, _email = wired
        user = await users.create(None, User(name="S", email="u@example.com", password_hash=await auth_service.hash_password(_PASSWORD)))
        with pytest.raises(InvalidCredentialsError):
            await user_account_service.delete_account(FakeSession(), user, _PASSWORD, "not-the-email")
        assert users.deleted == []

    @pytest.mark.asyncio
    async def test_delete_clears_the_invite_that_created_the_account(self, wired, monkeypatch):
        users, _tokens, _email = wired
        invites = FakeInviteRepo(emails=["u@example.com"])
        monkeypatch.setattr(user_account_service, "invite_repository", invites)
        user = await users.create(None, User(name="S", email="u@example.com", password_hash=await auth_service.hash_password(_PASSWORD)))
        admin_session = FakeSession()

        await user_account_service.delete_account(admin_session, user, _PASSWORD, "u@example.com")

        assert user.id in users.deleted
        assert invites.deleted == ["u@example.com"]
        # The invite is keyed to the inviting admin, so it must be cleared on the privileged session
        # (RLS hides it from the user's own session).
        assert invites.sessions == [admin_session]

    @pytest.mark.asyncio
    async def test_delete_collects_orphaned_groups_before_the_account_and_removes_them_after(self, wired, monkeypatch):
        # Ordering is the whole rule, in both directions. The READ has to precede the account delete:
        # afterwards the user's seats read user_id NULL and "was this the only account-holder" is
        # unanswerable. The DELETE follows it, once nothing of the account is left in them.
        users, _tokens, _email = wired
        calls: list[str] = []

        class FakeGroupRepo:
            def __init__(self):
                self.sessions: list[object] = []

            async def list_orphaned_group_ids(self, session, user_id):
                calls.append("collect")
                self.sessions.append(session)
                return [41, 42]

            # Every seat sits in one of the orphaned groups here, so the balance guard has nothing
            # left to check — which is the point: nobody is owed anything in a group nobody is left in.
            async def lock_members_of_user(self, session, user_id):
                return [GroupMember(id=1, group_id=41, user_id=user_id, display_name="S")]

            async def delete_by_ids(self, session, group_ids):
                calls.append(f"delete:{group_ids}")
                self.sessions.append(session)

            async def lock_all_of_user(self, session, user_id):
                return None

            async def lock_for_deletion(self, session, group_ids):
                return None

        groups = FakeGroupRepo()
        monkeypatch.setattr(user_account_service, "group_repository", groups)

        class RecordingUserRepo:
            def __init__(self, inner):
                self._inner = inner

            async def delete_by_id(self, session, user_id):
                calls.append("delete-account")
                await self._inner.delete_by_id(session, user_id)

        monkeypatch.setattr(user_account_service, "user_repository", RecordingUserRepo(users))
        user = User(id=7, name="S", email="u@example.com", password_hash=await auth_service.hash_password(_PASSWORD))
        admin_session = FakeSession()

        await user_account_service.delete_account(admin_session, user, _PASSWORD, "u@example.com")

        assert calls == ["collect", "collect", "delete-account", "delete:[41, 42]"]
        # A group is reachable only through membership, and the leaving user's seat may not even be
        # active, so all of it runs privileged.
        assert groups.sessions == [admin_session] * 3

    # A deadlock is the one failure worth running again: the other side has finished by then. Anything else
    # fails at once, and a deadlock that keeps coming back is let out after the third.
    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("sqlstate", "failures", "runs", "deleted"),
        [("40P01", 2, 3, True), ("40P01", 3, 3, False), ("23503", 1, 1, False)],
    )
    async def test_a_deletion_ended_by_a_deadlock_runs_again(self, wired, monkeypatch, sqlstate, failures, runs, deleted):
        users, _tokens, _email = wired
        user = await users.create(None, User(name="S", email="u@example.com", password_hash=await auth_service.hash_password(_PASSWORD)))
        attempts, rollbacks = [], []

        class DatabaseError(Exception):
            pass

        async def delete_by_id(_session, user_id):
            attempts.append(user_id)
            if len(attempts) <= failures:
                error = DatabaseError()
                error.sqlstate = sqlstate
                raise DBAPIError("DELETE", {}, error)
            users.deleted.append(user_id)

        class Session(FakeSession):
            async def rollback(self) -> None:
                rollbacks.append(len(attempts))

        monkeypatch.setattr(users, "delete_by_id", delete_by_id)
        deletion = user_account_service.delete_account(Session(), user, _PASSWORD, "u@example.com")
        if deleted:
            await deletion
        else:
            with pytest.raises(DBAPIError):
                await deletion

        assert attempts == [user.id] * runs
        # Every run but the last one that failed is undone before the next.
        assert rollbacks == list(range(1, runs))
        assert (users.deleted == [user.id]) is deleted


# --- Data export (AUTH-6) ---


class TestExport:
    @pytest.mark.asyncio
    async def test_export_excludes_secrets(self, wired, monkeypatch):
        async def fake_dump(session, user_id):
            return {"api_keys": [], "investments": []}

        monkeypatch.setattr(user_account_service.export_repository, "dump_user_data", fake_dump)
        user = User(id=7, name="S", email="u@example.com", password_hash="secret-hash")

        data = await user_account_service.export_user_data(FakeSession(), user)

        assert data["user"]["email"] == "u@example.com"
        assert "password_hash" not in data["user"]
        assert data["api_keys"] == []
        assert "investments" in data

    # Every user-owned table must be either exported or listed here as a deliberate exclusion. The
    # export is a hand-maintained dict, and three tables have now reached it late (the reconciliation
    # pair, transfers, and accounts — which shipped four PRs before anyone noticed a user's cash was
    # absent from their own export). This turns the next omission into a failing test instead of
    # silent data loss, and forces the author to classify a new table on purpose.
    def test_every_user_owned_table_is_exported_or_deliberately_excluded(self):
        # Session/credential state, not user data: an export is portable and must never carry
        # anything that authenticates. feedback is a support conversation with the operator rather
        # than the user's own financial records. push_subscriptions is credential state too — its
        # p256dh and auth are the keys a push payload is encrypted with, so anybody holding the
        # exported file could push to that browser as if they were Renly.
        deliberately_excluded = {"auth_tokens", "refresh_tokens", "feedback", "push_subscriptions"}
        # EXPORTED_TABLES, not _USER_ID_MODELS: some tables are exported by a query of their own (the
        # collection junction joins through its investment, the group tables are scoped by membership),
        # and deriving the set from the user_id dict alone would call those uncovered.
        exported = EXPORTED_TABLES
        user_owned = {name for name, table in SQLModel.metadata.tables.items() if "user_id" in table.columns}

        assert user_owned - exported - deliberately_excluded == set()
        # And the exclusion list itself can't rot: every name in it must still be a real table.
        assert deliberately_excluded <= user_owned
        # The half that was missing, and it is the half that matters for the secrets: nothing stops a
        # table being listed as excluded AND exported. A mutation adding push_subscriptions to the
        # export passed both assertions above — which would have put the keys a push payload is
        # encrypted with into a portable file people email to themselves.
        assert deliberately_excluded & exported == set()

    # Everything the export produces has to be either restorable or REPORTED as skipped. There is no
    # third state, and the missing third state is the whole point: an exported key that is in neither
    # list is silently DROPPED — the preview says nothing about it, the result counts nothing for it,
    # and the user learns what their backup did not carry only by noticing the absence later.
    #
    # This started as a two-name check on the notification tables and is now the general invariant,
    # because the specific version could not see the family it sat next to: thirteen group-scoped tables
    # were exported and neither restorable nor reported, which is exactly the state this test's own
    # comment called out for two of them. A per-table assertion agrees with itself forever; the set
    # difference cannot.
    def test_every_exported_key_is_either_restorable_or_reported_as_skipped(self):
        from app.domain.restore_specs import RESTORE_SPECS, SKIPPED_ENTITIES

        restorable = {spec.key for spec in RESTORE_SPECS}
        assert EXPORTED_TABLES - restorable - set(SKIPPED_ENTITIES) == set()
        # Both directions. A name can only be one or the other — listing a restorable entity as skipped
        # would report it as dropped while the engine writes its rows, which is a false statement about
        # the user's own data rather than a harmless duplicate.
        assert set(SKIPPED_ENTITIES) & restorable == set()
        # And the skip list cannot rot: a name in it that the export no longer produces is copy nobody
        # can reach, because `preview_restore` only reports a section the FILE actually holds rows for —
        # so a stale name would sit here forever without ever reaching a user to be noticed.
        assert set(SKIPPED_ENTITIES) <= EXPORTED_TABLES

    # EXPORTED_TABLES is declared, not derived, so it could claim coverage the queries do not provide
    # (or miss a key they do). Driving the real dump against a stub session pins the two together: add
    # a query without declaring it, or declare one without querying, and this reddens.
    @pytest.mark.asyncio
    async def test_the_declared_export_set_matches_what_the_dump_actually_returns(self):
        class _StubResult:
            def scalars(self):
                return self

            def all(self):
                return []

        class _StubSession:
            async def execute(self, *_args, **_kwargs):
                return _StubResult()

        data = await export_repository_module.dump_user_data(_StubSession(), 1)
        assert set(data) == EXPORTED_TABLES


# --- Timing equalization (AUTH-5) ---


class TestDummyPasswordHash:
    # The login dummy-verify constant must be a well-formed bcrypt hash that never matches.
    @pytest.mark.asyncio
    async def test_dummy_hash_never_matches(self):
        assert not await auth_service.verify_password("anything", auth_service.DUMMY_PASSWORD_HASH)


# --- Email localization (F3) ---


class TestEmailLocalization:
    # Signup verification is localized to the locale the web passes, and that locale is seeded on the
    # new user's settings for later transactional emails.
    @pytest.mark.asyncio
    async def test_register_localizes_verification_and_seeds_language(self, wired, monkeypatch):
        users, tokens, email = wired
        seeded: list[tuple[int, str]] = []

        async def _capture_seed(_session, user_id, language):
            seeded.append((user_id, language))

        monkeypatch.setattr(settings_service, "seed_language", _capture_seed)

        await auth_service.register_account(FakeSession(), "Santi", "new@example.com", _PASSWORD, language="es")

        assert "Verificá" in email.sent[0].subject
        user = await users.get_by_email(None, "new@example.com")
        assert seeded == [(user.id, "es")]

    # No locale passed → verification stays in the default (English) and nothing is seeded.
    @pytest.mark.asyncio
    async def test_register_without_language_uses_default_and_seeds_nothing(self, wired, monkeypatch):
        _users, _tokens, email = wired
        seeded: list[tuple[int, str]] = []

        async def _capture_seed(_session, user_id, language):
            seeded.append((user_id, language))

        monkeypatch.setattr(settings_service, "seed_language", _capture_seed)

        await auth_service.register_account(FakeSession(), "Santi", "new@example.com", _PASSWORD)

        assert "Verify" in email.sent[0].subject
        assert seeded == []

    # The existing-account notice (anti-enumeration) must never adopt that account's stored language —
    # it stays in the default locale even when the account's language is Spanish.
    @pytest.mark.asyncio
    async def test_account_exists_notice_uses_default_locale(self, wired, monkeypatch):
        users, _tokens, email = wired
        await users.create(None, User(name="Santi", email="taken@example.com", password_hash="h"))

        async def _es(_session, _user_id) -> str:
            return "es"

        monkeypatch.setattr(settings_service, "get_user_language", _es)

        await auth_service.register_account(FakeSession(), "Santi", "taken@example.com", _PASSWORD, language="es")

        assert "already have" in email.sent[0].text.lower()

    # Password reset (an existing-user flow) is localized to the user's stored language.
    @pytest.mark.asyncio
    async def test_password_reset_uses_stored_language(self, wired, monkeypatch):
        users, _tokens, email = wired
        await users.create(None, User(name="Santi", email="u@example.com", password_hash="h"))

        async def _es(_session, _user_id) -> str:
            return "es"

        monkeypatch.setattr(settings_service, "get_user_language", _es)

        await auth_service.request_password_reset(FakeSession(), "u@example.com")
        await _drain_sends()

        assert "Restablecé" in email.sent[0].subject
