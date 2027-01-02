# Per-entity restore specs for the JSON round-trip (re-importing a Renly export). Each spec tells the
# generic restore engine how to rebuild one entity: its model, which foreign keys to remap to freshly
# inserted parents, and which fields to force-null.
#
# Design (non-destructive, additive):
#   - Rows insert in list order (parents before children); a child's FK is remapped from the exported
#     (old) parent id to the freshly inserted id via the export's unique ids.
#   - Every row is inserted — restore never content-dedups, which would wrongly drop legitimately-distinct
#     rows (two same-priced coffees, two investments both named "Cash"). Because parents are always
#     re-created with fresh ids, restored children attach only to those new parents and can never collide
#     with the target's existing rows on a unique constraint (snapshots' UNIQUE(investment_id, date), the
#     collection-members composite PK). Restore is therefore additive but NOT idempotent: re-restoring the same
#     file adds everything again, so restore into a fresh account (see docs/public/api-reference.md).
#   - `notes`, `tasks` and `goals` are the exceptions, because each row carries its own identity: `client_id` is
#     restored as exported, and a row the account already holds under that id is skipped (`unique_field`
#     below). A fresh id would duplicate every one, and copying it without the check would trip
#     UNIQUE (user_id, client_id) and fail the whole restore.
#   - A task's `follows_client_id` and `repeat_series` are ids of that same kind, so they are copied
#     verbatim and still resolve. A series has one task to do at a time (`open_series_field` below): when
#     it moved on since the backup, the one to do in the file is skipped and the account's stays. The done
#     ones are history, and always come back.
#   - A `savings_goals` row is the other half of its goal, so the two come back together or not at all
#     (`other_half` below). Restored goals go after the ones the account has: restore_service numbers their
#     places again at the end.
#   - What a goal has saved is the sum of its `goal_movements`, so they come back whole or not at all: one left
#     out would bring the goal back with money it never had. A goal with one that cannot be read, or whose sum
#     is not one a goal can have, is skipped with all of them (`movements` below). A goal the account already
#     has keeps its own, because the file's has no goal to go to.
#   - `goal_group_settings` holds at most one row per group, and their places only make sense together. It
#     is restored into an account that never changed its groups (`only_when_none` below); otherwise the
#     account's own choices stay.
#   - The circular reconciliation cluster (card_reconciliations and account_reconciliations, both ↔
#     expense/income), preference/secret rows, and everything a GROUP owns are out of scope; see
#     SKIPPED_ENTITIES, which carries the reason per family.
#     Expense/income reconciliation and scheduler links are nulled so restored rows are plain historical
#     entries with no dangling FK and no risk of tripping the scheduler's partial-unique
#     (subscription_id, date)/(installment_id, date).
#   - EVERY account-pointing column is remapped, never left verbatim: besides the entry links below,
#     that includes the default funding account on credit_cards and on all three plan types. An
#     un-remapped id would not merely dangle — it would resolve to whatever row happens to hold that id
#     in the restoring account, i.e. a cross-tenant pointer.
#   - accounts ARE restored, and entry → account links survive via an account_id remap. A cash balance
#     is derived from opening_balance plus its linked rows, so nulling the link (what this engine did
#     before accounts were exported) silently zeroed a restored user's cash until they re-created every
#     account and reconciled it. Restoring the parent first and remapping the child's id keeps the
#     balance correct with no user action.
#   - account_reconciliations stay skipped even though accounts are now restorable, and that is
#     deliberate rather than an oversight: a reconciliation is a point-in-time true-up recorded against
#     a balance the restore has just re-derived from scratch, so replaying an old one would post a
#     second adjustment for drift that no longer exists. Reconcile after restoring.
#   - card_settlements ARE restored, and were never actually part of the circular cluster an older
#     comment here filed them under: nothing references them, and their FKs (credit_cards, users,
#     accounts) all resolve. Skipping them left a restored card showing its charges with none of the
#     payments against them, so its balance — sum(expenses) - sum(settlements) — came back at full
#     historical debt and understated net worth by every payment the user had ever made.

from dataclasses import dataclass

from sqlmodel import SQLModel

from app.models.account import Account
from app.models.card_settlement import CardSettlement
from app.models.credit_card import CreditCard
from app.models.expense_entry import ExpenseEntry
from app.models.goal import Goal
from app.models.income_entry import IncomeEntry
from app.models.installment import Installment
from app.models.investment import Investment
from app.models.investment_collection import InvestmentCollection, InvestmentCollectionMember
from app.models.note import Note
from app.models.payment_obligation import PaymentObligation
from app.models.savings_goal import GoalGroupSettings, GoalMovement, SavingsGoal
from app.models.snapshot import InvestmentSnapshot
from app.models.subscription import Subscription
from app.models.task import Task
from app.models.transaction import Transaction
from app.models.transfer import Transfer

# Exported sections the restore flow deliberately does not write, reported to the user for transparency.
# Everything the export produces is either restorable or named here — a guard in
# tests/unit/test_account_lifecycle.py holds that, so a new exported table has to be classified on
# purpose rather than dropped in silence. Three families, each skipped for its own reason:
#
#   * PREFERENCES AND SECRETS. api_keys carry no secret (the export omits it, so a restored row would be
#     unusable); user_settings and notification_preferences are single preference rows, and writing them
#     would overwrite the answers the target account already gave.
#   * THE RECONCILIATION PAIR. card_reconciliations and account_reconciliations are the circular-FK
#     cluster, and replaying an old true-up against a balance the restore has just re-derived from
#     scratch would be wrong regardless of the FKs (see above).
#   * THINGS THAT HAPPENED BETWEEN PEOPLE. notifications, and the thirteen group-scoped tables. Both are
#     records of events involving other accounts, and a restore only ever holds ONE member's file.
#
# The thirteen group tables are the family, and the reason is one reason rather than thirteen: every row
# in them describes a relationship between several real people, and a restore can only speak for the one
# whose file it is. Rebuilding a group from it would stand every other member up as a placeholder bearing
# a real person's name — in a group none of them is in, owning units they never agreed to, owing money
# they never owed. Two of the thirteen say it on their own even before that argument:
#
#   * `groups` cannot be restored alone, because visibility IS membership: with `group_members` absent
#     the restored row fails `app_is_group_member` and the restoring user cannot see the group they just
#     recreated. Restoring the roster instead is the placeholder problem above, by name.
#   * `group_invites` could not resolve even if it were listed: its `member_id` is NOT NULL and points at
#     `group_members`, which is not restorable, so every row would land unresolved. And its `token_hash`
#     is a credential hash — exported on the same footing as an api_key's, i.e. unusable without the raw
#     token nobody stores. (It would NOT re-open a spent claim: `consumed_at` is copied verbatim like
#     any other column, so a consumed invite arrives still consumed. That is worth stating because it is
#     the plausible-sounding reason, and it is wrong.)
#
# So the whole family is exported (an export answers "what does Renly hold about me", and a group you
# belong to is part of that answer) and none of it is restored. Saying so is the difference between a
# decision and an omission — which is the whole reason this tuple exists rather than the keys merely
# being absent from RESTORE_SPECS.
SKIPPED_ENTITIES = (
    "api_keys",
    "user_settings",
    "card_reconciliations",
    "account_reconciliations",
    "notification_preferences",
    "notifications",
    # The group-scoped family, in export order.
    "groups",
    "group_members",
    "group_invites",
    "group_money_settings",
    "shared_expenses",
    "shared_expense_splits",
    "shared_income",
    "shared_income_splits",
    "group_settlements",
    "shared_audit_log",
    "pots",
    "pot_member_permissions",
    "pot_ownership_events",
)


# A foreign key on the model that points at another restored entity and must be remapped to the new id.
@dataclass(frozen=True)
class FkRef:
    field: str
    parent: str  # export key of the parent entity
    required: bool  # a required FK that can't be resolved makes the row unresolved (skipped)
    # Fields that lose their meaning when this optional FK ends up NULL, and are nulled with it. A value
    # denominated by the parent (a settlement's account_amount is in its funding ACCOUNT's currency) has
    # nothing left to interpret it once the link is gone, and a DB CHECK may forbid the pairing outright.
    dependents: tuple[str, ...] = ()


# A column newer than some backups, and what a row exported without it gets: the value of `source`, when the
# row has a value in `when`. A row that names the column, even as null, is restored as it says.
@dataclass(frozen=True)
class LaterColumn:
    field: str
    source: str
    when: str


# How to restore one entity: its model, foreign keys to remap, and fields to force-null on restore.
@dataclass(frozen=True)
class RestoreSpec:
    key: str  # export key, e.g. "investments"
    model: type[SQLModel]
    fks: tuple[FkRef, ...] = ()
    null_fields: tuple[str, ...] = ()
    has_user_id: bool = True  # investment_collection_members is keyed via its parents, not a user_id column
    has_id: bool = True  # investment_collection_members has a composite PK, no surrogate id to remap
    # Rows carrying a pot_id are SKIPPED rather than restored, for the tables where user_id means
    # owner. Nulling the pot instead would be worse than dropping the row: it would hand the restoring
    # user sole ownership of something several people own, inventing a transfer of value nobody agreed
    # to — and the pot it belonged to is not restorable either (rebuilding it from one member's file
    # would issue units to placeholders standing in for real people). Exporting the true record and
    # refusing the false restore is the honest pair, the same asymmetry the group tables already have.
    private_only: bool = False
    # A column unique per user that identifies the row across accounts, restored as exported. A row whose
    # value the user already holds, or that the file repeats, is skipped instead of inserted.
    unique_field: str | None = None
    # A column naming the series a row belongs to, on a table with a `done_at`, where a series has at most
    # one row still to do per user. A row to do whose series already has one, in the account or earlier in
    # the file, is skipped; a done one never is.
    open_series_field: str | None = None
    # Columns a backup made before they existed lacks, and that the table refuses the row without.
    later_columns: tuple[LaterColumn, ...] = ()
    # Skip every row when the account already has one in this table: a set of preferences that stand or fall
    # together, where a missing row has a meaning of its own.
    only_when_none: bool = False
    # The export key of the entity holding the rest of each row, pointing back at it by its only foreign key.
    # A row whose other half the file lacks, or has with a value that cannot be read, is skipped: nothing would
    # ever list it, and its unique_field would keep a later, whole backup from bringing it back. The tables
    # allow one alone, so a feature that saves goals with no savings has to take this off theirs.
    other_half: str | None = None
    # The export key of the entity whose signed amounts add up to what each row has, pointing back at it by its
    # only foreign key. A row with one that cannot be read, or that add up to less than 0, or to anything but 0
    # once it has a `closed_at`, is skipped, for the reason a missing other half is.
    movements: str | None = None


# Restore order matters: parents precede children so FK remaps resolve. Independent entities first —
# and `accounts` precedes `credit_cards` because a card names its default funding account, so the
# accounts' id map has to exist by the time cards are rebuilt.
RESTORE_SPECS: tuple[RestoreSpec, ...] = (
    RestoreSpec("investments", Investment, private_only=True),
    RestoreSpec("investment_collections", InvestmentCollection),
    RestoreSpec("accounts", Account, private_only=True),
    RestoreSpec(
        "credit_cards",
        CreditCard,
        fks=(FkRef("default_account_id", "accounts", False),),
    ),
    RestoreSpec(
        "investment_collection_members",
        InvestmentCollectionMember,
        fks=(FkRef("investment_id", "investments", True), FkRef("collection_id", "investment_collections", True)),
        has_user_id=False,
        has_id=False,
    ),
    RestoreSpec(
        "investment_snapshots",
        InvestmentSnapshot,
        fks=(FkRef("investment_id", "investments", True),),
        private_only=True,
    ),
    RestoreSpec(
        "transactions",
        Transaction,
        fks=(FkRef("investment_id", "investments", True),),
        private_only=True,
    ),
    # Both optional links are remapped rather than nulled: the default funding account is what makes a
    # restored plan's future charges land on the right balance, and leaving the exported id verbatim
    # would point the row at whatever account happens to hold that id in the target account.
    RestoreSpec(
        "subscriptions",
        Subscription,
        fks=(FkRef("credit_card_id", "credit_cards", False), FkRef("default_account_id", "accounts", False)),
    ),
    RestoreSpec(
        "installments",
        Installment,
        fks=(FkRef("credit_card_id", "credit_cards", False), FkRef("default_account_id", "accounts", False)),
    ),
    RestoreSpec(
        "payment_obligations",
        PaymentObligation,
        fks=(FkRef("credit_card_id", "credit_cards", False), FkRef("default_account_id", "accounts", False)),
    ),
    RestoreSpec(
        "expense_entries",
        ExpenseEntry,
        fks=(
            FkRef("credit_card_id", "credit_cards", False),
            FkRef("payment_obligation_id", "payment_obligations", False),
            FkRef("account_id", "accounts", False),
        ),
        null_fields=("subscription_id", "installment_id", "reconciliation_id", "account_reconciliation_id"),
    ),
    RestoreSpec(
        "income_entries",
        IncomeEntry,
        fks=(FkRef("account_id", "accounts", False),),
        null_fields=("reconciliation_id", "account_reconciliation_id"),
    ),
    # The card FK is required (NOT NULL, and a settlement means nothing without the card it paid);
    # the funding account is optional and nulls out like any other unresolved optional link — taking
    # account_amount with it, because that figure is denominated in the account's currency and a CHECK
    # forbids keeping it without the account. What survives is the card leg, so the restored settlement
    # still clears the bucket correctly; only the cash side it can no longer attribute is dropped.
    RestoreSpec(
        "card_settlements",
        CardSettlement,
        fks=(
            FkRef("credit_card_id", "credit_cards", True),
            FkRef("account_id", "accounts", False, dependents=("account_amount",)),
        ),
    ),
    # Both legs are NOT NULL and required: a transfer whose accounts can't both be resolved is dropped
    # rather than half-restored, because the balance union sums each leg independently — one surviving
    # leg would move money out of an account and into nowhere.
    RestoreSpec(
        "transfers",
        Transfer,
        fks=(FkRef("from_account_id", "accounts", True), FkRef("to_account_id", "accounts", True)),
        private_only=True,
    ),
    RestoreSpec("notes", Note, unique_field="client_id"),
    RestoreSpec(
        "tasks",
        Task,
        unique_field="client_id",
        open_series_field="repeat_series",
        later_columns=(LaterColumn("repeat_on", source="due_on", when="repeat_unit"),),
    ),
    RestoreSpec("goals", Goal, unique_field="client_id", other_half="savings_goals", movements="goal_movements"),
    RestoreSpec("savings_goals", SavingsGoal, fks=(FkRef("goal_id", "goals", True),), has_id=False),
    RestoreSpec("goal_movements", GoalMovement, fks=(FkRef("goal_id", "goals", True),)),
    RestoreSpec("goal_group_settings", GoalGroupSettings, has_id=False, only_when_none=True),
)
