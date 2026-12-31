from enum import StrEnum
from unittest.mock import AsyncMock

import pytest
from pydantic import ValidationError

from app.domain import ModuleNotAvailableError
from app.domain import modules as modules_domain
from app.models.user import User
from app.models.user_settings import UserSettings
from app.routers import settings as settings_router
from app.schemas.settings import SettingsUpdate
from app.services import settings_service

USER = User(id=1, email="user@test", password_hash="x", session_epoch=0)
ADMIN = User(id=2, email="admin@test", password_hash="x", session_epoch=0, is_admin=True)


# A second module that exists only here, to exercise a person having more than one.
class TwoModules(StrEnum):
    MONEY = "money"
    SAMPLE = "sample"


class TestModulesRead:
    @pytest.mark.parametrize("stored", [None, "money", 3, {}, [], ["gone"], [None, 1, {}]])
    def test_nothing_usable_reads_as_money(self, stored):
        assert settings_service._settings_to_response({"modules": stored})["modules"] == ["money"]

    def test_never_set_reads_as_money(self):
        assert settings_service._settings_to_response({})["modules"] == ["money"]

    def test_unknown_names_are_dropped(self):
        assert settings_service._settings_to_response({"modules": ["gone", "money", "money"]})["modules"] == ["money"]

    def test_two_modules_read_in_the_declared_order(self, monkeypatch):
        monkeypatch.setattr(modules_domain, "AppModule", TwoModules)
        assert modules_domain.modules_or_default(["sample", "money"]) == ["money", "sample"]

    def test_money_can_be_off_when_another_is_on(self, monkeypatch):
        monkeypatch.setattr(modules_domain, "AppModule", TwoModules)
        assert modules_domain.modules_or_default(["sample"]) == ["sample"]


class TestModulesWrite:
    @pytest.mark.asyncio
    async def test_update_stores_the_list_and_keeps_other_keys(self, monkeypatch):
        row = UserSettings(user_id=1, settings={"primary_currency": "USD"})
        monkeypatch.setattr(settings_service.user_settings_repository, "get_by_user_id", AsyncMock(return_value=row))
        monkeypatch.setattr(settings_service.user_settings_repository, "save", AsyncMock())

        payload = SettingsUpdate(modules=["money"]).model_dump(exclude_unset=True)
        result = await settings_service.update_settings(AsyncMock(), USER, **payload)

        assert result["modules"] == ["money"]
        assert row.settings == {"primary_currency": "USD", "modules": ["money"]}

    # The router copies each field across by hand, so one it forgets is accepted and silently not stored.
    @pytest.mark.asyncio
    async def test_the_endpoint_stores_the_list_it_was_sent(self, monkeypatch):
        row = UserSettings(user_id=1, settings={})
        monkeypatch.setattr(settings_service.user_settings_repository, "get_by_user_id", AsyncMock(return_value=row))
        monkeypatch.setattr(settings_service.user_settings_repository, "save", AsyncMock())

        await settings_router.update_settings(SettingsUpdate(modules=["money"]), USER, AsyncMock())

        assert row.settings == {"modules": ["money"]}

    @pytest.mark.asyncio
    async def test_null_goes_back_to_the_default(self, monkeypatch):
        monkeypatch.setattr(modules_domain, "AppModule", TwoModules)
        row = UserSettings(user_id=1, settings={"modules": ["sample"]})
        monkeypatch.setattr(settings_service.user_settings_repository, "get_by_user_id", AsyncMock(return_value=row))
        monkeypatch.setattr(settings_service.user_settings_repository, "save", AsyncMock())

        response = await settings_router.update_settings(SettingsUpdate(modules=None), USER, AsyncMock())

        assert response.modules == ["money"]

    @pytest.mark.asyncio
    async def test_an_admin_turns_your_day_on_and_off(self, monkeypatch):
        row = UserSettings(user_id=2, settings={})
        monkeypatch.setattr(settings_service.user_settings_repository, "get_by_user_id", AsyncMock(return_value=row))
        monkeypatch.setattr(settings_service.user_settings_repository, "save", AsyncMock())

        turned_on = await settings_router.update_settings(SettingsUpdate(modules=["money", "day"]), ADMIN, AsyncMock())
        turned_off = await settings_router.update_settings(SettingsUpdate(modules=["money"]), ADMIN, AsyncMock())

        assert (turned_on.modules, turned_off.modules) == (["money", "day"], ["money"])

    # Refused before anything is read or written, so nothing else sent with it is stored either.
    @pytest.mark.asyncio
    async def test_someone_who_is_not_an_admin_cannot_turn_your_day_on(self, monkeypatch):
        repository = AsyncMock()
        monkeypatch.setattr(settings_service, "user_settings_repository", repository)

        with pytest.raises(ModuleNotAvailableError) as refused:
            await settings_router.update_settings(SettingsUpdate(modules=["money", "day"], language="es"), USER, AsyncMock())

        assert refused.value.status_code == 403
        assert repository.mock_calls == []

    @pytest.mark.parametrize("modules", [[], ["day"], ["unknown"], ["money", "unknown"]])
    def test_a_list_without_money_or_with_an_unknown_name_is_refused(self, modules):
        with pytest.raises(ValidationError):
            SettingsUpdate(modules=modules)

    def test_the_refusal_names_the_missing_module(self):
        with pytest.raises(ValidationError, match=r"modules must include money\."):
            SettingsUpdate(modules=["day"])

    def test_leaving_it_out_changes_nothing(self):
        assert "modules" not in SettingsUpdate(primary_currency="USD").model_dump(exclude_unset=True)
